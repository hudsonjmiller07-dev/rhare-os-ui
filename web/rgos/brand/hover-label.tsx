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

export function installHoverLabels() {
  const label = document.createElement('div')
  label.className = 'hover-label'
  // The button already carries this text for assistive technology.
  label.setAttribute('aria-hidden', 'true')
  // The browser's top layer keeps it above open dialogs.
  const layered = 'showPopover' in label
  if (layered) label.popover = 'manual'
  let over: HTMLElement | undefined
  let title: string | undefined
  let text = ''
  let timer = 0
  let shown = false
  let hidden = -Infinity

  function hide() {
    window.clearTimeout(timer)
    if (!shown) return
    shown = false
    hidden = performance.now()
    label.remove()
  }
  function leave() {
    hide()
    // Hold back the browser's own tooltip only while the pointer is here.
    if (over && title && !over.title) over.title = title
    over = title = undefined
  }
  function show() {
    const el = over
    if (!el?.isConnected || el.matches('[data-popup-open]')) return
    const keys = el.dataset.keys ?? known[text]
    label.replaceChildren(span('hover-label-text', text))
    if (keys) {
      const caps = span('hover-label-keys', '')
      for (const key of keys.split(' ')) caps.append(span('', key))
      label.append(caps)
    }
    if (el.dataset.tipDetail) label.append(span('hover-label-detail', el.dataset.tipDetail))
    ;(layered ? document.body : (el.closest('dialog[open]') ?? document.body)).append(label)
    if (layered) label.showPopover()
    const box = el.getBoundingClientRect()
    const { offsetWidth: width, offsetHeight: height } = label
    const beside = !!el.closest('.workspace:not(.expanded) > .roster')
    const x = beside ? box.right + 8 : box.left + box.width / 2 - width / 2
    const y = beside
      ? box.top + box.height / 2 - height / 2
      : box.top < innerHeight / 2
        ? box.bottom + 8
        : box.top - height - 8
    label.style.left = Math.max(margin, Math.min(innerWidth - width - margin, x)) + 'px'
    label.style.top = Math.max(margin, Math.min(innerHeight - height - margin, y)) + 'px'
    shown = true
  }

  document.addEventListener(
    'pointerover',
    (event) => {
      if (event.pointerType !== 'mouse' || event.buttons || !hovers.matches) return
      const target = event.target instanceof Element ? event.target : null
      const el = target?.closest<HTMLElement>('button,a[href],[role=button],[data-tip]') ?? undefined
      if (el === over) return
      const swap = shown || performance.now() - hidden < 120
      leave()
      if (!el || el.closest('[role=menu],[role=listbox]')) return
      text = words(el)
      over = el
      if (el.title) {
        title = el.title
        el.removeAttribute('title')
      }
      if (!text) return
      if (swap) show()
      else timer = window.setTimeout(show, rest)
    },
    true,
  )
  document.documentElement.addEventListener('pointerleave', leave)
  window.addEventListener('blur', hide)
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
  const [card, setCard] = useState<{ id: string; x: number; y: number }>()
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
    return () => {
      window.clearTimeout(timer.current)
      document.removeEventListener('scroll', close, true)
      document.removeEventListener('keydown', close, true)
      window.removeEventListener('blur', close)
    }
  }, [])
  function enter(event: PointerEvent) {
    if (event.pointerType !== 'mouse' || event.buttons || !matchMedia('(min-width: 700px)').matches) return
    const tile = event.target instanceof Element ? event.target.closest<HTMLElement>('.chat-link') : null
    if (!tile) return hide()
    const id = tile.id.replace('roster-chat-', '')
    if (id === over.current) return
    window.clearTimeout(timer.current)
    over.current = id
    const open = () => {
      const box = tile.getBoundingClientRect()
      setCard({ id, x: box.right + 8, y: box.top + 6 })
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
          <div className="tile-card" aria-hidden="true" style={{ left: card.x, top: card.y }}>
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
