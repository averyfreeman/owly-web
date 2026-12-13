<script setup lang="ts">
const props = withDefaults(defineProps<{
  modelValue: string
  options: string[]
  optionLabels?: Record<string, string>
  unsafeValues?: string[]
  disabled?: boolean
  ariaLabel?: string
}>(), {
  optionLabels: () => ({}),
  unsafeValues: () => [],
  disabled: false,
})

const emit = defineEmits<{
  'update:modelValue': [value: string]
}>()

function labelFor(option: string): string {
  return props.optionLabels[option] ?? option
}

function isUnsafe(option: string): boolean {
  return props.unsafeValues.includes(option)
}

function selectOption(option: string) {
  if (props.disabled)
    return
  emit('update:modelValue', option)
}
</script>

<template>
  <div
    role="radiogroup"
    :aria-label="ariaLabel"
    class="inline-flex flex-wrap gap-1 rounded-lg border border-border bg-muted/50 p-1"
  >
    <button
      v-for="option in options"
      :key="option"
      type="button"
      role="radio"
      :aria-checked="modelValue === option"
      :disabled="disabled"
      class="rounded-md px-3 py-1.5 text-xs font-medium transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
      :class="modelValue === option
        ? isUnsafe(option)
          ? 'bg-destructive text-destructive-foreground shadow-sm'
          : 'bg-background text-foreground shadow-sm ring-1 ring-border'
        : 'text-muted-foreground hover:text-foreground'"
      :data-testid="`segment-option-${option}`"
      @click="selectOption(option)"
    >
      {{ labelFor(option) }}
    </button>
  </div>
</template>
