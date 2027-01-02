import { useEffect, useState, type RefObject } from 'react'

// Back closes the top menu, dialog or sheet and leaves the chat alone. Each open
// layer gets a history entry of its own, holding the same address. The entry
// stays when a layer is closed another way: the next layer reuses it, the next
// chat takes its place, and Back passes straight over it.
type Place = { step: number; layer: number; drawer?: string }
type Steps = RefObject<{ index: number; last: number }>

const layers =
  'dialog[open]:not([data-leaving]),[role="dialog"]:not([data-closed],[data-leaving]),[role="alertdialog"]:not([data-closed]),' +
  '[role="menu"]:not([data-closed]),.rp-menu:not([data-closed]),.bot-page:not([data-leaving])'
// Pages inside a dialog that carry their own way back.
const returns = '.rg-settings-back,.ca-back,.routine-back,.dt-dialog .rb-round[aria-label="Back"]'
const small = matchMedia('(max-width: 699px)')

// The installed iPhone app. Its only Back is the system's edge swipe.
const homeScreen = (navigator as Navigator & { standalone?: boolean }).standalone === true

const read = (state: Partial<Place> | null): Place => ({
  step: state?.step ?? 0,
  layer: state?.layer ?? 0,
  drawer: state?.drawer,
})
const shown = (el: Element) => el.getClientRects().length > 0
const height = (el: Element) =>
  el.matches('[role="menu"],.rp-menu') ? 3 : el.closest('dialog[open]') ? 2 : el.matches('.bot-page') ? 0 : 1
const open = () =>
  [...document.querySelectorAll<HTMLElement>(layers)]
    .filter((el) => !el.closest('.sheet-exit') && shown(el))
    .sort((a, b) => height(a) - height(b))
// The way back shown in this layer, not in another one opened on top of it.
const wayBack = (layer: Element) =>
  [...layer.querySelectorAll<HTMLButtonElement>(returns)].find(
    (el) => !el.disabled && shown(el) && el.closest(layers) === layer,
  )
const depth = () => open().reduce((sum, el) => sum + (wayBack(el) ? 2 : 1), 0)

// Close it exactly as Escape would, so unsaved work is protected the same way.
function closeTop() {
  const top = open().at(-1)
  if (!top) return
  const back = wayBack(top)
  if (back) return back.click()
  const key = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
  if (top.dispatchEvent(key) && top instanceof HTMLDialogElement)
    top.dispatchEvent(new Event('cancel', { cancelable: true }))
}

function start(steps: Steps) {
  let at = read(history.state)
  let returning: number | undefined
  // Phone history is a list with one chat above it. Keep the current chat
  // mounted behind the list, even when the list URL predates a chat switch.
  let phonePath = ''
  let pending: { list: boolean; path: string } | undefined
  let timer = 0
  const mark = () => {
    at = read(history.state)
  }
  function sync() {
    if (pending || returning !== undefined) return
    mark()
    const count = depth()
    // A closed phone sheet must not leave a second preview of this chat
    // underneath it. This also clears a sheet lost during a reload.
    if (!count && at.layer && small.matches && history.state?.phone && phonePath) {
      phonePlace(history.state.phone === 'list', phonePath)
      return
    }
    const { index, last } = steps.current
    // Adding an entry drops everything ahead. Keep Forward where it works, and
    // let Back return to this chat instead.
    if (count <= at.layer || (!small.matches && index > 0 && index < last)) return
    while (at.layer < count) {
      history.pushState({ ...history.state, layer: at.layer + 1 }, '')
      mark()
    }
    steps.current.last = index
  }
  function later() {
    window.clearTimeout(timer)
    // A layer that refused to close, such as a busy one, needs its entry again.
    timer = window.setTimeout(sync, 400)
  }
  // Returns true when this step was only about layers.
  function pop() {
    const from = at
    mark()
    const count = depth()
    if (pending) {
      const target = pending
      pending = undefined
      phonePlace(target.list, target.path)
      later()
      return true
    }
    if (returning !== undefined) {
      const missing = returning - at.step
      if (missing > 0 && at.step > from.step) history.go(missing)
      else returning = undefined
      later()
      return true
    }
    if (at.step < from.step) {
      if (count) {
        returning = from.step
        closeTop()
        history.go(from.step - at.step)
        return true
      }
      if (small.matches && history.state?.phone === 'list') {
        if (phonePath) phonePlace(true, phonePath)
        return false
      }
      // An older build could leave a drawer above a chat.
      if (!at.drawer) return false
      history.go(-at.layer - 1)
      return true
    }
    if (at.step > from.step || at.drawer !== from.drawer) return false
    if (at.layer > from.layer) {
      history.forward()
      return true
    }
    if (at.layer === from.layer) return false
    if (count > at.layer) {
      closeTop()
      later()
    } else history.go(count - at.layer - 1)
    return true
  }
  // A direct link needs a list underneath it. Reloading a marked entry
  // already has that baseline. A chat chosen from Search must first shed
  // Search's history entries so it replaces the original chat, not the sheet.
  function phonePlace(list: boolean, path: string) {
    phonePath = path
    if (pending) {
      pending = { list, path }
      return
    }
    if (!history.state?.phone) {
      // iOS pictures the screen as each entry is left. Opened straight into a
      // chat, its picture of the list would show that chat. Without an entry to
      // go back to, the app's own swipe opens the list instead.
      const only = !list && homeScreen
      history.replaceState(only ? { phone: 'chat', step: 0 } : { phone: 'list', step: 0, drawer: path }, '', path)
      mark()
    }
    const distance = at.layer + Number(list && history.state.phone === 'chat' && at.step > 0)
    if (distance) {
      pending = { list, path }
      history.go(-distance)
      return
    }
    if (list) history.replaceState({ phone: 'list', step: 0, drawer: path }, '', path)
    else if (history.state.phone === 'list') history.pushState({ phone: 'chat', step: 1 }, '', path)
    else history.replaceState({ phone: 'chat', step: at.step }, '', path)
    mark()
    steps.current = { index: at.step, last: list ? steps.current.last : at.step }
  }
  function phoneStart(list: boolean, path: string) {
    phonePath = path
    if (!history.state?.phone) phonePlace(list, path)
  }
  const observer = new MutationObserver((records) => {
    const touches = (nodes: NodeList) =>
      [...nodes].some(
        (node) =>
          node instanceof Element &&
          (node.matches(layers + ',' + returns) || !!node.querySelector(layers + ',' + returns)),
      )
    if (records.some((r) => r.type === 'attributes' || touches(r.addedNodes) || (small.matches && touches(r.removedNodes)))) sync()
  })
  return {
    mark,
    pop,
    phoneStart,
    phonePlace,
    open: () => depth() > 0,
    watch() {
      observer.observe(document.body, {
        childList: true,
        subtree: true,
        attributeFilter: ['open', 'hidden', 'data-closed'],
      })
      sync()
      return () => {
        observer.disconnect()
        window.clearTimeout(timer)
      }
    },
  }
}

declare const __BRANDED__: boolean
export function useBack(steps: Steps) {
  const [back] = useState(() => (__BRANDED__ ? start(steps) : undefined))
  useEffect(() => back?.watch(), [back])
  return back
}
