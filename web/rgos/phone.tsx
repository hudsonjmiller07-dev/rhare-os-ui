import { memo, useEffect, useRef, useState } from 'react'
import { Check, ChevronRight, Copy, MonitorSmartphone, ShieldCheck, Smartphone } from 'lucide-react'
import qrcode from 'qrcode-generator'
import { failure, request, type Snapshot } from './client'
import './phone.css'

const notes = {
  login: 'Sign in to Tailscale on your Mac and iPhone. Choose the same private network on both devices.',
  offline: 'Connect this Mac to Tailscale. If your network needs device approval, complete that first.',
  missing: 'Install Tailscale on both devices, then sign in to the same private network.',
  https: 'Review the public certificate notice and enable HTTPS in Tailscale’s DNS settings to continue.',
  dns: 'Check MagicDNS in Tailscale and make sure the Mac has its own device name.',
  busy: 'This Mac already has a Tailscale Serve configuration. RGOS left it unchanged. Use a separate host or the manual setup.',
  unavailable:
    'Couldn’t check Tailscale. Make sure the app and its command line tool are running on this Mac.',
  off: 'Sharing is off. You can start again when you’re ready.',
  starting: 'Checking the private HTTPS link…',
}
type Status = {
  state: keyof typeof notes | 'ready' | 'paired' | 'pairing'
  origin?: string
  approved?: boolean
  expires?: number
}
const Scan = memo(function Scan({ origin }: { origin: string }) {
  const qr = qrcode(0, 'M')
  qr.addData(origin)
  qr.make()
  const n = qr.getModuleCount()
  let path = ''
  for (let i = 0; i < n; i++)
    for (let j = 0; j < n; j++) if (qr.isDark(i, j)) path += 'M' + j + ' ' + i + 'h1v1h-1z'
  return (
    <svg
      className="ph-qr"
      role="img"
      aria-label="Scan to open RGOS on your iPhone"
      viewBox={[-4, -4, n + 8, n + 8].join(' ')}
      shapeRendering="crispEdges"
    >
      <path fill="black" d={path} />
    </svg>
  )
})

export function PhoneSettings({ state }: { state: Snapshot }) {
  const [result, show] = useState<Status>()
  const [working, busy] = useState('')
  const [error, warn] = useState('')
  const [code, enter] = useState('')
  const [approved, setApproved] = useState(false)
  const [copied, setCopied] = useState(false)
  const panel = useRef<HTMLDivElement>(null)
  const serial = useRef(0)
  const active = result?.state === 'pairing' || result?.state === 'paired'
  const origin = result?.origin
  const refresh = async (action = 'check', quiet = false) => {
    const n = ++serial.current
    if (!quiet) {
      busy(action)
      warn('')
    }
    try {
      const next = await request<Status>(
        '/api/phone',
        {
          action,
          ...(action === 'start' ? { confirmed: true, origin } : action === 'approve' ? { code } : {}),
        },
        state.csrf,
      )
      if (n !== serial.current) return
      if (approved && !next.approved) enter('')
      setApproved(!!next.approved)
      if (next.state !== 'pairing' || action === 'start') {
        setApproved(false)
        enter('')
      }
      if (next.origin !== origin) setCopied(false)
      show(next)
      if (!quiet || next.state !== result?.state) warn('')
      if (!quiet && action !== 'approve')
        requestAnimationFrame(() => panel.current?.scrollIntoView({ block: 'nearest' }))
    } catch (e) {
      if (serial.current === n) warn(failure(e))
    } finally {
      if (n === serial.current && !quiet) busy('')
    }
  }
  const checkRef = useRef(refresh)
  useEffect(() => {
    checkRef.current = refresh
  })
  useEffect(() => {
    if (working || (!active && result?.state !== 'starting')) return
    let disposed = false
    const delay = result?.state === 'paired' ? 4500 : 1500
    let timer = window.setTimeout(check, delay)
    async function check() {
      await checkRef.current('check', true)
      if (!disposed) timer = window.setTimeout(check, delay)
    }
    return () => {
      disposed = true
      clearTimeout(timer)
    }
  }, [active, working, result?.state])
  if (!result && !working)
    return (
      <>
        <button className="rp-row" type="button" onClick={() => void refresh()}>
          <Smartphone size={17} />
          <span className="rp-grow">{state.sharing ? 'Manage iPhone' : 'Set up iPhone'}</span>
          <ChevronRight size={15} />
        </button>
        {error && (
          <p className="rp-row" role="alert">
            {error}
          </p>
        )}
      </>
    )
  return (
    <div ref={panel} className="ph-setup">
      {result?.state === 'ready' && origin && (
        <>
          <strong>
            <ShieldCheck size={17} />
            Private access
          </strong>
          <p className="rp-detail">
            Tailscale can open the pairing screen to devices on your network. The certificate’s device name
            appears in public logs. Web Push uses this address as its contact.
          </p>
          <div className="ph-address">{origin}</div>
          <p className="rp-detail">
            Only approve your own phone. Approval gives it access to your chats, files, connected apps and
            bots for up to seven days while RGOS runs.
          </p>
          <button className="pill primary" disabled={!!working} onClick={() => void refresh('start')}>
            {working === 'start' ? 'Verifying HTTPS…' : 'Start private access'}
          </button>
        </>
      )}
      {active && origin && (
        <>
          {result.state === 'paired' ? (
            <>
              <strong>
                <Check className="ph-check" size={17} />
                iPhone connected
              </strong>
              <p className="rp-detail">
                Keep RGOS running on this Mac. Access ends when sharing stops, RGOS quits or the session
                expires{result.expires ? ' on ' + new Date(result.expires).toLocaleDateString() : ''}.
              </p>
              <p className="rp-detail">
                For alerts, open RGOS from your iPhone Home Screen and turn on Task alerts in Settings.
              </p>
            </>
          ) : (
            <>
              <div className="ph-scan">
                <Scan origin={origin} />
                <div>
                  <strong>Scan with your iPhone</strong>
                  <p className="rp-detail">
                    Open the link in Safari. Tap Share, then Add to Home Screen. Open RGOS from the icon and
                    request a pairing code.
                  </p>
                </div>
              </div>
              <button
                className="ph-address"
                type="button"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(origin)
                    setCopied(true)
                  } catch {
                    warn('Select and copy this address manually.')
                  }
                }}
              >
                <span>{origin}</span>
                {copied ? <Check size={15} /> : <Copy size={15} />}
              </button>
              <label htmlFor="phone-code">Enter the code from your iPhone</label>
              <form
                onSubmit={(e) => {
                  e.preventDefault()
                  if (code.length === 6 && !working && !approved) void refresh('approve')
                }}
              >
                <input
                  id="phone-code"
                  aria-label="Pairing code"
                  autoComplete="off"
                  inputMode="numeric"
                  maxLength={6}
                  placeholder="000000"
                  value={code}
                  onChange={(e) => {
                    enter(e.target.value.replace(/\D/g, ''))
                    warn('')
                  }}
                  disabled={!!working || approved}
                />
                <button
                  type="submit"
                  className="pill primary"
                  disabled={!!working || approved || code.length !== 6}
                >
                  Approve iPhone
                </button>
              </form>
              <p className="rp-detail" role="status">
                {approved
                  ? 'Approved. Keep RGOS open on your iPhone.'
                  : 'Only approve your phone. Unpaired links close after five minutes.'}
              </p>
            </>
          )}
          <button className="pill danger" disabled={!!working} onClick={() => void refresh('stop')}>
            Stop sharing
          </button>
        </>
      )}
      {result && result.state in notes && (
        <>
          <strong>
            <MonitorSmartphone size={17} />
            Connect with Tailscale
          </strong>
          <p className="rp-detail">{notes[result.state as keyof typeof notes]}</p>
          {result.state !== 'starting' && (
            <div className="ph-actions">
              <button className="pill" disabled={!!working} onClick={() => void refresh()}>
                {working ? 'Checking…' : 'Check again'}
              </button>
              {result.state !== 'off' && (
                <a
                  href={
                    result.state === 'https'
                      ? 'https://tailscale.com/docs/how-to/set-up-https-certificates'
                      : 'https://tailscale.com/download'
                  }
                  rel="noreferrer"
                  target="_blank"
                >
                  {result.state === 'https' ? 'About HTTPS' : 'Get Tailscale'}
                </a>
              )}
            </div>
          )}
        </>
      )}
      {!result && (
        <p className="rp-detail" role="status">
          Checking this Mac…
        </p>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  )
}

type Ticket = { ticket: string; code: string; expiresIn: number }
export default function PairDevice({ refresh }: { refresh: () => Promise<void> }) {
  const [ticket, setTicket] = useState<Ticket>()
  const [error, warn] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (!ticket) return
    let current = true
    let timer: number
    const deadline = Date.now() + ticket.expiresIn
    async function poll() {
      if (!current) return
      try {
        const { ok } = await request<{ ok: boolean }>('/api/pair', { action: 'poll', ticket: ticket?.ticket })
        if (!current) return
        if (ok) {
          setTicket(undefined)
          await refresh()
          return
        }
        if (Date.now() >= deadline) throw Error('Code expired. Request a new code.')
        timer = window.setTimeout(poll, 1300)
      } catch (e) {
        if (current) {
          setTicket(undefined)
          warn(failure(e))
        }
      }
    }
    timer = window.setTimeout(poll, 800)
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [ticket, refresh])
  async function ask() {
    setBusy(true)
    warn('')
    try {
      setTicket(await request<Ticket>('/api/pair', { action: 'request' }))
    } catch (e) {
      warn(failure(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <main className="welcome ph-screen">
      <div className="signin">
        <div className="ph-icon">
          <MonitorSmartphone size={31} strokeWidth={1.65} />
        </div>
        <div>
          <h1>{ticket ? 'Approve on your Mac' : 'Pair with RGOS'}</h1>
          <p>
            {ticket
              ? 'Enter this code in Settings under Install on iPhone. Keep this screen open.'
              : 'In Safari, tap Share and Add to Home Screen. Open RGOS from its icon before requesting your code.'}
          </p>
        </div>
        {ticket ? (
          <>
            <output aria-label="Pairing code" className="ph-code">
              {ticket.code}
            </output>
            <span className="rp-detail">Waiting for approval…</span>
          </>
        ) : (
          <button className="pill primary" disabled={busy} onClick={() => void ask()}>
            Request pairing code
          </button>
        )}
        {error && <p role="alert">{error}</p>}
      </div>
    </main>
  )
}
