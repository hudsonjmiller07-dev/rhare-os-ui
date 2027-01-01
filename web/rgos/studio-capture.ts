// Only a user gesture in Studio can reach getDisplayMedia. No microphone,
// upload, account permission or persistent recording store is involved.
const MiB = 1024 ** 2
const timeLimit = 600
const sharingLimit = 900
const sizeLimit = 200 * MiB
const sourceLimit = 250 * MiB
const unsupported =
  'This browser can’t record a screen here. Open Studio on a supported desktop browser or choose a saved video.'

export function screenCaptureAvailable() {
  return (
    window.isSecureContext &&
    typeof navigator.mediaDevices?.getDisplayMedia === 'function' &&
    typeof window.MediaRecorder === 'function' &&
    typeof MediaRecorder.isTypeSupported === 'function' &&
    !!format(false)
  )
}

function format(sound: boolean) {
  // Prefer a portable, seekable MP4. Some browsers only support WebM.
  return [
    'video/mp4;codecs=avc1.42E028' + (sound ? ',mp4a.40.2' : ''),
    'video/mp4',
    'video/webm;codecs=vp8' + (sound ? ',opus' : ''),
    'video/webm',
  ].find((type) => MediaRecorder.isTypeSupported(type))
}

export type ScreenProgress = {
  phase: 'recording' | 'paused' | 'stopping'
  elapsed: number
  bytes: number
  sound: boolean
  surface: string
  stream: MediaStream
}
export type ScreenButtons = { stop: () => void; toggle: () => void }
type Result = { file: File; sound: boolean; reason: string }

// Chromium and WebKit can emit a live WebM with no duration. Studio needs
// finite metadata for seeking and project relinking. Only extend the exact
// stream layout produced here (unknown-size Segment, first Info, 1 ms units,
// no SeekHead). Never rewrite a user-uploaded file or guess other layouts.
async function timedWebM(blob: Blob, elapsed: number) {
  const head = new Uint8Array(await blob.slice(0, 256).arrayBuffer())
  const segment = [0x18, 0x53, 0x80, 0x67, 1, 255, 255, 255, 255, 255, 255, 255, 0x15, 0x49, 0xa9, 0x66]
  const matches = (offset: number, values: number[]) => values.every((v, i) => head[offset + i] === v)
  if (!matches(0, [0x1a, 0x45, 0xdf, 0xa3]) || !(head[4] & 128)) return blob
  const offset = 5 + (head[4] & 127)
  const size = offset + segment.length
  if (!matches(offset, segment) || !matches(size + 1, [0x2a, 0xd7, 0xb1, 0x83, 0x0f, 0x42, 0x40])) return blob
  if (head[size] < 135 || head[size] + 11 >= 255) return blob
  const end = size + 1 + (head[size] & 127)
  if (!matches(end, [0x16, 0x54, 0xae, 0x6b])) return blob
  for (let i = size + 8; i < end; i++) {
    if (matches(i, [0x44, 0x89])) return blob
  }
  const duration = new Uint8Array(11)
  duration.set([0x44, 0x89, 0x88])
  new DataView(duration.buffer).setFloat64(3, Math.max(1, Math.round(elapsed * 1000)))
  head[size] += duration.length
  return new Blob([head.slice(0, end), duration, blob.slice(end)], { type: blob.type })
}

function release(stream: MediaStream) {
  for (const track of stream.getTracks()) track.stop()
}

export async function recordScreen(
  audio: boolean,
  signal: AbortSignal,
  progress: (state: ScreenProgress) => void,
  controls: (buttons: ScreenButtons) => void,
): Promise<Result> {
  signal.throwIfAborted()
  if (!screenCaptureAvailable()) throw Error(unsupported)
  const options = {
    video: { width: { max: 1920 }, height: { max: 1080 }, frameRate: { max: 30 } },
    audio,
    selfBrowserSurface: 'exclude',
  } as const
  // Call directly on the click stack. A native chooser can't be aborted
  // by script, so release any tracks arriving after cancellation immediately.
  const shared = await navigator.mediaDevices.getDisplayMedia(options)
  try {
    signal.throwIfAborted()
    const video = shared.getVideoTracks()[0]
    if (!video || video.readyState !== 'live') throw Error('Screen sharing ended before recording started.')
    const track = audio && shared.getAudioTracks().find((t) => t.readyState === 'live')
    for (const item of shared.getTracks()) if (item !== video && item !== track) item.stop()
    const stream = new MediaStream(track ? [video, track] : [video])
    const surface = video.getSettings().displaySurface
    const sound = !!track
    const mimeType = format(sound)
    if (!mimeType) throw Error(unsupported)
    const recorder = new MediaRecorder(stream, {
      mimeType,
      videoBitsPerSecond: 2400000,
      ...(sound && { audioBitsPerSecond: 128000 }),
    })
    const chunks: Blob[] = []
    let bytes = 0,
      seconds = 0,
      reason = ''
    await new Promise<void>((resolve, reject) => {
      const started = performance.now()
      let phase: ScreenProgress['phase'] = 'recording'
      let since = started,
        recorded = 0,
        finished = false,
        watchdog = 0
      const elapsed = () => recorded + (phase === 'recording' ? performance.now() - since : 0)
      const update = () => {
        if (!finished && !signal.aborted)
          progress({
            phase,
            bytes,
            sound,
            stream,
            elapsed: elapsed() / 1000,
            surface: surface === 'browser' ? 'Tab' : surface === 'window' ? 'Window' : 'Screen',
          })
      }
      const timer = window.setInterval(check, 250)
      function finish(error?: Error) {
        if (finished) return
        finished = true
        clearInterval(timer)
        clearTimeout(watchdog)
        signal.removeEventListener('abort', cancel)
        video.removeEventListener('ended', ended)
        if (track) track.removeEventListener('ended', ended)
        recorder.ondataavailable = recorder.onstop = recorder.onerror = null
        if (recorder.state !== 'inactive') {
          try {
            recorder.stop()
          } catch {
            /* Tracks are released below too. */
          }
        }
        release(shared)
        seconds = elapsed() / 1000
        if (error) reject(error)
        else resolve()
      }
      function stop(note = '') {
        if (phase === 'stopping' || finished) return
        recorded = elapsed()
        phase = 'stopping'
        reason = note
        clearInterval(timer)
        update()
        watchdog = window.setTimeout(
          () => finish(Error('Recording could not finish. Please try again.')),
          12000,
        )
        try {
          if (recorder.state !== 'inactive') recorder.stop()
        } catch {
          finish(Error('Couldn’t finish the recording. Please try again.'))
        } finally {
          release(shared)
        }
      }
      function check() {
        if (bytes >= sizeLimit) stop('Stopped at the 200 MB recording limit.')
        else if (elapsed() >= timeLimit * 1000) stop('Stopped at the 10 minute recording limit.')
        else if (performance.now() - started >= sharingLimit * 1000)
          stop('Stopped after 15 minutes of sharing.')
        else update()
      }
      function cancel() {
        finish(new DOMException('Cancelled', 'AbortError'))
      }
      function ended() {
        stop('Sharing ended.')
      }
      signal.addEventListener('abort', cancel, { once: true })
      video.addEventListener('ended', ended, { once: true })
      if (track) track.addEventListener('ended', ended, { once: true })
      recorder.ondataavailable = (event) => {
        if (finished || !event.data.size) return
        bytes += event.data.size
        // The final chunk can be late or much larger than the timeslice.
        if (bytes > sourceLimit) return finish(Error('The recording exceeded 250 MB. Try a shorter take.'))
        chunks.push(event.data)
        check()
      }
      recorder.onerror = () => finish(Error('Recording stopped unexpectedly. Try a different source.'))
      recorder.onstop = () => finish()
      try {
        recorder.start(500)
      } catch {
        finish(Error('Couldn’t start the recorder. Try another source or turn off shared audio.'))
        return
      }
      controls({
        stop: () => stop(),
        toggle: () => {
          if (phase === 'stopping' || finished || recorder.state === 'inactive') return
          try {
            if (phase === 'recording') {
              recorder.pause()
              recorded = elapsed()
              phase = 'paused'
            } else {
              recorder.resume()
              since = performance.now()
              phase = 'recording'
            }
            update()
          } catch {
            stop('The browser couldn’t pause or resume. Review the recorded portion.')
          }
        },
      })
      update()
    })
    signal.throwIfAborted()
    if (!bytes) throw Error('No frames were recorded. Try a longer take.')
    const webm = mimeType.startsWith('video/webm')
    const type = webm ? 'video/webm' : 'video/mp4'
    const raw = new Blob(chunks, { type })
    const data = webm ? await timedWebM(raw, seconds) : raw
    if (data.size > sourceLimit) throw Error('The recording exceeded 250 MB. Try a shorter take.')
    signal.throwIfAborted()
    const stamp = new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-')
    const file = new File([data], 'Screen recording ' + stamp + (webm ? '.webm' : '.mp4'), { type })
    return { file, sound, reason }
  } finally {
    release(shared)
  }
}
