// Connect an app from inside a chat. The owner taps once, signs in on
// Composio's own page, comes back, and the bot that asked carries on.
//
// What is known about an app is shared by every card for it, so an older card
// never disagrees with a newer one. Nothing contacts Composio until the owner
// taps. The sign-in link stays in memory only: never in storage, a URL or a log.
import { useEffect, useLayoutEffect, useRef, useSyncExternalStore } from 'react'
import { Key, LoaderCircle } from 'lucide-react'
import { AppTile, sources } from '../app-icons'
import { failure, GatewayExpired, PairingRequired, request } from '../client'
import type { Toolkit } from '../integrations'

declare const __BRANDED__: boolean

const endpoint = '/api/integrations'
const storeKey = 'rgos.connect-card.v1'
const limit = 10 * 60_000 // how long one sign-in may take
const pauses = [4, 5, 6, 8, 10, 15, 20, 30] // seconds between checks while waiting

type Phase =
  | 'ready'
  | 'opening'
  | 'waiting'
  | 'connected'
  | 'expired' // the ten minutes ran out
  | 'renew' // it was connected once and needs a new sign-in
  | 'cancelled'
  | 'failed'
  | 'unavailable'
  | 'key' // no Composio project key yet
type State = {
  phase: Phase
  since: number
  by?: string // the message whose card started this sign-in
  link?: string
  blocked?: boolean // the browser held the page back, so it needs one more tap
  one?: boolean // Composio confirmed exactly one account
  free?: boolean // this app has no sign-in
  note?: string
  badKey?: boolean
}
type App = {
  slug: string
  state: State
  checked: boolean // this page has asked Composio, so an older record no longer counts
  tab?: Window | null
  timer?: ReturnType<typeof setTimeout>
  turn: number
  checking?: Promise<Toolkit | undefined>
  trouble?: string // why the last check gave no answer
  returning?: boolean
  managed?: boolean
}
type Told = { step: 'sending' | 'done' | 'failed'; note?: string }

// ---- Shared by every card on the page ----
const apps = new Map<string, App>()
const told = new Map<string, Told>()
const names = new Map(sources.map(({ slug, name }) => [slug, name]))
const listeners = new Set<() => void>()
let configured: boolean | undefined
let version = 0
function emit() {
  version++
  listeners.forEach((listener) => listener())
}
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}
const useStore = () => useSyncExternalStore(subscribe, () => version)
// A bot can ask for the same app twice in one chat. It waits on the newest
// request, so that one carries on. Older cards only show the current state.
const newest = new Map<string, string>()
function rank() {
  const found = new Map<string, string>()
  for (const { dataset } of document.querySelectorAll<HTMLElement>('.connect-card'))
    if (dataset.app && dataset.message) found.set(dataset.app, dataset.message)
  if (found.size === newest.size && [...found].every(([slug, id]) => newest.get(slug) === id)) return
  newest.clear()
  found.forEach((id, slug) => newest.set(slug, id))
  emit()
}
const network = (listener: () => void) => {
  addEventListener('online', listener)
  addEventListener('offline', listener)
  return () => {
    removeEventListener('online', listener)
    removeEventListener('offline', listener)
  }
}
const useOnline = () => useSyncExternalStore(network, () => navigator.onLine)

// Only "waiting" or "connected", a time and a message ID are kept for a reload.
type Kept = { state: 'waiting' | 'connected'; at: number; by?: string; one?: boolean }
function kept(): Record<string, Kept> {
  try {
    const rows = JSON.parse(localStorage.getItem(storeKey) ?? '{}')
    return rows && typeof rows === 'object' && !Array.isArray(rows) ? rows : {}
  } catch {
    return {}
  }
}
function keep(slug: string, { phase, since, by, one }: State) {
  try {
    const rows = kept()
    delete rows[slug]
    if (phase === 'waiting') rows[slug] = { state: phase, at: since, by }
    if (phase === 'connected') rows[slug] = { state: phase, at: Date.now(), ...(one && { one }) }
    localStorage.setItem(storeKey, JSON.stringify(Object.fromEntries(Object.entries(rows).slice(-40))))
  } catch {
    // Private windows may refuse storage. The card still works until a reload.
  }
}

function open(slug: string) {
  let app = apps.get(slug)
  if (!app) {
    const row = kept()[slug]
    app = { slug, state: { phase: 'ready', since: 0 }, checked: false, turn: 0 }
    if (row?.state === 'connected') app.state = { phase: 'connected', since: 0, one: row.one === true }
    if (row?.state === 'waiting' && Number.isFinite(row.at))
      app.state = { phase: 'waiting', since: row.at, by: typeof row.by === 'string' ? row.by : undefined }
    apps.set(slug, app)
  }
  return app
}
function change(app: App, state: State) {
  app.state = state
  keep(app.slug, state)
  emit()
}

// ---- Server ----
let token: string | undefined
async function post<T>(path: string, data: object, again = true): Promise<T> {
  token ??= (await request<{ csrf_token: string }>('/api/v1/auth/csrf')).csrf_token
  const used = token
  try {
    return await request<T>(path, data, used, AbortSignal.timeout(45_000))
  } catch (error) {
    // The worker restarted and has a new token. It refused, so nothing ran.
    if (!again || !(error instanceof Error) || error.message !== 'Access denied.') throw error
    if (token === used) token = undefined
    return post(path, data, false)
  }
}
let looking: Promise<void> | undefined
/** Is a Composio key saved? This only asks our own server. */
function lookForKey() {
  return (looking ??= request<{ configured: boolean }>(endpoint, undefined, undefined, AbortSignal.timeout(4000))
    .then((result) => {
      configured = result.configured === true
      for (const app of apps.values())
        if (app.state.phase === (configured ? 'key' : 'ready'))
          app.state = { phase: configured ? 'ready' : 'key', since: 0 }
    })
    .catch(() => {
      configured ??= true // Let the owner try. Connect reports what is wrong.
    })
    .finally(() => {
      looking = undefined
      emit()
    }))
}
const naming = new Set<string>()
function findName(slug: string) {
  if (names.has(slug) || naming.has(slug)) return
  naming.add(slug)
  // The packaged directory on our own server. Nothing goes to Composio.
  post<{ items: Toolkit[] }>(endpoint, { action: 'catalog', search: slug, connected: false })
    .then(({ items }) => {
      const name = items.find((item) => item.slug === slug)?.name
      if (name) names.set(slug, name)
      emit()
    })
    .catch(() => naming.delete(slug))
}
const plain = (slug: string) =>
  slug.replace(/[_-]+/g, ' ').trim().replace(/^./, (letter) => letter.toUpperCase())

/** What Connect apps shows for this app. The card already knows its status. */
export function appFor(slug: string): Toolkit {
  const { phase, free } = open(slug).state
  const status = phase === 'connected' ? (free ? 'no_auth' : 'connected') : 'setup_required'
  return { slug, name: names.get(slug) ?? plain(slug), description: '', status }
}

// ---- Sign-in page ----
export function trusted(url: unknown) {
  const link = new URL(String(url))
  if (
    !['https://connect.composio.dev', 'https://app.composio.dev'].includes(link.origin) ||
    !link.pathname.startsWith('/link/') ||
    link.username ||
    link.password
  )
    throw Error('Could not verify the sign-in link.')
  return link.href
}
// The Mac window hands links to the real browser and never returns a handle.
export const inMacWindow = () => document.documentElement.hasAttribute('data-mac')
function show(url: string) {
  if (inMacWindow()) {
    window.open(url, '_blank', 'noopener,noreferrer')
    return
  }
  const tab = window.open(url, '_blank')
  // The same protection as noopener, but it still says whether a window opened.
  if (tab) tab.opener = null
  return tab
}
/** Opened inside the tap itself, before there is a link, so no blocker steps in. */
export function blank(name: string) {
  if (inMacWindow()) return
  let tab: Window | null | undefined
  try {
    tab = window.open('', '_blank')
    if (!tab) return
    tab.opener = null
    const { document: page } = tab
    page.title = 'Opening ' + name + '…'
    page.documentElement.style.colorScheme = 'light dark'
    page.body.style.cssText =
      'margin:0;height:100vh;display:grid;place-items:center;font:17px system-ui,sans-serif;color:GrayText'
    page.body.textContent = 'Opening ' + name + ' sign-in…'
  } catch {
    // Only the placeholder text is missing.
  }
  return tab
}
function shut(app: App) {
  try {
    app.tab?.close()
  } catch {
    // Already gone.
  }
  app.tab = undefined
}

function problem(error: unknown): Partial<State> {
  if (error instanceof PairingRequired || error instanceof GatewayExpired)
    return { note: 'You’re signed out. Reload to sign in.' }
  const text = failure(error)
  if (/^sign in again/i.test(text)) return { note: 'You’re signed out. Reload to sign in.' }
  if (/project key|saved key/i.test(text)) return { badKey: true, note: 'Composio couldn’t check your key' }
  if (/busy/i.test(text)) return { note: 'Composio is busy. Try again soon.' }
  if (/single profile|multiple|exactly one/i.test(text)) return { note: 'Couldn’t tell which account to use' }
  return { note: 'Couldn’t open the sign-in' }
}

/** One tap. Safe to call twice: a sign-in that is already opening is left alone. */
async function connect(app: App, messageId: string, name: string) {
  const { state } = app
  if (state.phase === 'opening') return
  if (state.phase === 'waiting' && state.link) {
    app.tab = show(state.link)
    if (state.blocked) change(app, { ...state, blocked: !app.tab && !inMacWindow() })
    return
  }
  const turn = ++app.turn
  const replaced = () => app.turn !== turn || app.state.phase !== 'opening'
  clearTimeout(app.timer)
  shut(app)
  app.tab = blank(name)
  change(app, { phase: 'opening', since: Date.now(), by: messageId })
  let link: string
  try {
    link = trusted((await post<{ url: string }>(endpoint, { action: 'connect', slug: app.slug })).url)
  } catch (error) {
    if (replaced()) return
    shut(app)
    return explain(app, error)
  }
  if (replaced()) return
  let tab: Window | null | undefined = app.tab
  if (tab && !tab.closed) {
    try {
      tab.location.replace(link)
    } catch {
      tab = undefined
    }
  } else {
    // A closed page was the owner's choice. Only a missing one is tried again,
    // and only while the browser still counts the tap.
    const allowed = inMacWindow() || (navigator.userActivation?.isActive ?? true)
    tab = !tab && allowed ? show(link) : undefined
  }
  app.tab = tab
  change(app, {
    phase: 'waiting',
    since: Date.now(),
    by: messageId,
    link,
    blocked: !tab && !inMacWindow(),
  })
  wait(app)
}

/** The rule the server applies before it tells a bot that an app is ready. */
const usable = ({ status, account }: Toolkit) =>
  status === 'no_auth' || (status === 'connected' && !['disabled', 'missing', 'mismatch'].includes(account ?? ''))
/** Signed in, or not possible here, and only the owner's Composio can change that. */
function stuck(found?: Toolkit): State | undefined {
  const note =
    found?.status === 'setup_required'
      ? 'This app needs setup in Composio'
      : found?.status === 'connected' && !usable(found)
        ? found.account === 'disabled'
          ? 'Turned off in Composio'
          : 'Check this account in Composio'
        : undefined
  return note ? { phase: 'unavailable', since: 0, note } : undefined
}

/** No link came back. Often that only means the app is connected already. */
async function explain(app: App, error: unknown) {
  const { turn } = app
  const text = failure(error)
  if (/^Configure Composio/i.test(text)) {
    await lookForKey()
    if (app.turn === turn) change(app, { phase: configured ? 'failed' : 'key', since: 0 })
    return
  }
  const reason = problem(error)
  let found: Toolkit | undefined
  if (!reason.badKey && navigator.onLine) found = await check(app)
  if (app.turn !== turn || app.state.phase !== 'opening') return
  const missing = !found && /unavailable in your Composio/i.test(app.trouble ?? '')
  change(
    app,
    stuck(found) ??
      (missing
        ? { phase: 'unavailable', since: 0, note: 'Not available in your Composio' }
        : { phase: 'failed', since: 0, ...reason }),
  )
}

// ---- Coming back ----
function finish(app: App, detail: Partial<State> = {}) {
  clearTimeout(app.timer)
  app.tab = undefined
  change(app, { phase: 'connected', since: 0, ...detail })
}
/** Ask once. A connected answer always wins. Anything else is for the caller. */
function check(app: App) {
  const { turn } = app
  return (app.checking ??= post<Toolkit>(endpoint, { action: 'status', slug: app.slug })
    .then((found) => {
      if (found.slug !== app.slug) return
      app.checked = true
      app.trouble = undefined
      const { phase, by } = app.state
      if (usable(found)) {
        if (phase === 'opening') shut(app)
        finish(app, { one: found.account === 'verified', free: found.status === 'no_auth' })
        if (by && phase !== 'connected') void tell(by)
      } else if (phase === 'connected' && app.turn === turn)
        change(app, stuck(found) ?? { phase: found.status === 'expired' ? 'renew' : 'ready', since: 0 })
      return found
    })
    .catch((error) => {
      app.trouble = failure(error)
      return undefined
    })
    .finally(() => {
      app.checking = undefined
    }))
}
const unfinished = (app: App) => app.state.phase === 'waiting' || app.state.phase === 'cancelled'
const visible = () => document.visibilityState === 'visible' && navigator.onLine
/** Gentle checks for ten minutes at most, and only while the chat is on screen. */
function wait(app: App, step = 0) {
  clearTimeout(app.timer)
  const left = app.state.since + limit - Date.now()
  const pause = pauses[Math.min(step, pauses.length - 1)] * 1000
  app.timer = setTimeout(
    async () => {
      const over = Date.now() >= app.state.since + limit
      let found: Toolkit | undefined
      if (visible()) found = await check(app)
      else if (over) return // Coming back finishes this.
      if (!unfinished(app)) return
      if (over) expire(app, found)
      else wait(app, step + 1)
    },
    Math.max(0, Math.min(pause, left)),
  )
}
function expire(app: App, found?: Toolkit) {
  if (app.state.phase !== 'waiting') return
  const { since, by } = app.state
  change(app, stuck(found) ?? { phase: 'expired', since, by })
}
const rest = (ms: number) => new Promise((done) => setTimeout(done, ms))
async function comeBack(app: App) {
  if (app.returning || !visible()) return
  const { phase, since } = app.state
  const recent = unfinished(app) || (phase === 'expired' && Date.now() < since + 2 * limit)
  if (!recent && !app.managed) return
  app.returning = true
  app.managed = false
  try {
    // Composio can need a moment to notice a finished sign-in.
    for (const pause of phase === 'waiting' ? [0, 1500, 3000] : [0]) {
      await rest(pause)
      if (!visible()) return
      const found = await check(app)
      if (app.state.phase !== 'waiting' || app.state.since !== since) return
      if (Date.now() >= since + limit) return expire(app, found)
      if (pause !== 3000 || !found) continue
      const blocked = stuck(found)
      if (blocked) {
        clearTimeout(app.timer)
        change(app, blocked)
      } else if (app.tab?.closed) {
        // Closed without finishing. The checks go on quietly, because some
        // sign-in pages only look closed from here.
        app.tab = undefined
        change(app, { ...app.state, phase: 'cancelled' })
      }
    }
  } finally {
    app.returning = false
  }
}
/** The owner may change this app in Connect apps. Look once that is closed. */
let watching: ReturnType<typeof setInterval> | undefined
function manageThen(app: App, onManage: (slug: string) => void) {
  app.managed = true
  clearInterval(watching)
  let shown = false
  let turns = 0
  watching = setInterval(() => {
    const now = !!document.querySelector('dialog[open],[role="dialog"]:not([data-closed])')
    shown ||= now
    // Not seen within three seconds: it was opened and closed very quickly.
    if (shown ? now : ++turns < 10) return
    clearInterval(watching)
    app.managed = true
    void comeBack(app)
  }, 300)
  onManage(app.slug)
}
let listening = false
function listen() {
  if (listening) return
  listening = true
  const back = () => apps.forEach((app) => void comeBack(app))
  addEventListener('focus', back)
  addEventListener('pageshow', back)
  addEventListener('online', back)
  document.addEventListener('visibilitychange', back)
  // An app update asks this way before it reloads the page. Let the sign-in
  // open first. A reload by the owner is never held up.
  addEventListener('beforeunload', (event) => {
    if (!event.isTrusted && [...apps.values()].some((app) => app.state.phase === 'opening')) event.preventDefault()
  })
}

/** The bot that asked carries on. The server checks the connection itself. */
async function tell(messageId: string) {
  if (told.has(messageId) && told.get(messageId)!.step !== 'failed') return
  told.set(messageId, { step: 'sending' })
  emit()
  let result: Told = { step: 'failed' }
  for (const pause of [0, 2000]) {
    await rest(pause)
    try {
      // Pressing twice is safe: the server answers a repeat without a new reply.
      await post('/api/action', { type: 'appConnected', messageId })
      result = { step: 'done' }
      break
    } catch (error) {
      const note = failure(error)
      // Nobody is waiting for this one any more.
      result = { step: /no longer available/i.test(note) ? 'done' : 'failed', note }
      if (result.step === 'done') break
    }
  }
  told.set(messageId, result)
  emit()
  return result.step === 'done'
}

// ---- Card ----
export type ConnectCardProps = {
  slug: string
  messageId: string
  botName: string
  /** The server's own mark that this request is finished: `m.connected`. */
  connected?: boolean
  disabled?: boolean
  /** Open the Vault box for the Composio project key. */
  onNeedsKey: () => void
  /** Open Connect apps at this app. */
  onManage: (slug: string) => void
}
type Look = { text: string; pill: string; label?: string; act?: () => void; quiet?: boolean; busy?: boolean; vault?: boolean }

export function ConnectCard(props: ConnectCardProps) {
  return __BRANDED__ ? <Card {...props} /> : null
}

function Card({ slug, messageId, botName, connected, disabled, onNeedsKey, onManage }: ConnectCardProps) {
  useStore()
  const live = useOnline()
  const app = open(slug)
  const { state } = app
  const { phase } = state

  useLayoutEffect(() => {
    rank()
    // The card is still in the page while it is being removed.
    return () => queueMicrotask(rank)
  }, [slug, messageId])
  const before = useRef(connected)
  useLayoutEffect(() => {
    const app = open(slug)
    const { phase } = app.state
    // Finished while this card was on screen, perhaps on another device.
    // The mark for our own hand-over arrives late and says nothing new.
    const now = connected && !before.current && !told.has(messageId)
    before.current = connected
    if (!connected || phase === 'connected' || phase === 'opening') return
    // An older mark says the app was connected, unless this page knows better.
    if (now || (!app.checked && (phase === 'ready' || phase === 'key'))) finish(app)
  }, [slug, messageId, connected])
  useEffect(() => {
    const app = open(slug)
    listen()
    findName(slug)
    if (!configured) void lookForKey()
    // Signing in when the page was reloaded. The owner already tapped, so look now.
    if (app.state.phase === 'waiting' && !app.timer && !app.checking) {
      const { since } = app.state
      void check(app).then((found) => {
        if (app.state.phase !== 'waiting' || app.state.since !== since) return
        if (Date.now() >= since + limit) expire(app, found)
        else wait(app)
      })
    }
  }, [slug])
  // The key is saved in the Vault box, outside this card. Notice it by itself.
  useEffect(() => {
    if (phase !== 'key') return
    const timer = setInterval(() => {
      if (visible()) void lookForKey()
    }, 3000)
    return () => clearInterval(timer)
  }, [phase])

  const name = names.get(slug) ?? plain(slug)
  const report = told.get(messageId)
  const latest = newest.get(slug) ?? messageId
  const start = () => void connect(app, latest, name)
  const manage = () => manageThen(app, onManage)
  const look = ((): Look => {
    if (phase === 'connected') {
      const text =
        report?.note ??
        (state.free ? 'Ready · No sign-in needed' : state.one ? 'Connected · 1 account' : 'Connected')
      return connected || latest !== messageId || (report && report.step !== 'failed')
        ? { text, pill: 'Manage', label: 'Manage ' + name, act: manage, quiet: true }
        : {
            text,
            pill: 'Continue',
            label: 'Continue with ' + botName,
            // Refused: the app may have been disconnected since. Show what is true.
            act: () =>
              void tell(messageId).then((ok) => {
                if (ok === false) void check(app)
              }),
          }
    }
    if (!live) return { text: 'You’re offline', pill: phase === 'waiting' ? 'Reopen' : 'Connect', quiet: true }
    switch (phase) {
      case 'opening':
        return { text: 'Opening sign-in…', pill: 'Connect', busy: true }
      case 'waiting':
        return state.blocked
          ? { text: 'Your sign-in page is ready', pill: 'Open', label: 'Open ' + name + ' sign-in', act: start }
          : {
              text: 'Finish signing in, then come back',
              pill: 'Reopen',
              label: 'Reopen ' + name + ' sign-in',
              act: start,
              quiet: true,
            }
      case 'expired':
        return { text: 'Sign-in ran out of time', pill: 'Connect', label: 'Connect ' + name, act: start }
      case 'renew':
        return { text: 'Needs a new sign-in', pill: 'Connect', label: 'Connect ' + name, act: start }
      case 'cancelled':
        return { text: 'Sign-in wasn’t finished', pill: 'Connect', label: 'Connect ' + name, act: start }
      case 'failed':
        return state.badKey
          ? {
              text: state.note!,
              pill: 'Check key',
              vault: true,
              act: () => {
                change(app, { phase: 'ready', since: 0 })
                onNeedsKey()
              },
            }
          : { text: state.note ?? 'Something went wrong', pill: 'Try again', label: 'Try again with ' + name, act: start }
      case 'unavailable':
        return {
          text: state.note!,
          pill: 'Manage',
          label: 'Manage ' + name,
          act: manage,
          quiet: true,
        }
      case 'key':
        return { text: 'Add your Composio key first', pill: 'Add key', vault: true, label: 'Add key for Composio', act: onNeedsKey }
      default:
        return { text: botName + ' needs this app', pill: 'Connect', label: 'Connect ' + name, act: start }
    }
  })()
  const still = disabled || look.busy || !look.act
  return (
    <div
      className="connect-card"
      role="group"
      aria-label={name + ' connection'}
      data-app={slug}
      data-message={messageId}
      data-phase={phase}
      // Until our own server says whether a key is saved, show no button that
      // would change a moment later.
      data-unsure={(phase === 'ready' && configured === undefined) || undefined}
    >
      <AppTile slug={slug} />
      <span className="cc-words">
        <b dir="auto">{name}</b>
        <small role="status">{look.text}</small>
      </span>
      <button
        type="button"
        className={'cc-pill' + (look.quiet ? ' quiet' : '')}
        // Not "disabled", which would drop keyboard focus halfway through.
        aria-disabled={still || undefined}
        aria-label={look.label}
        onClick={() => {
          if (!still) look.act?.()
        }}
      >
        <span>
          {look.vault && <Key size={14} aria-hidden="true" />}
          {look.pill}
        </span>
        {look.busy && <LoaderCircle size={16} className="spin" aria-hidden="true" />}
      </button>
    </div>
  )
}
