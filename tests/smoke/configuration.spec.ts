import { expect, test, type Page } from '@playwright/test'

const OPENAPI_DOC = { openapi: '3.1.0', paths: {}, info: { version: '0.6.0' } }

const SAMPLE_CONFIG_TOML = `
default_provider = "openai"
default_model = "gpt-4.1-mini"
default_temperature = 0.7
api_key = "***MASKED***"

[agent]
max_tool_iterations = 20
parallel_tools = true

[autonomy]
level = "supervised"
workspace_only = true
allowed_commands = ["git", "rg"]

[gateway]
host = "127.0.0.1"
port = 42617
require_pairing = true
allow_public_bind = false

[security.audit]
enabled = true
log_path = "./state/audit.log"

[memory]
backend = "sqlite"
`

const SAMPLE_SCHEMA_RESPONSE = {
  schema_version: 'owly.config_schema.v1',
  supported_providers: [
    {
      id: 'openai-api',
      name: 'OpenAI',
      description: 'OpenAI models using an API key',
      status: 'active',
      connected: true,
      requires_api_key: true,
      api_key_configured: true,
    },
    {
      id: 'openai-codex',
      name: 'ChatGPT Sign-In (Codex OAuth)',
      description: 'ChatGPT subscription models via OAuth device-code login',
      status: 'available',
      connected: false,
      setup_capability: 'oauth_device_code',
      requires_api_key: false,
      api_key_configured: false,
    },
    {
      id: 'openrouter',
      name: 'OpenRouter',
      description: 'Multi-model gateway',
      status: 'available',
      connected: false,
      setup_capability: 'provider_config',
      default_endpoint: 'https://openrouter.ai/api/v1',
      default_model: 'openai/gpt-4.1-mini',
      requires_api_key: true,
      api_key_configured: false,
    },
    {
      id: 'gemini',
      name: 'Google Gemini / Vertex AI',
      description: 'Google AI or Vertex AI',
      status: 'available',
      connected: false,
      setup_capability: 'provider_config',
      default_endpoint: 'https://generativelanguage.googleapis.com/v1beta',
      default_model: 'gemini-2.5-flash',
      requires_api_key: true,
      api_key_configured: false,
    },
    {
      id: 'compatible',
      name: 'Local / Custom Endpoint',
      description: 'llama.cpp, Ollama, vLLM, LM Studio',
      status: 'available',
      connected: false,
      setup_capability: 'provider_config',
      default_endpoint: 'http://127.0.0.1:8080/v1',
      default_model: 'qwen3-coder',
      requires_api_key: false,
      api_key_configured: false,
    },
  ],
  restart_required_sections: ['gateway', 'memory', 'autonomy'],
  restart_required_root_keys: ['default_provider', 'api_key', 'api_url', 'default_temperature'],
  path_suggestions: {
    workspace_dir: '/Users/tester/owly-workspace',
    config_path: '/Users/tester/.owly/config.toml',
    skills_dir: '/Users/tester/owly-workspace/skills',
    audit_log_path: '/Users/tester/owly-workspace/state/audit.log',
  },
  config_json: {},
}

async function setupMockDaemon(page: Page, onConfigPut?: (toml: string) => void) {
  let liveToml = SAMPLE_CONFIG_TOML

  await page.addInitScript(() => {
    localStorage.setItem('owly:auth.json', JSON.stringify({ token: 'test-token' }))
  })
  await page.route('**/api/openapi.json', route => route.fulfill({ json: OPENAPI_DOC }))
  await page.route('**/health', route => route.fulfill({ json: { paired: true } }))
  await page.route('**/api/**', async (route) => {
    const req = route.request()
    const pathname = new URL(req.url()).pathname
    if (pathname === '/api/openapi.json')
      return route.fallback()

    if (pathname === '/api/config' && req.method() === 'GET') {
      return route.fulfill({ json: { format: 'toml', content: liveToml } })
    }
    if (pathname === '/api/config' && req.method() === 'PUT') {
      liveToml = req.postData() ?? liveToml
      onConfigPut?.(liveToml)
      return route.fulfill({ json: { status: 'ok', restart_required: true } })
    }
    if (pathname === '/api/config/schema') {
      return route.fulfill({ json: SAMPLE_SCHEMA_RESPONSE })
    }
    if (pathname === '/api/providers') {
      return route.fulfill({ json: { providers: SAMPLE_SCHEMA_RESPONSE.supported_providers } })
    }
    if (pathname === '/api/providers/test' && req.method() === 'POST') {
      return route.fulfill({
        json: {
          ok: true,
          status: 'reachable',
          provider_id: 'compatible',
          endpoint: 'http://127.0.0.1:8080/v1',
          http_status: 200,
          latency_ms: 9,
          model_count: 1,
          sample_models: ['qwen3-coder'],
          message: 'Connected and listed 1 model(s).',
        },
      })
    }
    if (pathname.startsWith('/api/providers/') && pathname.endsWith('/config') && req.method() === 'PUT') {
      return route.fulfill({
        json: {
          status: 'ok',
          provider_id: 'compatible',
          default_provider: 'compatible',
          api_url: 'http://127.0.0.1:8080/v1',
          model: 'qwen3-coder',
          api_key_configured: false,
          restart_required: true,
        },
      })
    }
    return route.fulfill({ json: {} })
  })
}

test('navigates subsections, searches by plain label and TOML key, renders tooltips, and exercises every control type', async ({ page }) => {
  let savedToml = ''
  await setupMockDaemon(page, (toml) => {
    savedToml = toml
  })

  await page.setViewportSize({ width: 1200, height: 850 })
  await page.goto('/#/configuration')

  // General & Provider loads cleanly
  await expect(page.getByRole('heading', { name: 'General & Provider', exact: true })).toBeVisible()

  // SecretInput preserves masked secret without echoing ***MASKED*** into an input
  const apiKeyField = page.locator('[data-field-key="api_key"]')
  await expect(apiKeyField.getByTestId('secret-preserved-state')).toBeVisible()

  // Select control: switch default_provider to openrouter
  await page.locator('#cfg-_root-default_provider').selectOption('openrouter')

  // Slider control: adjust temperature via synced numeric input
  const tempField = page.locator('[data-field-key="default_temperature"]')
  const tempInput = tempField.getByTestId('slider-number-input')
  await tempInput.fill('1.1')
  await tempInput.blur()

  // InfoTooltip: focus/click info trigger and verify explanation + example render
  await tempField.getByTestId('field-info-trigger').click()
  const tooltip = page.getByTestId('field-info-tooltip')
  await expect(tooltip).toBeVisible()
  await expect(tooltip).toContainText('What it does')
  await expect(tooltip).toContainText('Example & effect')
  await expect(tooltip).toContainText('0.7')

  // Search by plain-English label ("Autonomy level")
  const searchInput = page.getByTestId('config-search-input')
  await searchInput.fill('Autonomy level')
  await expect(page.getByRole('heading', { name: 'Autonomy & Guardrails', exact: true })).toBeVisible()

  // Segmented control + ChipList control in Autonomy
  await searchInput.fill('')
  await page.getByTestId('nav-section-autonomy').click()
  await page.getByTestId('segment-option-read_only').click()
  const chipInput = page.locator('[data-field-key="allowed_commands"]').getByTestId('chip-input')
  await chipInput.fill('fd')
  await chipInput.press('Enter')
  await expect(page.locator('[data-field-key="allowed_commands"]')).toContainText('fd')

  // Switch control in Agent Behavior
  await page.getByTestId('nav-section-agent').click()
  const parallelField = page.locator('[data-field-key="parallel_tools"]')
  await parallelField.getByRole('switch').click()
  await expect(parallelField).toContainText('Disabled')

  // Search by TOML key ("log_path") -> PathInput merged with live host suggestions
  await searchInput.fill('log_path')
  await expect(page.getByRole('heading', { name: 'Audit Logging', exact: true })).toBeVisible()
  const logPathField = page.locator('[data-field-key="log_path"]')
  await logPathField.getByTestId('path-suggestions-toggle').click()
  await expect(logPathField.getByTestId('path-suggestions-menu')).toContainText('/Users/tester/owly-workspace/state/audit.log')
  await logPathField.getByTestId('path-suggestion-item').filter({ hasText: 'Security audit log' }).click()
  await expect(logPathField.getByTestId('path-input')).toHaveValue('/Users/tester/owly-workspace/state/audit.log')

  // Raw TOML stays in sync with structured controls
  await searchInput.fill('')
  await page.getByTestId('mode-raw-btn').click()
  await expect(page.getByTestId('raw-toml-valid')).toBeVisible()
  const rawText = await page.getByTestId('raw-toml-textarea').inputValue()
  expect(rawText).toContain('default_provider = "openrouter"')
  expect(rawText).toContain('default_temperature = 1.1')
  expect(rawText).toContain('api_key = "***MASKED***"')
  expect(rawText).toContain('parallel_tools = false')
  expect(rawText).toContain('"fd"')

  // Switch back to Guided and save -> masked secret preserved untouched
  await page.getByTestId('mode-guided-btn').click()
  await expect(page.getByTestId('save-bar-restart-notice')).toBeVisible()
  await page.getByTestId('config-save-btn').click()
  await expect(page.getByText('Configuration saved cleanly.')).toBeVisible()
  expect(savedToml).toContain('api_key = "***MASKED***"')
  expect(savedToml).toContain('default_provider = "openrouter"')
})

test('expands Advanced Settings, shows inline danger warning on gateway.allow_public_bind, and requires confirmation', async ({ page }) => {
  let savedToml = ''
  await setupMockDaemon(page, (toml) => {
    savedToml = toml
  })

  await page.setViewportSize({ width: 1200, height: 850 })
  await page.goto('/#/configuration')

  // Navigate to Gateway Server -> expand Advanced Settings
  await page.getByTestId('nav-section-gateway').click()
  await expect(page.getByRole('heading', { name: 'Gateway Server', exact: true })).toBeVisible()
  await page.getByTestId('advanced-disclosure-toggle').click()
  await expect(page.getByTestId('advanced-fields-panel')).toBeVisible()

  // Toggle gateway.allow_public_bind -> inline danger warning appears
  const publicBindField = page.locator('[data-field-key="allow_public_bind"]')
  await expect(publicBindField.getByTestId('field-danger-warning')).toHaveCount(0)
  await publicBindField.getByRole('switch').click()
  await expect(publicBindField.getByTestId('field-danger-warning')).toBeVisible()

  // Clicking Save opens explicit danger confirmation modal before PUT
  await page.getByTestId('config-save-btn').click()
  await expect(page.getByTestId('danger-confirm-modal')).toBeVisible()
  await expect(page.getByTestId('danger-confirm-modal')).toContainText('gateway.allow_public_bind')
  await page.getByTestId('danger-confirm-save-btn').click()
  await expect(page.getByText('Configuration saved cleanly.')).toBeVisible()
  expect(savedToml).toContain('allow_public_bind = true')
})

test('Settings -> Models surfaces all 5 active providers, omits Anthropic, and configures Local/Custom Endpoint', async ({ page }) => {
  await setupMockDaemon(page)
  await page.setViewportSize({ width: 1200, height: 850 })
  await page.goto('/#/settings/models')

  await expect(page.getByTestId('provider-card-openai-api')).toBeVisible()
  await expect(page.getByTestId('provider-card-openai-codex')).toBeVisible()
  await expect(page.getByTestId('provider-card-openrouter')).toBeVisible()
  await expect(page.getByTestId('provider-card-compatible')).toBeVisible()
  await expect(page.getByTestId('provider-card-gemini')).toBeVisible()
  await expect(page.getByText('Anthropic')).toHaveCount(0)

  // Open Local / Custom Endpoint setup dialog, test connection, and save
  await page.getByTestId('provider-action-compatible').click()
  await expect(page.getByTestId('endpoint-provider-dialog')).toBeVisible()
  await page.getByTestId('provider-preset-llama.cpp').click()
  await expect(page.getByTestId('provider-endpoint-input')).toHaveValue('http://127.0.0.1:8080/v1')
  await page.getByTestId('provider-test-btn').click()
  await expect(page.getByTestId('provider-test-result')).toContainText('Connection verified')
  await page.getByTestId('provider-save-btn').click()
  await expect(page.getByTestId('provider-success')).toContainText('Local / Custom Endpoint saved')
})

test('maintains zero horizontal overflow at desktop minimum width (900x640) in both Light and Dark themes', async ({ page }) => {
  await setupMockDaemon(page)
  await page.setViewportSize({ width: 900, height: 640 })

  for (const theme of ['light', 'dark'] as const) {
    await page.addInitScript((mode) => {
      if (mode === 'dark')
        document.documentElement.classList.add('dark')
      else
        document.documentElement.classList.remove('dark')
    }, theme)

    await page.goto('/#/configuration')
    await expect(page.getByRole('heading', { name: 'General & Provider', exact: true })).toBeVisible()

    const hasHorizontalOverflow = await page.evaluate(() => {
      return document.documentElement.scrollWidth > document.documentElement.clientWidth
    })
    expect(hasHorizontalOverflow, `Unexpected horizontal overflow at 900px in ${theme} theme`).toBe(false)
  }
})

test('auto-collapses sidebar at 764px (64px rail + 700px page), supports resize handle, collapsible Codex panel, and selectable control text', async ({ page }) => {
  await setupMockDaemon(page)
  await page.route('**/api/providers/openai-codex/usage', route => route.fulfill({
    json: {
      connected: true,
      app_server_installed: true,
      usage: {
        plan_type: 'pro',
        ordinary_usage_allowed: true,
        primary: { used_percent: 10, remaining_percent: 90, window_duration_mins: 300, resets_at: null },
        secondary: null,
        has_credits: false,
        unlimited_credits: false,
        credits_balance: null,
        reset_credits: { available_count: 1, credits: [] },
        token_usage: null,
      },
      reset_policy: { allow_agent_auto_apply_reset: false, auto_apply_remaining_threshold_percent: 5 },
      auto_apply_eligible: false,
      warning: null,
    },
  }))

  // At 764px viewport width -> sidebar auto-collapses to 64px icon rail leaving 700px for main content
  await page.setViewportSize({ width: 764, height: 640 })
  await page.goto('/#/configuration')
  const sidebar = page.getByTestId('app-sidebar')
  await expect(sidebar).toHaveAttribute('data-collapsed', 'true')
  const collapsedBox = await sidebar.boundingBox()
  expect(collapsedBox?.width).toBeCloseTo(64, 0)
  const mainBox = await page.locator('#main-content').boundingBox()
  expect(mainBox?.width).toBeCloseTo(700, 0)

  // Control-surface text is selectable (user-select !== 'none')
  const labelUserSelect = await page.locator('[data-field-key="default_provider"] label').evaluate(
    el => window.getComputedStyle(el).userSelect,
  )
  expect(labelUserSelect).not.toBe('none')

  // Widen to 1200px -> sidebar restores expanded state and drag-resizes smoothly
  await page.setViewportSize({ width: 1200, height: 800 })
  await expect(sidebar).toHaveAttribute('data-collapsed', 'false')
  await expect.poll(async () => (await sidebar.boundingBox())?.width ?? 0).toBeGreaterThanOrEqual(215)
  const handle = page.getByTestId('sidebar-resize-handle')
  const handleBox = (await handle.boundingBox())!
  await page.mouse.move(handleBox.x + handleBox.width / 2, handleBox.y + 100)
  await page.mouse.down()
  await page.mouse.move(280, handleBox.y + 100, { steps: 5 })
  await page.mouse.up()
  await expect.poll(async () => (await sidebar.boundingBox())?.width ?? 0).toBeGreaterThanOrEqual(275)

  // Brand icon has enlarged robin's eggshell tile
  const brandBox = await page.getByTestId('owly-brand-icon').boundingBox()
  expect(brandBox?.width).toBeCloseTo(37, 1)

  // Codex Usage panel collapses cleanly on Settings -> Providers
  await page.goto('/#/settings/providers')
  await expect(page.getByTestId('codex-usage-body')).toBeVisible()
  await page.getByTestId('codex-usage-toggle').click()
  await expect(page.getByTestId('codex-usage-body')).toHaveCount(0)
  await expect(page.getByTestId('codex-plan-badge')).toBeVisible()
})
