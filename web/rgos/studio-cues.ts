import { fps, timeline, type Interval } from './studio-timing.ts'

export type Cue = Interval & { text: string }
export type Placement = 'top' | 'bottom'
export type CaptionCut = Interval & { captions: Cue[]; cuts: Interval[]; placement: Placement }
export const maxCues = 100
export const maxText = 240
export const maxSubtitleBytes = 128 * 1024
export const maxStripHeight = 360
export const maxSequenceBytes = 12 * 1024 ** 2
export const roundTime = (n: number) => Math.round(n * 1000) / 1000

export function cueIssue(cues: Cue[], duration: number) {
  if (!Array.isArray(cues) || cues.length > maxCues) return 'Use up to 100 captions.'
  let last = 0
  for (let i = 0; i < cues.length; i++) {
    const cue = cues[i]
    const label = 'Caption ' + (i + 1)
    if (
      !cue ||
      !Number.isFinite(cue.start) ||
      !Number.isFinite(cue.end) ||
      cue.end > duration ||
      cue.start < 0 ||
      cue.end - cue.start < 1 / fps - 1e-8
    )
      return label + ' needs at least one frame within the original video.'
    if (cue.start < last) return label + ' overlaps an earlier caption. Check the source times.'
    if (
      typeof cue.text !== 'string' ||
      !cue.text.trim() ||
      cue.text.length > maxText ||
      cue.text.split('\n').length > 4 ||
      /[\p{Cc}\p{Cs}\p{Bidi_Control}\p{Zl}\p{Zp}]/u.test(cue.text.replaceAll('\n', ''))
    )
      return label + ' needs plain text, up to 240 characters and four lines.'
    last = cue.end
  }
  return ''
}

function stamp(value: string) {
  const matches = /^(?:(\d{1,2}):)?([0-5]\d):([0-5]\d)[.,](\d{3})$/.exec(value)
  return matches
    ? Number(matches[1] || 0) * 3600 +
        Number(matches[2]) * 60 +
        Number(matches[3]) +
        Number(matches[4]) / 1000
    : NaN
}

// Parse timing as data only. Never mount subtitle HTML, CSS, regions or URLs.
export function parseSubtitles(raw: string, duration: number): Cue[] {
  if (raw.length > maxSubtitleBytes || new TextEncoder().encode(raw).length > maxSubtitleBytes)
    throw Error('Choose a UTF-8 subtitle file up to 128 KB.')
  const groups = raw
    .replace(/\r\n?/g, '\n')
    .trim()
    .split(/\n(?:[ \t]*\n)+/)
  const vtt = /^WEBVTT(?:\s|$)/.test(groups[0])
  if (vtt && !groups[0].includes('-->')) groups.shift()
  const cues: Cue[] = []
  for (const block of groups) {
    if (vtt && /^(?:NOTE|STYLE|REGION)(?:\s|$)/.test(block)) continue
    const lines = block.split('\n')
    if (!lines[0].includes('-->')) lines.shift() // Cue number or WebVTT identifier.
    const match = /^\s*(\S+)\s*-->\s*(\S+)(?:\s+.*)?$/.exec(lines.shift() || '')
    if (!match || lines.some((line) => line.includes('-->')))
      throw Error('Check the timecodes and blank line before caption ' + (cues.length + 1) + '.')
    const text = lines
      .join('\n')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/?(?:b|u|i|c|v|lang|ruby|rt|font)(?:[ .][^<>\n]*)?>|<\d{2}:\d{2}(?::\d{2})?\.\d{3}>/gi, '')
      .replace(
        /&(?:amp|lt|gt|nbsp);/g,
        (s) => ({ '&amp;': '&', '&lt;': '<', '&gt;': '>', '&nbsp;': ' ' })[s]!,
      )
      .replaceAll('\t', ' ')
      .trim()
    cues.push({ start: stamp(match[1]), end: stamp(match[2]), text })
    if (cues.length > maxCues) throw Error('Use up to 100 captions.')
  }
  const issue = cueIssue(cues, duration)
  if (issue || !cues.length) throw Error(issue || 'No timed captions found.')
  return cues
}

export function captionBox(width: number, height: number, placement: Placement) {
  const strip = Math.max(2, Math.round(Math.min(height * 0.34, width * 0.4, maxStripHeight) / 2) * 2)
  const margin = Math.min(height - strip, Math.round((height * 0.07) / 2) * 2)
  return { width, height: strip, top: placement === 'top' ? margin : height - strip - margin }
}

// Cue times stay on the original source. Use the same cut rounding as the
// video and the same end-exclusive frame edges as Studio's other overlays.
export function outputFrame(at: number, start: number, removed: Interval[]) {
  const n = Math.max(0, Math.ceil((at - start) * fps - 1e-8))
  return removed.reduce((frame, c) => frame - Math.max(0, Math.min(c.end, n) - c.start), n)
}
// A layer can overlap a kept interval in seconds but miss every 30 fps
// frame. Use the export grid for timeline warnings and proposal review too.
export function visibleLayer(cut: Interval & { cuts: Interval[] }, layer: Interval) {
  // Cuts round to the nearest frame, while a layer ends at the next
  // frame. Never let that difference expose a graphic inside removed footage.
  if (cut.cuts.some((gap) => gap.start <= layer.start && layer.end <= gap.end)) return false
  const { removed, duration } = timeline(cut.start, cut.end, cut.cuts)
  const last = Math.ceil(duration * fps - 1e-8)
  return (
    outputFrame(layer.start, cut.start, removed) < Math.min(last, outputFrame(layer.end, cut.start, removed))
  )
}
export function visibleCues(cut: CaptionCut) {
  const { removed, duration } = timeline(cut.start, cut.end, cut.cuts)
  const frame = (t: number) => Math.min(Math.ceil(duration * fps - 1e-8), outputFrame(t, cut.start, removed))
  return cut.captions
    .map((c) => ({ start: frame(c.start), end: frame(c.end), text: c.text }))
    .filter((c) => c.start < c.end)
}

function srtTime(frame: number) {
  const ms = Math.round((frame / fps) * 1000)
  return (
    [Math.floor(ms / 3600000), Math.floor(ms / 60000) % 60, Math.floor(ms / 1000) % 60]
      .map((value) => String(value).padStart(2, '0'))
      .join(':') +
    ',' +
    String(ms % 1000).padStart(3, '0')
  )
}
export function editedSrt(cut: CaptionCut) {
  const plain = (text: string) =>
    text
      .trim()
      .replace(/\n\s*\n/g, '\n')
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
  return visibleCues(cut)
    .map(
      ({ text, start, end }, i) =>
        [i + 1, srtTime(start) + ' --> ' + srtTime(end), plain(text)].join('\n') + '\n',
    )
    .join('\n')
}
