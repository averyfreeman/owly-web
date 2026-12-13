<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import SkillProfilePreview from '@/components/SkillProfilePreview.vue'
import { useAuthStore } from '@/stores/auth'

const props = defineProps<{ section: 'agent' | 'gateway' }>()
const auth = useAuthStore()
const status = ref<{
  provider?: string
  model?: string
  temperature?: number
  gateway_port?: number
  paired?: boolean
}>()
const loading = ref(true)
const failed = ref(false)
const fields = computed(() => props.section === 'agent'
  ? [
      { label: 'Provider', value: status.value?.provider },
      { label: 'Current model', value: status.value?.model },
      { label: 'Temperature', value: status.value?.temperature },
    ]
  : [
      { label: 'Daemon port', value: status.value?.gateway_port },
      { label: 'Paired client', value: status.value?.paired === undefined ? undefined : status.value.paired ? 'Yes' : 'No' },
    ])

async function refresh() {
  loading.value = true
  failed.value = false
  try {
    status.value = await auth.fetchWithAuth<NonNullable<typeof status.value>>('/api/status')
  }
  catch {
    failed.value = true
  }
  finally {
    loading.value = false
  }
}

onMounted(refresh)
</script>

<template>
  <div class="mx-auto w-full max-w-3xl space-y-5 p-6">
    <h1 class="text-xl font-semibold">{{ section === 'agent' ? 'Agent' : 'Gateway' }}</h1>
    <p v-if="loading" role="status" class="text-sm text-muted-foreground">Checking daemon status…</p>
    <div v-else-if="failed" class="flex flex-wrap items-center gap-3">
      <p role="alert" class="text-sm text-destructive">Could not load daemon status.</p>
      <button type="button" class="rounded-md border px-3 py-1 text-sm" @click="refresh">Retry</button>
    </div>
    <dl v-else class="divide-y rounded-xl border">
      <div v-for="field in fields" :key="field.label" class="flex flex-wrap justify-between gap-2 p-4">
        <dt>{{ field.label }}</dt>
        <dd class="break-all text-sm text-muted-foreground">{{ field.value ?? 'Unavailable' }}</dd>
      </div>
    </dl>
    <SkillProfilePreview v-if="section === 'agent'" />
    <RouterLink v-if="section === 'agent'" to="/settings/models" class="inline-block rounded-md border px-3 py-2 text-sm hover:bg-muted">Manage providers</RouterLink>
    <RouterLink v-else to="/authentication" class="inline-block rounded-md border px-3 py-2 text-sm hover:bg-muted">Manage device pairing</RouterLink>
  </div>
</template>
