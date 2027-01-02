// Handle RGOS notices before the shared FounderOS listeners. Each task has a
// different replacement tag, even when several taps lead to the same chat.
import { notificationPath } from '@/pwa/types'

type Push = Event & { data: { json(): unknown } | null; waitUntil(value: Promise<unknown>): void }
type Click = Event & { notification: Notification; waitUntil(value: Promise<unknown>): void }
type Client = { id: string; url: string; postMessage(message: unknown): void; focus(): Promise<unknown> }
declare const self: {
  registration: ServiceWorkerRegistration
  clients: {
    matchAll(options: { type: 'window'; includeUncontrolled: boolean }): Promise<Client[]>
    get(id: string): Promise<unknown>
    openWindow(url: string): Promise<unknown>
  }
  addEventListener(type: 'push', listener: (event: Push) => void): void
  addEventListener(type: 'notificationclick', listener: (event: Click) => void): void
}

const validChat = (id: unknown): id is string => typeof id === 'string' && /^[\w-]{1,128}$/.test(id)
const bodies = new Set([
  'Your result is ready.',
  'A task needs your attention.',
  'A task could not finish.',
  'Your test alert arrived.',
  'Needs your OK to continue.',
])

self.addEventListener('push', (event) => {
  event.stopImmediatePropagation()
  // Never display an unexpected payload as raw text, or load supplied URLs.
  // Older queued pushes have a tap target but no unique tag. Omit the tag
  // for those so the browser doesn't merge unrelated runs in one thread.
  let payload: {
    title?: unknown
    body?: unknown
    preview?: unknown
    data?: { notification_id?: unknown; message_id?: unknown }
    tag?: unknown
  } | null
  try {
    payload = event.data?.json() as typeof payload
  } catch {
    payload = null
  }
  const id = payload?.data?.notification_id
  const messageId = payload?.data?.message_id
  const tag = payload?.tag
  const body = payload?.body
  const title = payload?.title
  // The push worker is built separately from the branded page. Only
  // accept the two application names, even for a legacy queued notice.
  const brand = typeof title === 'string' && (title === 'Rhare OS' || title.startsWith('Rhare OS · ')) ? 'Rhare OS' : 'RGOS'
  const tagged = typeof tag === 'string' && /^[a-f0-9-]{36}$/.test(tag)
  const allowed = typeof body === 'string' && (bodies.has(body) ||
    (payload?.preview === true && validChat(id) && tagged &&
      /^[^\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]{1,150}$/u.test(body)))
  const named =
    validChat(id) &&
    allowed &&
    typeof title === 'string' &&
    /^(?:RGOS|Rhare OS) · [^\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]{1,80}$/u.test(title)
  event.waitUntil(
    self.registration.showNotification(named ? title : brand, {
      body: allowed ? body : 'Open ' + brand + ' to check your tasks.',
      tag: tagged ? 'rgos:' + tag : undefined,
      icon: '/icon-192.png',
      badge: '/badge-72.png',
      data: {
        notification_id: validChat(id) ? id : null,
        ...(validChat(id) && validChat(messageId) ? { message_id: messageId } : {}),
      },
    }),
  )
})

self.addEventListener('notificationclick', (event) => {
  event.stopImmediatePropagation()
  event.notification.close()
  const id = event.notification.data?.notification_id
  const messageId = event.notification.data?.message_id
  // Test alerts (no chat) and malformed IDs can only focus RGOS.
  event.waitUntil(openChat(validChat(id) ? id : undefined, validChat(messageId) ? messageId : undefined))
})

async function openChat(id?: string, messageId?: string) {
  const chat = id ? notificationPath(id) : '/'
  const path = id && messageId ? chat + '#m-' + messageId : chat
  const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
  const chats = all.filter((client) => /^\/(n\/[\w-]+)?$/.test(new URL(client.url).pathname))
  const target = id ? (chats.find((client) => new URL(client.url).pathname === chat) ?? chats[0]) : chats[0]
  if (!target) return self.clients.openWindow(path)
  // An in-place switch preserves text and files even with draft recovery off.
  // A background tab can close between matchAll and focus. Only open
  // another window if the original client really disappeared.
  const alive = await target.focus().catch(() => self.clients.get(target.id))
  if (!alive) return self.clients.openWindow(path)
  if (id) target.postMessage({ kind: 'rgos-open-chat', id, ...(messageId ? { messageId } : {}) })
}
