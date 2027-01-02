import { useCallback, useEffect, useLayoutEffect, useRef, type RefObject } from 'react'

// The phone chat list. The chat slides aside with transforms only, so a long
// conversation never lays out again while a finger is moving.
const easing = 'cubic-bezier(0.22, 1, 0.36, 1)'
const still = matchMedia('(prefers-reduced-motion: reduce)')
const span = () => Math.min(innerWidth * 0.796, 360) // Matches --drawer in shell.css.
const slid = (x: number) => 'translate3d(' + x + 'px,0,0)'
// iOS starts its own Back from about here, when there is somewhere to go back to.
const edge = 30
const iOS = 'standalone' in navigator
const layers = 'dialog,[role="dialog"],[role="alertdialog"],[role="menu"]'
const layerOpen = () =>
  !!document.querySelector('dialog[open],[role="dialog"],[role="alertdialog"],[role="menu"]:not([data-closed])')

// Tables, code and sliders keep their own sideways movement.
function busy(target: EventTarget | null, root: Element, dx: number) {
  for (let el = target instanceof Element ? target : null; el && el !== root; el = el.parentElement) {
    if (el.matches('input[type=range],canvas,.bot-page,' + layers)) return true
    const room = el.scrollWidth - el.clientWidth
    if (room > 1 && /auto|scroll/.test(getComputedStyle(el).overflowX))
      if (dx > 0 ? el.scrollLeft > 0 : el.scrollLeft < room - 1) return true
  }
  return false
}

export function useDrawer(
  root: RefObject<HTMLElement | null>,
  active: boolean,
  open: boolean,
  change: (open: boolean) => void,
) {
  const cancelSlide = useRef<(selecting?: boolean) => void>(undefined)
  // The system took the last touch for its own edge swipe.
  const taken = useRef(false)
  // The browser has already animated this change, so it must only be drawn.
  const drawn = useRef(false)
  const latest = useRef({ open, change })
  const shown = useRef(open)
  const was = useRef(active)
  const released = useRef<number | undefined>(undefined)
  // Where a slide is already heading while the app still has to catch up.
  const heading = useRef<boolean | undefined>(undefined)
  const playing = useRef<Animation[]>([])

  const parts = useCallback(() => {
    const page = root.current?.querySelector<HTMLElement>(':scope > main')
    const scrim = root.current?.querySelector<HTMLElement>(':scope > .drawer-scrim')
    return { page, scrim }
  }, [root])
  const stop = useCallback(() => {
    for (const animation of playing.current) animation.cancel()
    playing.current = []
  }, [])
  const settle = useCallback(
    (start: number, target: boolean) => {
      const el = root.current
      const { page, scrim } = parts()
      stop()
      for (const part of [page, scrim]) part?.style.removeProperty('transform')
      scrim?.style.removeProperty('opacity')
      if (!el) return
      const width = span()
      const end = target ? width : 0
      if (still.matches || Math.abs(start - end) < 1) {
        delete el.dataset.moving
        return
      }
      el.dataset.moving = ''
      const timing: KeyframeAnimationOptions = { duration: 300, easing, fill: 'both' }
      const slide = [{ transform: slid(start) }, { transform: slid(end) }]
      const fade = [{ opacity: start / width }, { opacity: target ? 1 : 0 }]
      const run = [page?.animate(slide, timing), scrim?.animate(slide, timing), scrim?.animate(fade, timing)]
      const next = run.filter((item) => item !== undefined)
      playing.current = next
      void Promise.all(next.map((item) => item.finished)).then(
        () => {
          if (playing.current !== next) return
          playing.current = []
          delete el.dataset.moving
          for (const item of next) item.cancel()
        },
        () => {}, // Interrupted by another touch.
      )
    },
    [parts, root, stop],
  )

  // The chat remounts when another one opens, so check it after every render.
  useLayoutEffect(() => {
    latest.current = { open, change }
    const { page } = parts()
    if (page && page.inert !== (active && open)) page.inert = active && open
  })
  useLayoutEffect(() => {
    const before = shown.current
    const entered = active && !was.current
    shown.current = open
    was.current = active
    if (!active) {
      stop()
      if (root.current) delete root.current.dataset.moving
      return
    }
    const started = heading.current === open
    heading.current = undefined
    if (before === open || entered) return
    const { page, scrim } = parts()
    if (drawn.current) settle(open ? span() : 0, open)
    else if (!started) {
      const moving = playing.current.length ? scrim?.getBoundingClientRect().left : undefined
      settle(released.current ?? moving ?? (before ? span() : 0), open)
    }
    released.current = undefined
    if (layerOpen()) return
    if (open) root.current?.querySelector<HTMLElement>(':scope > .roster')?.focus({ preventScroll: true })
    else if (page && !page.contains(document.activeElement))
      page.querySelector<HTMLElement>('[aria-label="Conversations"]')?.focus({ preventScroll: true })
  }, [active, open, parts, root, settle, stop])

  useEffect(() => {
    if (!active) return
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || !latest.current.open || layerOpen()) return
      event.preventDefault()
      event.stopPropagation()
      latest.current.change(false)
    }
    // Run first, while a menu that is about to close still counts as open.
    window.addEventListener('keydown', escape, true)
    return () => window.removeEventListener('keydown', escape, true)
  }, [active])

  useEffect(() => {
    const el = root.current
    if (!active || !el) return
    let touch: { x: number; y: number; base: number; drag: boolean } | undefined
    let began = Infinity
    let place = 0
    let speed = 0
    let last = { x: 0, at: 0 }
    let frame = 0
    let timer = 0
    const forget = () => {
      cancelAnimationFrame(frame)
      window.clearTimeout(timer)
      heading.current = undefined
    }
    const isOpen = () => heading.current ?? latest.current.open
    const finish = (target: boolean) => {
      touch = undefined
      if (target === isOpen()) return settle(place, target)
      forget()
      if (target === latest.current.open) return settle(place, target)
      if (still.matches || Math.abs(place - (target ? span() : 0)) < 1) {
        released.current = place
        latest.current.change(target)
        return
      }
      // Start moving first. The app updates once the slide is already running.
      heading.current = target
      settle(place, target)
      frame = requestAnimationFrame(() => {
        timer = window.setTimeout(() => latest.current.change(target))
      })
    }
    const start = (event: TouchEvent) => {
      taken.current = false
      began = event.touches[0].clientX
      if (event.touches.length > 1) {
        if (touch?.drag) finish(isOpen())
        touch = undefined
        return
      }
      const { clientX: x, clientY: y } = event.touches[0]
      // A native edge traversal is never ours. Keep taps and vertical
      // scrolling native too: only claim a cancelable horizontal move.
      if (!isOpen() && x <= 20 && (!event.cancelable || layerOpen() || busy(event.target, el, 1))) {
        touch = undefined
        return
      }
      touch = { x, y, base: 0, drag: false }
    }
    const move = (event: TouchEvent) => {
      if (!touch) return
      const { clientX: x, clientY: y } = event.touches[0]
      const { page, scrim } = parts()
      if (!touch.drag) {
        const dx = x - touch.x
        const dy = y - touch.y
        // Let the system claim a slow edge swipe first. Otherwise both move the
        // chat: ours snaps it back while the system's slides it away.
        const shared = iOS && !isOpen() && touch.x <= edge && history.state?.step > 0
        if (Math.hypot(dx, dy) < (shared ? 24 : 8)) return
        const useful = isOpen() ? dx < 0 : dx > 0
        const selecting = getSelection()?.type === 'Range'
        const moving = playing.current.length > 0
        if (
          Math.abs(dx) < Math.abs(dy) * 1.3 ||
          (!useful && !moving) ||
          selecting ||
          !event.cancelable ||
          !scrim ||
          busy(event.target, el, dx)
        ) {
          touch = undefined
          return
        }
        event.preventDefault()
        if (!event.defaultPrevented) {
          touch = undefined
          return
        }
        const base = scrim.getBoundingClientRect().left
        stop()
        // WebKit may coalesce a fast swipe into a single move.
        touch = { x: touch.x, y, base, drag: true }
        el.dataset.moving = ''
        speed = 0
        last = { x, at: event.timeStamp }
      }
      if (event.cancelable && !event.defaultPrevented) event.preventDefault()
      const width = span()
      place = Math.max(0, Math.min(width, touch.base + x - touch.x))
      const elapsed = event.timeStamp - last.at
      if (elapsed > 0) {
        speed = speed * 0.3 + ((x - last.x) / elapsed) * 0.7
        last = { x, at: event.timeStamp }
      }
      for (const part of [page, scrim]) if (part) part.style.transform = slid(place)
      if (scrim) scrim.style.opacity = String(place / width)
    }
    const end = (event: TouchEvent) => {
      if (!touch?.drag) {
        touch = undefined
        return
      }
      const point = event.changedTouches[0]
      if (point) place = Math.max(0, Math.min(span(), touch.base + point.clientX - touch.x))
      if (event.timeStamp - last.at > 90) speed = 0 // Held still before letting go.
      finish(Math.abs(speed) > 0.3 ? speed > 0 : place > span() / 2)
    }
    const cancel = () => {
      taken.current = iOS && (began <= edge || began >= innerWidth - edge)
      if (touch?.drag) finish(isOpen())
      touch = undefined
    }
    cancelSlide.current = (selecting = false) => {
      if (!touch && heading.current === undefined) return
      const dragged = touch?.drag
      touch = undefined
      forget()
      if (selecting) {
        released.current = undefined
        settle(0, false)
      } else if (dragged) released.current = place
    }
    el.addEventListener('touchstart', start, { passive: true })
    el.addEventListener('touchmove', move, { passive: false })
    el.addEventListener('touchend', end)
    el.addEventListener('touchcancel', cancel)
    return () => {
      forget()
      cancelSlide.current = undefined
      el.removeEventListener('touchstart', start)
      el.removeEventListener('touchmove', move)
      el.removeEventListener('touchend', end)
      el.removeEventListener('touchcancel', cancel)
      for (const part of Object.values(parts())) {
        part?.style.removeProperty('transform')
        part?.style.removeProperty('opacity')
      }
    }
  }, [active, parts, root, settle, stop])
  // Called before a Back or Forward is applied. After a system swipe the page is
  // uncovered already in place. A slide here would show the chat a second time.
  const follow = useCallback((event: PopStateEvent) => {
    drawn.current = event.hasUAVisualTransition === true || taken.current
    taken.current = false
    // React applies a popstate update before the next task.
    if (drawn.current) window.setTimeout(() => (drawn.current = false))
  }, [])
  return { cancelSlide, follow }
}
