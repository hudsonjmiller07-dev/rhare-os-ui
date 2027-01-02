// The Rhare OS app gallery: the first page of Connect apps. Every pill opens
// for an app opens setup, its own sign-in, or the connected account.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { Menu } from '@base-ui/react/menu'
import { ArrowUpRight, Check, ChevronDown, ChevronRight, LoaderCircle, Search, X } from 'lucide-react'
import { AppTile, sources } from '../app-icons'
import { request } from '../client'
import { capability, type Toolkit } from '../integrations'
import { Character, characterFor } from './characters'

declare const __BRANDED__: boolean

const endpoint = '/api/integrations'
type Listing = { items: Toolkit[]; total?: number; nextCursor: string | null; connections?: { slug: string; state: string }[] }
type Local = { configured?: boolean; catalog?: { total: number }; csrf?: string }
export type GalleryRow = {
  id: string
  group: 'Models' | 'Computer'
  name: string
  detail: string
  note?: string
  terms: string
  active: boolean
  busy: boolean
  icon: ReactNode
  open: () => void
}

// Which accounts are already connected. This sends no search text and opens no
// content. It asks again whenever the owner comes back to the gallery.
export function useAppStates(local: Local | undefined, fallback: string) {
  const [attempt, retry] = useState(0)
  const [result, settle] = useState<{ local: Local | undefined; states: Map<string, Toolkit>; more: boolean; complete: boolean }>()
  const [failed, fail] = useState(false)
  const configured = __BRANDED__ && !!local?.configured
  useEffect(() => {
    if (!configured) return
    const controller = new AbortController()
    request<Listing>(
      endpoint,
      { action: 'list', search: '', connected: true },
      local?.csrf ?? fallback,
      controller.signal,
    )
      .then((page) => {
        if (controller.signal.aborted) return
        const states = new Map<string, Toolkit>()
        for (const app of page.items) if (app.status === 'connected') states.set(app.slug, app)
        for (const { slug, state } of page.connections ?? [])
          if (!states.has(slug) || (state === 'pending' && states.get(slug)?.status === 'expired'))
            states.set(slug, { slug, name: slug, description: '', status: state === 'pending' ? 'pending' : 'expired' })
        fail(false)
        settle({ local, states, more: !!page.nextCursor, complete: !!page.connections })
      })
      .catch(() => {
        if (!controller.signal.aborted) fail(true)
      })
    return () => controller.abort()
    // A new directory answer is the signal to look again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [local, configured, attempt])
  const current = configured && !failed && result?.local === local ? result : undefined
  return {
    configured,
    states: current?.states,
    more: current?.more,
    complete: current?.complete,
    failed: configured && failed,
    checking: configured && !current && !failed,
    retry: () => {
      fail(false)
      retry((n) => n + 1)
    },
  }
}

type App = { slug: string; name: string; group: string; blurb: string }
const blurbs: Record<string, string> = {
  gmail: 'Read mail and save drafts.',
  googlecalendar: 'See your next events.',
  googledocs: 'Read text from a document.',
  googlesheets: 'Read cells from a spreadsheet.',
  googleslides: 'Read text from a presentation.',
  googledrive: 'Find your files.',
  slack: 'Read a message from its link.',
  notion: 'Read text from a page.',
  github: 'Read issues and pull requests.',
  linear: 'Read an issue and its status.',
  asana: 'Read a task and its notes.',
  trello: 'Read a card and its due date.',
  youtube: 'See your channel and recent uploads.',
  instagram: 'Read captions from your posts.',
  tiktok: 'See your latest videos and counts.',
  canva: 'See your recently edited designs.',
  pinterest: 'Read Pins you own.',
  threads: 'Read your own posts.',
  googlemeet: 'Read transcripts from past meetings.',
  zoom: 'Read AI meeting summaries.',
  fathom: 'Read recording summaries.',
}
const homes: Record<string, string> = {
  gmail: 'Communication',
  slack: 'Communication',
  github: 'Developer tools',
  linear: 'Developer tools',
}
// Only apps the chat can really use. The rest stay in the full directory.
const apps: App[] = [
  ...sources.map((app) => ({
    slug: app.slug,
    name: app.name,
    group:
      homes[app.slug] ?? (app.creator ? 'Design & media' : app.meeting ? 'Meetings' : 'Productivity'),
    blurb: blurbs[app.slug] ?? app.scope,
  })),
  { slug: 'bland_ai', name: 'Bland AI', group: 'Communication', blurb: 'Make phone calls you approve.' },
  { slug: 'recallai', name: 'Recall.ai', group: 'Meetings', blurb: 'Send a bot to meetings you approve.' },
]
const picks = ['googlecalendar', 'gmail', 'googledocs', 'googlesheets', 'slack', 'googledrive']
const recommended = picks.flatMap((slug) => apps.find((app) => app.slug === slug) ?? [])
const main = ['Models', 'Computer', 'Productivity', 'Communication', 'Design & media', 'Developer tools']
const extra = ['Meetings']
const headings: Record<string, string> = { Models: 'AI models' }
const count = (n: number) => n.toLocaleString('en-US')

function useMatches(query: string, csrf: string, enabled: boolean) {
  const [result, show] = useState<{ term: string; items: Toolkit[]; total: number }>()
  useEffect(() => {
    if (!query || !enabled) return
    const controller = new AbortController()
    const timer = setTimeout(() => {
      request<Listing>(endpoint, { action: 'catalog', search: query, connected: false }, csrf, controller.signal)
        .then((page) => ({ items: page.items, total: page.total ?? page.items.length }))
        .catch(() => ({ items: [], total: 0 }))
        .then((page) => {
          if (!controller.signal.aborted) show({ term: query, ...page })
        })
    }, 160)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [query, csrf, enabled])
  return enabled && query ? (result?.term === query ? result : undefined) : { items: [], total: 0 }
}

function Row({
  id,
  icon,
  name,
  detail,
  note,
  action,
  busy,
  done,
  open,
}: {
  id: string
  icon: ReactNode
  name: string
  detail: string
  note?: string
  action: string
  busy?: boolean
  done?: boolean
  open: () => void
}) {
  return (
    <button
      type="button"
      className="cg-row"
      data-key={id}
      aria-label={action + ' ' + name}
      aria-description={[busy && 'Checking', detail, note].filter(Boolean).join('. ')}
      onClick={open}
    >
      {icon}
      <span className="cg-words">
        <b>{name}</b>
        <small>{detail}</small>
      </span>
      <span className={'cg-cta' + (busy ? ' busy' : '')}>
        {busy ? <LoaderCircle size={11} className="spin" /> : done && <Check size={13} />}
        {action}
      </span>
    </button>
  )
}

function Section({ title, all, children }: { title: string; all?: () => void; children: ReactNode }) {
  return (
    <section className="cg-section" aria-label={title}>
      <div className="cg-title">
        <h3>{title}</h3>
        {all && (
          <button type="button" aria-label={'View all, ' + title} onClick={all}>
            View all
          </button>
        )}
      </div>
      <div className="cg-grid">{children}</div>
    </section>
  )
}

export function AppGallery({
  rows,
  local,
  fallback,
  accounts,
  view,
  setView,
  query,
  search,
  place,
  addKey,
  openApp,
  browse,
  templates,
  problem,
  retry,
  waiting,
  close,
}: {
  rows: GalleryRow[]
  local?: Local
  fallback: string
  accounts: ReturnType<typeof useAppStates>
  view: string
  setView: (view: string) => void
  query: string
  search: (query: string) => void
  place: RefObject<{ top: number; key?: string }>
  addKey: () => void
  openApp: (app: Toolkit, launch: boolean) => void
  browse: (connected: boolean) => void
  templates?: () => void
  problem: boolean
  retry: () => void
  waiting: boolean
  close: () => void
}) {
  const shell = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const term = query.trim()
  const total = local?.catalog?.total ?? 0
  const found = useMatches(term, local?.csrf ?? fallback, total > 0)
  const { states, checking, configured, complete } = accounts

  // Come back to the same spot, on the row that was opened.
  useLayoutEffect(() => {
    const { top, key } = place.current
    if (list.current) list.current.scrollTop = top
    if (key)
      list.current
        ?.querySelector<HTMLElement>('[data-key="' + CSS.escape(key) + '"]')
        ?.focus({ preventScroll: true })
    place.current.key = undefined
  }, [place])
  const leave = (key: string, go: () => void) => () => {
    place.current = { top: list.current?.scrollTop ?? 0, key }
    go()
  }
  function choose(next: string) {
    setView(next)
    search('')
    if (list.current) list.current.scrollTop = 0
  }

  const linked = rows.filter((row) => row.active)
  const online = [...(states?.values() ?? [])].filter((app) => app.status === 'connected')
  const known = (slug: string) => apps.find((app) => app.slug === slug)
  const label = checking ? 'Checking…' : linked.length + online.length + (accounts.more ? '+' : '') + ' connected'

  const model = (row: GalleryRow) => (
    <Row
      key={row.id}
      {...row}
      busy={row.busy}
      done={row.active}
      action={row.active ? 'Manage' : 'Connect'}
      open={leave(row.id, row.open)}
    />
  )
  const service = (slug: string, name: string, blurb?: string, section = '') => {
    // A project lists every account it has, so an app it leaves out is not connected.
    const status = states?.get(slug)?.status ?? (configured && complete ? 'disconnected' : 'catalog')
    const app: Toolkit = { slug, name, description: '', status }
    return (
      <Row
        key={slug}
        id={section + slug}
        icon={<AppTile slug={slug} />}
        name={name}
        detail={
          status === 'expired'
            ? 'Sign in again.'
            : status === 'pending'
              ? 'Finish signing in.'
              : (blurb ?? capability(app))
        }
        busy={checking}
        done={status === 'connected'}
        action={
          status === 'connected'
            ? 'Manage'
            : status === 'expired'
              ? 'Reconnect'
              : status === 'pending'
                ? 'Finish'
                : configured ? 'Connect' : 'Set up'
        }
        open={leave(section + slug, () => openApp(app, configured && status !== 'connected'))}
      />
    )
  }
  const group = (name: string, limit?: number) =>
    name === 'Models' || name === 'Computer'
      ? rows.filter((row) => row.group === name).map(model)
      : apps
          .filter((app) => app.group === name)
          .slice(0, limit)
          .map((app) => service(app.slug, app.name, app.blurb))

  let body: ReactNode
  if (term) {
    const words = term.toLowerCase()
    const hits = [
      ...rows.filter((row) => (row.name + ' ' + row.terms).toLowerCase().includes(words)).map(model),
      ...apps
        .filter((app) => (app.name + ' ' + app.slug + ' ' + app.group).toLowerCase().includes(words))
        .map((app) => service(app.slug, app.name, app.blurb)),
    ]
    const others = found?.items.filter((app) => !known(app.slug)) ?? []
    body = (
      <>
        {!!hits.length && <Section title="Results">{hits}</Section>}
        {!!others.length && (
          <Section title="More apps">{others.slice(0, 6).map((app) => service(app.slug, app.name))}</Section>
        )}
        {!hits.length && !others.length && (
          <div className="cg-empty">
            <p>{found ? 'No apps match “' + term + '”' : 'Searching…'}</p>
            {found && (
              <button type="button" className="cg-pill" onClick={() => search('')}>
                Clear search
              </button>
            )}
          </div>
        )}
        {(configured || (found?.total ?? 0) > 6) && (
          <button type="button" className="cg-more" onClick={leave('', () => browse(false))}>
            {(found?.total ?? 0) > 6
              ? 'See all ' + count(found!.total) + ' matching apps'
              : 'Search all apps for “' + term + '”'}
            <ChevronRight size={14} />
          </button>
        )}
        <span className="cg-sr" role="status">
          {found ? hits.length + Math.min(others.length, 6) + ' results' : ''}
        </span>
      </>
    )
  } else if (view === 'Connected') {
    const empty = !linked.length && !online.length
    body = (
      <>
        {empty ? (
          <div className="cg-empty">
            <p>{checking ? 'Checking your apps…' : 'Nothing connected yet'}</p>
            <button type="button" className="cg-pill" onClick={() => choose('All')}>
              Show all apps
            </button>
          </div>
        ) : (
          <Section title="Connected">
            {linked.map(model)}
            {online.map((app) => service(app.slug, known(app.slug)?.name ?? app.name, known(app.slug)?.blurb))}
          </Section>
        )}
        <button type="button" className="cg-more" onClick={leave('', () => browse(true))}>
          Check app accounts <ChevronRight size={14} />
        </button>
      </>
    )
  } else if (view !== 'All') body = <Section title={headings[view] ?? view}>{group(view)}</Section>
  else
    body = (
      <>
        <Section title="Recommended for you" all={leave('', () => browse(false))}>
          {recommended.map((app) => service(app.slug, app.name, app.blurb, 'top-'))}
        </Section>
        {[...main, ...extra].map((name) => (
          <Section key={name} title={headings[name] ?? name} all={() => choose(name)}>
            {group(name, 6)}
          </Section>
        ))}
        {total > 0 && (
          <button type="button" className="cg-more" onClick={leave('', () => browse(false))}>
            Browse all {count(total)} apps <ChevronRight size={14} />
          </button>
        )}
      </>
    )

  const pill = (name: string, className?: string) => (
    <button
      key={name}
      type="button"
      className={'cg-pill ' + (className ?? '')}
      aria-pressed={!term && view === name}
      onClick={(e) => {
        choose(name)
        e.currentTarget.scrollIntoView({ block: 'nearest', inline: 'nearest' })
      }}
    >
      {name}
    </button>
  )
  const hidden = !term && [...extra, 'Connected'].includes(view)
  return (
    <div className="cg" ref={shell}>
      <button type="button" className="icon cg-close" aria-label="Close dialog" onClick={close}>
        <X size={18} />
      </button>
      <div className="cg-head">
        <h2>Connect apps</h2>
        <button
          type="button"
          className="cg-count"
          aria-pressed={!term && view === 'Connected'}
          onClick={() => choose(view === 'Connected' ? 'All' : 'Connected')}
        >
          <span className="cg-stack" aria-hidden="true">
            {[
              ...linked.map((row) => <i key={row.id}>{row.icon}</i>),
              ...online.map((app) => (
                <i key={app.slug}>
                  <AppTile slug={app.slug} />
                </i>
              )),
            ].slice(0, 4)}
          </span>
          {label}
          <ChevronRight size={15} />
        </button>
      </div>
      <div className="cg-bar">
        <label className="cg-search">
          <Search size={15} />
          <input
            type="search"
            placeholder="Search across apps and models"
            aria-label="Search apps"
            maxLength={128}
            autoComplete="off"
            spellCheck={false}
            value={query}
            onChange={(e) => {
              search(e.target.value)
              if (list.current) list.current.scrollTop = 0
            }}
          />
        </label>
        {templates && (
          <button type="button" className="cg-pill cg-templates" onClick={templates}>
            <Character icon={characterFor('templates')} color="#f4f4f4" size={18} />
            Bot templates
            <ArrowUpRight size={14} />
          </button>
        )}
      </div>
      <div className="cg-pills" role="group" aria-label="App category">
        {pill('All')}
        {main.map((name) => pill(name))}
        {extra.map((name) => pill(name, 'cg-inline'))}
        <Menu.Root modal={false}>
          <Menu.Trigger className="cg-pill cg-overflow" data-chosen={hidden || undefined}>
            {hidden ? view : 'More'}
            <ChevronDown size={14} />
          </Menu.Trigger>
          <Menu.Portal container={shell}>
            <Menu.Positioner side="bottom" align="end" sideOffset={6} collisionPadding={10} className="menu-pos">
              <Menu.Popup className="menu cg-menu">
                {extra.map((name) => (
                  <Menu.Item key={name} onClick={() => choose(name)}>
                    {name}
                    {view === name && <Check className="trailing" />}
                  </Menu.Item>
                ))}
                <Menu.Item onClick={() => choose('Connected')}>
                  Connected
                  {view === 'Connected' && <Check className="trailing" />}
                </Menu.Item>
                {total > 0 && (
                  <Menu.Item onClick={leave('', () => browse(false))}>All {count(total)} apps</Menu.Item>
                )}
              </Menu.Popup>
            </Menu.Positioner>
          </Menu.Portal>
        </Menu.Root>
      </div>
      <div className="cg-list" ref={list}>
        {local && (term || !['Models', 'Computer'].includes(view)) && (
          <div className="cg-setup">
            {configured ? (
              <p>Connect opens the app’s sign-in through Composio. Review access, then return here.</p>
            ) : (
              <>
                <p>For work apps, save your Composio project key once. Then sign in to each app.</p>
                <button type="button" className="cg-pill" onClick={leave('', addKey)}>Add your connection key</button>
              </>
            )}
          </div>
        )}
        {waiting && (
          <p className="cg-alert" role="alert">
            Reconnecting to your Mac to check sign-in…
          </p>
        )}
        {problem && (
          <p className="cg-alert" role="alert">
            Some connections are unavailable.{' '}
            <button type="button" onClick={retry}>
              Retry
            </button>
          </p>
        )}
        {accounts.failed && (
          <p className="cg-alert" role="alert">
            Couldn’t check your apps. Check your connection and the project key, then retry.{' '}
            <button type="button" onClick={accounts.retry}>
              Retry
            </button>
          </p>
        )}
        {!term && view === 'All' && (
          <div className="cg-card">
            <button type="button" onClick={() => choose('Connected')}>
              Connected <span>{checking ? 'Checking…' : label.split(' ')[0]}</span>
              <ChevronRight size={17} />
            </button>
            {templates && (
              <button type="button" onClick={templates}>
                Bot templates <span />
                <ChevronRight size={17} />
              </button>
            )}
          </div>
        )}
        {body}
      </div>
    </div>
  )
}
