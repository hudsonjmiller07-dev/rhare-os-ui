import { useEffect, useRef, type RefObject } from 'react'
import type { Cut } from './studio-project'
import { audioFileLimit, audioLength, audioSeconds, mixRate, outputTime, type AudioTrack } from './studio-mix'
import { timeline } from './studio-timing'

const invalid = 'Choose a playable WAV, MP3 or M4A recording up to 5 minutes and 25 MB.'
const mismatch = 'That audio doesn’t match. Choose the original recording or remove this track.'

// Ask the browser for metadata first. Avoid decoding oversized recordings
// into memory. Never follow a playlist or attach this file to the chat.
async function checkDuration(file: File, signal: AbortSignal) {
  const el = new Audio()
  const src = URL.createObjectURL(file)
  const timeout = AbortSignal.any([signal, AbortSignal.timeout(12000)])
  try {
    await new Promise<void>((resolve, reject) => {
      const fail = () => reject(Error(invalid))
      el.onloadedmetadata = () => {
        if (!Number.isFinite(el.duration) || el.duration <= 0 || el.duration > audioSeconds + 0.1) fail()
        else resolve()
      }
      el.onerror = fail
      timeout.addEventListener('abort', fail, { once: true })
      el.preload = 'metadata'
      el.src = src
      el.load()
    })
  } finally {
    el.onloadedmetadata = el.onerror = null
    el.removeAttribute('src')
    el.load()
    URL.revokeObjectURL(src)
  }
}

export async function decodeTrack(file: File, signal: AbortSignal, expected?: AudioTrack) {
  if (file.size < 12 || file.size > audioFileLimit || !/\.(wav|mp3|m4a)$/i.test(file.name))
    throw Error(invalid)
  if (expected && expected.bytes !== file.size) throw Error(mismatch)
  const data = await file.arrayBuffer()
  const h = new DataView(data)
  if (!(
    (h.getUint32(0) === 0x52494646 && h.getUint32(8) === 0x57415645) ||
    h.getUint32(4) === 0x66747970 ||
    h.getUint32(0) >>> 8 === 0x494433 ||
    (h.getUint16(0) & 0xffe0) === 0xffe0
  ))
    throw Error(invalid)
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', data))
  const sample = Array.from(hash, (n) => n.toString(16).padStart(2, '0')).join('')
  if (expected && expected.sample !== sample) throw Error(mismatch)
  signal.throwIfAborted()
  await checkDuration(file, signal)
  signal.throwIfAborted()
  const context = new OfflineAudioContext(2, 1, mixRate)
  const buffer = await context.decodeAudioData(data).catch(() => {
    throw Error(invalid)
  })
  signal.throwIfAborted()
  const duration = Math.floor(1000 * buffer.duration) / 1000
  if (buffer.numberOfChannels > 2 || duration < 0.034 || duration > audioSeconds) throw Error(invalid)
  if (expected && Math.abs(expected.duration - duration) > 0.05) throw Error(mismatch)
  const track: AudioTrack = expected
    ? { ...expected, file }
    : {
        file,
        name: file.name.slice(-256),
        bytes: file.size,
        sample,
        duration,
        start: 0,
        offset: 0,
        end: duration,
        level: 80,
      }
  return { track, buffer }
}

export function renderAudio(track: AudioTrack, buffer: AudioBuffer, duration: number) {
  const first = Math.round(track.offset * mixRate)
  const frames = Math.round(audioLength(track, duration) * mixRate)
  if (frames + first > buffer.length + 1) throw Error(mismatch)
  const left = buffer.getChannelData(0)
  const right = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : left
  const data = new DataView(new ArrayBuffer(frames * 4))
  const sample = (v: number) => Math.max(-32768, Math.min(32767, Math.round(v * 32768)))
  for (let i = 0; i < frames; i++) {
    data.setInt16(i * 4, sample(left[first + i]), true)
    data.setInt16(i * 4 + 2, sample(right[first + i]), true)
  }
  return { pcm: data.buffer, audio: { frames, start: track.start, level: track.level } }
}

type Playing = {
  source: AudioBufferSourceNode
  buffer: AudioBuffer
  time: number
  offset: number
  end: number
}
type Mixer = {
  context: AudioContext
  added: GainNode
  original?: GainNode
  video: HTMLVideoElement
  current?: Playing
}
function stop(mixer?: Mixer) {
  if (!mixer?.current) return
  mixer.current.source.stop()
  mixer.current.source.disconnect()
  mixer.current = undefined
}

function setMediaVolume(el: HTMLVideoElement, level: number) {
  try {
    el.volume = level / 100
  } catch {
    /* iOS uses the gain node in prepare. */
  }
}

// Video remains the clock. The added track follows the finished edit, so a
// jump over a removed range does not jump over the recording. Pause if video
// stalls, and resync on a seek or when clocks differ by more than two frames.
export function useMixPreview(
  video: RefObject<HTMLVideoElement | null>,
  cut: Cut,
  buffer: AudioBuffer | undefined,
  playing: boolean,
  position: number,
) {
  const active = useRef<Mixer | undefined>(undefined)
  const original = cut.originalLevel ?? 100
  function prepare() {
    const el = video.current
    if (!el) return
    if (!active.current && (buffer || original !== 100)) {
      const context = new AudioContext()
      const added = context.createGain()
      added.connect(context.destination)
      active.current = { video: el, context, added }
    }
    const mixer = active.current
    if (!mixer) return
    if (!mixer.original && original !== 100 && el.volume !== original / 100) {
      // iOS may lock HTMLMediaElement.volume. Use a Web Audio gain instead.
      const node = mixer.context.createMediaElementSource(el)
      mixer.original = mixer.context.createGain()
      mixer.original.gain.value = original / 100
      node.connect(mixer.original).connect(mixer.context.destination)
    }
    void mixer.context.resume().catch(() => {})
  }
  useEffect(() => {
    const el = video.current
    if (!el) return
    const mixer = active.current
    if (mixer?.original) mixer.original.gain.value = original / 100
    else setMediaVolume(el, original)
  }, [original, video, cut])
  useEffect(() => {
    const mixer = active.current
    if (!mixer) return
    const track = cut.audio
    const elapsed = outputTime(cut, position)
    const duration = timeline(cut.start, cut.end, cut.cuts).duration
    const local = track && elapsed - track.start
    if (
      !buffer ||
      !playing ||
      !track ||
      !track.level ||
      mixer.video.paused ||
      mixer.video.readyState < 2 ||
      local === undefined ||
      local < 0 ||
      elapsed >= duration ||
      local >= track.end - track.offset
    ) {
      stop(mixer)
      return
    }
    const offset = track.offset + local
    const { context, current, added } = mixer
    added.gain.value = track.level / 100
    if (
      current &&
      current.buffer === buffer &&
      current.end === track.end &&
      Math.abs(offset - current.offset - (context.currentTime - current.time)) < 0.066
    )
      return
    stop(mixer)
    const source = context.createBufferSource()
    source.buffer = buffer
    source.connect(added)
    mixer.current = { source, buffer, time: context.currentTime, offset, end: track.end }
    source.start(0, offset, Math.min(duration - elapsed, track.end - offset))
  }, [playing, position, cut, buffer])
  const mounted = cut.end > 0
  useEffect(() => {
    if (!mounted) return
    return () => {
      stop(active.current)
      void active.current?.context.close()
      active.current = undefined
    }
  }, [mounted])
  return prepare
}
