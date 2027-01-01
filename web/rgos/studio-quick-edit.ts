// Plain language is interpreted only against this allowlist. No instructions,
// text or source bytes leave the tab. A failed clause invalidates the whole edit.
import type { Cut } from './studio-project'
import { original, type Framing } from './studio-framing.ts'
import { fps, maxCuts, parseCuts, readCuts } from './studio-timing.ts'
import type { Decision, Proposal } from './studio-suggestion'

const round = (n: number) => Math.round(n * 1000) / 1000
const badTime = 'Use seconds or a time like 1:05.5 from the original video.'
const badRange = 'Keep a range inside the original video, from one frame up to 10 minutes.'
const badCuts = 'Use up to 16 separate cuts inside the trim. Leave at least 0.034 seconds between edges.'

function seconds(input: string) {
  const value = input.trim().toLowerCase()
  const clock = /^(?:(\d{1,2}):)?(\d{1,3}):([0-5]\d(?:\.\d{1,3})?)$/.exec(value)
  if (clock && (!clock[1] || Number(clock[2]) < 60))
    return round(Number(clock[1] ?? 0) * 3600 + Number(clock[2]) * 60 + Number(clock[3]))
  const numeric = /^(\d{1,6}(?:\.\d{1,3})?|\.\d{1,3})\s*(?:s|secs?|seconds?)?$/.exec(value)
  if (numeric) return Number(numeric[1])
  throw Error(badTime)
}

function split(text: string) {
  // A title can itself contain words like “and mute”, times or punctuation.
  const titles: string[] = []
  if (text.length > 2000 || /[\p{Cc}\p{Bidi_Control}]/u.test(text.replace(/[\r\n]/g, '')))
    throw Error('Use plain text up to 2,000 characters.')
  const plain = text.replace(/"([^"]*)"|“([^”]*)”/g, (_, straight, curly) => {
    titles.push((straight ?? curly).trim().replace(/[\r\n]+/g, ' '))
    return '"' + (titles.length - 1) + '"'
  })
  const clauses = plain
    .trim()
    .replace(/[\r\n]+/g, '; ')
    .replace(/^please\s+/i, '')
    .replace(/[.!]$/, '')
    .replace(/\s+/g, ' ')
    .replace(/[,;] ?(?:and )?(?:then )?/gi, ', ')
    // Preserve ranges such as “cut 1 to 2 and 4 to 5” as a single instruction.
    .split(/(?:, | (?:and then|and|then) )(?!(?:from )?[\d.])/i)
    .map((part) => part.trim())
  if (clauses.length > 12) throw Error('Try up to 12 instructions in one edit.')
  return { clauses, titles }
}

function range(value: string) {
  const pair = value.replace(/^from /i, '').split(/\s*(?:\bto\b|through|[-–])\s*/i)
  if (pair.length !== 2) throw Error('Give a start and end, like “from 0:02 to 0:05”.')
  return { start: seconds(pair[0]), end: seconds(pair[1]) }
}

function framing(value: string): Framing | undefined {
  const match =
    /^(?:(make|crop|fit|fill|set|change|resize|restore|switch) )?(?:(?:it|this|the (?:clip|video|aspect ratio|frame)) )?(?:to )?(?:a )?(9:16|16:9|1:1|portrait|vertical|horizontal|landscape|square|original)(?: (?:video|format|aspect ratio))?(?: (?:with )?(fit|fill))?$/i.exec(
      value,
    )
  if (!match) return
  const shape = match[2].toLowerCase()
  if (shape === 'original') return original
  return {
    shape: /^(?:9:16|portrait|vertical)$/.test(shape)
      ? '9:16'
      : /^(?:1:1|square)$/.test(shape)
        ? '1:1'
        : '16:9',
    mode: /^fill$/i.test(match[3] ?? '') || (!match[3] && /^(crop|fill)$/i.test(match[1])) ? 'fill' : 'fit',
    position: 50,
  }
}

export function quickEdit(base: Cut, text: string, duration: number, position: number): Proposal {
  const { titles, clauses } = split(text)
  const changes: Decision[] = []
  let { start, end } = base
  const add = (change: Decision) => {
    if (change.kind !== 'title' && change.kind !== 'cut' && changes.some((v) => v.kind === change.kind))
      throw Error(
        'Use one ' +
          { audio: 'sound setting', trim: 'trim', framing: 'aspect ratio', restore: 'restore command' }[
            change.kind
          ] +
          ' per edit.',
      )
    changes.push(change)
  }
  const pending: { text: string; when: string }[] = []
  for (const cmd of clauses) {
    const title = /^(?:add )?(?:a )?(?:title|caption)(?: it)? "(\d+)"(?: (.+))?$/i.exec(cmd)
    const audio = /^(unmute|mute)(?: (?:the )?(?:original )?(?:audio|sound|clip|video|it))?$/i.exec(cmd)
    const level =
      /^(?:set |lower |reduce |raise )?(?:the )?(?:original )?(?:sound|volume|audio)(?: level)?(?: to)? (\d{1,3})%$/i.exec(
        cmd,
      )
    const relative = /^(keep|trim|remove|cut|skip)(?: off| out)? (?:the )?(first|last) (.+)$/i.exec(cmd)
    const frame = framing(cmd)
    if (title) pending.push({ text: titles[Number(title[1])], when: title[2] ?? '' })
    else if (audio) {
      const muted = /^mute$/i.test(audio[1])
      add({ kind: 'audio', muted, ...(!muted && base.originalLevel === 0 ? { level: 100 } : {}) })
    } else if (level) {
      const volume = Number(level[1])
      if (volume > 100) throw Error('Use an original volume between 0% and 100%.')
      add({ kind: 'audio', level: volume, muted: volume === 0 })
    } else if (frame) add({ kind: 'framing', framing: frame })
    else if (/^(?:clear|restore)(?: all)? cuts$/i.test(cmd)) add({ kind: 'restore' })
    else if (relative || /^(?:keep|trim) /i.test(cmd)) {
      if (relative) {
        const n = seconds(relative[3])
        const first = /^first$/i.test(relative[2])
        const keep = /^keep$/i.test(relative[1])
        if (first === keep) end = round(first ? start + n : end - n)
        else start = round(first ? start + n : end - n)
        if (!n || start < base.start || end > base.end) throw Error('Use a length inside the current trim.')
      } else {
        const pair = range(cmd.replace(/^(?:trim|keep) (?:the )?(?:(?:video|clip) )?(?:to )?/i, ''))
        start = pair.start
        end = pair.end
      }
      add({ kind: 'trim', start, end })
    } else if (/^(?:cut|remove|skip) /i.test(cmd)) {
      const parts = cmd.replace(/^(?:cut|remove|skip) (?:out )?/i, '')
      const cuts = parseCuts(cmd) ?? parts.split(/ ?, ?(?:and )?| and /i).map(range)
      if (cuts.length > maxCuts) throw Error(badCuts)
      for (const gap of cuts) add({ kind: 'cut', start: round(gap.start), end: round(gap.end) })
    } else
      throw Error(
        'Try “Keep the first 5s”, “Cut 1 to 3” or “Title "Hello" here”. Put title text in quotes.',
      )
  }

  if (start < 0 || end > duration || end - start < 1 / fps || end - start > 600) throw Error(badRange)
  const restore = changes.some((v) => v.kind === 'restore')
  const cuts = changes.filter((v) => v.kind === 'cut')
  if (restore && cuts.length) throw Error('Restore existing cuts before making new ones.')
  if (!restore && !readCuts(base.cuts, start, end))
    throw Error('Keep existing cuts inside the trim, or restore them before trimming.')
  const removed = readCuts(
    [...(restore ? [] : base.cuts), ...cuts].sort((a, b) => a.start - b.start),
    start,
    end,
  )
  if (!removed) throw Error(badCuts)
  for (const { text, when } of pending) {
    if (!text || text.length > 120) throw Error('Use 1 to 120 characters in each quoted title.')
    const timing =
      /^(?:(?:at |from )?(here|(?:the )?playhead|(?:the )?start|[\d.:]+(?: ?(?:s|secs?|seconds?))?))?(?: ?(for|to) (.+))?$/i.exec(
        when,
      )
    if (!timing) throw Error('Try “Title "Hello" here for 2s” or “Title "Hello" from 2 to 4”.')
    const point = timing[1]
    const inFrame =
      position >= start &&
      position < end - 1 / fps &&
      !removed.some((gap) => position >= gap.start && position < gap.end)
    const a = round(
      !point
        ? inFrame
          ? position
          : start
        : /here|playhead/i.test(point)
          ? position
          : /start/i.test(point)
            ? start
            : seconds(point),
    )
    const b = timing[3]
      ? round((/^for$/i.test(timing[2]) ? a : 0) + seconds(timing[3]))
      : Math.min(end, round(a + 3))
    if (a < start || b > end || b - a < 1 / fps)
      throw Error('Keep the title inside the trim. Choose a playhead or start time in the kept footage.')
    add({
      kind: 'title',
      layer: {
        id: crypto.randomUUID(),
        text,
        start: a,
        end: b,
        x: 50,
        y: base.captions.length && base.placement === 'bottom' ? 22 : 80,
        size: 7,
        style: 'label',
      },
    })
  }
  const effective = changes.filter((item) => {
    if (item.kind === 'trim') return start !== base.start || end !== base.end
    if (item.kind === 'audio')
      return (
        item.muted !== base.muted ||
        (item.level ?? base.originalLevel ?? 100) !== (base.originalLevel ?? 100)
      )
    if (item.kind === 'restore') return base.cuts.length > 0
    if (item.kind === 'framing')
      return (
        item.framing.shape !== base.framing.shape ||
        item.framing.mode !== base.framing.mode ||
        item.framing.position !== base.framing.position
      )
    return true
  })
  if (!effective.length) throw Error('This edit already matches your request.')
  return { base, changes: effective, local: { position }, frameCount: 0 }
}
