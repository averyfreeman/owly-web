<script setup lang="ts">
import { computed, ref } from 'vue'

const props = withDefaults(defineProps<{
  modelValue: string[]
  suggestions?: string[]
  placeholder?: string
  disabled?: boolean
  warnOnWildcard?: boolean
  inputId?: string
}>(), {
  suggestions: () => [],
  placeholder: 'Type a value and press Enter…',
  disabled: false,
  warnOnWildcard: true,
})

const emit = defineEmits<{
  'update:modelValue': [value: string[]]
}>()

const draft = ref('')

const hasWildcard = computed(() => props.modelValue.includes('*'))

const availableSuggestions = computed(() => {
  const existing = new Set(props.modelValue)
  return props.suggestions.filter(item => !existing.has(item))
})

function addItems(raw: string) {
  if (props.disabled)
    return
  const parts = raw
    .split(',')
    .map(part => part.trim())
    .filter(part => part.length > 0)
  if (parts.length === 0)
    return

  const next = [...props.modelValue]
  let changed = false
  for (const item of parts) {
    if (!next.includes(item)) {
      next.push(item)
      changed = true
    }
  }
  if (changed)
    emit('update:modelValue', next)
}

function commitDraft() {
  if (!draft.value.trim())
    return
  addItems(draft.value)
  draft.value = ''
}

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Enter' || event.key === ',') {
    event.preventDefault()
    commitDraft()
    return
  }
  if (event.key === 'Backspace' && draft.value === '' && props.modelValue.length > 0) {
    emit('update:modelValue', props.modelValue.slice(0, -1))
  }
}

function removeItem(item: string) {
  if (props.disabled)
    return
  emit('update:modelValue', props.modelValue.filter(entry => entry !== item))
}

function addSuggestion(suggestion: string) {
  addItems(suggestion)
}
</script>

<template>
  <div class="space-y-2.5">
    <div
      class="flex min-h-10 flex-wrap items-center gap-1.5 rounded-lg border border-border bg-background px-2.5 py-1.5 focus-within:ring-2 focus-within:ring-ring"
      :class="{ 'opacity-60': disabled }"
    >
      <span
        v-for="item in modelValue"
        :key="item"
        class="inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-xs"
        :class="item === '*'
          ? 'border-destructive/50 bg-destructive/10 text-destructive'
          : 'border-border bg-muted/70 text-foreground'"
        data-testid="chip-item"
      >
        <span>{{ item }}</span>
        <button
          v-if="!disabled"
          type="button"
          class="ml-0.5 inline-flex size-4 items-center justify-center rounded text-muted-foreground hover:bg-background/80 hover:text-foreground"
          :aria-label="`Remove ${item}`"
          :data-testid="`chip-remove-${item}`"
          @click="removeItem(item)"
        >
          ×
        </button>
      </span>

      <input
        :id="inputId"
        v-model="draft"
        type="text"
        :placeholder="modelValue.length === 0 ? placeholder : 'Add another…'"
        :disabled="disabled"
        class="min-w-32 flex-1 bg-transparent py-0.5 text-sm text-foreground outline-none placeholder:text-muted-foreground"
        data-testid="chip-input"
        @keydown="onKeydown"
        @blur="commitDraft"
      >
    </div>

    <div
      v-if="availableSuggestions.length > 0 && !disabled"
      class="flex flex-wrap items-center gap-1.5"
      data-testid="chip-suggestions"
    >
      <span class="text-[11px] text-muted-foreground">Suggestions:</span>
      <button
        v-for="suggestion in availableSuggestions"
        :key="suggestion"
        type="button"
        class="rounded-full border border-dashed border-border bg-muted/40 px-2 py-0.5 font-mono text-[11px] text-muted-foreground transition-colors hover:border-foreground/40 hover:bg-muted hover:text-foreground"
        :data-testid="`chip-suggestion-${suggestion}`"
        @click="addSuggestion(suggestion)"
      >
        + {{ suggestion }}
      </button>
    </div>

    <div
      v-if="warnOnWildcard && hasWildcard"
      role="status"
      class="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-300"
      data-testid="chip-wildcard-caution"
    >
      <span class="font-bold" aria-hidden="true">!</span>
      <p>
        Wildcard <code class="rounded bg-background/60 px-1 font-mono">*</code> matches every entry. Replace it with explicit allowlisted values whenever possible.
      </p>
    </div>
  </div>
</template>
