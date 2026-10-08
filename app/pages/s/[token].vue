<script setup lang="ts">
const route = useRoute()
const { t } = useI18n()
const { apiFetch, baseURL } = useApi()
const busy = ref(false)
const error = ref('')
const grant = ref('')
const video = ref<{ id: string; title: string; userName: string; duration: number } | null>(null)
const mediaUrl = computed(() => grant.value ? `${baseURL}/api/shared/${encodeURIComponent(grant.value)}/media` : '')
async function open() {
  if (busy.value || grant.value) return
  busy.value = true
  error.value = ''
  const token = String(route.params.token)
  try {
    const result = await apiFetch<{ grant: string; video: NonNullable<typeof video.value> }>(`shares/${encodeURIComponent(token)}/open`, { method: 'POST' })
    if (String(route.params.token) !== token) return
    grant.value = result.grant
    video.value = result.video
  } catch { error.value = t.value.links.invalidLink }
  finally { busy.value = false }
}
watch(() => route.params.token, () => { grant.value = ''; video.value = null; error.value = '' })
useHead({ meta: [{ name: 'referrer', content: 'no-referrer' }, { name: 'robots', content: 'noindex, nofollow' }] })
</script>

<template>
  <div class="mx-auto max-w-5xl space-y-5 px-4 py-8">
    <UAlert v-if="error" color="warning" :title="error" />
    <UCard v-if="!video" class="space-y-4">
      <p class="mb-4 text-muted">{{ t.links.openHint }}</p>
      <UButton :loading="busy" @click="open">{{ t.links.openVideo }}</UButton>
    </UCard>
    <template v-else>
      <h1 class="text-2xl font-semibold">{{ video.title }}</h1>
      <p class="text-muted">{{ video.userName }} · {{ formatDuration(video.duration) }}</p>
      <video :src="mediaUrl" controls playsinline preload="metadata" class="aspect-video w-full rounded-xl bg-black" @error="error = t.links.playbackFailed" />
      <UButton :href="`${mediaUrl}?download=1`" external>{{ t.share.download }}</UButton>
    </template>
  </div>
</template>
