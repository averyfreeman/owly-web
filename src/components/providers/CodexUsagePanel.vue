<script setup lang="ts">
import { Icon } from '@iconify/vue'
import { computed, onMounted, ref } from 'vue'
import { useAuthStore } from '@/stores/auth'
import { useUIStateStore } from '@/stores/uiState'

export interface RateLimitWindowSnapshot {
  used_percent: number
  remaining_percent: number
  window_duration_mins: number | null
  resets_at: number | null
}

export interface ResetCreditDetail {
  id: string
  reset_type: string
  status: string
  granted_at: number
  expires_at: number | null
  title: string | null
  description: string | null
}

export interface CodexUsageSnapshot {
  plan_type: string | null
  ordinary_usage_allowed: boolean | null
  primary: RateLimitWindowSnapshot | null
  secondary: RateLimitWindowSnapshot | null
  has_credits: boolean
  unlimited_credits: boolean
  credits_balance: string | null
  reset_credits: {
    available_count: number
    credits: ResetCreditDetail[]
  }
  token_usage: {
    lifetime_tokens: number | null
    peak_daily_tokens: number | null
    longest_running_turn_sec: number | null
    current_streak_days: number | null
    longest_streak_days: number | null
  } | null
}

export interface CodexResetPolicy {
  allow_agent_auto_apply_reset: boolean
  auto_apply_remaining_threshold_percent: number
}

export interface CodexUsageResponse {
  connected: boolean
  app_server_installed: boolean
  usage: CodexUsageSnapshot | null
  reset_policy: CodexResetPolicy
  auto_apply_eligible: boolean
  warning: string | null
}

const auth = useAuthStore()
const uiStore = useUIStateStore()
const SECTION_KEY = 'codex-usage'

const loading = ref(true)
const error = ref<string | null>(null)
const notice = ref<string | null>(null)
const response = ref<CodexUsageResponse | null>(null)

const allowAgentAutoApply = ref(false)
const thresholdPercent = ref(5)
const savingPolicy = ref(false)
const confirmingCreditId = ref<string | '__next__' | null>(null)
const applyingReset = ref(false)

const THRESHOLD_PRESETS = [1, 3, 5, 10, 15]

const usage = computed(() => response.value?.usage ?? null)
const availableResets = computed(() => usage.value?.reset_credits.available_count ?? 0)
const creditRows = computed(() => usage.value?.reset_credits.credits ?? [])
const isExpanded = computed(() => {
  const saved = uiStore.state.expandedSections[SECTION_KEY]
  if (typeof saved === 'boolean')
    return saved
  // Default to collapsed when Codex isn't connected so other provider users have a clean page.
  return Boolean(response.value?.connected)
})

function toggleExpanded() {
  uiStore.setExpandedSection(SECTION_KEY, !isExpanded.value)
}

function formatCompactTokens(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value))
    return '—'
  if (value >= 1_000_000_000)
    return `${(value / 1_000_000_000).toFixed(2)}B`
  if (value >= 1_000_000)
    return `${(value / 1_000_000).toFixed(1)}M`
  if (value >= 1_000)
    return `${(value / 1_000).toFixed(1)}K`
  return String(value)
}

function formatUnixDate(unixSec: number | null | undefined): string {
  if (!unixSec || !Number.isFinite(unixSec))
    return 'No expiry'
  const date = new Date(unixSec * 1000)
  if (Number.isNaN(date.getTime()))
    return 'Unknown'
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })
}

function formatWindowTitle(window: RateLimitWindowSnapshot, fallback: string): string {
  const mins = window.window_duration_mins
  if (!mins)
    return fallback
  if (mins >= 10080)
    return `${Math.round(mins / 1440)}-Day Window`
  if (mins >= 60)
    return `${Math.round(mins / 60)}-Hour Window`
  return `${mins}-Minute Window`
}

function windowBarClass(remaining: number): string {
  if (remaining <= 5)
    return 'bg-rose-500'
  if (remaining <= 20)
    return 'bg-amber-500'
  return 'bg-sky-400'
}

function formatOutcomeMessage(outcome: string): string {
  switch (outcome) {
    case 'reset':
      return 'Subscription reset credit applied — eligible rate-limit windows have been reset.'
    case 'nothingToReset':
      return 'No rate-limit window is currently eligible for reset (credit was not consumed).'
    case 'noCredit':
      return 'No earned reset credits are currently available on this account.'
    case 'alreadyRedeemed':
      return 'That reset request was already completed.'
    default:
      return `Reset outcome: ${outcome}`
  }
}

async function fetchUsage() {
  loading.value = true
  error.value = null
  try {
    const res = await auth.fetchWithAuth<CodexUsageResponse>('/api/providers/openai-codex/usage')
    response.value = res
    allowAgentAutoApply.value = res.reset_policy.allow_agent_auto_apply_reset
    thresholdPercent.value = res.reset_policy.auto_apply_remaining_threshold_percent
  }
  catch (err) {
    error.value = err instanceof Error ? err.message : 'Unable to load Codex subscription usage.'
  }
  finally {
    loading.value = false
  }
}

async function savePolicy() {
  const clamped = Math.min(100, Math.max(1, Math.round(Number(thresholdPercent.value) || 1)))
  thresholdPercent.value = clamped
  savingPolicy.value = true
  error.value = null
  notice.value = null
  try {
    const updated = await auth.fetchWithAuth<CodexResetPolicy>('/api/providers/openai-codex/reset-policy', {
      method: 'PATCH',
      body: JSON.stringify({
        allow_agent_auto_apply_reset: allowAgentAutoApply.value,
        auto_apply_remaining_threshold_percent: clamped,
      }),
    })
    allowAgentAutoApply.value = updated.allow_agent_auto_apply_reset
    thresholdPercent.value = updated.auto_apply_remaining_threshold_percent
    if (response.value) {
      response.value = { ...response.value, reset_policy: updated }
    }
    notice.value = `Reset policy saved (${updated.allow_agent_auto_apply_reset ? `auto-apply at ≤${updated.auto_apply_remaining_threshold_percent}% remaining` : 'manual resets only'}).`
  }
  catch (err) {
    error.value = err instanceof Error ? err.message : 'Failed to save reset policy.'
  }
  finally {
    savingPolicy.value = false
  }
}

async function applyReset(creditId: string | '__next__') {
  applyingReset.value = true
  error.value = null
  notice.value = null
  try {
    const idempotencyKey = typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : `owly-reset-${Date.now()}`
    const res = await auth.fetchWithAuth<{
      outcome: string
      idempotency_key: string
      usage: CodexUsageSnapshot | null
    }>('/api/providers/openai-codex/resets/apply', {
      method: 'POST',
      body: JSON.stringify({
        credit_id: creditId === '__next__' ? null : creditId,
        idempotency_key: idempotencyKey,
      }),
    })
    confirmingCreditId.value = null
    notice.value = formatOutcomeMessage(res.outcome)
    if (res.usage && response.value) {
      response.value = { ...response.value, usage: res.usage }
    }
    else {
      await fetchUsage()
    }
  }
  catch (err) {
    error.value = err instanceof Error ? err.message : 'Failed to apply reset credit.'
  }
  finally {
    applyingReset.value = false
  }
}

onMounted(() => {
  void fetchUsage()
})
</script>

<template>
  <section class="rounded-2xl border border-border bg-card p-5" data-testid="codex-usage-panel">
    <div class="flex flex-wrap items-start justify-between gap-3">
      <button
        type="button"
        class="group flex min-w-0 flex-1 items-start gap-2.5 rounded-lg text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        :aria-expanded="isExpanded"
        aria-controls="codex-usage-panel-body"
        data-testid="codex-usage-toggle"
        @click="toggleExpanded"
      >
        <Icon
          icon="hugeicons:arrow-down-01"
          class="mt-1 size-4 shrink-0 text-muted-foreground transition-transform duration-200 group-hover:text-foreground"
          :class="isExpanded ? 'rotate-0' : '-rotate-90'"
          aria-hidden="true"
        />
        <div class="min-w-0 space-y-1">
          <div class="flex flex-wrap items-center gap-2">
            <h2 class="text-base font-semibold text-foreground">
              OpenAI / Codex Subscription Usage &amp; Resets
            </h2>
            <span
              v-if="usage?.plan_type"
              class="rounded-full bg-sky-500/15 px-2.5 py-0.5 text-xs font-semibold uppercase tracking-wide text-sky-600 dark:text-sky-300"
              data-testid="codex-plan-badge"
            >
              {{ usage.plan_type }}
            </span>
            <span
              v-if="usage"
              class="rounded-full px-2.5 py-0.5 text-xs font-medium"
              :class="availableResets > 0
                ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                : 'bg-muted text-muted-foreground'"
              data-testid="codex-resets-badge"
            >
              {{ availableResets }} {{ availableResets === 1 ? 'reset' : 'resets' }} remaining
            </span>
            <span
              v-else-if="!loading && response && !response.connected"
              class="rounded-full bg-muted px-2.5 py-0.5 text-xs font-medium text-muted-foreground"
            >
              Not connected
            </span>
          </div>
          <p class="text-xs text-muted-foreground">
            Live subscription rate-limit windows, earned reset credits with expiry timeframes, and agent auto-apply threshold controls.
          </p>
        </div>
      </button>

      <button
        type="button"
        class="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-border bg-background px-3 py-1.5 text-xs font-medium text-foreground hover:bg-muted disabled:opacity-50"
        :disabled="loading"
        data-testid="codex-usage-refresh"
        @click.stop="fetchUsage"
      >
        <Icon :icon="loading ? 'hugeicons:loading-03' : 'hugeicons:refresh'" class="size-3.5" :class="loading ? 'animate-spin' : ''" />
        <span>{{ loading ? 'Refreshing…' : 'Refresh' }}</span>
      </button>
    </div>

    <div
      v-if="isExpanded"
      id="codex-usage-panel-body"
      class="mt-5 space-y-5"
      data-testid="codex-usage-body"
    >

    <p v-if="notice" role="status" class="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-700 dark:text-emerald-300">
      {{ notice }}
    </p>

    <p v-if="error" role="alert" class="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-300">
      {{ error }}
    </p>

    <p v-if="response?.warning" class="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-700 dark:text-amber-300">
      {{ response.warning }}
    </p>

    <div v-if="usage" class="space-y-5">
      <!-- Quota Windows -->
      <div class="grid grid-cols-1 gap-3 md:grid-cols-2">
        <div
          v-for="item in [
            usage.primary ? { key: 'primary', label: formatWindowTitle(usage.primary, 'Primary Window'), data: usage.primary } : null,
            usage.secondary ? { key: 'secondary', label: formatWindowTitle(usage.secondary, 'Weekly Window'), data: usage.secondary } : null,
          ].filter((x): x is { key: string; label: string; data: RateLimitWindowSnapshot } => x !== null)"
          :key="item.key"
          class="rounded-xl border border-border bg-background/60 p-4 space-y-2.5"
        >
          <div class="flex items-center justify-between gap-2">
            <span class="text-xs font-semibold text-foreground">{{ item.label }}</span>
            <span class="text-xs font-mono font-semibold text-foreground">
              {{ item.data.remaining_percent }}% remaining
            </span>
          </div>
          <div class="h-2 w-full overflow-hidden rounded-full bg-muted">
            <div
              class="h-full rounded-full transition-all"
              :class="windowBarClass(item.data.remaining_percent)"
              :style="{ width: `${item.data.remaining_percent}%` }"
            />
          </div>
          <div class="flex items-center justify-between text-[11px] text-muted-foreground">
            <span>{{ item.data.used_percent }}% used</span>
            <span v-if="item.data.resets_at">Resets {{ formatUnixDate(item.data.resets_at) }}</span>
          </div>
        </div>
      </div>

      <!-- Lifetime Token Overview -->
      <div v-if="usage.token_usage" class="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div class="rounded-xl border border-border/70 bg-background/40 p-3">
          <div class="text-[11px] text-muted-foreground">Lifetime Tokens</div>
          <div class="mt-1 text-base font-semibold font-mono">{{ formatCompactTokens(usage.token_usage.lifetime_tokens) }}</div>
        </div>
        <div class="rounded-xl border border-border/70 bg-background/40 p-3">
          <div class="text-[11px] text-muted-foreground">Peak Daily Tokens</div>
          <div class="mt-1 text-base font-semibold font-mono">{{ formatCompactTokens(usage.token_usage.peak_daily_tokens) }}</div>
        </div>
        <div class="rounded-xl border border-border/70 bg-background/40 p-3">
          <div class="text-[11px] text-muted-foreground">Current Streak</div>
          <div class="mt-1 text-base font-semibold font-mono">{{ usage.token_usage.current_streak_days ?? 0 }}d</div>
        </div>
        <div class="rounded-xl border border-border/70 bg-background/40 p-3">
          <div class="text-[11px] text-muted-foreground">Longest Streak</div>
          <div class="mt-1 text-base font-semibold font-mono">{{ usage.token_usage.longest_streak_days ?? 0 }}d</div>
        </div>
      </div>

      <!-- Subscription Reset Credits -->
      <div class="space-y-3 rounded-xl border border-border bg-background/50 p-4">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 class="text-sm font-semibold text-foreground">
              Earned Subscription Resets ({{ availableResets }})
            </h3>
            <p class="text-xs text-muted-foreground">
              Inspect credit expiry dates or redeem a reset credit immediately.
            </p>
          </div>
          <div v-if="availableResets > 0" class="flex items-center gap-2">
            <template v-if="confirmingCreditId === '__next__'">
              <button
                type="button"
                class="rounded-lg bg-sky-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-sky-400 disabled:opacity-50"
                :disabled="applyingReset"
                @click="applyReset('__next__')"
              >
                {{ applyingReset ? 'Applying…' : 'Confirm Apply Reset' }}
              </button>
              <button
                type="button"
                class="rounded-lg border border-border px-2.5 py-1.5 text-xs text-muted-foreground hover:text-foreground"
                :disabled="applyingReset"
                @click="confirmingCreditId = null"
              >
                Cancel
              </button>
            </template>
            <button
              v-else
              type="button"
              class="rounded-lg border border-sky-400/50 bg-sky-500/15 px-3 py-1.5 text-xs font-semibold text-sky-700 dark:text-sky-300 hover:bg-sky-500/25"
              @click="confirmingCreditId = '__next__'"
            >
              Apply Next Reset
            </button>
          </div>
        </div>

        <div v-if="creditRows.length > 0" class="space-y-2">
          <div
            v-for="credit in creditRows"
            :key="credit.id"
            class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border/70 bg-card/70 px-3.5 py-2.5 text-xs"
          >
            <div class="space-y-0.5">
              <div class="font-medium text-foreground">
                {{ credit.title || 'Rate-limit reset credit' }}
                <span class="ml-1.5 rounded bg-muted px-1.5 py-0.5 text-[10px] font-normal uppercase text-muted-foreground">{{ credit.status }}</span>
              </div>
              <div v-if="credit.description" class="text-[11px] text-muted-foreground">{{ credit.description }}</div>
              <div class="text-[11px] text-muted-foreground">
                Granted {{ formatUnixDate(credit.granted_at) }} · Expires {{ formatUnixDate(credit.expires_at) }}
              </div>
            </div>

            <div class="flex items-center gap-2">
              <template v-if="confirmingCreditId === credit.id">
                <button
                  type="button"
                  class="rounded-lg bg-sky-500 px-2.5 py-1 text-xs font-semibold text-slate-950 hover:bg-sky-400 disabled:opacity-50"
                  :disabled="applyingReset"
                  @click="applyReset(credit.id)"
                >
                  {{ applyingReset ? 'Applying…' : 'Confirm' }}
                </button>
                <button
                  type="button"
                  class="rounded-lg border border-border px-2 py-1 text-xs text-muted-foreground"
                  @click="confirmingCreditId = null"
                >
                  Cancel
                </button>
              </template>
              <button
                v-else
                type="button"
                class="rounded-lg border border-border px-2.5 py-1 text-xs font-medium text-foreground hover:bg-muted"
                @click="confirmingCreditId = credit.id"
              >
                Apply
              </button>
            </div>
          </div>
        </div>

        <p v-else class="text-xs text-muted-foreground">
          No active reset credit details returned for this account.
        </p>
      </div>
    </div>

    <!-- Agent Auto-Apply Reset Policy (Always accessible even if usage snapshot fails) -->
    <div class="rounded-xl border border-border bg-background/50 p-4 space-y-3.5">
      <label class="flex cursor-pointer items-start gap-2.5 text-sm">
        <input
          v-model="allowAgentAutoApply"
          type="checkbox"
          class="mt-0.5 size-4 shrink-0"
        >
        <span>
          <span class="block font-medium text-foreground">Allow agent to apply reset automatically</span>
          <span class="mt-0.5 block text-xs text-muted-foreground">
            Automatically redeem an available reset credit when a quota window drops at or below your custom remaining-quota threshold (supports values below Codex CLI / ChatGPT Desktop's 10% floor).
          </span>
        </span>
      </label>

      <div class="flex flex-wrap items-center gap-3 pl-6">
        <label for="codex-reset-threshold" class="text-xs font-medium text-muted-foreground">
          Auto-apply threshold (% remaining):
        </label>
        <input
          id="codex-reset-threshold"
          v-model.number="thresholdPercent"
          type="range"
          min="1"
          max="100"
          class="w-36 accent-sky-400"
        >
        <div class="flex items-center gap-1">
          <input
            v-model.number="thresholdPercent"
            type="number"
            min="1"
            max="100"
            aria-label="Custom reset threshold percentage"
            class="w-16 rounded-lg border border-border bg-background px-2 py-1 text-xs font-mono text-foreground outline-none focus:border-primary"
          >
          <span class="text-xs text-muted-foreground">%</span>
        </div>
        <div class="flex flex-wrap gap-1">
          <button
            v-for="preset in THRESHOLD_PRESETS"
            :key="preset"
            type="button"
            class="rounded-md border px-2 py-0.5 text-[11px] font-mono transition-colors"
            :class="thresholdPercent === preset
              ? 'border-sky-400 bg-sky-500/20 text-sky-700 dark:text-sky-300 font-semibold'
              : 'border-border bg-card text-muted-foreground hover:text-foreground'"
            @click="thresholdPercent = preset"
          >
            {{ preset }}%
          </button>
        </div>
      </div>

      <div class="flex flex-wrap items-center justify-between gap-2 pl-6 pt-1">
        <span
          v-if="response?.auto_apply_eligible"
          class="rounded-full bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-amber-700 dark:text-amber-300"
        >
          Threshold reached — auto-apply eligible
        </span>
        <span v-else class="text-[11px] text-muted-foreground">
          Current policy: {{ allowAgentAutoApply ? `Auto-apply at ≤${thresholdPercent}% remaining` : 'Manual reset only' }}
        </span>

        <button
          type="button"
          class="rounded-lg bg-primary px-3.5 py-1.5 text-xs font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-50"
          :disabled="savingPolicy"
          @click="savePolicy"
        >
          {{ savingPolicy ? 'Saving…' : 'Save reset policy' }}
        </button>
      </div>
    </div>
    </div>
  </section>
</template>
