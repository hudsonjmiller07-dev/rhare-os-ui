import { useEffect, useRef } from 'react'
import { pushSupport, type PushState } from '@/pwa/push'
import { swRegistration } from '@/pwa/register'
import { request, type Run, type Snapshot, type Thread } from './client'

const enabled = 'rgos.alerts.enabled'
const delivered = 'rgos.alerts.delivered'
const choicesKey = 'rgos.alerts.options'
export type AlertChoices = {
  names: boolean
  previews: boolean
  muted: string[]
  revision: string
}
export function localChoices(): AlertChoices {
  const raw = localStorage.getItem(choicesKey)
  if (!raw) return { names: false, previews: false, muted: [], revision: '' }
  const prefs = JSON.parse(raw)
  return {
    revision: typeof prefs?.revision === 'string' ? prefs.revision : raw,
    names: prefs?.names === true,
    previews: prefs?.previews === true,
    muted: Array.isArray(prefs?.muted)
      ? prefs.muted.filter((id: unknown) => typeof id === 'string').slice(0, 256)
      : [],
  }
}
function writeChoices(next: AlertChoices) {
  const saved = { ...next, revision: crypto.randomUUID() }
  localStorage.setItem(choicesKey, JSON.stringify(saved))
  return saved
}
export function saveChoices(next: AlertChoices) {
  // Storage events update the UI, but can arrive after a click in another
  // window. Serialize with opt-out and compare only after gaining the lock.
  return navigator.locks.request(choicesKey, () => {
    if (localStorage.getItem(enabled) !== 'on' || localChoices().revision !== next.revision) throw Error()
    return writeChoices(next)
  })
}
const bodies = new Map([
  ['done', 'Your result is ready.'],
  ['paused', 'A task needs your attention.'],
  ['error', 'A task could not finish.'],
])

// Never subscribe to a push endpoint in local-only mode. A configured host
// continues to use the existing Web Push path, including when a tab is open.
export function localAlerts(state: Snapshot) {
  return !state.remote && !state.publicKey && location.hostname === '127.0.0.1'
}

export async function localAlertState(): Promise<PushState> {
  const { ios, standalone } = pushSupport()
  if (ios && !standalone) return 'needs-home-screen'
  if (
    !window.isSecureContext ||
    !('Notification' in window) ||
    !('serviceWorker' in navigator) ||
    !('indexedDB' in window)
  )
    return 'unsupported'
  if (Notification.permission === 'denied') return 'denied'
  try {
    const registration = await swRegistration()
    if (!registration?.active || !registration.showNotification) return 'unsupported'
    return Notification.permission === 'granted' && localStorage.getItem(enabled) === 'on' ? 'on' : 'off'
  } catch {
    return 'unsupported'
  }
}

// Invoked synchronously from the switch. Browser permission alone never
// constitutes an opt-in, even when permission was granted in the past.
export async function toggleLocalAlerts(on: boolean): Promise<PushState> {
  if (on && Notification.permission !== 'granted') {
    const result = await Notification.requestPermission()
    if (result !== 'granted') return result === 'denied' ? 'denied' : 'off'
  }
  try {
    const toggle = () => {
      if (on && localStorage.getItem(enabled) === 'on') return
      // A fresh opt-in starts private, including after an interrupted opt-out.
      // Invalidate older preference forms even when names were already off.
      if (!on) localStorage.removeItem(enabled)
      writeChoices({ ...localChoices(), names: false, previews: false })
      if (on) localStorage.setItem(enabled, 'on')
    }
    if (navigator.locks) await navigator.locks.request(choicesKey, toggle)
    else toggle() // Opt-out must still work on browsers without Web Locks.
  } catch {
    throw Error('Allow storage for this site to change task alerts.')
  }
  return on ? 'on' : 'off'
}

// Keep a test independent of the run history and never request permission
// from it. A click goes back to the current conversation, if one is open.
export async function testLocalAlert(state: Snapshot) {
  if (!localAlerts(state) || (await localAlertState()) !== 'on') throw Error()
  const worker = await swRegistration()
  if (!worker?.active) throw Error()
  const thread = state.threads.find((item) => location.pathname === '/n/' + item.id)
  await worker.showNotification('RGOS', {
    body: 'This is a test alert from RGOS.',
    icon: '/icon-192.png',
    badge: '/badge-72.png',
    data: { notification_id: thread?.id ?? null, local: true },
  })
}

function notificationTitle(label: string | undefined, names: boolean) {
  if (!names || !label) return 'RGOS'
  const name = Array.from(label.replace(/[\p{Cc}\p{Cf}\p{Cs}\s]+/gu, ' ').trim())
    .slice(0, 80)
    .join('')
    .trimEnd()
  return name ? 'RGOS · ' + name : 'RGOS'
}

export type AlertCheck = 'accepted' | 'changed' | 'muted' | 'failed' | 'expired' | 'blocked'

// Never register a device, enable alerts or request permission from a test.
// Verify the live subscription and preference revision again at the tap.
export async function checkBotAlert(
  state: Snapshot,
  thread: Thread,
  revision: string,
  endpoint?: string,
): Promise<AlertCheck> {
  if (thread.group || !/^[\w-]{1,64}$/.test(thread.id)) return 'changed'
  const worker = await swRegistration()
  if (!worker?.active || Notification.permission !== 'granted') return 'blocked'
  if (localAlerts(state)) {
    const display = async (): Promise<AlertCheck> => {
      if (endpoint !== undefined || localStorage.getItem(enabled) !== 'on') return 'changed'
      if (Notification.permission !== 'granted') return 'blocked'
      const prefs = localChoices()
      if (prefs.revision !== revision) return 'changed'
      if (prefs.muted.includes(thread.id)) return 'muted'
      await worker.showNotification(notificationTitle(thread.title, prefs.names), {
        body: 'Your test alert arrived.',
        icon: '/icon-192.png',
        badge: '/badge-72.png',
        data: { notification_id: thread.id, local: true },
      })
      return 'accepted'
    }
    return navigator.locks ? navigator.locks.request(choicesKey, display) : display()
  }
  if (!state.publicKey || !endpoint || !revision || state.phoneAlerts === false) return 'changed'
  const subscription = await worker.pushManager.getSubscription()
  if (!subscription || subscription.endpoint !== endpoint) return 'changed'
  const key = subscription.getKey('auth')
  if (!key || key.byteLength !== 16 || Notification.permission !== 'granted') return 'blocked'
  const auth = btoa(String.fromCharCode(...new Uint8Array(key)))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '')
  const result = await request<{ status: AlertCheck }>(
    '/api/v1/notifications/push/check',
    { threadId: thread.id, endpoint, revision, auth },
    state.csrf,
  )
  return result.status
}

// One read/write transaction per event. localStorage can lag behind in another
// renderer, and using a notification tag alone can still play two sounds.
function claim(marker: string): Promise<boolean> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('rgos.alerts', 1)
    open.onupgradeneeded = () => open.result.createObjectStore('events')
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      const tx = db.transaction('events', 'readwrite')
      const events = tx.objectStore('events')
      const read = events.get(delivered)
      let claimed = false
      read.onsuccess = () => {
        const recent = Array.isArray(read.result) ? read.result : []
        if (recent.includes(marker)) return
        events.put([...recent.slice(-255), marker], delivered)
        claimed = true
      }
      tx.onabort = () => reject(tx.error)
      tx.oncomplete = () => resolve(claimed)
      db.close()
    }
  })
}

// A focused tab holds a shared lock until the chat is covered, hidden or
// left. Other tabs can see it without storing viewing history on disk.
// For Web Push, report the same state to the worker before it sends.
const reading = (id: string) => 'rgos.reading.' + id
let foreground = ''
let sequence = 0
let tab = ''
function useViewing(state: Snapshot, threadId?: string) {
  const local = localAlerts(state)
  const connected = !!state.publicKey && state.sessionAlerts !== false && state.phoneAlerts !== false
  useEffect(() => {
    if (!threadId || (!local && !connected)) return
    let release: (() => void) | undefined
    let timer: number | undefined
    let endpoint: string | undefined
    let active = false
    const announce = () => {
      if (!endpoint) return
      tab ||= crypto.randomUUID()
      // Allow a final clear to finish after the window closes.
      void fetch('/api/v1/notifications/push/viewing', {
        method: 'POST', keepalive: true,
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': state.csrf, 'X-Requested-With': 'XMLHttpRequest' },
        body: JSON.stringify({ endpoint, tab, seq: ++sequence, threadId: active ? threadId : null }),
      }).catch(() => {})
    }
    // A phone may restore or replace its subscription without changing
    // chats. Re-read it on return and on each heartbeat, even after a miss.
    let generation = 0
    async function refresh() {
      const request = ++generation
      try {
        const worker = await navigator.serviceWorker.ready
        const current = await worker.pushManager.getSubscription()
        if (!active || request !== generation) return
        endpoint = current?.endpoint
        announce()
      } catch {}
    }
    function leave() {
      if (!active) return
      active = false
      generation++
      foreground = ''
      release?.()
      window.clearInterval(timer)
      announce()
    }
    function update() {
      if (document.visibilityState !== 'visible' || !document.hasFocus()) return leave()
      if (active) return
      active = true
      foreground = threadId!
      if (local) {
        const holding = new Promise<void>(resolve => { release = resolve })
        void navigator.locks?.request(reading(threadId!), { mode: 'shared' }, () => holding).catch(() => {})
      } else if (navigator.serviceWorker) {
        void refresh()
        timer = window.setInterval(refresh, 5000)
      }
    }
    update()
    document.addEventListener('visibilitychange', update)
    window.addEventListener('focus', update)
    window.addEventListener('pageshow', update)
    window.addEventListener('blur', leave)
    window.addEventListener('pagehide', leave)
    return () => {
      leave()
      document.removeEventListener('visibilitychange', update)
      window.removeEventListener('focus', update)
      window.removeEventListener('pageshow', update)
      window.removeEventListener('blur', leave)
      window.removeEventListener('pagehide', leave)
    }
  }, [connected, local, threadId, state.csrf])
}

type LocalEvent = { id: string; threadId: string; status: Run['status'] | 'approval' }
type Notice = { label?: string; speaker?: string; messageId?: string; preview?: string }

async function deliver(run: LocalEvent, body: string, state: Snapshot) {
  const enabledHere = () => localStorage.getItem(enabled) === 'on' && Notification.permission === 'granted'
  if (!enabledHere()) return
  const worker = await swRegistration()
  if (!worker?.active || !(await claim(run.id + ':' + run.status))) return
  const prefs = localChoices()
  if (!enabledHere() || prefs.muted.includes(run.threadId) || foreground === run.threadId) return
  // Resolve the same final jobs and approvals as Web Push, including
  // group rules. Never infer text from a potentially incomplete snapshot.
  const targets = await request<Notice[]>('/api/local-alerts', {
    threadId: run.threadId, runId: run.id, status: run.status, previews: prefs.previews,
  }, state.csrf)
  const locks = await navigator.locks?.query?.().catch(() => undefined)
  if (foreground === run.threadId || locks?.held?.some(lock => lock.name === reading(run.threadId))) return
  if (!enabledHere() || localChoices().revision !== prefs.revision) return
  await Promise.all(
    targets.map(async ({ label, speaker, messageId, preview }) => {
      await worker.showNotification(notificationTitle(speaker ? speaker + ' · ' + label : label, prefs.names), {
        tag: 'rgos:' + run.id + ':' + run.status + (messageId ? ':' + messageId : ''),
        icon: '/icon-192.png',
        badge: '/badge-72.png',
        body: prefs.previews && preview ? preview : body,
        data: {
          notification_id: run.threadId,
          ...(messageId ? { message_id: messageId } : {}),
          local: true,
        },
      })
    }),
  )
}

// A notification can wake a loading tab before the first snapshot arrives.
// Register as soon as the app loads. Hold just the latest requested chat
// in memory until the authenticated workspace can apply its editor guards.
type OpenChat = (id: string, messageId?: string) => void
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
declare global {
  interface Window {
    __rgosChatReady?: boolean
  }
}
let pendingChat: Parameters<OpenChat> | undefined
let openChat: OpenChat | undefined
if (typeof window !== 'undefined' && navigator.serviceWorker) {
  navigator.serviceWorker.addEventListener('message', (event) => {
    const { kind, id, messageId } = event.data ?? {}
    if (
      event.origin !== location.origin ||
      kind !== 'rgos-open-chat' ||
      typeof id !== 'string' ||
      !/^[\w-]{1,128}$/.test(id)
    )
      return
    const target = typeof messageId === 'string' && /^[\w-]{1,128}$/.test(messageId) ? messageId : undefined
    if (openChat) openChat(id, target)
    else pendingChat = [id, target]
  })
}

export function useTaskAlerts(state: Snapshot, select: OpenChat, threadId?: string) {
  useViewing(state, threadId)
  const local = localAlerts(state)
  // The Mac host dispatches directly into the current document. Never accept
  // cross-window messages or queue a destination across authenticated sessions.
  useEffect(() => {
    if (state.remote !== false || location.hostname !== '127.0.0.1' || window.top !== window) return
    function navigate(event: Event) {
      if (!(event instanceof CustomEvent)) return
      const { threadId, messageId } = event.detail ?? {}
      if (typeof threadId !== 'string' || !uuid.test(threadId)) return
      const id = threadId.toLowerCase()
      if (messageId !== undefined && (typeof messageId !== 'string' || !uuid.test(messageId))) return
      const target = messageId?.toLowerCase()
      if (target && state.messages.some((m) => m.id === target && m.threadId !== id)) return
      // An alert can precede the next snapshot. The common route refreshes
      // missing destinations and defers navigation while an editor is open.
      select(id, target)
    }
    window.addEventListener('rgos:open-chat', navigate)
    window.__rgosChatReady = true
    return () => {
      delete window.__rgosChatReady
      window.removeEventListener('rgos:open-chat', navigate)
    }
  }, [select, state])
  const cards = useRef<Set<string> | null>(null)
  useEffect(() => {
    const previous = cards.current
    const next = new Set<string>()
    cards.current = local ? next : null
    if (!local) return
    for (const chat of state.threads) {
      for (const card of [...(chat.approvals ?? []), ...(chat.signIns ?? [])]) {
        next.add(card.id)
        if (previous && !previous.has(card.id)) {
          void deliver({ id: card.id, threadId: chat.id, status: 'approval' },
            'Needs your OK to continue.', state).catch(() => {})
        }
      }
    }
  }, [local, state])
  const previous = useRef<Map<string, Run['status']> | null>(null)
  useEffect(() => {
    const before = previous.current
    previous.current = local ? new Map(state.runs.map((run) => [run.id, run.status])) : null
    if (!local || !before) return // Never replay historical work when opening RGOS.
    for (const run of state.runs) {
      const body = bodies.get(run.status)
      // Some runs complete between snapshots. Intermediate messages and stopped
      // jobs must never generate alerts, including a finished helper's reply.
      if (body && !run.quiet && before.get(run.id) !== run.status) {
        void deliver(run, body, state).catch(() => {
          // Delivery is best effort. The result stays in the conversation.
        })
      }
    }
  }, [local, state])

  useEffect(() => {
    openChat = select
    if (pendingChat) {
      const link = pendingChat
      pendingChat = undefined
      select(...link)
    }
    return () => {
      openChat = undefined
    }
  }, [select])
}
