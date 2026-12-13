<script setup lang="ts">
import type { SchemaField } from '@/lib/config-schema'
import { computed, ref } from 'vue'
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip'

const props = withDefaults(defineProps<{
  field: SchemaField
  value?: string | number | boolean | string[]
  dirty?: boolean
  isUnsafe?: boolean | undefined
  inputId?: string
}>(), {
  dirty: false,
  isUnsafe: undefined,
})

const emit = defineEmits<{
  reset: []
}>()

const tooltipOpen = ref(false)

const normalizedStringValue = computed(() => {
  if (props.value === undefined || props.value === null)
    return ''
  if (Array.isArray(props.value))
    return JSON.stringify(props.value)
  return String(props.value).trim()
})

const hasActiveUnsafeValue = computed(() => {
  if (props.isUnsafe !== undefined)
    return props.isUnsafe

  const unsafe = props.field.unsafeValues
  if (unsafe && unsafe.length > 0) {
    if (Array.isArray(props.value)) {
      return props.value.some(item => unsafe.includes(String(item).trim()))
    }
    const val = normalizedStringValue.value
    if (!val)
      return false
    return unsafe.some(u => val === u || val.includes(`"${u}"`) || val.includes(`'${u}'`))
  }

  return props.field.riskTier === 'danger' && Boolean(props.field.warning)
})

const showWarningBanner = computed(() => {
  return Boolean(props.field.warning) && hasActiveUnsafeValue.value
})

const canReset = computed(() => {
  return props.dirty && props.field.default !== undefined
})

function toggleTooltip() {
  tooltipOpen.value = !tooltipOpen.value
}
</script>

<template>
  <div
    class="rounded-xl border border-border/70 bg-card/60 p-4 transition-colors"
    :class="{
      'border-destructive/60 bg-destructive/5': showWarningBanner,
      'border-amber-500/50': !showWarningBanner && dirty,
    }"
    :data-field-key="field.key"
    :data-risk-tier="field.riskTier"
  >
    <div class="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
      <div class="min-w-0 flex-1 space-y-1">
        <div class="flex flex-wrap items-center gap-1.5">
          <span
            v-if="dirty"
            class="inline-block size-2 shrink-0 rounded-full bg-amber-500"
            title="Unsaved change"
            data-testid="dirty-dot"
          />
          <label
            :for="inputId"
            class="text-sm font-medium text-foreground"
          >
            {{ field.label }}
          </label>
          <code class="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">
            {{ field.key }}
          </code>

          <TooltipProvider :delay-duration="150">
            <Tooltip v-model:open="tooltipOpen">
              <TooltipTrigger as-child>
                <button
                  type="button"
                  class="inline-flex size-5 items-center justify-center rounded-full border border-border/80 bg-background text-[11px] font-semibold text-muted-foreground transition-colors hover:border-foreground/40 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  :aria-label="`Help for ${field.label}`"
                  :aria-expanded="tooltipOpen"
                  data-testid="field-info-trigger"
                  @click="toggleTooltip"
                  @focus="tooltipOpen = true"
                  @blur="tooltipOpen = false"
                >
                  ?
                </button>
              </TooltipTrigger>
              <TooltipContent
                side="top"
                align="start"
                class="max-w-xs space-y-2 border border-border bg-popover p-3 text-left text-xs text-popover-foreground shadow-lg"
                data-testid="field-info-tooltip"
              >
                <div class="space-y-0.5">
                  <p class="font-semibold text-foreground">What it does</p>
                  <p class="leading-relaxed text-muted-foreground">{{ field.description }}</p>
                </div>
                <div class="space-y-0.5">
                  <p class="font-semibold text-foreground">Example &amp; effect</p>
                  <p class="leading-relaxed text-muted-foreground">{{ field.example }}</p>
                </div>
                <div v-if="field.default !== undefined" class="flex items-center gap-1.5 border-t border-border/60 pt-1.5">
                  <span class="font-semibold text-foreground">Default:</span>
                  <code class="rounded bg-muted px-1 py-0.5 font-mono text-[11px] text-foreground">{{ field.default }}</code>
                </div>
              </TooltipContent>
            </Tooltip>
          </TooltipProvider>

          <span
            v-if="field.riskTier === 'advanced'"
            class="rounded-full border border-border bg-muted/70 px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide text-muted-foreground"
            data-testid="badge-advanced"
          >
            Advanced
          </span>
          <span
            v-if="field.riskTier === 'danger'"
            class="rounded-full border border-destructive/40 bg-destructive/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-destructive"
            data-testid="badge-danger"
          >
            Danger
          </span>
          <span
            v-if="field.requiresRestart"
            class="rounded-full border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-[10px] font-medium text-amber-700 dark:text-amber-300"
            data-testid="badge-restart"
          >
            Restart required
          </span>
        </div>

        <p class="text-xs leading-relaxed text-muted-foreground">
          {{ field.description }}
        </p>
      </div>

      <div class="flex shrink-0 items-center gap-2 sm:pt-0.5">
        <button
          v-if="canReset"
          type="button"
          class="rounded-md border border-border bg-background px-2 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          :aria-label="`Reset ${field.label} to default`"
          data-testid="field-reset-btn"
          @click="emit('reset')"
        >
          Reset
        </button>
      </div>
    </div>

    <div class="mt-3">
      <slot />
    </div>

    <div
      v-if="showWarningBanner"
      role="alert"
      class="mt-3 flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
      data-testid="field-danger-warning"
    >
      <span class="mt-0.5 font-bold" aria-hidden="true">!</span>
      <p class="leading-relaxed">{{ field.warning }}</p>
    </div>
  </div>
</template>
