import { Component, startTransition, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ReactNode, RefObject } from 'react'
import type { Message } from '../client'
import { placePictures, watchPictures } from './pictures'

// iOS glides from its own position and throws away a corrected one, so there
// older messages join only while the list is still and no finger is on it.
const glides = CSS.supports('-webkit-touch-callout', 'none')

// The latest messages that fill the window, guessed low from their text. Opening
// a chat draws only these. Older ones follow right after, out of sight.
function screenful(rows: Message[], end: number) {
  let from = end
  for (let height = 0; from > 0 && end - from < 24 && height < innerHeight + 100; ) {
    const { text } = rows[--from]
    const lines = Math.max(text.length / (innerWidth < 700 ? 60 : 130), text.split(/\n+/).length)
    height += 40 + (text.length < 6000 ? Math.min(20, lines - 1) * 18 : 0)
  }
  return from
}

// Not a CSS variable: those are inherited, and restyle everything in the row.
const setHeight = (row: HTMLElement, height: number) =>
  row.style.setProperty('contain-intrinsic-block-size', height + 'px')

function readingRow(stream: HTMLElement, turns: ArrayLike<Element>) {
  const edge = stream.getBoundingClientRect().top
  let low = 0,
    high = turns.length - 1
  while (low < high) {
    const mid = (low + high) >> 1
    if (turns[mid].getBoundingClientRect().bottom > edge) high = mid
    else low = mid + 1
  }
  // A partly visible picture can itself be the one that grows. Prefer
  // the next row if it is nearby. The first row also gains space above
  // it when older messages join.
  const row = turns[low]
  const next = turns[low + 1]
  if (!low && next) return next
  if (next && row.getBoundingClientRect().top < edge && next.getBoundingClientRect().top < edge + stream.clientHeight / 2)
    return next
  return row
}

// Keep the line being read when a picture above it arrives, decodes or
// changes size with the keyboard. Native anchoring can miss the second
// resize when older messages are added in the same frame.
// Remember a position in the transcript, so scrolling itself is never undone.
//
// A change of window size, such as turning the phone, can leave the browser at
// the end of a chat that now fits. That is not the reader choosing to follow.
// The line stays noted through any number of sizes until the reader scrolls.
const keepers = new WeakMap<HTMLElement, () => boolean>()
export const resizing = (stream: HTMLElement) => keepers.get(stream)?.() ?? false

function readingPlace(stream: HTMLElement, follow: RefObject<boolean>, gliding: () => boolean) {
  const transcript = stream.querySelector<HTMLElement>('.transcript')
  if (!transcript || typeof ResizeObserver === 'undefined') return
  // Only one correction, including during history and width changes.
  stream.style.overflowAnchor = 'none'
  const turns = transcript.getElementsByClassName('turn')
  let point: { row: Element; top: number } | undefined
  // The same line by its distance from the top of the window.
  let view: { row: Element; top: number } | undefined
  let held: { row: Element; top: number } | undefined
  let seen = ''
  let expected = 0
  const size = () => stream.clientWidth + 'x' + stream.clientHeight
  const scrolled = () => Math.abs(stream.scrollTop - expected) > 1
  const offset = (row: Element) => row.getBoundingClientRect().top - stream.getBoundingClientRect().top
  const position = (row: Element) => row.getBoundingClientRect().top - stream.getBoundingClientRect().top + stream.scrollTop
  function remember() {
    const row = readingRow(stream, turns)
    point = row ? { row, top: position(row) } : undefined
    view = row && !follow.current ? { row, top: offset(row) } : undefined
    expected = stream.scrollTop
  }
  // iOS throws away a new scroll position while the list glides. Until it
  // rests, the messages move up by what joined above them instead.
  let shift = 0
  function shiftBy(distance: number) {
    shift += distance
    transcript!.style.marginTop = -shift + 'px'
  }
  function settle() {
    if (!shift) return
    const distance = shift
    shift = 0
    transcript!.style.removeProperty('margin-top')
    stream.scrollTop += distance
    remember()
  }
  // A scroll event or a history prepend can precede the resize callback.
  // Apply any pending displacement before recording a fresh position.
  function restore() {
    const glide = gliding()
    const now = size()
    if (now !== seen) held ??= view
    seen = now
    if (glide || follow.current || !held?.row.isConnected) held = undefined
    if (held) {
      const moved = offset(held.row) - held.top
      if (Math.abs(moved) > 0.5) stream.scrollTop += moved
    } else if (point?.row.isConnected && (glide || !follow.current)) {
      const displacement = position(point.row) - point.top
      if (Math.abs(displacement) > 0.5) {
        if (glide) shiftBy(displacement)
        else stream.scrollTop += displacement
      }
    }
    remember()
  }
  const resize = new ResizeObserver(restore)
  const scroll = () => {
    if (size() === seen && scrolled()) held = undefined
    restore()
  }
  keepers.set(stream, () => !gliding() && (size() !== seen || (!!held && !scrolled())))
  stream.addEventListener('scroll', scroll, { passive: true })
  // A slow scroll moves a point at a time, less than the rounding allowed above.
  const byHand = () => {
    held = undefined
  }
  for (const name of ['wheel', 'touchmove'] as const) stream.addEventListener(name, byHand, { passive: true })
  resize.observe(transcript)
  // evenOut adjusts padding during a transcript resize. The viewport stays the same.
  resize.observe(stream, { box: 'border-box' })
  return {
    remember,
    restore,
    settle,
    close() {
      settle()
      resize.disconnect()
      keepers.delete(stream)
      stream.removeEventListener('scroll', scroll)
      for (const name of ['wheel', 'touchmove'] as const) stream.removeEventListener(name, byHand)
      stream.style.removeProperty('overflow-anchor')
    },
  }
}

type Draw = (m: Message, before?: Message, next?: Message) => ReactNode
type Kept = { m: Message; before?: Message; next?: Message; mark: string; draw: Draw; row: ReactNode }

// Messages are rarely a whole number of points high, and the browser scrolls in
// whole ones. A trace of space at the very top makes up the difference, so the
// text on screen stays exactly where it is when older messages join.
const spare = new WeakMap<HTMLElement, number>()
export function evenOut(stream: HTMLElement | null) {
  const height = stream?.querySelector('.transcript')?.getBoundingClientRect().height
  if (!stream || !height) return
  const old = spare.get(stream) ?? 0
  const more = Math.ceil(height) - height
  if (Math.abs(more - old) < 0.01) return
  stream.style.paddingTop = parseFloat(getComputedStyle(stream).paddingTop) - old + more + 'px'
  spare.set(stream, more)
}

// Runs right before the page changes, the last moment to note a place. Taken any
// earlier, a picture that loads in between would move the reader.
class BeforeChange extends Component<{ on: number; run: () => void }> {
  override getSnapshotBeforeUpdate(before: { on: number }) {
    if (before.on !== this.props.on) this.props.run()
    return null
  }
  override componentDidUpdate() {}
  override render() {
    return null
  }
}

// The messages of an open chat. It starts with the latest ones and adds older
// ones a few at a time, well before a reader scrolling up can reach them.
// Messages that did not change keep their finished drawing, so neither typing
// nor loading waits for the whole conversation.
export function Rows({
  rows,
  first,
  end,
  resume,
  focus,
  list,
  follow,
  lastBottom,
  lastSize,
  typed,
  mark,
  draw,
}: {
  rows: Message[]
  first: number
  end: number
  resume?: boolean
  focus?: object
  list: RefObject<HTMLDivElement | null>
  follow: RefObject<boolean>
  // Where the end was, and how far the chat could scroll, when it last moved there.
  lastBottom: RefObject<number>
  lastSize: RefObject<number>
  // The text being written. It changes nothing here.
  typed: string
  // What a message shows right now beyond its text: open, copied, selected.
  mark: (m: Message) => string
  draw: Draw
}) {
  // Other news redraws every message in the background. Typing would do that for
  // each letter, so it waits for a pause.
  const [late, settle] = useState(() => draw)
  const wrote = useRef({ typed, at: 0 })
  useEffect(() => {
    if (wrote.current.typed !== typed) wrote.current = { typed, at: performance.now() }
    const timer = setTimeout(
      () => startTransition(() => settle(() => draw)),
      Math.max(0, wrote.current.at + 500 - performance.now()),
    )
    return () => clearTimeout(timer)
  }, [draw])
  const [kept] = useState(() => new Map<string, Kept>())
  const [top, setTop] = useState(() => ({ focus, resume, id: rows[focus || resume ? first : screenful(rows, end)]?.id }))
  // Jump to latest resets an old bookmark's window instead of mounting every row in between.
  const at = top.focus === focus && top.resume === resume && top.id ? rows.findIndex(({ id }) => id === top.id) : -1
  if (at < 0 && rows[first]) setTop({ focus, resume, id: rows[first].id })
  const start = at < 0 ? first : focus ? Math.min(at, first) : at
  const shown = rows.slice(start, end)
  const drawn = shown.map((m, i) => {
    // The real one, drawn or not, so older messages change nothing below them.
    const before = rows[start + i - 1],
      next = shown[i + 1],
      now = mark(m)
    const old = kept.get(m.id)
    if (
      old?.m === m &&
      old.before === before &&
      old.next === next &&
      old.mark === now &&
      (old.draw === draw || late !== draw)
    )
      return old.row
    const row = draw(m, before, next)
    kept.set(m.id, { m, before, next, mark: now, draw, row })
    return row
  })
  if (kept.size > shown.length + 100) {
    const ids = new Set(shown.map(({ id }) => id))
    for (const id of kept.keys()) if (!ids.has(id)) kept.delete(id)
  }

  const moving = useRef(false)
  const touching = useRef(false)
  const held = useRef<{ row: Element; top: number }>(undefined)
  const reading = useRef<ReturnType<typeof readingPlace>>(undefined)
  // The parent attaches its stream ref after child layout effects.
  useEffect(() => {
    if (!list.current) return
    reading.current = readingPlace(list.current, follow, () => glides && (moving.current || touching.current))
    return () => reading.current?.close()
  }, [])
  const place = (row: Element) => row.getBoundingClientRect().top + (list.current?.scrollTop ?? 0)
  const waiting = useRef(false)
  function move(to: number) {
    if (waiting.current || !rows[to]) return
    waiting.current = true
    startTransition(() => setTop({ focus, resume, id: rows[to].id }))
  }
  function hold() {
    const stream = list.current
    if (!stream || !waiting.current) return
    // A scroll up in this same frame has not been reported yet. A chat that
    // only changed its height was not scrolled by the reader.
    if (
      follow.current &&
      stream.scrollTop < lastBottom.current - 1 &&
      stream.scrollHeight - stream.clientHeight === lastSize.current
    )
      follow.current = false
    reading.current?.restore()
    const row = readingRow(stream, stream.getElementsByClassName('turn'))
    if (!row) return
    held.current = { row, top: place(row) }
  }
  function earlier() {
    let to = start
    for (let weight = 0; to > 0 && weight < 1500 && start - to < 6; ) weight += 400 + rows[--to].text.length
    if (to < start) move(to)
  }
  const latest = useRef({ earlier, move, start, end })
  useLayoutEffect(() => {
    latest.current = { earlier, move, start, end }
  })
  // Pictures take their size first, so the place below is measured with them.
  useLayoutEffect(() => placePictures(list.current), [start, end, rows])
  useLayoutEffect(() => {
    const point = held.current
    const stream = list.current
    held.current = undefined
    waiting.current = false
    if (!stream) return
    if (!focus && follow.current && end === rows.length && !stream.querySelector('.vb input:focus')) {
      // At the end, the latest message stays put whatever joins above it.
      evenOut(stream)
      stream.scrollTop = stream.scrollHeight
      // Or a scroll up right after this would look like the chat growing.
      lastBottom.current = stream.scrollTop
      lastSize.current = stream.scrollHeight - stream.clientHeight
    } else if (point?.row.isConnected) {
      const moved = place(point.row) - point.top
      if (Math.abs(moved) > 0.1) stream.scrollTop += moved
    }
    if (point) reading.current?.remember()
  }, [start])

  useEffect(() => (list.current ? watchPictures(list.current) : undefined), [])
  // A guess that came out short is filled up before anyone sees it.
  useLayoutEffect(() => {
    const stream = list.current
    if (!focus && start && stream && stream.scrollHeight - stream.clientHeight < 60)
      setTop({ focus, resume, id: rows[Math.max(0, start - 6)].id })
  }, [start])

  const check = useRef(() => {
    const stream = list.current
    if (glides && (moving.current || touching.current)) return
    // Far ahead while the page rests, only as needed while it moves.
    if (stream && stream.scrollTop < (moving.current ? 2500 : glides ? 12000 : 6000)) latest.current.earlier()
  })
  useEffect(() => {
    if (!start) return
    let frame = 0
    const timer = setTimeout(
      () => {
        frame = requestAnimationFrame(() => check.current())
      },
      moving.current ? 0 : 120,
    )
    return () => {
      clearTimeout(timer)
      cancelAnimationFrame(frame)
    }
  }, [start])
  useEffect(() => {
    const stream = list.current
    if (!stream) return
    let rest = 0
    const scroll = () => {
      moving.current = true
      clearTimeout(rest)
      rest = window.setTimeout(() => {
        moving.current = false
        if (!touching.current) reading.current?.settle()
        check.current()
      }, 160)
      check.current()
    }
    const touch = (event: TouchEvent) => {
      touching.current = event.touches.length > 0
      if (!touching.current) scroll()
    }
    const touches = ['touchstart', 'touchend', 'touchcancel'] as const
    for (const name of touches) stream.addEventListener(name, touch, { passive: true })
    stream.addEventListener('scroll', scroll, { passive: true })
    return () => {
      clearTimeout(rest)
      for (const name of touches) stream.removeEventListener(name, touch)
      stream.removeEventListener('scroll', scroll)
    }
  }, [])
  // Rows far from the screen keep their exact height but skip styling and
  // layout, so adding a message costs the same however long the chat is. Rows
  // near the screen are left alone: resting would clip their buttons.
  const rest = useRef<IntersectionObserver>(undefined)
  useEffect(() => {
    const stream = list.current
    if (!stream || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver(
      (entries) => {
        const away: HTMLElement[] = []
        for (const { target, isIntersecting } of entries) {
          const row = target as HTMLElement
          if (isIntersecting) {
            row.removeAttribute('data-resting')
            row.removeAttribute('data-stale')
          } else if (!row.contains(document.activeElement)) away.push(row)
        }
        // Measured now: a picture may have loaded since the browser noticed.
        const heights = away.map((row) => row.getBoundingClientRect().height)
        away.forEach((row, i) => {
          if (!heights[i]) return
          setHeight(row, heights[i])
          row.setAttribute('data-resting', '')
        })
      },
      { root: stream, rootMargin: '700px 0px' },
    )
    rest.current = observer
    // Another width means other heights. Rows near the screen follow at once.
    // Resting ones wait until the width has settled and are measured a few at a
    // time, so a sliding panel never lays out the whole chat.
    let width = stream.clientWidth
    let later = 0
    const measure = () => {
      // iOS would throw away the correction below while the list glides.
      if (glides && (moving.current || touching.current)) {
        later = window.setTimeout(measure, 200)
        return
      }
      const stale = [...stream.querySelectorAll<HTMLElement>('.turn[data-stale]')].slice(-12)
      if (!stale.length) return
      const edge = stream.getBoundingClientRect().top
      const row = [...stream.querySelectorAll('.turn:not([data-resting])')].find(
        (near) => near.getBoundingClientRect().bottom > edge,
      )
      const before = row?.getBoundingClientRect().top ?? 0
      for (const old of stale) {
        old.removeAttribute('data-stale')
        old.removeAttribute('data-resting')
      }
      const heights = stale.map((old) => old.getBoundingClientRect().height)
      stale.forEach((old, i) => {
        setHeight(old, heights[i])
        old.setAttribute('data-resting', '')
      })
      const moved = (row?.getBoundingClientRect().top ?? 0) - before
      if (Math.abs(moved) > 0.1 && !follow.current) stream.scrollTop += moved
      reading.current?.remember()
      later = window.setTimeout(measure, 16)
    }
    const resize = new ResizeObserver(() => {
      if (stream.clientWidth === width) return
      width = stream.clientWidth
      clearTimeout(later)
      for (const row of stream.querySelectorAll('.turn[data-resting]')) row.setAttribute('data-stale', '')
      later = window.setTimeout(measure, 200)
    })
    resize.observe(stream, { box: 'border-box' })
    return () => {
      observer.disconnect()
      resize.disconnect()
      clearTimeout(later)
      rest.current = undefined
    }
  }, [])
  useEffect(() => {
    for (const row of list.current?.querySelectorAll('.turn:not([data-resting])') ?? []) rest.current?.observe(row)
  }, [start, end, rows])
  // A chat left open for days lets go of its oldest rows while nobody reads them.
  useEffect(() => {
    if (follow.current && end - start > 200) latest.current.move(Math.min(start + 8, first))
  }, [end])
  return (
    <>
      <BeforeChange on={start} run={hold} />
      {start > 0 && (
        <button className="pill history-page" onClick={earlier}>
          Earlier messages
        </button>
      )}
      {drawn}
    </>
  )
}
