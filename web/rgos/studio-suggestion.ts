import { visibleCues, visibleLayer } from './studio-cues.ts'
import type { Cut, Layer } from './studio-project'
import { readCuts, timeline, type Interval } from './studio-timing.ts'
import { audioIssue } from './studio-mix.ts'

type Title = Pick<Layer, 'start' | 'end' | 'text' | 'style'> & Partial<Pick<Layer, 'x' | 'y' | 'size'>>
type Response = Interval & { provider: string; muted: boolean; cuts?: Interval[]; captions: Title[] }
export type Decision =
  | { kind: 'trim'; start: number; end: number }
  | { kind: 'audio'; muted: boolean; level?: number }
  | { kind: 'framing'; framing: Cut['framing'] }
  | { kind: 'restore' }
  | { kind: 'cut'; start: number; end: number }
  | { kind: 'title'; layer: Layer }
export type Proposal = { changes: Decision[]; base: Cut; frameCount: number; local?: { position: number } }
const between = (v: number, min: number, max: number) => Number.isFinite(v) && v >= min && v <= max
const same = (a: Interval, b: Interval) => a.start === b.start && a.end === b.end
const invalid = () => Error('That suggestion has invalid timings. Your edit is unchanged.')
const byTime = (a: Interval, b: Interval) => a.start - b.start

// Strip everything outside the approved edit vocabulary. In particular a
// model cannot replace the current artwork, soundtrack, framing or captions.
export function propose(base: Cut, plan: Response, frameCount: number): Proposal {
  if (
    plan?.provider !== 'chatgpt' ||
    typeof plan.muted !== 'boolean' ||
    !between(plan.start, base.start, base.end) ||
    !between(plan.end, base.start, base.end) ||
    plan.end - plan.start < 1 / 30 ||
    !Array.isArray(plan.captions) ||
    plan.captions.length > 12
  )
    throw invalid()
  const cuts = readCuts(plan.cuts, plan.start, plan.end)
  if (!cuts || base.cuts.some((g) => !cuts.some((hit) => same(hit, g)))) throw invalid()
  const changes: Decision[] = []
  if (!same(plan, base)) changes.push({ kind: 'trim', start: plan.start, end: plan.end })
  for (const gap of cuts) if (!base.cuts.some((g) => same(g, gap))) changes.push({ kind: 'cut', ...gap })
  if (plan.muted !== base.muted) changes.push({ kind: 'audio', muted: plan.muted })
  for (const caption of plan.captions) {
    if (!caption) throw invalid()
    const {
      text,
      start,
      end,
      style,
      x = 50,
      y = base.captions.length && base.placement === 'bottom' ? 22 : 80,
      size = 7,
    } = caption
    if (
      !between(start, plan.start, plan.end) ||
      !between(end, plan.start, plan.end) ||
      end - start < 1 / 30 ||
      !between(x, 0, 100) ||
      !between(y, 0, 100) ||
      !between(size, 3, 20) ||
      !['title', 'label', 'accent'].includes(style) ||
      typeof text !== 'string' ||
      !text.trim() ||
      text.length > 120 ||
      /[\p{Cc}\p{Bidi_Control}]/u.test(text) ||
      cuts.some((g) => g.start <= start && end <= g.end)
    )
      throw invalid()
    changes.push({
      kind: 'title',
      layer: { id: crypto.randomUUID(), text: text.trim(), start, end, style, x, y, size },
    })
  }
  if (!changes.length)
    throw Error('No changes suggested. Try describing the exact moment or title you want.')
  return { changes, base, frameCount }
}

export function compile(proposal: Proposal, omitted: ReadonlySet<number>) {
  const { base, changes } = proposal
  const next: Cut = { ...base, layers: [...base.layers], cuts: [...base.cuts] }
  let first = Infinity
  const selected = changes.filter((_, i) => !omitted.has(i))
  for (const item of selected) {
    if (item.kind === 'audio') {
      next.muted = item.muted
      if (item.level !== undefined) next.originalLevel = item.level
    } else if (item.kind === 'restore') next.cuts = []
    else if (item.kind === 'framing') next.framing = item.framing
    else if (item.kind === 'trim') {
      next.start = item.start
      next.end = item.end
    } else if (item.kind === 'title') {
      next.layers.push(item.layer)
      first = Math.min(first, item.layer.start)
    } else {
      next.cuts.push({ start: item.start, end: item.end })
      first = Math.min(first, item.start - 0.55)
    }
  }
  next.cuts.sort(byTime)
  const duration = timeline(next.start, next.end, next.cuts).duration
  // Dropping a proposed trim changes the origin of the 30 fps grid. Check
  // visibility again after any selection, including cuts the user declined.
  const titles = next.layers.slice(base.layers.length)
  // Local cuts preserve every layer. Studio requires a separate review
  // before exporting with hidden visuals. Models may never hide a visual.
  const hidesVisual = base.layers.some((item) => visibleLayer(base, item) && !visibleLayer(next, item))
  const issue = !selected.length
    ? 'Select at least one change.'
    : next.layers.length > 12
      ? 'Uncheck ' +
        (next.layers.length - 12) +
        ' proposed title' +
        (next.layers.length === 13 ? '' : 's') +
        ' to fit the 12-layer limit.'
      : next.end - next.start > 600 || next.end - next.start < 1 / 30
        ? 'Review the trim length.'
        : !readCuts(next.cuts, next.start, next.end)
          ? 'Review the cut times.'
          : titles.some((title) => !visibleLayer(next, title)) ||
              visibleCues({ ...next, captions: titles }).length !== titles.length
            ? 'A selected title has no visible frames. Adjust your trim and cut choices or uncheck the title.'
            : hidesVisual && !proposal.local
              ? 'This trim or cut would hide an existing visual. Uncheck that change or move the layer first.'
              : next.audio && audioIssue(next.audio, duration)
                ? 'The shorter video would exclude your added audio. Keep more footage or move the track first.'
                : ''
  const focus =
    proposal.local && titles.length
      ? Math.max(next.start, titles[0].start)
      : Number.isFinite(first)
        ? Math.max(next.start, first)
        : proposal.local && !selected.some((item) => item.kind === 'trim')
          ? proposal.local.position
          : next.start
  return { next, issue, duration, focus, selected, hidesVisual }
}

export function seekKept(cut: Cut, position: number) {
  const p = Math.max(cut.start, Math.min(cut.end, position))
  return cut.cuts.find((g) => p >= g.start && p < g.end - 0.0001)?.end ?? p
}
