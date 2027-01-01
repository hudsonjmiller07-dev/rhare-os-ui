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
  const stream = grant ? await media.getUserMedia({ audio: true }) : undefined
  const stop = () => stream?.getTracks().forEach((track) => track.stop())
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

export async function recordingStream(): Promise<MediaStream> {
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
