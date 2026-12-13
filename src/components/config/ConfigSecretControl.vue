<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { MASKED_SECRET_SENTINEL } from '@/lib/config-schema'

const props = withDefaults(defineProps<{
  modelValue: string
  hasExisting?: boolean
  placeholder?: string
  disabled?: boolean
  allowClear?: boolean
  inputId?: string
}>(), {
  hasExisting: false,
  placeholder: 'Enter new secret value',
  disabled: false,
  allowClear: true,
})

const emit = defineEmits<{
  'update:modelValue': [value: string]
  clear: []
}>()

const replacing = ref(false)
const revealed = ref(false)
const hadExisting = ref(props.hasExisting || props.modelValue === MASKED_SECRET_SENTINEL)

const isPreservedMasked = computed(() => {
  if (replacing.value)
    return false
  return hadExisting.value || props.hasExisting || props.modelValue === MASKED_SECRET_SENTINEL
})

const editableValue = computed(() => {
  return props.modelValue === MASKED_SECRET_SENTINEL ? '' : props.modelValue
})

watch(() => [props.hasExisting, props.modelValue] as const, ([hasExisting, next]) => {
  if (hasExisting || next === MASKED_SECRET_SENTINEL)
    hadExisting.value = true
  if (next === MASKED_SECRET_SENTINEL) {
    replacing.value = false
    revealed.value = false
  }
})

function startReplacing() {
  if (props.disabled)
    return
  replacing.value = true
  revealed.value = false
  emit('update:modelValue', '')
}

function keepExisting() {
  replacing.value = false
  revealed.value = false
  emit('update:modelValue', MASKED_SECRET_SENTINEL)
}

function clearSecret() {
  if (props.disabled)
    return
  hadExisting.value = false
  replacing.value = true
  revealed.value = false
  emit('update:modelValue', '')
  emit('clear')
}

function onInput(event: Event) {
  const target = event.target as HTMLInputElement
  const next = target.value
  // Never echo the backend masked sentinel back as a user-entered secret.
  if (next === MASKED_SECRET_SENTINEL)
    return
  emit('update:modelValue', next)
}
</script>

<template>
  <div class="space-y-2">
    <div
      v-if="isPreservedMasked"
      class="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2"
      data-testid="secret-preserved-state"
    >
      <div class="flex items-center gap-2 text-xs text-muted-foreground">
        <span class="inline-block size-2 rounded-full bg-emerald-500" aria-hidden="true" />
        <span class="font-medium text-foreground">Stored secret preserved</span>
        <span class="hidden sm:inline">(encrypted at rest when enabled)</span>
      </div>
      <div class="flex items-center gap-1.5">
        <button
          type="button"
          :disabled="disabled"
          class="rounded-md border border-border bg-background px-2.5 py-1 text-xs font-medium text-foreground transition-colors hover:bg-muted disabled:opacity-50"
          data-testid="secret-replace-btn"
          @click="startReplacing"
        >
          Replace secret
        </button>
        <button
          v-if="allowClear"
          type="button"
          :disabled="disabled"
          class="rounded-md border border-border px-2.5 py-1 text-xs text-muted-foreground transition-colors hover:border-destructive/50 hover:text-destructive disabled:opacity-50"
          data-testid="secret-clear-btn"
          @click="clearSecret"
        >
          Clear
        </button>
      </div>
    </div>

    <div v-else class="flex flex-wrap items-center gap-2">
      <div class="relative min-w-0 flex-1">
        <input
          :id="inputId"
          :type="revealed ? 'text' : 'password'"
          :value="editableValue"
          :placeholder="placeholder"
          :disabled="disabled"
          autocomplete="new-password"
          class="w-full rounded-lg border border-border bg-background py-1.5 pl-3 pr-16 font-mono text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
          data-testid="secret-input"
          @input="onInput"
        >
        <button
          type="button"
          :disabled="disabled"
          class="absolute right-2 top-1/2 -translate-y-1/2 rounded px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
          :aria-label="revealed ? 'Hide secret' : 'Show secret'"
          data-testid="secret-reveal-btn"
          @click="revealed = !revealed"
        >
          {{ revealed ? 'Hide' : 'Show' }}
        </button>
      </div>

      <button
        v-if="hadExisting && replacing"
        type="button"
        :disabled="disabled"
        class="shrink-0 rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        data-testid="secret-keep-btn"
        @click="keepExisting"
      >
        Keep existing
      </button>
    </div>
  </div>
</template>
