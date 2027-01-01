import { Fragment, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react'
import type { MouseEvent as Press, ReactNode, RefObject, TouchEvent as Touched } from 'react'
import { createPortal } from 'react-dom'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { DotsIcon } from './menu-icons'

// What a held finger opens on a phone: the screen dims, the thing under the
// finger lifts out of it and a glass menu grows beside it. The page below is
// never laid out again. Only transform and opacity move.
export type HoldItem = {
  id: string
  icon?: ReactNode
  label: string
  run?: () => void
  // Runs inside the touch itself. iOS opens the keyboard for nothing else.
  touch?: () => void
  red?: boolean
  disabled?: boolean
  checked?: boolean
  hint?: string
  // Unfolds in place. A slot is filled from outside.
  more?: HoldRow[] | RefObject<HTMLDivElement | null>
}
export type HoldRow = HoldItem | 'line'
export type HoldControl = { close: (how: 'picked' | 'away') => void; fold: () => void }

type Props = {
  label: string
  kind: 'chat' | 'message'
  // The row or bubble under the finger. It gives up its place until the end.
  source: HTMLElement
  side?: 'left' | 'right'
  // A card, or a copy of the bubble when there is none.
  card?: ReactNode
  top?: HoldItem[]
  rows: HoldRow[]
  control?: RefObject<HoldControl | null>
  // Opened with a key, so the first choice is marked at once.
  keys?: boolean
  opened?: (id: string) => void
  folded?: () => void
  refocus: () => void
  done: () => void
}

const spring = 'cubic-bezier(0.28, 1.22, 0.42, 1)'
const leave = 'cubic-bezier(0.4, 0, 0.7, 0.4)'
const openTime = 270
const closeTime = 200
const shift = (x: number, y: number, scale = 1) => `translate3d(${x}px,${y}px,0) scale(${scale})`
const between = (low: number, value: number, high: number) => Math.max(low, Math.min(high, value))
const itemsIn = (el?: Element | null) => [
  ...(el?.querySelectorAll<HTMLElement>('[data-hold]:not([aria-disabled="true"])') ?? []),
]

export const holdIcons = {
  // A chat bubble with a dot, as a new message shows.
  unread: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M13 4H6a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h2.6l3.4 3 3.4-3H18a2 2 0 0 0 2-2v-5" />
      <circle cx="19" cy="5" r="2.8" fill="currentColor" stroke="none" />
    </svg>
  ),
  text: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M7.5 2.5H9a3 3 0 0 1 3 3v13a3 3 0 0 1-3 3H7.5M16.5 2.5H15a3 3 0 0 0-3 3M16.5 21.5H15a3 3 0 0 1-3-3M9 12h6" />
    </svg>
  ),
  // The plus sits at the lower right, clear of the face.
  smile: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M21.4 11.5A9.5 9.5 0 1 0 12 21.5M8.8 9.4v.4M15 9.4v.4M8.3 14.2q3.7 3.6 7.4 0M19 15.6v6M16 18.6h6" />
    </svg>
  ),
}

// The part of the held bubble that is on screen.
function seen(source: HTMLElement) {
  const rect = source.getBoundingClientRect()
  let top = Math.max(0, rect.top)
  let bottom = Math.min(innerHeight, rect.bottom)
  for (let el = source.parentElement; el; el = el.parentElement)
    if (el.scrollHeight > el.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(el).overflowY)) {
      const area = el.getBoundingClientRect()
      top = Math.max(top, area.top)
      bottom = Math.min(bottom, area.bottom)
      break
    }
  // A few pixels off the edge are a mask fading, not a message going on there.
  return { left: rect.left, top, width: rect.width, height: Math.max(24, bottom - top), skip: top - rect.top, whole: rect.height }
}
// A copy that looks the same outside the chat. Empty shells of everything the
// bubble sits in keep every style rule and every inherited color true.
function copyOf(source: HTMLElement, width: number, skip: number) {
  const plain = (el: Element) => {
    for (const name of ['id', 'role', 'tabindex', 'inert', 'aria-live', 'autoplay']) el.removeAttribute(name)
    return el as HTMLElement
  }
  const copy = plain(source.cloneNode(true) as Element)
  copy.querySelectorAll('script, iframe').forEach((el) => el.remove())
  copy.querySelectorAll('*').forEach(plain)
  copy.classList.add('hold-copy')
  copy.style.cssText = `width:${width}px;margin-top:${-skip}px`
  let whole = copy
  for (let up = source.parentElement; up && up !== document.body; up = up.parentElement) {
    const shell = plain(up.cloneNode(false) as Element)
    shell.style.cssText = 'display:contents!important'
    shell.append(whole)
    whole = shell
  }
  return whole
}

export function HoldMenu({
  label, kind, source, side = 'left', card, top, rows, control, keys, opened, folded, refocus, done,
}: Props) {
  const root = useRef<HTMLDivElement>(null)
  const shade = useRef<HTMLDivElement>(null)
  const stack = useRef<HTMLDivElement>(null)
  const pill = useRef<HTMLDivElement>(null)
  const lifted = useRef<HTMLDivElement>(null)
  const main = useRef<HTMLDivElement>(null)
  const under = useRef<HTMLDivElement>(null)
  const [more, unfold] = useState('')
  const [view] = useState(() => seen(source))
  const place = useRef({ x: 0, y: 0, scale: 1, menu: 0, up: 0 })
  const [still] = useState(() => matchMedia('(prefers-reduced-motion: reduce)'))
  const closing = useRef(false)
  const closeTimer = useRef(0)
  const replyTimer = useRef(0)
  const came = useRef('')
  const finish = useRef(done)
  finish.current = done
  const base = [...(top ?? []), ...rows.filter((row) => row !== 'line')]
  const wide = base.find((item) => item.id === more)?.more

  const move = (el: HTMLElement | null, frames: Keyframe[], options: KeyframeAnimationOptions) => {
    if (!el) return
    if (still.matches) {
      frames = frames.map(({ opacity = 1 }) => ({ opacity }))
      options = { duration: 120, fill: options.fill }
    }
    return el.animate(frames, options)
  }

  // Everything is measured once, then put in its final place.
  function arrange() {
    const box = root.current!
    const css = getComputedStyle(box)
    const safeTop = Math.max(12, parseFloat(css.paddingTop) || 0)
    const safeBottom = parseFloat(css.paddingBottom) || 0
    const limit = box.clientHeight - (kind === 'chat' ? Math.max(16, safeBottom + 17) : Math.max(12, safeBottom + 2))
    const gap = kind === 'chat' ? 16 : 12
    const above = pill.current ? pill.current.offsetHeight + gap : 0
    const area = lifted.current!
    const natural = card ? area.offsetHeight : view.height
    const width = card ? area.offsetWidth : view.width
    const menu = main.current!
    menu.style.maxHeight = limit - safeTop - above - gap - Math.min(natural, 72) + 'px'
    const tall = menu.offsetHeight
    const scale = Math.min(1, Math.max(40, limit - safeTop - above - gap - tall) / natural)
    const row = source.getBoundingClientRect()
    const wanted = card ? row.top + row.height / 2 - natural / 2 : view.top
    const y = between(safeTop + above, wanted, Math.max(safeTop + above, limit - gap - tall - natural * scale))
    const right = side === 'right'
    const edge = box.clientWidth - 16
    const x = card ? 16 : right ? edge - width * scale : scale < 1 ? 16 : view.left
    const put = (el: HTMLElement | null, left: number, top: number) => {
      if (!el) return
      el.style.left = left + 'px'
      el.style.top = top + 'px'
    }
    put(area, x, y)
    area.style.transform = scale < 1 ? `scale(${scale})` : ''
    if (!card) {
      const cut = view.whole - view.height > 1
      area.style.height = view.height + 'px'
      area.style.width = view.width + 'px'
      area.dataset.cut = String(cut || scale < 1)
      // It looks about as round when it is small.
      area.style.borderRadius = cut || scale < 1 ? Math.max(24, 14 / scale) + 'px' : ''
    }
    const under = y + natural * scale + gap
    put(pill.current, right ? edge - pill.current!.offsetWidth : 16, y - above)
    put(menu, right ? edge - menu.offsetWidth : 16, under)
    place.current = { x, y, scale, menu: under, up: 0 }
    return { limit, safeTop }
  }
  // Where the card or copy has to be to lie on the row or bubble again.
  function home(rect: DOMRect) {
    const { x, y } = place.current
    if (!card) return shift(rect.left - x, rect.top + view.skip - y)
    return shift(rect.left + rect.width / 2 - 0.47 * lifted.current!.offsetWidth - x, rect.top + rect.height / 2 - 26 - y, 0.94)
  }
  function lift(up: number, from: number, safeTop: number) {
    stack.current!.style.transform = up ? shift(0, -up) : ''
    move(stack.current, [{ transform: shift(0, -from) }, { transform: shift(0, -up) }], { duration: openTime, easing: spring })
    // Whatever would run under the clock fades instead.
    for (const el of [pill.current, lifted.current]) {
      if (!el) continue
      const gone = up > 0 && parseFloat(el.style.top) - up < safeTop
      const before = el.style.opacity || '1'
      el.style.opacity = gone ? '0' : '1'
      if (before !== el.style.opacity)
        move(el, [{ opacity: before }, { opacity: el.style.opacity }], { duration: 160 })
    }
  }

  // The resize listener outlives the render that opened a submenu.
  const resizeMenu = useEffectEvent(() => {
    if (closing.current) return
    if (innerWidth > 699) return close('away')
    fold()
    arrange()
    stack.current!.style.transform = ''
  })
  useLayoutEffect(() => {
    const area = lifted.current!
    if (!card) area.append(copyOf(source, view.width, view.skip))
    arrange()
    const { scale, menu } = place.current
    const row = source.getBoundingClientRect()
    // The card grows out of the row with its name where the row had it.
    const start = home(row)
    move(shade.current, [{ opacity: 0 }, { opacity: 1 }], { duration: 200, easing: 'ease-out' })
    move(area, [{ transform: start, opacity: card ? 0 : 1 }, { opacity: 1, offset: 0.35 }, { transform: shift(0, 0, scale), opacity: 1 }], {
      duration: openTime,
      easing: spring,
    })
    const near = between(-60, (card ? row.top : view.top + view.height) - menu, 60)
    move(main.current, [{ transform: shift(0, near, 0.4), opacity: 0 }, { opacity: 1, offset: 0.45 }, { transform: shift(0, 0), opacity: 1 }], {
      duration: openTime,
      easing: spring,
    })
    move(pill.current, [{ transform: shift(0, 24, 0.5), opacity: 0 }, { opacity: 1, offset: 0.45 }, { transform: shift(0, 0), opacity: 1 }], {
      duration: openTime,
      easing: spring,
    })
    source.style.opacity = '0'
    const first = keys && itemsIn(main.current)[0]
    ;(first || main.current)?.focus({ preventScroll: true })
    const again = () => resizeMenu()
    addEventListener('resize', again)
    return () => {
      removeEventListener('resize', again)
      clearTimeout(closeTimer.current)
      clearTimeout(replyTimer.current)
      source.style.opacity = ''
      if (!card) area.replaceChildren()
    }
  }, [])

  // The unfolded part starts on its own row. If it is too long for the space
  // below, everything moves up by what is missing.
  useLayoutEffect(() => {
    const menu = main.current
    if (!menu || closing.current) return
    if (more && !wide) {
      // Another tab removed the last section while Move to was open.
      came.current = more
      unfold('')
      return
    }
    if (!more) {
      if (!came.current) return
      menu.style.transform = ''
      move(menu, [{ transform: 'scale(0.97)' }, { transform: 'none' }], { duration: openTime, easing: spring })
      lift(0, place.current.up, 0)
      place.current.up = 0
      const back = menu.querySelector<HTMLElement>(`[data-hold="${came.current}"]`)
      came.current = ''
      ;(back ?? itemsIn(menu)[0] ?? menu).focus({ preventScroll: true })
      return
    }
    const sheet = under.current!
    if (!Array.isArray(wide)) {
      // Its choices arrive a moment later, all at once.
      sheet.style.opacity = '0'
      const slot = sheet.querySelector('.hold-slot')!
      const filled = new ResizeObserver(() => {
        if (!slot.querySelector('[role="menuitem"]')) return
        filled.disconnect()
        sheet.style.opacity = ''
        if (!closing.current) spread()
      })
      filled.observe(slot)
      opened?.(more)
      return () => filled.disconnect()
    }
    spread()
    itemsIn(sheet)[0]?.focus({ preventScroll: true })
  }, [more, !!wide])
  function spread() {
    const menu = main.current!
    const list = menu.firstElementChild!
    const sheet = under.current!
    const row = menu.querySelector<HTMLElement>(`[data-hold="${more}"]`)!
    const from = place.current.up
    const { limit, safeTop } = arrange()
    const at = place.current.menu + 0.97 * (row.offsetTop - list.scrollTop) - 10
    sheet.style.left = side === 'right' ? root.current!.clientWidth - 16 - sheet.offsetWidth + 'px' : menu.style.left
    sheet.style.maxHeight = limit - safeTop + 'px'
    const tall = sheet.offsetHeight
    const up = Math.max(0, at + tall - limit)
    sheet.style.top = at + 'px'
    menu.style.transform = 'scale(0.97)'
    place.current.up = up
    lift(up, from, safeTop)
    move(menu, [{ transform: 'none' }, { transform: 'scale(0.97)' }], { duration: openTime, easing: spring })
    move(sheet, [{ transform: 'scale(0.97)', opacity: 0 }, { opacity: 1, offset: 0.4 }, { transform: 'none', opacity: 1 }], {
      duration: openTime,
      easing: spring,
    })
  }

  function close(how: 'picked' | 'away') {
    if (closing.current) return
    closing.current = true
    const box = root.current!
    box.dataset.leaving = ''
    main.current!.parentElement!.dataset.closed = ''
    const focused = document.activeElement
    if (!focused || focused === document.body || box.contains(focused)) refocus()
    const quick: KeyframeAnimationOptions = { duration: closeTime, easing: leave, fill: 'forwards' }
    const { scale, up } = place.current
    move(shade.current, [{ opacity: 1 }, { opacity: 0 }], { ...quick, easing: 'ease-in' })
    for (const el of [main.current, under.current, pill.current])
      move(el, [{ opacity: 1 }, { opacity: 0, offset: 0.8 }, { transform: `scale(${how === 'away' ? 0.6 : 0.95})`, opacity: 0 }], quick)
    const area = lifted.current!
    const back = source.isConnected && how === 'away' && area.style.opacity !== '0' ? source.getBoundingClientRect() : undefined
    if (!back?.width) move(area, [{ opacity: area.style.opacity || 1 }, { opacity: 0 }], quick)
    else {
      const end = `translateY(${up}px) ` + home(back)
      move(area, [
        { transform: 'translateY(0px) ' + shift(0, 0, scale), opacity: 1 },
        { opacity: 1, offset: card ? 0.4 : 0.99 },
        { transform: end, opacity: card ? 0 : 1 },
      ], { ...quick, easing: 'cubic-bezier(0.3, 0, 0.2, 1)' })
    }
    // The row or bubble comes back as its copy lands on it.
    source.style.opacity = ''
    if (card || !back) source.animate([{ opacity: 0 }, { opacity: 1 }], { duration: closeTime, easing: 'ease-in' })
    closeTimer.current = window.setTimeout(() => finish.current(), still.matches ? 120 : closeTime)
  }
  function fold() {
    if (!more || closing.current) return
    came.current = more
    unfold('')
    folded?.()
  }
  function pick(item: HoldItem, touching = false) {
    if (item.disabled || closing.current) return
    if (item.more) return more === item.id ? fold() : unfold(item.id)
    if (item.touch && touching) {
      item.touch()
      // Redrawing the page within the touch makes iOS drop the keyboard again.
      clearTimeout(replyTimer.current)
      replyTimer.current = window.setTimeout(() => {
        if (closing.current) return
        item.run?.()
        close('picked')
      })
      return
    }
    close('picked')
    item.run?.()
  }
  useLayoutEffect(() => {
    if (!control) return
    control.current = { close, fold }
    return () => {
      control.current = null
    }
  })

  // The finger that opened this still belongs to the row. It can slide onto a
  // choice, and lifting it elsewhere leaves everything open.
  const latest = useRef(pick)
  latest.current = pick
  useEffect(() => {
    let start: Touch | undefined
    let slid = false
    // A new touch beside it, while it closes, belongs to the page again.
    let first = true
    const begin = (e: TouchEvent) => {
      if (e.touches.length === 1) first = false
    }
    let over: HTMLElement | undefined
    const inside = (e: TouchEvent) => e.target instanceof Node && root.current!.contains(e.target)
    const mark = (el?: HTMLElement) => {
      if (el === over) return
      if (over) delete over.dataset.over
      over = el
      if (over) over.dataset.over = ''
    }
    const slide = (e: TouchEvent) => {
      if (!first && !inside(e)) return
      if (inside(e) && (e.target as Element).closest('[data-scrolls]')) return
      if (e.cancelable) e.preventDefault()
      if (!inside(e)) e.stopPropagation()
      const at = e.touches[0]
      start ??= at
      if (!slid && Math.hypot(at.clientX - start.clientX, at.clientY - start.clientY) < 12) return
      slid = true
      const hit = document.elementFromPoint(at.clientX, at.clientY)?.closest<HTMLElement>('[data-hold]')
      mark(hit && root.current!.contains(hit) && hit.ariaDisabled !== 'true' ? hit : undefined)
    }
    const lifted = (e: TouchEvent) => {
      if (e.touches.length || (!first && !inside(e))) return
      const chosen = slid ? over : undefined
      if (!inside(e) || slid) {
        if (e.cancelable) e.preventDefault()
        if (chosen && e.type === 'touchend') {
          const item = known.current.get(chosen.dataset.hold!)
          if (item) latest.current(item, true)
        }
      }
      mark()
      start = undefined
      slid = false
    }
    const options = { capture: true, passive: false }
    document.addEventListener('touchstart', begin, options)
    document.addEventListener('touchmove', slide, options)
    document.addEventListener('touchend', lifted, options)
    document.addEventListener('touchcancel', lifted, options)
    return () => {
      document.removeEventListener('touchstart', begin, options)
      document.removeEventListener('touchmove', slide, options)
      document.removeEventListener('touchend', lifted, options)
      document.removeEventListener('touchcancel', lifted, options)
    }
  }, [])

  const known = useRef(new Map<string, HoldItem>())
  known.current = new Map([...base, ...(Array.isArray(wide) ? wide.filter((row) => row !== 'line') : [])].map((item) => [item.id, item]))

  function key(e: KeyboardEvent) {
    if (closing.current) return
    const at = document.activeElement as HTMLElement | null
    // A filled slot moves through its own choices.
    const own = !at?.closest('.hold-slot')
    if (document.querySelector('dialog[open], [role="dialog"], [role="alertdialog"]')) return
    // The nested popup is non-modal. Tab would leave it and strand the
    // outer menu with an empty slot, so go back to More.
    if (!own && e.key === 'Tab') {
      e.preventDefault()
      e.stopPropagation()
      fold()
      return
    }
    if (e.key === 'Escape') {
      if (!own) return
      e.preventDefault()
      e.stopPropagation()
      if (more) fold()
      else close('away')
      return
    }
    if (!own) return
    const list = more ? itemsIn(under.current) : [...itemsIn(pill.current), ...itemsIn(main.current)]
    const i = list.indexOf(at!)
    const start = pill.current && i < 0 && !more ? itemsIn(pill.current).length : 0
    const next =
      e.key === 'ArrowDown' || (e.key === 'Tab' && !e.shiftKey) ? (i < 0 ? start : (i + 1) % list.length)
      : e.key === 'ArrowUp' || e.key === 'Tab' ? (i < 0 ? list.length - 1 : (i - 1 + list.length) % list.length)
      : e.key === 'Home' ? 0
      : e.key === 'End' ? list.length - 1
      : undefined
    if (next !== undefined) {
      e.preventDefault()
      list[next]?.focus()
      return
    }
    const line = at?.closest('.hold-pill') && (e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0)
    if (line) list[between(0, i + line, itemsIn(pill.current).length - 1)]?.focus()
    else if (e.key === 'ArrowRight' && !more && known.current.get(at?.dataset.hold ?? '')?.more) at!.click()
    else if (e.key === 'ArrowLeft' && more) fold()
  }
  // A tap can leave the focus nowhere, so keys are heard from the window.
  const typed = useRef(key)
  typed.current = key
  useEffect(() => {
    const hear = (e: KeyboardEvent) => typed.current(e)
    window.addEventListener('keydown', hear, true)
    return () => window.removeEventListener('keydown', hear, true)
  }, [])
  function press(e: Press) {
    const target = e.target as Element
    if (target.closest('[data-hold], .hold-slot')) return
    // Beside the unfolded part, the menu it came from folds it again.
    if (more && target.closest('.hold-main')) fold()
    else if (!target.closest('.hold-glass')) close('away')
  }
  const row = (item: HoldRow, i: number) => {
    if (item === 'line') return <div key={i} role="separator" className="hold-line" />
    const folded = item.more && item.id !== more
    return (
      <button
        key={item.id}
        type="button"
        tabIndex={-1}
        data-hold={item.id}
        className="hold-item"
        role={item.checked === undefined ? 'menuitem' : 'menuitemcheckbox'}
        aria-checked={item.checked}
        aria-disabled={item.disabled || undefined}
        aria-haspopup={item.more ? 'menu' : undefined}
        aria-expanded={item.more ? !folded : undefined}
        aria-description={item.hint}
        data-red={item.red || undefined}
        onClick={() => pick(item)}
        onTouchEnd={
          item.touch &&
          ((e: Touched) => {
            const at = e.changedTouches[0]
            if (!e.cancelable || e.defaultPrevented || item.disabled) return
            if (!e.currentTarget.contains(document.elementFromPoint(at.clientX, at.clientY))) return
            e.preventDefault()
            pick(item, true)
          })
        }
      >
        {item.icon ?? (item.more && <DotsIcon />) ?? <i />}
        <span dir="auto">{item.label}</span>
        {item.more && (folded ? <ChevronRight className="hold-turn" /> : <ChevronDown className="hold-turn" />)}
      </button>
    )
  }
  const parent = base.find((item) => item.id === more)
  return createPortal(
    <div ref={root} className="hold" data-kind={kind} data-side={side} onClick={press} onContextMenu={(e) => e.preventDefault()}>
      <div ref={shade} className="hold-shade" />
      <div ref={stack} className="hold-stack">
        <div ref={lifted} className={card ? 'hold-card' : 'hold-bubble'} inert aria-hidden="true">
          {card}
        </div>
        <div className="hold-menu" role="menu" aria-label={label}>
          {top && (
            <div ref={pill} className="hold-pill hold-glass" role="group" aria-label="Reactions" inert={!!more} data-dim={more ? '' : undefined}>
              {top.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  tabIndex={-1}
                  data-hold={item.id}
                  role={item.checked === undefined ? 'menuitem' : 'menuitemcheckbox'}
                  aria-checked={item.checked}
                  aria-disabled={item.disabled || undefined}
                  aria-label={item.label}
                  onClick={() => pick(item)}
                >
                  {item.icon}
                </button>
              ))}
            </div>
          )}
          <div ref={main} className="hold-main hold-glass" tabIndex={-1} data-dim={more ? '' : undefined}>
            <div className="hold-list" inert={!!more}>
              {rows.map((item, i) => (
                <Fragment key={item === 'line' ? i : item.id}>{row(item, i)}</Fragment>
              ))}
            </div>
          </div>
          {parent && (
            <div ref={under} className="hold-under hold-glass" data-full={Array.isArray(wide) ? undefined : ''}>
              <div className="hold-list" data-scrolls>
                {row(parent, 0)}
                <div role="separator" className="hold-line" />
                {Array.isArray(wide) ? wide.map((item, i) => row(item, i + 1)) : <div className="hold-slot" ref={wide} />}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body,
  )
}
