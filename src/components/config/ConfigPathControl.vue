<script setup lang="ts">
import { computed, ref } from 'vue'

export interface PathSuggestionOption {
  label: string
  path: string
}

const props = withDefaults(defineProps<{
  modelValue: string
  suggestions?: string[]
  hostSuggestions?: Record<string, string>
  placeholder?: string
  disabled?: boolean
  inputId?: string
}>(), {
  suggestions: () => [],
  hostSuggestions: () => ({}),
  placeholder: '/path/to/file-or-directory',
  disabled: false,
})

const emit = defineEmits<{
  'update:modelValue': [value: string]
}>()

const menuOpen = ref(false)

const HOST_LABELS: Record<string, string> = {
  workspace_dir: 'Workspace directory',
  config_path: 'Config file',
  config_dir: 'Config directory',
  skills_dir: 'Local skills directory',
  runtime_trace_path: 'Runtime trace log',
  audit_log_path: 'Security audit log',
  estop_state_file: 'Emergency-stop state file',
}

const mergedSuggestions = computed<PathSuggestionOption[]>(() => {
  const seen = new Set<string>()
  const options: PathSuggestionOption[] = []

  for (const [key, rawPath] of Object.entries(props.hostSuggestions)) {
    const trimmed = rawPath?.trim()
    if (!trimmed || seen.has(trimmed))
      continue
    seen.add(trimmed)
    options.push({
      label: HOST_LABELS[key] ?? key,
      path: trimmed,
    })
  }

  for (const rawPath of props.suggestions) {
    const trimmed = rawPath.trim()
    if (!trimmed || seen.has(trimmed))
      continue
    seen.add(trimmed)
    options.push({
      label: 'Preset',
      path: trimmed,
    })
  }

  return options
})

function onInput(event: Event) {
  const target = event.target as HTMLInputElement
  emit('update:modelValue', target.value)
}

function selectPath(path: string) {
  emit('update:modelValue', path)
  menuOpen.value = false
}

function toggleMenu() {
  if (props.disabled)
    return
  menuOpen.value = !menuOpen.value
}
</script>

<template>
  <div class="relative space-y-1.5">
    <div class="flex items-stretch gap-2">
      <input
        :id="inputId"
        type="text"
        :value="modelValue"
        :placeholder="placeholder"
        :disabled="disabled"
        class="min-w-0 flex-1 rounded-lg border border-border bg-background px-3 py-1.5 font-mono text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
        data-testid="path-input"
        @input="onInput"
        @keydown.escape="menuOpen = false"
      >
      <button
        v-if="mergedSuggestions.length > 0"
        type="button"
        :disabled="disabled"
        :aria-expanded="menuOpen"
        class="shrink-0 rounded-lg border border-border bg-muted/50 px-2.5 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
        data-testid="path-suggestions-toggle"
        @click="toggleMenu"
      >
        Paths ▾
      </button>
    </div>

    <div
      v-if="menuOpen && mergedSuggestions.length > 0"
      role="listbox"
      class="z-20 max-h-56 overflow-y-auto rounded-lg border border-border bg-popover p-1 shadow-lg"
      data-testid="path-suggestions-menu"
    >
      <button
        v-for="option in mergedSuggestions"
        :key="option.path"
        type="button"
        role="option"
        :aria-selected="option.path === modelValue"
        class="flex w-full flex-col items-start rounded-md px-2.5 py-1.5 text-left transition-colors hover:bg-muted"
        :class="{ 'bg-muted/70': option.path === modelValue }"
        data-testid="path-suggestion-item"
        @click="selectPath(option.path)"
      >
        <span class="text-[11px] font-medium text-muted-foreground">{{ option.label }}</span>
        <span class="break-all font-mono text-xs text-foreground">{{ option.path }}</span>
      </button>
    </div>
  </div>
</template>
