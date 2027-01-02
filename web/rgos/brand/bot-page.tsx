import { useSavedPage, usePagePosition } from './device-place'
import { Suspense, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react'
import { ChevronRight, CreditCard, FileText, Globe, Key, Library, Lock, Monitor, Pencil, Sparkles, StickyNote, Terminal, UserRound, X } from 'lucide-react'
import { names, request, type Action, type Bot, type Snapshot, type Thread } from '../client'
import type { Destination } from '../connections'
import type { HostStatus } from '../bot-computer'
import { Avatar, ProviderLogo, botColor } from '../marks'
import { AppTile } from '../app-icons'
import { BotVoice } from '../bot-voice'
import { useReadAloud } from '../read-aloud'
import { catalog } from '../skill-catalog'
import { lazyPanel } from '../panels'
import './bot-page.css'

// The full settings page for one bot. It sits over the chat, beside the chat
// list on a computer and as a full sheet on a phone. It only gathers what the
// existing panels already do: every row opens the panel that owns the setting.
const Skills = lazyPanel('Skills', () => import('../skills'))
const BotComputer = lazyPanel('Bot computer', () => import('../bot-computer'))
const ChatMemory = lazyPanel('Chat memory', () => import('../chat-memory'))

export type BotPageProps = {
  bot: Bot
  thread: Thread // the bot's direct chat
  state: Snapshot
  action: Action
  covered: boolean // another dialog is open on top; lists refresh when it closes
  close: () => void
  edit: (bot: Bot, avatar?: boolean) => void
  connect: (to?: Destination) => void
  vault?: () => void
  vaultSettings: () => void
  importMemory: () => void
  jump: (messageId: string) => void
}
type Tool = 'computer' | 'memory' | { skill?: string; source?: string }
type App = { slug: string; name: string; status: string }
type Entry = { id: string; kind: string; label: string }

const small = '(max-width: 699px)'
const layers = 'dialog[open],[role="dialog"],[role="alertdialog"],[role="menu"]:not([data-closed]),[role="listbox"]'
const kinds: Record<string, [string, typeof Globe]> = {
  login: ['Login', Globe],
  payment: ['Payment method', CreditCard],
  contact: ['Contact info', UserRound],
  env: ['Env secret', Terminal],
}
const tabs = ['Settings', 'Knowledge'] as const
const plural = (n: number, one: string) => n + ' ' + one + (n === 1 ? '' : 's')

// A skill or note goes into the message box for review, exactly as if typed.
const messageBox = () => {
  const box = document.querySelector<HTMLTextAreaElement>('.workspace > main .composer textarea')
  return box && !box.readOnly && !box.disabled ? box : undefined
}
const room = () => {
  const box = messageBox()
  return box ? Math.max(0, 16000 - box.value.length - 94) : 0
}
function type(text: string) {
  const box = messageBox()
  if (!box) return
  const next = (box.value ? box.value + '\n\n' : '') + text
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set?.call(box, next)
  box.dispatchEvent(new Event('input', { bubbles: true }))
}

function useLoaded<T>(load: ((signal: AbortSignal) => Promise<T>) | undefined, skip: boolean, key: string) {
  const [value, set] = useState<T>()
  const [failed, fail] = useState(false)
  const latest = useRef(load)
  useEffect(() => {
    latest.current = load
  })
  useEffect(() => {
    if (skip || !latest.current) return
    const controller = new AbortController()
    latest.current(controller.signal).then(
      (next) => {
        if (controller.signal.aborted) return
        set(next)
        fail(false)
      },
      () => {
        if (!controller.signal.aborted) fail(true)
      },
    )
    return () => controller.abort()
  }, [skip, key])
  return { value, failed }
}

function Group({ title, add, more, note, children }: { title: string; add?: () => void; more?: string; note?: ReactNode; children: ReactNode }) {
  return (
    <section className="bpg-group" aria-label={title}>
      <div className="bpg-label">
        <h3>{title}</h3>
        {add && (
          <button type="button" aria-label={(more ?? 'Add') + ' · ' + title} onClick={add}>
            {more ?? 'Add'}
          </button>
        )}
      </div>
      <div className="bpg-card">{children}</div>
      {note && <p className="bpg-note">{note}</p>}
    </section>
  )
}
function Item({ icon, title, note, end, click }: { icon?: ReactNode; title: string; note?: string; end?: ReactNode; click?: () => void }) {
  const body = (
    <>
      {icon && <span className="bpg-icon">{icon}</span>}
      <span className="bpg-text">
        <span dir="auto">{title}</span>
        {note && <small dir="auto">{note}</small>}
      </span>
      {end ?? (click && <ChevronRight className="bpg-go" size={16} aria-hidden="true" />)}
    </>
  )
  return click ? (
    <button type="button" className="bpg-row" onClick={click}>
      {body}
    </button>
  ) : (
    <div className="bpg-row">{body}</div>
  )
}
// Long lists start short so the page stays easy to scan.
function Rows({ items, empty }: { items: ReactNode[]; empty: string }) {
  const [all, show] = useState(false)
  if (!items.length) return <p className="bpg-empty">{empty}</p>
  return (
    <>
      {all ? items : items.slice(0, 5)}
      {items.length > 5 && (
        <button type="button" className="bpg-more" aria-expanded={all} onClick={() => show(!all)}>
          {all ? 'Show less' : 'Show all ' + items.length}
        </button>
      )}
    </>
  )
}

export default function BotPage({ bot, thread, state, action, covered, close, edit, connect, vault, vaultSettings, importMemory, jump }: BotPageProps) {
  const saved = useSavedPage('bot')
  const [tab, choose] = useState<(typeof tabs)[number]>(saved === 'Knowledge' ? saved : 'Settings')
  usePagePosition('bot', tab, '.bpg-scroll')
  const [tool, open] = useState<Tool>()
  const [leaving, leave] = useState(false)
  const [phone, resize] = useState(() => matchMedia(small).matches)
  const page = useRef<HTMLElement>(null)
  const dismiss = useRef<HTMLButtonElement>(null)
  const opener = useRef<Element | null>(null)
  const timer = useRef(0)
  const { sample } = useReadAloud()

  useLayoutEffect(() => {
    opener.current ??= document.activeElement
    dismiss.current?.focus({ preventScroll: true })
    return () => clearTimeout(timer.current)
  }, [])
  useEffect(() => {
    const query = matchMedia(small)
    const change = () => resize(query.matches)
    query.addEventListener('change', change)
    return () => query.removeEventListener('change', change)
  }, [])
  function finish(then?: () => void) {
    timer.current = 0
    close()
    // The chat is hidden until this page is gone.
    requestAnimationFrame(() => {
      if (then) return then()
      if (document.querySelector(layers)) return
      const from = opener.current
      const target = from instanceof HTMLElement && from !== document.body && from.isConnected ? from : undefined
      target?.focus({ preventScroll: true })
      if (!target || document.activeElement !== target)
        document.getElementById('details-toggle')?.focus({ preventScroll: true })
    })
  }
  function exit() {
    if (timer.current) return
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return finish()
    leave(true)
    timer.current = window.setTimeout(finish, phone ? 220 : 130)
  }
  useEffect(() => {
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return
      if ([...document.querySelectorAll(layers)].some((layer) => layer !== page.current)) return
      event.preventDefault()
      exit()
    }
    // Run first, so the details panel underneath stays open.
    window.addEventListener('keydown', escape, true)
    return () => window.removeEventListener('keydown', escape, true)
  })

  const paused = covered || !!tool
  const apps = useLoaded<App[]>(
    async (signal) => {
      const path = '/api/integrations'
      const setup = await request<{ configured: boolean; csrf?: string }>(path, undefined, undefined, signal)
      if (!setup.configured) return []
      // The directory pages large projects. Keep one tile per app even if
      // multiple connected accounts appear on different pages.
      const apps = new Map<string, App>()
      const seen = new Set<string>()
      let cursor: string | null = null
      do {
        const page: { items: App[]; nextCursor?: string | null } = await request(
          path,
          { action: 'list', search: '', connected: true, ...(cursor && { cursor }) },
          setup.csrf ?? state.csrf,
          signal,
        )
        for (const item of page.items) if (item.status === 'connected') apps.set(item.slug, item)
        cursor = page.nextCursor ?? null
        if (!cursor || seen.has(cursor)) break
        seen.add(cursor)
      } while (!signal.aborted)
      return [...apps.values()]
    },
    paused,
    state.csrf,
  )
  const secrets = useLoaded<Entry[]>(
    vault && ((signal) => request<Entry[]>('/api/vault', { action: 'list' }, state.csrf, signal)),
    paused,
    state.csrf,
  )
  const host = useLoaded<HostStatus>(
    (signal) => request<HostStatus>('/api/computer/bot?botId=' + encodeURIComponent(bot.id), undefined, undefined, signal),
    paused,
    bot.id,
  )

  const connectors = [
    ...bot.order
      .filter((id) => state.providers[id]?.ready)
      .map((id) => (
        <Item
          key={id}
          icon={<ProviderLogo id={id} size={20} />}
          title={names[id]}
          note={state.providers[id].quotaHold ? 'Usage limit reached' : 'Model subscription'}
          click={() => connect(id)}
        />
      )),
    ...(apps.value ?? []).map((app) => (
      <Item key={app.slug} icon={<AppTile slug={app.slug} />} title={app.name} note="Connected app" click={() => connect('integrations')} />
    )),
  ]
  const entries = (secrets.value ?? []).map((entry) => {
    const [kind, Icon] = kinds[entry.kind] ?? ['Vault item', Key]
    return <Item key={entry.id} icon={<Icon size={17} />} title={entry.label} note={kind} click={vault} />
  })
  const library = catalog(state.skills)
  const own = library.filter((skill) => !skill.id.startsWith('builtin-') && !skill.archived)
  const builtIn = library.filter((skill) => skill.id.startsWith('builtin-')).length
  const imported = state.runs.filter((run) => run.importedNote && run.threadId === thread.id).length
  const references = [
    bot.library && (
      <Item
        key="library"
        icon={<Library size={17} />}
        title="Reference library"
        note={plural(bot.library.sources, 'source') + (bot.library.enabled ? '' : ' · Unavailable with the current models')}
      />
    ),
    imported > 0 && (
      <Item key="notes" icon={<StickyNote size={17} />} title="Imported notes" note={plural(imported, 'note')} click={() => open('memory')} />
    ),
  ].filter(Boolean)

  function arrows(event: KeyboardEvent) {
    const at = tabs.indexOf(tab)
    const next = { ArrowLeft: 1 - at, ArrowRight: 1 - at, Home: 0, End: 1 }[event.key]
    if (next === undefined) return
    event.preventDefault()
    choose(tabs[next])
    document.getElementById('bpg-' + tabs[next])?.focus()
  }
  const done = () => open(undefined)
  const color = botColor(bot)
  const computer = host.failed ? 'Unavailable' : host.value ? 'Online · ' + host.value.os : 'Checking…'
  return (
    <section
      ref={page}
      className="bot-page"
      role={phone ? 'dialog' : 'region'}
      aria-modal={phone || undefined}
      aria-label="Bot settings"
      data-leaving={leaving || undefined}
      style={{ '--bot': color } as CSSProperties}
    >
      <button type="button" ref={dismiss} className="bpg-close" aria-label="Close bot settings" title="Close" onClick={exit}>
        <X aria-hidden="true" />
      </button>
      <div className="bpg-scroll">
        <div className="bpg-banner" aria-hidden="true" />
        <div className="bpg-column">
          <header className="bpg-head">
            <button type="button" className="bpg-face" aria-label="Edit avatar" title="Edit avatar" onClick={() => edit(bot, true)}>
              <Avatar bot={bot} size={phone ? 90 : 64} state="idle" />
            </button>
            <h2 dir="auto">{bot.name}</h2>
            <p>
              <Lock size={14} aria-hidden="true" /> Private to you
            </p>
            <button type="button" className="bpg-edit" onClick={() => edit(bot, false)}>
              Edit
            </button>
          </header>
          <div role="tablist" aria-label="Bot settings" className="bpg-tabs" onKeyDown={arrows}>
            {tabs.map((name) => (
              <button
                key={name}
                type="button"
                role="tab"
                id={'bpg-' + name}
                aria-controls="bpg-view"
                aria-selected={tab === name}
                tabIndex={tab === name ? 0 : -1}
                onClick={() => choose(name)}
              >
                {name}
              </button>
            ))}
          </div>
          <div role="tabpanel" id="bpg-view" aria-labelledby={'bpg-' + tab} key={tab}>
            {tab === 'Settings' ? (
              <>
                <Group
                  title="Bot’s connectors"
                  add={() => connect()}
                  note={apps.failed ? 'Couldn’t check connected apps.' : !!apps.value?.length && 'Connected apps are shared by all your Bots.'}
                >
                  <Rows
                    items={connectors}
                    empty={apps.value || apps.failed ? 'No connectors yet. Connect an app for this Bot to use.' : 'Loading…'}
                  />
                </Group>
                {vault && (
                  <Group
                    title="Bot’s vault"
                    add={vault}
                    note={
                      <>
                        Shared by all your Bots. Manage items in{' '}
                        <button type="button" onClick={vaultSettings}>
                          <Key size={13} aria-hidden="true" style={{ display: 'inline' }} /> Settings › Vault
                        </button>
                      </>
                    }
                  >
                    <Rows
                      items={entries}
                      empty={
                        secrets.failed
                          ? 'Couldn’t open the vault. Open it to try again.'
                          : secrets.value
                            ? 'No vault items yet. Save a login or secret for your Bots to use.'
                            : 'Loading…'
                      }
                    />
                  </Group>
                )}
                <Group title="Devices">
                  <Item
                    title="Bot’s computer"
                    note={computer}
                    click={() => open('computer')}
                    end={
                      <span className="bpg-screen" aria-hidden="true">
                        <Monitor size={20} />
                      </span>
                    }
                  />
                  <Item title="Shared computer" note="Used by all your bots" click={() => connect('computer')} />
                </Group>
                <BotVoice bot={bot.id} sample={sample} />
              </>
            ) : (
              <>
                {state.skills && (
                  <Group
                    title="Skills"
                    add={() => open({ source: '' })}
                    note={
                      <>
                        {bot.name} can {own.length ? 'also ' : ''}use {plural(builtIn, 'built-in skill')} ·{' '}
                        <button type="button" onClick={() => open({})}>
                          Manage skills
                        </button>
                      </>
                    }
                  >
                    <Rows
                      empty="No saved skills yet"
                      items={own.map((skill) => (
                        <Item
                          key={skill.id}
                          icon={<Sparkles size={17} />}
                          title={skill.name}
                          note={skill.description || undefined}
                          click={() => open({ skill: skill.id })}
                        />
                      ))}
                    />
                  </Group>
                )}
                <Group title="References" add={importMemory}>
                  <Rows items={references} empty="No references yet. Import notes to add some." />
                </Group>
                <Group title="Profile" more="Edit" add={() => edit(bot, false)}>
                  {bot.instructions.trim() ? (
                    <Item icon={<FileText size={15} />} title={bot.instructions.trim().slice(0, 300)} click={() => edit(bot, false)} end={<></>} />
                  ) : (
                    <p className="bpg-empty">No instructions yet. Tell this bot what to do.</p>
                  )}
                </Group>
                <Group title="Memory">
                  <Item
                    icon={<Pencil size={15} />}
                    title="Notes and corrections"
                    note="What you asked this bot to remember"
                    click={() => open('memory')}
                  />
                </Group>
              </>
            )}
          </div>
        </div>
      </div>
      {tool && (
        <Suspense fallback={<span className="connection" role="status">Opening…</span>}>
          {tool === 'computer' ? (
            <BotComputer bot={bot} count={state.bots.length} close={done} />
          ) : tool === 'memory' ? (
            <ChatMemory
              state={state}
              thread={thread}
              action={action}
              close={done}
              importMemory={() => {
                done()
                importMemory()
              }}
              open={(id) => finish(() => jump(id))}
              draft={messageBox()?.value === '' ? (text) => finish(() => typeAndFocus(text)) : undefined}
            />
          ) : (
            <Skills
              skills={library}
              action={action}
              initial={tool.skill}
              source={tool.source}
              available={room()}
              close={done}
              apply={(skill) => finish(() => typeAndFocus('[Skill · ' + skill.name + ']\n' + skill.body))}
            />
          )}
        </Suspense>
      )}
    </section>
  )
}
function typeAndFocus(text: string) {
  type(text)
  messageBox()?.focus({ preventScroll: true })
}
