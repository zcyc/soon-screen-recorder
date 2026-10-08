<script setup lang="ts">
const { t } = useI18n()
const user = useCurrentUser()
const { apiFetch } = useApi()
const title = ref('')
const expiresAt = ref('')
const newUrl = ref('')
const copied = ref(false)
const busy = ref(false)
const error = ref('')
const invitations = ref<{ id: string; title: string; expiresAt: number; revokedAt: number | null; usedAt: number | null; videoId: string | null }[]>([])
async function load() {
  if (!user.value) return
  try { invitations.value = (await apiFetch<{ invitations: typeof invitations.value }>('invitations')).invitations }
  catch { error.value = t.value.links.failed }
}
async function create() {
  if (busy.value) return
  error.value = ''
  if (!title.value.trim()) { error.value = t.value.links.titleRequired; return }
  const end = expiresAt.value ? new Date(expiresAt.value).getTime() : null
  if (end !== null && (!Number.isFinite(end) || end <= Date.now())) { error.value = t.value.links.timeInvalid; return }
  busy.value = true
  try {
    const result = await apiFetch<{ token: string }>('invitations', { method: 'POST', body: {
      title: title.value, expiresAt: end === null ? null : new Date(end).toISOString()
    } })
    newUrl.value = `${window.location.origin}/invite/${result.token}`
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
  try { await apiFetch(`invitations/manage/${id}`, { method: 'DELETE' }); await load() }
  catch { error.value = t.value.links.failed }
  finally { busy.value = false }
}
onMounted(load)
watch(user, () => { if (user.value) void load(); else invitations.value = [] })
</script>

<template>
  <div class="mx-auto max-w-3xl space-y-6 px-4 py-8">
    <h1 class="text-3xl font-semibold">{{ t.links.invitations }}</h1>
    <UButton v-if="!user" to="/sign-in">{{ t.links.signIn }}</UButton>
    <template v-else>
      <p class="text-muted">{{ t.links.invitationHint }}</p>
      <UCard>
        <form class="space-y-4" @submit.prevent="create">
          <UFormField :label="t.links.invitationTitle" required><UInput v-model="title" maxlength="160" required class="w-full" /></UFormField>
          <UFormField :label="t.links.invitationExpiry"><UInput v-model="expiresAt" type="datetime-local" class="w-full" /></UFormField>
          <UButton type="submit" :loading="busy">{{ t.links.createInvitation }}</UButton>
        </form>
      </UCard>
      <UAlert v-if="error" color="error" :title="error" />
      <UCard v-if="newUrl">
        <p class="mb-2 text-sm text-muted">{{ t.links.linkOnce }}</p>
        <input :value="newUrl" readonly :aria-label="t.links.copy" class="mb-3 w-full rounded border border-default p-2 text-sm" @focus="($event.target as HTMLInputElement).select()">
        <UButton @click="copy">{{ copied ? t.links.copied : t.links.copy }}</UButton>
      </UCard>
      <UButton color="neutral" variant="outline" :disabled="busy" @click="load">{{ t.links.refresh }}</UButton>
      <p v-if="!invitations.length" class="text-muted">{{ t.links.noLinks }}</p>
      <UCard v-for="invitation in invitations" :key="invitation.id">
        <h2 class="font-semibold">{{ invitation.title }}</h2>
        <p class="my-2 text-sm text-muted">{{ new Date(invitation.expiresAt).toLocaleString() }} · {{ invitation.usedAt ? t.links.used : invitation.revokedAt ? t.links.revoked : invitation.expiresAt <= Date.now() ? t.links.expired : t.links.active }}</p>
        <UButton v-if="invitation.videoId" :to="`/share/${invitation.videoId}`">{{ t.links.submittedVideo }}</UButton>
        <UButton v-else-if="!invitation.revokedAt" size="sm" color="error" variant="soft" :disabled="busy" @click="revoke(invitation.id)">{{ t.links.revoke }}</UButton>
      </UCard>
    </template>
  </div>
</template>
