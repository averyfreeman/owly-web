<script setup lang="ts">
import type { ConfigurableProviderId, IntegrationCatalogEntry } from '@/components/providers/types'
import { computed, nextTick, onMounted, ref } from 'vue'
import CodexSetupDialog from '@/components/providers/CodexSetupDialog.vue'
import CodexUsagePanel from '@/components/providers/CodexUsagePanel.vue'
import EndpointProviderSetupDialog from '@/components/providers/EndpointProviderSetupDialog.vue'
import OpenAiApiKeySetupDialog from '@/components/providers/OpenAiApiKeySetupDialog.vue'
import { useAuthStore } from '@/stores/auth'

type ActiveProviderCardId = 'openai-api' | 'openai-codex' | ConfigurableProviderId

const providers: ReadonlyArray<{
  id: ActiveProviderCardId
  label: string
  description: string
  action: string
}> = [
  {
    id: 'openai-api',
    label: 'OpenAI API key',
    description: 'Use an API key from an OpenAI project.',
    action: 'Manage API key',
  },
  {
    id: 'openai-codex',
    label: 'ChatGPT sign-in',
    description: 'Connect your ChatGPT account and select a model.',
    action: 'Manage sign-in and model',
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    description: 'Route across cloud models through OpenRouter (https://openrouter.ai/api/v1).',
    action: 'Configure OpenRouter',
  },
  {
    id: 'compatible',
    label: 'Local / Custom Endpoint',
    description: 'Connect llama.cpp (llama-server), Ollama, LM Studio, vLLM, or any OpenAI-compatible server.',
    action: 'Configure endpoint',
  },
  {
    id: 'gemini',
    label: 'Google Gemini / Vertex AI',
    description: 'Connect via Google AI Studio API key or a Google Vertex AI OpenAI-compatible endpoint.',
    action: 'Configure Google Gemini',
  },
]

const auth = useAuthStore()
const entries = ref<IntegrationCatalogEntry[]>([])
const selected = ref<ActiveProviderCardId>()
const trigger = ref<HTMLElement>()
const loading = ref(true)
const failed = ref(false)

const selectedEndpointProvider = computed<ConfigurableProviderId | null>(() => {
  if (selected.value === 'openrouter' || selected.value === 'gemini' || selected.value === 'compatible')
    return selected.value
  return null
})

async function refresh() {
  loading.value = true
  failed.value = false
  try {
    const response = await auth.fetchWithAuth<IntegrationCatalogEntry[] | { providers: IntegrationCatalogEntry[] }>('/api/providers')
    entries.value = Array.isArray(response) ? response : response.providers
  }
  catch {
    entries.value = []
    failed.value = true
  }
  finally {
    loading.value = false
  }
}

function entry(id: ActiveProviderCardId) {
  return entries.value.find(item => item.id === id)
}

function status(id: ActiveProviderCardId) {
  if (loading.value)
    return 'Checking…'
  const item = entry(id)
  if (item?.connected === undefined)
    return 'Status unavailable'
  if (id === 'openai-api')
    return item.connected ? 'Key configured' : 'Key required'
  if (id === 'openai-codex')
    return item.connected ? 'Account connected' : 'Sign-in required'
  if (id === 'compatible') {
    if (!item.connected)
      return 'Not active'
    const endpoint = item.current_endpoint || item.default_endpoint
    return endpoint ? `Connected (${endpoint})` : 'Endpoint configured'
  }
  if (item.connected) {
    return item.configured_model ? `Configured (${item.configured_model})` : 'Configured'
  }
  return 'Not configured'
}

function open(id: ActiveProviderCardId, event: MouseEvent) {
  trigger.value = event.currentTarget as HTMLElement
  selected.value = id
}

async function close() {
  selected.value = undefined
  await nextTick()
  trigger.value?.focus()
}

async function handleEndpointSaved() {
  await refresh()
}

onMounted(refresh)
</script>

<template>
  <div class="mx-auto w-full max-w-3xl space-y-5 p-6">
    <div>
      <h1 class="text-xl font-semibold">Providers</h1>
      <p class="mt-1 text-sm text-muted-foreground">
        Configure cloud APIs, ChatGPT OAuth sign-in, or local inference servers such as llama.cpp and Ollama.
      </p>
    </div>

    <div v-if="failed" class="flex flex-wrap items-center gap-3">
      <p role="alert" class="text-sm text-destructive">Could not load provider connection status.</p>
      <button type="button" class="rounded-md border px-3 py-1 text-sm" @click="refresh">Retry</button>
    </div>

    <section
      v-for="provider in providers"
      :key="provider.id"
      class="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-border p-4"
      :data-testid="`provider-card-${provider.id}`"
    >
      <div class="min-w-0 flex-1 space-y-1">
        <div class="flex flex-wrap items-center gap-2">
          <h2 class="font-medium">{{ provider.label }}</h2>
          <span
            v-if="entry(provider.id)?.connected"
            class="rounded-full border border-emerald-500/40 bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300"
          >
            Active
          </span>
        </div>
        <p class="text-sm text-muted-foreground">{{ provider.description }}</p>
        <p class="text-xs text-muted-foreground" aria-live="polite">{{ status(provider.id) }}</p>
      </div>
      <button
        type="button"
        class="shrink-0 rounded-md border border-border px-3 py-2 text-sm hover:bg-muted"
        :data-testid="`provider-action-${provider.id}`"
        @click="open(provider.id, $event)"
      >
        {{ provider.action }}
      </button>
    </section>

    <CodexUsagePanel />

    <OpenAiApiKeySetupDialog
      v-if="selected === 'openai-api'"
      open
      :connected="Boolean(entry('openai-api')?.connected)"
      @close="close"
      @connected="refresh"
    />
    <CodexSetupDialog
      v-if="selected === 'openai-codex'"
      open
      :connected="Boolean(entry('openai-codex')?.connected)"
      @close="close"
      @connected="refresh"
    />
    <EndpointProviderSetupDialog
      v-if="selectedEndpointProvider"
      open
      :provider-id="selectedEndpointProvider"
      :initial-endpoint="entry(selectedEndpointProvider)?.current_endpoint ?? entry(selectedEndpointProvider)?.default_endpoint"
      :initial-model="entry(selectedEndpointProvider)?.configured_model ?? entry(selectedEndpointProvider)?.default_model"
      :api-key-configured="Boolean(entry(selectedEndpointProvider)?.api_key_configured)"
      @close="close"
      @saved="handleEndpointSaved"
    />
  </div>
</template>
