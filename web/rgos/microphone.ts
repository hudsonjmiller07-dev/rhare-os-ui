// Device IDs and names live only in this page, never in preferences, a draft
// or a request to the host. Browser speech recognition has its own input.
export type RecordingInput = { id: string; name: string }
let selected: RecordingInput | undefined
export const recordingInput = () => selected
export function selectRecordingInput(input?: RecordingInput) {
  selected = input
}

export function canChooseInput() {
  const media = navigator.mediaDevices
  return Boolean(
    typeof window.MediaRecorder === 'function' &&
      typeof media?.getUserMedia === 'function' &&
      typeof media?.enumerateDevices === 'function' &&
      media.getSupportedConstraints?.().deviceId,
  )
}

export async function listInputs(grant: boolean, signal: AbortSignal) {
  const media = navigator.mediaDevices
  // Only the explicit permission button takes this path. Some browsers
  // expose labels only while the stream is open. Never create a recorder.
  const stream = grant ? ((await takeKept()) ?? (await media.getUserMedia({ audio: true }))) : undefined
  const stop = () => stream && letGo(stream)
  try {
    signal.throwIfAborted()
    signal.addEventListener('abort', stop, { once: true })
    const inputs = new Map<string, RecordingInput>()
    for (const device of await media.enumerateDevices()) {
      const id = device.deviceId
      if (device.kind !== 'audioinput' || !id || ['default', 'communications'].includes(id)) continue
      const name = device.label.replace(/[\p{Cc}\p{Bidi_Control}]/gu, '').trim().slice(0, 150)
      if (name) inputs.set(id, { id, name })
    }
    return [...inputs.values()]
  } finally {
    signal.removeEventListener('abort', stop)
    stop()
  }
}

export class InputUnavailable extends Error {
  constructor() {
    super('Couldn’t use the selected microphone. Check access or choose another in Settings → General.')
  }
}

// An iPhone app on the Home Screen has no lasting microphone permission. iOS
// asks again on every launch (https://bugs.webkit.org/show_bug.cgi?id=327237),
// and again for a new recording some time after the last one let the microphone
// go. So there one stream is opened at the first press and kept, silenced,
// for the next. iOS shows its orange dot for as long as it is kept.
const keeps =
  /iPhone|iPad|iPod/.test(navigator.userAgent) ||
  (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)
/** How long the app may be out of sight before the microphone is let go. */
const AWAY = 5 * 60_000
let kept: { stream: MediaStream; input?: string } | undefined
let hiddenAt = 0
let leaving: number | undefined

/** Lets go of a microphone kept for the next recording. */
export function releaseMicrophone() {
  kept?.stream.getTracks().forEach((track) => track.stop())
  kept = undefined
}
if (keeps) {
  document.addEventListener('visibilitychange', () => {
    window.clearTimeout(leaving)
    if (document.hidden) {
      hiddenAt = Date.now()
      leaving = window.setTimeout(releaseMicrophone, AWAY)
    } else if (hiddenAt && Date.now() - hiddenAt >= AWAY) releaseMicrophone() // timers sleep with the app
  })
  window.addEventListener('pagehide', (event) => {
    if (!event.persisted) releaseMicrophone()
  })
}
/** Ends one use of a stream from recordingStream(). */
export function letGo(stream: MediaStream) {
  const tracks = stream.getAudioTracks()
  if (!keeps || !tracks.length || tracks.some((track) => track.readyState !== 'live'))
    return stream.getTracks().forEach((track) => track.stop())
  tracks.forEach((track) => (track.enabled = false))
  if (kept?.stream !== stream) releaseMicrophone()
  kept = { stream, input: selected?.id }
}
/** The kept microphone, if it still works and is the one chosen. */
async function takeKept() {
  const held = kept
  if (!held) return
  const track = held.stream.getAudioTracks()[0]
  if (held.input !== selected?.id || track.readyState !== 'live') return releaseMicrophone()
  kept = undefined
  track.enabled = true
  // iOS silences it out of sight, and gives it back a moment after the return.
  if (track.muted)
    await new Promise<void>((resolve) => {
      const timer = window.setTimeout(resolve, 1000)
      track.addEventListener('unmute', () => (window.clearTimeout(timer), resolve()), { once: true })
    })
  if (!track.muted && track.readyState === 'live') return held.stream
  track.stop()
}

export async function recordingStream(): Promise<MediaStream> {
  const again = kept && (await takeKept())
  if (again) return again
  const input = selected
  if (!input) return navigator.mediaDevices.getUserMedia({ audio: true })
  let stream: MediaStream | undefined
  try {
    if (!canChooseInput()) throw new InputUnavailable()
    stream = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: { exact: input.id } } })
    const tracks = stream.getAudioTracks()
    // Reject implementations that accepted the constraint but silently
    // opened a different input, or cannot verify the selected device.
    if (tracks.length !== 1 || tracks[0].getSettings().deviceId !== input.id) throw new InputUnavailable()
    return stream
  } catch {
    stream?.getTracks().forEach((track) => track.stop())
    throw new InputUnavailable()
  }
}
