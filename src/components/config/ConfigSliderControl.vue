<script setup lang="ts">
import { SliderRange, SliderRoot, SliderThumb, SliderTrack } from 'reka-ui'
import { computed } from 'vue'

const props = withDefaults(defineProps<{
  modelValue: number | string
  min: number
  max: number
  step?: number
  unit?: string
  disabled?: boolean
  ariaLabel?: string
  inputId?: string
}>(), {
  step: 1,
  disabled: false,
})

const emit = defineEmits<{
  'update:modelValue': [value: number]
}>()

const decimals = computed(() => {
  const stepStr = String(props.step)
  const idx = stepStr.indexOf('.')
  return idx === -1 ? 0 : stepStr.length - idx - 1
})

function clampAndRound(raw: number): number {
  if (!Number.isFinite(raw))
    return props.min
  const clamped = Math.min(props.max, Math.max(props.min, raw))
  const factor = 10 ** decimals.value
  return Math.round(clamped * factor) / factor
}

const numericValue = computed(() => {
  const parsed = typeof props.modelValue === 'number'
    ? props.modelValue
    : Number.parseFloat(String(props.modelValue))
  return clampAndRound(parsed)
})

const sliderValue = computed<number[]>({
  get: () => [numericValue.value],
  set: (values) => {
    const next = values[0]
    if (next !== undefined)
      emit('update:modelValue', clampAndRound(next))
  },
})

function onNumberInput(event: Event) {
  const target = event.target as HTMLInputElement
  const parsed = Number.parseFloat(target.value)
  if (!Number.isFinite(parsed))
    return
  emit('update:modelValue', clampAndRound(parsed))
}

function onNumberBlur(event: Event) {
  const target = event.target as HTMLInputElement
  const parsed = Number.parseFloat(target.value)
  const clamped = clampAndRound(Number.isFinite(parsed) ? parsed : props.min)
  target.value = String(clamped)
  emit('update:modelValue', clamped)
}
</script>

<template>
  <div class="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-4">
    <div class="flex-1 space-y-1">
      <SliderRoot
        v-model="sliderValue"
        :min="min"
        :max="max"
        :step="step"
        :disabled="disabled"
        class="relative flex h-5 w-full touch-none select-none items-center"
      >
        <SliderTrack class="relative h-1.5 w-full grow overflow-hidden rounded-full bg-muted">
          <SliderRange class="absolute h-full bg-primary" />
        </SliderTrack>
        <SliderThumb
          :aria-label="ariaLabel || 'Slider value'"
          class="block size-4 rounded-full border-2 border-primary bg-background shadow transition-transform hover:scale-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50"
        />
      </SliderRoot>
      <div class="flex justify-between text-[11px] text-muted-foreground tabular-nums">
        <span>{{ min }}{{ unit ? ` ${unit}` : '' }}</span>
        <span>{{ max }}{{ unit ? ` ${unit}` : '' }}</span>
      </div>
    </div>

    <div class="flex items-center gap-1.5">
      <input
        :id="inputId"
        type="number"
        :value="numericValue"
        :min="min"
        :max="max"
        :step="step"
        :disabled="disabled"
        :aria-label="ariaLabel"
        class="w-24 rounded-lg border border-border bg-background px-2.5 py-1.5 text-right font-mono text-sm tabular-nums text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
        data-testid="slider-number-input"
        @input="onNumberInput"
        @blur="onNumberBlur"
      >
      <span
        v-if="unit"
        class="inline-flex items-center rounded-md border border-border/70 bg-muted/60 px-2 py-1 text-xs font-medium text-muted-foreground"
        data-testid="slider-unit-badge"
      >
        {{ unit }}
      </span>
    </div>
  </div>
</template>
