import { parse, stringify } from 'smol-toml'
import {
  SCHEMA_FIELDS,
  fieldRequiresRestart,
  getSchemaField,
  type SchemaField,
} from '@/lib/config-schema'

export type TomlDocument = Record<string, unknown>

export type ParseTomlResult =
  | { ok: true, doc: TomlDocument }
  | { ok: false, error: string }

export interface ModifiedConfigField {
  section: string
  key: string
  label: string
  previousValue: unknown
  nextValue: unknown
  requiresRestart: boolean
  isNewlyRisky: boolean
  warning?: string
}

export interface ConfigDiffSummary {
  modifiedFields: ModifiedConfigField[]
  dirtySections: Set<string>
  dirtyFieldKeys: Set<string>
  newlyRiskyFields: ModifiedConfigField[]
  requiresRestart: boolean
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null
    && typeof value === 'object'
    && !Array.isArray(value)
    && !(value instanceof Date)
}

export function deepCloneToml<T>(value: T): T {
  if (Array.isArray(value))
    return value.map(item => deepCloneToml(item)) as T
  if (value instanceof Date)
    return new Date(value.getTime()) as T
  if (isPlainRecord(value)) {
    const out: Record<string, unknown> = {}
    for (const [key, entry] of Object.entries(value)) {
      out[key] = deepCloneToml(entry)
    }
    return out as T
  }
  return value
}

function cloneDoc<T>(value: T): T {
  return deepCloneToml(value)
}

function normalizeSectionName(section: string): string {
  return section === 'General' || section === '' ? '_root' : section
}

function stripUndefined(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.filter(item => item !== undefined).map(stripUndefined)
  }
  if (isPlainRecord(value)) {
    const out: Record<string, unknown> = {}
    for (const [key, entry] of Object.entries(value)) {
      if (entry === undefined)
        continue
      const cleaned = stripUndefined(entry)
      if (isPlainRecord(cleaned) && Object.keys(cleaned).length === 0)
        continue
      out[key] = cleaned
    }
    return out
  }
  return value
}

/** Parse a TOML document using spec-compliant `smol-toml`. */
export function parseTomlConfig(raw: string): ParseTomlResult {
  try {
    const parsed = parse(raw || '')
    return {
      ok: true,
      doc: isPlainRecord(parsed) ? (parsed as TomlDocument) : {},
    }
  }
  catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Invalid TOML syntax',
    }
  }
}

/** Serialize a structured TOML document cleanly back to valid TOML. */
export function serializeTomlConfig(doc: TomlDocument): string {
  const cleaned = stripUndefined(doc) as TomlDocument
  return stringify(cleaned)
}

/** Read the object corresponding to a section (e.g. `_root`, `agent`, `security.sandbox`, `storage.provider.config`). */
export function getSectionObject(doc: TomlDocument, section: string): Record<string, unknown> {
  const normalized = normalizeSectionName(section)
  if (normalized === '_root') {
    const rootScalars: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(doc)) {
      if (!isPlainRecord(value))
        rootScalars[key] = value
    }
    return rootScalars
  }

  let cursor: unknown = doc
  for (const segment of normalized.split('.')) {
    if (!isPlainRecord(cursor))
      return {}
    cursor = cursor[segment]
  }
  return isPlainRecord(cursor) ? cursor : {}
}

/** Read a single key inside a section (supports dotted sub-tables). */
export function getConfigValue(doc: TomlDocument, section: string, key: string): unknown {
  const normalized = normalizeSectionName(section)
  if (normalized === '_root')
    return doc[key]
  const table = getSectionObject(doc, normalized)
  return table[key]
}

/** Return an updated clone of `doc` with `(section, key)` set to `value` (or removed if `undefined`). */
export function setConfigValue(
  doc: TomlDocument,
  section: string,
  key: string,
  value: unknown,
): TomlDocument {
  const next = cloneDoc(doc)
  const normalized = normalizeSectionName(section)

  if (normalized === '_root') {
    if (value === undefined)
      delete next[key]
    else
      next[key] = value
    return next
  }

  const segments = normalized.split('.')
  let cursor: Record<string, unknown> = next
  for (const segment of segments) {
    if (!isPlainRecord(cursor[segment])) {
      if (value === undefined)
        return next
      cursor[segment] = {}
    }
    cursor = cursor[segment] as Record<string, unknown>
  }

  if (value === undefined)
    delete cursor[key]
  else
    cursor[key] = value

  return next
}

/** Return an updated clone of `doc` with `(section, key)` deleted. */
export function deleteConfigValue(doc: TomlDocument, section: string, key: string): TomlDocument {
  return setConfigValue(doc, section, key, undefined)
}

/** Flatten all leaf (non-table) keys in `doc` into a map of `"section.key"` -> `{ section, key, value }`. */
function flattenLeaves(
  obj: Record<string, unknown>,
  prefix: string,
  out: Map<string, { section: string, key: string, value: unknown }>,
) {
  for (const [key, value] of Object.entries(obj)) {
    if (value === undefined)
      continue
    if (isPlainRecord(value)) {
      const nextPrefix = prefix ? `${prefix}.${key}` : key
      flattenLeaves(value, nextPrefix, out)
    }
    else {
      const section = prefix || '_root'
      out.set(`${section}.${key}`, { section, key, value })
    }
  }
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b))
    return true
  if (typeof a !== typeof b || a === null || b === null)
    return false
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length)
      return false
    return a.every((item, idx) => deepEqual(item, b[idx]))
  }
  if (isPlainRecord(a) && isPlainRecord(b)) {
    const keysA = Object.keys(a)
    const keysB = Object.keys(b)
    if (keysA.length !== keysB.length)
      return false
    return keysA.every(key => Object.prototype.hasOwnProperty.call(b, key) && deepEqual(a[key], b[key]))
  }
  return false
}

/** Check whether a field's current JS value matches any of its declared `unsafeValues`. */
export function isFieldValueUnsafe(field: SchemaField | undefined, value: unknown): boolean {
  if (!field)
    return false
  const unsafe = field.unsafeValues
  if (!unsafe || unsafe.length === 0)
    return false
  if (value === undefined || value === null)
    return false

  if (Array.isArray(value)) {
    return value.some(item => unsafe.includes(String(item).trim()))
  }

  const normalized = String(value).trim()
  if (!normalized)
    return false
  return unsafe.some(entry => normalized === entry)
}

/** Parse a SchemaField's string default into its native JS TOML type. */
export function defaultValueForField(field: SchemaField): unknown {
  if (field.default === undefined)
    return undefined
  const raw = field.default.trim()
  if (field.type === 'boolean')
    return raw === 'true'
  if (field.type === 'number') {
    const parsed = Number(raw)
    return Number.isFinite(parsed) ? parsed : 0
  }
  if (field.type === 'array') {
    try {
      const parsed = JSON.parse(raw)
      if (Array.isArray(parsed))
        return parsed.map(String)
    }
    catch {
      // Fall back to comma splitting
    }
    if (!raw || raw === '[]')
      return []
    return raw.split(',').map(part => part.trim()).filter(Boolean)
  }
  return raw
}

/** Coerce a user-supplied value into the SchemaField's expected JS TOML type. */
export function coerceFieldValue(field: SchemaField, raw: unknown): unknown {
  if (raw === undefined)
    return undefined
  if (field.type === 'boolean')
    return typeof raw === 'boolean' ? raw : String(raw).trim() === 'true'
  if (field.type === 'number') {
    const num = typeof raw === 'number' ? raw : Number(String(raw).trim())
    if (!Number.isFinite(num))
      return defaultValueForField(field) ?? 0
    if (typeof field.min === 'number' && num < field.min)
      return field.min
    if (typeof field.max === 'number' && num > field.max)
      return field.max
    return num
  }
  if (field.type === 'array') {
    if (Array.isArray(raw))
      return raw.map(item => String(item).trim()).filter(Boolean)
    return String(raw)
      .split(',')
      .map(part => part.trim())
      .filter(Boolean)
  }
  return String(raw)
}

/** List all sections that exist in `doc` (always includes `_root` if root keys exist). */
export function listPresentSections(doc: TomlDocument): string[] {
  const sections = new Set<string>()
  const leaves = new Map<string, { section: string, key: string, value: unknown }>()
  flattenLeaves(doc, '', leaves)
  for (const entry of leaves.values()) {
    sections.add(entry.section)
  }
  return [...sections]
}

/** List unknown/custom leaf keys in `section` not already defined in `SCHEMA_FIELDS[section]`. */
export function listUnknownKeysInSection(
  doc: TomlDocument,
  section: string,
): Array<{ key: string, value: unknown }> {
  const normalized = normalizeSectionName(section)
  const table = getSectionObject(doc, normalized)
  const knownKeys = new Set((SCHEMA_FIELDS[normalized] ?? []).map(field => field.key))

  const unknown: Array<{ key: string, value: unknown }> = []
  for (const [key, value] of Object.entries(table)) {
    if (isPlainRecord(value))
      continue
    if (!knownKeys.has(key))
      unknown.push({ key, value })
  }
  return unknown
}

/** Compute per-field, per-section, newly-risky, and restart-required diffs between two TOML docs. */
export function computeConfigDiff(
  original: TomlDocument,
  current: TomlDocument,
  restartSections?: ReadonlySet<string>,
  restartRootKeys?: ReadonlySet<string>,
): ConfigDiffSummary {
  const origLeaves = new Map<string, { section: string, key: string, value: unknown }>()
  const currLeaves = new Map<string, { section: string, key: string, value: unknown }>()
  flattenLeaves(original, '', origLeaves)
  flattenLeaves(current, '', currLeaves)

  const allIds = new Set<string>([...origLeaves.keys(), ...currLeaves.keys()])
  const modifiedFields: ModifiedConfigField[] = []
  const dirtySections = new Set<string>()
  const dirtyFieldKeys = new Set<string>()
  const newlyRiskyFields: ModifiedConfigField[] = []
  let requiresRestart = false

  for (const id of allIds) {
    const prev = origLeaves.get(id)
    const next = currLeaves.get(id)
    if (deepEqual(prev?.value, next?.value))
      continue

    const section = (next ?? prev)!.section
    const key = (next ?? prev)!.key
    const schema = getSchemaField(section, key)

    const rootPrefix = section.split('.')[0] ?? ''
    const fieldNeedsRestart = section === '_root'
      ? (restartRootKeys ? restartRootKeys.has(key) : fieldRequiresRestart(section, key))
      : (restartSections
          ? restartSections.has(section) || restartSections.has(rootPrefix)
          : fieldRequiresRestart(section, key))

    const wasUnsafe = isFieldValueUnsafe(schema, prev?.value)
    const isNowUnsafe = isFieldValueUnsafe(schema, next?.value)
    const isNewlyRisky = Boolean(schema?.riskTier === 'danger' && isNowUnsafe && !wasUnsafe)

    const entry: ModifiedConfigField = {
      section,
      key,
      label: schema?.label ?? key,
      previousValue: prev?.value,
      nextValue: next?.value,
      requiresRestart: fieldNeedsRestart,
      isNewlyRisky,
      warning: schema?.warning,
    }

    modifiedFields.push(entry)
    dirtySections.add(section)
    dirtyFieldKeys.add(`${section}.${key}`)
    if (isNewlyRisky)
      newlyRiskyFields.push(entry)
    if (fieldNeedsRestart)
      requiresRestart = true
  }

  return {
    modifiedFields,
    dirtySections,
    dirtyFieldKeys,
    newlyRiskyFields,
    requiresRestart,
  }
}

/** Format a TOML leaf value compactly for human-readable diff previews. */
export function formatDiffValue(value: unknown): string {
  if (value === undefined)
    return '(unset)'
  if (Array.isArray(value))
    return `[${value.map(item => JSON.stringify(item)).join(', ')}]`
  if (typeof value === 'string')
    return value === '' ? '""' : value
  return String(value)
}
