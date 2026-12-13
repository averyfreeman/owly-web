import { describe, expect, it } from 'vitest'
import { MASKED_SECRET_SENTINEL, getSchemaField } from '@/lib/config-schema'
import {
  coerceFieldValue,
  computeConfigDiff,
  defaultValueForField,
  deleteConfigValue,
  getConfigValue,
  listPresentSections,
  listUnknownKeysInSection,
  parseTomlConfig,
  serializeTomlConfig,
  setConfigValue,
} from '@/lib/toml-config'

const SAMPLE_TOML = `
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
allowed_commands = [
  "git",
  "rg",
  "ls",
]

[security.sandbox]
enabled = true
backend = "auto"

[channels_config.matrix]
homeserver = "https://matrix.org"
access_token = "***MASKED***"
allowed_users = ["@alice:matrix.org"]

[tunnel.cloudflare]
token = "***MASKED***"

[custom_extension]
keep_me = "preserved"
`

describe('toml-config safe round-trip & diffing', () => {
  it('parses nested sub-tables, multiline arrays, numbers, booleans, and strings cleanly', () => {
    const parsed = parseTomlConfig(SAMPLE_TOML)
    expect(parsed.ok).toBe(true)
    if (!parsed.ok)
      return

    expect(getConfigValue(parsed.doc, '_root', 'default_provider')).toBe('openai')
    expect(getConfigValue(parsed.doc, '_root', 'default_temperature')).toBe(0.7)
    expect(getConfigValue(parsed.doc, 'agent', 'parallel_tools')).toBe(true)
    expect(getConfigValue(parsed.doc, 'autonomy', 'allowed_commands')).toEqual(['git', 'rg', 'ls'])
    expect(getConfigValue(parsed.doc, 'security.sandbox', 'backend')).toBe('auto')
    expect(getConfigValue(parsed.doc, 'channels_config.matrix', 'homeserver')).toBe('https://matrix.org')
    expect(getConfigValue(parsed.doc, 'tunnel.cloudflare', 'token')).toBe(MASKED_SECRET_SENTINEL)
  })

  it('returns an explicit syntax error on malformed TOML', () => {
    const bad = parseTomlConfig('[agent\nmax_tool_iterations = ')
    expect(bad.ok).toBe(false)
    if (!bad.ok)
      expect(bad.error.length).toBeGreaterThan(0)
  })

  it('round-trips updates cleanly without corrupting untouched sections or masked secrets', () => {
    const parsed = parseTomlConfig(SAMPLE_TOML)
    expect(parsed.ok).toBe(true)
    if (!parsed.ok)
      return

    let updated = setConfigValue(parsed.doc, 'agent', 'max_tool_iterations', 35)
    updated = setConfigValue(updated, 'security.sandbox', 'backend', 'docker')
    updated = setConfigValue(updated, 'storage.provider.config', 'provider', 'postgres')

    const tomlOut = serializeTomlConfig(updated)
    const reparsed = parseTomlConfig(tomlOut)
    expect(reparsed.ok).toBe(true)
    if (!reparsed.ok)
      return

    expect(getConfigValue(reparsed.doc, 'agent', 'max_tool_iterations')).toBe(35)
    expect(getConfigValue(reparsed.doc, 'security.sandbox', 'backend')).toBe('docker')
    expect(getConfigValue(reparsed.doc, 'storage.provider.config', 'provider')).toBe('postgres')
    // Untouched sections and masked secrets remain intact
    expect(getConfigValue(reparsed.doc, '_root', 'api_key')).toBe(MASKED_SECRET_SENTINEL)
    expect(getConfigValue(reparsed.doc, 'channels_config.matrix', 'access_token')).toBe(MASKED_SECRET_SENTINEL)
    expect(getConfigValue(reparsed.doc, 'tunnel.cloudflare', 'token')).toBe(MASKED_SECRET_SENTINEL)
    expect(getConfigValue(reparsed.doc, 'custom_extension', 'keep_me')).toBe('preserved')

    // Deleting a key removes only that key
    const afterDelete = deleteConfigValue(reparsed.doc, 'custom_extension', 'keep_me')
    expect(getConfigValue(afterDelete, 'custom_extension', 'keep_me')).toBeUndefined()
    expect(getConfigValue(afterDelete, 'agent', 'max_tool_iterations')).toBe(35)
  })

  it('computes accurate modifiedFields, dirtySections, newlyRiskyFields, and requiresRestart', () => {
    const parsed = parseTomlConfig(SAMPLE_TOML)
    expect(parsed.ok).toBe(true)
    if (!parsed.ok)
      return

    // Safe hot-reloaded edit -> no restart, no newly risky fields
    const hotEdit = setConfigValue(parsed.doc, 'agent', 'max_tool_iterations', 40)
    const hotDiff = computeConfigDiff(parsed.doc, hotEdit)
    expect(hotDiff.modifiedFields).toHaveLength(1)
    expect(hotDiff.dirtySections.has('agent')).toBe(true)
    expect(hotDiff.requiresRestart).toBe(false)
    expect(hotDiff.newlyRiskyFields).toHaveLength(0)

    // Risky edit -> autonomy.level = "full" & channels_config.matrix.allowed_users = ["*"]
    let risky = setConfigValue(parsed.doc, 'autonomy', 'level', 'full')
    risky = setConfigValue(risky, 'channels_config.matrix', 'allowed_users', ['*'])
    const riskyDiff = computeConfigDiff(parsed.doc, risky)
    expect(riskyDiff.modifiedFields).toHaveLength(2)
    expect(riskyDiff.dirtySections.has('autonomy')).toBe(true)
    expect(riskyDiff.dirtySections.has('channels_config.matrix')).toBe(true)
    expect(riskyDiff.requiresRestart).toBe(true)
    expect(riskyDiff.newlyRiskyFields.map(f => `${f.section}.${f.key}`)).toEqual([
      'autonomy.level',
      'channels_config.matrix.allowed_users',
    ])
  })

  it('enumerates present sections, unknown keys, and coerces/defaults typed fields', () => {
    const parsed = parseTomlConfig(SAMPLE_TOML)
    expect(parsed.ok).toBe(true)
    if (!parsed.ok)
      return

    const sections = listPresentSections(parsed.doc)
    expect(sections).toContain('_root')
    expect(sections).toContain('security.sandbox')
    expect(sections).toContain('custom_extension')

    const unknownCustom = listUnknownKeysInSection(parsed.doc, 'custom_extension')
    expect(unknownCustom).toEqual([{ key: 'keep_me', value: 'preserved' }])

    const tempField = getSchemaField('_root', 'default_temperature')!
    expect(defaultValueForField(tempField)).toBe(0.7)
    expect(coerceFieldValue(tempField, '9.5')).toBe(2)

    const wsField = getSchemaField('autonomy', 'workspace_only')!
    expect(defaultValueForField(wsField)).toBe(true)
    expect(coerceFieldValue(wsField, 'false')).toBe(false)
  })
})
