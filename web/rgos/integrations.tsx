import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { ArrowLeft, ArrowUpRight, ChevronRight, RefreshCw, Search, ShieldCheck, X } from 'lucide-react'
import { failure, request } from './client'
import { AppTile, sources } from './app-icons'
import './connections.css'

declare const __BRANDED__: boolean

const endpoint = '/api/integrations'
const statusLabel = {
  catalog: 'Directory',
  connected: 'Signed in',
  disconnected: 'Not connected',
  expired: 'Sign in again',
  pending: 'Pending',
  no_auth: 'No sign-in needed',
  setup_required: 'Setup required',
}
const accountChecks = {
  choose: {
    title: 'Multiple private accounts available',
    note: 'Choose the account when you read an item or review a Gmail draft. The final four characters identify the connection in Composio.',
  },
  verified: {
    title: 'One private account verified',
    note: 'RGOS checked account details only. Access to individual items still depends on app permissions.',
  },
  multiple: {
    title: 'Multiple accounts found',
    note: 'Keep one active private account for this app and owner in Composio. Then check again. RGOS won’t choose between accounts.',
  },
  missing: {
    title: 'No active private account',
    note: 'Check the owner ID on your host and the private connection in Composio. Then check again.',
  },
  disabled: {
    title: 'Connection disabled',
    note: 'Check that the app, account and authentication settings are enabled in Composio. Then check again.',
  },
  mismatch: {
    title: 'Account could not be verified',
    note: 'Check that the app in Composio uses the intended owner’s active private account. Then check again.',
  },
}
export type Toolkit = {
  slug: string
  name: string
  description: string
  status: keyof typeof statusLabel
  account?: keyof typeof accountChecks
}
type Directory = {
  configured: boolean
  nativeSetup?: boolean
  csrf?: string
  catalog?: { total: number; updated: string }
}
export type AccountChoice = { handle: string; label: string }
export function AccountPicker({
  choices,
  connection,
  select,
  disabled,
}: {
  choices: AccountChoice[]
  connection: string
  select: (value: string) => void
  disabled: boolean
}) {
  return (
    <label>
      <span className="rp-label">Choose a Composio account</span>
      <select
        className="rp-input"
        value={connection}
        required
        disabled={disabled}
        onChange={(e) => select(e.target.value)}
      >
        <option value="">Select account</option>
        {choices.map((c) => (
          <option key={c.handle} value={c.handle}>
            {c.label}
          </option>
        ))}
      </select>
      <span className="rp-detail">
        Listed by profile, connection date and last four characters of the connection ID.
      </span>
    </label>
  )
}
type Connection = { profile: number; slug: string; state: string }
function Profiles({ rows }: { rows: Connection[] }) {
  const ids = [...new Set(rows.map((row) => row.profile))]
  return (
    <details className="ca-profiles">
      <summary>
        {ids.length} profiles · {rows.filter((row) => row.state === 'connected').length} of {rows.length}{' '}
        connections active
      </summary>
      {ids.map((id) => (
        <section key={id}>
          <h3>Profile {id}</h3>
          {rows
            .filter((row) => row.profile === id)
            .map((row, i) => (
              <div key={i}>
                <span>{row.slug}</span>
                <small>{row.state}</small>
              </div>
            ))}
        </section>
      ))}
    </details>
  )
}
type Page = {
  connections?: Connection[]
  items: Toolkit[]
  nextCursor: string | null
  source?: 'catalog'
  total?: number
  updated?: string
}
const count = (n: number) => n.toLocaleString('en-US')

export function capability(app: Toolkit) {
  if (app.slug === 'bland_ai') return 'Approved phone calls'
  if (app.slug === 'recallai') return 'Approved meeting attendance'
  if (app.slug === 'gmail') return 'Read excerpts and save drafts'
  const source = sources.find((source) => source.slug === app.slug)
  if (source) return source.meeting?.read ?? (source.creator ? source.button : 'Read excerpts')
  if (app.status === 'catalog') return 'Composio app'
  return app.status === 'no_auth' ? 'No chat tools' : 'Sign-in only'
}

export function ComposioEntry({
  total,
  query,
  connected,
  open,
}: {
  total?: number
  query: string
  connected: boolean
  open: () => void
}) {
  return (
    <button className="ca-row ca-app-entry" onClick={open}>
      <AppTile slug="" />
      <span>
        <b>{connected ? 'Connected apps' : 'Apps via Composio'}</b>
        <small>
          {query
            ? 'Search Composio for “' + query + '”'
            : connected
              ? 'Check accounts in Composio'
              : total
                ? count(total) + ' apps · Search the directory'
                : 'Email, calendars, files and more'}
        </small>
      </span>
      <span className="ca-cta">
        {query ? 'Search' : 'Browse'} <ChevronRight size={13} />
      </span>
    </button>
  )
}

// Inline matches come exclusively from the packaged public directory.
// Typing a search on the connections screen never contacts Composio.
export function AppMatches({
  csrf,
  query,
  open,
  all,
}: {
  csrf: string
  query: string
  open: (app: Toolkit) => void
  all: () => void
}) {
  const [result, show] = useState<{ term: string; data: Page }>()
  useEffect(() => {
    const c = new AbortController()
    const timer = setTimeout(
      () => {
        void request<Page>(endpoint, { action: 'catalog', search: query, connected: false }, csrf, c.signal)
          .then((data) => {
            if (!c.signal.aborted) show({ term: query, data })
          })
          .catch(() => {})
      },
      query ? 160 : 0,
    )
    return () => {
      clearTimeout(timer)
      c.abort()
    }
  }, [query, csrf])
  if (!result || result.term !== query || !result.data.items.length) return null
  return (
    <>
      <h3>{query ? 'Matching apps' : 'Apps via Composio'}</h3>
      {result.data.items.slice(0, 6).map((app) => (
        <button key={app.slug} className="ca-row" onClick={() => open(app)}>
          <AppTile slug={app.slug} />
          <span>
            <b>{app.name}</b>
            <small>{capability(app)}</small>
          </span>
          <span className="ca-cta">
            Details <ChevronRight size={13} />
          </span>
        </button>
      ))}
      {(result.data.total ?? 0) > 6 && (
        <button className="ca-link" onClick={all}>
          See all {count(result.data.total!)} apps <ChevronRight size={14} />
        </button>
      )}
    </>
  )
}

function Setup({
  native,
  csrf,
  retry,
  busy,
  compact = false,
}: {
  native?: boolean
  csrf: string
  retry: () => void
  busy: boolean
  compact?: boolean
}) {
  const [note, report] = useState('')
  const [pending, start] = useState(false)
  async function setup() {
    start(true)
    try {
      await request(endpoint, { action: 'openSetup' }, csrf)
      report('Finish in the Mac window. After the restart, choose Check again.')
    } catch (e) {
      report(failure(e))
    } finally {
      start(false)
    }
  }
  return (
    <div className={'ca-box' + (compact ? ' ca-compact-setup' : '')}>
      {!compact && <b>Composio is not configured</b>}
      <p>
        {native
          ? 'Save your Composio project key and owner ID in Mac Keychain to connect accounts.'
          : 'On the Mac, choose RGOS → Connect Composio… to save your project key and owner ID in Keychain.'}
      </p>
      {(!compact || native) && <small>Saving restarts the private server. Finish active tasks first.</small>}
      <div className="ca-actions">
        {native && (
          <button className="pill primary" disabled={pending} onClick={setup}>
            Set up Composio
          </button>
        )}
        <button className="pill" disabled={busy || pending} onClick={retry}>
          Check again
        </button>
        {!compact && (
          <a
            className="ca-link"
            href="https://docs.composio.dev/docs/quickstart"
            target="_blank"
            rel="noopener noreferrer"
          >
            Composio setup <ArrowUpRight size={14} />
          </a>
        )}
      </div>
      {note && <small role="status">{note}</small>}
    </div>
  )
}
const help = {
  catalog:
    'Browse the public directory. Check this app in your project to see which connections are available.',
  connected:
    'Composio reports an active connection. You can manage or revoke access in your Composio project.',
  disconnected: 'Create a private sign-in link. Review the requested permissions before allowing access.',
  expired: 'This connection is inactive. Sign in again to renew access.',
  pending: 'Finish signing in, then check the connection. If your link expired, create a new one.',
  no_auth: 'This app does not require a connected account.',
  setup_required:
    'Managed sign-in is unavailable for this app. Review its authentication settings in your Composio project.',
}
function Detail({
  app,
  update,
  csrf,
  readButton,
}: {
  app: Toolkit
  update: (app: Toolkit) => void
  csrf: string
  readButton?: string
}) {
  const [busy, setBusy] = useState('')
  const [link, setLink] = useState('')
  const [error, setError] = useState('')
  const [checked, setChecked] = useState(false)
  const reader = sources.find((source) => source.slug === app.slug)
  const signedIn = app.status === 'connected'
  const check = app.account && accountChecks[app.account]
  const canLink = ['disconnected', 'expired', 'pending'].includes(app.status)
  const pending = useRef<AbortController | null>(null)
  useEffect(() => () => pending.current?.abort(), [])
  async function act(action: 'connect' | 'status') {
    if (pending.current) return
    const controller = new AbortController()
    pending.current = controller
    if (app.account) update({ ...app, account: undefined })
    setBusy(action)
    setError('')
    setChecked(false)
    try {
      const body = { action, slug: app.slug }
      if (action === 'connect') {
        const { url } = await request<{ url: string }>(endpoint, body, csrf, controller.signal)
        if (controller.signal.aborted) return
        const target = new URL(url)
        if (
          !['https://connect.composio.dev', 'https://app.composio.dev'].includes(target.origin) ||
          !target.pathname.startsWith('/link/') ||
          target.username ||
          target.password
        )
          throw Error('Could not verify the sign-in link.')
        setLink(target.href)
      } else {
        const current = await request<Toolkit>(endpoint, body, csrf, controller.signal)
        if (controller.signal.aborted) return
        if (current.slug !== app.slug) throw Error('Could not verify this app.')
        if (current.status !== 'pending') setLink('')
        update(current)
        setChecked(true)
      }
    } catch (e) {
      if (!controller.signal.aborted) setError(failure(e))
    } finally {
      pending.current = null
      if (!controller.signal.aborted) setBusy('')
    }
  }
  return (
    <>
      <div className="ca-intro">
        <AppTile slug={app.slug} />
        <div>
          <h2>{app.name}</h2>
          <p>Via Composio · {capability(app)}</p>
        </div>
      </div>
      {reader?.creator || reader?.meeting ? (
        <p className="ca-body">
          {reader.scope}. {reader.creator ?? reader.meeting?.note} RGOS only reads these details. Check any
          broader permissions requested at sign-in.
        </p>
      ) : (
        app.description && <p className="ca-body">{app.description}</p>
      )}
      <div className="ca-box">
        <b role="status">
          {busy === 'status'
            ? 'Checking connection…'
            : error
              ? 'Connection not confirmed'
              : (check?.title ?? (checked ? 'Checked · ' : '') + statusLabel[app.status])}
        </b>
        <p>
          {link
            ? 'Open the private link yourself. Come back here after signing in and check the connection.'
            : (check?.note ??
              (reader && signedIn
                ? 'Check for one active private account. This checks account details in Composio without opening your content.'
                : help[app.status]))}
        </p>
        <div className="ca-actions">
          {link ? (
            <a className="pill primary" href={link} target="_blank" rel="noopener noreferrer">
              Open sign-in <ArrowUpRight size={14} />
            </a>
          ) : (
            canLink && (
              <button disabled={!!busy} className="pill primary" onClick={() => act('connect')}>
                {busy === 'connect' ? 'Preparing…' : 'Create sign-in link'}
              </button>
            )
          )}
          <button className="pill" disabled={!!busy} onClick={() => act('status')}>
            <RefreshCw size={14} />
            {busy === 'status' ? 'Checking…' : 'Check connection'}
          </button>
        </div>
        {link && (
          <button className="ca-link" onClick={() => setLink('')}>
            Dismiss link
          </button>
        )}
        {error && (
          <p role="alert" className="ca-error">
            {error}
          </p>
        )}
      </div>
      <p className="ca-foot">
        <ShieldCheck size={14} />
        {check && app.account !== 'verified'
          ? 'No app content was opened. You can manage connections in your Composio project.'
          : readButton
            ? 'Your draft stays in chat. Return to the reader and choose “' +
              readButton +
              '” when you’re ready to fetch an excerpt.'
            : ['bland_ai', 'recallai'].includes(app.slug)
              ? 'In a direct chat choose Chat tools → Calls and meetings to review a request. Calls and meetings can incur provider charges.'
              : app.slug === 'gmail'
                ? 'Use Add from apps in chat to review excerpts. On a direct answer, choose Create Gmail draft to edit and approve an unsent copy.'
                : reader
                  ? 'Use Add from apps in chat to review excerpts before sending.'
                  : 'No chat tools are available for this app yet.'}
      </p>
    </>
  )
}

export function Integrations({
  csrf: snapshotToken,
  initialSearch,
  initialApp,
  initialConnected,
  reader,
  back,
  close,
}: {
  csrf: string
  initialSearch: string
  initialApp?: Toolkit
  initialConnected: boolean
  reader?: (typeof sources)[number]
  back: () => void
  close: () => void
}) {
  const [directory, setDirectory] = useState<Directory>()
  // Native setup can replace the worker before the live feed reconnects.
  // Read the new local token with the directory, without replaying any action.
  const csrf = directory?.csrf ?? snapshotToken
  const configured = directory?.configured
  const catalog = directory?.catalog
  const [offline, browse] = useState(false)
  const [starting, begin] = useState(!!initialApp)
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState('')
  const [query, setQuery] = useState(initialSearch)
  const [connected, setConnected] = useState(initialConnected)
  const [page, setPage] = useState<Page>()
  const [term, setTerm] = useState(initialSearch)
  const [selected, setSelected] = useState<Toolkit | undefined>(initialApp)
  const scroller = useRef<HTMLDivElement>(null)
  const scrollTop = useRef(0)
  // An app opened from the Rhare gallery goes straight back to it.
  const direct = __BRANDED__ && !!initialApp && selected?.slug === initialApp.slug

  // An individual reader checks only its app. Never forward its query to setup.
  async function load(search: string, linked: boolean, cursor?: string, signal?: AbortSignal, local = false) {
    setBusy(true)
    setError('')
    if (!cursor) {
      setPage(undefined)
      setTerm(search)
      setConnected(linked)
    }
    try {
      const result = await request<Directory>(endpoint, undefined, undefined, signal)
      if (signal?.aborted) return
      setDirectory(result)
      const token = result.csrf ?? snapshotToken
      const useCatalog = !result.configured || local
      browse(useCatalog)
      if (!result.configured && (reader || !result.catalog || linked)) return
      if (reader) {
        const app = await request<Toolkit>(endpoint, { action: 'status', slug: reader.slug }, token, signal)
        if (signal?.aborted) return
        if (app.slug !== reader.slug) throw Error('Could not verify this app.')
        setSelected(app)
        return
      }
      const data = await request<Page>(
        endpoint,
        { action: useCatalog ? 'catalog' : 'list', search, connected: linked, cursor },
        token,
        signal,
      )
      if (signal?.aborted) return
      const items = new Map((cursor ? page?.items : [])?.map((app) => [app.slug, app]))
      for (const item of data.items) if (!linked || item.status === 'connected') items.set(item.slug, item)
      setPage({
        ...data,
        items: [...items.values()],
        nextCursor: data.nextCursor === cursor ? null : data.nextCursor,
      })
    } catch (e) {
      if (!signal?.aborted) setError(failure(e))
    } finally {
      if (!signal?.aborted) {
        setBusy(false)
        begin(false)
      }
    }
  }
  // Opening a local match or refreshing Directory must not silently send
  // the search to Composio. The owner can explicitly switch to All apps.
  const openDirectory = useEffectEvent((signal: AbortSignal) =>
    load(initialSearch, initialConnected, undefined, signal, initialApp?.status === 'catalog' || (__BRANDED__ && !!initialApp)),
  )
  function reload(search: string) {
    return load(search, connected, undefined, undefined, offline && !connected)
  }
  useEffect(() => {
    const controller = new AbortController()
    queueMicrotask(() => {
      if (!controller.signal.aborted) void openDirectory(controller.signal)
    })
    return () => controller.abort()
  }, [])
  const selectedSlug = selected?.slug
  useEffect(() => {
    if (scroller.current) scroller.current.scrollTop = selectedSlug ? 0 : scrollTop.current
  }, [selectedSlug])
  function update(app: Toolkit) {
    // A delayed status response must not reopen a panel the owner left.
    setSelected((current) => (current?.slug === app.slug ? app : current))
    setPage(
      (prev) =>
        prev && {
          ...prev,
          items: prev.items
            // Reopen an account with a fresh check before showing a success.
            .map((a) =>
              a.slug === app.slug
                ? { ...app, account: app.account === 'verified' ? undefined : app.account }
                : a,
            )
            .filter((a) => !connected || a.status === 'connected'),
        },
    )
  }
  return (
    <div className={reader ? 'ca-shell ca-reader' : 'ca-shell'}>
      <div className="ca-top">
        <button className="ca-back" onClick={() => (selected && !reader && !direct ? setSelected(undefined) : back())}>
          <ArrowLeft size={17} />
          {reader ? 'Back to reader' : selected && !direct ? 'Composio apps' : 'Connect apps'}
        </button>
        <button className="icon" aria-label="Close dialog" onClick={close}>
          <X size={20} />
        </button>
      </div>
      <div className="ca-scroll ca-directory" ref={scroller}>
        {selected?.status === 'catalog' && !configured ? (
          <>
            <div className="ca-intro">
              <AppTile slug={selected.slug} />
              <div>
                <h2>{selected.name}</h2>
                <p>{capability(selected)}</p>
              </div>
            </div>
            <p className="ca-body">
              This is a directory listing. Sign in through Composio before using an app.
            </p>
            {!starting && (
              <Setup
                native={directory?.nativeSetup}
                csrf={csrf}
                busy={busy}
                retry={() => {
                  setSelected(undefined)
                  void load(term, false, undefined, undefined, !!term)
                }}
              />
            )}
            {error && (
              <p role="alert" className="ca-error">
                {error}
              </p>
            )}
          </>
        ) : selected ? (
          <>
            <Detail
              key={selected.slug}
              app={reader ? { ...selected, name: reader.name } : selected}
              readButton={reader?.button}
              update={update}
              csrf={csrf}
            />
            {reader &&
              selected.status === 'connected' &&
              (selected.account === 'verified' || selected.account === 'choose') && (
                <button className="pill primary ca-next" onClick={back}>
                  Return to {reader.name}
                </button>
              )}
          </>
        ) : (
          <>
            <div className="ca-heading">
              <h2>{reader ? 'Connect ' + reader.name : 'Composio apps'}</h2>
              {configured && !reader && (
                <button
                  className="icon"
                  aria-label="Refresh apps"
                  title="Refresh apps"
                  disabled={busy}
                  onClick={() => reload(term)}
                >
                  <RefreshCw size={16} />
                </button>
              )}
            </div>
            {page?.connections && !reader && <Profiles rows={page.connections} />}
            {configured === false && (reader || !catalog || connected) && (
              <Setup
                native={directory?.nativeSetup}
                csrf={csrf}
                busy={busy}
                retry={() => void load(term, connected)}
              />
            )}
            {(configured || catalog) && !reader && (
              <>
                <form
                  className="ca-search"
                  onSubmit={(e) => {
                    e.preventDefault()
                    if (!busy) void reload(query.trim())
                  }}
                >
                  <Search size={16} />
                  <input
                    type="search"
                    aria-label="Search Composio"
                    placeholder="Search apps"
                    value={query}
                    maxLength={128}
                    autoComplete="off"
                    spellCheck={false}
                    onChange={(e) => setQuery(e.target.value)}
                  />
                  <button className="ca-cta" disabled={busy}>
                    Search
                  </button>
                </form>
                <div className="ca-tabs">
                  <button
                    aria-pressed={!connected && (!configured || !offline)}
                    disabled={busy}
                    onClick={() => load(term, false)}
                  >
                    All apps
                  </button>
                  <button aria-pressed={connected} disabled={busy} onClick={() => load(term, true)}>
                    Connected
                  </button>
                  {catalog && configured && (
                    <button
                      aria-pressed={offline}
                      disabled={busy}
                      onClick={() => load(term, false, undefined, undefined, true)}
                    >
                      Directory
                    </button>
                  )}
                </div>
                {catalog && offline && !connected ? (
                  <>
                    <p className="ca-body ca-count-apps">
                      {count(page?.total ?? catalog.total)} {term ? 'matching apps' : 'apps'} · Composio
                      directory
                    </p>
                    {!configured && (
                      <Setup
                        compact
                        native={directory?.nativeSetup}
                        csrf={csrf}
                        busy={busy}
                        retry={() => void load(term, connected, undefined, undefined, !!term)}
                      />
                    )}
                  </>
                ) : (
                  configured && (
                    <p className="ca-body">
                      Signed in shows the status in Composio. Open an app to check the account. Use Add from
                      apps in chat to preview supported content.
                    </p>
                  )
                )}
                {term && <h3>Results for “{term}”</h3>}
                {page?.items.map((app) => (
                  <button
                    key={app.slug}
                    className="ca-row"
                    disabled={busy}
                    onClick={() => {
                      scrollTop.current = scroller.current?.scrollTop ?? 0
                      setSelected(app)
                    }}
                  >
                    <AppTile slug={app.slug} />
                    <span>
                      <b>{app.name}</b>
                      <small>
                        {app.status !== 'disconnected' &&
                          app.status !== 'catalog' &&
                          (app.account && app.account !== 'verified'
                            ? 'Check account'
                            : statusLabel[app.status]) + ' · '}
                        {capability(app)}
                      </small>
                    </span>
                    <span className="ca-cta">
                      {['disconnected', 'expired'].includes(app.status) ? 'Connect' : 'Details'}
                    </span>
                  </button>
                ))}
                {!busy && page?.items.length === 0 && (
                  <div className="ca-empty">
                    {term ? 'No matching apps' : connected ? 'No connected apps' : 'No apps available'}
                    <button
                      className="pill"
                      onClick={() => {
                        setQuery('')
                        void load('', false, undefined, undefined, offline && !connected)
                      }}
                    >
                      Show all apps
                    </button>
                  </div>
                )}
                {!busy && !error && page?.nextCursor && (
                  <button
                    className="pill ca-next"
                    onClick={() => load(term, connected, page.nextCursor!, undefined, offline)}
                  >
                    Show more apps
                  </button>
                )}
              </>
            )}
            {busy && (
              <div className="ca-note" role="status">
                Checking Composio…
              </div>
            )}
            {error && (
              <div className="ca-error" role="alert">
                {error}{' '}
                <button
                  onClick={() => load(term, connected, page?.nextCursor || undefined, undefined, offline)}
                >
                  Retry
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  )
}
