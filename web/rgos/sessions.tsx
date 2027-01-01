import { useEffect, useRef, useState } from 'react'
import { LogOut, Monitor, RefreshCw, Smartphone, Tablet } from 'lucide-react'
import { request } from './client'
import { Panel } from './panels'
import './sessions.css'

type Session = {
  id: string
  label: string
  current: boolean
  createdAt: number
  lastSeenAt: number
  expiresAt: number
}

const precise = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'medium' })
const short = new Intl.DateTimeFormat(undefined, {
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
})

function lastSeen(at: number, now: number) {
  const minutes = Math.floor((now - at) / 60000)
  if (minutes < 1) return 'just now'
  if (minutes < 60) return minutes + ' min ago'
  if (minutes < 1440) return Math.floor(minutes / 60) + ' hr ago'
  return short.format(at)
}

function Stamp({ at, text }: { at: number; text?: string }) {
  const exact = precise.format(at)
  return (
    <time dateTime={new Date(at).toISOString()} title={exact} aria-label={exact}>
      {text ?? short.format(at)}
    </time>
  )
}

function Device({ item, now }: { item: Session; now: number }) {
  const Icon = /iPad|tablet/i.test(item.label)
    ? Tablet
    : /iPhone|Android|phone/i.test(item.label)
      ? Smartphone
      : Monitor
  return (
    <>
      <span className={'sd-icon' + (item.current ? ' sd-here' : '')}>
        <Icon aria-hidden size={17} />
      </span>
      <div className="rp-grow">
        <div className="sd-name">
          <strong>{item.label}</strong>
          {item.current && <span className="sd-tag">This device</span>}
        </div>
        <span className="rp-detail">
          Last active <Stamp at={item.lastSeenAt} text={lastSeen(item.lastSeenAt, now)} />
        </span>
        <span className="rp-detail">
          Signed in <Stamp at={item.createdAt} />
        </span>
        <span className="rp-detail">
          Expires <Stamp at={item.expiresAt} />
        </span>
      </div>
    </>
  )
}

function count(n: number) {
  return n + (n === 1 ? ' device' : ' devices')
}

export function SignedInDevices({ csrf }: { csrf: string }) {
  const [devices, show] = useState<Session[]>([])
  const [review, select] = useState<Session[]>()
  const [busy, wait] = useState(true)
  const [revision, refresh] = useState(0)
  const [note, report] = useState('')
  const [error, warn] = useState('')
  const [now, tick] = useState(Date.now)
  const heading = useRef<HTMLHeadingElement>(null)
  const opener = useRef<HTMLButtonElement>(null)
  const sending = useRef(false)

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    async function load() {
      if (signal.aborted) return
      try {
        const { sessions } = await request<{ sessions: Session[] }>(
          '/api/sessions',
          undefined,
          undefined,
          AbortSignal.any([signal, AbortSignal.timeout(12000)]),
        )
        if (signal.aborted) return
        // Never offer sign-out from a partial or ambiguous response.
        if (
          sessions.filter((item) => item.current === true).length !== 1 ||
          new Set(sessions.map((item) => item.id)).size !== sessions.length ||
          !sessions.every(
            (item) =>
              typeof item.current === 'boolean' &&
              typeof item.id === 'string' &&
              item.id &&
              typeof item.label === 'string' &&
              item.label &&
              [item.createdAt, item.lastSeenAt, item.expiresAt].every(
                (at) => Number.isSafeInteger(at) && Math.abs(at) <= 8.64e15,
              ),
          )
        )
          throw Error()
        show(
          sessions
            .slice()
            .sort((a, b) => Number(b.current) - Number(a.current) || b.lastSeenAt - a.lastSeenAt),
        )
        tick(Date.now())
      } catch {
        if (signal.aborted) return
        show([])
        warn('Couldn’t load signed-in devices. Check your connection and refresh devices.')
      } finally {
        if (!signal.aborted) wait(false)
      }
    }
    void Promise.resolve().then(load)
    const clock = setInterval(() => tick(Date.now()), 60000)
    return () => {
      controller.abort()
      clearInterval(clock)
    }
  }, [revision])

  function reload(message = '', problem = '') {
    report(message)
    warn(problem)
    wait(true)
    refresh((v) => v + 1)
  }
  function begin(button: HTMLButtonElement, items: Session[]) {
    if (busy) return
    opener.current = button
    report('')
    warn('')
    // A device that joins during review must never be signed out by this decision.
    select(items)
  }
  function cancel() {
    select(undefined)
    requestAnimationFrame(() => opener.current?.focus({ preventScroll: true }))
  }
  async function signOut() {
    if (!review || busy || sending.current) return
    sending.current = true
    wait(true)
    try {
      const { removed } = await request<{ removed: number }>(
        '/api/sessions/revoke',
        { ids: review.map((item) => item.id), confirmed: true },
        csrf,
        AbortSignal.timeout(12000),
      )
      if (removed !== review.length) throw Error()
      reload('Signed out ' + count(removed) + '.')
    } catch {
      reload('', 'Couldn’t confirm sign-out. Check the updated list before trying again.')
    } finally {
      sending.current = false
      select(undefined)
      requestAnimationFrame(() => heading.current?.focus())
    }
  }

  const others = devices.filter((item) => !item.current)
  return (
    <section
      className="rp-section sd-section"
      aria-label="Signed-in devices"
      data-setting="Signed-in devices"
    >
      <h3 ref={heading} tabIndex={-1}>
        Signed-in devices
      </h3>
      <div className="rp-card">
        <div className="rp-row sd-toolbar">
          <span className="rp-grow rp-detail">
            {busy && !review
              ? 'Checking devices…'
              : devices.length
                ? 'One entry per browser login'
                : 'Devices unavailable'}
          </span>
          <button
            type="button"
            className="icon"
            title="Refresh devices"
            aria-label="Refresh devices"
            disabled={busy}
            onClick={() => reload()}
          >
            <RefreshCw aria-hidden size={16} className={busy && !review ? 'sd-spin' : ''} />
          </button>
        </div>
        {note && (
          <div className="rp-row sd-success" role="status">
            {note}
          </div>
        )}
        {error && (
          <div className="rp-row">
            <span role="alert">{error}</span>
          </div>
        )}
        {devices.map((item) => (
          <div className="rp-row sd-device" key={item.id}>
            <Device item={item} now={now} />
            {!item.current && (
              <button
                type="button"
                className="sd-out"
                aria-haspopup="dialog"
                disabled={busy}
                aria-label={'Sign out ' + item.label}
                onClick={(e) => begin(e.currentTarget, [item])}
              >
                Sign out
              </button>
            )}
          </div>
        ))}
        {!!others.length && (
          <button
            type="button"
            className="rp-row sd-out"
            aria-haspopup="dialog"
            disabled={busy}
            onClick={(e) => begin(e.currentTarget, others)}
          >
            <LogOut size={16} aria-hidden /> Sign out all other devices
          </button>
        )}
      </div>
      <p className="rp-tip">
        If your owner key was exposed, rotate it on the host to prevent another sign-in.
      </p>
      {review && (
        <Panel
          title={'Sign out ' + count(review.length) + '?'}
          close={cancel}
          locked={busy}
          description="You’ll stay signed in on this device."
        >
          <div className="rp-card">
            {review.map((item) => (
              <div className="rp-row sd-device" key={item.id}>
                <Device item={item} now={now} />
              </div>
            ))}
          </div>
          <p className="rp-detail sd-warning">
            These logins will lose unsent drafts and stop receiving push alerts. Signing out can’t erase
            copies already saved on a device.
          </p>
          <div className="sd-confirm">
            <button type="button" className="pill" disabled={busy} onClick={cancel}>
              Cancel
            </button>
            <button type="button" className="pill danger" disabled={busy} onClick={signOut}>
              {busy ? 'Signing out…' : 'Confirm sign out'}
            </button>
          </div>
        </Panel>
      )}
    </section>
  )
}
