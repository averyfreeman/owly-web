<script setup lang="ts">
import type { ConfigSectionCategory, SchemaField } from '@/lib/config-schema'
import type { TomlDocument } from '@/lib/toml-config'
import { Icon } from '@iconify/vue'
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { onBeforeRouteLeave } from 'vue-router'
import ConfigChipListControl from '@/components/config/ConfigChipListControl.vue'
import ConfigFieldRow from '@/components/config/ConfigFieldRow.vue'
import ConfigPathControl from '@/components/config/ConfigPathControl.vue'
import ConfigSecretControl from '@/components/config/ConfigSecretControl.vue'
import ConfigSegmentedControl from '@/components/config/ConfigSegmentedControl.vue'
import ConfigSliderControl from '@/components/config/ConfigSliderControl.vue'
import DiscardChangesDialog from '@/components/DiscardChangesDialog.vue'
import { Switch } from '@/components/ui/switch'
import {
  MASKED_SECRET_SENTINEL,
  RESTART_REQUIRED_SECTIONS,
  SCHEMA_FIELDS,
  SECTION_CATEGORIES,
  sectionMeta,
} from '@/lib/config-schema'
import {
  coerceFieldValue,
  computeConfigDiff,
  deepCloneToml,
  defaultValueForField,
  deleteConfigValue,
  formatDiffValue,
  getConfigValue,
  listPresentSections,
  listUnknownKeysInSection,
  parseTomlConfig,
  serializeTomlConfig,
  setConfigValue,
} from '@/lib/toml-config'
import { useAuthStore } from '@/stores/auth'

interface ConfigSchemaApiResponse {
  schema_version?: string
  restart_required_sections?: string[]
  restart_required_root_keys?: string[]
  path_suggestions?: Record<string, string>
}

interface NavSectionItem {
  id: string
  label: string
  icon: string
  description: string
  category: ConfigSectionCategory | 'Custom'
  requiresRestart: boolean
  dirtyCount: number
  matchCount: number
}

const auth = useAuthStore()
const discardDialog = ref<InstanceType<typeof DiscardChangesDialog>>()

const loading = ref(true)
const saving = ref(false)
const error = ref<string | null>(null)
const saveSuccess = ref(false)
const savedRestartRequired = ref(false)
const externalChangeDetected = ref(false)

const originalToml = ref('')
const originalDoc = ref<TomlDocument>({})
const draftDoc = ref<TomlDocument>({})

const editorMode = ref<'guided' | 'raw'>('guided')
const rawTomlDraft = ref('')
const rawTomlError = ref<string | null>(null)

const searchQuery = ref('')
const activeSection = ref('_root')
const expandedAdvanced = ref<Record<string, boolean>>({})

const liveRestartSections = ref<Set<string>>(new Set(RESTART_REQUIRED_SECTIONS))
const liveRestartRootKeys = ref<Set<string>>(
  new Set(['default_provider', 'api_key', 'api_url', 'default_temperature']),
)
const hostPathSuggestions = ref<Record<string, string>>({})

// Modals
const showReviewModal = ref(false)
const showDangerConfirmModal = ref(false)
const showAddKeyModal = ref(false)
const customKeySection = ref('_root')
const customKeyName = ref('')
const customKeyType = ref<'string' | 'number' | 'boolean' | 'array'>('string')
const customKeyValue = ref('')

let syncInterval: ReturnType<typeof setInterval> | null = null

const diff = computed(() =>
  computeConfigDiff(
    originalDoc.value,
    draftDoc.value,
    liveRestartSections.value,
    liveRestartRootKeys.value,
  ),
)

const hasChanges = computed(() => {
  if (editorMode.value === 'raw') {
    return rawTomlDraft.value !== originalToml.value && (rawTomlError.value !== null || diff.value.modifiedFields.length > 0)
  }
  return diff.value.modifiedFields.length > 0
})

const normalizedQuery = computed(() => searchQuery.value.trim().toLowerCase())

function fieldMatchesQuery(field: SchemaField, sectionId: string, query: string): boolean {
  if (!query)
    return true
  const meta = sectionMeta[sectionId]
  return (
    field.label.toLowerCase().includes(query)
    || field.key.toLowerCase().includes(query)
    || field.description.toLowerCase().includes(query)
    || field.example.toLowerCase().includes(query)
    || sectionId.toLowerCase().includes(query)
    || (meta?.label.toLowerCase().includes(query) ?? false)
  )
}

const allSectionIds = computed(() => {
  const known = Object.keys(SCHEMA_FIELDS)
  const present = listPresentSections(draftDoc.value)
  const merged = new Set<string>(known)
  for (const id of present) {
    merged.add(id)
  }
  return [...merged]
})

const dirtyCountBySection = computed(() => {
  const counts = new Map<string, number>()
  for (const item of diff.value.modifiedFields) {
    counts.set(item.section, (counts.get(item.section) ?? 0) + 1)
  }
  return counts
})

const groupedNavSections = computed(() => {
  const query = normalizedQuery.value
  const groups: Array<{ category: string, items: NavSectionItem[] }> = []
  const byCategory = new Map<string, NavSectionItem[]>()

  for (const id of allSectionIds.value) {
    const meta = sectionMeta[id]
    const fields = SCHEMA_FIELDS[id] ?? []
    const unknownKeys = listUnknownKeysInSection(draftDoc.value, id)

    let matchCount = fields.length + unknownKeys.length
    if (query) {
      const sectionHit = id.toLowerCase().includes(query)
        || (meta?.label.toLowerCase().includes(query) ?? false)
        || (meta?.description.toLowerCase().includes(query) ?? false)
      const matchingFields = fields.filter(f => fieldMatchesQuery(f, id, query)).length
      const matchingUnknown = unknownKeys.filter(u => u.key.toLowerCase().includes(query)).length
      matchCount = sectionHit ? fields.length + unknownKeys.length : matchingFields + matchingUnknown
      if (matchCount === 0)
        continue
    }

    const category = meta?.category ?? 'Custom'
    const item: NavSectionItem = {
      id,
      label: meta?.label ?? id,
      icon: meta?.icon ?? 'hugeicons:settings-01',
      description: meta?.description ?? 'Custom TOML configuration table',
      category,
      requiresRestart: meta?.requiresRestart ?? liveRestartSections.value.has(id.split('.')[0] ?? id),
      dirtyCount: dirtyCountBySection.value.get(id) ?? 0,
      matchCount,
    }
    const list = byCategory.get(category) ?? []
    list.push(item)
    byCategory.set(category, list)
  }

  for (const category of [...SECTION_CATEGORIES, 'Custom']) {
    const items = byCategory.get(category)
    if (items && items.length > 0)
      groups.push({ category, items })
  }

  return groups
})

watch([groupedNavSections, normalizedQuery], ([groups, query]) => {
  const allVisible = groups.flatMap(g => g.items)
  const visibleIds = new Set(allVisible.map(i => i.id))
  if (allVisible.length === 0)
    return

  if (query) {
    const exactOrPrefix = allVisible.find(
      item => item.id.toLowerCase() === query
        || item.label.toLowerCase() === query
        || item.id.toLowerCase().startsWith(query)
        || item.label.toLowerCase().startsWith(query),
    )
    if (exactOrPrefix) {
      activeSection.value = exactOrPrefix.id
      return
    }
  }

  if (!visibleIds.has(activeSection.value)) {
    activeSection.value = allVisible[0]?.id ?? '_root'
  }
})

const activeSectionMeta = computed(() => {
  const meta = sectionMeta[activeSection.value]
  return {
    id: activeSection.value,
    label: meta?.label ?? activeSection.value,
    icon: meta?.icon ?? 'hugeicons:settings-01',
    description: meta?.description ?? 'Custom TOML configuration table',
    requiresRestart: meta?.requiresRestart ?? liveRestartSections.value.has(activeSection.value.split('.')[0] ?? activeSection.value),
  }
})

const activeSectionFields = computed(() => {
  const fields = SCHEMA_FIELDS[activeSection.value] ?? []
  const query = normalizedQuery.value
  if (!query)
    return fields
  const meta = sectionMeta[activeSection.value]
  const sectionHit = activeSection.value.toLowerCase().includes(query)
    || (meta?.label.toLowerCase().includes(query) ?? false)
    || (meta?.description.toLowerCase().includes(query) ?? false)
  if (sectionHit)
    return fields
  return fields.filter(field => fieldMatchesQuery(field, activeSection.value, query))
})

const primaryFields = computed(() =>
  activeSectionFields.value.filter(field => field.riskTier !== 'advanced'),
)

const advancedFields = computed(() =>
  activeSectionFields.value.filter(field => field.riskTier === 'advanced'),
)

const isAdvancedExpanded = computed(() => {
  if (normalizedQuery.value.length > 0)
    return true
  if (expandedAdvanced.value[activeSection.value])
    return true
  return advancedFields.value.some(field =>
    diff.value.dirtyFieldKeys.has(`${activeSection.value}.${field.key}`),
  )
})

const activeUnknownKeys = computed(() => {
  const items = listUnknownKeysInSection(draftDoc.value, activeSection.value)
  const query = normalizedQuery.value
  if (!query)
    return items
  return items.filter(item => item.key.toLowerCase().includes(query))
})

function toggleAdvanced() {
  expandedAdvanced.value = {
    ...expandedAdvanced.value,
    [activeSection.value]: !isAdvancedExpanded.value,
  }
}

function isFieldDirty(section: string, key: string): boolean {
  return diff.value.dirtyFieldKeys.has(`${section}.${key}`)
}

function readFieldValue(field: SchemaField): unknown {
  const current = getConfigValue(draftDoc.value, activeSection.value, field.key)
  if (current !== undefined)
    return current
  return defaultValueForField(field)
}

function readBooleanValue(field: SchemaField): boolean {
  const value = readFieldValue(field)
  return typeof value === 'boolean' ? value : String(value) === 'true'
}

function readNumberValue(field: SchemaField): number {
  const value = readFieldValue(field)
  if (typeof value === 'number' && Number.isFinite(value))
    return value
  const parsed = Number(value)
  if (Number.isFinite(parsed))
    return parsed
  return field.min ?? 0
}

function readStringValue(field: SchemaField): string {
  const value = readFieldValue(field)
  if (value === undefined || value === null)
    return ''
  return String(value)
}

function readArrayValue(field: SchemaField): string[] {
  const value = readFieldValue(field)
  if (Array.isArray(value))
    return value.map(String)
  return []
}

function hasExistingSecret(field: SchemaField): boolean {
  const orig = getConfigValue(originalDoc.value, activeSection.value, field.key)
  return typeof orig === 'string' && orig.length > 0
}

function updateField(field: SchemaField, rawValue: unknown) {
  const coerced = coerceFieldValue(field, rawValue)
  draftDoc.value = setConfigValue(draftDoc.value, activeSection.value, field.key, coerced)
}

function clearSecretField(field: SchemaField) {
  draftDoc.value = deleteConfigValue(draftDoc.value, activeSection.value, field.key)
}

function resetFieldToDefault(field: SchemaField) {
  const fallback = defaultValueForField(field)
  if (fallback === undefined)
    draftDoc.value = deleteConfigValue(draftDoc.value, activeSection.value, field.key)
  else
    draftDoc.value = setConfigValue(draftDoc.value, activeSection.value, field.key, fallback)
}

function updateUnknownKey(key: string, rawText: string) {
  const trimmed = rawText.trim()
  let parsedValue: unknown = rawText
  if (trimmed === 'true')
    parsedValue = true
  else if (trimmed === 'false')
    parsedValue = false
  else if (/^-?\d+(?:\.\d+)?$/.test(trimmed))
    parsedValue = Number(trimmed)
  draftDoc.value = setConfigValue(draftDoc.value, activeSection.value, key, parsedValue)
}

function removeUnknownKey(key: string) {
  draftDoc.value = deleteConfigValue(draftDoc.value, activeSection.value, key)
}

function switchToRawMode() {
  rawTomlDraft.value = serializeTomlConfig(draftDoc.value)
  rawTomlError.value = null
  editorMode.value = 'raw'
}

function onRawTomlInput(event: Event) {
  const target = event.target as HTMLTextAreaElement
  rawTomlDraft.value = target.value
  const parsed = parseTomlConfig(rawTomlDraft.value)
  if (parsed.ok) {
    rawTomlError.value = null
    draftDoc.value = parsed.doc
  }
  else {
    rawTomlError.value = parsed.error
  }
}

function switchToGuidedMode() {
  const parsed = parseTomlConfig(rawTomlDraft.value)
  if (!parsed.ok) {
    rawTomlError.value = parsed.error
    return
  }
  rawTomlError.value = null
  draftDoc.value = parsed.doc
  editorMode.value = 'guided'
}

function openAddKeyModal() {
  customKeySection.value = activeSection.value
  customKeyName.value = ''
  customKeyType.value = 'string'
  customKeyValue.value = ''
  showAddKeyModal.value = true
}

function submitCustomKey() {
  const key = customKeyName.value.trim()
  const section = customKeySection.value.trim() || '_root'
  if (!key)
    return

  let value: unknown = customKeyValue.value
  if (customKeyType.value === 'boolean')
    value = customKeyValue.value.trim().toLowerCase() === 'true'
  else if (customKeyType.value === 'number')
    value = Number(customKeyValue.value.trim()) || 0
  else if (customKeyType.value === 'array')
    value = customKeyValue.value.split(',').map(v => v.trim()).filter(Boolean)

  draftDoc.value = setConfigValue(draftDoc.value, section, key, value)
  if (editorMode.value === 'raw')
    rawTomlDraft.value = serializeTomlConfig(draftDoc.value)
  activeSection.value = section
  showAddKeyModal.value = false
}

async function fetchConfig(silent = false) {
  if (!silent)
    loading.value = true
  if (!silent)
    error.value = null

  try {
    const response = await auth.fetchWithAuth<{ format: string, content: string }>('/api/config')
    const parsed = parseTomlConfig(response.content)
    if (!parsed.ok) {
      if (!silent)
        error.value = `Daemon returned unparseable TOML: ${parsed.error}`
      return
    }

    if (silent) {
      if (!hasChanges.value && response.content !== originalToml.value) {
        originalToml.value = response.content
        originalDoc.value = parsed.doc
        draftDoc.value = deepCloneToml(parsed.doc)
        if (editorMode.value === 'raw')
          rawTomlDraft.value = response.content
        externalChangeDetected.value = true
        setTimeout(() => {
          externalChangeDetected.value = false
        }, 4000)
      }
      else if (hasChanges.value && response.content !== originalToml.value) {
        externalChangeDetected.value = true
      }
    }
    else {
      originalToml.value = response.content
      originalDoc.value = parsed.doc
      draftDoc.value = deepCloneToml(parsed.doc)
      rawTomlDraft.value = response.content
      rawTomlError.value = null
    }
  }
  catch (err) {
    if (!silent)
      error.value = err instanceof Error ? err.message : 'Failed to load configuration'
  }
  finally {
    if (!silent)
      loading.value = false
  }
}

async function fetchLiveSchemaMetadata() {
  try {
    const schema = await auth.fetchWithAuth<ConfigSchemaApiResponse>('/api/config/schema')
    if (Array.isArray(schema.restart_required_sections) && schema.restart_required_sections.length > 0)
      liveRestartSections.value = new Set(schema.restart_required_sections)
    if (Array.isArray(schema.restart_required_root_keys) && schema.restart_required_root_keys.length > 0)
      liveRestartRootKeys.value = new Set(schema.restart_required_root_keys)
    if (schema.path_suggestions && typeof schema.path_suggestions === 'object')
      hostPathSuggestions.value = schema.path_suggestions
  }
  catch {
    // Gracefully fall back to bundled schema metadata on older daemons.
  }
}

function reloadFromDaemon() {
  externalChangeDetected.value = false
  void fetchConfig(false)
}

function discardChanges() {
  draftDoc.value = deepCloneToml(originalDoc.value)
  rawTomlDraft.value = originalToml.value
  rawTomlError.value = null
  externalChangeDetected.value = false
  showReviewModal.value = false
  showDangerConfirmModal.value = false
}

function requestSave() {
  if (!hasChanges.value || saving.value || rawTomlError.value)
    return
  if (diff.value.newlyRiskyFields.length > 0) {
    showDangerConfirmModal.value = true
    return
  }
  void commitSave()
}

async function commitSave() {
  showDangerConfirmModal.value = false
  showReviewModal.value = false
  saving.value = true
  error.value = null
  saveSuccess.value = false

  try {
    const tomlPayload = editorMode.value === 'raw'
      ? rawTomlDraft.value
      : serializeTomlConfig(draftDoc.value)

    const validation = parseTomlConfig(tomlPayload)
    if (!validation.ok) {
      error.value = `TOML syntax error: ${validation.error}`
      return
    }

    const res = await auth.fetchWithAuth<{ status?: string, restart_required?: boolean }>('/api/config', {
      method: 'PUT',
      headers: { 'Content-Type': 'text/plain' },
      body: tomlPayload,
    })

    originalToml.value = tomlPayload
    originalDoc.value = validation.doc
    draftDoc.value = deepCloneToml(validation.doc)
    rawTomlDraft.value = tomlPayload
    rawTomlError.value = null
    externalChangeDetected.value = false
    saveSuccess.value = true
    savedRestartRequired.value = res?.restart_required === true

    setTimeout(() => {
      saveSuccess.value = false
    }, 5000)
  }
  catch (err) {
    error.value = err instanceof Error ? err.message : 'Failed to save configuration'
  }
  finally {
    saving.value = false
  }
}

function handleKeyDown(event: KeyboardEvent) {
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
    event.preventDefault()
    requestSave()
  }
}

onBeforeRouteLeave(() => {
  if (saving.value)
    return false
  return !hasChanges.value || (discardDialog.value?.ask() ?? false)
})

onMounted(() => {
  void Promise.all([fetchConfig(false), fetchLiveSchemaMetadata()])
  window.addEventListener('keydown', handleKeyDown)
  syncInterval = setInterval(() => {
    void fetchConfig(true)
  }, 10_000)
})

onUnmounted(() => {
  window.removeEventListener('keydown', handleKeyDown)
  if (syncInterval !== null) {
    clearInterval(syncInterval)
    syncInterval = null
  }
})
</script>

<template>
  <DiscardChangesDialog
    ref="discardDialog"
    description="Your Configuration edits will be lost if you leave this page."
  />

  <div class="flex h-full flex-col overflow-hidden bg-background text-foreground">
    <!-- Top Bar -->
    <header class="shrink-0 border-b border-border/60 bg-background/95 px-5 py-4 backdrop-blur">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div class="min-w-0">
          <h1 class="text-lg font-semibold tracking-tight">Configuration</h1>
          <p class="text-xs text-muted-foreground">
            Adjust daemon behavior with guided controls, live examples, and safety guardrails.
          </p>
        </div>

        <div class="flex flex-wrap items-center gap-2">
          <div class="relative w-64 max-w-full">
            <Icon
              icon="hugeicons:search-01"
              class="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
            />
            <input
              v-model="searchQuery"
              type="search"
              aria-label="Search configuration"
              placeholder="Filter labels, keys, descriptions…"
              class="w-full rounded-lg border border-border bg-card/60 py-1.5 pl-8 pr-3 text-xs text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              data-testid="config-search-input"
            >
          </div>

          <button
            type="button"
            class="rounded-lg border border-border bg-background px-3 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            data-testid="config-add-custom-btn"
            @click="openAddKeyModal"
          >
            + Custom Key
          </button>

          <div
            role="tablist"
            aria-label="Configuration editor mode"
            class="inline-flex rounded-lg border border-border bg-muted/50 p-0.5 text-xs"
          >
            <button
              type="button"
              role="tab"
              :aria-selected="editorMode === 'guided'"
              class="rounded-md px-2.5 py-1 font-medium transition-colors"
              :class="editorMode === 'guided' ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'"
              data-testid="mode-guided-btn"
              @click="switchToGuidedMode"
            >
              Guided
            </button>
            <button
              type="button"
              role="tab"
              :aria-selected="editorMode === 'raw'"
              class="rounded-md px-2.5 py-1 font-medium transition-colors"
              :class="editorMode === 'raw' ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'"
              data-testid="mode-raw-btn"
              @click="switchToRawMode"
            >
              Raw TOML
            </button>
          </div>
        </div>
      </div>

      <!-- Status banners -->
      <div v-if="externalChangeDetected" class="mt-3 flex items-center justify-between gap-3 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
        <span>Configuration changed externally on disk.</span>
        <button
          type="button"
          class="rounded-md border border-amber-500/50 bg-background/80 px-2.5 py-1 font-medium hover:bg-background"
          @click="reloadFromDaemon"
        >
          Reload
        </button>
      </div>

      <div v-if="error" role="alert" class="mt-3 flex items-center justify-between gap-3 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
        <span>{{ error }}</span>
        <button type="button" class="underline" @click="error = null">Dismiss</button>
      </div>

      <div v-if="saveSuccess" role="status" class="mt-3 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-800 dark:text-emerald-300">
        Configuration saved cleanly.
        <strong v-if="savedRestartRequired"> Restart the daemon to apply structural changes.</strong>
      </div>
    </header>

    <!-- Loading state -->
    <div v-if="loading" class="flex flex-1 items-center justify-center p-8 text-sm text-muted-foreground">
      Loading daemon configuration…
    </div>

    <!-- Raw TOML Escape Hatch -->
    <div v-else-if="editorMode === 'raw'" class="flex flex-1 flex-col gap-3 overflow-hidden p-5">
      <div class="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <p>
          Power-user escape hatch synced with Guided Controls. Masked secrets (<code class="rounded bg-muted px-1 font-mono">{{ MASKED_SECRET_SENTINEL }}</code>) are preserved by the daemon unless replaced.
        </p>
        <span
          v-if="rawTomlError"
          role="alert"
          class="rounded-md border border-destructive/40 bg-destructive/10 px-2 py-0.5 font-medium text-destructive"
          data-testid="raw-toml-error"
        >
          TOML syntax error: {{ rawTomlError }}
        </span>
        <span
          v-else
          class="rounded-md border border-emerald-500/40 bg-emerald-500/10 px-2 py-0.5 font-medium text-emerald-700 dark:text-emerald-300"
          data-testid="raw-toml-valid"
        >
          Valid TOML
        </span>
      </div>

      <textarea
        :value="rawTomlDraft"
        spellcheck="false"
        aria-label="Raw TOML configuration"
        class="flex-1 resize-none rounded-xl border border-border bg-card/70 p-4 font-mono text-xs leading-relaxed text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        data-testid="raw-toml-textarea"
        @input="onRawTomlInput"
      />
    </div>

    <!-- Guided Subsection Layout -->
    <div v-else class="flex min-h-0 flex-1 flex-col md:flex-row">
      <!-- Left Subsection Navigation Rail -->
      <aside class="shrink-0 border-b border-border/60 bg-muted/20 md:w-72 md:overflow-y-auto md:border-b-0 md:border-r">
        <!-- Mobile compact section picker -->
        <div class="p-3 md:hidden">
          <label for="mobile-section-select" class="sr-only">Configuration section</label>
          <select
            id="mobile-section-select"
            v-model="activeSection"
            class="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground"
          >
            <optgroup v-for="group in groupedNavSections" :key="group.category" :label="group.category">
              <option v-for="item in group.items" :key="item.id" :value="item.id">
                {{ item.label }}{{ item.dirtyCount > 0 ? ` (${item.dirtyCount} edited)` : '' }}
              </option>
            </optgroup>
          </select>
        </div>

        <!-- Desktop categorized rail -->
        <nav aria-label="Configuration sections" class="hidden space-y-5 p-3 md:block">
          <div v-if="groupedNavSections.length === 0" class="px-2 py-6 text-center text-xs text-muted-foreground">
            No settings match "{{ searchQuery }}".
          </div>

          <div v-for="group in groupedNavSections" :key="group.category" class="space-y-1">
            <p class="px-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              {{ group.category }}
            </p>
            <button
              v-for="item in group.items"
              :key="item.id"
              type="button"
              class="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition-colors"
              :class="activeSection === item.id
                ? 'bg-primary/10 font-medium text-foreground ring-1 ring-primary/30'
                : 'text-muted-foreground hover:bg-muted/70 hover:text-foreground'"
              :data-testid="`nav-section-${item.id}`"
              @click="activeSection = item.id"
            >
              <span class="flex min-w-0 items-center gap-2">
                <Icon :icon="item.icon" class="size-4 shrink-0 opacity-80" />
                <span class="truncate">{{ item.label }}</span>
              </span>

              <span class="flex shrink-0 items-center gap-1">
                <span
                  v-if="item.dirtyCount > 0"
                  class="rounded-full bg-amber-500 px-1.5 py-0.5 text-[10px] font-semibold leading-none text-white tabular-nums"
                  :title="`${item.dirtyCount} unsaved edit(s)`"
                >
                  {{ item.dirtyCount }}
                </span>
                <span
                  v-if="item.requiresRestart"
                  class="text-[11px] text-amber-600 dark:text-amber-400"
                  title="Changes in this section require restarting the daemon"
                  aria-label="Restart required"
                >
                  ↻
                </span>
              </span>
            </button>
          </div>
        </nav>
      </aside>

      <!-- Active Section Fields -->
      <main class="min-w-0 flex-1 overflow-y-auto p-5 pb-28">
        <div class="mx-auto max-w-3xl space-y-6">
          <div class="flex flex-wrap items-start justify-between gap-3 border-b border-border/50 pb-4">
            <div class="space-y-1">
              <div class="flex flex-wrap items-center gap-2">
                <Icon :icon="activeSectionMeta.icon" class="size-5 text-foreground/80" />
                <h2 class="text-base font-semibold">{{ activeSectionMeta.label }}</h2>
                <code class="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">
                  {{ activeSection === '_root' ? '[root]' : `[${activeSection}]` }}
                </code>
                <span
                  v-if="activeSectionMeta.requiresRestart"
                  class="rounded-full border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-[10px] font-medium text-amber-700 dark:text-amber-300"
                >
                  Restart required on change
                </span>
              </div>
              <p class="text-xs text-muted-foreground">
                {{ activeSectionMeta.description }}
              </p>
            </div>
          </div>

          <!-- Primary (Standard & Danger) Fields -->
          <div v-if="primaryFields.length > 0" class="space-y-3">
            <ConfigFieldRow
              v-for="field in primaryFields"
              :key="`${activeSection}.${field.key}`"
              :field="field"
              :value="readFieldValue(field) as any"
              :dirty="isFieldDirty(activeSection, field.key)"
              :input-id="`cfg-${activeSection}-${field.key}`"
              @reset="resetFieldToDefault(field)"
            >
              <!-- Switch -->
              <div v-if="field.control === 'switch'" class="flex items-center gap-3">
                <Switch
                  :model-value="readBooleanValue(field)"
                  @update:model-value="updateField(field, $event)"
                />
                <span class="text-xs font-medium text-foreground">
                  {{ readBooleanValue(field) ? 'Enabled' : 'Disabled' }}
                </span>
              </div>

              <!-- Segmented -->
              <ConfigSegmentedControl
                v-else-if="field.control === 'segmented'"
                :model-value="readStringValue(field)"
                :options="field.options ?? []"
                :option-labels="field.optionLabels"
                :unsafe-values="field.unsafeValues"
                :aria-label="field.label"
                @update:model-value="updateField(field, $event)"
              />

              <!-- Select -->
              <select
                v-else-if="field.control === 'select'"
                :id="`cfg-${activeSection}-${field.key}`"
                :value="readStringValue(field)"
                class="w-full max-w-md rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                @change="updateField(field, ($event.target as HTMLSelectElement).value)"
              >
                <option v-for="option in field.options ?? []" :key="option" :value="option">
                  {{ field.optionLabels?.[option] ?? option }}
                </option>
              </select>

              <!-- Slider -->
              <ConfigSliderControl
                v-else-if="field.control === 'slider'"
                :input-id="`cfg-${activeSection}-${field.key}`"
                :model-value="readNumberValue(field)"
                :min="field.min ?? 0"
                :max="field.max ?? 100"
                :step="field.step ?? 1"
                :unit="field.unit"
                :aria-label="field.label"
                @update:model-value="updateField(field, $event)"
              />

              <!-- Number -->
              <div v-else-if="field.control === 'number'" class="flex items-center gap-2">
                <input
                  :id="`cfg-${activeSection}-${field.key}`"
                  type="number"
                  :value="readNumberValue(field)"
                  :min="field.min"
                  :max="field.max"
                  :step="field.step ?? 1"
                  class="w-40 rounded-lg border border-border bg-background px-3 py-1.5 font-mono text-sm tabular-nums text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  @input="updateField(field, ($event.target as HTMLInputElement).value)"
                >
                <span
                  v-if="field.unit"
                  class="rounded-md border border-border/70 bg-muted/60 px-2 py-1 text-xs text-muted-foreground"
                >
                  {{ field.unit }}
                </span>
              </div>

              <!-- Chips -->
              <ConfigChipListControl
                v-else-if="field.control === 'chips'"
                :input-id="`cfg-${activeSection}-${field.key}`"
                :model-value="readArrayValue(field)"
                :suggestions="field.suggestions"
                @update:model-value="updateField(field, $event)"
              />

              <!-- Path -->
              <ConfigPathControl
                v-else-if="field.control === 'path'"
                :input-id="`cfg-${activeSection}-${field.key}`"
                :model-value="readStringValue(field)"
                :suggestions="field.suggestions"
                :host-suggestions="hostPathSuggestions"
                @update:model-value="updateField(field, $event)"
              />

              <!-- Secret -->
              <ConfigSecretControl
                v-else-if="field.control === 'secret'"
                :input-id="`cfg-${activeSection}-${field.key}`"
                :model-value="readStringValue(field)"
                :has-existing="hasExistingSecret(field)"
                @update:model-value="updateField(field, $event)"
                @clear="clearSecretField(field)"
              />

              <!-- Textarea -->
              <textarea
                v-else-if="field.control === 'textarea'"
                :id="`cfg-${activeSection}-${field.key}`"
                :value="readStringValue(field)"
                rows="3"
                class="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                @input="updateField(field, ($event.target as HTMLTextAreaElement).value)"
              />

              <!-- Text -->
              <div v-else class="space-y-1.5">
                <input
                  :id="`cfg-${activeSection}-${field.key}`"
                  type="text"
                  :value="readStringValue(field)"
                  :list="field.suggestions?.length ? `list-${activeSection}-${field.key}` : undefined"
                  class="w-full rounded-lg border border-border bg-background px-3 py-1.5 font-mono text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  @input="updateField(field, ($event.target as HTMLInputElement).value)"
                >
                <datalist v-if="field.suggestions?.length" :id="`list-${activeSection}-${field.key}`">
                  <option v-for="item in field.suggestions" :key="item" :value="item" />
                </datalist>
              </div>
            </ConfigFieldRow>
          </div>

          <!-- Progressive Disclosure: Advanced Fields -->
          <section v-if="advancedFields.length > 0" class="space-y-3">
            <button
              type="button"
              class="flex w-full items-center justify-between rounded-xl border border-dashed border-border bg-muted/30 px-4 py-2.5 text-left text-xs font-medium text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground"
              :aria-expanded="isAdvancedExpanded"
              data-testid="advanced-disclosure-toggle"
              @click="toggleAdvanced"
            >
              <span>
                {{ isAdvancedExpanded ? 'Hide' : 'Show' }} Advanced Settings ({{ advancedFields.length }})
              </span>
              <span aria-hidden="true">{{ isAdvancedExpanded ? '▴' : '▾' }}</span>
            </button>

            <div v-if="isAdvancedExpanded" class="space-y-3" data-testid="advanced-fields-panel">
              <ConfigFieldRow
                v-for="field in advancedFields"
                :key="`${activeSection}.${field.key}`"
                :field="field"
                :value="readFieldValue(field) as any"
                :dirty="isFieldDirty(activeSection, field.key)"
                :input-id="`cfg-${activeSection}-${field.key}`"
                @reset="resetFieldToDefault(field)"
              >
                <div v-if="field.control === 'switch'" class="flex items-center gap-3">
                  <Switch
                    :model-value="readBooleanValue(field)"
                    @update:model-value="updateField(field, $event)"
                  />
                  <span class="text-xs font-medium text-foreground">
                    {{ readBooleanValue(field) ? 'Enabled' : 'Disabled' }}
                  </span>
                </div>

                <ConfigSegmentedControl
                  v-else-if="field.control === 'segmented'"
                  :model-value="readStringValue(field)"
                  :options="field.options ?? []"
                  :option-labels="field.optionLabels"
                  :unsafe-values="field.unsafeValues"
                  :aria-label="field.label"
                  @update:model-value="updateField(field, $event)"
                />

                <select
                  v-else-if="field.control === 'select'"
                  :id="`cfg-${activeSection}-${field.key}`"
                  :value="readStringValue(field)"
                  class="w-full max-w-md rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  @change="updateField(field, ($event.target as HTMLSelectElement).value)"
                >
                  <option v-for="option in field.options ?? []" :key="option" :value="option">
                    {{ field.optionLabels?.[option] ?? option }}
                  </option>
                </select>

                <ConfigSliderControl
                  v-else-if="field.control === 'slider'"
                  :input-id="`cfg-${activeSection}-${field.key}`"
                  :model-value="readNumberValue(field)"
                  :min="field.min ?? 0"
                  :max="field.max ?? 100"
                  :step="field.step ?? 1"
                  :unit="field.unit"
                  :aria-label="field.label"
                  @update:model-value="updateField(field, $event)"
                />

                <div v-else-if="field.control === 'number'" class="flex items-center gap-2">
                  <input
                    :id="`cfg-${activeSection}-${field.key}`"
                    type="number"
                    :value="readNumberValue(field)"
                    :min="field.min"
                    :max="field.max"
                    :step="field.step ?? 1"
                    class="w-40 rounded-lg border border-border bg-background px-3 py-1.5 font-mono text-sm tabular-nums text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    @input="updateField(field, ($event.target as HTMLInputElement).value)"
                  >
                  <span
                    v-if="field.unit"
                    class="rounded-md border border-border/70 bg-muted/60 px-2 py-1 text-xs text-muted-foreground"
                  >
                    {{ field.unit }}
                  </span>
                </div>

                <ConfigChipListControl
                  v-else-if="field.control === 'chips'"
                  :input-id="`cfg-${activeSection}-${field.key}`"
                  :model-value="readArrayValue(field)"
                  :suggestions="field.suggestions"
                  @update:model-value="updateField(field, $event)"
                />

                <ConfigPathControl
                  v-else-if="field.control === 'path'"
                  :input-id="`cfg-${activeSection}-${field.key}`"
                  :model-value="readStringValue(field)"
                  :suggestions="field.suggestions"
                  :host-suggestions="hostPathSuggestions"
                  @update:model-value="updateField(field, $event)"
                />

                <ConfigSecretControl
                  v-else-if="field.control === 'secret'"
                  :input-id="`cfg-${activeSection}-${field.key}`"
                  :model-value="readStringValue(field)"
                  :has-existing="hasExistingSecret(field)"
                  @update:model-value="updateField(field, $event)"
                  @clear="clearSecretField(field)"
                />

                <textarea
                  v-else-if="field.control === 'textarea'"
                  :id="`cfg-${activeSection}-${field.key}`"
                  :value="readStringValue(field)"
                  rows="3"
                  class="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  @input="updateField(field, ($event.target as HTMLTextAreaElement).value)"
                />

                <div v-else class="space-y-1.5">
                  <input
                    :id="`cfg-${activeSection}-${field.key}`"
                    type="text"
                    :value="readStringValue(field)"
                    :list="field.suggestions?.length ? `list-adv-${activeSection}-${field.key}` : undefined"
                    class="w-full rounded-lg border border-border bg-background px-3 py-1.5 font-mono text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    @input="updateField(field, ($event.target as HTMLInputElement).value)"
                  >
                  <datalist v-if="field.suggestions?.length" :id="`list-adv-${activeSection}-${field.key}`">
                    <option v-for="item in field.suggestions" :key="item" :value="item" />
                  </datalist>
                </div>
              </ConfigFieldRow>
            </div>
          </section>

          <!-- Unknown / Custom TOML Keys Preserved in Section -->
          <section v-if="activeUnknownKeys.length > 0" class="space-y-2 rounded-xl border border-border/60 bg-card/40 p-4">
            <h3 class="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Custom keys in this section
            </h3>
            <div v-for="entry in activeUnknownKeys" :key="entry.key" class="flex flex-wrap items-center gap-2">
              <code class="min-w-36 rounded bg-muted px-2 py-1 font-mono text-xs text-foreground">{{ entry.key }}</code>
              <input
                type="text"
                :value="formatDiffValue(entry.value)"
                class="min-w-0 flex-1 rounded-lg border border-border bg-background px-2.5 py-1 font-mono text-xs text-foreground"
                @input="updateUnknownKey(entry.key, ($event.target as HTMLInputElement).value)"
              >
              <button
                type="button"
                class="rounded-md border border-border px-2 py-1 text-xs text-muted-foreground hover:border-destructive/50 hover:text-destructive"
                @click="removeUnknownKey(entry.key)"
              >
                Remove
              </button>
            </div>
          </section>
        </div>
      </main>
    </div>

    <!-- Sticky Save Bar -->
    <footer
      v-if="hasChanges"
      class="shrink-0 border-t border-border bg-background/95 px-5 py-3 shadow-lg backdrop-blur"
      data-testid="config-sticky-save-bar"
    >
      <div class="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3">
        <div class="flex flex-wrap items-center gap-2 text-xs">
          <span class="inline-flex items-center gap-1.5 font-medium text-foreground">
            <span class="size-2 rounded-full bg-amber-500" />
            {{ diff.modifiedFields.length }} unsaved change{{ diff.modifiedFields.length === 1 ? '' : 's' }}
          </span>
          <span
            v-if="diff.requiresRestart"
            class="rounded-full border border-amber-500/40 bg-amber-500/10 px-2.5 py-0.5 font-medium text-amber-700 dark:text-amber-300"
            data-testid="save-bar-restart-notice"
          >
            Restart required after save
          </span>
          <span
            v-if="diff.newlyRiskyFields.length > 0"
            class="rounded-full border border-destructive/40 bg-destructive/10 px-2.5 py-0.5 font-medium text-destructive"
          >
            {{ diff.newlyRiskyFields.length }} security guardrail change{{ diff.newlyRiskyFields.length === 1 ? '' : 's' }}
          </span>
        </div>

        <div class="flex items-center gap-2">
          <button
            type="button"
            class="rounded-lg border border-border px-3 py-1.5 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
            data-testid="config-discard-btn"
            @click="discardChanges"
          >
            Discard
          </button>
          <button
            type="button"
            class="rounded-lg border border-border px-3 py-1.5 text-xs font-medium text-foreground hover:bg-muted"
            data-testid="config-review-btn"
            @click="showReviewModal = true"
          >
            Review Changes
          </button>
          <button
            type="button"
            class="rounded-lg bg-primary px-4 py-1.5 text-xs font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-50"
            :disabled="saving || Boolean(rawTomlError)"
            data-testid="config-save-btn"
            @click="requestSave"
          >
            {{ saving ? 'Saving…' : 'Save (⌘S)' }}
          </button>
        </div>
      </div>
    </footer>

    <!-- Review Changes Modal -->
    <div
      v-if="showReviewModal"
      class="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="review-changes-title"
    >
      <div class="w-full max-w-xl space-y-4 rounded-2xl border border-border bg-background p-6 shadow-2xl">
        <div class="flex items-center justify-between">
          <h2 id="review-changes-title" class="text-base font-semibold">Review Changes</h2>
          <button type="button" class="rounded px-2 py-1 text-muted-foreground hover:bg-muted" @click="showReviewModal = false">×</button>
        </div>

        <div class="max-h-80 space-y-2 overflow-y-auto">
          <div
            v-for="item in diff.modifiedFields"
            :key="`${item.section}.${item.key}`"
            class="rounded-lg border border-border/70 bg-card/50 p-3 text-xs"
          >
            <div class="flex flex-wrap items-center justify-between gap-2">
              <span class="font-medium text-foreground">{{ item.label }}</span>
              <code class="font-mono text-[11px] text-muted-foreground">{{ item.section }}.{{ item.key }}</code>
            </div>
            <div class="mt-1.5 flex flex-wrap items-center gap-2 font-mono text-[11px]">
              <span class="rounded bg-muted px-1.5 py-0.5 text-muted-foreground line-through">
                {{ formatDiffValue(item.previousValue) }}
              </span>
              <span>→</span>
              <span class="rounded bg-primary/10 px-1.5 py-0.5 text-foreground">
                {{ formatDiffValue(item.nextValue) }}
              </span>
            </div>
          </div>
        </div>

        <div class="flex justify-end gap-2 border-t border-border/60 pt-3">
          <button type="button" class="rounded-lg border border-border px-3 py-1.5 text-xs" @click="showReviewModal = false">Close</button>
          <button type="button" class="rounded-lg bg-primary px-4 py-1.5 text-xs font-medium text-primary-foreground" @click="requestSave">Save Changes</button>
        </div>
      </div>
    </div>

    <!-- Danger Confirmation Modal -->
    <div
      v-if="showDangerConfirmModal"
      class="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="danger-confirm-title"
      data-testid="danger-confirm-modal"
    >
      <div class="w-full max-w-lg space-y-4 rounded-2xl border border-destructive/60 bg-background p-6 shadow-2xl">
        <h2 id="danger-confirm-title" class="text-base font-semibold text-destructive">
          Confirm weakened security settings
        </h2>
        <p class="text-xs leading-relaxed text-muted-foreground">
          You are about to save {{ diff.newlyRiskyFields.length }} high-impact change{{ diff.newlyRiskyFields.length === 1 ? '' : 's' }} that relax Owly’s default safety guardrails:
        </p>

        <ul class="max-h-64 space-y-2 overflow-y-auto">
          <li
            v-for="item in diff.newlyRiskyFields"
            :key="`${item.section}.${item.key}`"
            class="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-xs"
          >
            <p class="font-semibold text-destructive">
              {{ item.label }} (<code class="font-mono">{{ item.section }}.{{ item.key }} = {{ formatDiffValue(item.nextValue) }}</code>)
            </p>
            <p v-if="item.warning" class="mt-1 text-destructive/90">{{ item.warning }}</p>
          </li>
        </ul>

        <div class="flex justify-end gap-2 border-t border-border/60 pt-3">
          <button type="button" class="rounded-lg border border-border px-3.5 py-1.5 text-xs" @click="showDangerConfirmModal = false">
            Cancel
          </button>
          <button
            type="button"
            class="rounded-lg bg-destructive px-4 py-1.5 text-xs font-medium text-destructive-foreground"
            data-testid="danger-confirm-save-btn"
            @click="commitSave"
          >
            Confirm &amp; Save
          </button>
        </div>
      </div>
    </div>

    <!-- Add Custom Key Modal -->
    <div
      v-if="showAddKeyModal"
      class="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="add-custom-key-title"
    >
      <div class="w-full max-w-md space-y-4 rounded-2xl border border-border bg-background p-6 shadow-2xl">
        <div class="flex items-center justify-between">
          <h2 id="add-custom-key-title" class="text-base font-semibold">Add Custom TOML Key</h2>
          <button type="button" class="rounded px-2 py-1 text-muted-foreground hover:bg-muted" @click="showAddKeyModal = false">×</button>
        </div>

        <div class="space-y-3 text-xs">
          <div class="space-y-1">
            <label for="custom-section-input" class="block font-medium">Section (use `_root` for top-level)</label>
            <input
              id="custom-section-input"
              v-model="customKeySection"
              type="text"
              class="w-full rounded-lg border border-border bg-background px-3 py-1.5 font-mono text-sm"
            >
          </div>
          <div class="space-y-1">
            <label for="custom-key-input" class="block font-medium">Key name</label>
            <input
              id="custom-key-input"
              v-model="customKeyName"
              type="text"
              placeholder="e.g. custom_flag"
              class="w-full rounded-lg border border-border bg-background px-3 py-1.5 font-mono text-sm"
            >
          </div>
          <div class="space-y-1">
            <label for="custom-type-select" class="block font-medium">Value type</label>
            <select
              id="custom-type-select"
              v-model="customKeyType"
              class="w-full rounded-lg border border-border bg-background px-3 py-1.5 text-sm"
            >
              <option value="string">String</option>
              <option value="number">Number</option>
              <option value="boolean">Boolean (true/false)</option>
              <option value="array">String Array (comma-separated)</option>
            </select>
          </div>
          <div class="space-y-1">
            <label for="custom-value-input" class="block font-medium">Value</label>
            <input
              id="custom-value-input"
              v-model="customKeyValue"
              type="text"
              class="w-full rounded-lg border border-border bg-background px-3 py-1.5 font-mono text-sm"
            >
          </div>
        </div>

        <div class="flex justify-end gap-2 border-t border-border/60 pt-3">
          <button type="button" class="rounded-lg border border-border px-3 py-1.5 text-xs" @click="showAddKeyModal = false">Cancel</button>
          <button
            type="button"
            class="rounded-lg bg-primary px-4 py-1.5 text-xs font-medium text-primary-foreground disabled:opacity-50"
            :disabled="!customKeyName.trim()"
            @click="submitCustomKey"
          >
            Add Key
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
