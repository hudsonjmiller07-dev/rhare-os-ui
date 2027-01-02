import { useSavedPage, usePagePosition } from './brand/device-place'
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
} from 'react'
import {
  Activity,
  ArrowLeft,
  ArrowUpRight,
  AudioLines,
  Bell,
  Calendar,
  BookOpen,
  CalendarDays,
  Check,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  CircleStop,
  Clock3,
  Ellipsis,
  FilePenLine,
  FileText,
  Files,
  Image as ImageIcon,
  Monitor,
  Pause,
  Pencil,
  Repeat2,
  Search,
  Settings,
  Users,
  Video,
  X,
} from 'lucide-react'
import {
  failure,
  names,
  request,
  type Action,
  type Attachment,
  type Bot,
  type Message,
  type Routine,
  type Run,
  type Snapshot,
  type Thread,
} from './client'
import { Menu } from '@base-ui/react/menu'
import { Avatar, Portrait, ProviderLogo, botColor } from './marks'
import type { CharacterState } from './brand/characters'
import { aside } from './brand/bot-messages'
import { localAlerts, localChoices, saveChoices, type AlertChoices } from './notifications'
import { swRegistration } from '@/pwa/register'
import { Switch } from './panels'
import { taskIndex, taskLabels } from './task-index'
import { isPage, pageTitle } from './page-model'
import { MemberNotifications } from './details-alerts'
import { BotVoice } from './bot-voice'
import { BotMenu, LibraryIcon, ShareBot } from './brand/bot-menu'
import type { VoiceSample } from './read-aloud'
import './details.css'

declare const __BRANDED__: boolean

type Props = {
  sample: VoiceSample
  action: Action
  state: Snapshot
  thread: Thread
  close: () => void
  edit: (bot: Bot, avatar?: boolean) => void
  editGroup: () => void
  initialTab?: 'Overview' | 'Members'
  select: (threadId: string) => void
  activity: (runId: string) => void
  routines: (id?: string) => void
  files?: (attachmentId?: string) => void
  canvas?: (messageId: string) => void
  openPage: (messageId: string) => void
  pageSessions: ReadonlyMap<string, unknown>
  canvases: Map<string, { name: string; text: string }>
  botComputer?: () => void
  computer?: () => void
  skills?: () => void
  settings?: () => void
  find?: () => void
  hide?: () => void
  deleteBot?: (bot: Bot) => void
  page?: () => void // the bot's full settings page, behind the gear
  tools?: ReactNode // the rows of the chat's own menu
  meeting?: () => void // send the bot to a meeting
}
type Tab = 'Overview' | 'Activity' | 'Library' | 'Members'
type Item = { run: Run; label: string }
const wide = __BRANDED__ ? '(min-width: 940px)' : '(min-width: 1180px)'
const small = '(max-width: 699px)'
const least = __BRANDED__ ? 300 : 312
const usual = __BRANDED__ ? 300 : 356
const widthKey = 'rgos.details.width'
// The page last used opens again, and "Hide" keeps suggestions away.
const tabKey = 'rhare.details.tab'
const hiddenKey = 'rhare.details.suggested'
function stored(key: string) {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}
function remembered(key: string, value: string) {
  try {
    localStorage.setItem(key, value)
  } catch {
    /* It lasts until the panel closes. */
  }
}
const lastTab = (asked: Props['initialTab'], phone: boolean): Tab =>
  asked === 'Members' ? asked : __BRANDED__ && !phone && stored(tabKey) === 'Library' ? 'Library' : (asked ?? 'Overview')
const readHidden = () => stored(hiddenKey) === 'hidden'
const clamp = (width: number) => Math.min(480, Math.max(least, Math.round(width)))
function initialWidth() {
  try {
    const saved = Number(localStorage.getItem(widthKey))
    if (Number.isFinite(saved) && saved > 0) return clamp(saved)
  } catch {
    /* Browser storage can be unavailable. */
  }
  return usual
}
const stamp = new Intl.DateTimeFormat(undefined, {
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
})
const words = {
  error: 'Incomplete',
  working: 'Working',
  done: 'Complete',
  paused: 'Paused',
  stopped: 'Stopped',
}
const symbols = {
  error: CircleAlert,
  working: Activity,
  done: Check,
  paused: Pause,
  stopped: CircleStop,
}
const dialogSelector = 'dialog[open], [role="dialog"], [role="alertdialog"]'
const summarize = (text: string) => text.trim().slice(0, 180).replace(/\s+/g, ' ')

// A title from the first line that has words, without its Markdown marks.
function firstLine(text: string) {
  for (const line of text.slice(0, 2000).split('\n')) {
    const words = line
      .replace(/^\s*(?:#{1,6}\s+|>\s*|[-*+]\s+|\d+[.)]\s+|```.*$)+/, '')
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/\*\*|__|`/g, '')
    if (/[\p{L}\p{N}]/u.test(words)) return summarize(words)
  }
  return ''
}

function collect(state: Snapshot, thread: Thread) {
  // Active delegated steps use the same local markers and anonymized labels
  // as Current tasks. Never put the originating chat's request in this list.
  const group = taskIndex(state.runs, state.messages).get(thread.id)
  const active = [...(group?.paused ?? []), ...(group?.working ?? [])]
  const labels = taskLabels(active, thread.id, state.threads)
  const current: Item[] = active.map(({ run }) => {
    const { text, number } = labels.get(run.id)!
    return { run, label: text + (number ? ' · #' + number : '') }
  })
  const requests = new Map<string, Message>()
  const documents: Message[] = []
  const files = new Map<string, Attachment>()
  for (const message of state.messages) {
    if (message.threadId !== thread.id) continue
    if (!message.botId && message.text && !requests.has(message.runId)) requests.set(message.runId, message)
    if (message.status === 'done' && message.text.trim() && !(__BRANDED__ && aside(message))) documents.push(message)
    for (const file of message.attachments ?? []) files.set(file.id, file)
  }
  const past: Item[] = []
  for (const run of state.runs) {
    if (run.importedNote || run.threadId !== thread.id || run.status === 'working' || run.status === 'paused')
      continue
    const message = requests.get(run.id)
    // A message taken mid-turn belongs to that task.
    if (message && !message.steer) past.push({ run, label: summarize(message.text) })
  }
  past.reverse().sort((a, b) => b.run.createdAt - a.run.createdAt)
  return {
    current,
    past,
    requests,
    documents: documents.reverse(),
    files: [...files.values()].reverse(),
  }
}

function Row({
  icon,
  title,
  note,
  click,
  label,
  status,
}: {
  icon: ReactNode
  title: string
  note?: string
  click?: () => void
  label?: string
  status?: Run['status']
}) {
  return (
    <button
      type="button"
      className="dt-row"
      onClick={click}
      disabled={!click}
      aria-label={label ?? title}
      aria-description={note}
      title={title}
    >
      <span className="dt-symbol" data-status={status}>
        {icon}
      </span>
      <span className="dt-caption">
        <strong dir="auto">{title}</strong>
        {note && <small dir="auto">{note}</small>}
      </span>
      <ChevronRight size={15} aria-hidden="true" />
    </button>
  )
}

function Section({ title, more, children }: { title: string; more?: ReactNode; children: ReactNode }) {
  return (
    <section className="dt-section" aria-label={title}>
      <div className="dt-heading">
        <h3>{title}</h3>
        {more}
      </div>
      {children}
    </section>
  )
}

function Line({
  icon,
  name,
  value,
  click,
}: {
  icon?: ReactNode
  name: string
  value?: string
  click: () => void
}) {
  return (
    <button type="button" className="rb-line" onClick={click}>
      {icon}
      <span>{name}</span>
      {value && <small>{value}</small>}
      <ChevronRight size={15} aria-hidden="true" />
    </button>
  )
}

function About({ text, add }: { text: string; add: () => void }) {
  const [open, expand] = useState(false)
  const [long, measure] = useState(false)
  const copy = useRef<HTMLParagraphElement>(null)
  useLayoutEffect(() => {
    const el = copy.current
    if (!el || open) return
    const check = () => measure(el.scrollHeight > el.clientHeight + 2)
    const observer = new ResizeObserver(check)
    // A dialog that is still closed has no sizes yet, and asking would style the whole app twice.
    if (!el.closest('dialog:not([open])')) check()
    observer.observe(el)
    return () => observer.disconnect()
  }, [text, open])
  return (
    <Section title="About">
      <div className="rb-card rb-about" data-cut={(long && !open) || undefined}>
        {text ? (
          <p dir="auto" ref={copy} data-open={open || undefined}>
            {text}
          </p>
        ) : (
          <button onClick={add}>Add instructions</button>
        )}
        {(long || open) && (
          <button aria-expanded={open} onClick={() => expand(!open)}>
            {open ? 'Show less' : 'Show more'}
          </button>
        )}
      </div>
    </Section>
  )
}

function RoutineSwitch({ item, action }: { item: Routine; action: Action }) {
  const [busy, wait] = useState(false)
  const [error, warn] = useState('')
  if (item.ended) return null
  return (
    <>
      <Switch
        label={item.title}
        value={!item.paused}
        disabled={busy || (item.frequency === 'webhook' && item.paused && !item.webhook?.configured)}
        change={async () => {
          wait(true)
          warn('')
          try {
            await action({
              type: 'setRoutinePaused',
              id: item.id,
              revision: item.revision,
              paused: !item.paused,
            })
          } catch (e) {
            warn(failure(e))
          } finally {
            wait(false)
          }
        }}
      />
      {error && <p role="alert">{error}</p>}
    </>
  )
}

// The same per-device mute list as Settings. It only exists while alerts are on.
const alertsPath = '/api/v1/notifications/push/preferences'
async function pushDevice() {
  const endpoint = (await (await swRegistration())?.pushManager.getSubscription())?.endpoint
  if (!endpoint) throw Error()
  return endpoint
}
function BotAlerts({
  state,
  thread,
  color,
  open: openSettings,
}: {
  state: Snapshot
  thread: Thread
  color?: string
  open?: () => void
}) {
  const local = localAlerts(state)
  const [prefs, show] = useState<AlertChoices>()
  const [busy, wait] = useState(true)
  const [error, warn] = useState('')
  useEffect(() => {
    let open = true
    async function load() {
      try {
        if (local && localStorage.getItem('rgos.alerts.enabled') !== 'on') return
        const next = local
          ? localChoices()
          : await request<AlertChoices>(alertsPath, { endpoint: await pushDevice() }, state.csrf)
        if (open && (local || next.revision)) show(next)
      } catch {
        /* Alerts are off here. The note says so. */
      } finally {
        if (open) wait(false)
      }
    }
    void load()
    return () => {
      open = false
    }
  }, [local, state.csrf])
  const muted = !!prefs?.muted.includes(thread.id)
  async function toggle() {
    if (!prefs || busy) return
    if (!muted && prefs.muted.length >= 256) return warn('Unmute another chat in Settings first.')
    wait(true)
    warn('')
    const settings = {
      ...prefs,
      muted: muted ? prefs.muted.filter((id) => id !== thread.id) : [...prefs.muted, thread.id],
    }
    try {
      show(
        local
          ? await saveChoices(settings)
          : await request<AlertChoices>(alertsPath, { endpoint: await pushDevice(), settings }, state.csrf),
      )
    } catch {
      warn('Couldn’t save. Check task alerts in Settings.')
    } finally {
      wait(false)
    }
  }
  return (
    <div className="rb-alerts" style={color ? ({ '--rb-toggle': color } as CSSProperties) : undefined}>
      <div className="rb-card">
        {!prefs && !busy && openSettings ? (
          <Line name="Notifications" value="Off" click={openSettings} />
        ) : (
          <div className="rb-line">
            <span>Notifications</span>
            <Switch
              label="Notifications"
              value={!!prefs && !muted}
              disabled={!prefs || busy}
              change={() => void toggle()}
            />
          </div>
        )}
      </div>
      {error ? (
        <p role="alert">{error}</p>
      ) : (
        !prefs && !busy && !thread.group && <p>Turn on alerts for this device in Settings.</p>
      )}
    </div>
  )
}

function fileIcon(type: string) {
  return type.startsWith('image/')
    ? ImageIcon
    : type.startsWith('audio/')
      ? AudioLines
      : type.startsWith('video/')
        ? Video
        : FileText
}

export default function Details({
  sample,
  action,
  state,
  thread,
  close,
  edit,
  editGroup,
  initialTab,
  select,
  activity,
  routines,
  files,
  canvas,
  openPage,
  pageSessions,
  canvases,
  computer,
  botComputer,
  skills,
  settings: openSettings,
  find: findInChat,
  hide,
  deleteBot,
  page: openFull,
  tools,
  meeting,
}: Props) {
  const [desktop, setDesktop] = useState(() => matchMedia(wide).matches)
  const [phone, setPhone] = useState(() => matchMedia(small).matches)
  const [width, resize] = useState(initialWidth)
  // Known before the first drawing, so the page is not drawn twice while it opens.
  const [maximum, setMaximum] = useState(() => {
    const rail = __BRANDED__ && desktop && document.querySelector<HTMLElement>('.workspace > .roster')
    return rail ? clamp(innerWidth - rail.offsetWidth - 580) : 480
  })
  const visibleWidth = Math.min(width, maximum)
  const saved = useSavedPage('details')
  const [tab, choose] = useState<Tab>(() =>
    saved === 'Activity' || saved === 'Library' || saved === 'Overview' || (saved === 'Members' && thread.group)
      ? saved : lastTab(initialTab, phone))
  const [suggest, hideSuggested] = useState(() => __BRANDED__ && !readHidden())
  const [limit, show] = useState(12)
  const [fileLimit, showFiles] = useState(4)
  const [allRoutines, showRoutines] = useState(false)
  const [query, find] = useState('')
  const dismiss = useRef<HTMLButtonElement>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  const body = useRef<HTMLDivElement>(null)
  const tabs = useRef<HTMLDivElement>(null)
  const drag = useRef<{ pointer: number; start: number; width: number } | undefined>(undefined)
  const {
    current,
    past,
    requests,
    documents,
    files: attachments,
  } = useMemo(() => collect(state, thread), [state, thread])
  const members = thread.botIds.flatMap((id) => state.bots.find((bot) => bot.id === id) ?? [])
  const bot = !thread.group ? members[0] : undefined
  const schedules = (state.routines ?? [])
    .filter((item) => item.threadId === thread.id)
    .sort((a, b) => (a.nextAt ?? Infinity) - (b.nextAt ?? Infinity))
  const pageNames: Tab[] = thread.group
    ? ['Overview', 'Activity', 'Library', 'Members']
    : ['Overview', 'Activity', 'Library']
  if (__BRANDED__) pageNames.shift()
  const title = thread.group ? 'Group details' : 'Bot details'
  const [leaving, leave] = useState(false)
  const departure = useRef(0)
  useEffect(() => () => clearTimeout(departure.current), [])
  function exit() {
    if (!__BRANDED__ || matchMedia('(prefers-reduced-motion: reduce)').matches) return finish()
    if (departure.current) return
    leave(true)
    departure.current = window.setTimeout(finish, 200)
  }
  function leaf(next: Tab) {
    switchTo(next)
    requestAnimationFrame(() => dismiss.current?.focus({ preventScroll: true }))
  }
  function finish() {
    close()
    queueMicrotask(() => {
      if (!document.querySelector(dialogSelector))
        document.getElementById('details-toggle')?.focus({ preventScroll: true })
    })
  }
  useEffect(() => {
    const query = matchMedia(wide)
    let watch: MutationObserver | undefined
    const change = () => {
      const host = dialog.current
      // An open editor uses this native dialog as its portal. Keep it mounted
      // through a rotation until the last editor has returned to details.
      if (__BRANDED__ && query.matches && host?.querySelector('.rp-popup')) {
        watch ??= new MutationObserver(change)
        watch.observe(host, { childList: true, subtree: true })
        return
      }
      watch?.disconnect()
      setDesktop(query.matches)
    }
    query.addEventListener('change', change)
    change()
    return () => {
      watch?.disconnect()
      query.removeEventListener('change', change)
    }
  }, [])
  useEffect(() => {
    const query = matchMedia(small)
    const change = () => setPhone(query.matches)
    query.addEventListener('change', change)
    return () => query.removeEventListener('change', change)
  }, [])
  useLayoutEffect(() => {
    const el = dialog.current
    if (el) {
      // Never cover an editor if the window is narrowed behind it.
      if (document.querySelector(dialogSelector)) return
      el.showModal()
    }
    dismiss.current?.focus({ preventScroll: true })
    return () => el?.close()
  }, [desktop])
  useLayoutEffect(() => {
    if (!desktop) return
    const workspace = dismiss.current?.closest<HTMLElement>('.workspace')
    const rail = workspace?.querySelector<HTMLElement>('.roster')
    if (!workspace || !rail) return
    const measure = () => setMaximum(clamp(workspace.clientWidth - rail.offsetWidth - 580))
    const observer = new ResizeObserver(measure)
    measure()
    observer.observe(workspace)
    observer.observe(rail)
    return () => observer.disconnect()
  }, [desktop])
  useEffect(() => {
    if (!desktop) {
      if (dialog.current && !dialog.current.open) close()
      return
    }
    const escape = (event: globalThis.KeyboardEvent) => {
      if (
        event.key === 'Escape' &&
        !event.defaultPrevented &&
        !event.isComposing &&
        !document.querySelector(
          dialogSelector +
            (__BRANDED__
              ? ', [role="menu"]:not([data-closed]), [role="listbox"]:not([data-closed])'
              : ', [role="menu"], [role="listbox"]'),
        )
      ) {
        event.preventDefault()
        exit()
      }
    }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  })
  useLayoutEffect(() => {
    if (body.current) body.current.scrollTop = 0
  }, [tab])
  usePagePosition('details', tab, '#dt-view')
  // On a phone the editor slides up over this page, and closing it returns here.
  function change(fn: () => void) {
    if (__BRANDED__ && phone) fn()
    else launch(fn)
  }
  function launch(fn: () => void) {
    if (!desktop) {
      dialog.current?.close()
      document.getElementById('details-toggle')?.focus({ preventScroll: true })
      close()
    }
    fn()
  }
  function switchTo(key: Tab, focus = false) {
    choose(key)
    if (__BRANDED__ && !phone && (key === 'Activity' || key === 'Library')) remembered(tabKey, key)
    show(12)
    showFiles(4)
    if (focus)
      tabs.current?.querySelectorAll<HTMLButtonElement>('button').item(pageNames.indexOf(key))?.focus()
  }
  function navigate(e: KeyboardEvent) {
    const count = pageNames.length
    const index = Math.max(0, pageNames.indexOf(tab))
    const next =
      e.key === 'Home'
        ? 0
        : e.key === 'End'
          ? count - 1
          : e.key === 'ArrowLeft'
            ? (index + count - 1) % count
            : e.key === 'ArrowRight'
              ? (index + 1) % count
              : -1
    if (next < 0) return
    e.preventDefault()
    switchTo(pageNames[next], true)
  }
  function remember(px: number) {
    resize(clamp(px))
    try {
      localStorage.setItem(widthKey, String(clamp(px)))
    } catch {
      /* Keep this width until closed. */
    }
  }
  function task({ run, label }: Item) {
    const Icon = run.queued ? Clock3 : symbols[run.status]
    const status = run.queued ? 'Queued' : words[run.status]
    return (
      <Row
        key={run.id}
        title={label}
        label={'Task activity for ' + label}
        note={status + ' · ' + stamp.format(run.createdAt)}
        icon={<Icon size={17} />}
        status={run.status}
        click={() => launch(() => activity(run.id))}
      />
    )
  }
  function scheduled(item: Routine) {
    const note = item.ended
      ? 'Ended'
      : item.paused
        ? 'Paused'
        : item.webhook
          ? item.webhook.configured
            ? 'Webhook · ' + item.webhook.event
            : 'Webhook · Needs key'
          : item.nextAt
            ? 'Next · ' + stamp.format(item.nextAt)
            : 'No next run'
    return (
      <Row
        key={item.id}
        title={item.title}
        note={note}
        icon={
          __BRANDED__ ? (
            <Clock3 size={16} strokeWidth={1.5} />
          ) : item.frequency === 'once' ? (
            <CalendarDays size={17} />
          ) : (
            <Repeat2 size={17} />
          )
        }
        click={() => launch(() => routines(item.id))}
      />
    )
  }
  function documentName(message: Message) {
    const draft = canvases.get(thread.id + '.' + message.id)
    return draft?.name || (__BRANDED__ && firstLine(message.text)) || summarize(message.text).replace(/^#+\s+/, '') || 'Untitled'
  }
  function documentRow(message: Message) {
    const draft = canvases.get(thread.id + '.' + message.id)
    const author = message.botId ? (members.find((item) => item.id === message.botId)?.name ?? 'Bot') : 'You'
    const name = documentName(message)
    return (
      <Row
        key={message.id}
        icon={<FilePenLine size={17} />}
        title={name}
        label={'Open in canvas · ' + name}
        note={(draft ? 'Draft in this tab' : author) + ' · ' + stamp.format(message.createdAt)}
        click={canvas && (() => launch(() => canvas(message.id)))}
      />
    )
  }
  // The Rhare layout: one Activity page, a Library, and a full page on phones.
  function branded() {
    const routinesOn = schedules.filter((item) => !item.paused && !item.ended).length
    const newest = past[0]?.run
    const sought = query.trim().toLocaleLowerCase()
    const has = (name: string) => name.toLocaleLowerCase().includes(sought)
    const found = attachments.filter((file) => has(file.name))
    const foundPages = pages.filter((m) => has(pageTitle(m.text)))
    const foundText = [...draftDocs, ...textDocs].filter((m) => has(documentName(m)))
    const amount = fileLimit + 6
    const shelf = tab === 'Library' && (
      <>
        <label className="rb-search">
          <Search size={15} />
          <input
            type="search"
            aria-label="Search library"
            placeholder="Search"
            value={query}
            onChange={(e) => find(e.target.value)}
          />
        </label>
        {found.length > 0 && (
          <div className="rb-card rb-shelf">
            {found.slice(0, amount).map((file) => {
              const Icon = fileIcon(file.type)
              return (
                <button
                  key={file.id}
                  title={file.name}
                  disabled={!files}
                  onClick={files && (() => launch(() => files(file.id)))}
                >
                  {/^image\/(png|jpeg|webp|gif)$/.test(file.type) ? (
                    <img src={'/api/attachments/' + file.id} alt="" loading="lazy" decoding="async" />
                  ) : (
                    <Icon size={16} />
                  )}
                  <span dir="auto">{file.name}</span>
                </button>
              )
            })}
            {amount < found.length && (
              <button className="rb-show" onClick={() => showFiles(fileLimit + 20)}>
                Show more
              </button>
            )}
          </div>
        )}
        {foundPages.length > 0 && (
          <Section title="Pages">
            <div className="rb-card rb-shelf">
              {foundPages.slice(0, limit).map((message) => (
                <button
                  key={message.id}
                  title={stamp.format(message.createdAt)}
                  aria-label={'Open page · ' + pageTitle(message.text)}
                  onClick={() => launch(() => openPage(message.id))}
                >
                  <FileText size={16} />
                  <span dir="auto">{pageTitle(message.text)}</span>
                </button>
              ))}
              {limit < foundPages.length && (
                <button className="rb-show" onClick={() => show(limit + 12)}>
                  Show more
                </button>
              )}
            </div>
          </Section>
        )}
        {foundText.length > 0 && (
          <Section title="Open a message as a document">
            <div className="rb-card rb-shelf">
              {foundText.slice(0, limit - 4).map((message) => (
                <button
                  key={message.id}
                  title={stamp.format(message.createdAt)}
                  aria-label={'Open in canvas · ' + documentName(message)}
                  disabled={!canvas}
                  onClick={canvas && (() => launch(() => canvas(message.id)))}
                >
                  <FilePenLine size={16} />
                  <span dir="auto">{documentName(message)}</span>
                  {canvases.has(thread.id + '.' + message.id) && <small>Draft</small>}
                </button>
              ))}
              {limit - 4 < foundText.length && (
                <button className="rb-show" onClick={() => show(limit + 12)}>
                  Show more
                </button>
              )}
            </div>
          </Section>
        )}
        {!found.length && !foundPages.length && !foundText.length && (
          <p className="rb-none">{sought ? 'Nothing matches.' : 'Files and pages from this chat appear here.'}</p>
        )}
        {files && (
          <button className="dt-more" onClick={() => launch(() => files())}>
            All chat files
          </button>
        )}
      </>
    )
    const mood: CharacterState = current.some(({ run }) => run.status === 'paused')
      ? 'waiting'
      : current.length
        ? 'working'
        : newest?.status === 'done' && Date.now() - newest.createdAt < 60000
          ? 'done'
          : 'idle'
    const rename = () => change(() => (bot ? edit(bot) : editGroup()))
    const changeLabel = bot ? 'Edit profile' : 'Edit group profile'
    const inside = phone && tab !== 'Overview'
    const main = !phone && tab !== 'Library' && tab !== 'Members'
    const picture = phone ? 90 : 64
    const profile = (
      <div className="rb-profile">
        <button
          className="rb-portrait"
          aria-label={bot ? 'Edit bot avatar' : 'Edit group avatar'}
          title={bot ? 'Edit avatar' : 'Edit group avatar'}
          onClick={() => change(() => (bot ? edit(bot, true) : editGroup()))}
        >
          {bot ? (
            <Avatar bot={bot} size={picture} state={mood} />
          ) : (
            <Portrait thread={thread} bots={members} size={picture} />
          )}
        </button>
        <h3 dir="auto" title={thread.title}>
          {thread.title}
        </h3>
        {bot?.roleTitle && <p dir="auto">{bot.roleTitle}</p>}
        {phone && (
          <button className="rb-edit" aria-label={changeLabel} onClick={rename}>
            Edit
          </button>
        )}
      </div>
    )
    const running = !!current.length && (
      <Section title="Current tasks">
        <div className="rb-card">{current.map(task)}</div>
      </Section>
    )
    const recent = (
      <Section title="Recent activity">
        <div className="rb-card">
          {past.slice(0, main ? Math.max(3, limit - 9) : limit).map(task)}
          {!past.length && <p className="dt-empty">Finished tasks will appear here.</p>}
        </div>
        {(main ? Math.max(3, limit - 9) : limit) < past.length && (
          <button className="dt-more" onClick={() => show(limit + 12)}>
            Show older tasks
          </button>
        )}
      </Section>
    )
    const about = bot && <About text={bot.instructions ?? ''} add={rename} />
    // The full page already holds the models and the voice.
    const settings = bot && !openFull && (
      <>
        <Section title="Models, in order">
          <div className="rb-card dt-models">
            {bot.order.map((id) => (
              <span key={id}>
                <ProviderLogo id={id} size={15} />
                {names[id]}
              </span>
            ))}
          </div>
        </Section>
        <BotVoice bot={bot.id} sample={sample} />
      </>
    )
    const groupAlerts = thread.group && (
      <>
      <MemberNotifications
        thread={thread}
        members={members}
        action={action}
        memberRow={(member) => (
          <span className="rb-member">
            <Avatar bot={member} size={26} />
            <span dir="auto">{member.name}</span>
          </span>
        )}
      />
      <p className="rb-hint">
        {thread.alerts ? 'Only me: replies to your requests.' : 'One alert when a task finishes.'}
      </p>
      </>
    )
    return (
      <div className={'rb-details' + (phone ? ' rb-page' : '')}>
        <div className="rb-bar" key={inside ? 'inside' : 'top'}>
          {phone ? (
            <button
              className="rb-round"
              aria-label={inside ? 'Back' : 'Close'}
              title={inside ? 'Back' : 'Close details'}
              ref={dismiss}
              onClick={inside ? () => leaf('Overview') : exit}
            >
              {inside ? <ArrowLeft size={19} /> : <X size={19} />}
            </button>
          ) : (
            <button
              className="rb-round"
              aria-label={bot && openFull ? 'Bot settings page' : changeLabel}
              title={bot && openFull ? 'Bot settings' : changeLabel}
              onClick={bot && openFull ? () => launch(openFull) : rename}
            >
              <Settings size={16} strokeWidth={1.5} />
            </button>
          )}
          {!phone && tools && (
            <Menu.Root modal={false}>
              <Menu.Trigger type="button" className="rb-round" aria-label="Chat tools" title="More">
                <Ellipsis size={16} />
              </Menu.Trigger>
              {/* Inside the dialog of a narrow window, or it would open beneath it. */}
              <Menu.Portal container={desktop ? undefined : dialog}>
                <Menu.Positioner side="bottom" align="start" sideOffset={4} collisionPadding={10} className="menu-pos">
                  <Menu.Popup
                    className="menu"
                    onClick={(e) => {
                      // What a row opens takes the place of that dialog.
                      const row = (e.target as Element).closest('[role="menuitem"]')
                      if (!desktop && row && !row.matches('[data-stays],[data-disabled]')) launch(() => {})
                    }}
                  >
                    {tools}
                  </Menu.Popup>
                </Menu.Positioner>
              </Menu.Portal>
            </Menu.Root>
          )}
          <h2 className={inside ? undefined : 'rb-hidden'}>{inside ? tab : title}</h2>
          {!phone && (
            <button className="rb-round" aria-label="Close" title="Close details" ref={dismiss} onClick={exit}>
              <X size={16} strokeWidth={1.5} />
            </button>
          )}
          {phone && !inside && (
            <div className="rb-actions">
              {bot && <ShareBot bot={bot} />}
              <BotMenu
                id={thread.id}
                rename={rename}
                find={findInChat && (() => launch(findInChat))}
                library={() => leaf('Library')}
                hide={hide && (() => launch(hide))}
                remove={bot && deleteBot && (() => change(() => deleteBot(bot)))}
              />
            </div>
          )}
        </div>
        {!phone && profile}
        {!phone && (
          <div role="tablist" aria-label={title} className="rb-tabs" ref={tabs} onKeyDown={navigate}>
            {pageNames.map((name) => {
              const chosen = tab === name || (main && name === 'Activity')
              return (
                <button
                  key={name}
                  role="tab"
                  id={'dt-' + name}
                  aria-controls="dt-view"
                  aria-selected={chosen}
                  tabIndex={chosen ? 0 : -1}
                  onClick={() => switchTo(name)}
                >
                  {thread.group && name === 'Activity' ? 'Details' : name}
                </button>
              )
            })}
          </div>
        )}
        <div
          ref={body}
          className="rb-view"
          id="dt-view"
          role={phone ? undefined : 'tabpanel'}
          aria-labelledby={phone ? undefined : 'dt-' + (main ? 'Activity' : tab)}
          tabIndex={phone ? undefined : 0}
        >
          {main && (
            <>
              {about}
              {bot && (
                <Section
                  title="Routines"
                  more={
                    <button
                      className={'dt-link' + (schedules.length ? ' rb-quiet' : '')}
                      onClick={() => launch(() => routines())}
                    >
                      {schedules.length ? 'Manage' : 'Set up'}
                    </button>
                  }
                >
                  <div className="rb-card">
                    {schedules.slice(0, allRoutines ? undefined : 5).map((item) => (
                      <div className="rb-routine" key={item.id}>
                        {scheduled(item)}
                        <RoutineSwitch item={item} action={action} />
                      </div>
                    ))}
                    {!schedules.length && <p className="dt-empty">No scheduled work yet.</p>}
                    {schedules.length > 5 && (
                      <button
                        className="rb-show"
                        aria-expanded={allRoutines}
                        onClick={() => showRoutines(!allRoutines)}
                      >
                        {allRoutines ? 'Show less' : 'Show more'}
                      </button>
                    )}
                  </div>
                </Section>
              )}
              {bot && meeting && suggest && (
                <Section
                  title="Suggested"
                  more={
                    <button
                      className="dt-link"
                      onClick={() => {
                        remembered(hiddenKey, 'hidden')
                        hideSuggested(false)
                        dismiss.current?.focus({ preventScroll: true })
                      }}
                    >
                      Hide
                    </button>
                  }
                >
                  <div className="rb-card">
                    <button type="button" className="rb-line" onClick={() => launch(meeting)}>
                      <Calendar size={16} strokeWidth={1.5} />
                      <span>Add to meeting</span>
                    </button>
                  </div>
                </Section>
              )}
              {(botComputer ?? computer) && (
                <Section title="Computer">
                  <div className="rb-card">
                    {bot && botComputer && (
                      <button
                        type="button"
                        className="rb-machine"
                        aria-label="Bot computer"
                        aria-description={current.length ? 'Working' : 'Idle'}
                        onClick={() => launch(botComputer)}
                      >
                        <span>
                          Bot’s computer
                          <small>{current.length ? 'Working' : 'Idle'}</small>
                        </span>
                        <i>
                          <Avatar bot={bot} size={26} />
                        </i>
                      </button>
                    )}
                    {!bot && computer && (
                      <Line
                        icon={<Monitor size={16} />}
                        name="Shared computer"
                        click={() => launch(computer)}
                      />
                    )}
                  </div>
                </Section>
              )}
              {bot && openFull && <BotVoice bot={bot.id} sample={sample} brief />}
              {settings}
              {groupAlerts}
              {running}
              {recent}
            </>
          )}
          {phone && !inside && (
            <>
              {profile}
              <div className="rb-card">
                <Line
                  icon={<LibraryIcon />}
                  name="Library"
                  value={attachments.length ? String(attachments.length) : undefined}
                  click={() => leaf('Library')}
                />
                {(botComputer ?? computer) && (
                  <Line
                    icon={<Monitor size={18} />}
                    name="Computer"
                    value={current.length ? 'Working' : 'Idle'}
                    click={() => launch((botComputer ?? computer)!)}
                  />
                )}
                {thread.group && (
                  <Line
                    icon={<Users size={18} />}
                    name="Members"
                    value={String(members.length)}
                    click={() => leaf('Members')}
                  />
                )}
              </div>
              {bot && (
                <Section title="Configure bot">
                  <div className="rb-card">
                    <Line
                      icon={<Clock3 size={18} />}
                      name="Routines"
                      value={routinesOn + ' on'}
                      click={() => launch(() => routines())}
                    />
                    {skills && (
                      <Line
                        icon={<BookOpen size={18} />}
                        name="Skills"
                        value={state.skills && (state.skills.length ? String(state.skills.length) : 'None')}
                        click={() => launch(skills)}
                      />
                    )}
                  </div>
                </Section>
              )}
              <BotAlerts
                state={state}
                thread={thread}
                color={bot && botColor(bot) !== '#ffffff' ? botColor(bot) : undefined}
                open={openSettings && (() => launch(openSettings))}
              />
              {groupAlerts}
              {about}
              {settings}
              <div className="rb-card rb-last">
                <Line
                  icon={<Activity size={18} />}
                  name="Activity"
                  value={current.length ? current.length + ' now' : undefined}
                  click={() => leaf('Activity')}
                />
                {botComputer && computer && (
                  <Line icon={<Monitor size={18} />} name="Shared computer" click={() => launch(computer)} />
                )}
                {bot && openFull && (
                  <Line icon={<Settings size={18} />} name="All settings" click={() => launch(openFull)} />
                )}
              </div>
            </>
          )}
          {inside && tab === 'Activity' && (
            <>
              {running}
              {recent}
            </>
          )}
          {shelf}
          {tab === 'Members' &&
            members.map((member) => {
              const direct = state.threads.find((t) => !t.group && t.botIds.includes(member.id))
              return (
                <button
                  key={member.id}
                  className="rb-member"
                  aria-label={'Open chat with ' + member.name}
                  disabled={!direct}
                  onClick={direct && (() => launch(() => select(direct.id)))}
                >
                  <Avatar bot={member} size={26} />
                  <span dir="auto">{member.name}</span>
                </button>
              )
            })}
        </div>
      </div>
    )
  }
  const pages = documents.filter(
    (m) => isPage(m, requests.get(m.runId)) || pageSessions.has(thread.id + '.' + m.id),
  )
  const draftDocs = documents.filter((m) => canvases.has(thread.id + '.' + m.id))
  const textDocs = documents.filter((m) => !canvases.has(thread.id + '.' + m.id))
  const library = tab === 'Library' && (
          <>
            <Section
              title="Chat files"
              more={
                <button disabled={!files} className="dt-link" onClick={() => files && launch(() => files())}>
                  Open files
                  <ArrowUpRight size={13} />
                </button>
              }
            >
              {!attachments.length && (
                <p className="dt-empty">
                  <Files size={17} />
                  No files in this chat.
                </p>
              )}
              {attachments.slice(0, fileLimit).map((file) => {
                const Icon = fileIcon(file.type)
                return (
                  <Row
                    key={file.id}
                    title={file.name}
                    note={
                      file.size >= 1048576
                        ? (file.size / 1048576).toFixed(1) + ' MB'
                        : Math.ceil(file.size / 1024) + ' KB'
                    }
                    icon={<Icon size={17} />}
                    click={files && (() => launch(() => files(file.id)))}
                  />
                )
              })}
              {fileLimit < attachments.length && (
                <button className="dt-more" onClick={() => showFiles(fileLimit + 8)}>
                  Show more files
                </button>
              )}
            </Section>
            {pages.length > 0 && (
              <Section title="Pages">
                {pages.slice(0, limit).map((message) => (
                  <Row
                    key={message.id}
                    icon={<FileText size={17} />}
                    title={pageTitle(message.text)}
                    label={'Open page · ' + pageTitle(message.text)}
                    note={stamp.format(message.createdAt)}
                    click={() => launch(() => openPage(message.id))}
                  />
                ))}
                {limit < pages.length && (
                  <button className="dt-more" onClick={() => show(limit + 12)}>
                    Show older pages
                  </button>
                )}
              </Section>
            )}
            {!!draftDocs.length && <Section title="Canvas drafts">{draftDocs.map(documentRow)}</Section>}
            <Section title="Open in canvas">
              <p className="dt-empty">
                {textDocs.length
                  ? 'Choose a message to edit a separate copy.'
                  : 'Finished messages will appear here.'}
              </p>
              {textDocs.slice(0, limit).map(documentRow)}
              {limit < textDocs.length && (
                <button className="dt-more" onClick={() => show(limit + 12)}>
                  Show older messages
                </button>
              )}
            </Section>
          </>
        )
  const memberList = tab === 'Members' && (
          <MemberNotifications
            thread={thread}
            members={members}
            action={action}
            memberRow={(member) => {
              const direct = state.threads.find((t) => !t.group && t.botIds.includes(member.id))
              return (
                <Row
                  key={member.id}
                  title={member.name}
                  label={'Open chat with ' + member.name}
                  icon={<Avatar bot={member} size={__BRANDED__ ? 26 : 33} />}
                  note={member.roleTitle || 'Direct chat'}
                  click={direct && (() => launch(() => select(direct.id)))}
                />
              )
            }}
          />
        )
  const content = __BRANDED__ ? (
    branded()
  ) : (
    <>
      <div className="dt-bar">
        <h2>{title}</h2>
        <button className="icon" aria-label="Close" title="Close details" ref={dismiss} onClick={exit}>
          <X size={19} />
        </button>
      </div>
      <div className="dt-profile">
        {bot ? (
          <button
            className="dt-avatar"
            aria-label="Edit bot avatar"
            onClick={() => launch(() => edit(bot, true))}
          >
            <Avatar bot={bot} size={54} />
            <i>
              <Pencil size={11} />
            </i>
          </button>
        ) : (
          <button className="dt-avatar" aria-label="Edit group avatar" onClick={() => launch(editGroup)}>
            <Portrait thread={thread} bots={members} size={54} />
            <i>
              <Pencil size={11} />
            </i>
          </button>
        )}
        <div>
          <h3 dir="auto" title={thread.title}>
            {thread.title}
          </h3>
          {thread.group ? <p>{members.length} bots</p> : bot?.roleTitle && <p dir="auto">{bot.roleTitle}</p>}
          {thread.group && (
            <button className="dt-link" onClick={() => launch(editGroup)}>
              Edit group profile
            </button>
          )}
          {bot && (
            <button className="dt-link" onClick={() => launch(() => edit(bot))}>
              Edit profile
            </button>
          )}
        </div>
      </div>
      <div role="tablist" aria-label={title} className="dt-tabs" ref={tabs} onKeyDown={navigate}>
        {pageNames.map((name) => (
          <button
            key={name}
            role="tab"
            id={'dt-' + name}
            aria-controls="dt-view"
            aria-selected={tab === name}
            tabIndex={name === tab ? 0 : -1}
            onClick={() => switchTo(name)}
          >
            {name}
          </button>
        ))}
      </div>
      <div
        ref={body}
        className="dt-view"
        id="dt-view"
        role="tabpanel"
        aria-labelledby={'dt-' + tab}
        tabIndex={0}
      >
        {tab === 'Overview' && (
          <>
            {bot && (
              <section className="dt-profile-details">
                {bot.instructions && (
                  <details key={bot.instructions}>
                    <summary>
                      Instructions <ChevronDown size={14} />
                    </summary>
                    <p dir="auto">{bot.instructions}</p>
                  </details>
                )}
                <div className="dt-models" aria-label="Model order">
                  {bot.order.map((id, index) => (
                    <span key={id}>
                      <ProviderLogo id={id} size={14} />
                      {names[id]}
                      {index < bot.order.length - 1 && <ChevronRight size={12} aria-hidden="true" />}
                    </span>
                  ))}
                </div>
              </section>
            )}
            {!!current.length && (
              <Section
                title="Current tasks"
                more={
                  current.length > 3 && (
                    <button className="dt-link" onClick={() => switchTo('Activity', true)}>
                      View all
                    </button>
                  )
                }
              >
                {current.slice(0, 3).map(task)}
              </Section>
            )}
            {bot && <BotVoice bot={bot.id} sample={sample} />}
            {bot && (
              <Section
                title="Routines"
                more={
                  <button className="dt-link" onClick={() => launch(() => routines())}>
                    {schedules.length ? 'Manage' : 'Set up'}
                    <ArrowUpRight size={13} />
                  </button>
                }
              >
                {schedules.length ? (
                  schedules.slice(0, 3).map(scheduled)
                ) : (
                  <p className="dt-empty">No scheduled work in this chat.</p>
                )}
              </Section>
            )}
            {thread.group && (
              <Row
                icon={<Users size={17} />}
                title="Members"
                note={members.map((item) => item.name).join(', ')}
                click={() => switchTo('Members', true)}
              />
            )}
            <Section
              title="Recent activity"
              more={
                past.length > 3 && (
                  <button className="dt-link" onClick={() => switchTo('Activity', true)}>
                    View all
                  </button>
                )
              }
            >
              {past.length ? (
                past.slice(0, 3).map(task)
              ) : (
                <p className="dt-empty">Finished tasks will appear here.</p>
              )}
            </Section>
            {bot && computer && (
              <Section title="Connections">
                {botComputer && (
                  <Row
                    icon={<Monitor size={17} />}
                    title="Bot computer"
                    note="Shared RGOS server"
                    click={() => launch(botComputer)}
                  />
                )}
                <Row
                  icon={<Monitor size={17} />}
                  title="Shared computer"
                  note="View server status"
                  click={() => launch(computer)}
                />
              </Section>
            )}
          </>
        )}
        {tab === 'Activity' && (
          <>
            {!!current.length && <Section title="Current tasks">{current.map(task)}</Section>}
            <Section title="Recent activity">
              {past.slice(0, limit).map(task)}
              {!past.length && <p className="dt-empty">Finished tasks will appear here.</p>}
              {limit < past.length && (
                <button className="dt-more" onClick={() => show(limit + 12)}>
                  Show older tasks
                </button>
              )}
            </Section>
          </>
        )}
        {library}
        {memberList}
      </div>
    </>
  )
  if (!desktop)
    return (
      <dialog
        className="dt-dialog"
        data-leaving={leaving || undefined}
        ref={dialog}
        aria-label={title}
        id="chat-details"
        onCancel={(event) => {
          event.preventDefault()
          // Escape or a back gesture leaves an editor on top before this page.
          const editors = dialog.current?.querySelectorAll<HTMLElement>('.rp-popup:not(.sheet-exit *) > .rp-close')
          if (editors?.length) return editors[editors.length - 1].click()
          exit()
        }}
        onClick={(event) => {
          if (event.target === event.currentTarget) exit()
        }}
        onKeyDown={(event) => {
          const key = event.nativeEvent
          if (
            (key.metaKey || key.ctrlKey) &&
            ((key.altKey && key.code === 'KeyB') || (key.metaKey && key.shiftKey && key.code === 'KeyI'))
          ) {
            event.preventDefault()
            exit()
          }
        }}
      >
        <div className="dt-inner">{content}</div>
      </dialog>
    )
  return (
    <aside
      id="chat-details"
      className="details-pane"
      aria-label={title}
      data-leaving={leaving || undefined}
      style={{ width: visibleWidth }}
    >
      <div
        className="dt-resize"
        role="separator"
        tabIndex={0}
        aria-orientation="vertical"
        aria-label="Details width"
        aria-valuemin={least}
        aria-valuemax={maximum}
        aria-valuenow={visibleWidth}
        onDoubleClick={() => remember(usual)}
        onKeyDown={(event) => {
          const next =
            event.key === 'ArrowLeft'
              ? visibleWidth + 16
              : event.key === 'ArrowRight'
                ? visibleWidth - 16
                : event.key === 'Home'
                  ? least
                  : event.key === 'End'
                    ? maximum
                    : 0
          if (!next) return
          event.preventDefault()
          remember(Math.min(maximum, next))
        }}
        onPointerDown={(event) => {
          if (event.button !== 0 || !event.isPrimary) return
          event.preventDefault()
          event.currentTarget.setPointerCapture(event.pointerId)
          drag.current = {
            pointer: event.pointerId,
            start: event.clientX,
            width: event.currentTarget.parentElement!.offsetWidth,
          }
        }}
        onPointerMove={(event) => {
          if (
            drag.current?.pointer === event.pointerId &&
            event.currentTarget.hasPointerCapture(event.pointerId)
          )
            resize(Math.min(maximum, clamp(drag.current.width + drag.current.start - event.clientX)))
        }}
        onPointerUp={(event) => {
          const current = drag.current
          if (!current || current.pointer !== event.pointerId) return
          // The last pointermove may be coalesced or still awaiting a render.
          // Persist the actual release position before capture is lost.
          drag.current = undefined
          remember(Math.min(maximum, current.width + current.start - event.clientX))
        }}
        onLostPointerCapture={(event) => {
          const current = drag.current
          if (!current || current.pointer !== event.pointerId) return
          drag.current = undefined
          resize(current.width)
        }}
      />
      {content}
    </aside>
  )
}
