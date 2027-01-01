import { useEffect, useLayoutEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import type { KeyboardEvent, MouseEvent, PointerEvent } from 'react'

// Manual reminders are per conversation, even before the first reply. Keep
// these separate from the automatic run cursor and its pause/resume tracking.
const key = 'rgos.roster-unread.v1'
const changed = 'rgos:roster-unread'
let temporary: string | undefined
function snapshot() {
  if (temporary !== undefined) return temporary
  try {
    return localStorage.getItem(key) ?? '[]'
  } catch {
    return '[]'
  }
}
function decode(value: string): string[] {
  try {
    const ids = JSON.parse(value)
    if (Array.isArray(ids)) return ids.filter((id) => typeof id === 'string' && /^[\w-]{1,128}$/.test(id))
  } catch {
    // A damaged local preference should never block the chat list.
  }
  return []
}
function subscribe(listener: () => void) {
  const sync = (event: StorageEvent) => {
    if (event.key === null || event.key === key) listener()
  }
  window.addEventListener(changed, listener)
  window.addEventListener('storage', sync)
  return () => {
    window.removeEventListener(changed, listener)
    window.removeEventListener('storage', sync)
  }
}
function flag(id: string, unread: boolean) {
  if (!id) return
  const ids = new Set(decode(snapshot()))
  if (ids.has(id) === unread) return
  if (unread) ids.add(id)
  else ids.delete(id)
  const next = JSON.stringify([...ids])
  try {
    if (ids.size) localStorage.setItem(key, next)
    else localStorage.removeItem(key)
    temporary = undefined
  } catch {
    temporary = next
  }
  window.dispatchEvent(new Event(changed))
}
export const markThreadUnread = (id: string) => flag(id, true)
export const clearThreadUnread = (id: string) => flag(id, false)

export function useRosterUnread(automatic: ReadonlySet<string>, selected?: string): ReadonlySet<string> {
  const saved = useSyncExternalStore(subscribe, snapshot)
  useLayoutEffect(() => {
    if (selected) clearThreadUnread(selected)
  }, [selected])
  return useMemo(() => new Set([...automatic, ...decode(saved)]), [automatic, saved])
}

// Keep scrolling native on touch screens. Some phones dispatch contextmenu,
// others only deliver pointer events and then a synthetic click on release.
export function useChatPress(open: (row: HTMLButtonElement) => void, wait = 520, enabled = true) {
  const pending = useRef<{ pointer: number; x: number; y: number; timer: number } | undefined>(undefined)
  const consumed = useRef<HTMLButtonElement | null>(null)
  function cancel() {
    window.clearTimeout(pending.current?.timer)
    pending.current = undefined
  }
  useEffect(() => {
    if (!enabled) return
    // React delegates touch events passively. Suppress compatibility mouse
    // presses on touch release only if this particular hold opened the menu.
    function release(event: TouchEvent) {
      if (event.cancelable && event.target instanceof Node && consumed.current?.contains(event.target))
        event.preventDefault()
    }
    document.addEventListener('touchend', release, { capture: true, passive: false })
    return () => {
      document.removeEventListener('touchend', release, true)
      cancel()
    }
  }, [enabled])
  function reveal(row: HTMLButtonElement) {
    cancel()
    if (row.isConnected && consumed.current !== row) {
      consumed.current = row
      open(row)
    }
  }
  return {
    onPointerDown(event: PointerEvent<HTMLButtonElement>) {
      cancel()
      consumed.current = null
      if (!event.isPrimary || event.button !== 0 || event.pointerType === 'mouse') return
      const row = event.currentTarget
      pending.current = {
        pointer: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        timer: window.setTimeout(() => reveal(row), wait),
      }
    },
    onPointerMove(event: PointerEvent<HTMLButtonElement>) {
      const start = pending.current
      if (
        start?.pointer === event.pointerId &&
        Math.hypot(event.clientX - start.x, event.clientY - start.y) > 10
      )
        cancel()
    },
    onPointerCancel: cancel,
    onPointerUp: cancel,
    onPointerLeave: cancel,
    onMouseDownCapture(event: MouseEvent<HTMLButtonElement>) {
      // A touch release may synthesize mouse events. Keep focus inside
      // the menu instead of returning to the row and dismissing it.
      if (event.button === 0 && consumed.current === event.currentTarget) event.preventDefault()
    },
    onContextMenu(event: MouseEvent<HTMLButtonElement>) {
      event.preventDefault()
      reveal(event.currentTarget)
    },
    onKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
      if (event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey)) {
        event.preventDefault()
        cancel()
        open(event.currentTarget)
      }
    },
    onClickCapture(event: MouseEvent<HTMLButtonElement>) {
      if (event.detail && consumed.current === event.currentTarget) {
        event.preventDefault()
        event.stopPropagation()
        consumed.current = null
      }
    },
  }
}
