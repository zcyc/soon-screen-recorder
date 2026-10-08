<script setup lang="ts">
import { recordingConfig } from '~/utils/config'

type PictureInPictureVideo = HTMLVideoElement & {
  webkitPresentationMode?: string
  webkitSetPresentationMode?: (mode: 'inline' | 'picture-in-picture') => void
  webkitSupportsPresentationMode?: (mode: string) => boolean
}

const { t } = useI18n()
const user = useCurrentUser()
const props = defineProps<{ invitationToken?: string; invitationTitle?: string }>()
const emit = defineEmits<{ uploaded: [] }>()
const runtime = useRuntimeConfig()
const { upload } = useVideoUpload()
const preview = ref<HTMLVideoElement | null>(null)
const pictureInPicturePreview = ref<HTMLVideoElement | null>(null)
const cameraPreviewStream = shallowRef<MediaStream | null>(null)
const pictureInPictureSupported = ref(false)
const pictureInPictureActive = ref(false)
const pictureInPictureError = ref('')
const recording = ref(false)
const starting = ref(false)
const finishing = ref(false)
const paused = ref(false)
const uploading = ref(false)
const includeMicrophone = ref(false)
const includeCamera = ref(false)
const includeSystemAudio = ref(true)
const source = ref<'screen' | 'camera'>('screen')
const quality = ref<'720p' | '1080p'>('720p')
const title = ref(props.invitationTitle || '')
const isPublic = ref(false)
const seconds = ref(0)
const error = ref('')
const status = ref('')
const captureWarnings = ref<string[]>([])
const resultUrl = ref('')
const resultBlob = shallowRef<Blob | null>(null)
const canRecordMedia = ref(false)
const canCaptureScreen = ref(false)
const canCaptureCamera = ref(false)

let mediaRecorder: MediaRecorder | null = null
let activeStreams: MediaStream[] = []
let chunks: BlobPart[] = []
let timer: ReturnType<typeof setInterval> | undefined
let drawTimer: ReturnType<typeof setInterval> | undefined
let audioContext: AudioContext | null = null
let previewPlayers: HTMLVideoElement[] = []
let disposed = false
let recordingStartedAt: number | null = null
let pausedAt: number | null = null
let totalPausedMs = 0

const durationLabel = computed(() => formatDuration(seconds.value))
const maxDuration = computed(() => {
  const configured = Number(runtime.public.recordingMaxDurationSeconds)
  return Number.isFinite(configured) && configured > 0 ? configured : recordingConfig.maxDurationSeconds
})
const supportMessage = computed(() => {
  if (!canRecordMedia.value) return t.value.devices.mediaRecorderUnsupported
  if (source.value === 'screen' && !canCaptureScreen.value) return t.value.devices.screenCaptureUnsupported
  if (source.value === 'camera' && !canCaptureCamera.value) return t.value.devices.cameraCaptureUnsupported
  return ''
})

onMounted(() => {
  const devices = navigator.mediaDevices
  canRecordMedia.value = Boolean(devices && typeof MediaRecorder !== 'undefined')
  canCaptureScreen.value = Boolean(devices?.getDisplayMedia)
  canCaptureCamera.value = Boolean(devices?.getUserMedia)
})

function syncPictureInPictureState() {
  const video = pictureInPicturePreview.value as PictureInPictureVideo | null
  if (!video) return
  pictureInPictureActive.value = document.pictureInPictureElement === video || video.webkitPresentationMode === 'picture-in-picture'
}

function bindPictureInPictureEvents(video: HTMLVideoElement) {
  video.addEventListener('enterpictureinpicture', syncPictureInPictureState)
  video.addEventListener('leavepictureinpicture', syncPictureInPictureState)
  video.addEventListener('webkitpresentationmodechanged', syncPictureInPictureState)
  pictureInPictureSupported.value = Boolean(
    (document.pictureInPictureEnabled && typeof (video as PictureInPictureVideo).requestPictureInPicture === 'function')
    || ((video as PictureInPictureVideo).webkitSupportsPresentationMode?.('picture-in-picture')
      && (video as PictureInPictureVideo).webkitSetPresentationMode)
  )
  syncPictureInPictureState()
}

async function attachCameraPreview(stream: MediaStream | null) {
  cameraPreviewStream.value = stream
  pictureInPictureError.value = ''
  if (!stream) return

  await nextTick()
  const video = pictureInPicturePreview.value
  if (!video) return
  bindPictureInPictureEvents(video)
  video.srcObject = stream
  await video.play().catch(() => {
    pictureInPictureError.value = t.value.recording.pictureInPictureFailed
  })
}

async function togglePictureInPicture() {
  const video = pictureInPicturePreview.value as PictureInPictureVideo | null
  if (!video || !pictureInPictureSupported.value) return
  pictureInPictureError.value = ''

  try {
    if (pictureInPictureActive.value) {
      if (document.pictureInPictureElement === video) await document.exitPictureInPicture()
      else video.webkitSetPresentationMode?.('inline')
      pictureInPictureActive.value = false
    } else if (typeof video.requestPictureInPicture === 'function') {
      await video.requestPictureInPicture()
    } else {
      video.webkitSetPresentationMode?.('picture-in-picture')
    }
    syncPictureInPictureState()
  } catch {
    pictureInPictureError.value = t.value.recording.pictureInPictureFailed
  }
}

function chooseMimeType() {
  const options = [
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm',
    'video/mp4'
  ]
  const selected = options.find(value => MediaRecorder.isTypeSupported?.(value))
  return selected ? { mimeType: selected } : undefined
}

function updateRecordingTime() {
  if (recordingStartedAt === null) return seconds.value
  const now = performance.now()
  const currentPause = pausedAt === null ? 0 : now - pausedAt
  seconds.value = Math.floor(Math.max(0, now - recordingStartedAt - totalPausedMs - currentPause) / 1000)
  return seconds.value
}

function resolution() {
  return quality.value === '1080p' ? { width: 1920, height: 1080 } : { width: 1280, height: 720 }
}

async function getCaptureStream() {
  activeStreams = []
  let cameraStream: MediaStream | null = null
  if (source.value === 'screen') {
    const screen = await navigator.mediaDevices.getDisplayMedia({
      video: true,
      audio: includeSystemAudio.value
    })
    activeStreams.push(screen)
    if (disposed) throw new Error(t.value.recording.startFailed)
    if (includeSystemAudio.value && screen.getAudioTracks().length === 0) {
      captureWarnings.value.push(t.value.devices.systemAudioUnavailable)
    }
    const track = screen.getVideoTracks()[0]
    if (track?.applyConstraints) {
      const size = resolution()
      await track.applyConstraints({ width: { ideal: size.width }, height: { ideal: size.height } }).catch(() => undefined)
    }
  }

  if (source.value === 'camera' || includeCamera.value) {
    const size = resolution()
    cameraStream = await navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: size.width }, height: { ideal: size.height } },
      audio: source.value === 'camera' && includeMicrophone.value
    })
    activeStreams.push(cameraStream)
    if (disposed) throw new Error(t.value.recording.startFailed)
  }
  if (source.value === 'screen' && includeMicrophone.value) {
    activeStreams.push(await navigator.mediaDevices.getUserMedia({ audio: true }))
  }

  const videoStreams = activeStreams.filter(stream => stream.getVideoTracks().length)
  let audioTracks = activeStreams.flatMap(stream => stream.getAudioTracks())
  if (audioTracks.length > 1) {
    audioContext = new AudioContext()
    const destination = audioContext.createMediaStreamDestination()
    // MediaRecorder receives one track containing both system audio and microphone.
    for (const track of audioTracks) {
      audioContext.createMediaStreamSource(new MediaStream([track])).connect(destination)
    }
    await audioContext.resume()
    activeStreams.push(destination.stream)
    audioTracks = destination.stream.getAudioTracks()
  }
  if (videoStreams.length <= 1) {
    return {
      stream: new MediaStream([...videoStreams.flatMap(stream => stream.getVideoTracks()), ...audioTracks]),
      cameraStream
    }
  }

  if (typeof HTMLCanvasElement.prototype.captureStream !== 'function') {
    throw new Error(t.value.devices.cameraUnavailable)
  }

  const canvas = document.createElement('canvas')
  const screenSettings = videoStreams[0]!.getVideoTracks()[0]!.getSettings()
  const width = screenSettings.width || resolution().width
  const height = screenSettings.height || resolution().height
  const scale = Math.min(1, resolution().width / width, resolution().height / height)
  canvas.width = Math.max(2, Math.round(width * scale / 2) * 2)
  canvas.height = Math.max(2, Math.round(height * scale / 2) * 2)
  const context = canvas.getContext('2d')
  if (!context) throw new Error(t.value.devices.cameraUnavailable)
  const players = videoStreams.map(stream => {
    const video = document.createElement('video')
    video.muted = true
    video.playsInline = true
    video.srcObject = stream
    return video
  })
  previewPlayers = players
  await Promise.all(players.map(video => video.play()))
  const draw = () => {
    if (!context || !players[0]) return
    if (players[0].readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
      context.drawImage(players[0], 0, 0, canvas.width, canvas.height)
    }
    if (players[1] && players[1].readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
      const width = Math.round(canvas.width * 0.24)
      const height = Math.round(width * 9 / 16)
      const inset = Math.round(canvas.width * 0.025)
      context.drawImage(players[1], canvas.width - width - inset, canvas.height - height - inset, width, height)
    }
  }
  draw()
  // ponytail: background tabs may throttle timers; full-rate background composition needs a native capture pipeline.
  drawTimer = setInterval(draw, 1000 / 30)
  const composite = canvas.captureStream(30)
  activeStreams.push(composite)
  return { stream: new MediaStream([...composite.getVideoTracks(), ...audioTracks]), cameraStream }
}

async function startRecording() {
  if (starting.value || recording.value || finishing.value || typeof window === 'undefined' || !navigator.mediaDevices) return
  starting.value = true
  error.value = ''
  status.value = ''
  captureWarnings.value = []
  clearRecordingResult()

  try {
    // getDisplayMedia must stay in the direct user-gesture call chain.
    const { stream, cameraStream } = await getCaptureStream()
    if (disposed) throw new Error(t.value.recording.startFailed)
    await attachCameraPreview(cameraStream)
    if (disposed) throw new Error(t.value.recording.startFailed)
    if (activeStreams.some(active => active.getVideoTracks().some(track => track.readyState !== 'live'))) {
      throw new Error(t.value.recording.startFailed)
    }
    activeStreams.forEach(active => active.getVideoTracks().forEach(track => {
      track.addEventListener('ended', stopRecording, { once: true })
    }))
    chunks = []
    const options = chooseMimeType()
    mediaRecorder = new MediaRecorder(stream, {
      ...(options || {}),
      videoBitsPerSecond: quality.value === '1080p' ? 5_000_000 : 2_500_000
    })
    mediaRecorder.addEventListener('dataavailable', event => {
      if (event.data.size) chunks.push(event.data)
    })
    mediaRecorder.addEventListener('stop', finishRecording, { once: true })
    mediaRecorder.addEventListener('error', () => {
      error.value = t.value.recording.startFailed
      stopRecording()
    }, { once: true })
    mediaRecorder.start(1000)
    recording.value = true
    paused.value = false
    seconds.value = 0
    recordingStartedAt = performance.now()
    pausedAt = null
    totalPausedMs = 0
    status.value = t.value.recording.recordingStatus
    timer = setInterval(() => {
      if (updateRecordingTime() >= maxDuration.value) stopRecording()
    }, 1000)
    await nextTick()
    if (preview.value) {
      preview.value.srcObject = stream
      await preview.value.play().catch(() => undefined)
    }
  } catch (cause) {
    if (!disposed) console.error('Recording start failed', cause)
    stopRecording()
    error.value = cause instanceof Error ? cause.message : t.value.permissions.screenDenied
  } finally {
    starting.value = false
  }
}

function clearRecordingResult() {
  if (resultUrl.value) URL.revokeObjectURL(resultUrl.value)
  resultUrl.value = ''
  resultBlob.value = null
}

function pauseRecording() {
  if (!mediaRecorder) return
  if (mediaRecorder.state === 'recording') {
    mediaRecorder.pause()
    paused.value = true
    pausedAt = performance.now()
    updateRecordingTime()
  } else if (mediaRecorder.state === 'paused') {
    mediaRecorder.resume()
    if (pausedAt !== null) totalPausedMs += performance.now() - pausedAt
    pausedAt = null
    paused.value = false
    updateRecordingTime()
  }
}

function stopRecording() {
  updateRecordingTime()
  if (timer) clearInterval(timer)
  timer = undefined
  recording.value = false
  paused.value = false
  recordingStartedAt = null
  pausedAt = null
  totalPausedMs = 0
  if (mediaRecorder && mediaRecorder.state !== 'inactive') {
    finishing.value = true
    mediaRecorder.stop()
  }
  stopTracks()
}

function stopTracks() {
  if (drawTimer) clearInterval(drawTimer)
  drawTimer = undefined
  if (audioContext) void audioContext.close().catch(() => undefined)
  audioContext = null
  const pipVideo = pictureInPicturePreview.value as PictureInPictureVideo | null
  if (pipVideo && document.pictureInPictureElement === pipVideo) {
    void document.exitPictureInPicture().catch(() => undefined)
  }
  if (pipVideo?.webkitPresentationMode === 'picture-in-picture') pipVideo.webkitSetPresentationMode?.('inline')
  for (const stream of activeStreams) stream.getTracks().forEach(track => track.stop())
  previewPlayers.forEach(video => {
    video.pause()
    video.srcObject = null
  })
  activeStreams = []
  previewPlayers = []
  if (preview.value) preview.value.srcObject = null
  if (pipVideo) {
    pipVideo.pause()
    pipVideo.srcObject = null
  }
  cameraPreviewStream.value = null
  pictureInPictureActive.value = false
}

function finishRecording() {
  if (disposed) return
  finishing.value = false
  const mimeType = chunks.length && chunks[0] instanceof Blob ? (chunks[0] as Blob).type : 'video/webm'
  const blob = new Blob(chunks, { type: mediaRecorder?.mimeType || mimeType })
  mediaRecorder = null
  if (!blob.size) {
    error.value = t.value.recording.startFailed
    status.value = ''
    return
  }
  resultBlob.value = blob
  resultUrl.value = URL.createObjectURL(blob)
  status.value = t.value.recording.recordingComplete
}

async function saveRecording() {
  if (!resultBlob.value || (!user.value && !props.invitationToken) || uploading.value) return
  const blob = resultBlob.value
  const extension = blob.type.includes('mp4') ? 'mp4' : 'webm'
  const fileName = `${(title.value.trim() || 'soon-recording').replace(/[\\/:*?"<>|]+/g, '-').slice(0, 100)}.${extension}`
  uploading.value = true
  error.value = ''
  try {
    const saved = await upload({
      blob,
      fileName,
      invitationToken: props.invitationToken,
      title: title.value,
      quality: quality.value,
      duration: seconds.value,
      isPublic: isPublic.value,
      isPublish: false,
      onProgress: progress => { status.value = `${t.value.recording.uploading} ${progress}%` }
    })
    status.value = `${t.value.recording.uploadSuccess} ${saved.title}`
    clearRecordingResult()
    title.value = ''
    emit('uploaded')
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : t.value.fileUpload.uploadFailed
  } finally {
    uploading.value = false
  }
}

function downloadRecording() {
  if (!resultUrl.value || !resultBlob.value) return
  const link = document.createElement('a')
  link.href = resultUrl.value
  link.download = `${(title.value.trim() || 'soon-recording').replace(/[\\/:*?"<>|]+/g, '-')}.${resultBlob.value.type.includes('mp4') ? 'mp4' : 'webm'}`
  link.click()
}

onBeforeUnmount(() => {
  disposed = true
  if (timer) clearInterval(timer)
  if (mediaRecorder && mediaRecorder.state !== 'inactive') mediaRecorder.stop()
  stopTracks()
  if (resultUrl.value) URL.revokeObjectURL(resultUrl.value)
})
</script>

<template>
  <UCard>
    <template #header>
      <div>
        <h1 class="text-2xl font-semibold text-highlighted">{{ t.dashboard.recordVideo }}</h1>
        <p class="mt-1 text-sm text-muted">{{ t.recording.screenCaptureHint }}</p>
      </div>
    </template>

    <div class="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <div class="space-y-4">
        <video v-if="recording" ref="preview" autoplay muted playsinline class="aspect-video w-full rounded-lg bg-black" />
        <video v-else-if="resultUrl" :src="resultUrl" controls playsinline class="aspect-video w-full rounded-lg bg-black" />
        <div v-else class="flex aspect-video items-center justify-center rounded-lg bg-elevated text-center text-muted">
          {{ t.recording.previewPlaceholder }}
        </div>

        <div class="flex flex-wrap items-center gap-3" role="status" aria-live="polite">
          <span v-if="recording" class="font-mono text-lg tabular-nums">{{ durationLabel }}</span>
          <UBadge v-if="status" color="neutral" variant="subtle">{{ status }}</UBadge>
        </div>

        <UAlert v-if="supportMessage" color="warning" variant="soft" :title="supportMessage" />
        <UAlert v-for="warning in captureWarnings" :key="warning" color="warning" variant="soft" :title="warning" />
        <UAlert v-if="error" color="error" variant="soft" :title="error" />

        <div class="flex flex-wrap gap-2">
          <UButton v-if="!recording && !resultBlob" :loading="starting || finishing" :disabled="Boolean(supportMessage) || uploading || starting || finishing" @click="startRecording">
            {{ t.recording.start }}
          </UButton>
          <UButton v-if="recording" color="neutral" variant="outline" @click="pauseRecording">
            {{ paused ? t.recording.resume : t.recording.pause }}
          </UButton>
          <UButton v-if="recording" color="error" @click="stopRecording">{{ t.recording.stop }}</UButton>
          <UButton v-if="resultBlob" color="neutral" variant="outline" @click="downloadRecording">{{ t.recording.download }}</UButton>
          <UButton v-if="resultBlob && (user || invitationToken)" :loading="uploading" @click="saveRecording">{{ invitationToken ? t.links.submit : t.recording.upload }}</UButton>
          <UButton v-if="resultBlob" color="neutral" variant="ghost" :disabled="uploading" @click="clearRecordingResult">{{ t.recording.startNewRecording }}</UButton>
        </div>
        <p v-if="resultBlob && !user && !invitationToken" class="text-sm text-muted">
          {{ t.guest.loginPrompt }} <NuxtLink to="/sign-in" class="text-primary underline">{{ t.auth.signIn }}</NuxtLink>
        </p>
      </div>

      <div class="space-y-4">
        <UFormField :label="t.recording.recordingSource">
          <USelect v-model="source" :items="[
            { label: t.recording.screenSource, value: 'screen' },
            { label: t.recording.cameraOnly, value: 'camera' }
          ]" class="w-full" :disabled="starting || recording || Boolean(resultBlob)" />
        </UFormField>
        <UFormField :label="t.recording.recordingQuality">
          <USelect v-model="quality" :items="[
            { label: '720p (1280 × 720)', value: '720p' },
            { label: '1080p (1920 × 1080)', value: '1080p' }
          ]" class="w-full" :disabled="starting || recording || Boolean(resultBlob)" />
        </UFormField>
        <UFormField :label="t.recording.videoTitle">
          <UInput v-model="title" :placeholder="t.recording.videoTitlePlaceholder" :disabled="recording || uploading" maxlength="160" class="w-full" />
        </UFormField>
        <label class="flex items-center gap-2 text-sm">
          <input v-model="includeSystemAudio" type="checkbox" :disabled="starting || recording || uploading || source === 'camera'">
          {{ t.recording.includeAudio }}
        </label>
        <label class="flex items-center gap-2 text-sm">
          <input v-model="includeMicrophone" type="checkbox" :disabled="starting || recording || uploading">
          {{ t.recording.openMicrophone }}
        </label>
        <label class="flex items-center gap-2 text-sm">
          <input v-model="includeCamera" type="checkbox" :disabled="starting || recording || uploading || source === 'camera' || Boolean(resultBlob)">
          {{ t.recording.includeCamera }}
        </label>
        <UAlert
          v-if="source === 'screen'"
          color="info"
          variant="soft"
          :title="includeCamera ? t.recording.crossPageCameraHint : t.recording.cameraNotIncludedHint"
        />
        <label v-if="user && !invitationToken" class="flex items-center gap-2 text-sm">
          <input v-model="isPublic" type="checkbox" :disabled="recording || Boolean(resultBlob)">
          {{ t.recording.publicVideo }}
        </label>
        <p class="text-xs leading-relaxed text-muted">{{ t.devices.browserSupportNote }}</p>
      </div>
    </div>
  </UCard>

  <div
    v-if="cameraPreviewStream"
    class="fixed bottom-4 right-4 z-50 w-56 overflow-hidden rounded-xl border border-default bg-default shadow-xl sm:w-64"
  >
    <video
      v-if="cameraPreviewStream"
      ref="pictureInPicturePreview"
      autoplay
      :controls="!pictureInPictureSupported"
      muted
      playsinline
      class="aspect-video w-full bg-black object-cover"
      :aria-label="t.recording.cameraPreview"
    />
    <div class="flex flex-wrap items-center justify-between gap-2 p-2">
      <span class="font-mono text-sm tabular-nums" role="timer">{{ durationLabel }}</span>
      <UButton size="xs" color="neutral" variant="outline" :disabled="!pictureInPictureSupported" @click="togglePictureInPicture">
        {{ pictureInPictureActive ? t.recording.closePictureInPicture : t.recording.openPictureInPicture }}
      </UButton>
    </div>
    <p v-if="source === 'screen' && !pictureInPictureActive" class="px-2 pb-2 text-xs text-muted">
      {{ t.recording.pictureInPictureHint }}
    </p>
    <p v-if="cameraPreviewStream && pictureInPictureError" class="px-2 pb-2 text-xs text-error">{{ pictureInPictureError }}</p>
    <p v-else-if="cameraPreviewStream && !pictureInPictureSupported" class="px-2 pb-2 text-xs text-muted">{{ t.recording.pictureInPictureUnavailable }}</p>
  </div>
</template>
