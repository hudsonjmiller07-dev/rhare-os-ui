import { disablePush, rememberHostedPush } from './push-recovery'
import { noteSignOut } from './brand/reconnect'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Dialog } from '@base-ui/react/dialog'
import { Select } from '@base-ui/react/select'
import {
  BellRing,
  Blocks,
  Check,
  Bot as BotIcon,
  ChartNoAxesColumn,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Command,
  Copy,
  CornerDownLeft,
  Import,
  LogOut,
  Mic,
  Monitor,
  Palette,
  Plus,
  Search,
  Settings as Cog,
  ShieldCheck,
  UserRound,
  Key,
} from 'lucide-react'
import { currentPushState, turnOnPush, PUSH_LINES, type PushState } from '@/pwa/push'
import { onUpdateReady, swRegistration, updateWaiting } from '@/pwa/register'
import { localAlerts, localAlertState, testLocalAlert, toggleLocalAlerts } from './notifications'
import {
  models,
  names,
  request,
  failure,
  type Action,
  type Model,
  type Bot,
  type Snapshot,
  type Thread,
} from './client'
import { ProviderLogo } from './marks'
import { lastAttempt } from './provider-outcome'
import { setGroupColor, setPreferences, swatches, usePreferences } from './preferences'
import { useSavedPage, usePagePosition } from './brand/device-place'
import { Frame, Switch } from './panels'
import { AlertControls } from './alert-controls'
import { PhoneSettings } from './phone'
import { Team } from './team'
import Readiness from './readiness'
import { RecoverySettings } from './draft-recovery'
import {
  canChooseInput,
  listInputs,
  recordingInput,
  selectRecordingInput,
  type RecordingInput,
  releaseMicrophone,
} from './microphone'
import type { DraftBook } from './draft-book'
import { TaskUsage } from './usage'
import { PlanUsage, connectedPlans } from './plan-usage'
import { UsageSummary } from './brand/usage-rings'
import { FindSettings, type SettingsTab } from './settings-find'
import { SignedInDevices } from './sessions'
import { Allowed, useWebsiteSignIns, type AllowedState } from './settings-allowed'
import { OtherServices } from './settings-connections'
import { Watches, type WatchState } from './settings-watches'
import { SharedVault } from './vault'
import { WeekUsage } from './brand/settings-usage'
import { updateNow, useUpdate } from './brand/auto-update'
import { word } from './brand/mark'
import { OwnerFace } from './brand/owner-face'
import { OwnerEditor } from './brand/owner-editor'
import './settings.css'

declare const __RGOS_VERSION__: string
declare const __BRANDED__: boolean

function Choice<T extends string>({
  label,
  value,
  options,
  change,
}: {
  label: string
  value: T
  options: ReadonlyArray<readonly [string, T]>
  change: (value: T) => void
}) {
  return (
    <div className="rp-row">
      <span className="rp-grow">{label}</span>
      <Select.Root<T>
        value={value}
        onValueChange={(next) => {
          if (next) change(next)
        }}
      >
        <Select.Trigger aria-label={label} className="rp-select">
          {value.startsWith('#') && <span className="rp-dot" style={{ background: value }} />}
          {options.find(([, id]) => id === value)?.[0]} <ChevronDown size={15} />
        </Select.Trigger>
        <Select.Portal>
          <Select.Positioner align="end" sideOffset={5} alignItemWithTrigger={false} className="rp-position">
            <Select.Popup className="rp-menu">
              <Select.List>
                {options.map(([title, id]) => (
                  <Select.Item className="rp-option" key={id} value={id}>
                    {id.startsWith('#') && <span className="rp-dot" style={{ background: id }} />}
                    <Select.ItemText>{title}</Select.ItemText>
                    <Select.ItemIndicator>
                      <Check size={15} />
                    </Select.ItemIndicator>
                  </Select.Item>
                ))}
              </Select.List>
            </Select.Popup>
          </Select.Positioner>
        </Select.Portal>
      </Select.Root>
    </div>
  )
}
function Section({
  title,
  id = title,
  children,
  phone,
}: {
  title: string
  id?: string
  children: ReactNode
  phone?: boolean
}) {
  return (
    <section className="rp-section" data-phone={phone} data-setting={id}>
      <h3 tabIndex={-1}>{title}</h3>
      <div className="rp-card">{children}</div>
    </section>
  )
}

function About() {
  const [copy, setCopy] = useState<'busy' | 'manual' | 'copied'>()
  const manual = useRef<HTMLInputElement>(null)
  const [registration, setRegistration] = useState<ServiceWorkerRegistration>()
  const [update, setUpdate] = useState<'checking' | 'ready' | 'current' | 'failed'>()
  useEffect(() => {
    let active = true
    const off = onUpdateReady(() => setUpdate('ready'))
    void swRegistration().then((reg) => {
      const url = new URL('/sw.js', location.origin).href
      if (active && reg?.active?.scriptURL === url && navigator.serviceWorker.controller?.scriptURL === url) {
        setRegistration(reg)
        if (reg.waiting) setUpdate('ready')
      }
    }).catch(() => {})
    return () => {
      active = false
      off()
    }
  }, [])
  useEffect(() => {
    if (copy === 'manual') {
      manual.current?.focus()
      manual.current?.select()
      manual.current?.closest('.rg-about')?.scrollIntoView({ block: 'nearest' })
    }
  }, [copy])
  async function copyVersion() {
    setCopy('busy')
    try {
      await navigator.clipboard.writeText(__RGOS_VERSION__)
      setCopy('copied')
    } catch {
      setCopy('manual')
    }
  }
  useEffect(() => {
    if (!registration || update !== 'checking') return
    let active = true
    let installing: ServiceWorker | null = null
    function changed() {
      if (!active) return
      if (updateWaiting() || registration?.waiting) setUpdate('ready')
      else if (installing?.state === 'redundant') setUpdate('failed')
      else if (!installing || installing.state === 'activated') setUpdate('current')
    }
    const timeout = setTimeout(() => {
      active = false
      setUpdate('failed')
    }, 12000)
    void registration.update().then(() => {
      if (!active) return
      installing = registration.installing
      installing?.addEventListener('statechange', changed)
      changed()
    }).catch(() => {
      if (active) setUpdate('failed')
    })
    return () => {
      active = false
      clearTimeout(timeout)
      installing?.removeEventListener('statechange', changed)
    }
  }, [registration, update])
  if (__BRANDED__)
    return (
      <Section title="Updates" id="About">
        <div className="rp-row rg-about">
          <div className="rp-grow">
            <span className="rg-version">
              {copy === 'manual' ? (
                <input ref={manual} readOnly aria-label="Version to copy" value={__RGOS_VERSION__}
                  onClick={(e) => e.currentTarget.select()} />
              ) : __RGOS_VERSION__}
              <button type="button" className="icon" aria-label="Copy version" disabled={copy === 'busy'} onClick={copyVersion}>
                {copy === 'copied' ? <Check size={14} /> : <Copy size={14} />}
              </button>
            </span>
            <span className="rp-detail" role="status">
              {copy === 'manual' ? 'Select the version and copy it manually.'
                : update === 'ready' ? 'Close Settings and it installs by itself.'
                  : update === 'checking' ? 'Checking for updates…'
                    : update === 'failed' ? 'Couldn’t check for updates. Try again.'
                      : update === 'current' ? 'You’re up to date'
                        : copy === 'copied' ? 'Version copied.'
                          : 'Updates install by themselves while you’re away.'}
            </span>
          </div>
          {registration && update !== 'ready' && (
            <button type="button" className="pill" disabled={update === 'checking'} aria-busy={update === 'checking'}
              onClick={() => { setCopy(undefined); setUpdate('checking') }}>
              Check for updates
            </button>
          )}
        </div>
      </Section>
    )
  return (
    <Section title="About">
      <div className="rp-row rg-about">
        <div className="rp-grow">
          <span>App version</span>
          {copy === 'manual' ? (
            <input ref={manual} readOnly aria-label="Version to copy" value={__RGOS_VERSION__}
              onClick={(e) => e.currentTarget.select()} />
          ) : <span className="rp-detail">{__RGOS_VERSION__}</span>}
          <span className="rp-detail" role="status">
            {copy === 'manual' ? 'Select the version and copy it manually.' : copy === 'copied' ? 'Version copied.' : ''}
          </span>
        </div>
        <button type="button" className="icon" title="Copy version" aria-label="Copy version"
          disabled={copy === 'busy'} onClick={copyVersion}>
          {copy === 'copied' ? <Check size={16} /> : <Copy size={16} />}
        </button>
      </div>
      {registration && (
        <div className="rp-row rg-about">
          <div className="rp-grow">
            <button type="button" disabled={update === 'checking' || update === 'ready'}
              onClick={() => setUpdate('checking')} aria-busy={update==='checking'}>
              {update==='checking' ? 'Checking…' : 'Check for updates'}
            </button>
            <span className="rp-detail" role="status">
              {update === 'ready' ? 'Close Settings and choose Update available.'
                : update === 'checking' ? 'Checking this host…'
                  : update === 'failed' ? 'Couldn’t check this host. Try again.'
                    : update === 'current' ? 'No newer app version found on this host.'
                      : 'Checks the web app on this host.'}
            </span>
          </div>
        </div>
      )}
    </Section>
  )
}

function Microphone() {
  const [input, setInput] = useState(recordingInput)
  const [devices, setDevices] = useState<RecordingInput[]>()
  const [error, warn] = useState('')
  const [checking, wait] = useState(false)
  const pending = useRef<AbortController | null>(null)
  useEffect(() => () => pending.current?.abort(), [])
  if (!canChooseInput() && !input) return null
  const missing = input && devices && !devices.some((device) => device.id === input.id)
  async function check(grant = false) {
    if (pending.current || document.hidden) return
    const controller = new AbortController()
    pending.current = controller
    const signal = controller.signal
    const hide = () => {
      if (!document.hidden) return
      controller.abort()
      pending.current = null
      wait(false)
    }
    document.addEventListener('visibilitychange', hide, { signal })
    wait(true)
    warn('')
    try {
      const inputs = await listInputs(grant, signal)
      if (signal.aborted) return
      setDevices(inputs)
      if (grant && !inputs.length) warn('No named microphones available. Check your browser and audio settings.')
    } catch {
      if (!signal.aborted) warn('Couldn’t check microphones. Review browser permissions and try again.')
    } finally {
      if (pending.current === controller) {
        pending.current = null
        if (!signal.aborted) wait(false)
      }
      controller.abort()
    }
  }
  function choose(device?: RecordingInput) {
    selectRecordingInput(device)
    setInput(device)
  }
  if (__BRANDED__)
    return (
      <>
        <div className="rp-row" data-setting="Recording microphone" tabIndex={-1}>
          <span className="rp-grow">
            Microphone
            <span className="rp-detail" role="status">
              {missing
                ? 'Unavailable. Choose another input before recording.'
                : error || 'For voice notes, until you reload.'}
            </span>
          </span>
          <Select.Root
            value={input?.id ?? ''}
            onOpenChange={(open) => {
              if (open) void check()
            }}
            onValueChange={(id) => choose(devices?.find((device) => device.id === id))}
          >
            <Select.Trigger aria-label="Microphone" className="rp-select rg-mic">
              <bdi>{input?.name ?? 'System default'}</bdi> <ChevronDown size={15} />
            </Select.Trigger>
            <Select.Portal>
              <Select.Positioner align="end" sideOffset={5} alignItemWithTrigger={false} className="rp-position">
                <Select.Popup className="rp-menu">
                  <Select.List>
                    {[undefined, ...(devices ?? (input ? [input] : []))].map((device) => (
                      <Select.Item className="rp-option" key={device?.id ?? ''} value={device?.id ?? ''}>
                        <Select.ItemText>{device?.name ?? 'System default'}</Select.ItemText>
                        <Select.ItemIndicator>
                          <Check size={15} />
                        </Select.ItemIndicator>
                      </Select.Item>
                    ))}
                  </Select.List>
                </Select.Popup>
              </Select.Positioner>
            </Select.Portal>
          </Select.Root>
        </div>
        {devices?.length === 0 && (
          <div className="rp-row">
            <span className="rp-grow rp-detail">
              Allow access to list your microphones. It opens the microphone for a moment and records nothing.
            </span>
            <button type="button" className="pill" disabled={checking} onClick={() => void check(true)}>
              Allow access
            </button>
          </div>
        )}
      </>
    )
  return (
    <Section title="Recording microphone">
      <div className="rp-row rg-input-check">
        <Mic size={17} />
        <span className="rp-grow" role="status">
          <bdi>{input?.name ?? 'System default'}</bdi>
          {missing && <span className="rp-detail">Unavailable. Choose another input before recording.</span>}
        </span>
        <button type="button" disabled={checking} onClick={() => void check()}>
          {checking ? 'Checking…' : 'Check devices'}
        </button>
      </div>
      {(!!devices?.length || input) && (
        <div className="rg-input-options" role="group" aria-label="Recording microphone">
          {[undefined, ...(devices ?? (input ? [input] : []))].map((device) => (
            <label key={device ? 'mic-' + device.id : 'system'}>
              <input
                name="recording-input"
                type="radio"
                checked={device?.id === input?.id}
                disabled={checking}
                onChange={() => choose(device)}
              />
              <bdi>{device?.name ?? 'System default'}</bdi>
            </label>
          ))}
        </div>
      )}
      {devices?.length === 0 && (
        <div className="rp-row rg-input-grant">
          <span className="rp-detail">
            Your browser may hide device names. Allow access to briefly open the system microphone and check
            again. No audio is recorded.
          </span>
          <button type="button" className="pill" disabled={checking} onClick={() => void check(true)}>
            Allow microphone access
          </button>
        </div>
      )}
      {error && <div className="rp-row" role="alert">{error}</div>}
      <div className="rp-row">
        <span className="rp-detail">
          This microphone is used for voice notes until you reload the tab. Browser dictation, live
          transcripts and calls use the system input.
        </span>
      </div>
    </Section>
  )
}

function Appearance({ thread, state, edit, part }: Pick<SettingsProps, 'thread' | 'state' | 'edit'> & { part?: Part }) {
  const p = usePreferences()
  const bot = state.bots.find((item) => item.id === thread?.botIds[0])
  const markdown = (
    <div className="rp-row">
      <span className="rp-grow">
        {__BRANDED__ ? 'Render markdown in composer' : 'Render Markdown in composer'}
        {__BRANDED__ && <span className="rp-detail">Preview the formatted message as you type.</span>}
      </span>
      <Switch label="Render Markdown in composer" value={p.previewMarkdown} change={()=>setPreferences({previewMarkdown:!p.previewMarkdown})}/>
    </div>
  )
  return (
    <>
      {part !== 'Input' && <><Section title="Appearance">
        <Choice
          label="Theme"
          value={p.theme}
          options={
            [
              ['Dark', 'dark'],
              ['Light', 'light'],
              [__BRANDED__ ? 'Follow system' : 'System', 'system'],
            ] as const
          }
          change={(theme) => setPreferences({ theme })}
        />
        <Choice
          label="Accent"
          value={p.accent}
          options={[['Bot color', 'bot'], ...swatches]}
          change={(accent) => setPreferences({ accent })}
        />
        <Choice
          label="Text size"
          value={p.textSize}
          options={
            [
              ['Small', 'small'],
              ['Default', 'default'],
              ['Large', 'large'],
            ] as const
          }
          change={(textSize) => setPreferences({ textSize })}
        />
        {thread && (
          <>
            {thread.group ? (
              <Choice
                label="Group color"
                value={p.groupColors[thread.id] || 'auto'}
                options={[['First bot', 'auto'], ...swatches]}
                change={(hex) => setGroupColor(thread.id, hex)}
              />
            ) : bot ? (
              <button
                className="rp-row"
                type="button"
                aria-label="Change bot color"
                onClick={() => edit(bot)}
              >
                <Palette size={16} />
                <span className="rp-grow">Bot color</span>
                <span className="rp-chat-name" dir="auto">
                  {bot.name}
                </span>
                <ChevronRight size={15} />
              </button>
            ) : null}
            {!__BRANDED__ && (
              <div className="rp-chat-preview" role="img" aria-label="Chat color preview">
                <span>Reply</span>
                <strong>Your message</strong>
              </div>
            )}
          </>
        )}
      </Section>
      <p className="rp-tip">
        {__BRANDED__ ? 'Accent colors the app. Messages use ' : 'Accent sets the color of app controls. Your messages and Send button use '}
        {thread?.group ? 'this group’s color on this device.' : 'the bot’s color.'}
      </p></>}
      {part !== 'Appearance' && <Section title="Input">
        {!__BRANDED__ && markdown}
        <div className="rp-row">
          <span className="rp-grow">Check spelling while typing</span>
          <Switch
            label="Check spelling while typing"
            value={p.spellcheck}
            change={() => setPreferences({ spellcheck: !p.spellcheck })}
          />
        </div>
        <div className="rp-row">
          <span className="rp-grow">
            Send message with{' '}
            <span className="rp-keys">
              <kbd>
                <Command size={11} />
              </kbd>
              <kbd>
                <CornerDownLeft size={11} />
              </kbd>
            </span>
          </span>
          <Switch
            label="Send message with Command and Enter"
            value={p.cmdEnter}
            change={() => setPreferences({ cmdEnter: !p.cmdEnter })}
          />
        </div>
        {__BRANDED__ && markdown}
        {__BRANDED__ && <Microphone />}
      </Section>}
    </>
  )
}

const tabs = [
  ['General', Cog],
  ['Account', UserRound],
  ['Usage', ChartNoAxesColumn],
  ['Bots', BotIcon],
  ['Permissions', ShieldCheck],
  ...(__BRANDED__ ? ([['Vault', Key]] as const) : []),
  ['Connections', Blocks],
] as const
type Tab = SettingsTab | 'Find settings'
// The rail names each page in one word. A phone's list opens smaller pages.
const pageName = (tab: Tab) => (__BRANDED__ && tab === 'Bots' ? 'Bot' : tab)
const parts = {
  Notifications: 'General',
  Appearance: 'General',
  Input: 'General',
  Drafts: 'General',
  Updates: 'General',
  'Manage devices': 'Account',
  'Bots and groups': 'Bots',
} as const
type Part = keyof typeof parts
type SettingsProps = {
  /** Open directly on this page, skipping the phone's list of sections. */
  start?: 'Usage' | 'Account' | 'Vault'
  importMemory: () => void
  /** Opens What's new, the Help Center or About. */
  thread?: Thread
  action: Action
  drafts: DraftBook
  group: () => void
  shortcuts:()=>void
  support?: (page: 'news' | 'help' | 'about') => void
  select: (id: string, focus?: { id: string; fromPanel?: boolean }) => void
  state: AllowedState & WatchState & { vaultServices?: boolean }
  close: () => void
  connect: (id?: Model | 'computer') => void
  edit: (bot?: Bot) => void
}

function Usage({ state, select, connect }: Pick<SettingsProps, 'state' | 'select' | 'connect'>) {
  const free = state.storage?.freeBytes
  return (
    <>
      {__BRANDED__ && state.planUsage && <PlanUsage state={state} connect={connect} />}
      <WeekUsage state={state} />
      <TaskUsage state={state} select={select} />
      <Section title="Chat server">
        <div className="rp-row">
          <span className="rp-grow">Free storage</span>
          {free == null ? 'Unavailable' : (free / 2 ** 30).toFixed(1) + ' GiB'}
        </div>
      </Section>
      <p className="rp-tip">
        Task counts come from this workspace.{!__BRANDED__ && ' Open General for subscription limits.'}
      </p>
    </>
  )
}

function PhoneRow({ icon, label, detail, value, id, open }: {
  icon?: ReactNode
  label: string
  detail?: string
  value?: ReactNode
  id?: string
  open: () => void
}) {
  return (
    <button type="button" className="rp-row" data-tab={id} onClick={open}>
      {icon}
      <span className="rp-grow">
        {label}
        {detail && <span className="rp-detail">{detail}</span>}
      </span>
      {value && <span className="rp-value">{value}</span>}
      <ChevronRight size={18} />
    </button>
  )
}

// "Rhare OS 1.2 (build 34)" without the name, as "1.2 (34)".
const release = __RGOS_VERSION__.replace(/^\D+/, '').replace('build ', '')

// How much the bots do on their own. Older servers send no setting.
function Autonomy({ autonomy, action }: { autonomy: NonNullable<Snapshot['autonomy']>; action: Action }) {
  const [busy, setBusy] = useState(false)
  const [error, report] = useState('')
  async function change(patch: { approvals: boolean } | { paused: boolean }) {
    setBusy(true)
    report('')
    try {
      await action({ type: 'setAutonomy', ...patch })
    } catch (e) {
      report(failure(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <div className="rp-row">
        <span className="rp-grow">
          Extra approvals
          <span className="rp-detail">
            Off by default. Assigned bots can work together in the project without asking.
            Turn this on to review each command and new routines.
            Spending, going live, sending or posting outside, changing bots or accounts,
            browser clicks, deleting outside the work area and using Vault values always need your approval.
          </span>
        </span>
        <Switch
          label="Extra approvals"
          value={autonomy.approvals}
          disabled={busy}
          change={() => void change({ approvals: !autonomy.approvals })}
        />
      </div>
      <div className="rp-row">
        <span className="rp-grow">
          Pause all bots
          <span className="rp-detail">
            Stops scheduled routines until you switch this off. You can still chat.
          </span>
        </span>
        <Switch
          label="Pause all bots"
          value={autonomy.paused}
          disabled={busy}
          change={() => void change({ paused: !autonomy.paused })}
        />
      </div>
      {error && (
        <div className="rp-row" role="alert">
          {error}
        </div>
      )}
    </>
  )
}

function Logo() {
  return (
    <svg className="rg-logo" viewBox="0 0 96 96" aria-hidden="true">
      <circle cx="48" cy="48" r="48" fill="currentColor" />
      <path transform="translate(31 27) scale(0.06)" d={word[0]} fill="var(--panel)" fillRule="evenodd" />
    </svg>
  )
}

function PhoneUpdate({ close }: Pick<SettingsProps, 'close'>) {
  const { phase, note } = useUpdate()
  if (phase === 'hidden') return null
  const labels = {
    ready: ['New update available', 'Install'],
    working: ['Updating…', 'Installing'],
    waiting: ['Update waiting', 'Continue'],
    failed: ['Update didn’t finish', 'Try again'],
  }
  const [title, action] = labels[phase]
  return (
    <button
      type="button"
      className="up-install"
      data-phase={phase}
      aria-busy={phase === 'working'}
      aria-description={note || undefined}
      onClick={() => {
        // The updater waits for every open sheet, including Settings.
        close()
        updateNow()
      }}
    >
      <span>{title}</span>
      <span>{action}</span>
    </button>
  )
}

// First screen of Settings on phones in the branded layout.
function PhoneSections({ state, owner, alerts, go, open, connect, importMemory, support, checks, close }: Pick<
  SettingsProps, 'state' | 'connect' | 'importMemory' | 'support' | 'close'
> & {
  owner: Snapshot['owner']
  alerts?: ReactNode
  go: (tab: Tab) => void
  open: (part: Part) => void
  checks: () => void
}) {
  const { theme } = usePreferences()
  const rules = state.approvalRules?.length
  return (
    <nav className="rg-phone-settings" aria-label="Settings">
      <PhoneUpdate close={close} />
      <div className="rp-card">
        <PhoneRow
          id="Account"
          icon={<OwnerFace owner={owner} size={41} />}
          label={owner?.name ?? 'You'}
          detail={state.remote ? 'Signed in' : 'Local access'}
          open={() => go('Account')}
        />
        <PhoneRow
          id="Usage"
          label="Usage"
          value={<UsageSummary state={state} />}
          open={() => go('Usage')}
        />
      </div>
      <Section title="General">
        {alerts ? (
          <div className="rp-row rg-alert-row">
            <button type="button" className="rp-grow" data-tab="Notifications" onClick={() => open('Notifications')}>
              Notifications
            </button>
            {alerts}
          </div>
        ) : (
          <PhoneRow id="Notifications" label="Notifications" value="Off" open={() => open('Notifications')} />
        )}
        <PhoneRow
          id="Appearance"
          label="Appearance"
          value={theme === 'system' ? 'System' : theme === 'light' ? 'Light' : 'Dark'}
          open={() => open('Appearance')}
        />
        <PhoneRow id="Input" label="Input" open={() => open('Input')} />
        <PhoneRow id="Drafts" label="Drafts" open={() => open('Drafts')} />
      </Section>
      <Section title="Apps">
        <PhoneRow label="Connect apps" detail="Search plugins" open={() => connect()} />
        <PhoneRow id="Connections" label="Connections" open={() => go('Connections')} />
      </Section>
      <Section title="Bot">
        <PhoneRow
          id="Permissions"
          label="Permissions"
          detail={rules === undefined ? undefined : 'Asks first · ' + rules + (rules === 1 ? ' rule' : ' rules')}
          open={() => go('Permissions')}
        />
        {state.sessionControls === true && (
          <PhoneRow id="Manage devices" label="Manage devices" open={() => open('Manage devices')} />
        )}
        <PhoneRow label="Import memory" open={importMemory} />
        <PhoneRow
          id="Vault"
          icon={<Key aria-hidden="true" size={17} strokeWidth={1.8} />}
          label="Vault"
          detail="Logins, cards and contact info your bots can use"
          open={() => go('Vault')}
        />
        <PhoneRow id="Bots and groups" label="Bots and groups" open={() => open('Bots and groups')} />
      </Section>
      <Section title="Computer">
        <PhoneRow label="Bot’s computer" open={() => connect('computer')} />
      </Section>
      <Section title="Support">
        {support && <PhoneRow label="What’s new" open={() => support('news')} />}
        {support && <PhoneRow label="Help Center" open={() => support('help')} />}
        <PhoneRow id="Launch checks" label="Launch checks" open={checks} />
      </Section>
      <button type="button" className="rg-settings-foot" data-tab="Updates" onClick={() => open('Updates')}>
        <Logo />
        <strong>Rhare OS</strong>
        <span>{release}</span>
        <small>Check for updates</small>
      </button>
    </nav>
  )
}

// A paired phone can retain an expired PushSubscription after a 404/410,
// or one from an earlier pairing. Do not re-post it or renew automatically.
async function releaseStaleSubscription() {
  try {
    const manager = (await swRegistration())?.pushManager
    if (!manager) throw Error()
    const previous = await manager.getSubscription()
    if (previous) {
      await previous.unsubscribe()
      if (await manager.getSubscription()) throw Error()
    }
  } catch {
    throw Error('Couldn’t renew alerts. Check notification settings and try again.')
  }
}

export default function Settings({
  start,
  importMemory,
  support,
  thread,
  action,
  state,
  close,
  connect,
  edit,
  select,
  group,
  shortcuts,
  drafts,
}: SettingsProps) {
  const [changingReading, setChangingReading] = useState(false)
  const [readingError, setReadingError] = useState(false)
  async function toggleReading() {
    setChangingReading(true)
    setReadingError(false)
    try {
      await action({ type: 'setTeamReading', on: !state.teamReading })
    } catch {
      setReadingError(true)
    } finally {
      setChangingReading(false)
    }
  }
  const saved = useSavedPage('settings')
  const section = Object.keys(parts).find(key => key === saved) as Part | undefined
  const restored = section ? parts[section] : saved === 'Find settings' ? saved : tabs.find(([name]) => name === saved)?.[0]
  const [tab, chooseTab] = useState<Tab>(start ?? restored ?? 'General')
  // The branded phone layout opens on a list of sections, then one section at a time.
  const [narrow, setNarrow] = useState(() => __BRANDED__ && matchMedia('(max-width: 699px)').matches)
  const [root, showRoot] = useState(narrow && !start && !restored)
  const [part, showPart] = useState<Part | undefined>(narrow && !start ? section : undefined)
  usePagePosition('settings', root ? 'root' : part ?? tab, root ? '.rg-phone-settings' : '.rp-page')
  useEffect(() => {
    if (!__BRANDED__) return
    const width = matchMedia('(max-width: 699px)')
    const resize = () => {
      setNarrow(width.matches)
      if (!width.matches) {
        showRoot(false)
        showPart(undefined)
      }
    }
    width.addEventListener('change', resize)
    resize()
    return () => width.removeEventListener('change', resize)
  }, [])
  function setTab(next: Tab, located = false, only?: Part) {
    chooseTab(next)
    showPart(only)
    showRoot(false)
    if (root && !located && next !== 'Find settings')
      requestAnimationFrame(() => page.current?.querySelector<HTMLElement>('.rp-title')?.focus({ preventScroll: true }))
  }
  function showSections() {
    showRoot(true)
    const popup = page.current?.closest('.rp-settings')
    requestAnimationFrame(() => {
      const list = popup?.querySelector('.rg-phone-settings')
      const from = list?.querySelector<HTMLElement>('[data-tab="' + (part ?? tab) + '"]')
      const target = from ?? list?.querySelector<HTMLElement>('button')
      target?.focus()
    })
  }
  const page = useRef<HTMLDivElement>(null)
  const [sites, showSites] = useWebsiteSignIns(state, tab === 'Permissions')
  const [checks, showChecks] = useState(false)
  const [saving, lockPage] = useState(false)
  useEffect(() => {
    function find(event: KeyboardEvent) {
      const popup = page.current?.closest('.rp-settings')
      if (!popup || !(event.target instanceof Element) || event.target.closest('[role="dialog"]') !== popup) return
      if (event.defaultPrevented || event.isComposing || event.metaKey === event.ctrlKey || event.shiftKey || event.altKey || event.key.toLowerCase() !== 'f') return
      event.preventDefault()
      setTab('Find settings')
      page.current?.querySelector<HTMLInputElement>('.pref-searchbar input')?.select()
    }
    document.addEventListener('keydown', find)
    return () => document.removeEventListener('keydown', find)
  }, [])
  function locate({ tab, section }: { tab: SettingsTab; section?: string }) {
    // Give the dialog a stable target before removing the focused search
    // result. Otherwise its focus manager can steal focus from the new page.
    const popup = page.current?.closest('.rp-settings')
    const back = popup?.querySelector<HTMLElement>('.rg-settings-back')
    const trigger = root ? undefined : back?.offsetParent ? back : popup?.querySelector<HTMLElement>('.pref-find-button')
    trigger?.focus({ preventScroll: true })
    setTab(tab, true, narrow && section === 'Signed-in devices' ? 'Manage devices' : undefined)
    requestAnimationFrame(() => {
      if (trigger && document.activeElement !== trigger) return
      const selector = section === 'limits' ? '.pu-section h3' : '[data-setting="' + section + '"] > h3'
      const heading = page.current?.querySelector<HTMLElement>(selector) ??
        page.current?.querySelector<HTMLElement>('.rp-row[data-setting="' + section + '"]') ??
        page.current?.querySelector<HTMLElement>('.rp-title')
      if (!heading) return
      heading.focus({ preventScroll: true })
      heading.scrollIntoView({ block: 'start' })
    })
  }
  function jump(target: Tab | 'Phone') {
    showChecks(false)
    if (target !== 'Phone') setTab(target)
    else if (root || part) setTab('General', true, narrow ? 'Updates' : undefined)
    // Wait for the nested popup to restore focus before moving to setup.
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        const item = page.current?.querySelector<HTMLElement>(
          target === 'Phone' ? '[data-phone] button' : '.rp-title',
        )
        item?.focus({ preventScroll: true })
        item?.scrollIntoView({ block: 'center' })
      }),
    )
  }
  const local = localAlerts(state)
  const [device, setPush] = useState<PushState>()
  // A successful registration can arrive before the host's next snapshot.
  // Trust it only for this render's snapshot, without retaining chat history.
  const [registered, markRegistered] = useState<WeakSet<Snapshot>>()
  const reconnectPhone = state.phoneAlerts === false && device === 'on'
  const reconnectHost = state.sessionAlerts === false && device === 'on' && !registered?.has(state)
  const push = reconnectPhone || reconnectHost ? 'off' : device
  const [testResult, setTestResult] = useState('')
  const [error, setError] = useState('')
  const [working, setWorking] = useState(false)
  const [confirmLogout, showLogout] = useState(false)
  const signOut = useRef<HTMLButtonElement>(null)
  // The saved profile shows at once, until the next snapshot brings it too.
  const [profile, setProfile] = useState<{ owner: Snapshot['owner']; over: Snapshot }>()
  const [editing, editProfile] = useState(false)
  const owner = profile?.over === state ? profile.owner : state.owner
  function cancelLogout() {
    showLogout(false)
    setError('')
    requestAnimationFrame(() => signOut.current?.focus({ preventScroll: true }))
  }
  useEffect(() => {
    let current = true
    function check() {
      if (!current) return
      void (local ? localAlertState() : currentPushState())
        .then((value) => {
          if (current) setPush(value)
        })
        .catch((e) => {
          if (current) setError(failure(e))
        })
    }
    check()
    window.addEventListener('focus', check)
    window.addEventListener('rgos:push-restored', check)
    if (local) {
      window.addEventListener('storage', check)
      void navigator.serviceWorker?.ready.then(check).catch(() => {})
    }
    return () => {
      current = false
      window.removeEventListener('focus', check)
      window.removeEventListener('rgos:push-restored', check)
      window.removeEventListener('storage', check)
    }
  }, [local, state.phoneAlerts, state.sessionAlerts])
  const unavailable = push === 'needs-home-screen' || push === 'unsupported' || push === 'denied'
  async function testAlert() {
    if ((!local && state.phoneAlerts === undefined) || working || push !== 'on') return
    setWorking(true)
    setTestResult('')
    try {
      if (local) await testLocalAlert(state)
      else await request('/api/v1/notifications/push/test', {}, state.csrf)
      setTestResult('Test sent. Check this device’s notifications. Delivery isn’t confirmed here.')
    } catch {
      setTestResult('Couldn’t show the test. Check browser and system notification settings.')
    } finally {
      setWorking(false)
    }
  }
  const perform = async (logout = false) => {
    if (working) return
    setWorking(true)
    setError('')
    setTestResult('')
    try {
      if (logout) {
        if (push === 'on' || push === 'denied') {
          try {
            setPush(await disablePush(state))
          } catch (error) {
            if (state.phoneAlerts === undefined && !state.sessionControls) throw error
          }
        }
        await request('/api/logout', {}, state.csrf)
        if (state.sessionControls) await rememberHostedPush(false)
        releaseMicrophone()
        if (__BRANDED__) noteSignOut()
        await drafts.forget()
        location.reload()
      } else if (local) {
        setPush(await toggleLocalAlerts(push !== 'on'))
      } else if (push === 'on') {
        setPush(await disablePush(state))
        markRegistered(undefined)
      } else if (state.publicKey) {
        if (reconnectPhone) await releaseStaleSubscription()
        const next = await turnOnPush(state.publicKey)
        if (next === 'on' && state.sessionControls) await rememberHostedPush(true)
        markRegistered(next === 'on' && state.sessionAlerts === false ? new WeakSet([state]) : undefined)
        setPush(next)
      }
    } catch (e) {
      setError(failure(e))
    } finally {
      setWorking(false)
    }
  }
  const nativeMac = local && /\bRGOSMac\/1\b/.test(navigator.userAgent)
  const notifications = nativeMac ? (
    <Section title="Notifications">
      <div className="rp-row">
        <span className="rp-grow">
          Mac task alerts
          <span className="rp-detail">
            {state.macAlerts
              ? 'Choose which chats can notify you, hide names and test a recent chat. Keep RGOS running when you close the window.'
              : 'This server was started separately. Quit that server and reopen RGOS to enable Mac alerts.'}
          </span>
        </span>
        {state.macAlerts && (
          <button type="button" className="pill" data-mac-action="alerts">
            <BellRing size={16} /> Manage alerts
          </button>
        )}
      </div>
    </Section>
  ) : (
    <Section title="Notifications">
      <div className="rp-row">
        <span className="rp-grow">
          Task alerts
          <span className="rp-detail">
            {push && unavailable
              ? PUSH_LINES[push].replaceAll('FounderOS', 'RGOS')
              : reconnectPhone
                ? 'This phone’s alert connection ended. Turn on Task alerts again and send a test.'
                : reconnectHost && state.publicKey
                  ? 'Turn on Task alerts again for this sign-in.'
                  : local
                    ? 'Get alerts when tasks finish or need attention. Keep an RGOS window open.'
                    : state.publicKey || push === 'on'
                      ? 'Get notified on this device when a task finishes or needs attention.'
                      : 'Set up Web Push on the host to enable alerts.'}
          </span>
        </span>
        <Switch
          label="Task alerts"
          value={push === 'on'}
          disabled={working || !push || unavailable || (!local && !state.publicKey && push !== 'on')}
          change={() => void perform()}
        />
      </div>
      {local && state.macAlerts && (
        <div className="rp-row">
          <span className="rp-grow">
            When the window is closed
            <span className="rp-detail">
              Choose RGOS → Mac task alerts → Enable Mac alerts in the Mac menu bar. Use one alert method to
              avoid duplicates. Mac mute settings are separate.
            </span>
          </span>
        </div>
      )}
      {push === 'on' && <AlertControls state={state} working={working} />}
      {(local || state.phoneAlerts !== undefined) && push === 'on' && (
        <>
          <button type="button" className="rp-row" disabled={working} onClick={() => void testAlert()}>
            <BellRing size={16} />
            Test alert
          </button>
          {testResult && (
            <div role="status" className="rp-row">
              <span className="rp-detail">{testResult}</span>
            </div>
          )}
        </>
      )}
    </Section>
  )
  // Usage limits and launch checks. The branded layout lists them after the everyday choices.
  const setup = (
    <>
      {!__BRANDED__ && state.planUsage && <PlanUsage state={state} connect={connect} />}
      <Section title="Setup">
        <button type="button" className="rp-row" aria-label="Launch checks" onClick={() => showChecks(true)}>
          <ShieldCheck size={17} />
          <span className="rp-grow">
            Launch checks
            <span className="rp-detail">Review models, apps, storage and device support.</span>
          </span>
          <ChevronRight size={15} />
        </button>
      </Section>
    </>
  )
  return (
    <Frame settings close={close} locked={saving}>
      <nav className="rp-rail" aria-label="Settings">
        <strong className="pref-rail-title" aria-hidden="true">Settings</strong>
        <button
          type="button"
          className="pref-find-button"
          aria-label="Find settings"
          title="Find settings"
          aria-current={tab === 'Find settings' ? 'page' : undefined}
          disabled={saving}
          onClick={() => {
            setTab('Find settings')
            page.current?.querySelector<HTMLInputElement>('.pref-searchbar input')?.select()
          }}
        >
          <Search size={17} /><span>Find settings</span>
        </button>
        {tabs.map(([name, Icon]) => (
          <button
            type="button"
            key={name}
            title={pageName(name)}
            aria-label={pageName(name)}
            aria-current={tab === name ? 'page' : undefined}
            disabled={saving}
            onClick={() => setTab(name)}
          >
            <Icon size={17} strokeWidth={1.8} /><span>{pageName(name)}</span>
          </button>
        ))}
      </nav>
      {root && (
        <PhoneSections
          state={state}
          close={close}
          owner={owner}
          connect={connect}
          importMemory={importMemory}
          support={support}
          go={setTab}
          open={(next) => setTab(parts[next], false, next)}
          checks={() => showChecks(true)}
          alerts={
            push && !unavailable && (local || state.publicKey || push === 'on') ? (
              <Switch label="Task alerts" value={push === 'on'} disabled={working} change={() => void perform()} />
            ) : undefined
          }
        />
      )}
      {root && error && <div role="alert" className="rg-phone-alert">{error}</div>}
      {__BRANDED__ && (
        <button type="button" className="rg-settings-back" aria-label="All settings" hidden={root} disabled={saving} onClick={showSections}>
          <ChevronLeft size={22} />
        </button>
      )}
      <div
        ref={page}
        className="rp-page"
        key={part ?? tab}
        data-part={part}
        onScroll={
          __BRANDED__
            ? (event) => event.currentTarget.toggleAttribute('data-scrolled', event.currentTarget.scrollTop > 36)
            : undefined
        }
      >
        <Dialog.Title tabIndex={-1} className="rp-title">{root ? 'Settings' : (part ?? pageName(tab))}</Dialog.Title>
        {tab === 'Find settings' && (
          <FindSettings
            sessions={state.sessionControls === true}
            allowed={!!state.approvalRules?.length}
            signIns={sites.length > 0}
            services={!!state.vaultEnabled && state.vaultServices !== false}
            autonomy={!!state.autonomy}
            watches={!!state.watches?.length}
            limits={connectedPlans(state).length > 0}
            jump={locate}
          />
        )}
        {tab === 'General' && (
          <>
            {!__BRANDED__ && setup}
            {!__BRANDED__ && checks && <Readiness state={state} close={() => showChecks(false)} go={jump} />}
            {(!part || part === 'Appearance' || part === 'Input') && (
              <Appearance thread={thread} state={state} edit={edit} part={part} />
            )}
            {!__BRANDED__ && <Microphone />}
            {(!part || part === 'Input') && <Section title="Navigation"><button className="rp-row" onClick={shortcuts}><span className="rp-grow">Keyboard shortcuts</span><ChevronRight size={15}/></button></Section>}
            {(!part || part === 'Notifications') && notifications}
            {(!part || part === 'Drafts') && <Section title="Drafts">
              <RecoverySettings book={drafts} threads={state.threads} remote={state.remote} select={select} />
            </Section>}
            {__BRANDED__ && (!part || part === 'Updates') && <About />}
            {(!part || part === 'Updates') && <Section title="Install on iPhone" phone>
              {state.canPair ? (
                <PhoneSettings state={state} />
              ) : (
                <div className="rp-row">
                  <span className="rp-detail">
                    Open your private HTTPS link in Safari. Tap Share, then Add to Home Screen. Launch RGOS
                    from its icon.
                  </span>
                </div>
              )}
            </Section>}
            {__BRANDED__ ? !part && setup : <About />}
          </>
        )}
        {tab === 'Account' && (
          <>
            {__BRANDED__ ? (
              part ? null : narrow ? (
                <>
                  <button type="button" className="rg-account" aria-label="Edit profile" onClick={() => editProfile(true)}>
                    <OwnerFace owner={owner} size={88} />
                    <strong dir="auto">{owner?.name ?? 'You'}</strong>
                    <span>{state.remote ? 'Signed in' : 'Local access'}</span>
                  </button>
                  {state.remote && (
                    <div className="rp-card">
                      <button
                        ref={signOut}
                        type="button"
                        className="rp-row rg-danger"
                        aria-haspopup="dialog"
                        disabled={working}
                        onClick={() => {
                          setError('')
                          showLogout(true)
                        }}
                      >
                        Sign out
                      </button>
                    </div>
                  )}
                </>
              ) : (
              <Section title="Profile" id="Workspace">
                <div className="rp-row">
                  <button type="button" className="rg-profile" aria-label="Edit profile" title="Edit profile"
                    onClick={() => editProfile(true)}>
                    <OwnerFace owner={owner} size={36} />
                    <span className="rp-grow">
                      <bdi>{owner?.name ?? 'You'}</bdi>
                      <span className="rp-detail">{state.remote ? 'Signed in' : 'Local access'}</span>
                    </span>
                  </button>
                  {state.remote && (
                    <button
                      ref={signOut}
                      type="button"
                      className="pill"
                      aria-haspopup="dialog"
                      disabled={working}
                      onClick={() => {
                        setError('')
                        showLogout(true)
                      }}
                    >
                      Sign out
                    </button>
                  )}
                </div>
              </Section>
              )
            ) : (
              <Section title="Workspace">
                <div className="rp-row">
                  <span className="rp-grow">Session</span>
                  {state.remote ? 'Signed in' : 'Local access'}
                </div>
                <div className="rp-row">
                  <span className="rp-grow">Host</span>
                  <span className="rp-detail">{location.hostname}</span>
                </div>
                {state.remote && (
                  <button
                    ref={signOut}
                    type="button"
                    className="rp-row"
                    aria-haspopup="dialog"
                    onClick={() => {
                      setError('')
                      showLogout(true)
                    }}
                    disabled={working}
                  >
                    <LogOut size={17} />
                    Sign out
                  </button>
                )}
              </Section>
            )}
            {state.sessionControls === true && (!narrow || part) && <SignedInDevices key={state.csrf} csrf={state.csrf} />}
            {!narrow && <p className="rp-tip">
              Theme and input settings stay on this device. Turn on Sync avatar in bot settings to share a
              bot’s icon and color with your other devices.
            </p>}
          </>
        )}
        {tab === 'Usage' && <Usage state={state} select={select} connect={connect} />}
        {tab === 'Bots' && (
          <>
            {part ? null : __BRANDED__ ? (
              <Section title="Personalization" id="Memory">
                <div className="rp-row">
                  <span className="rp-grow">
                    Import memory from another AI assistant
                    <span className="rp-detail">Paste notes or import text files for the bots you choose.</span>
                  </span>
                  <button type="button" className="pill" aria-label="Import memory" onClick={importMemory}>Import</button>
                </div>
              </Section>
            ) : (
              <Section title="Memory">
                <button type="button" className="rp-row" aria-label="Import memory" onClick={importMemory}>
                  <Import size={17} />
                  <span className="rp-grow">
                    Import memory
                    <span className="rp-detail">Paste notes or import text files for the bots you choose.</span>
                  </span>
                  <ChevronRight size={16} />
                </button>
              </Section>
            )}
            <Team action={action} state={state} select={select} group={group} edit={edit} />
          </>
        )}
        {tab === 'Permissions' && (
          <>
            {!__BRANDED__ && notifications}
            <Section title="Bot access">
              {state.autonomy && <Autonomy autonomy={state.autonomy} action={action} />}
              {typeof state.teamReading === 'boolean' && (
                <div className="rp-row">
                  <span className="rp-grow">
                    Bots can read each other’s chats
                    <span className="rp-detail">
                      Includes private chats, notes and libraries. Bots can’t post in another bot’s chat.
                      Turn this off to limit helpers to their own notes and libraries.
                    </span>
                    {readingError && <span role="alert">Couldn’t change chat access. Try again.</span>}
                  </span>
                  <Switch label="Bots can read each other’s chats" value={state.teamReading}
                    disabled={changingReading} change={() => void toggleReading()} />
                </div>
              )}
              <button type="button" className="rp-row" onClick={() => setTab('Bots', false, narrow ? 'Bots and groups' : undefined)}>
                <span className="rp-grow">
                  Allowed models
                  <span className="rp-detail">Choose which subscriptions each bot can use.</span>
                </span>
                <ChevronRight size={16} />
              </button>
              <div className="rp-row">
                <span className="rp-grow">
                  Chat history
                  <span className="rp-detail">
                    Use the message menu to exclude a request, its replies and later versions from future
                    recall. The chat, earlier copies and connected memory stay intact.
                  </span>
                </span>
              </div>
              {__BRANDED__ && (
                <div className="rp-row">
                  <span className="rp-grow">
                    App permissions
                    <span className="rp-detail">Choose which apps your bots can use.</span>
                  </span>
                  <button type="button" className="pill" onClick={() => connect()}>Open apps</button>
                </div>
              )}
            </Section>
            <Watches state={state} action={action} />
            <Allowed state={state} action={action} sites={sites} showSites={showSites} />
          </>
        )}
        {tab === 'Connections' && (
          <>
            <Section title="Subscriptions">
              {models.map((id) => {
                const provider = state.providers[id]
                const attempt = lastAttempt(provider)
                return (
                  <button type="button" className="rp-row" key={id} onClick={() => connect(id)}>
                    <ProviderLogo id={id} size={19} />
                    <span className="rp-grow">
                      {names[id]} · {provider.ready ? 'Signed in' : 'Not connected'}
                      {attempt && (
                        <span className="rp-detail">
                          Last attempt · {attempt.label} · <time dateTime={attempt.iso}>{attempt.time}</time>
                        </span>
                      )}
                    </span>
                    <ChevronRight size={16} />
                  </button>
                )
              })}
            </Section>
            <Section title="Apps and devices">
              <button type="button" className="rp-row" onClick={() => connect('computer')}>
                <Monitor size={18} />
                <span className="rp-grow">Shared computer</span>
                <ChevronRight size={16} />
              </button>
              <button type="button" className="rp-row" onClick={() => connect()}>
                <Plus size={18} />
                Connect apps
              </button>
            </Section>
            {state.vaultEnabled && state.vaultServices !== false && <OtherServices csrf={state.csrf} />}
          </>
        )}
        {tab === 'Vault' && (
          <SharedVault bots={state.bots} approvals={!!state.autonomy} inline={lockPage} enabled={!!state.vaultEnabled} csrf={state.csrf} close={close} />
        )}
        {error && !confirmLogout && !root && <div role="alert">{error}</div>}
      </div>
      {__BRANDED__ && <div className="rg-settings-bar" aria-hidden="true">{root ? 'Settings' : (part ?? pageName(tab))}</div>}
      {__BRANDED__ && checks && <Readiness state={state} close={() => showChecks(false)} go={jump} />}
      {__BRANDED__ && editing && (
        <OwnerEditor
          owner={owner}
          csrf={state.csrf}
          close={() => editProfile(false)}
          saved={(next) => setProfile({ owner: next, over: state })}
        />
      )}
      {state.remote && confirmLogout && (
        <Frame close={cancelLogout} locked={working}>
          <div className="rp-heading">
            <Dialog.Title className="rp-title">Sign out of RGOS?</Dialog.Title>
          </div>
          <div className="rp-body rp-confirm">
            <Dialog.Description className="rp-detail" style={{ margin: '0 0 16px' }}>
              You’ll lose unsent drafts, their attachments and draft recovery copies for this login.
              Save anything you want to keep before signing out.
            </Dialog.Description>
            <div className="rp-card">
              <button type="button" className="rp-row" disabled={working} onClick={cancelLogout}>
                Cancel
              </button>
              <button
                type="button"
                className="rp-row"
                disabled={working}
                onClick={() => void perform(true)}
                style={{ color: 'var(--danger)' }}
              >
                <LogOut size={17} />
                {working ? 'Signing out…' : 'Confirm sign out'}
              </button>
            </div>
            {error && <p role="alert">{error}</p>}
          </div>
        </Frame>
      )}
    </Frame>
  )
}
