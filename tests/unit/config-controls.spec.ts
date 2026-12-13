import type { SchemaField } from '@/lib/config-schema'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, ref } from 'vue'
import ConfigChipListControl from '@/components/config/ConfigChipListControl.vue'
import ConfigFieldRow from '@/components/config/ConfigFieldRow.vue'
import ConfigPathControl from '@/components/config/ConfigPathControl.vue'
import ConfigSecretControl from '@/components/config/ConfigSecretControl.vue'
import { MASKED_SECRET_SENTINEL } from '@/lib/config-schema'
import ConfigSegmentedControl from '@/components/config/ConfigSegmentedControl.vue'
import ConfigSliderControl from '@/components/config/ConfigSliderControl.vue'
import EndpointProviderSetupDialog from '@/components/providers/EndpointProviderSetupDialog.vue'
import { useAuthStore } from '@/stores/auth'

async function flushUi() {
  await Promise.resolve()
  await nextTick()
  await new Promise(resolve => setTimeout(resolve, 0))
  await nextTick()
}

describe('ergonomic config control primitives', () => {
  let host: HTMLDivElement

  beforeEach(() => {
    host = document.createElement('div')
    document.body.appendChild(host)
  })

  afterEach(() => {
    vi.restoreAllMocks()
    host.remove()
    document.body.innerHTML = ''
  })

  it('ConfigSliderControl clamps values to [min, max], respects step precision, and renders unit badge', async () => {
    const value = ref(0.7)
    const app = createApp({
      render: () => h(ConfigSliderControl, {
        'modelValue': value.value,
        'min': 0,
        'max': 2,
        'step': 0.1,
        'unit': 's',
        'ariaLabel': 'Temperature',
        'onUpdate:modelValue': (next: number) => {
          value.value = next
        },
      }),
    })
    app.mount(host)
    await flushUi()

    const unitBadge = host.querySelector('[data-testid="slider-unit-badge"]')
    expect(unitBadge?.textContent?.trim()).toBe('s')

    const numInput = host.querySelector<HTMLInputElement>('[data-testid="slider-number-input"]')!
    expect(numInput.value).toBe('0.7')

    // Above max clamps to 2
    numInput.value = '5.8'
    numInput.dispatchEvent(new Event('input'))
    await flushUi()
    expect(value.value).toBe(2)

    // Below min clamps to 0
    numInput.value = '-3'
    numInput.dispatchEvent(new Event('input'))
    await flushUi()
    expect(value.value).toBe(0)

    // Floating-point rounding stays clean at 1 decimal place
    numInput.value = '1.24'
    numInput.dispatchEvent(new Event('blur'))
    await flushUi()
    expect(value.value).toBe(1.2)

    app.unmount()
  })

  it('ConfigChipListControl adds, deduplicates, removes chips, supports suggestions, and warns on "*"', async () => {
    const items = ref<string[]>(['git'])
    const app = createApp({
      render: () => h(ConfigChipListControl, {
        'modelValue': items.value,
        'suggestions': ['git', 'npm', '*'],
        'onUpdate:modelValue': (next: string[]) => {
          items.value = next
        },
      }),
    })
    app.mount(host)
    await flushUi()

    const input = host.querySelector<HTMLInputElement>('[data-testid="chip-input"]')!
    // Add duplicate + new values via comma-separated Enter
    input.value = 'git, rg, rg, ls'
    input.dispatchEvent(new Event('input'))
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    await flushUi()
    expect(items.value).toEqual(['git', 'rg', 'ls'])

    // Wildcard caution not shown yet
    expect(host.querySelector('[data-testid="chip-wildcard-caution"]')).toBeNull()

    // Click "*" suggestion pill -> triggers wildcard caution
    const wildcardBtn = host.querySelector<HTMLButtonElement>('[data-testid="chip-suggestion-*"]')!
    wildcardBtn.click()
    await flushUi()
    expect(items.value).toContain('*')
    expect(host.querySelector('[data-testid="chip-wildcard-caution"]')).not.toBeNull()

    // Remove "rg" via × button
    const removeRg = host.querySelector<HTMLButtonElement>('[data-testid="chip-remove-rg"]')!
    removeRg.click()
    await flushUi()
    expect(items.value).toEqual(['git', 'ls', '*'])

    app.unmount()
  })

  it('ConfigSecretControl preserves masked secrets without echoing ***MASKED*** into inputs', async () => {
    const secret = ref(MASKED_SECRET_SENTINEL)
    const cleared = vi.fn()
    const app = createApp({
      render: () => h(ConfigSecretControl, {
        'modelValue': secret.value,
        'hasExisting': true,
        'onUpdate:modelValue': (next: string) => {
          secret.value = next
        },
        'onClear': cleared,
      }),
    })
    app.mount(host)
    await flushUi()

    // Starts in preserved state with no raw secret input containing ***MASKED***
    expect(host.querySelector('[data-testid="secret-preserved-state"]')).not.toBeNull()
    expect(host.querySelector('[data-testid="secret-input"]')).toBeNull()

    // Click Replace secret -> enters empty password input
    host.querySelector<HTMLButtonElement>('[data-testid="secret-replace-btn"]')!.click()
    await flushUi()
    const input = host.querySelector<HTMLInputElement>('[data-testid="secret-input"]')!
    expect(input.type).toBe('password')
    expect(input.value).toBe('')
    expect(secret.value).toBe('')

    // Click Keep existing -> returns to preserved state cleanly
    host.querySelector<HTMLButtonElement>('[data-testid="secret-keep-btn"]')!.click()
    await flushUi()
    expect(host.querySelector('[data-testid="secret-preserved-state"]')).not.toBeNull()
    expect(secret.value).toBe(MASKED_SECRET_SENTINEL)

    // Click Clear -> emits clear and clears value
    host.querySelector<HTMLButtonElement>('[data-testid="secret-clear-btn"]')!.click()
    await flushUi()
    expect(cleared).toHaveBeenCalledTimes(1)
    expect(secret.value).toBe('')

    app.unmount()
  })

  it('ConfigPathControl merges live host path suggestions with schema presets and updates on pick', async () => {
    const pathVal = ref('')
    const app = createApp({
      render: () => h(ConfigPathControl, {
        'modelValue': pathVal.value,
        'suggestions': ['/Users/avery/workspace/skills', './state/audit.log'],
        'hostSuggestions': {
          workspace_dir: '/Users/avery/workspace',
          skills_dir: '/Users/avery/workspace/skills',
        },
        'onUpdate:modelValue': (next: string) => {
          pathVal.value = next
        },
      }),
    })
    app.mount(host)
    await flushUi()

    host.querySelector<HTMLButtonElement>('[data-testid="path-suggestions-toggle"]')!.click()
    await flushUi()

    const items = host.querySelectorAll<HTMLButtonElement>('[data-testid="path-suggestion-item"]')
    // Deduplicated across hostSuggestions + suggestions: workspace, skills, audit.log = 3
    expect(items.length).toBe(3)
    items[0]!.click()
    await flushUi()
    expect(pathVal.value).toBe('/Users/avery/workspace')

    app.unmount()
  })

  it('ConfigSegmentedControl selects finite enum options with human labels', async () => {
    const mode = ref('supervised')
    const app = createApp({
      render: () => h(ConfigSegmentedControl, {
        'modelValue': mode.value,
        'options': ['readonly', 'supervised', 'full'],
        'optionLabels': {
          readonly: 'Read-Only',
          supervised: 'Supervised',
          full: 'Full Autonomy',
        },
        'unsafeValues': ['full'],
        'onUpdate:modelValue': (next: string) => {
          mode.value = next
        },
      }),
    })
    app.mount(host)
    await flushUi()

    const fullBtn = host.querySelector<HTMLButtonElement>('[data-testid="segment-option-full"]')!
    expect(fullBtn.textContent?.trim()).toBe('Full Autonomy')
    fullBtn.click()
    await flushUi()
    expect(mode.value).toBe('full')
    expect(fullBtn.getAttribute('aria-checked')).toBe('true')

    app.unmount()
  })

  it('ConfigFieldRow renders info tooltip content, badges, reset button, and conditional danger warning', async () => {
    const dangerField: SchemaField = {
      key: 'level',
      label: 'Autonomy level',
      description: 'Controls whether Owly asks before running mutating tools.',
      example: 'Choose "supervised" for daily work; avoid "full" unless isolated.',
      type: 'string',
      control: 'segmented',
      default: 'supervised',
      options: ['readonly', 'supervised', 'full'],
      riskTier: 'danger',
      unsafeValues: ['full'],
      warning: 'Full autonomy allows running commands and editing files without approval.',
      requiresRestart: true,
    }

    const currentValue = ref('supervised')
    const dirty = ref(false)
    const onReset = vi.fn()

    const app = createApp({
      render: () => h(ConfigFieldRow, {
        field: dangerField,
        value: currentValue.value,
        dirty: dirty.value,
        onReset,
      }, {
        default: () => h('div', 'control-slot'),
      }),
    })
    app.mount(host)
    await flushUi()

    // Badges rendered
    expect(host.querySelector('[data-testid="badge-danger"]')).not.toBeNull()
    expect(host.querySelector('[data-testid="badge-restart"]')).not.toBeNull()

    // Safe value -> inline danger warning hidden
    expect(host.querySelector('[data-testid="field-danger-warning"]')).toBeNull()

    // Open tooltip via trigger button -> renders What/Example/Default in portal
    host.querySelector<HTMLButtonElement>('[data-testid="field-info-trigger"]')!.click()
    await flushUi()
    const tooltip = document.body.querySelector('[data-testid="field-info-tooltip"]')
    expect(tooltip).not.toBeNull()
    expect(tooltip?.textContent).toContain('What it does')
    expect(tooltip?.textContent).toContain('Choose "supervised" for daily work')
    expect(tooltip?.textContent).toContain('supervised')

    // Switch to unsafe value + dirty -> inline warning banner and Reset button appear
    currentValue.value = 'full'
    dirty.value = true
    await flushUi()

    const warning = host.querySelector('[data-testid="field-danger-warning"]')
    expect(warning).not.toBeNull()
    expect(warning?.textContent).toContain('Full autonomy allows running commands')

    const resetBtn = host.querySelector<HTMLButtonElement>('[data-testid="field-reset-btn"]')!
    resetBtn.click()
    await flushUi()
    expect(onReset).toHaveBeenCalledTimes(1)

    app.unmount()
  })

  it('EndpointProviderSetupDialog tests endpoint, surfaces discovered models, and saves via PUT config', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const auth = useAuthStore()
    const fetchMock = vi.fn(async (path: string) => {
      if (path === '/api/providers/test') {
        return {
          ok: true,
          status: 'reachable',
          provider_id: 'compatible',
          endpoint: 'http://127.0.0.1:11434/v1',
          http_status: 200,
          latency_ms: 12,
          model_count: 1,
          sample_models: ['qwen3:8b'],
          message: 'Connected and listed 1 model(s).',
        }
      }
      if (path === '/api/providers/compatible/config') {
        return {
          status: 'ok',
          provider_id: 'compatible',
          default_provider: 'compatible',
          api_url: 'http://127.0.0.1:11434/v1',
          model: 'qwen3:8b',
          api_key_configured: false,
          restart_required: true,
        }
      }
      throw new Error(`Unexpected path: ${path}`)
    })
    auth.fetchWithAuth = fetchMock as typeof auth.fetchWithAuth

    const onSaved = vi.fn()
    const app = createApp({
      render: () => h(EndpointProviderSetupDialog, {
        open: true,
        providerId: 'compatible',
        onSaved,
      }),
    })
    app.use(pinia)
    app.mount(host)
    await flushUi()

    // Apply Ollama preset
    host.querySelector<HTMLButtonElement>('[data-testid="provider-preset-Ollama"]')!.click()
    await flushUi()
    const endpointInput = host.querySelector<HTMLInputElement>('[data-testid="provider-endpoint-input"]')!
    expect(endpointInput.value).toBe('http://127.0.0.1:11434/v1')

    // Click Test Connection
    host.querySelector<HTMLButtonElement>('[data-testid="provider-test-btn"]')!.click()
    await flushUi()
    expect(fetchMock).toHaveBeenCalledWith('/api/providers/test', expect.objectContaining({ method: 'POST' }))
    expect(host.querySelector('[data-testid="provider-test-result"]')?.textContent).toContain('Connection verified')

    // Click Save & Activate
    host.querySelector<HTMLButtonElement>('[data-testid="provider-save-btn"]')!.click()
    await flushUi()
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/providers/compatible/config',
      expect.objectContaining({ method: 'PUT' }),
    )
    expect(onSaved).toHaveBeenCalledTimes(1)

    app.unmount()
  })
})
