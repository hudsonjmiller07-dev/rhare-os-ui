import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import { ArrowUpRight, RefreshCw } from 'lucide-react'
import { type Model, type Snapshot, names, request } from './client'
import { ProviderLogo } from './marks'
import './plan-usage.css'

declare const __BRANDED__: boolean

export type Window = { label: string; usedPercent: number; windowMinutes?: number; resetsAt?: number }
type Reading = { checkedAt?: number; windows: Window[] }
type Props = { state: Snapshot; connect: (id?: Model) => void }
const order: Model[] = ['chatgpt', 'claude', 'gemini', 'grok']
const links = {
  claude: 'https://claude.ai/settings/usage',
  chatgpt: 'https://chatgpt.com/codex/settings/usage',
  gemini: 'https://antigravity.google/docs/cli/commands/usage/',
  grok: 'https://grok.com/dashboard/usage',
}
const time = new Intl.DateTimeFormat(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' })
const precise = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })
const percent = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 })
export function title(id: Model, row: Window) {
  if (row.windowMinutes === 300) return id === 'claude' ? 'Current session · 5 hr' : '5-hour limit'
  if (row.label === 'Weekly') return id === 'claude' ? 'Weekly · All models' : 'Weekly limit'
  if (row.label === 'Monthly') return 'Monthly limit'
  return row.label
}
export function reset(row: Window, now: number) {
  if (!row.resetsAt) return ''
  const min = Math.ceil((row.resetsAt - now) / 60000)
  if (min <= 0) return 'Checking reset…'
  if (row.windowMinutes === 300 || (min <= 300 && row.windowMinutes !== 10080)) {
    const hours = Math.floor(min / 60),
      minutes = min % 60
    return 'Resets in ' + [hours && hours + ' hr', minutes && minutes + ' min'].filter(Boolean).join(' ')
  }
  return 'Resets ' + (row.label === 'Monthly' || min > 10080 ? precise : time).format(row.resetsAt)
}
/** From here on a plan is shown in the warning color. */
export const nearlyFull = 90
export function amount(value: number) {
  return value > 0 && value < 0.1 ? '<0.1' : value < 100 && value > 99.9 ? '>99.9' : percent.format(value)
}
function Meter({ id, row, now }: { id: Model; row: Window; now: number }) {
  const label = title(id, row)
  const value = row.usedPercent
  const number = amount(value)
  return (
    <div className="pu-meter" data-full={value >= nearlyFull || undefined}>
      <div className="pu-line">
        <span>{label}</span>
        <span className="pu-number">{number}% used</span>
      </div>
      <div
        className="pu-track"
        role="progressbar"
        aria-label={names[id] + ' ' + label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={value}
        aria-valuetext={number + '% used'}
      >
        <span style={{ width: value + '%' }} />
      </div>
      {row.resetsAt && (
        <time title={precise.format(row.resetsAt)} dateTime={new Date(row.resetsAt).toISOString()}>
          {reset(row, now)}
        </time>
      )}
    </div>
  )
}

// One reading for each plan, shared by everything that shows it. Every read
// counts against the plan itself, so a second view never asks again early.
const pause = 180000
type Shown = { data?: Reading; busy: boolean; offline: boolean; offset: number }
const nothing: Shown = { busy: true, offline: false, offset: 0 }
const stores = new Map<Model, ReturnType<typeof createStore>>()
function createStore(id: Model) {
  const views = new Set<() => void>()
  const stop = new AbortController()
  let shown = nothing
  let timer: ReturnType<typeof setTimeout>
  let csrf: string
  let held: boolean | undefined
  let active = false
  let due = 0
  const show = (next: Partial<Shown>) => {
    shown = { ...shown, ...next }
    views.forEach((view) => view())
  }
  async function load(manual = false) {
    if (stop.signal.aborted || active || document.hidden) return
    clearTimeout(timer)
    active = true
    show({ busy: true })
    let delay = pause
    try {
      const next = await request<Reading & { serverNow: number }>(
        '/api/subscriptions/usage',
        { provider: id, refresh: manual },
        csrf,
        AbortSignal.any([stop.signal, AbortSignal.timeout(16000)]),
      )
      if (stop.signal.aborted) return
      // The phone and the worker can have different clocks.
      const current = next.serverNow
      const windows = next.windows.filter((row) => !row.resetsAt || row.resetsAt > current)
      show({ data: { ...next, windows }, offline: false, offset: current - Date.now() })
      // Refresh after the nearest reset or the next cache expiry.
      delay = Math.max(
        1000,
        Math.min(
          pause,
          next.checkedAt ? next.checkedAt + pause - current : 30000,
          ...windows.map((row) => (row.resetsAt ? row.resetsAt - current + 1000 : Infinity)),
        ),
      )
    } catch {
      if (stop.signal.aborted) return
      show({ data: { windows: [] }, offline: true })
    } finally {
      active = false
      if (!stop.signal.aborted) {
        due = Date.now() + delay
        show({ busy: false })
        timer = setTimeout(() => void load(), delay)
      }
    }
  }
  const look = () => {
    if (shown.offline || Date.now() >= due) void load()
  }
  document.addEventListener('visibilitychange', look)
  return {
    shown: () => shown,
    load,
    watch(view: () => void) {
      views.add(view)
      return () => {
        views.delete(view)
        // Nothing stays behind for another sign-in of the same plan.
        queueMicrotask(() => {
          if (views.size || stop.signal.aborted) return
          stop.abort()
          clearTimeout(timer)
          document.removeEventListener('visibilitychange', look)
          stores.delete(id)
        })
      }
    },
    open(token: string, hold: boolean) {
      csrf = token
      const changed = held !== undefined && held !== hold
      held = hold
      if (changed) void load()
      else look()
    },
  }
}
function storeFor(id: Model) {
  let store = stores.get(id)
  if (!store) stores.set(id, (store = createStore(id)))
  return store
}
export function usePlan(id: Model, state: Snapshot) {
  const watch = useCallback((view: () => void) => storeFor(id).watch(view), [id])
  const shown = useSyncExternalStore(watch, () => stores.get(id)?.shown() ?? nothing)
  const [local, tick] = useState(Date.now)
  const held = !!state.providers[id]?.quotaHold
  const csrf = state.csrf
  useEffect(() => storeFor(id).open(csrf, held), [id, csrf, held])
  useEffect(() => {
    const clock = setInterval(() => {
      if (!document.hidden) tick(Date.now())
    }, 15000)
    return () => clearInterval(clock)
  }, [])
  const now = Math.max(local, shown.data?.checkedAt ? shown.data.checkedAt - shown.offset : 0) + shown.offset
  return {
    ...shown,
    held,
    now,
    windows: shown.data?.windows.filter((row) => !row.resetsAt || row.resetsAt > now),
    refresh: () => void storeFor(id).load(true),
  }
}
/** Plans the owner has connected, in the usual order. */
export const connectedPlans = (state: Pick<Snapshot, 'providers' | 'planUsage'>) =>
  state.planUsage ? order.filter((id) => state.providers[id]?.ready) : []

function Plan({ id, state, connect }: Props & { id: Model }) {
  const { data, busy, offline, held, now, windows, refresh } = usePlan(id, state)
  const name = names[id]
  const usageLink = id === 'gemini' ? 'Gemini usage help' : 'View ' + name + ' usage'
  return (
    <section className="pu-plan" aria-label={name + ' usage'}>
      <div className="pu-top">
        <ProviderLogo id={id} size={19} />
        <h3 tabIndex={-1}>{__BRANDED__ ? name : name + ' usage'}</h3>
        <a
          href={links[id]}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={usageLink}
          title={usageLink}
        >
          <ArrowUpRight size={16} />
        </a>
        <button
          type="button"
          disabled={busy}
          aria-label={'Refresh ' + name + ' usage'}
          title={data?.checkedAt ? 'Checked ' + precise.format(data.checkedAt) : 'Refresh usage'}
          onClick={refresh}
        >
          <RefreshCw size={15} className={busy ? 'pu-spin' : ''} />
        </button>
      </div>
      <div aria-live="polite" aria-busy={busy}>
        {windows?.length ? (
          windows.map((row, i) => <Meter key={row.label + i} row={row} id={id} now={now} />)
        ) : (
          <div className="pu-empty">
            {busy
              ? 'Checking usage…'
              : offline
                ? 'Couldn’t check usage. Try again.'
                : name + ' didn’t report a usage limit.'}
          </div>
        )}
      </div>
      {held && (
        <button className="pu-hold" type="button" onClick={() => connect(id)}>
          Usage hold · Manage
        </button>
      )}
    </section>
  )
}
export function PlanUsage({ state, connect }: Props) {
  const active = connectedPlans(state)
  if (!active.length) return null
  // One card for each subscription, or one for all in the original look.
  if (__BRANDED__)
    return (
      <div className="rp-section pu-section">
        {active.map((id) => (
          <div key={id} className="rp-card">
            <Plan id={id} state={state} connect={connect} />
          </div>
        ))}
      </div>
    )
  return (
    <div className="rp-section pu-section">
      <div className="rp-card">
        {active.map((id) => (
          <Plan key={id} id={id} state={state} connect={connect} />
        ))}
      </div>
    </div>
  )
}
