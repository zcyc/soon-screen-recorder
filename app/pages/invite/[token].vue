<script setup lang="ts">
const route = useRoute()
const { t } = useI18n()
const { apiFetch } = useApi()
const invitation = ref<{ title: string; expiresAt: number } | null>(null)
const error = ref('')
const loading = ref(true)
const submitted = ref(false)
async function load() {
  loading.value = true
  error.value = ''
  invitation.value = null
  submitted.value = false
  const token = String(route.params.token)
  try {
    const result = await apiFetch<{ title: string; expiresAt: number }>(`invitations/${encodeURIComponent(token)}`)
    if (String(route.params.token) === token) invitation.value = result
  } catch { error.value = t.value.links.invalidLink }
  finally { if (String(route.params.token) === token) loading.value = false }
}
onMounted(load)
watch(() => route.params.token, load)
useHead({ meta: [{ name: 'referrer', content: 'no-referrer' }, { name: 'robots', content: 'noindex, nofollow' }] })
</script>

<template>
  <div class="mx-auto max-w-7xl space-y-6 px-4 py-8 sm:px-6">
    <p v-if="loading" role="status">{{ t.common.loading }}</p>
    <UAlert v-else-if="error" color="warning" :title="error" />
    <UAlert v-else-if="submitted" color="success" :title="t.links.submitted" />
    <template v-else-if="invitation">
      <h1 class="text-2xl font-semibold">{{ t.links.recordingRequest }}: {{ invitation.title }}</h1>
      <p class="text-muted">{{ t.links.submitHint }}</p>
      <p class="text-sm text-muted">{{ t.links.expiresAt }}: {{ new Date(invitation.expiresAt).toLocaleString() }}</p>
      <ScreenRecorder :key="String(route.params.token)" :invitation-token="String(route.params.token)" :invitation-title="invitation.title" @uploaded="submitted = true" />
    </template>
  </div>
</template>
