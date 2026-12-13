import { describe, expect, it } from 'vitest'
import {
  ACTIVE_PROVIDER_LABELS,
  ACTIVE_PROVIDER_OPTIONS,
  RESTART_REQUIRED_SECTIONS,
  SCHEMA_FIELDS,
  SECTION_CATEGORIES,
  fieldRequiresRestart,
  getSchemaField,
  sectionMeta,
  type ConfigControlKind,
  type ConfigRiskTier,
} from '@/lib/config-schema'

const VALID_CONTROLS = new Set<ConfigControlKind>([
  'switch',
  'segmented',
  'select',
  'slider',
  'number',
  'chips',
  'path',
  'secret',
  'text',
  'textarea',
])

const VALID_RISK_TIERS = new Set<ConfigRiskTier>(['standard', 'advanced', 'danger'])

const CONTAINER_ONLY_SECTIONS = ['security', 'storage', 'agents']

const REQUIRED_FIELD_SECTIONS = [
  '_root',
  'agent',
  'autonomy',
  'security.sandbox',
  'security.resources',
  'security.audit',
  'security.otp',
  'security.estop',
  'gateway',
  'memory',
  'memory.qdrant',
  'storage.provider.config',
  'cost',
  'reliability',
  'runtime',
  'runtime.docker',
  'observability',
  'channels_config',
  'channels_config.telegram',
  'channels_config.discord',
  'channels_config.slack',
  'channels_config.matrix',
  'channels_config.irc',
  'channels_config.imessage',
  'channels_config.webhook',
  'browser',
  'browser.computer_use',
  'gui_verification',
  'web_fetch',
  'web_search',
  'http_request',
  'proxy',
  'tunnel',
  'tunnel.cloudflare',
  'tunnel.tailscale',
  'tunnel.ngrok',
  'tunnel.custom',
  'multimodal',
  'transcription',
  'tts',
  'skills',
  'scheduler',
  'cron',
  'hooks',
  'hooks.builtin',
  'heartbeat',
  'identity',
  'secrets',
  'composio',
  'one',
]

describe('config-schema metadata integrity', () => {
  it('covers every required backend configuration section and sub-table', () => {
    for (const section of REQUIRED_FIELD_SECTIONS) {
      expect(SCHEMA_FIELDS[section], `Missing SCHEMA_FIELDS["${section}"]`).toBeDefined()
      expect(SCHEMA_FIELDS[section].length, `Empty SCHEMA_FIELDS["${section}"]`).toBeGreaterThan(0)
      expect(sectionMeta[section], `Missing sectionMeta["${section}"]`).toBeDefined()
    }
    for (const container of CONTAINER_ONLY_SECTIONS) {
      expect(sectionMeta[container], `Missing sectionMeta["${container}"]`).toBeDefined()
    }
  })

  it('provides valid sectionMeta entries for every section in SCHEMA_FIELDS', () => {
    const validCategories = new Set<string>(SECTION_CATEGORIES)
    for (const sectionName of Object.keys(SCHEMA_FIELDS)) {
      const meta = sectionMeta[sectionName]
      expect(meta, `Missing sectionMeta for "${sectionName}"`).toBeDefined()
      expect(meta.label.trim().length, `Empty label for section "${sectionName}"`).toBeGreaterThan(0)
      expect(meta.icon.trim().length, `Empty icon for section "${sectionName}"`).toBeGreaterThan(0)
      expect(meta.description.trim().length, `Empty description for section "${sectionName}"`).toBeGreaterThan(0)
      expect(validCategories.has(meta.category), `Invalid category "${meta.category}" for section "${sectionName}"`).toBe(true)
    }
  })

  it('enforces required UX metadata, bounds, and warnings on every SchemaField', () => {
    for (const [sectionName, fields] of Object.entries(SCHEMA_FIELDS)) {
      const seenKeys = new Set<string>()
      for (const field of fields) {
        const id = `${sectionName}.${field.key}`

        expect(seenKeys.has(field.key), `Duplicate field key "${id}"`).toBe(false)
        seenKeys.add(field.key)

        expect(field.key.trim().length, `Empty key in "${sectionName}"`).toBeGreaterThan(0)
        expect(field.label.trim().length, `Empty label for "${id}"`).toBeGreaterThan(0)
        expect(field.description.trim().length, `Empty description for "${id}"`).toBeGreaterThan(0)
        expect(field.example.trim().length, `Empty example for "${id}"`).toBeGreaterThan(0)

        expect(VALID_CONTROLS.has(field.control), `Invalid control "${field.control}" for "${id}"`).toBe(true)
        expect(VALID_RISK_TIERS.has(field.riskTier), `Invalid riskTier "${field.riskTier}" for "${id}"`).toBe(true)
        expect(typeof field.requiresRestart, `requiresRestart must be boolean for "${id}"`).toBe('boolean')

        // Reject stale "synthetic-*" placeholder examples or defaults
        expect(field.example.toLowerCase(), `Stale synthetic placeholder in example for "${id}"`).not.toContain('synthetic-')
        if (field.default) {
          expect(field.default.toLowerCase(), `Stale synthetic placeholder in default for "${id}"`).not.toContain('synthetic-')
        }

        // Slider controls must define valid numeric bounds and step
        if (field.control === 'slider') {
          expect(typeof field.min, `Missing min on slider "${id}"`).toBe('number')
          expect(typeof field.max, `Missing max on slider "${id}"`).toBe('number')
          expect(typeof field.step, `Missing step on slider "${id}"`).toBe('number')
          expect(field.min!, `Slider min must be < max on "${id}"`).toBeLessThan(field.max!)
          expect(field.step!, `Slider step must be > 0 on "${id}"`).toBeGreaterThan(0)
        }

        // Select and segmented controls must define finite options
        if (field.control === 'select' || field.control === 'segmented') {
          expect(Array.isArray(field.options) && field.options.length > 0, `Missing options for "${id}"`).toBe(true)
        }

        // Danger-tier controls must explain the risk in plain English
        if (field.riskTier === 'danger') {
          expect(field.warning && field.warning.trim().length > 0, `Missing warning on danger field "${id}"`).toBe(true)
        }
      }
    }
  })

  it('exposes only the active ADR-0005 provider surface and omits pruned/shelved providers', () => {
    expect([...ACTIVE_PROVIDER_OPTIONS]).toEqual([
      'openai',
      'openai-codex',
      'openrouter',
      'gemini',
      'compatible',
    ])

    for (const provider of ACTIVE_PROVIDER_OPTIONS) {
      expect(ACTIVE_PROVIDER_LABELS[provider]?.trim().length).toBeGreaterThan(0)
    }

    const providerField = getSchemaField('_root', 'default_provider')
    expect(providerField?.options).toEqual([...ACTIVE_PROVIDER_OPTIONS])

    const omittedProviders = ['anthropic', 'ollama', 'glm', 'bedrock', 'copilot', 'telnyx']
    for (const omitted of omittedProviders) {
      expect(providerField?.options).not.toContain(omitted)
    }
  })

  it('resolves General/_root aliases and restart-required signaling accurately', () => {
    const viaGeneral = getSchemaField('General', 'default_provider')
    const viaRoot = getSchemaField('_root', 'default_provider')
    expect(viaGeneral).toEqual(viaRoot)

    expect(fieldRequiresRestart('General', 'default_provider')).toBe(true)
    expect(fieldRequiresRestart('General', 'default_model')).toBe(false)
    expect(fieldRequiresRestart('gateway', 'port')).toBe(true)
    expect(fieldRequiresRestart('agent', 'max_tool_iterations')).toBe(false)
    expect(fieldRequiresRestart('channels_config.telegram', 'bot_token')).toBe(true)
    expect(RESTART_REQUIRED_SECTIONS.has('gateway')).toBe(true)
    expect(RESTART_REQUIRED_SECTIONS.has('agent')).toBe(false)
  })
})
