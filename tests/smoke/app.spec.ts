import { expect, test } from '@playwright/test'

const openapi = { openapi: '3.1.0', paths: {}, info: { version: '0.6.0' } }

test.beforeEach(async ({ page }) => {
  await page.route('**/api/openapi.json', route => route.fulfill({ json: openapi }))
})

test('shows the pairing screen when no token is stored', async ({ page }) => {
  await page.route('**/health', route => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ paired: false }),
  }))

  await page.goto('/')

  await expect(page).toHaveURL(/#\/authentication(?:\?.*)?$/)
  await expect(page.getByRole('heading', { name: 'Authentication' })).toBeVisible()
  await expect(page.getByText('Pairing code')).toBeVisible()
})

test('loads the authenticated application shell with daemon requests mocked', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('owly:auth.json', JSON.stringify({ token: 'test-token' }))
  })

  await page.route('**/health', route => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ paired: true }),
  }))

  await page.route('**/api/**', async (route) => {
    const pathname = new URL(route.request().url()).pathname
    if (pathname === '/api/openapi.json') return route.fallback()
    const body = pathname.endsWith('/status')
      ? {
          provider: 'test-provider',
          model: 'test-model',
          temperature: 0.2,
          uptime_seconds: 1,
          gateway_port: 42617,
          locale: 'en',
          memory_backend: 'markdown',
          paired: true,
          channels: {},
          health: { pid: 1, updated_at: '', uptime_seconds: 1, components: {} },
        }
      : pathname.endsWith('/cost')
        ? {
            session_cost_usd: 0,
            daily_cost_usd: 0,
            monthly_cost_usd: 0,
            total_tokens: 0,
            request_count: 0,
            by_model: {},
          }
        : { timeline: [] }

    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(body),
    })
  })

  await page.goto('/')

  await expect(page.getByText('Runtime Overview')).toBeVisible()
  await expect(page.getByText('Dashboard', { exact: true })).toBeVisible()
})

test('opens Providers from the old /settings/models bookmark and navigates Settings on a narrow screen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.addInitScript(() => {
    localStorage.setItem('owly:auth.json', JSON.stringify({ token: 'test-token' }))
  })
  await page.route('**/health', route => route.fulfill({ json: { paired: true } }))
  await page.route('**/api/**', (route) => {
    const path = new URL(route.request().url()).pathname
    if (path === '/api/openapi.json') return route.fallback()
    if (path === '/api/providers') {
      return route.fulfill({ json: { providers: [{ id: 'openai-api', connected: true }] } })
    }
    if (path === '/api/status') {
      return route.fulfill({ json: { channels: { Telegram: true, Discord: true, IRC: false } } })
    }
    return route.fulfill({ json: {} })
  })

  await page.goto('/#/settings/models')
  await expect(page).toHaveURL(/#\/settings\/models$/)
  await expect(page.getByRole('heading', { name: 'Providers', exact: true })).toBeVisible()
  await expect(page.getByText('Key configured')).toBeVisible()
  await page.getByRole('button', { name: 'Toggle navigation sidebar' }).click()
  await expect(page.getByRole('button', { name: 'Settings' })).toHaveAttribute('aria-expanded', 'true')
  await page.getByRole('link', { name: 'Connections' }).focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { name: 'Connections', exact: true })).toBeVisible()
  await expect(page.getByText('Telegram')).toBeVisible()
  await expect(page.getByText('Discord')).toHaveCount(0)
})

test('opens one configuration section, searches across sections, and guards unsaved edits', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('owly:auth.json', JSON.stringify({ token: 'test-token' }))
  })
  await page.route('**/health', route => route.fulfill({ json: { paired: true } }))
  await page.route('**/api/**', (route) => {
    const path = new URL(route.request().url()).pathname
    if (path === '/api/openapi.json') return route.fallback()
    const config = 'default_provider = "openai"\n[memory]\nbackend = "sqlite"\n[gateway]\nport = 42617\n'
    return route.fulfill({ json: path === '/api/config' ? { format: 'toml', content: config } : {} })
  })

  await page.goto('/#/configuration')
  await expect(page.getByRole('heading', { name: 'General & Provider', exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Memory & Embeddings', exact: true })).toHaveCount(0)
  await page.getByLabel('Search configuration').fill('memory')
  await expect(page.getByRole('heading', { name: 'Memory & Embeddings', exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Gateway Server', exact: true })).toHaveCount(0)
  await page.getByLabel('Memory storage backend', { exact: true }).selectOption('markdown')
  await page.getByRole('link', { name: 'Providers', exact: true }).click()
  const discard = page.getByRole('dialog', { name: 'Discard unsaved changes?' })
  await discard.getByRole('button', { name: 'Keep editing' }).click()
  await expect(page).toHaveURL(/#\/configuration$/)
  await expect(page.getByLabel('Memory storage backend', { exact: true })).toHaveValue('markdown')
  await page.getByRole('link', { name: 'Providers', exact: true }).click()
  await discard.getByRole('button', { name: 'Discard changes' }).click()
  await expect(page).toHaveURL(/#\/settings\/providers$/)
})

test('saves Memory settings through PATCH and reloads after a revision conflict', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('owly:auth.json', JSON.stringify({ token: 'test-token' }))
  })
  await page.route('**/health', route => route.fulfill({ json: { paired: true } }))
  let finishSave: () => void = () => {}
  const pendingSave = new Promise<void>(resolve => finishSave = resolve)
  let saveStarted = false
  let revision = 'first'
  let backend = 'sqlite'
  await page.route('**/api/**', async (route) => {
    const request = route.request()
    if (new URL(request.url()).pathname === '/api/openapi.json') return route.fallback()
    if (new URL(request.url()).pathname !== '/api/settings/memory') {
      return route.fulfill({ json: [] })
    }
    if (request.method() === 'PATCH') {
      const value = request.postDataJSON() as { revision: string; backend: string }
      if (value.revision !== revision) return route.fulfill({ status: 409, json: { error: 'stale revision' } })
      saveStarted = true
      await pendingSave
      backend = value.backend
      revision = 'saved'
    }
    return route.fulfill({
      json: {
        configured_backend: backend,
        running_backend: 'sqlite',
        backend_options: ['sqlite', 'markdown'],
        revision,
        restart_required: backend !== 'sqlite',
      },
    })
  })
  await page.goto('/#/settings/memory')
  await page.getByText('Memory backend settings', { exact: true }).click()
  await page.getByLabel('Storage backend').selectOption('markdown')
  revision = 'external'
  await page.getByRole('button', { name: 'Save backend' }).click()
  await expect(page.getByRole('alert')).toHaveText('Memory settings changed. Reload before saving again.')
  await page.getByRole('button', { name: 'Reload settings' }).click()
  await expect(page.getByLabel('Storage backend')).toHaveValue('sqlite')
  await page.getByLabel('Storage backend').selectOption('markdown')
  await page.getByRole('button', { name: 'Save backend' }).click()
  await expect.poll(() => saveStarted).toBe(true)
  await page.getByRole('link', { name: 'Providers', exact: true }).click()
  await expect(page).toHaveURL(/#\/settings\/memory$/)
  await expect(page.getByRole('dialog', { name: 'Discard unsaved changes?' })).toHaveCount(0)
  finishSave()
  await expect(page.getByText('Restart the daemon to apply the selected storage backend.')).toBeVisible()
})

test('previews shared macOS skills inside a domain profile', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('owly:auth.json', JSON.stringify({ token: 'test-token' }))
  })
  await page.route('**/health', route => route.fulfill({ json: { paired: true } }))
  const profile = { id: 'finance', name: 'Finance', platform: 'any' }
  await page.route('**/api/**', (route) => {
    const path = new URL(route.request().url()).pathname
    if (path === '/api/openapi.json') return route.fallback()
    if (path === '/api/profiles') return route.fulfill({ json: { profiles: [profile] } })
    if (path === '/api/profiles/finance') {
      return route.fulfill({ json: {
        ...profile,
        catalog_revision: 'reviewed-catalog',
        host_supported: true,
        ready: true,
        inventory_count: 4,
        skills: [
          { id: 'finance/financial-analyst', status: 'ready', guidance: 'Reconcile actuals to plan.' },
          { id: 'macos/automating-calendar', status: 'ready' },
          { id: 'macos/automating-notes', status: 'missing' },
        ],
      } })
    }
    return route.fulfill({ json: {} })
  })

  await page.goto('/#/settings/agent')
  await page.getByText('Skill profiles', { exact: true }).click()
  await page.getByRole('button', { name: 'Preview Finance' }).click()
  await expect(page.getByRole('region', { name: 'Profile preview' })).toBeVisible()
  await expect(page.getByText('Matches catalog')).toBeVisible()
  await expect(page.getByText('Missing', { exact: true })).toBeVisible()
  await expect(page.getByText('Reconcile actuals to plan.')).toBeVisible()
})

test('starts a new domain conversation using the daemon-assigned thread', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('owly:auth.json', JSON.stringify({ token: 'test-token' }))
  })
  await page.route('**/health', route => route.fulfill({ json: { paired: true } }))
  const profile = { id: 'strategy-operations', name: 'Strategy Operations', platform: 'any' }
  const thread = 'profiled-1d9a5cae-bb08-40fe-8449-d13cca74874b'
  await page.route('**/api/**', (route) => {
    const request = route.request()
    if (new URL(request.url()).pathname === '/api/openapi.json') return route.fallback()
    const path = new URL(request.url()).pathname
    if (path === '/api/profiles') return route.fulfill({ json: { profiles: [profile] } })
    if (path === '/api/profiles/strategy-operations/conversations') {
      expect(request.method()).toBe('POST')
      return route.fulfill({ status: 201, json: { thread_id: thread } })
    }
    if (path === '/api/profiles/strategy-operations') {
      return route.fulfill({ json: {
        ...profile, catalog_revision: 'reviewed-catalog', host_supported: true, ready: true,
        skills: [{ id: 'business-growth/competitive-teardown', status: 'ready', guidance: 'Compare offers.' }],
      } })
    }
    if (path === `/api/session/${thread}`) {
      return route.fulfill({ json: {
        thread_id: thread, messages: [],
        skill_profile: { id: profile.id, name: profile.name, catalog_revision: 'reviewed-catalog' },
      } })
    }
    return route.fulfill({ json: { history: [], messages: [] } })
  })
  await page.goto('/#/settings/agent')
  await page.getByText('Skill profiles', { exact: true }).click()
  await page.getByRole('button', { name: 'Preview Strategy Operations' }).click()
  await page.getByRole('button', { name: 'Start new conversation with Strategy Operations' }).click()
  await expect(page).toHaveURL(new RegExp(`thread=${thread}$`))
  await expect(page.getByText('Skill profile: Strategy Operations')).toBeVisible()
})

test('the selectable profile list has nine domains and omits Office Assistant', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('owly:auth.json', JSON.stringify({ token: 'test-token' }))
  })
  await page.route('**/health', route => route.fulfill({ json: { paired: true } }))
  const profiles = [
    ['strategy-operations', 'Strategy Operations'], ['finance', 'Finance'],
    ['people-productivity', 'People Productivity'], ['product-delivery', 'Product Delivery'],
    ['engineering-analytics', 'Engineering Analytics'], ['research-industry', 'Research Industry'],
    ['marketing-sales', 'Marketing Sales'], ['legal-quality', 'Legal Quality'],
    ['documents-presentation', 'Documents Presentation'],
  ].map(([id, name]) => ({ id, name, platform: 'any' }))
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname
    if (path === '/api/openapi.json') return route.fallback()
    if (path === '/api/profiles') return route.fulfill({ json: { profiles } })
    return route.fulfill({ json: {} })
  })

  await page.goto('/#/settings/agent')
  await page.getByText('Skill profiles', { exact: true }).click()
  for (const profile of profiles) {
    await expect(page.getByRole('button', { name: `Preview ${profile.name}` })).toBeVisible()
  }
  await expect(page.getByRole('button', { name: /Office Assistant/ })).toHaveCount(0)
})

test('shows a portable profile example and reviewed skill guidance', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('owly:auth.json', JSON.stringify({ token: 'test-token' }))
  })
  await page.route('**/health', route => route.fulfill({ json: { paired: true } }))
  const profile = { id: 'finance', name: 'Finance', platform: 'any' }
  await page.route('**/api/**', (route) => {
    const path = new URL(route.request().url()).pathname
    if (path === '/api/openapi.json') return route.fallback()
    if (path === '/api/profiles') return route.fulfill({ json: { profiles: [profile] } })
    if (path === '/api/profiles/finance') {
      return route.fulfill({ json: {
        ...profile,
        catalog_revision: 'reviewed-catalog',
        host_supported: true,
        ready: true,
        domains: ['finance'],
        inventory_count: 4,
        example: 'Draft a budget variance report.',
        skills: [
          { id: 'finance/financial-analyst', status: 'ready', guidance: 'Reconcile budget and actuals.' },
          { id: 'finance/saas-metrics-coach', status: 'ready', guidance: 'Reconcile the recurring revenue bridge.' },
        ],
      } })
    }
    return route.fulfill({ json: {} })
  })
  await page.goto('/#/settings/agent')
  await page.getByText('Skill profiles', { exact: true }).click()
  await page.getByRole('button', { name: 'Preview Finance' }).click()
  await expect(page.getByText('2 reviewed skills available; 4 source skills indexed across these domains.')).toBeVisible()
  await expect(page.getByText('Example: Draft a budget variance report.')).toBeVisible()
  await expect(page.getByText('Reconcile budget and actuals.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Start new conversation with Finance' })).toBeVisible()
})


test('blocks credentials when the gateway API differs and reconnects to a compatible patch', async ({ page }) => {
  let version = '0.3.9'
  let credentialRequests = 0
  await page.addInitScript(() => {
    localStorage.setItem('owly:auth.json', JSON.stringify({ token: 'test-token' }))
  })
  await page.route('**/health', route => route.fulfill({ json: { paired: true } }))
  await page.route('**/api/**', (route) => {
    const request = route.request()
    if (new URL(request.url()).pathname === '/api/openapi.json')
      return route.fulfill({ json: { ...openapi, info: { version } } })
    if (request.headers().authorization)
      credentialRequests++
    return route.fulfill({ json: {} })
  })

  await page.goto('/')
  await expect(page.getByRole('alert')).toContainText('Gateway API 0.3.9')
  await expect(page.getByRole('button', { name: 'Continue' })).toBeDisabled()
  expect(credentialRequests).toBe(0)

  version = '0.6.9'
  await page.getByRole('button', { name: 'Save URL' }).click()
  await expect(page.getByRole('link', { name: 'Dashboard', exact: true })).toBeVisible()
  expect(credentialRequests).toBeGreaterThan(0)
})

test('desktop UI blocks an incompatible external daemon before asking for a pairing code', async ({ page }) => {
  await page.addInitScript(() => {
    window.__TAURI__ = {
      core: {
        invoke: async <T,>(command: string) => {
          if (command !== 'get_daemon_status')
            throw new Error(`Unexpected desktop command: ${command}`)
          return {
            ready: true, api_base_url: 'http://127.0.0.1:42617', desktop_managed: false,
            gateway_version: '0.3.9', error: null,
          } as T
        },
      },
    }
  })
  await page.route('http://127.0.0.1:42617/**', (route) => {
    const path = new URL(route.request().url()).pathname
    if (path === '/api/openapi.json')
      return route.fulfill({ json: { ...openapi, info: { version: '0.3.9' } }, headers: { 'access-control-allow-origin': '*' } })
    return route.fulfill({ json: { paired: true }, headers: { 'access-control-allow-origin': '*' } })
  })

  await page.goto('/')
  await expect(page.getByRole('alert')).toContainText('Gateway API 0.3.9')
  await expect(page.getByRole('button', { name: 'Continue' })).toBeDisabled()
  await expect(page.getByRole('button', { name: 'Request one-time pairing code' })).toBeDisabled()
})
