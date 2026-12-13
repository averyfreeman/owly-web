<script setup lang="ts">
import type {
  ConfigurableProviderId,
  ProviderConfigUpdateResponse,
  ProviderTestResult,
} from '@/components/providers/types'
import { computed, nextTick, ref, watch } from 'vue'
import ConfigSecretControl from '@/components/config/ConfigSecretControl.vue'
import { MASKED_SECRET_SENTINEL } from '@/lib/config-schema'
import { useAuthStore } from '@/stores/auth'

interface EndpointPreset {
  label: string
  url: string
  suggestedModel?: string
}

interface ProviderDialogMeta {
  title: string
  subtitle: string
  defaultEndpoint: string
  defaultModel: string
  requiresApiKey: boolean
  apiKeyLabel: string
  apiKeyPlaceholder: string
  apiKeyHint: string
  presets: EndpointPreset[]
  modelSuggestions: string[]
}

const props = withDefaults(defineProps<{
  open: boolean
  providerId: ConfigurableProviderId
  initialEndpoint?: string
  initialModel?: string
  apiKeyConfigured?: boolean
}>(), {
  apiKeyConfigured: false,
})

const emit = defineEmits<{
  close: []
  saved: [response: ProviderConfigUpdateResponse]
}>()

const PROVIDER_META: Record<ConfigurableProviderId, ProviderDialogMeta> = {
  openrouter: {
    title: 'OpenRouter',
    subtitle: 'Route across hundreds of cloud models through a single OpenRouter API key.',
    defaultEndpoint: 'https://openrouter.ai/api/v1',
    defaultModel: 'openai/gpt-4.1-mini',
    requiresApiKey: true,
    apiKeyLabel: 'OpenRouter API key',
    apiKeyPlaceholder: 'sk-or-v1-...',
    apiKeyHint: 'Stored in daemon configuration and encrypted at rest when secrets.encrypt is enabled.',
    presets: [
      { label: 'OpenRouter', url: 'https://openrouter.ai/api/v1', suggestedModel: 'openai/gpt-4.1-mini' },
    ],
    modelSuggestions: [
      'openai/gpt-4.1-mini',
      'openai/gpt-4.1',
      'google/gemini-2.5-flash',
      'qwen/qwen3-coder',
    ],
  },
  gemini: {
    title: 'Google Gemini / Vertex AI',
    subtitle: 'Connect via Google AI Studio API key or a Google Vertex AI OpenAI-compatible endpoint.',
    defaultEndpoint: 'https://generativelanguage.googleapis.com/v1beta',
    defaultModel: 'gemini-2.5-flash',
    requiresApiKey: true,
    apiKeyLabel: 'Google AI / Vertex API key',
    apiKeyPlaceholder: 'AIza... or bearer token',
    apiKeyHint: 'Used for Google AI REST or Vertex AI OpenAI-compatible requests; never returned by the API.',
    presets: [
      {
        label: 'Google AI',
        url: 'https://generativelanguage.googleapis.com/v1beta',
        suggestedModel: 'gemini-2.5-flash',
      },
      {
        label: 'Google AI (OpenAI compat)',
        url: 'https://generativelanguage.googleapis.com/v1beta/openai',
        suggestedModel: 'gemini-2.5-flash',
      },
      {
        label: 'Google Vertex AI template',
        url: 'https://us-central1-aiplatform.googleapis.com/v1beta1/projects/PROJECT_ID/locations/us-central1/endpoints/openapi',
        suggestedModel: 'google/gemini-2.5-flash',
      },
    ],
    modelSuggestions: [
      'gemini-2.5-flash',
      'gemini-2.5-pro',
      'google/gemini-2.5-flash',
      'google/gemini-2.5-pro',
    ],
  },
  compatible: {
    title: 'Local / Custom Endpoint',
    subtitle: 'Connect to llama.cpp (llama-server), Ollama, LM Studio, vLLM, or any OpenAI-compatible endpoint.',
    defaultEndpoint: 'http://127.0.0.1:8080/v1',
    defaultModel: 'qwen3-coder',
    requiresApiKey: false,
    apiKeyLabel: 'API key (optional)',
    apiKeyPlaceholder: 'Leave blank for local servers',
    apiKeyHint: 'Only needed if your local proxy or private server requires a Bearer token.',
    presets: [
      { label: 'llama.cpp', url: 'http://127.0.0.1:8080/v1', suggestedModel: 'qwen3-coder' },
      { label: 'Ollama', url: 'http://127.0.0.1:11434/v1', suggestedModel: 'qwen3:8b' },
      { label: 'LM Studio', url: 'http://127.0.0.1:1234/v1' },
      { label: 'vLLM', url: 'http://127.0.0.1:8000/v1' },
    ],
    modelSuggestions: [
      'qwen3-coder',
      'qwen3:8b',
      'llama3.3',
      'gemma3:12b',
    ],
  },
}

const auth = useAuthStore()
const dialogElement = ref<HTMLDialogElement | null>(null)
const endpointUrl = ref('')
const modelName = ref('')
const apiKeyValue = ref('')
const clearExistingKey = ref(false)
const testing = ref(false)
const saving = ref(false)
const testResult = ref<ProviderTestResult | null>(null)
const errorMessage = ref('')
const successMessage = ref('')

const meta = computed(() => PROVIDER_META[props.providerId])

const discoveredModels = computed(() => testResult.value?.sample_models ?? [])

const modelQuickPicks = computed(() => {
  const seen = new Set<string>()
  const list: string[] = []
  for (const item of [...discoveredModels.value, ...meta.value.modelSuggestions]) {
    if (!seen.has(item)) {
      seen.add(item)
      list.push(item)
    }
    if (list.length >= 12)
      break
  }
  return list
})

const hasEffectiveKey = computed(() => {
  if (clearExistingKey.value)
    return false
  if (apiKeyValue.value === MASKED_SECRET_SENTINEL)
    return props.apiKeyConfigured
  return apiKeyValue.value.trim().length > 0
})

const canSave = computed(() => {
  if (saving.value || testing.value)
    return false
  if (!endpointUrl.value.trim())
    return false
  if (meta.value.requiresApiKey && !hasEffectiveKey.value)
    return false
  return true
})

function resetForm() {
  endpointUrl.value = props.initialEndpoint?.trim() || meta.value.defaultEndpoint
  modelName.value = props.initialModel?.trim() || meta.value.defaultModel
  apiKeyValue.value = props.apiKeyConfigured ? MASKED_SECRET_SENTINEL : ''
  clearExistingKey.value = false
  testResult.value = null
  errorMessage.value = ''
  successMessage.value = ''
}

watch(
  () => [props.open, props.providerId, props.initialEndpoint, props.initialModel, props.apiKeyConfigured] as const,
  ([isOpen]) => {
    if (isOpen) {
      resetForm()
      void nextTick(() => {
        if (dialogElement.value && !dialogElement.value.open && typeof dialogElement.value.showModal === 'function')
          dialogElement.value.showModal()
      })
    }
    else if (dialogElement.value?.open) {
      dialogElement.value.close()
    }
  },
  { immediate: true },
)

function applyPreset(preset: EndpointPreset) {
  endpointUrl.value = preset.url
  if (preset.suggestedModel && !modelName.value.trim())
    modelName.value = preset.suggestedModel
  testResult.value = null
  errorMessage.value = ''
}

function handleSecretUpdate(value: string) {
  apiKeyValue.value = value
  if (value !== '')
    clearExistingKey.value = false
}

function handleSecretClear() {
  apiKeyValue.value = ''
  clearExistingKey.value = true
}

function closeDialog() {
  if (dialogElement.value?.open)
    dialogElement.value.close()
  emit('close')
}

async function testConnection() {
  if (testing.value || !endpointUrl.value.trim())
    return
  testing.value = true
  errorMessage.value = ''
  testResult.value = null
  try {
    const payload: Record<string, unknown> = {
      provider_id: props.providerId,
      api_url: endpointUrl.value.trim(),
      model: modelName.value.trim() || null,
    }
    if (apiKeyValue.value && apiKeyValue.value !== MASKED_SECRET_SENTINEL)
      payload.api_key = apiKeyValue.value.trim()

    const result = await auth.fetchWithAuth<ProviderTestResult>('/api/providers/test', {
      method: 'POST',
      body: JSON.stringify(payload),
    })
    testResult.value = result
    if (result.ok && result.sample_models.length > 0 && !modelName.value.trim())
      modelName.value = result.sample_models[0] ?? ''
  }
  catch (err) {
    errorMessage.value = err instanceof Error ? err.message : 'Unable to probe endpoint.'
  }
  finally {
    testing.value = false
  }
}

async function saveAndActivate() {
  if (!canSave.value)
    return
  saving.value = true
  errorMessage.value = ''
  successMessage.value = ''
  try {
    const payload: Record<string, unknown> = {
      api_url: endpointUrl.value.trim(),
      model: modelName.value.trim() || null,
      set_as_default: true,
    }
    if (clearExistingKey.value) {
      payload.clear_api_key = true
    }
    else if (apiKeyValue.value && apiKeyValue.value !== MASKED_SECRET_SENTINEL) {
      payload.api_key = apiKeyValue.value.trim()
    }

    const response = await auth.fetchWithAuth<ProviderConfigUpdateResponse>(
      `/api/providers/${props.providerId}/config`,
      {
        method: 'PUT',
        body: JSON.stringify(payload),
      },
    )
    successMessage.value = response.restart_required
      ? `${meta.value.title} saved and set as default. Restart the daemon to apply the provider switch.`
      : `${meta.value.title} configuration saved.`
    emit('saved', response)
  }
  catch (err) {
    errorMessage.value = err instanceof Error ? err.message : 'Could not save provider configuration.'
  }
  finally {
    saving.value = false
  }
}
</script>

<template>
  <dialog
    ref="dialogElement"
    :aria-labelledby="`provider-setup-title-${providerId}`"
    class="m-auto w-[min(38rem,calc(100vw-2rem))] max-w-none rounded-2xl border border-border bg-background p-0 text-foreground shadow-2xl backdrop:bg-black/60"
    data-testid="endpoint-provider-dialog"
    @cancel.prevent="closeDialog"
  >
    <div class="space-y-5 p-6">
      <div class="flex items-start justify-between gap-4">
        <div>
          <h2 :id="`provider-setup-title-${providerId}`" class="text-lg font-semibold">
            {{ meta.title }}
          </h2>
          <p class="mt-1 text-sm text-muted-foreground">
            {{ meta.subtitle }}
          </p>
        </div>
        <button
          type="button"
          class="rounded-md px-2 py-1 text-muted-foreground hover:bg-muted hover:text-foreground"
          aria-label="Close"
          @click="closeDialog"
        >
          ×
        </button>
      </div>

      <div class="space-y-2">
        <label :for="`provider-endpoint-${providerId}`" class="block text-sm font-medium">
          Endpoint URL
        </label>
        <input
          :id="`provider-endpoint-${providerId}`"
          v-model="endpointUrl"
          type="url"
          placeholder="https://..."
          class="w-full rounded-lg border border-border bg-background px-3 py-2 font-mono text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          data-testid="provider-endpoint-input"
        >
        <div class="flex flex-wrap items-center gap-1.5">
          <span class="text-[11px] text-muted-foreground">Presets:</span>
          <button
            v-for="preset in meta.presets"
            :key="preset.url"
            type="button"
            class="rounded-full border border-border bg-muted/40 px-2.5 py-0.5 text-[11px] font-medium text-muted-foreground transition-colors hover:border-foreground/40 hover:bg-muted hover:text-foreground"
            :data-testid="`provider-preset-${preset.label}`"
            @click="applyPreset(preset)"
          >
            {{ preset.label }}
          </button>
        </div>
      </div>

      <div class="space-y-2">
        <label :for="`provider-key-${providerId}`" class="block text-sm font-medium">
          {{ meta.apiKeyLabel }}
        </label>
        <ConfigSecretControl
          :input-id="`provider-key-${providerId}`"
          :model-value="apiKeyValue"
          :has-existing="apiKeyConfigured && !clearExistingKey"
          :placeholder="meta.apiKeyPlaceholder"
          @update:model-value="handleSecretUpdate"
          @clear="handleSecretClear"
        />
        <p class="text-xs text-muted-foreground">
          {{ meta.apiKeyHint }}
        </p>
      </div>

      <div class="space-y-2">
        <div class="flex items-center justify-between gap-2">
          <label :for="`provider-model-${providerId}`" class="block text-sm font-medium">
            Default model
          </label>
          <span v-if="discoveredModels.length > 0" class="text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
            {{ discoveredModels.length }} model(s) discovered from /models
          </span>
        </div>
        <input
          :id="`provider-model-${providerId}`"
          v-model="modelName"
          type="text"
          :placeholder="meta.defaultModel"
          class="w-full rounded-lg border border-border bg-background px-3 py-2 font-mono text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          data-testid="provider-model-input"
        >
        <div class="flex flex-wrap gap-1.5">
          <button
            v-for="candidate in modelQuickPicks"
            :key="candidate"
            type="button"
            class="rounded-md border px-2 py-0.5 font-mono text-[11px] transition-colors"
            :class="modelName === candidate
              ? 'border-primary bg-primary/10 text-foreground'
              : 'border-border bg-muted/40 text-muted-foreground hover:bg-muted hover:text-foreground'"
            @click="modelName = candidate"
          >
            {{ candidate }}
          </button>
        </div>
      </div>

      <div
        v-if="testResult"
        role="status"
        class="rounded-xl border p-3 text-xs"
        :class="testResult.ok
          ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300'
          : 'border-destructive/40 bg-destructive/10 text-destructive'"
        data-testid="provider-test-result"
      >
        <div class="flex items-center justify-between gap-2 font-medium">
          <span>{{ testResult.ok ? 'Connection verified' : `Check failed (${testResult.status})` }}</span>
          <span class="font-mono tabular-nums">{{ testResult.latency_ms }} ms</span>
        </div>
        <p class="mt-1 leading-relaxed">{{ testResult.message }}</p>
      </div>

      <p v-if="errorMessage" role="alert" class="text-sm text-destructive" data-testid="provider-error">
        {{ errorMessage }}
      </p>
      <p v-if="successMessage" role="status" class="text-sm text-emerald-700 dark:text-emerald-300" data-testid="provider-success">
        {{ successMessage }}
      </p>

      <div class="flex flex-wrap items-center justify-between gap-2 border-t border-border/70 pt-4">
        <button
          type="button"
          class="rounded-lg border border-border px-3.5 py-2 text-sm font-medium text-foreground transition-colors hover:bg-muted disabled:opacity-50"
          :disabled="testing || saving || !endpointUrl.trim()"
          data-testid="provider-test-btn"
          @click="testConnection"
        >
          {{ testing ? 'Testing…' : 'Test Connection' }}
        </button>

        <div class="flex items-center gap-2">
          <button
            type="button"
            class="rounded-lg border border-border px-3.5 py-2 text-sm text-muted-foreground hover:bg-muted hover:text-foreground"
            @click="closeDialog"
          >
            Cancel
          </button>
          <button
            type="button"
            class="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-50"
            :disabled="!canSave"
            data-testid="provider-save-btn"
            @click="saveAndActivate"
          >
            {{ saving ? 'Saving…' : 'Save & Activate' }}
          </button>
        </div>
      </div>
    </div>
  </dialog>
</template>
