// Shared by preview, the project library, editor suggestions and FFmpeg.
// All decisions use original source seconds. Removing a range never moves
// the source times of another cut or a visual.
export type Interval = { start: number; end: number }
export const maxCuts = 16
export const fps = 30
const frame = 1 / fps - 1e-8
const point = (s: number) => Math.round(s * 1000) / 1000

// Strip extra fields before decisions enter a prompt, project or render.
export function readCuts(value: unknown, start: number, end: number): Interval[] | null {
  if (value === undefined) return [] // Prior projects and clients
  if (!Array.isArray(value) || value.length > maxCuts) return null
  const cuts: Interval[] = []
  let previous = start
  for (const v of value) {
    if (!Number.isFinite(v?.start) || !Number.isFinite(v?.end)) return null
    const a = point(v.start),
      b = point(v.end)
    if (a - previous < frame || b - a < frame || end - b < frame) return null
    cuts.push({ start: a, end: b })
    previous = b
  }
  return cuts
}

// Both video and audio use the same frame boundaries. Rounding each source
// boundary once avoids accumulating sync error across many short removals.
export function timeline(start: number, end: number, cuts: Interval[]) {
  const frameAt = (sec: number) => Math.round((sec - start) * fps)
  const removed = cuts.map((c) => ({ start: frameAt(c.start), end: frameAt(c.end) }))
  const frames = removed.reduce((n, c) => n - (c.end - c.start), frameAt(end))
  return { removed, duration: cuts.length ? frames / fps : end - start }
}

export function parseCuts(text: string): Interval[] | null {
  const items = text
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/^(?:cut|remove|skip)\s+(?:out\s+)?/i, '')
    .split(/ ?, ?(?:and )?| and /i)
  if (items.length > maxCuts) return null
  const cuts = []
  for (const item of items) {
    const pair = /^(?:from\s+)?(\d+(?:\.\d+)?)\s*s?\s*(?:to|[-–])\s*(\d+(?:\.\d+)?)\s*s?$/i.exec(item)
    if (!pair) return null
    cuts.push({ start: Number(pair[1]), end: Number(pair[2]) })
  }
  return cuts
}
