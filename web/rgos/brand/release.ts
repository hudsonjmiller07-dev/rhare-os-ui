// Shared by the small phone launcher and the full app. Never cache an
// authenticated response or turn an Access redirect into an update.
import { request } from '../client'
import { freeWorker, jamAfter, startHandover } from './handover'

type Status = { release: string; requested: boolean }
const headers = { 'X-Requested-With': 'XMLHttpRequest' }

export async function status(): Promise<Status | undefined> {
  try {
    const response = await fetch('/api/update', {
      cache: 'no-store', redirect: 'error', headers, signal: AbortSignal.timeout(4000),
    })
    if (!response.ok) return
    const value = await response.json()
    if (typeof value.release === 'string' && typeof value.requested === 'boolean') return value
  } catch { /* Offline, restarting or signed out. */ }
}

// Ask for a fresh CSRF token. An Access renewal after a server restart
// can replace the session while the update button is already on screen.
export async function selectRelease(release: string) {
  const signal = AbortSignal.timeout(10_000)
  const { csrf_token } = await request<{ csrf_token: string }>('/api/v1/auth/csrf', undefined, undefined, signal)
  const result = await request<Status>('/api/update', { release }, csrf_token, signal)
  return result.requested && result.release === release
}

export type Version = { entry: string; files: string[]; key: string }
/** The files a page names, wherever its tags sit. Nothing without a start script. */
export function read(page: Document): Version | undefined {
  const own = (el: Element) => el.getAttribute('src') ?? el.getAttribute('href') ?? ''
  const found = [...page.querySelectorAll('script[src],link[href]')].map(own)
  const files = [...new Set(found)].filter((file) => /^\/assets\/[^"?#]+\.(?:js|css)$/.test(file)).sort()
  const entry = [...page.querySelectorAll('script[type="module"][src]')].map(own).find((file) => files.includes(file))
  return entry ? { entry, files, key: files.join(' ') } : undefined
}
/** The version on the server, or nothing if it can't be read in full. */
export async function published(patience: number) {
  // The query keeps the service worker from answering with its own copy.
  const options: RequestInit = { headers, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(patience) }
  const page = await fetch('/?fresh=' + Date.now(), options)
  if (!page.ok) return
  const version = read(new DOMParser().parseFromString(await page.text(), 'text/html'))
  return version && { ...version, options }
}
export async function complete(fresh: Version & { options: RequestInit }, patience: number) {
  const options = { ...fresh.options, signal: AbortSignal.timeout(patience) }
  for (const file of fresh.files) {
    const response = await fetch(file, options)
    const type = response.headers.get('Content-Type') ?? ''
    if (!response.ok || !/javascript|css/.test(type)) return false
    await response.arrayBuffer()
  }
  return true
}

export function reloadHere() {
  const url = new URL(location.href)
  url.searchParams.set('rgos_reload', String(Date.now()))
  history.replaceState(history.state, '', url.href)
  location.reload()
}

// A controlled launch may be yesterday's offline page. Ask in parallel with
// the normal sign-in. Both the early phone preview and React wait for this
// check before drawing saved chats. No draft has been opened for editing yet.
// Capture the actual HTML before Vite adds links for dynamic imports.
// Those links are absent from the server's release ID.
let marked = false
let loaded: Version | undefined
export const runningCopy = () => loaded ?? read(document)
let initial: ReturnType<typeof status> | undefined
let opening: Promise<void> | undefined
export function checkInstalledCopy() {
  if (!import.meta.env.PROD) return
  loaded = read(document)
  marked = new URL(location.href).searchParams.has('rgos_reload')
  if (!navigator.onLine) return
  const installed = (navigator as Navigator & { standalone?: boolean }).standalone ||
    matchMedia('(display-mode: standalone)').matches
  if (navigator.serviceWorker?.controller || installed) initial = status()
}
export function beforeFirstDraw() {
  if (!initial) return
  return opening ??= checkLaunch().catch(() => { /* The regular updater will retry. */ })
}
async function activateInstalled() {
  const reg = await navigator.serviceWorker.getRegistration('/')
  if (!reg) return
  if (!reg.waiting && !reg.installing) await reg.update()
  const worker = reg.installing ?? reg.waiting
  if (!worker) return
  await new Promise<void>((resolve) => {
    const done = () => {
      worker.removeEventListener('statechange', changed)
      clearTimeout(limit)
      clearTimeout(jam)
      resolve()
    }
    let jam = 0
    const changed = () => {
      if (worker.state === 'installed') {
        startHandover()
        worker.postMessage({ kind: 'skip-waiting' })
        jam = window.setTimeout(freeWorker, jamAfter)
      }
      if (worker.state === 'activated' || worker.state === 'redundant') done()
    }
    const limit = setTimeout(done, 5000)
    worker.addEventListener('statechange', changed)
    changed()
  })
}

// A worker change or a network waking up can interrupt the HTML or one
// asset check. Keep both the preview and full UI behind the same promise.
// A second failure still lets the offline copy open with its saved draft.
async function verified(release: string, patience: number) {
  try {
    const fresh = await published(Math.min(5000, patience))
    return !!fresh && fresh.key === release && await complete(fresh, patience)
  } catch {
    return false
  }
}

async function checkLaunch() {
  // The first call may have arrived before a successful Access renewal.
  const current = await initial ?? await status()
  // A launch has no open editor. Always start on the live build, even
  // when nobody tapped Update on another device.
  const running = runningCopy()
  if (!current || !running) return
  if (current.release === running.key) {
    // The online page has arrived. Finish updating its offline shell in
    // the background without holding the navigation on worker activation.
    if (marked) void activateInstalled().catch(() => {})
    return
  }
  let target = current.release
  if (!(await verified(current.release, 8000))) {
    if (!navigator.onLine) return
    await new Promise(resolve => setTimeout(resolve, 200))
    const retry = await status()
    if (!retry || retry.release === running.key || !(await verified(retry.release, 2500))) return
    target = retry.release
  }
  const mark = 'rgos.auto-update.open.v2'
  const previous = JSON.parse(sessionStorage.getItem(mark) ?? 'null')
  const stale = previous?.release === target && Date.now() - previous.time < 60_000
  if (stale && previous.retried) return
  sessionStorage.setItem(mark, JSON.stringify({ release: target, time: Date.now(), retried: stale }))
  // Use the network route immediately. Activating a new worker during
  // navigation can strand a cold launch on the previous version. Only
  // wait if a legacy worker has already ignored a marked navigation.
  if (stale) await Promise.race([activateInstalled().catch(() => {}), new Promise(resolve => setTimeout(resolve, 3000))])
  // An activating worker can interrupt a navigation. Retry once while
  // this same launcher is still in front, before allowing offline fallback.
  const retry = window.setTimeout(() => {
    if (document.visibilityState === 'visible' && navigator.onLine) reloadHere()
  }, 3000)
  const cancel = () => clearTimeout(retry)
  addEventListener('pagehide', cancel, { once: true })
  try {
    reloadHere()
    await new Promise(resolve => setTimeout(resolve, 8000))
  } finally {
    cancel()
    removeEventListener('pagehide', cancel)
  }
}
