// Dialogs leave the way they came: down on phones, a short fade on the Mac. A
// closed dialog leaves the page at once, so an inert copy without ids, media or
// focus plays the last movement. The app itself never waits for it.
const phone = matchMedia('(max-width: 699px)')
const still = matchMedia('(prefers-reduced-motion: reduce)')
const sheet = '.rp-popup:is(.rp-editor, .rp-settings), .overlay:not(.lightbox)'
const positions = new WeakMap<Element, number>()
const places = new WeakMap<Element, DOMRect>()
let dismissed = false
let started = false

const find = (node: Node) =>
  node instanceof Element ? (node.matches(sheet) ? node : node.querySelector(sheet)) : null

// Closing follows a press, so remember where each dialog stood just before.
function press(event: Event) {
  for (const open of document.querySelectorAll(sheet))
    if (!open.closest('.sheet-exit')) places.set(open, open.getBoundingClientRect())
  const target = event.target instanceof Element ? event.target : undefined
  dismissed =
    event instanceof KeyboardEvent
      ? event.key === 'Escape'
      : !!target && (target.matches('.overlay') || !!target.closest('.finder-bar .icon'))
}

function leave(closed: Element) {
  const place = places.get(closed)
  const search = closed.matches('.finder')
  // A chosen search result shows its chat at once.
  if (!place?.width || (search && !dismissed)) return
  // The copy must not count as an open dialog, or a quick second Back or Escape
  // would wait for it. So a plain box takes the place of the dialog element.
  const copy = document.createElement('div')
  for (const { name, value } of closed.attributes) copy.setAttribute(name, value)
  copy.append(...closed.cloneNode(true).childNodes)
  const before = [closed, ...closed.querySelectorAll('*')]
  const after = [copy, ...copy.querySelectorAll<HTMLElement>('*')]
  for (const node of after) for (const name of ['id', 'role']) node.removeAttribute(name)
  const fields = 'input, textarea'
  const typed = closed.querySelectorAll<HTMLInputElement>(fields)
  copy.querySelectorAll<HTMLInputElement>(fields).forEach((field, i) => {
    if (field.type !== 'file') field.value = typed[i].value
  })
  const layer = document.createElement('div')
  layer.className = 'rp-viewport sheet-exit'
  layer.inert = true
  layer.setAttribute('aria-hidden', 'true')
  const shade = document.createElement('div')
  shade.className = 'sheet-exit-shade'
  copy.setAttribute('open', '')
  copy.style.overflow = 'hidden'
  for (const [name, value] of [
    ['left', place.left],
    ['top', place.top],
    ['width', place.width],
    ['height', place.height],
  ] as const)
    copy.style.setProperty(name, value + 'px', 'important')
  layer.append(shade, copy)
  // The phone's bot page is a native modal, which covers everything outside it.
  const host = document.querySelector('dialog.dt-dialog[open]:not([data-leaving])') ?? document.body
  host.append(layer)
  after.forEach((node, i) => {
    const top = positions.get(before[i])
    if (top) node.scrollTop = top
  })
  copy.querySelectorAll('audio, video, iframe').forEach((node) => node.remove())
  const slides = phone.matches && !search
  const timing: KeyframeAnimationOptions = slides
    ? { duration: 260, easing: 'cubic-bezier(0.32, 0.72, 0, 1)', fill: 'forwards' }
    : { duration: 120, easing: 'ease-out', fill: 'forwards' }
  const frames: PropertyIndexedKeyframes = slides
    ? { transform: ['none', closed.matches('.rp-push') ? 'translateX(100%)' : 'translateY(100%)'] }
    : { opacity: [1, 0], transform: ['none', phone.matches ? 'none' : 'scale(0.98)'] }
  shade.animate({ opacity: [1, 0] }, timing)
  void copy.animate(frames, timing).finished.finally(() => layer.remove())
}

// Left to itself, iOS scrolls the page to a pressed field while the page is
// already shrinking for the keyboard, which drops the whole sheet for a moment.
// So focus the field in place, and bring it into view once the page has settled.
const typing = /^(text|search|url|tel|email|password|textarea)$/
function steadyKeyboard() {
  const view = window.visualViewport
  if (!view || !matchMedia('(pointer: coarse)').matches) return
  let width = view.width
  let full = view.height
  let from: Touch | undefined
  let pressed = 0
  let entered: Element | undefined
  let settled = 0
  const reveal = () => {
    const field = entered
    entered = undefined
    if (!field || field !== document.activeElement) return
    // A bar that stays at the bottom of the sheet can cover it too.
    const box = field.getBoundingClientRect()
    const seen = (y: number) => document.elementFromPoint(box.left + box.width / 2, y) === field
    if (!seen(box.top + 6) || !seen(box.bottom - 6))
      field.scrollIntoView({ block: 'center', behavior: still.matches ? 'instant' : 'smooth' })
  }
  view.addEventListener('resize', () => {
    if (view.width !== width) full = 0
    width = view.width
    full = Math.max(full, view.height)
    // The page takes its new height a moment after the keyboard reports it.
    clearTimeout(settled)
    if (full - view.height > 80) settled = window.setTimeout(reveal, 80)
  })
  document.addEventListener(
    'touchstart',
    (event) => {
      from = event.touches.length === 1 ? event.touches[0] : undefined
      pressed = event.timeStamp
    },
    { passive: true },
  )
  document.addEventListener(
    'touchend',
    (event) => {
      const field = event.target
      const to = event.changedTouches[0]
      if (!(field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement)) return
      if (!phone.matches || !from || !event.cancelable || event.defaultPrevented) return
      if (field.readOnly || field.disabled || !typing.test(field.type)) return
      // The Vault box in a chat moves the same way. Its secret field is left alone.
      if (!field.closest(sheet) && !(field.type !== 'password' && field.closest('.vb-own'))) return
      // With the keyboard open nothing moves, and a held press selects words.
      if (full - view.height > 80 || event.timeStamp - pressed > 400) return
      if (Math.hypot(to.clientX - from.clientX, to.clientY - from.clientY) > 10) return
      // Longer words, and an address, keep the cursor where the finger was.
      if (field.value && (field.type === 'textarea' || field.type === 'email')) return
      event.preventDefault()
      if (document.activeElement === field) field.blur()
      entered = field
      field.focus({ preventScroll: true })
      if (field.value) field.setSelectionRange(field.value.length, field.value.length)
    },
    { passive: false },
  )
}

export function slideSheetsAway() {
  if (started) return
  started = true
  steadyKeyboard()
  document.addEventListener(
    'scroll',
    ({ target }) => {
      if (target instanceof Element && target.closest(sheet)) positions.set(target, target.scrollTop)
    },
    { capture: true, passive: true },
  )
  for (const name of ['pointerdown', 'click', 'keydown'])
    window.addEventListener(name, press, { capture: true, passive: true })
  new MutationObserver((records) => {
    if (still.matches) return
    // One dialog replacing another only brings in the new one.
    if (records.some((r) => [...r.addedNodes].some((node) => find(node) && !(node as Element).closest('.sheet-exit')))) return
    for (const record of records)
      for (const node of record.removedNodes) {
        if (node.isConnected || (node instanceof Element && node.matches('.sheet-exit'))) continue
        const closed = find(node)
        if (closed) return leave(closed)
      }
  }).observe(document.body, { childList: true, subtree: true })
}
