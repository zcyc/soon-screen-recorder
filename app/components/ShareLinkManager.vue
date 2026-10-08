<script setup lang="ts">
const props = defineProps<{ videoId: string; isPublic: boolean }>()
const { t } = useI18n()
const { apiFetch } = useApi()
const startsAt = ref('')
const expiresAt = ref('')
const maxOpens = ref('')
const links = ref<{ id: string; startsAt: number | null; expiresAt: number | null; maxOpens: number | null; opens: number; revokedAt: number | null }[]>([])
const busy = ref(false)
const error = ref('')
const newUrl = ref('')
const copied = ref(false)
const endpoint = computed(() => `videos/${encodeURIComponent(props.videoId)}/shares`)

async function load() {
  try { links.value = (await apiFetch<{ links: typeof links.value }>(endpoint.value)).links }
  catch { error.value = t.value.links.failed }
}
async function create() {
  if (busy.value) return
  error.value = ''
  const limit = maxOpens.value === '' ? null : Number(maxOpens.value)
  if (limit !== null && (!Number.isSafeInteger(limit) || limit < 1 || limit > 1000000)) {
    error.value = t.value.links.limitInvalid
    return
  }
  const start = startsAt.value ? new Date(startsAt.value).getTime() : null
  const end = expiresAt.value ? new Date(expiresAt.value).getTime() : null
  if ((start !== null && !Number.isFinite(start)) || (end !== null && (!Number.isFinite(end) || end <= Math.max(Date.now(), start ?? 0)))) {
    error.value = t.value.links.timeInvalid
    return
  }
  busy.value = true
  try {
    const result = await apiFetch<{ token: string }>(endpoint.value, { method: 'POST', body: {
      startsAt: start === null ? null : new Date(start).toISOString(),
      expiresAt: end === null ? null : new Date(end).toISOString(), maxOpens: limit
    } })
    newUrl.value = `${window.location.origin}/s/${result.token}`
    copied.value = false
    await load()
  } catch { error.value = t.value.links.failed }
  finally { busy.value = false }
}
async function copy() {
  try { await navigator.clipboard.writeText(newUrl.value); copied.value = true }
  catch { window.prompt(t.value.links.copy, newUrl.value) }
}
async function revoke(id: string) {
  busy.value = true
  error.value = ''
  try { await apiFetch(`${endpoint.value}/${id}`, { method: 'DELETE' }); await load() }
  catch { error.value = t.value.links.failed }
  finally { busy.value = false }
}
onMounted(load)
</script>

<template>
  <section class="space-y-4 rounded-lg border border-default p-4">
    <h3 class="font-semibold">{{ t.links.manageShares }}</h3>
    <UAlert :color="isPublic ? 'warning' : 'info'" variant="soft" :title="isPublic ? t.links.publicWarning : t.links.privateHint" />
    <form class="grid gap-3" @submit.prevent="create">
      <UFormField :label="t.links.startsAt"><UInput v-model="startsAt" type="datetime-local" class="w-full" /></UFormField>
      <UFormField :label="t.links.expiresAt"><UInput v-model="expiresAt" type="datetime-local" class="w-full" /></UFormField>
      <UFormField :label="t.links.maxOpens"><UInput v-model="maxOpens" type="number" min="1" max="1000000" step="1" class="w-full" /></UFormField>
      <UButton type="submit" :loading="busy">{{ t.links.createShare }}</UButton>
    </form>
    <UAlert v-if="error" color="error" :title="error" />
    <div v-if="newUrl" class="space-y-2">
      <p class="text-sm text-muted">{{ t.links.linkOnce }}</p>
      <input :value="newUrl" readonly :aria-label="t.recording.shareLink" class="w-full rounded border border-default p-2 text-sm" @focus="($event.target as HTMLInputElement).select()">
      <UButton color="neutral" variant="outline" @click="copy">{{ copied ? t.links.copied : t.links.copy }}</UButton>
    </div>
    <p v-if="!links.length" class="text-sm text-muted">{{ t.links.noLinks }}</p>
    <ul v-else class="space-y-3">
      <li v-for="link in links" :key="link.id" class="space-y-1 border-t border-default pt-3 text-sm">
        <p>{{ t.links.opens }}: {{ link.opens }} / {{ link.maxOpens ?? t.links.unlimited }}</p>
        <p v-if="link.startsAt">{{ t.links.startsAt }}: {{ new Date(link.startsAt).toLocaleString() }}</p>
        <p v-if="link.expiresAt">{{ t.links.expiresAt }}: {{ new Date(link.expiresAt).toLocaleString() }}</p>
        <span v-if="link.revokedAt">{{ t.links.revoked }}</span>
        <UButton v-else size="xs" color="error" variant="soft" :disabled="busy" @click="revoke(link.id)">{{ t.links.revoke }}</UButton>
      </li>
    </ul>
    <UButton size="xs" color="neutral" variant="ghost" :disabled="busy" @click="load">{{ t.links.refresh }}</UButton>
  </section>
</template>
