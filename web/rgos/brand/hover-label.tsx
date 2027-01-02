import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

// One hover label for every icon button. It reads the button's own accessible
// name, so other files need no changes. Optional attributes on a button:
//   data-tip         text to show instead (an empty value shows nothing)
//   data-tip-detail  a second, quieter line
//   data-keys        key caps, separated by spaces, such as "⌘ K"
const apple = /Mac|iPhone|iPad/.test(navigator.platform)
const cmd = apple ? '⌘' : 'Ctrl'
const alt = apple ? '⌥' : 'Alt'
const shift = apple ? '⇧' : 'Shift'
const known: Record<string, string> = {
  Search: cmd + ' K',
  'New bot': cmd + ' N',
  Settings: cmd + ' ,',
  'Connect apps': cmd + ' ' + shift + ' M',
  'Collapse sidebar': cmd + ' B',
  'Expand sidebar': cmd + ' B',
  'Bot details': cmd + ' ' + alt + ' B',
  'Group details': cmd + ' ' + alt + ' B',
}
const hovers = matchMedia('(hover: hover)')
const rest = 500
const margin = 8

function words(el: HTMLElement) {
  if (el.dataset.tip !== undefined) return el.dataset.tip
  const visible = (el.textContent ?? '').trim()
  const title = el.title.trim()
  if (visible) return title && title !== visible ? title : ''
  return el.getAttribute('aria-label')?.trim() || title
}
function span(className: string, text: string) {
  const el = document.createElement('span')
  el.className = className
  el.textContent = text
  return el
}

// Measure at a fixed origin before moving. The previous trigger's position
// must never determine the next label's available space.
function place(label: HTMLElement, anchor: HTMLElement, beside: boolean) {
  const viewport = window.visualViewport
  const left = (viewport?.offsetLeft ?? 0) + margin
  const top = (viewport?.offsetTop ?? 0) + margin
  const width = (viewport?.width ?? innerWidth) - 2 * margin
  const height = (viewport?.height ?? innerHeight) - 2 * margin
  label.style.setProperty('--hover-width', width + 'px')
  label.style.setProperty('--hover-height', height + 'px')
  const box = anchor.getBoundingClientRect()
  const size = label.getBoundingClientRect()
  const right = left + width - size.width
  const bottom = top + height - size.height
  const side = beside && box.right + margin <= right
  const x = side ? box.right + margin : box.left + (box.width - size.width) / 2
  const below = box.top - top < top + height - box.bottom
  const y = side
    ? box.top + (box.height - size.height) / 2
    : below
      ? box.bottom + margin
      : box.top - margin - size.height
  label.style.translate = `${Math.max(left, Math.min(right, x))}px ${Math.max(top, Math.min(bottom, y))}px`
}

export function installHoverLabels() {
  const label = document.createElement('div')
  label.className = 'hover-label'
  // The button already carries this text for assistive technology.
  label.setAttribute('aria-hidden', 'true')
  let over: HTMLElement | undefined
  let title: string | undefined
  let text = ''
  let timer = 0
  let shown = false
  let hidden = -Infinity
  const changed = new MutationObserver(leave)
  const resized = new ResizeObserver(() => {
    if (!over?.isConnected || !over.matches(':hover')) return leave()
    position(over)
  })

  function hide() {
    window.clearTimeout(timer)
    changed.disconnect()
    resized.disconnect()
    shown = false
    hidden = -Infinity
    label.remove()
  }
  function leave() {
    const wasShown = shown
    hide()
    if (wasShown) hidden = performance.now()
    // Hold back the browser's own tooltip only while the pointer is here.
    over?.removeEventListener('pointerleave', leave)
    if (over && title && over.getAttribute('title') === '') over.title = title
    over = title = undefined
  }
  function position(el: HTMLElement) {
    place(label, el, !!el.closest('.workspace:not(.expanded) > .roster'))
  }
  function show() {
    const el = over
    if (!el?.isConnected || !el.matches(':hover') || el.matches('[data-popup-open]')) return leave()
    const keys = el.dataset.keys ?? (el.getAttribute('aria-label') === text && Object.hasOwn(known, text) && known[text])
    label.replaceChildren(span('hover-label-text', text))
    if (keys) {
      const caps = span('hover-label-keys', '')
      for (const key of keys.split(' ')) caps.append(span('', key))
      label.append(caps)
    }
    if (el.dataset.tipDetail) label.append(span('hover-label-detail', el.dataset.tipDetail))
    // Stay in the trigger's layer. A hint needs no popover or viewport backdrop.
    const host = el.closest('dialog[open]') ?? document.body
    host.append(label)
    position(el)
    shown = true
    resized.observe(el)
    resized.observe(label)
  }

  document.addEventListener(
    'pointerover',
    (event) => {
      if (event.pointerType !== 'mouse' || event.buttons || !hovers.matches) return
      const target = event.target instanceof Element ? event.target : null
      const el = target?.closest<HTMLElement>('button,a[href],[role=button],[data-tip]') ?? undefined
      if (el === over) return
      if (over) leave()
      if (!el || el.closest('[role=menu],[role=listbox]')) return
      text = words(el)
      if (!text && !el.title) return
      over = el
      el.addEventListener('pointerleave', leave)
      if (el.title) {
        title = el.title
        el.title = ''
      }
      if (!text) return
      changed.observe(el, {
        attributeFilter: ['aria-label', 'title', 'data-tip', 'data-tip-detail', 'data-keys', 'data-popup-open'],
      })
      if (performance.now() - hidden < 120) show()
      else timer = window.setTimeout(show, rest)
    },
    true,
  )
  document.addEventListener('pointercancel', leave, true)
  window.addEventListener('blur', leave)
  window.addEventListener('resize', leave)
  window.visualViewport?.addEventListener('resize', leave)
  window.visualViewport?.addEventListener('scroll', leave)
  document.addEventListener('pointerdown', hide, true)
  document.addEventListener('scroll', hide, { capture: true, passive: true })
  document.addEventListener('keydown', hide, true)
}

// Resting on a large pinned tile opens a small card with the latest message.
export function TileCards({
  className,
  preview,
  children,
}: {
  className: string
  preview: (id: string) => { icon: ReactNode; name: string; text: string } | undefined
  children: ReactNode
}) {
  const [card, setCard] = useState<{ id: string; tile: HTMLElement }>()
  const over = useRef('')
  const timer = useRef(0)
  function hide() {
    window.clearTimeout(timer.current)
    over.current = ''
    setCard(undefined)
  }
  useEffect(() => {
    const close = () => {
      window.clearTimeout(timer.current)
      over.current = ''
      setCard(undefined)
    }
    document.addEventListener('scroll', close, { capture: true, passive: true })
    document.addEventListener('keydown', close, true)
    window.addEventListener('blur', close)
    window.addEventListener('resize', close)
    return () => {
      window.clearTimeout(timer.current)
      document.removeEventListener('scroll', close, true)
      document.removeEventListener('keydown', close, true)
      window.removeEventListener('blur', close)
      window.removeEventListener('resize', close)
    }
  }, [])
  function enter(event: PointerEvent) {
    if (event.pointerType !== 'mouse' || event.buttons || !hovers.matches || !matchMedia('(min-width: 700px)').matches) return
    const tile = event.target instanceof Element ? event.target.closest<HTMLElement>('.chat-link') : null
    if (!tile?.closest('.workspace.expanded')) return hide()
    const id = tile.id.replace('roster-chat-', '')
    if (id === over.current) return
    window.clearTimeout(timer.current)
    over.current = id
    const open = () => {
      if (tile.isConnected && tile.matches(':hover')) setCard({ id, tile })
    }
    if (card) open()
    else timer.current = window.setTimeout(open, 600)
  }
  const shown = card && preview(card.id)
  return (
    <div
      className={className}
      role="group"
      aria-label="Pinned chats"
      onPointerOver={enter}
      onPointerLeave={hide}
      onPointerDownCapture={hide}
    >
      {children}
      {shown &&
        createPortal(
          <div
            className="tile-card"
            aria-hidden="true"
            ref={(el) => {
              if (el) place(el, card.tile, true)
            }}
          >
            <strong>
              {shown.icon}
              <span>{shown.name}</span>
            </strong>
            <p>{shown.text}</p>
          </div>,
          document.body,
        )}
    </div>
  )
}
