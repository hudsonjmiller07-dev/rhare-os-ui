import { useEffect, useRef, useState } from 'react'
import {
  ArrowLeft,
  ArrowUpRight,
  Check,
  ChevronRight,
  Copy,
  KeyRound,
  LockKeyhole,
  Monitor,
  RefreshCw,
  Search,
  ShieldCheck,
  Terminal,
  X,
} from 'lucide-react'
import { Overlay, ProviderLogo, ProviderTile } from './marks'
import { useSavedPage, usePagePosition } from './brand/device-place'
import { models, names, request, failure, type Model, type Snapshot } from './client'
import { lastAttempt } from './provider-outcome'
import { OwnComputerSetup } from './own-computer'
import { HostDetails, type HostStatus as Status } from './bot-computer'
import { startLink, type SignIn } from './app-link'
import { AppMatches, ComposioEntry, Integrations, type Toolkit } from './integrations'
import { AppGallery, useAppStates } from './brand/connect-apps'
import { appFor } from './brand/connect-card'
import { ConnectByCode, LetBotsUse, connectsByCode, type CodeSignIn } from './connect-code'
import './connections.css'

declare const __BRANDED__: boolean

type Client = Model | 'computer'
// One app by its Composio name, such as from a connect card in a chat.
export type Destination = Client | 'integrations' | 'bland_ai' | 'recallai' | { app: string }
type ProviderInfo = {
  id: Model
  client: string
  installed: boolean
  managed: boolean
  enabled: boolean
  needsModel: boolean
  model: string
  installUrl: string
}
type BrowserSignIn = CodeSignIn & { provider: Model; ticket: string }
function pending(signIn?: BrowserSignIn) {
  return !!signIn && ['checking', 'browser', 'code', 'verifying'].includes(signIn.phase)
}
type Accounts = {
  codeSignIn?: boolean
  signIn?: BrowserSignIn
  canLaunch: boolean
  providers: ProviderInfo[]
  message?: string
  command?: string
}
const clients: Record<Model, string> = {
  chatgpt: 'Codex',
  claude: 'Claude Code',
  grok: 'Grok Build',
  gemini: 'Antigravity',
}
const planChecks: Record<Model, { note: string; url: string }> = {
  chatgpt: {
    note: 'Codex can use existing credits after your limit, even with auto-reload off. Check your balance and workspace spending limit.',
    url: 'https://help.openai.com/en/articles/12642688-chatgpt-rate-card-for-plus-pro-and-business',
  },
  gemini: {
    note: 'Standard Workspace alone does not include Antigravity. Check your usage limit and turn off extra credit spending.',
    url: 'https://antigravity.google/docs/plans/',
  },
  claude: {
    note: 'Claude may charge usage credits for third-party tools. Confirm your plan covers this use of Claude Code with credits disabled.',
    url: 'https://support.claude.com/en/articles/13189465-log-in-to-your-claude-account',
  },
  grok: {
    note: 'This connects Grok Build. Your Grok Bot workspace stays separate. Turn off extra usage and prepaid credit spending.',
    url: 'https://docs.grok.com/build/agents-window/models-and-pricing',
  },
}
const catalog: Client[] = ['chatgpt', 'claude', 'gemini', 'grok', 'computer']
const titles = { ...names, computer: 'Computer' }
const tabs = ['All', 'Subscriptions', 'Computers', 'Connected']
function Icon({ id }: { id: Client }) {
  return id === 'computer' ? <Monitor size={14} /> : <ProviderLogo id={id} size={14} />
}
function Intro({ id, children }: { id: Client; children: React.ReactNode }) {
  return (
    <div className="ca-intro">
      <ProviderTile id={id} />
      <div>
        <h2>{titles[id]}</h2>
        <p>{children}</p>
      </div>
    </div>
  )
}
export function Connections({
  state,
  start,
  close,
  refresh,
  templates,
}: {
  templates?: () => void
  state: Snapshot
  start?: Destination
  close: () => void
  refresh: () => Promise<void>
}) {
  const saved = useSavedPage('connections')
  const restored = saved === 'computer' || saved === 'integrations' ? saved : models.find(id => id === saved)
  const [page, go] = useState<Client | 'integrations' | undefined>(
    start === 'bland_ai' || start === 'recallai' || typeof start === 'object' ? 'integrations' : start ?? restored,
  )
  const [setupKey, setup] = useState(false)
  const [signIn, launching] = useState<SignIn>()
  const [selectedApp, selectApp] = useState(() => (typeof start === 'object' ? appFor(start.app) : undefined))
  const [directory, setDirectory] = useState<{ configured?: boolean; catalog?: { total: number }; csrf?: string }>()
  const appCount = directory?.catalog?.total
  const [directoryError, failedDirectory] = useState(false)
  const [directoryAttempt, reloadDirectory] = useState(0)
  const [filter, setFilter] = useState(0)
  usePagePosition('connections', page ?? 'index', page ? '.ca-scroll' : '.cg-list')
  const [view, setView] = useState('All')
  const place = useRef<{ top: number; key?: string }>({ top: 0 })
  const accounts = useAppStates(directory, state.csrf)
  const [query, search] = useState(
    start === 'bland_ai' ? 'Bland AI' : start === 'recallai' ? 'Recall.ai' : '',
  )
  const [account, setAccounts] = useState<Accounts>()
  const [computer, setComputer] = useState<Status>()
  const [error, report] = useState('')
  const [compError, problem] = useState('')
  const [loading, check] = useState(true)
  function retry() {
    reloadDirectory(n => n + 1)
    check(true)
    report('')
    problem('')
    load()
  }
  function load() {
    void Promise.all([
      request<Accounts>('/api/subscriptions')
        .then(setAccounts)
        .catch((e) => report(failure(e))),
      request<Status>('/api/computer')
        .then(setComputer)
        .catch((e) => problem(failure(e))),
    ]).finally(() => check(false))
  }
  useEffect(load, [])
  // Saving a Mac connection restarts the worker. Refresh the local catalog
  // token when returning to search, even before the next state update.
  useEffect(() => {
    if (page) return
    const controller = new AbortController()
    void request<{ configured?: boolean; catalog?: { total: number }; csrf?: string }>(
      '/api/integrations',
      undefined,
      undefined,
      controller.signal,
    )
      .then((data) => {
        if (controller.signal.aborted) return
        setDirectory(data)
        failedDirectory(false)
      })
      .catch(() => {
        if (controller.signal.aborted) return
        setDirectory(undefined)
        failedDirectory(true)
      })
    return () => controller.abort()
  }, [page, state.csrf, directoryAttempt])
  const ticket = pending(account?.signIn) ? account?.signIn?.ticket : undefined
  const [delayed, setDelayed] = useState(false)
  useEffect(() => {
    if (!ticket) return
    const abort = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    let failures = 0
    async function watch() {
      try {
        const next = await request<Accounts>('/api/subscriptions', undefined, undefined, abort.signal)
        if (abort.signal.aborted) return
        setDelayed(false)
        failures = 0
        setAccounts((prev) => (prev?.signIn?.ticket === ticket && pending(prev?.signIn) ? next : prev))
        if (!pending(next.signIn)) {
          void refresh()
          return
        }
      } catch {
        if (abort.signal.aborted) return
        if (++failures >= 2) setDelayed(true)
      }
      timer = setTimeout(watch, 1200)
    }
    timer = setTimeout(watch, 650)
    return () => {
      clearTimeout(timer)
      abort.abort()
    }
  }, [refresh, ticket])
  const linked = (id: Client) => (id === 'computer' ? !!computer?.configured : !!state.providers[id].ready)
  const connected = catalog.filter(linked)
  const info = account?.providers.find((p) => p.id === page)
  const keywords = (id: Client) =>
    id === 'computer'
      ? 'shared computer hetzner server host'
      : names[id] +
        ' ' +
        clients[id] +
        ' subscription ' +
        (id === 'chatgpt' ? 'OpenAI' : id === 'gemini' ? 'Google' : id === 'grok' ? 'xAI' : 'Anthropic')
  const results = catalog.filter((id) => {
    if (
      (filter === 3 && !linked(id)) ||
      (filter === 1 && id === 'computer') ||
      (filter === 2 && id !== 'computer')
    )
      return false
    const terms = keywords(id)
    return terms.toLowerCase().includes(query.trim().toLowerCase())
  })
  function describe(id: Client) {
    const active = linked(id)
    const item = account?.providers.find((p) => p.id === id)
    const attempt =
      id !== 'computer' && (active || item?.enabled)
        ? lastAttempt(state.providers[id])
        : undefined
    const detail =
      ticket && account?.signIn?.provider === id
        ? connectsByCode(id as Model)
          ? 'Finishing sign-in…'
          : 'Finishing sign-in on this Mac…'
        : id === 'computer'
          ? computer
            ? computer.host + ' · ' + computer.name + ' · Online'
            : 'Server unavailable'
          : state.providers[id].quotaHold
            ? 'Usage limit · skipped on new tasks'
            : active
              ? 'Signed in with ' + clients[id]
              : item?.enabled
                ? 'Check ' + clients[id] + ' sign-in'
                : clients[id] +
                  ' · ' +
                  (item ? (item.installed ? 'Installed' : 'Install required') : 'Subscription')
    return { active, attempt, detail }
  }
  const err = page === 'computer' ? compError : error
  const appQuery = query.trim().toLowerCase() === 'composio' ? '' : query.trim()
  if (page === 'integrations')
    return (
      <Overlay close={close} label="Connect apps" variant="connect">
        <Integrations
          csrf={directory?.csrf ?? state.csrf}
          initialSearch={appQuery}
          initialApp={selectedApp}
          initialKey={setupKey}
          initialSignIn={signIn}
          initialConnected={filter === 3}
          back={() => {
            selectApp(undefined)
            setup(false)
            launching(undefined)
            go(undefined)
          }}
          close={close}
        />
      </Overlay>
    )
  if (__BRANDED__ && !page)
    return (
      <Overlay close={close} label="Connect apps" variant="connect">
        <AppGallery
          rows={catalog.map((id) => {
            const { active, attempt, detail } = describe(id)
            const unknown = id === 'computer' && loading && !computer
            return {
              id,
              group: id === 'computer' ? 'Computer' : 'Models',
              name: titles[id],
              detail: unknown ? 'Checking…' : detail,
              note: attempt && 'Last attempt · ' + attempt.label + ', ' + attempt.time,
              terms: keywords(id),
              active,
              busy: unknown || (!!ticket && account?.signIn?.provider === id),
              icon: <ProviderTile id={id} />,
              open: () => go(id),
            }
          })}
          local={directory}
          fallback={state.csrf}
          accounts={accounts}
          view={view}
          setView={setView}
          query={query}
          search={search}
          place={place}
          addKey={() => {
            setup(true)
            go('integrations')
          }}
          openApp={(app, launch) => {
            if (launch) launching(startLink(app, directory?.csrf ?? state.csrf))
            setFilter(0)
            selectApp(app)
            go('integrations')
          }}
          browse={(connected) => {
            setFilter(connected ? 3 : 0)
            selectApp(undefined)
            go('integrations')
          }}
          templates={templates}
          problem={!!(error || compError || directoryError)}
          retry={retry}
          waiting={delayed && !!ticket}
          close={close}
        />
      </Overlay>
    )
  return (
    <Overlay close={close} label="Connect apps" variant="connect">
      <div className="ca-shell">
        <div className="ca-top">
          {page && (
            <button className="ca-back" onClick={() => go(undefined)}>
              <ArrowLeft size={17} />
              Connect apps
            </button>
          )}
          <button className="icon" aria-label="Close dialog" onClick={close}>
            <X size={20} />
          </button>
        </div>
        <div className="ca-scroll" key={page || 'index'}>
          {delayed && ticket && (
            <p className="ca-error" role="alert">
              {account?.signIn && connectsByCode(account.signIn.provider)
                ? 'Reconnecting to check your sign-in…'
                : 'Reconnecting to your Mac to check sign-in…'}
            </p>
          )}
          {!page ? (
            <>
              <div className="ca-heading">
                <h2>Connect apps</h2>
                <button onClick={() => setFilter(3)} className="ca-count">
                  <span>
                    {connected.slice(0, 4).map((id) => (
                      <i key={id}>
                        <Icon id={id} />
                      </i>
                    ))}
                  </span>
                  Connections <ChevronRight size={15} />
                </button>
              </div>
              <label className="ca-search">
                <Search size={16} />
                <input
                  type="search"
                  placeholder="Search apps, subscriptions, computers…"
                  aria-label="Search apps"
                  maxLength={128}
                  autoComplete="off"
                  value={query}
                  onChange={(e) => search(e.target.value)}
                />
              </label>
              <div className="ca-tabs">
                {tabs.map((t, i) => (
                  <button key={t} aria-pressed={filter === i} onClick={() => setFilter(i)}>
                    {t}
                  </button>
                ))}
              </div>
              {(filter === 0 || filter === 3) && (
                <ComposioEntry
                  total={appCount}
                  query={appQuery}
                  connected={filter === 3}
                  open={() => go('integrations')}
                />
              )}
              {!!results.length && results.some((id) => id !== 'computer') && <h3>Model subscriptions</h3>}
              {results.map((id) => {
                const { active, attempt, detail } = describe(id)
                return (
                  <div key={id}>
                    {id === 'computer' && <h3>Shared computer</h3>}
                    <button
                      className="ca-row"
                      onClick={() => go(id)}
                      aria-label={(active ? 'Manage ' : 'Connect ') + titles[id]}
                      aria-description={
                        attempt ? detail + '. Last attempt · ' + attempt.label + ', ' + attempt.time : detail
                      }
                    >
                      <ProviderTile id={id} />
                      <span>
                        <b>{titles[id]}</b>
                        <small>{detail}</small>
                        {attempt && (
                          <small className="ca-activity" title={attempt.time}>
                            Last attempt · {attempt.label}
                          </small>
                        )}
                      </span>
                      <span className={'ca-cta' + (active ? ' active' : '')}>
                        {active ? (
                          <>
                            <Check size={14} />
                            Manage
                          </>
                        ) : (
                          'Connect'
                        )}
                      </span>
                    </button>
                  </div>
                )
              })}
              {filter === 0 && !!appCount && (
                <AppMatches
                  csrf={directory?.csrf ?? state.csrf}
                  query={appQuery}
                  open={(app) => {
                    selectApp(app)
                    go('integrations')
                  }}
                  all={() => go('integrations')}
                />
              )}
              {!results.length && (
                <div className="ca-empty">
                  {query
                    ? appCount && filter === 0
                      ? ''
                      : 'No matching subscriptions or computers'
                    : 'No connections yet for subscriptions or computers'}
                  <button
                    className="pill"
                    onClick={() => {
                      setFilter(0)
                      search('')
                    }}
                  >
                    Show all apps
                  </button>
                </div>
              )}
              {(error || compError) && (
                <div className="ca-error" role="alert">
                  Some connections are unavailable. <button onClick={retry}>Retry</button>
                </div>
              )}
            </>
          ) : page === 'computer' && computer ? (
            <>
              <h2>Computer</h2>
              <HostDetails initial={computer} count={state.bots.length} />
              {state.ownComputer && state.phoneAlerts === undefined && (
                <OwnComputerSetup computer={state.ownComputer} csrf={state.csrf} />
              )}
            </>
          ) : page !== 'computer' && account && info ? (
            <Subscription
              key={info.id}
              info={info}
              account={account}
              state={state}
              onSave={async (data) => {
                setAccounts(data)
                await refresh()
              }}
            />
          ) : (
            <div className="ca-empty">
              {loading ? 'Checking connection…' : err || 'Connection details unavailable.'}
              {!loading && (
                <button className="pill" onClick={retry}>
                  Retry
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </Overlay>
  )
}

function PlanRules({ id }: { id: Model }) {
  return (
    <a className="ca-plan" href={planChecks[id].url} target="_blank" rel="noopener noreferrer">
      Check plan rules <ArrowUpRight size={13} />
    </a>
  )
}

function Subscription({
  info,
  account,
  state,
  onSave,
}: {
  info: ProviderInfo
  account: Accounts
  state: Snapshot
  onSave: (a: Accounts) => Promise<void>
}) {
  const { id } = info
  const [model, setModel] = useState(info.model || '')
  const [confirmed, confirm] = useState(false)
  const [working, work] = useState('')
  const [message, note] = useState('')
  const [error, report] = useState('')
  const [cmd, command] = useState('')
  const [copied, copy] = useState(false)
  const [method, setMethod] = useState<'device' | 'browser'>('device')
  const alert = useRef<HTMLParagraphElement>(null)
  useEffect(() => {
    if (error) alert.current?.scrollIntoView({ block: 'nearest' })
  }, [error])
  const ready = state.providers[id].ready
  const native = account.canLaunch && info.installed && !state.remote && (id === 'chatgpt' || id === 'claude')
  const signIn = account.signIn?.provider === id ? account.signIn : undefined
  const running = pending(signIn)
  // Rhare's code login predates the optional support flag. A paired phone
  // can only view subscriptions, even when the host supports code login.
  const byCode = (account.codeSignIn === undefined || account.codeSignIn === true) &&
    connectsByCode(id) && info.installed && state.phoneAlerts === undefined
  const [disconnected, setDisconnected] = useState(false)
  const fresh = disconnected || signIn?.phase === 'failed'
  const other = !signIn && pending(account.signIn) ? account.signIn?.provider : undefined
  const attempt = lastAttempt(state.providers[id])
  const hold = state.providers[id].quotaHold
  async function send(action: string, selected = method, more?: object) {
    work(action)
    report('')
    note('')
    copy(false)
    try {
      if (action === 'check' && !info.enabled) {
        const current = await request<Accounts>('/api/subscriptions')
        if (!current.providers.find((p) => p.id === id)?.installed)
          report('Client not found yet. Check the installation on the RGOS host.')
        await onSave(current)
        return
      }
      const data = await request<Accounts>(
        '/api/subscriptions',
        {
          provider: id,
          action,
          ...(id === 'chatgpt' && (action === 'login' || action === 'prepare') ? { method: selected } : {}),
          ...(action === 'connect' ? { confirmed, ...(fresh && { fresh: true }) } : {}),
          ...(action === 'cancelSignIn' ? { ticket: signIn?.ticket } : {}),
          ...(action === 'enable' ? { confirmed, model: model.trim() } : {}),
          ...(action === 'releaseQuota' ? { since: hold?.since } : {}),
          ...(action === 'signInCode' ? { ticket: signIn?.ticket } : {}),
          ...more,
        },
        state.csrf,
      )
      if (action === 'disable') setDisconnected(true)
      if (data.command) command(data.command)
      if (action === 'disable' || action === 'enable' || action === 'connect') {
        command('')
        confirm(false)
      }
      await onSave(data)
      note(action === 'check' ? 'Sign-in checked. No task was sent.' : data.message || '')
    } catch (e) {
      report(failure(e))
    } finally {
      work('')
    }
  }
  return (
    <>
      <Intro id={id}>
        {ready
          ? 'Signed in with ' + clients[id]
          : running
            ? 'Sign-in in progress'
            : clients[id] +
              ' · ' +
              (info.enabled ? 'Sign-in required' : info.installed ? 'Ready to set up' : 'Client required')}
      </Intro>
      {(info.enabled || info.managed || ready) && (
        <section className="ca-configured" aria-labelledby="ca-model-label">
          <span id="ca-model-label">Configured model</span>
          <PlanRules id={id} />
          <b>{info.needsModel ? info.model || 'No model selected' : 'Official client default'}</b>
        </section>
      )}
      {(info.enabled || ready) && (
        <div className="ca-attempt">
          <span>Last {names[id]} attempt across all bots</span>
          {attempt ? (
            <div>
              <b>{attempt.label}</b>
              <time dateTime={attempt.iso}>{attempt.time}</time>
            </div>
          ) : (
            <b>No attempts recorded</b>
          )}
          <span>Check usage and billing with {names[id]}.</span>
        </div>
      )}
      {hold && (
        <section className="ca-box ca-hold" aria-label="Usage limit">
          <b>Skipped on new tasks</b>
          <small>Limit reported {new Date(hold.since).toLocaleString()}</small>
          <p>
            Your bots have paused {names[id]}. Check your remaining usage before trying again. Signing in won’t clear the limit.
          </p>
          {state.phoneAlerts !== undefined ? (
            <small>Use the Mac to allow future tasks.</small>
          ) : (
            <button className="pill" disabled={!!working} onClick={() => send('releaseQuota')}>
              <RefreshCw size={15} />
              {working === 'releaseQuota' ? 'Updating…' : 'Allow future tasks'}
            </button>
          )}
          <small>
            Choose Resume in chat to try again. If it works, your bots can use {names[id]} again.
          </small>
        </section>
      )}
      {info.managed ? (
        <div className="ca-box">
          <b>Managed by the host</b>
          <p>{state.providers[id].reason}. Change this connection on the server.</p>
        </div>
      ) : (
        <>
          {!ready && !info.enabled && native && (
            <div className="ca-box ca-browser">
              {running ? (
                <>
                  <b role="status">
                    {signIn?.phase === 'checking'
                      ? 'Checking your existing sign-in…'
                      : signIn?.phase === 'verifying'
                        ? 'Verifying sign-in…'
                        : 'Finish signing in on your Mac'}
                  </b>
                  <p>
                    {signIn?.phase === 'browser'
                      ? 'Complete the ' +
                        (id === 'claude' ? 'Claude Code' : 'OpenAI') +
                        ' sign-in in your default browser. RGOS will connect automatically.'
                      : 'We’ll check your account without sending a message or starting a task.'}
                  </p>
                  <button className="pill" disabled={!!working} onClick={() => send('cancelSignIn')}>
                    Cancel sign-in
                  </button>
                </>
              ) : other ? (
                <p role="status">
                  Finish or cancel {names[other]} sign-in before connecting {names[id]}.
                </p>
              ) : (
                <>
                  <b>Use your {names[id]} plan</b>
                  <p>
                    {fresh
                      ? 'Connect again to choose your account in the browser. RGOS will verify the new sign-in.'
                      : 'We check your ' +
                        clients[id] +
                        ' sign-in. If needed, we’ll open your browser.'}
                  </p>
                  <p>
                    {planChecks[id].note} <PlanRules id={id} />
                  </p>
                  {signIn?.phase === 'failed' && (
                    <p className="ca-error" role="alert">
                      {signIn.error || 'Sign-in did not finish. Please try again.'}
                    </p>
                  )}
                  <label className="ca-check">
                    <input
                      type="checkbox"
                      checked={confirmed}
                      disabled={!!working}
                      onChange={(event) => confirm(event.target.checked)}
                    />
                    <span>
                      My plan covers this use. I’ve blocked extra charges, credit spending and automatic
                      top-ups.
                    </span>
                  </label>
                  <button
                    className="pill primary"
                    disabled={!!working || !confirmed}
                    onClick={() => send('connect')}
                  >
                    {working ? 'Checking…' : id === 'claude' ? 'Connect Claude Code' : 'Connect ChatGPT'}{' '}
                    <ArrowUpRight size={16} />
                  </button>
                </>
              )}
            </div>
          )}
          {!ready && !info.enabled && byCode &&
            (other ? (
              <p role="status" className="ca-note">
                Finish or cancel {names[other]} sign-in before connecting {names[id]}.
              </p>
            ) : (
              <ConnectByCode
                id={id}
                signIn={signIn}
                working={working}
                plan={
                  <>
                    {planChecks[id].note} <PlanRules id={id} />
                  </>
                }
                send={(action, more) => send(action, method, more)}
              />
            ))}
          {ready && connectsByCode(id) && state.phoneAlerts === undefined && (
            <LetBotsUse id={id} state={state} refresh={() => onSave(account)} />
          )}
          {!ready && !info.enabled && !native && !byCode && (
            <>
              <div className="ca-box">
                <b>
                  {info.installed
                    ? 'Sign in with ' + clients[id]
                    : connectsByCode(id) && state.remote
                      ? names[id] + ' is not on your server yet'
                      : 'Install ' + clients[id]}
                </b>
                {info.installed && id === 'chatgpt' && (
                  <div className="ca-tabs ca-method" role="group" aria-label="Sign-in method">
                    {(['device', 'browser'] as const).map((next) => (
                      <button
                        key={next}
                        aria-pressed={method === next}
                        disabled={!!working}
                        onClick={() => {
                          if (method === next) return
                          setMethod(next)
                          note('')
                          report('')
                          command('')
                          copy(false)
                          if (cmd) void send('prepare', next)
                        }}
                      >
                        {next === 'device' ? 'Device code' : 'Browser'}
                      </button>
                    ))}
                  </div>
                )}
                <p>
                  {!info.installed
                    ? connectsByCode(id) && state.remote
                      ? names[id] + ' isn’t set up yet. Ask Claude on your Mac to add it, then check again.'
                      : 'Install the official app on the computer running RGOS, then check again.'
                    : id === 'chatgpt'
                      ? method === 'device'
                        ? 'Open the link in Terminal. Enter the code on OpenAI’s page. If needed, enable device code login in ChatGPT security settings.'
                        : 'Sign in with ChatGPT in the browser that Codex opens.'
                      : id === 'claude'
                        ? 'Sign in through your browser. If it shows a code, paste it into Claude Code’s Terminal prompt when asked.'
                        : 'Use the official app on the computer running RGOS. Your password stays with the service.'}
                </p>
                <div className="ca-actions">
                  {!info.installed ? (
                    <>
                      {!(connectsByCode(id) && state.remote) && (
                      <a className="pill primary" href={info.installUrl} target="_blank" rel="noreferrer">
                        Get {clients[id]} <ArrowUpRight size={15} />
                      </a>
                      )}
                      <button disabled={!!working} className="pill" onClick={() => send('check')}>
                        {working ? 'Checking…' : 'Check again'}
                      </button>
                    </>
                  ) : (
                    <>
                      {account.canLaunch && (
                        <button disabled={!!working} className="pill primary" onClick={() => send('login')}>
                          <Terminal size={16} />
                          {working === 'login' ? 'Opening…' : 'Open sign-in'}
                        </button>
                      )}
                      <button
                        disabled={!!working}
                        onClick={() => send('prepare')}
                        className={'pill' + (!account.canLaunch ? ' primary' : '')}
                      >
                        Show command
                      </button>
                    </>
                  )}
                </div>
                {cmd && (
                  <div className="ca-command">
                    <code>{cmd}</code>
                    <button
                      aria-label="Copy command"
                      className="icon"
                      onClick={async () => {
                        try {
                          await navigator.clipboard.writeText(cmd)
                          copy(true)
                        } catch {
                          report('Select the command to copy it manually.')
                        }
                      }}
                    >
                      {copied ? <Check /> : <Copy />}
                    </button>
                  </div>
                )}
                {(cmd || info.installed) && (
                  <small>
                    {id === 'chatgpt'
                      ? 'Codex saves this sign-in in your private RGOS profile.'
                      : id === 'claude'
                        ? 'On Mac, Claude Code uses a separate keychain entry for RGOS.'
                        : 'Native clients may share your Mac keychain. A separate macOS account keeps them isolated.'}
                  </small>
                )}
              </div>
              {info.installed && (
                <div className="ca-box">
                  <b>Use my subscription</b>
                  <p>
                    {planChecks[id].note} <PlanRules id={id} />
                  </p>
                  {info.needsModel && (
                    <label className="ca-input">
                      Included {names[id]} model ID
                      <input
                        autoComplete="off"
                        placeholder={id === 'grok' ? 'grok-…' : 'gemini-…'}
                        value={model}
                        onChange={(e) => {
                          setModel(e.target.value)
                          confirm(false)
                        }}
                      />
                    </label>
                  )}
                  <label className="ca-check">
                    <input type="checkbox" checked={confirmed} onChange={(e) => confirm(e.target.checked)} />
                    <span>
                      My plan includes this use. I blocked credit spending, extra charges and automatic
                      top-ups.
                    </span>
                  </label>
                  <button
                    className="pill primary"
                    disabled={!!working || !confirmed || (info.needsModel && !model.trim())}
                    onClick={() => send('enable')}
                  >
                    {working === 'enable' ? 'Verifying…' : 'Verify and connect'}
                  </button>
                  <small>RGOS checks sign-in. Only {names[id]} can confirm billing.</small>
                </div>
              )}
            </>
          )}
          {(info.enabled || ready) && (
            <div className="ca-box">
              <b>{ready ? 'Account access' : 'Check your sign-in'}</b>
              <p>
                {ready
                  ? 'Disconnecting removes access for future tasks. You stay signed in to ' +
                    clients[id] +
                    ' on the host.'
                  : 'Your saved connection is unavailable. Check again or disconnect to start a new sign-in.'}
              </p>
              <div className="ca-actions">
                <button className="pill" onClick={() => send('check')} disabled={!!working}>
                  <RefreshCw size={14} />
                  {working === 'check' ? 'Checking…' : ready ? 'Check sign-in' : 'Check again'}
                </button>
                <button className="pill danger" disabled={!!working} onClick={() => send('disable')}>
                  Disconnect {names[id]}
                </button>
              </div>
            </div>
          )}
        </>
      )}
      {(error || message) && (
        <p ref={alert} role={error ? 'alert' : 'status'} className={error ? 'ca-error' : 'ca-note'}>
          {error || message}
        </p>
      )}
      <div className="ca-foot">
        <ShieldCheck size={15} />
        Each bot only sends requests to the AIs you choose for it.
      </div>
    </>
  )
}
