import { useEffect } from 'react'
import { b64url, pushSupport, turnOffPush, urlBase64ToUint8Array } from '@/pwa/push'
import { swRegistration } from '@/pwa/register'
import { request, type Snapshot } from './client'

const storage = 'rgos.hosted-push.receipt.v1'
const path = '/api/v1/notifications/push/restore'

function fields(sub: PushSubscription) {
  return { endpoint: sub.endpoint, auth: b64url(sub.getKey('auth')), p256dh: b64url(sub.getKey('p256dh')) }
}
async function remember(sub: PushSubscription) {
  const { endpoint, auth, p256dh } = fields(sub)
  const bytes = new TextEncoder().encode(JSON.stringify([endpoint, auth, p256dh]))
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  const receipt = [...new Uint8Array(digest)].map(n => n.toString(16).padStart(2, '0')).join('')
  localStorage.setItem(storage, receipt)
  return receipt
}

export async function rememberHostedPush(on: boolean) {
  try {
    if (!on) return localStorage.removeItem(storage)
    const sub = await (await swRegistration())?.pushManager.getSubscription()
    if (sub) await remember(sub)
  } catch { /* Without storage a retained subscription can still prove itself. */ }
}

// Serialize an explicit opt-out with a pending automatic resubscribe.
// A switch can still show On while iOS is replacing its subscription.
export async function disablePush(state: Snapshot) {
  if (!state.sessionControls) return turnOffPush()
  const disable = async () => {
    const manager = (await swRegistration())?.pushManager
    const sub = await manager?.getSubscription()
    if (sub) {
      // Opting out must end on this device even if the host can't confirm it.
      // Otherwise the next login here would quietly link the saved alerts again.
      try {
        await request('/api/v1/notifications/push/unsubscribe', fields(sub), state.csrf)
      } finally {
        await sub.unsubscribe().catch(() => false)
        await rememberHostedPush(false)
      }
    } else if (state.sessionAlerts) {
      await request('/api/v1/notifications/push/unsubscribe', { current: true }, state.csrf)
    }
    await rememberHostedPush(false)
    return 'off' as const
  }
  return navigator.locks ? navigator.locks.request(storage, disable) : disable()
}

async function recover(csrf: string, publicKey: string, bound: boolean, active: () => boolean) {
  const registration = await swRegistration()
  if (!registration?.active) throw Error()
  const manager = registration.pushManager
  let sub = await manager.getSubscription()
  let receipt: string | null = null
  try { receipt = localStorage.getItem(storage) } catch { /* Private storage may be unavailable. */ }
  const allowed = () => active() && Notification.permission === 'granted'
  const restore = (subscription?: ReturnType<typeof fields>) =>
    request<{ ok: boolean }>(path, { receipt, subscription }, csrf, AbortSignal.timeout(10000))
  if (!allowed()) return
  const missing = !sub
  if (!sub) {
    // Neither permission alone nor a stale local preference is an opt-in.
    // Confirm the previous registration before asking iOS to replace it.
    if (!receipt || !(await restore()).ok || !allowed()) return
    sub = await manager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(publicKey) })
  }
  if (!allowed() || (missing && localStorage.getItem(storage) !== receipt)) return
  if (!(await restore(fields(sub))).ok || !allowed()) return
  // An existing subscription can rotate while Settings is open. Refresh
  // its lock-screen choices even when the session was already connected.
  let rotated = false
  try { rotated = (await remember(sub)) !== receipt && !!receipt } catch { /* Storage unavailable. */ }
  if (active() && (!bound || missing || rotated)) return true
}

// A deployment restarts the worker and the identity proxy renews the login.
// Only an authenticated owner can claim a saved device for that new login.
// This hook never asks for permission or changes a paired phone's settings.
export function useHostedPush(state: Snapshot, refresh: () => Promise<void>) {
  const { csrf, publicKey, sessionAlerts } = state
  useEffect(() => {
    if (!publicKey || sessionAlerts === undefined) return
    const { supported, ios, standalone } = pushSupport()
    if (!supported || (ios && !standalone)) return
    let active = true
    let busy = false
    let retry: number | undefined
    let delay = 1500
    async function check() {
      if (!active || busy || Notification.permission !== 'granted') return
      clearTimeout(retry)
      busy = true
      try {
        const run = () => recover(csrf, publicKey!, sessionAlerts!, () => active)
        const restored = navigator.locks ? await navigator.locks.request(storage, run) : await run()
        if (active && restored) {
          window.dispatchEvent(new Event('rgos:push-restored'))
          await refresh()
        }
        delay = 1500
      } catch {
        // A worker can still be installing or the host restarting.
        if (active) retry = window.setTimeout(check, delay)
        delay = Math.min(60000, delay * 2)
      } finally {
        busy = false
      }
    }
    const wake = () => { if (!document.hidden) void check() }
    void check()
    window.addEventListener('online', wake)
    document.addEventListener('visibilitychange', wake)
    return () => {
      active = false
      clearTimeout(retry)
      window.removeEventListener('online', wake)
      document.removeEventListener('visibilitychange', wake)
    }
  }, [csrf, publicKey, sessionAlerts, refresh])
}
