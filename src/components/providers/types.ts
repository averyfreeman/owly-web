export type IntegrationSetupCapability = 'oauth_device_code' | 'provider_config'
export type IntegrationType = 'ai_provider' | 'communication_channel' | 'remote_service' | 'local_runtime'
export type ConfigurableProviderId = 'openrouter' | 'gemini' | 'compatible'

export interface IntegrationCatalogEntry {
  id?: string
  name: string
  description: string
  category?: string
  status: 'Available' | 'Active' | 'ComingSoon' | 'available' | 'active'
  implementation_type?: IntegrationType
  setup_capability?: IntegrationSetupCapability | string
  connected?: boolean
  default_endpoint?: string
  current_endpoint?: string
  default_model?: string
  configured_model?: string
  requires_api_key?: boolean
  api_key_configured?: boolean
}

export interface ProviderTestResult {
  ok: boolean
  status: 'reachable' | 'unauthorized' | 'forbidden' | 'not_found' | 'unreachable' | 'invalid_url'
  provider_id: string
  endpoint: string
  http_status?: number
  latency_ms: number
  model_count: number
  sample_models: string[]
  message: string
}

export interface ProviderConfigUpdateResponse {
  status: 'ok'
  provider_id: ConfigurableProviderId
  default_provider: string | null
  api_url: string
  model: string | null
  api_key_configured: boolean
  restart_required: boolean
}
