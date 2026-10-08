import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'

const source = readFileSync(new URL('../app/components/ScreenRecorder.vue', import.meta.url), 'utf8')
function fn(name, next) {
  return source.slice(source.indexOf(`function ${name}(`), source.indexOf(`\n${next}`, source.indexOf(`function ${name}(`)))
}

test('screen and microphone are mixed to one recorder audio track', async () => {
  class Stream {
    constructor(tracks = []) { this.tracks = tracks }
    getVideoTracks() { return this.tracks.filter(t => t.kind === 'video') }
    getAudioTracks() { return this.tracks.filter(t => t.kind === 'audio') }
    getTracks() { return this.tracks }
  }
  let connections = 0
  const video = { kind: 'video' }
  const system = { kind: 'audio', name: 'system' }
  const mic = { kind: 'audio', name: 'mic' }
  class AudioContext {
    state = 'running'
    createMediaStreamDestination() { return { stream: new Stream([{ kind: 'audio', name: 'mixed' }]) } }
    createMediaStreamSource() { return { connect() { connections++ } } }
    async resume() {}
  }
  const context = vm.createContext({
    navigator: { mediaDevices: {
      getDisplayMedia: async () => new Stream([video, system]),
      getUserMedia: async () => new Stream([mic])
    } },
    activeStreams: [], disposed: false, audioContext: null, source: { value: 'screen' },
    includeSystemAudio: { value: true }, includeCamera: { value: false }, includeMicrophone: { value: true },
    captureWarnings: { value: [] }, resolution: () => ({ width: 1280, height: 720 }),
    MediaStream: Stream, AudioContext
  })
  const code = fn('getCaptureStream', 'async function startRecording')
  vm.runInContext(ts.transpileModule('async ' + code, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, context)
  const { stream } = await context.getCaptureStream()
  assert.equal(stream.getVideoTracks().length, 1)
  assert.equal(stream.getAudioTracks().length, 1, 'MediaRecorder needs one mixed audio track')
  assert.equal(connections, 2, 'both system audio and microphone must be connected')
})

function recorderHarness({ source = 'screen', camera = false, microphone = false, systemAudio = true, displayMedia } = {}) {
  const tracks = []
  class Stream {
    constructor(list = []) { this.tracks = list }
    getVideoTracks() { return this.tracks.filter(t => t.kind === 'video') }
    getAudioTracks() { return this.tracks.filter(t => t.kind === 'audio') }
    getTracks() { return this.tracks }
  }
  const track = kind => {
    const value = { kind, readyState: 'live', stopped: false, stop() { this.stopped = true }, getSettings: () => ({ width: 3840, height: 2160 }), addEventListener() {} }
    tracks.push(value)
    return value
  }
  const canvases = []
  let unmount
  let emitCount = 0
  let recorderStream
  class Recorder {
    state = 'inactive'
    mimeType = 'video/webm'
    listeners = {}
    static isTypeSupported = () => true
    constructor(stream) { recorderStream = stream }
    addEventListener(name, listener) { this.listeners[name] = listener }
    start() { this.state = 'recording' }
    pause() { this.state = 'paused' }
    resume() { this.state = 'recording' }
    stop() {
      this.state = 'inactive'
      queueMicrotask(() => {
        this.listeners.dataavailable({ data: new Blob(['recorded frames'], { type: this.mimeType }) })
        this.listeners.stop()
      })
    }
  }
  class AudioContext {
    createMediaStreamDestination() { return { stream: new Stream([track('audio')]) } }
    createMediaStreamSource() { return { connect() {} } }
    async resume() {}
    async close() {}
  }
  class Canvas {
    width = 0
    height = 0
    getContext() { return { drawImage() {} } }
    captureStream() { return new Stream([track('video')]) }
  }
  const timers = new Set()
  const context = vm.createContext({
    ref: value => ({ value }), shallowRef: value => ({ value }), computed: fn => ({ get value() { return fn() } }),
    useI18n: () => ({ t: { value: { recording: { startFailed: 'Start failed', recordingStatus: 'Recording', recordingComplete: 'Complete' }, devices: { cameraUnavailable: 'Cannot compose camera' } } } }),
    useCurrentUser: () => ({ value: null }), defineProps: () => ({}), defineEmits: () => () => emitCount++,
    useRuntimeConfig: () => ({ public: { recordingMaxDurationSeconds: 120 } }), useVideoUpload: () => ({ upload() {} }),
    nextTick: async () => {}, onMounted: fn => fn(), onBeforeUnmount: fn => { unmount = fn },
    formatDuration: seconds => String(seconds), recordingConfig: { maxDurationSeconds: 120 },
    navigator: { mediaDevices: {
      getDisplayMedia: displayMedia || (async options => new Stream([track('video'), ...(options.audio ? [track('audio')] : [])])),
      getUserMedia: async options => new Stream([...(options.video ? [track('video')] : []), ...(options.audio ? [track('audio')] : [])])
    } },
    window: {}, document: { createElement(name) {
      if (name === 'canvas') { const canvas = new Canvas(); canvases.push(canvas); return canvas }
      return { muted: false, playsInline: false, srcObject: null, readyState: 2, async play() {}, pause() {} }
    } },
    HTMLCanvasElement: Canvas, HTMLMediaElement: { HAVE_CURRENT_DATA: 2 }, MediaStream: Stream,
    MediaRecorder: Recorder, AudioContext, Blob, performance: { now: () => 1000 }, console,
    setInterval: fn => { timers.add(fn); return fn }, clearInterval: fn => timers.delete(fn),
    URL: { createObjectURL: () => 'blob:test', revokeObjectURL() {} }, queueMicrotask
  })
  const script = sourceText().replace(/^import .*$/gm, '')
  vm.runInContext(ts.transpileModule(script + '\nglobalThis.recorder = { startRecording, stopRecording, pauseRecording, source, includeCamera, includeMicrophone, includeSystemAudio, resultBlob, recording, finishing, error, quality };', { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, context)
  const api = context.recorder
  api.source.value = source
  api.includeCamera.value = camera
  api.includeMicrophone.value = microphone
  api.includeSystemAudio.value = systemAudio
  return { api, tracks, canvases, timers, unmount: () => unmount(), stream: () => recorderStream, emitCount: () => emitCount, Stream, track }
}
function sourceText() { return source.split('<script setup lang="ts">')[1].split('</script>')[0] }

for (const options of [
  { source: 'screen', systemAudio: false },
  { source: 'screen', microphone: true },
  { source: 'camera', microphone: true },
  { source: 'screen', camera: true, microphone: true }
]) {
  test(`record, pause, resume and stop: ${JSON.stringify(options)}`, async () => {
    const h = recorderHarness(options)
    await h.api.startRecording()
    assert.equal(h.api.recording.value, true)
    assert.equal(h.stream().getVideoTracks().length, 1)
    assert.equal(h.stream().getAudioTracks().length, options.microphone || options.systemAudio !== false && options.source === 'screen' ? 1 : 0)
    if (options.camera) {
      assert.equal(h.canvases[0].width, 1280)
      assert.equal(h.canvases[0].height, 720)
    }
    h.api.pauseRecording()
    h.api.pauseRecording()
    h.api.stopRecording()
    h.api.stopRecording()
    await new Promise(resolve => queueMicrotask(resolve))
    assert.equal(h.api.recording.value, false)
    assert.equal(h.api.finishing.value, false)
    assert.ok(h.api.resultBlob.value.size > 0)
    assert.ok(h.tracks.every(t => t.stopped), 'every capture and mixed track must stop')
    assert.equal(h.timers.size, 0)
  })
}
test('unmount while the screen permission prompt is pending releases acquired tracks', async () => {
  let release
  const pending = new Promise(resolve => { release = resolve })
  const h = recorderHarness({ camera: true, microphone: true, displayMedia: () => pending })
  const starting = h.api.startRecording()
  h.unmount()
  release(new h.Stream([h.track('video')]))
  await starting
  assert.ok(h.tracks.every(t => t.stopped))
  assert.equal(h.tracks.length, 1, 'do not request camera or microphone after unmount')
  assert.equal(h.api.recording.value, false)
  assert.equal(h.api.resultBlob.value, null)
})
