import { useState, useEffect, type ReactNode } from 'react'
import { ChevronRight, CircleCheck, CircleDashed, CircleAlert, LockKeyhole, RefreshCw } from 'lucide-react'
import { models, names, type Snapshot } from './client'
import { ProviderLogo } from './marks'
import { Panel } from './panels'
import { Recognition } from './voice-input'
import './readiness.css'

const paths = ['computer/setup', 'integrations', 'team-tasks', 'visuals', 'ocr'] as const
type Path = (typeof paths)[number]
type Flag = true | false | null | undefined
type Scan = {
  configured?: boolean
  available?: boolean
  mode?: string
  image?: boolean
}
type Results = Partial<Record<Path, Scan | null>>
type Target = 'Connections' | 'Bots' | 'Permissions' | 'Usage' | 'Phone'
type Props = { state: Snapshot; close: () => void; go: (tab: Target) => void }
const bool = (value: unknown) => (typeof value === 'boolean' ? value : undefined)
function project(path: Path, value: Record<string, unknown>): Scan | null {
  // Never copy identifiers, secrets, server diagnostics or workspace names into the report.
  if (path === 'team-tasks') {
    const mode = value.mode
    return mode === 'local' || mode === 'unavailable' ? { mode } : null
  }
  if (path === 'visuals') return Array.isArray(value.styles) ? { image: value.styles.length > 0 } : null
  if (path === 'ocr')
    return typeof value.available === 'boolean' ? { available: value.available } : null
  const configured = bool(value.configured)
  if (configured === undefined) return null
  return {
    configured,
  }
}
async function read(path: Path, signal: AbortSignal) {
  const response = await fetch('/api/' + path, {
    cache: 'no-store',
    redirect: 'error',
    mode: 'same-origin',
    signal,
  })
  if (!response.ok) return null
  return project(path, await response.json())
}
function Line({
  title,
  value,
  tone = 'quiet',
  children,
  logo,
}: {
  title: string
  value: string
  tone?: 'quiet' | 'good' | 'warning'
  children?: ReactNode
  logo?: ReactNode
}) {
  const Icon = tone === 'good' ? CircleCheck : tone === 'warning' ? CircleAlert : CircleDashed
  return (
    <div className="rd-line">
      {logo || <Icon size={16} aria-hidden className={'rd-' + tone} />}
      <div>
        <div className="rd-name">
          <strong>{title}</strong>
          <span className={'rd-' + tone}>{value}</span>
        </div>
        {children && <p>{children}</p>}
      </div>
    </div>
  )
}
function Item({
  title,
  present,
  on = 'Configured',
  off = 'Not set up',
  children,
}: {
  title: string
  present: Flag
  on?: string
  off?: string
  children?: ReactNode
}) {
  const text = present === undefined ? 'Checking…' : present === null ? 'Unknown' : present ? on : off
  return (
    <Line title={title} value={text} tone={present ? 'good' : 'quiet'}>
      {children}
    </Line>
  )
}
function Group({ name, children }: { name: string; children: ReactNode }) {
  return (
    <section className="rd-group" aria-label={name}>
      <h3>{name}</h3>
      <div>{children}</div>
    </section>
  )
}
function available(
  result: Scan | null | undefined,
  property: 'configured' | 'image' | 'available' = 'configured',
): Flag {
  return result && result[property]
}
function Report({ state, go }: { state: Snapshot; go: Props['go'] }) {
  const [results, setResults] = useState<Results>({})
  const [revision, retry] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    let disposed = false
    const timer = setTimeout(() => controller.abort(), 12500)
    for (const path of paths) {
      void read(path, controller.signal)
        .catch(() => null)
        .then((value) => {
          if (!disposed) setResults((previous) => ({ ...previous, [path]: value }))
        })
    }
    return () => {
      disposed = true
      clearTimeout(timer)
      controller.abort()
    }
  }, [revision])
  const loaded = Object.keys(results).length
  const unknown = Object.values(results).filter((result) => result === null).length
  const jump = (target: Target, label: string) => (
    <button type="button" onClick={() => go(target)}>
      {label}
      <ChevronRight size={15} />
    </button>
  )
  const storage = state.storage?.state ?? 'unknown'
  const free = state.storage?.freeBytes
  const paired = state.phoneAlerts !== undefined
  const active = models.filter((id) => state.providers[id]?.ready && !state.providers[id]?.quotaHold)
  const missing = state.bots.filter((bot) => !bot.order.some((id) => active.includes(id))).length
  const holds = models.some((id) => state.providers[id]?.quotaHold)
  const host = results['computer/setup']
  const board = results['team-tasks']
  const speech = typeof Recognition === 'function' && window.isSecureContext
  const recording =
    window.isSecureContext &&
    typeof navigator.mediaDevices?.getUserMedia === 'function' &&
    typeof window.MediaRecorder === 'function'
  return (
    <div className="rd-report">
      <div className="rd-owner">
        <LockKeyhole size={18} aria-hidden />
        <div>
          <strong>Private setup · one owner</strong>
          <p>Keep the app and sign-in details private. Never publish the local server.</p>
        </div>
      </div>
      <div className="rd-tools">
        <span role="status">
          {loaded < paths.length
            ? 'Reading host settings…'
            : unknown
              ? unknown + ' host ' + (unknown === 1 ? 'check' : 'checks') + ' unavailable'
              : 'Host settings checked'}
        </span>
        <button
          type="button"
          disabled={loaded < paths.length}
          onClick={() => {
            setResults({})
            retry((n) => n + 1)
          }}
        >
          <RefreshCw size={14} />
          Check again
        </button>
      </div>
      <Group name="Host and storage">
        <Line title="Access" value={paired ? 'Paired device' : state.remote ? 'Remote owner' : 'Local owner'}>
          {state.remote
            ? 'Keep the host running for this session.'
            : 'Keep this host awake while tasks are running.'}
        </Line>
        <Line
          title="Host storage"
          value={
            storage === 'unknown' || free == null ? 'Unknown' : (free / 2 ** 30).toFixed(1) + ' GiB free'
          }
          tone={storage === 'ok' ? 'good' : storage === 'unknown' ? 'quiet' : 'warning'}
        >
          {storage === 'critical'
            ? 'Critical. Free space before starting work. RGOS needs at least 1 GiB free.'
            : storage === 'low'
              ? 'Running low. Free space before a large upload.'
              : storage === 'unknown'
                ? 'Check free space directly on the host.'
                : null}
        </Line>
        {jump('Usage', 'View usage')}
      </Group>
      <Group name="Model sign-ins">
        <div className="rd-caption">
          {active.length} of {models.length} signed in without a usage hold. Check allowances and spending
          limits with each provider.
        </div>
        {models.map((id) => {
          const login = state.providers[id]
          const signIn = login?.ready ? 'Signed in' : 'Not connected'
          return (
            <Line
              key={id}
              title={names[id]}
              logo={<ProviderLogo id={id} size={17} />}
              value={login?.quotaHold ? signIn + ' · Usage hold' : signIn}
              tone={login?.quotaHold ? 'warning' : login?.ready ? 'good' : 'quiet'}
            />
          )
        })}
        {holds && (
          <div className="rd-caption">
            New tasks skip providers on hold. Check the allowance, then use Allow future tasks in Connections
            on the host.
          </div>
        )}
        <Line
          title="Bot access"
          value={
            !state.bots.length
              ? 'No bots'
              : missing
                ? missing + ' without an available model'
                : 'All bots covered'
          }
          tone={!state.bots.length ? 'quiet' : missing ? 'warning' : 'good'}
        >
          {missing > 0
            ? 'Review which signed-in models each bot can use.'
            : state.bots.length
              ? 'Each bot has a signed-in, permitted model without a hold.'
              : 'Create a bot and choose which models it may use.'}
        </Line>
        {jump('Connections', 'Review connections')}
        {jump('Bots', 'Review bot access')}
      </Group>
      <Group name="Apps and teamwork">
        <Item title="Shared server" present={available(host)}>
          All bots use the computer running RGOS. Open Computer to check its status.
        </Item>
        <Item title="Composio" present={available(results.integrations)}>
          Use RGOS → Connect Composio… on the Mac. Authorize apps separately in Connect apps.
        </Item>
        <Line
          title="Team tasks"
          value={
            board === undefined
              ? 'Checking…'
              : board === null
                ? 'Unknown'
                : board.mode === 'local'
                  ? 'Private board'
                  : 'Unavailable'
          }
          tone={board?.mode === 'local' ? 'good' : board?.mode === 'unavailable' ? 'warning' : 'quiet'}
        >
          Your bots and paired devices use this installation’s task board.
        </Line>
        {jump('Connections', 'View app settings')}
      </Group>
      <Group name="Media and voice">
        <Item
          title="Image Playground"
          present={state.remote ? false : available(results.visuals, 'image')}
          on="Styles detected"
          off={state.remote ? 'Mac only' : 'Unavailable'}
        >
          Create a bot avatar with Generate in the avatar editor on a supported Mac.
        </Item>
        <Item
          title="Document scan"
          present={available(results.ocr, 'available')}
          on="Reader installed"
          off="Unavailable"
        >
          {results.ocr?.available === false ? 'Use the Mac app with the Vision text reader.' : null}
        </Item>
        <Item title="Voice notes" present={recording} on="Browser support" off="Unavailable">
          Recording needs microphone permission. This check leaves the microphone off.
        </Item>
        <Item title="Dictation and calls" present={speech} on="Browser support" off="Unavailable">
          {speech
            ? 'Speech recognition needs permission. Choose text replies if no local voice is available.'
            : recording
              ? 'You can still record a voice note and type a transcript.'
              : 'Use a browser with speech recognition over HTTPS or localhost.'}
        </Item>
      </Group>
      <Group name="Phone and alerts">
        <Line
          title="iPhone sharing"
          value={
            paired
              ? 'Paired'
              : state.canPair
                ? state.sharing
                  ? 'Sharing active'
                  : 'Off'
                : state.remote
                  ? 'Owner session'
                  : 'Unavailable'
          }
          tone={paired || state.sharing ? 'good' : 'quiet'}
        >
          {paired
            ? 'Use Stop sharing on the Mac to revoke access.'
            : state.canPair
              ? 'Pair only your own phone over a private network. Sharing gives access to your workspace.'
              : state.remote
                ? 'Use the private HTTPS address in Safari and add it to your Home Screen.'
                : 'Open the Mac launcher to check private phone setup.'}
        </Line>
        {!state.remote && (
          <Item title="Mac alert support" present={state.macAlerts === true} on="Available" off="Unavailable">
            {state.macAlerts
              ? 'Use Mac task alerts in the RGOS menu to enable and test notifications.'
              : 'Start the local server from the Mac app for alerts with the browser closed.'}
          </Item>
        )}
        {state.canPair && jump('Phone', 'View iPhone setup')}
        {jump('Permissions', 'View alert settings')}
      </Group>
      <p className="rd-foot">
        This review uses the current session and local host checks. It doesn’t test provider accounts, verify
        billing or request permissions.
      </p>
    </div>
  )
}
export default function Readiness({ state, go, close }: Props) {
  return (
    <Panel title="Launch checks" close={close}>
      <Report state={state} go={go} />
    </Panel>
  )
}
