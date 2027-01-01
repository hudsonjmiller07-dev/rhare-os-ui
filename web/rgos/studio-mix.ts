import { fps, timeline, type Interval } from './studio-timing.ts'

export const mixRate = 44100
export const audioFileLimit = 25 * 1024 ** 2
export const audioSeconds = 300
export const levelOK = (n: number) => Number.isInteger(n) && n >= 0 && n <= 100
export type AudioTrack = {
  name: string
  bytes: number
  sample: string
  duration: number
  start: number
  offset: number
  end: number
  level: number
  // Held only by this editing session. Projects keep a fingerprint for relink.
  file?: File
}

type Range = Interval & { cuts: Interval[] }
export function outputTime(cut: Range, at: number) {
  const { removed, duration } = timeline(cut.start, cut.end, cut.cuts)
  const n = Math.max(0, at - cut.start) * fps
  const kept = removed.reduce((t, gap) => t - Math.max(0, Math.min(n, gap.end) - gap.start), n)
  return Math.max(0, Math.min(duration, kept / fps))
}

export function sourceTime(cut: Range, at: number) {
  const { removed } = timeline(cut.start, cut.end, cut.cuts)
  const n = removed.reduce((t, gap) => (t >= gap.start ? t + gap.end - gap.start : t), at * fps)
  return Math.min(cut.end, cut.start + n / fps)
}

export function audioLength(track: AudioTrack, duration: number) {
  return Math.max(0, Math.min(duration - track.start, track.end - track.offset))
}

export function audioIssue(track: AudioTrack, duration: number) {
  if (track.start >= duration) return 'Move the audio start inside the finished edit.'
  if (track.offset >= track.end) return 'Set audio out after audio in.'
  if (audioLength(track, duration) < 1 / fps - 1e-8) return 'Keep at least one frame of added audio.'
  return ''
}

export function storedAudio(track: AudioTrack): AudioTrack | null {
  if (!track || typeof track !== 'object') return null
  const { name, bytes, sample, duration, start, offset, end, level } = track
  const within = (n: number, max: number) => Number.isFinite(n) && n >= 0 && n <= max
  if (
    typeof name !== 'string' ||
    !name.length ||
    name.length > 256 ||
    typeof sample !== 'string' ||
    !/^[a-f0-9]{64}$/.test(sample) ||
    !Number.isSafeInteger(bytes) ||
    !bytes ||
    !within(bytes, audioFileLimit) ||
    !within(duration, audioSeconds) ||
    !within(start, 600) ||
    !within(offset, duration) ||
    !within(end, duration) ||
    !levelOK(level)
  )
    return null
  return { name, bytes, sample, duration, start, offset, end, level }
}

// Uploaded audio is only the selected, decoded stereo samples. Its original
// path, file name, embedded tags, cover art and unused sections stay local.
export function readMix(value: unknown, duration: number) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const { frames, start, level } = value as { frames: number; start: number; level: number }
  if (
    !Number.isSafeInteger(frames) ||
    frames < mixRate / fps ||
    frames > mixRate * audioSeconds ||
    !Number.isFinite(start) ||
    start < 0 ||
    start + frames / mixRate > duration + 1 / mixRate ||
    !levelOK(level)
  )
    return null
  return { frames, level, start, bytes: frames * 4 }
}
