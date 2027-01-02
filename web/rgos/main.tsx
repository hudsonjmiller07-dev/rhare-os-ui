import { lazy, startTransition, Suspense, useState, useEffect, useLayoutEffect, useRef, useMemo, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import {
  Bell,
  Bot as BotIcon,
  Blocks,
  CalendarClock,
  ChevronRight,
  Layers2,
  Keyboard,
  Monitor,
  Key,
  PanelLeft,
  Plus,
  Search,
  Settings as Cog,
  Users,
  X,
  RefreshCw,
} from 'lucide-react'
import { onUpdateReady, registerServiceWorker } from '@/pwa/register'
import './styles.css'
import './navigation.css'
import { aside, otherSide } from './brand/bot-messages'
import { beforeFirstDraw, reloadHere } from './brand/release'
import { finishOpening, takeOpening } from './brand/opening'
import { BrandMark } from './brand/mark'
import { devicePlace } from './brand/last-place'
import { DevicePlace } from './brand/device-place'
import { useDrawer } from './brand/drawer'
import { useBack } from './brand/back'
import { installHoverLabels } from './brand/hover-label'
import { SidebarFoot, SidebarTop } from './brand/profile-menu'
import { SidebarResize } from './brand/sidebar-resize'
import { startAutoUpdate, useUpdateGuard } from './brand/auto-update'
import { binding, Shortcuts, mod } from './shortcuts'
import {
  names,
  mergeSnapshot,
  GatewayExpired,
  PairingRequired,
  coalesce,
  models,
  request,
  failure,
  type Action,
  type Snapshot,
  type Bot,
  type Message,
  type Routine,
} from './client'
import { Avatar, Portrait, Overlay, ProviderLogo } from './marks'
import { UpdatePanel, Panel, GroupEditor, BotEditor, DeleteBotDialog, lazyPanel, warmPanels } from './panels'
import { connectAnswers } from './live-answer'
import { useHostedPush } from './push-recovery'
import { useTheme } from './theme'
import { useTaskAlerts } from './notifications'
import type { Destination } from './connections'
import { SharedVault } from './vault'
import { savedNotes } from './brand/vault-names'
import { Chat, chatPath, type MessageFocus } from './chat'
import type { PageSession } from './page-model'
import { useDraftBook, clearOnSignOut } from './draft-book'
import { createLimit, createSeats, dropped, grace, noteSignOut } from './brand/reconnect'
import { ReminderFeed } from './roster-support'
import { useUnread } from './unread'
import { useReplyDots } from './brand/reply-dots'
import { visibleChatState } from './background'
import {
  HiddenChats,
  RosterList,
  useRoster,
  useRosterFilter,
  useRosterUnread,
  markThreadUnread,
  clearThreadUnread,
} from './roster'

const Connections = lazyPanel('Connect apps', async () => ({
  default: (await import('./connections')).Connections,
}))
const PairDevice = lazy(() =>
  import('./phone').catch(() => ({
    default: () => (
      <button className="pill" onClick={() => location.reload()}>
        Reload to pair this device
      </button>
    ),
  })),
)
const GroupProfile = lazyPanel('Group profile', () => import('./group-identity'))
const MemoryImport = lazyPanel('Import memory', () => import('./memory-import'))
const Settings = lazyPanel('Settings', () => import('./settings'))
const Routines = lazyPanel('Routines', () => import('./routines'))
const TeamRoutines = lazyPanel('Team routines', () => import('./team-routines'))
const BotPage = lazyPanel('Bot settings', () => import('./brand/bot-page'))
const AboutDialog = lazyPanel('About', async () => ({ default: (await import('./brand/about')).AboutDialog }))
const WhatsNew = lazyPanel('What’s new', async () => ({ default: (await import('./brand/about')).WhatsNew }))
const HelpCenter = lazyPanel('Help center', async () => ({ default: (await import('./brand/about')).HelpCenter }))

type Modal =
  | 'vault'
  | 'new'
  | 'create'
  | 'edit'
  | 'settings'
  | 'memory-import'
  | 'chat-import'
  | 'members'
  | 'group'
  | 'group-profile'
  | 'search'
  | 'find'
  | 'shortcuts'
  | 'connections'
  | 'hidden'
  | 'routines'
  | 'team-routines'
  | 'update'
  | 'news'
  | 'help'
  | 'about'
function route(): { id: string; focus?: MessageFocus } {
  const id = /^\/n\/([\w-]+)$/.exec(location.pathname)?.[1] ?? ''
  const match = /^#([mp])-([\w-]+)$/.exec(location.hash)
  return { id, focus: id && match ? { id: match[2], page: match[1] === 'p' } : undefined }
}
declare const __BRANDED__: boolean
function Mark() {
  if (__BRANDED__) return <BrandMark />
  return (
    <span className="app-mark">
      <Layers2 size={20} strokeWidth={2.4} />
      RGOS
    </span>
  )
}
function useMatch(query: string) {
  const [value, set] = useState(() => matchMedia(query).matches)
  useEffect(() => {
    const m = matchMedia(query)
    const changed = () => set(m.matches)
    m.addEventListener('change', changed)
    changed()
    return () => m.removeEventListener('change', changed)
  }, [query])
  return value
}
function read<T>(k: string, defaultValue: T): T {
  try {
    return JSON.parse(localStorage.getItem(k) ?? 'null') ?? defaultValue
  } catch {
    return defaultValue
  }
}
function write(k: string, value: unknown) {
  try {
    localStorage.setItem(k, JSON.stringify(value))
  } catch {
    // Preferences can also live in memory when local storage is unavailable.
  }
}
// Branded builds start with the sidebar open and use one phone width throughout.
const railKey = __BRANDED__ ? 'rhare.rail' : 'rgos.rail'
const railWidthKey = __BRANDED__ ? 'rhare.rail.width' : 'rgos.rail.width'
const lastChatKey = 'rhare.last-chat'
// Search results show part of a message, often cut inside its formatting. Drop
// only the marks. Things like 2**3, 5 * 3 and snake_case stay as written.
function unmarked(text: string, from: number, to: number) {
  const part = text.slice(from, to)
  const line = text.slice(text.lastIndexOf('\n', from - 1) + 1, from)
  const first = !from || /^[\s>#*+-]*$/.test(line)
  const plain = ((first ? '\n' : '\0') + part)
    .replace(/!?\[([^\]\n]*)\]\([^)\s]*\)/g, '$1')
    .replace(/\n[ \t]*\|?(?:[ \t]*:?-{3,}:?[ \t]*\|?)+(?=\n|$)/g, '\n')
    .replace(/(\n[ \t]*)(?:(?:#{1,6}|>|[-+*])(?:[ \t]+|$))+/g, '$1')
    .replace(/(^|[^\w*])\*{1,3}(?=[^\s*]|$)/g, '$1')
    .replace(/([^\s*])\*{1,3}(?![\w*])/g, '$1')
    .replace(/~~|`+/g, '')
    .slice(1)
  return plain
}
const phoneWidth = __BRANDED__ ? '(max-width: 699px)' : '(max-width: 479px)'
const compactWidth = __BRANDED__ ? phoneWidth : '(max-width: 760px)'
const here = () => location.pathname + location.hash
const pageSize = 30
const hitDate = new Intl.DateTimeFormat([], {
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
})
function SearchDialog({
  state,
  threadId,
  initialScope,
  shortcuts,
  newBot,
  newGroup,
  details,
  roster,
  select,
  close,
  settings,
  connect,
  vault,
  unread,
  create,
  openRoutine,
  teamRoutines,
}: {
  state: Snapshot
  threadId?: string
  initialScope: boolean
  shortcuts: () => void
  newBot: () => void
  newGroup: () => void
  details: () => void
  roster: ReturnType<typeof useRoster>
  select: (id: string, focus?: MessageFocus) => void
  close: () => void
  settings: () => void
  connect: (to?: Destination) => void
  vault?: () => void
  unread: ReadonlySet<string>
  create: () => void
  openRoutine: (routine: Routine) => void
  teamRoutines: () => void
}) {
  const [local, scope] = useState(initialScope)
  const [query, search] = useState('')
  const [index, focus] = useState(0)
  const [limit, setLimit] = useState(pageSize)
  const input = useRef<HTMLInputElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const text = query.trim()
  const matches = (s: string) => s.toLowerCase().includes(text.toLowerCase())
  const hits = useMemo(() => {
    const text = query.trim()
    if (!text) return []
    // Match literal text, including punctuation, without changing source string offsets.
    const pattern = new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'iu')
    const results = []
    for (let i = state.messages.length - 1; i >= 0; i--) {
      const message = state.messages[i]
      if (local && message.threadId !== threadId) continue
      const match = pattern.exec(message.text)
      if (match) {
        results.push({ message, snippet: message.text, offset: match.index, pattern })
      } else {
        const file = message.attachments?.find((f) => pattern.test(f.name))
        if (file) results.push({ message, snippet: file.name, offset: file.name.search(pattern), pattern })
      }
    }
    return results
  }, [state.messages, query, local, threadId])
  const options: {
    key: string
    category: string
    title: string
    detail?: ReactNode
    time?: number
    icon: ReactNode
    action: () => void
    shortcut?: string
  }[] = []
  const visible = roster.list
  const small = __BRANDED__ && matchMedia(phoneWidth).matches
  const listed = small ? [...visible].sort((a, b) => b.updatedAt - a.updatedAt) : visible
  const owner = __BRANDED__ && !small ? (state.owner ?? { name: 'You' }) : undefined
  const searchable = local ? [] : text ? [...visible, ...roster.hidden] : listed
  searchable.forEach((t, i) => {
    if (!matches(t.title)) return
    const hidden = i >= visible.length
    const slot = roster.visible.slice(0, 9).findIndex((row) => row.id === t.id)
    options.push({
      key: t.id,
      category: hidden ? 'Hidden chats' : !__BRANDED__ || text ? 'Bots and chats' : small ? 'Recent' : 'Bots',
      title: t.title,
      icon: <Portrait bots={state.bots} thread={t} size={32} owner={owner} />,
      action: () => select(t.id),
      shortcut: slot >= 0 ? mod + (slot + 1) : undefined,
    })
  })
  const actions = [
    { key: 'connect', title: 'Connect apps', icon: <Blocks />, action: () => connect() },
    { key: 'pc', title: 'Shared computer', icon: <Monitor />, action: () => connect('computer') },
    ...(vault ? [{ key: 'vault', title: 'Vault', icon: <Key />, action: vault }] : []),
    { key: 'settings', title: 'Settings', icon: <Cog />, action: settings },
    { key: 'team-routines', title: 'Team routines', icon: <CalendarClock />, action: teamRoutines },
    { key: 'new', title: 'New conversation', icon: <Plus />, action: create },
    { key: 'bot-new', title: 'New bot', icon: <BotIcon />, action: newBot },
    ...(state.bots.length >= 2
      ? [{ key: 'group-new', title: 'New group chat', icon: <Users />, action: newGroup }]
      : []),
    { key: 'shortcuts', title: 'Keyboard shortcuts', icon: <Keyboard />, action: shortcuts },
    ...(threadId
      ? [{ key: 'detail', title: 'View chat details', icon: <PanelLeft />, action: details }]
      : []),
    ...models.map((id) => ({
      key: id,
      title: names[id] + ' subscription',
      icon: <ProviderLogo id={id} />,
      action: () => connect(id),
    })),
  ]
  actions.forEach((o) => {
    if (!local && matches(o.title)) options.push({ ...o, category: 'Actions' })
  })
  if (text && !local) {
    for (const routine of state.routines ?? []) {
      if (!matches(routine.title) && !matches(routine.prompt) && !matches(routine.webhook?.event ?? '') && !/^routines?$/i.test(text)) continue
      const thread = state.threads.find((t) => t.id === routine.threadId)
      if (!thread || thread.group) continue
      options.push({
        key: routine.id,
        category: 'Routines',
        title: routine.title,
        detail:
          thread.title +
          ' · ' +
          (routine.ended
            ? 'Schedule ended'
            : routine.paused
              ? 'Paused'
              : routine.webhook
                ? 'Webhook · ' + routine.webhook.event
                : (routine.date ? routine.date + ' ' : '') + routine.time + ' ' + routine.timezone),
        icon: <CalendarClock />,
        action: () => openRoutine(routine),
      })
    }
  }
  const category = 'Messages · ' + hits.length
  for (const { message, snippet, offset, pattern } of hits.slice(0, limit)) {
    const thread = state.threads.find((t) => t.id === message.threadId)
    if (!thread) continue
    const author = message.botId ? state.bots.find((b) => b.id === message.botId)?.name : 'You'
    const from = Math.max(0, offset - 13)
    const end = offset + text.length
    const piece = (a: number, b: number) =>
      __BRANDED__ && snippet === message.text ? unmarked(snippet, a, b) : snippet.slice(a, b)
    options.push({
      key: message.id,
      category,
      title:
        __BRANDED__ && aside(message)
          ? (author ?? message.formerBotName ?? 'Deleted bot') + ' to ' + otherSide(message, state.bots) + (thread.group ? ' · ' + thread.title : '')
          : thread.title + (author && (thread.group || !message.botId) ? ' · ' + author : ''),
      detail: (
        <>
          {from > 0 && '…'}
          {piece(from, offset)}
          <mark>{piece(offset, end) || snippet.slice(offset, end)}</mark>
          {piece(end, end + 90)}
        </>
      ),
      time: message.createdAt,
      icon: <Portrait bots={state.bots} thread={thread} size={32} owner={owner} />,
      action: () => select(thread.id, { id: message.id, pattern }),
    })
  }
  if (hits.length > limit)
    options.push({
      key: 'more',
      category,
      title: 'Show more messages',
      icon: <Plus />,
      action: () => setLimit(limit + pageSize),
    })
  const active = Math.min(index, options.length - 1)
  useEffect(() => {
    input.current?.focus()
  }, [limit])
  useLayoutEffect(() => {
    panel.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' })
  }, [active, text, limit])
  return (
    <Overlay label="Search" variant="finder" close={close}>
      <div className="finder-bar">
        <Search size={18} />
        <input
          ref={input}
          role="combobox"
          aria-expanded="true"
          aria-controls="found"
          aria-activedescendant={options.length ? 'result-' + active : undefined}
          autoComplete="off"
          maxLength={1024}
          aria-label={local ? 'Find in chat' : 'Search chats'}
          aria-description={__BRANDED__ && !local ? 'Chats, messages and actions' : undefined}
          value={query}
          onChange={(e) => {
            focus(0)
            setLimit(pageSize)
            search(e.target.value)
          }}
          placeholder={local ? 'Find in chat…' : __BRANDED__ ? (matchMedia(phoneWidth).matches ? 'Search' : 'Search Bots, chats, settings…') : 'Search chats, messages, actions…'}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return
            if (e.key === 'Enter') {
              e.preventDefault()
              options[active]?.action()
            }
            if (options.length && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
              e.preventDefault()
              focus((active + (e.key === 'ArrowUp' ? -1 : 1) + options.length) % options.length)
            }
          }}
        />
        {threadId && (
          <button
            type="button"
            className="rg-search-scope"
            aria-label={local ? 'Search all chats' : 'Find in chat'}
            onClick={() => {
              scope(!local)
              focus(0)
              setLimit(pageSize)
              input.current?.focus()
            }}
          >
            {local ? 'All chats' : 'This chat'}
          </button>
        )}
        <button aria-label="Close search" className="icon" onClick={close}>
          <X size={17} />
        </button>
      </div>
      <div id="found" role="listbox" ref={panel} className="matches">
        {options.map((o, i) => (
          <div key={o.key}>
            {options[i - 1]?.category !== o.category && <div className="caption">{o.category}</div>}
            <button
              className="match"
              id={'result-' + i}
              role="option"
              aria-selected={i === active}
              onMouseMove={() => focus(i)}
              tabIndex={-1}
              onClick={o.action}
            >
              <span className="match-icon">{o.icon}</span>
              <span>
                {o.time !== undefined && <time>{hitDate.format(o.time)}</time>}
                <span>{o.title}</span>
                {o.detail && <small>{o.detail}</small>}
              </span>
              {unread.has(o.key) && <i className="dot" />}
              {o.shortcut && <kbd>{o.shortcut}</kbd>}
            </button>
          </div>
        ))}
        {!options.length && (
          <p className="empty-match" role="option" aria-disabled="true" aria-selected="false">
            {local && !text
              ? 'Search messages and file names in this chat.'
              : 'No results for “' + query + '”'}
          </p>
        )}
      </div>
    </Overlay>
  )
}
function Welcome({
  create,
  connect,
  settings,
}: {
  create: () => void
  connect: () => void
  settings: () => void
}) {
  return (
    <main className="welcome">
      <div className="welcome-top">
        <Mark />
        <button aria-label="Settings" title="Settings" className="icon" onClick={settings}>
          <Cog size={20} />
        </button>
      </div>
      <div className="welcome-marks">
        {(['claude', 'chatgpt', 'gemini', 'grok'] as const).map((id) => (
          <div key={id}>
            <ProviderLogo id={id} size={29} />
          </div>
        ))}
      </div>
      <h1>Create your first bot</h1>
      <p>Pick a name, a role and a preferred model.</p>
      <div className="welcome-actions">
        <button className="pill primary" onClick={create}>
          <Plus size={17} />
          New bot
        </button>
        <button className="pill" onClick={connect}>
          <Blocks size={16} />
          Connect apps
        </button>
      </div>
    </main>
  )
}

function Workspace({ state: raw, refresh }: { state: Snapshot; refresh: () => Promise<void> }) {
  useHostedPush(raw, refresh)
  const state = useMemo(() => visibleChatState(raw), [raw])
  const [current, setCurrent] = useState(route)
  const [launch] = useState(() => new URLSearchParams(location.search).get('connect'))
  const [editor, editing] = useState<{ id: string; avatar: boolean }>()
  const [deleting, deleteBot] = useState<Pick<Bot, 'id' | 'name'>>()
  const [routineId, setRoutineId] = useState<string>()
  const [destination, setDestination] = useState<Destination | undefined>(
    launch && [...models, 'computer', 'integrations'].includes(launch) ? (launch as Destination) : undefined,
  )
  useEffect(() => {
    if (launch) history.replaceState(__BRANDED__ && matchMedia(phoneWidth).matches ? history.state : {}, '', location.pathname + location.hash)
  }, [launch])
  const [wide, toggle] = useState(() => read(railKey, __BRANDED__))
  const [railWidth, setRailWidth] = useState(() => read(railWidthKey, 240))
  function changeRail(open: boolean, width?: number) {
    toggle(open)
    write(railKey, open)
    if (width !== undefined) {
      setRailWidth(width)
      write(railWidthKey, width)
    }
  }
  const [pageSessions] = useState(() => new Map<string, PageSession>())
  const [canvases] = useState(() => new Map<string, { name: string; text: string }>())
  const drafts = useDraftBook(state.csrf)
  const [update, setUpdate] = useState(false)
  const mobile = useMatch(phoneWidth)
  const compact = useMatch(compactWidth)
  const phone = __BRANDED__ && mobile
  const expanded = mobile || (wide && !compact)
  const roster = useRoster(state.threads, expanded, state, refresh)
  const [place] = useState(() => devicePlace(current.id, state.threads, roster.placement))
  useLayoutEffect(() => place.leave, [place])
  const [modal, show] = useState<Modal | undefined>(launch ? 'connections' : place.first.modal)
  const [detailsFor, setDetailsFor] = useState<{ id: string; tab?: 'Members' } | undefined>(place.first.details)
  const [botPage, openBotPage] = useState(place.first.bot ?? '')
  const selected = state.threads.find((t) => t.id === current.id)
  const recentChat = state.threads.find((t) => roster.placement[t.id] !== 'hidden')
  const [lastId] = useState(() => (__BRANDED__ ? place.first.id ?? read(lastChatKey, '') : ''))
  const lastChat = state.threads.find((t) => t.id === lastId && roster.placement[t.id] !== 'hidden')
  const thread = selected || (__BRANDED__ ? lastChat || recentChat : !mobile ? recentChat : undefined)
  const [drawer, setDrawer] = useState(
    () => phone && (!!history.state?.drawer || place.first.drawer || (!current.id && !lastChat && !launch)),
  )
  useLayoutEffect(() => {
    if (!__BRANDED__ || !thread) return
    place.update({ id: thread.id, drawer: phone && drawer, modal, bot: botPage || undefined, details: detailsFor?.id === thread.id })
    write(lastChatKey, thread.id)
  }, [place, thread?.id, phone, drawer, modal, botPage, detailsFor])
  useEffect(() => {
    document.addEventListener('visibilitychange', place.save)
    return () => document.removeEventListener('visibilitychange', place.save)
  }, [place])
  const workspace = useRef<HTMLDivElement>(null)
  useUpdateGuard({ threadId: thread?.id, messages: raw.messages, modal: !!modal || !!botPage, drafts, canvases, pageSessions })
  const agent = state.bots.find((b) => b.id === thread?.botIds[0])
  const editingBot = state.bots.find((b) => b.id === editor?.id)
  useEffect(() => {
    if (modal === 'edit' && !editingBot) show(undefined)
    if (deleting && !state.bots.some((b) => b.id === deleting.id)) deleteBot(undefined)
    if (!selected && current.id && !thread) {
      history.replaceState({}, '', chatPath(''))
      setCurrent({ id: '' })
    }
  }, [current.id, thread, selected, modal, editingBot, deleting, state.bots])
  const last = new Map<string, Message>()
  const notes = __BRANDED__ ? savedNotes(state.messages) : undefined
  // The list never quotes what one bot told another. A problem still shows.
  // While a bot works, its chat keeps showing the message before.
  for (const m of state.messages) {
    if (__BRANDED__ && (m.status === 'working' || notes?.has(m.id) || (m.status === 'done' && aside(m)))) continue
    last.set(m.threadId, m)
  }
  // The phone's open list covers a mounted chat. It is not being read.
  const reading = __BRANDED__ && ((phone && drawer) || modal || botPage) ? undefined : thread?.id
  const localUnread = useUnread(raw, reading)
  const sharedUnread = useReplyDots(state, __BRANDED__ ? reading : undefined, refresh)
  const unread = useRosterUnread(__BRANDED__ && state.sharedReads ? sharedUnread : localUnread, reading, place.first.id)
  const filter = useRosterFilter(state, roster, unread, last, phone)
  const [settingsPage, setSettingsPage] = useState<'Usage' | 'Account' | 'Vault'>()
  useTheme(agent, thread)
  const [alertLink, deferAlert] = useState<{ id: string; focus?: MessageFocus }>()
  const alertChat = state.threads.find((t) => t.id === alertLink?.id)
  // Pin the default desktop conversation so incoming work cannot switch chats.
  if ((!mobile || phone) && thread && !selected) setCurrent({ id: thread.id })
  useEffect(() => {
    if ((!mobile || phone) && thread && route().id !== thread.id) {
      history.replaceState(__BRANDED__ ? history.state : {}, '', chatPath(thread.id))
    }
    // A background refresh must not run this late, with the chat just left.
  }, [mobile, phone, __BRANDED__ ? thread?.id : thread, __BRANDED__ && current])
  // Apply queued taps after pinning so the initial thread cannot erase a message link.
  useTaskAlerts(raw, (id, messageId) => {
    const focus = messageId ? { id: messageId } : undefined
    const known = state.threads.some((t) => t.id === id)
    if (!known || (messageId && !state.messages.some((m) => m.threadId === id && m.id === messageId)))
      void refresh()
    // An alert must never close an unsent voice note or open form.
    if (modal || document.querySelector('dialog[open],[role="dialog"],[role="alertdialog"]') || !known) {
      deferAlert({ id, focus })
      return
    }
    select(id, focus)
  }, modal || botPage || (phone && drawer) ? undefined : thread?.id)
  useEffect(() => {
    document.title = state.phoneAlerts === undefined && thread?.title ? thread.title + ' · RGOS' : 'RGOS'
    return () => {
      document.title = 'RGOS'
    }
  }, [thread?.title, state.phoneAlerts])
  const [arrived] = useState(() => (__BRANDED__ && Number(history.state?.step)) || 0)
  const navigation = useRef({ index: arrived, last: arrived })
  const back = useBack(navigation)
  useLayoutEffect(() => {
    if (phone && thread) back?.phoneStart(drawer, route().id === thread.id ? here() : chatPath(thread.id))
  }, [phone, thread?.id, back])
  // Opening the list is Back. Closing it selects the chat behind it.
  function changeDrawer(open: boolean) {
    if (open === drawer) return
    setDrawer(open)
    back?.phonePlace(open, here())
  }
  const { cancelSlide, follow } = useDrawer(workspace, phone && state.bots.length > 0, drawer, changeDrawer)
  function select(id: string, focus?: MessageFocus) {
    if (id) clearThreadUnread(id)
    if (id !== thread?.id) {
      setDetailsFor(undefined)
      openBotPage('')
    }
    deferAlert(undefined)
    const path = chatPath(id, focus?.id, focus?.page)
    const from = __BRANDED__ ? history.state?.drawer : undefined
    if (phone) {
      if (id) {
        cancelSlide.current?.(true)
        back?.phonePlace(false, path)
      }
    } else if (from && !id) history.replaceState({ ...history.state }, '', path)
    else if (from && from === path) changeDrawer(false)
    else if (here() !== path) {
      const next = navigation.current.index + 1
      navigation.current = { index: next, last: next }
      // An open or finished layer gives its history entry to the new chat.
      if (from || (back && history.state?.layer)) history.replaceState({ step: next }, '', path)
      else history.pushState({ step: next }, '', path)
      back?.mark()
    }
    if (id) setDrawer(false)
    setCurrent({ id, focus })
    show(undefined)
  }
  function edit(bot?: Bot, avatar = false) {
    editing(bot ? { id: bot.id, avatar } : undefined)
    show(bot ? 'edit' : 'create')
  }
  function connect(to?: Destination) {
    setDestination(to)
    show('connections')
  }
  const close = () => show(undefined)
  const create = () => show(state.bots.length ? 'new' : 'create')
  function settings(page?: 'Usage' | 'Account' | 'Vault') {
    setSettingsPage(typeof page === 'string' ? page : undefined)
    show('settings')
  }
  function openRoutine(routine?: Routine) {
    if (routine) select(routine.threadId)
    setRoutineId(routine?.id)
    show('routines')
  }
  useEffect(() => {
    const change = (event: PopStateEvent) => {
      if (back?.pop()) return
      // A programmatic traversal belongs to an earlier slide. Only a new
      // browser navigation should interrupt the finger currently moving.
      cancelSlide.current?.()
      follow(event)
      navigation.current.index = Math.min(navigation.current.last, event.state?.step ?? 0)
      if (__BRANDED__) {
        setDrawer(!!event.state?.drawer && matchMedia(phoneWidth).matches)
        if (event.state?.phone === 'list' && matchMedia(phoneWidth).matches) return
      }
      setDetailsFor(undefined)
      openBotPage('')
      // Closing the chat list with Back keeps the same chat exactly where it was.
      setCurrent((now) => {
        const next = route()
        return __BRANDED__ && now.id === next.id && now.focus?.id === next.focus?.id ? now : next
      })
      close()
    }
    window.addEventListener('popstate', change)
    // Branded builds show the cloud button instead (brand/update-icon.tsx).
    const off = __BRANDED__ ? undefined : onUpdateReady(() => setUpdate(true))
    if (!__BRANDED__) void navigator.serviceWorker?.getRegistration().then((reg) => {
      if (reg?.waiting) setUpdate(true)
    })
    return () => {
      window.removeEventListener('popstate', change)
      off?.()
    }
  }, [back, cancelSlide, follow])
  useEffect(() => {
    const keys = (e: KeyboardEvent) => {
      if (back?.open() && binding(e) === 'back') {
        e.preventDefault()
        history.back()
        return
      }
      // A selected menu can stay mounted briefly for its exit animation.
      // Only an open menu owns the next keyboard shortcut.
      if (
        modal ||
        document.querySelector(
          'dialog[open], [role="dialog"], [role="alertdialog"], [role="menu"]:not([data-closed])',
        )
      )
        return
      const command = binding(e)
      if (!command) return
      const target = e.target instanceof HTMLElement ? e.target : null
      if (target?.closest('input,textarea,select,[contenteditable=true]') && !target.closest('.composer'))
        return
      if (
        ['previous', 'next', 'left', 'right'].includes(String(command)) &&
        target?.closest('textarea') &&
        (target as HTMLTextAreaElement).value
      )
        return
      const list = roster.visible
      const index = list.findIndex((t) => t.id === thread?.id)
      const stop = () => e.preventDefault()
      if (typeof command === 'number') {
        const dest = list[command - 1]
        if (dest) {
          stop()
          select(dest.id)
        }
        return
      }
      if (command === 'previous' || command === 'next') {
        if (!list.length) return
        stop()
        const n =
          command === 'previous' ? (index <= 0 ? list.length - 1 : index - 1) : (index + 1) % list.length
        select(list[n].id)
        return
      }
      if (command === 'left' || command === 'right') {
        const { pinned } = roster
        if (!pinned.length) return
        stop()
        const at = pinned.findIndex((t) => t.id === thread?.id)
        const n = command === 'left' ? (at <= 0 ? pinned.length - 1 : at - 1) : (at + 1) % pinned.length
        select(pinned[n].id)
        return
      }
      if (command === 'dictate') {
        const mic = document.querySelector<HTMLButtonElement>(
          '.composer :is([aria-label="Stop dictation"], [aria-label="Dictate message"])',
        )
        if (!mic) return
        stop()
        if (!e.repeat) mic.click()
        return
      }
      if (command === 'forward' || command === 'back') {
        if (
          command === 'back'
            ? navigation.current.index > 0
            : navigation.current.index < navigation.current.last
        ) {
          stop()
          history.go(command === 'back' ? -1 : 1)
        }
        return
      }
      if (command === 'details' || command === 'focus' || command === 'find' || command === 'unread') {
        if (!thread) return
        stop()
        if (command === 'details' && !e.repeat)
          setDetailsFor((value) => (value?.id === thread.id ? undefined : { id: thread.id }))
        if (command === 'focus') document.querySelector<HTMLTextAreaElement>('.composer textarea')?.focus()
        if (command === 'find') show('find')
        if (command === 'unread' && (!__BRANDED__ || !e.repeat))
          (__BRANDED__ && unread.has(thread.id) ? clearThreadUnread : markThreadUnread)(thread.id)
        return
      }
      stop()
      if (e.repeat) return
      if (command === 'group') show(state.bots.length >= 2 ? 'group' : 'create')
      else if (command === 'apps') connect()
      else if (command === 'create') edit()
      else if (command === 'sidebar') {
        if (!compact) changeRail(!wide)
        else if (phone) changeDrawer(!drawer)
        else show('search')
      } else show(command)
    }
    window.addEventListener('keydown', keys)
    return () => window.removeEventListener('keydown', keys)
  })
  const action: Action = async (payload) => {
    const result = await request<Awaited<ReturnType<Action>>>(
      '/api/action',
      payload,
      state.csrf,
      ['saveRoutine', 'runRoutineNow', 'saveWebhook', 'removeWebhook'].includes(String(payload.type))
        ? AbortSignal.timeout(20000)
        : undefined,
    )
    await refresh()
    return result
  }
  const openHidden = () => show('hidden')
  const showNew = () => show('search')
  function railButton(label: string, icon: ReactNode, fn: () => void) {
    return (
      <button className="rail-tool" aria-label={label} onClick={fn} data-tip={label}>
        {icon}
        {expanded && <span>{label}</span>}
      </button>
    )
  }
  const resize = () => changeRail(!wide)
  return (
    <DevicePlace.Provider value={place}>
      {state.bots.length === 0 ? (
        <Welcome create={() => edit()} connect={() => connect()} settings={settings} />
      ) : (
        <div
          ref={workspace}
          className={
            'workspace' +
            (expanded ? ' expanded' : '') +
            (thread ? ' viewing' : '') +
            (phone && drawer ? ' drawer-open' : '')
          }
        >
          <aside
            id="chat-sidebar"
            className="roster"
            aria-label="Conversations"
            inert={phone && !drawer}
            tabIndex={phone ? -1 : undefined}
          >
            {__BRANDED__ ? (
              <SidebarTop
                phone={phone}
                rail={!expanded}
                search={showNew}
                newBot={() => edit()}
                resize={resize}
                filter={filter}
              />
            ) : (
            <div className="rail-top">
              {expanded ? (
                <>
                  <Mark />
                  {!mobile && (
                    <button
                      aria-label="Collapse sidebar"
                      className="icon"
                      onClick={resize}
                    >
                      <PanelLeft size={17} />
                    </button>
                  )}
                  {mobile && (
                    <button className="icon" aria-label="New conversation" onClick={create}>
                      <Plus />
                    </button>
                  )}
                </>
              ) : null}
            </div>
            )}
            {!__BRANDED__ && expanded && (
              <button className="rail-search" onClick={showNew}>
                <Search size={16} />
                Search<kbd>{mod}K</kbd>
              </button>
            )}
            <RosterList
              state={state}
              roster={roster}
              current={thread?.id}
              editBot={(id) => edit(state.bots.find((bot) => bot.id === id))}
              deleteBot={deleteBot}
              last={last}
              unread={unread}
              select={select}
              openHidden={openHidden}
              expanded={expanded}
              phone={phone}
              only={filter.chats}
              showAll={() => filter.choose('all')}
            />
            {__BRANDED__ ? (
              <SidebarFoot
                rail={!expanded}
                state={state}
                phone={phone}
                ready={models.filter((id) => state.providers[id]?.ready)}
                connect={() => connect()}
                search={showNew}
                newBot={() => edit()}
                settings={() => settings()}
                usage={() => settings('Usage')}
                signOut={state.remote ? () => settings('Account') : undefined}
                news={() => show('news')}
                help={() => show('help')}
                shortcuts={() => show('shortcuts')}
                about={() => show('about')}
                resize={resize}
              />
            ) : (
            <div className="rail-tools">
              {!expanded &&
                railButton(compact ? 'Conversations' : 'Expand sidebar', <PanelLeft />, () => {
                  if (compact) showNew()
                  else resize()
                })}
              {!mobile && railButton('New conversation', <Plus />, create)}
              {!expanded && railButton('Search', <Search />, showNew)}
              {railButton('Connect apps', <Blocks />, () => connect())}
              {state.vaultEnabled && railButton('Vault', <Key />, () => show('vault'))}
              {railButton('Computer', <Monitor />, () => connect('computer'))}
              {railButton('Settings', <Cog />, settings)}
            </div>
            )}
          </aside>
          {__BRANDED__ && !phone && (
            <SidebarResize
              expanded={expanded}
              preferred={railWidth}
              details={!!thread && detailsFor?.id === thread.id}
              preview={toggle}
              save={changeRail}
            />
          )}
          {!thread && (!mobile || phone) && !roster.list.length && (
            <main className="intro">
              <h1>All chats are hidden</h1>
              <button className="pill" onClick={openHidden}>
                Show hidden chats
              </button>
              {phone && (
                <button className="pill" aria-label="Conversations" onClick={() => changeDrawer(true)}>
                  Open chat list
                </button>
              )}
            </main>
          )}
          {thread && (
            <Chat
              taskState={raw}
              state={state}
              thread={thread}
              key={thread.id}
              focus={current.focus}
              select={phone ? (id, focus) => (id ? select(id, focus) : changeDrawer(true)) : select}
              hasUnread={mobile && roster.list.some((t) => t.id !== thread.id && (unread.has(t.id) || t.approvals?.length || t.signIns?.length))}
              drafts={drafts}
              canvases={canvases}
              pageSessions={pageSessions}
              importMemory={() => show('chat-import')}
              connectionsOpen={modal === 'connections'}
              action={action}
              edit={edit}
              {...(__BRANDED__ && agent && { botPage: () => openBotPage(agent.id) })}
              editGroup={() => show('group-profile')}
              members={() => {
                setDetailsFor(undefined)
                show('members')
              }}
              connect={connect}
              settings={settings}
              routines={(id) =>
                openRoutine(
                  id ? state.routines?.find((r) => r.id === id && r.threadId === thread.id) : undefined,
                )
              }
              detailsTab={detailsFor?.id === thread.id ? (detailsFor.tab ?? 'Overview') : undefined}
              changeDetails={(open) => setDetailsFor(open ? { id: thread.id } : undefined)}
              find={() => show('find')}
              hide={() => {
                roster.change(thread.id, 'hidden')
                select('')
                changeDrawer(true)
              }}
              deleteBot={deleteBot}
            />
          )}
          {__BRANDED__ && botPage && thread && !thread.group && agent?.id === botPage && (
            <Suspense fallback={null}>
              <BotPage
                key={botPage}
                bot={agent}
                thread={thread}
                state={state}
                action={action}
                covered={!!modal}
                close={() => openBotPage('')}
                edit={edit}
                connect={connect}
                vault={state.vaultEnabled ? () => show('vault') : undefined}
                vaultSettings={() => settings('Vault')}
                importMemory={() => show('chat-import')}
                jump={(id) => select(thread.id, { id, fromPanel: true })}
              />
            </Suspense>
          )}
          {phone && (
            <button className="drawer-scrim" aria-label="Close chat list" onClick={() => changeDrawer(false)} />
          )}
        </div>
      )}
      {modal === 'vault' && <SharedVault bots={state.bots} approvals={!!state.autonomy} enabled={!!state.vaultEnabled} csrf={state.csrf} close={close} />}
      {modal === 'connections' && (
        <Suspense
          fallback={
            <div className="connection" role="status">
              Loading connections…
            </div>
          }
        >
          <Connections
            start={destination}
            state={state}
            refresh={refresh}
            close={close}
            templates={__BRANDED__ ? () => edit() : undefined}
          />
        </Suspense>
      )}
      {(modal === 'memory-import' || (modal === 'chat-import' && thread && !thread.group)) && (
        <Suspense fallback={<div className="connection" role="status">Opening memory import…</div>}>
          <MemoryImport
            state={state}
            refresh={refresh}
            threadId={modal === 'chat-import' ? thread?.id : undefined}
            close={close}
          />
        </Suspense>
      )}
      {modal === 'settings' && (
        <Suspense
          fallback={
            <div className="connection" role="status">
              Loading settings…
            </div>
          }
        >
          <Settings
            start={settingsPage}
            importMemory={() => show('memory-import')}
            thread={thread}
            action={action}
            drafts={drafts}
            state={raw}
            close={close}
            edit={edit}
            connect={connect}
            select={select}
            group={() => show('group')}
            shortcuts={() => show('shortcuts')}
            support={show}
          />
        </Suspense>
      )}
      {modal === 'routines' && thread && !thread.group && (
        <Suspense
          fallback={
            <div className="connection" role="status">
              Loading routines…
            </div>
          }
        >
          <Routines
            jump={(id: string) => select(thread.id, { id, fromPanel: true })}
            state={state}
            thread={thread}
            action={action}
            close={close}
            routineId={routineId}
            team={() => show('team-routines')}
          />
        </Suspense>
      )}
      {modal === 'team-routines' && (
        <Suspense
          fallback={
            <div className="connection" role="status">
              Loading routines…
            </div>
          }
        >
          <TeamRoutines state={state} action={action} close={close} open={openRoutine} />
        </Suspense>
      )}
      {modal === 'hidden' && (
        <HiddenChats state={state} unread={unread} roster={roster} close={close} select={select} />
      )}
      {modal === 'shortcuts' && <Shortcuts close={close} />}
      {__BRANDED__ && (modal === 'about' || modal === 'news' || modal === 'help') && (
        <Suspense fallback={null}>
          {modal === 'about' ? (
            <AboutDialog close={close} />
          ) : modal === 'news' ? (
            <WhatsNew close={close} />
          ) : (
            <HelpCenter close={close} />
          )}
        </Suspense>
      )}
      {(modal === 'search' || modal === 'find') && (
        <SearchDialog
          threadId={thread?.id}
          initialScope={modal === 'find'}
          shortcuts={() => show('shortcuts')}
          newBot={() => edit()}
          newGroup={() => show('group')}
          details={() => {
            close()
            setDetailsFor(thread && { id: thread.id })
          }}
          state={state}
          roster={roster}
          openRoutine={openRoutine}
          teamRoutines={() => show('team-routines')}
          unread={unread}
          select={select}
          close={close}
          settings={settings}
          connect={connect}
          vault={__BRANDED__ && state.vaultEnabled ? () => show('vault') : undefined}
          create={create}
        />
      )}
      {modal === 'new' && (
        <Panel title="New conversation" close={close}>
          <button className="new-choice" onClick={() => edit()}>
            <BotIcon />
            <b>New bot</b>
            <ChevronRight />
          </button>
          <button className="new-choice" onClick={() => show('group')} disabled={state.bots.length < 2}>
            <Users />
            <b>New group</b>
            {state.bots.length < 2 ? <small>Add a second bot</small> : <ChevronRight />}
          </button>
        </Panel>
      )}
      {modal === 'members' && thread && (
        <Panel
          title={thread.title}
          description="Open a direct chat or choose whose replies to hear about."
          close={close}
        >
          <button
            className="new-choice"
            onClick={() => {
              close()
              setDetailsFor({ id: thread.id, tab: 'Members' })
            }}
          >
            <Bell size={20} />
            <b>Group notifications</b>
            <ChevronRight />
          </button>
          {thread.botIds.map((id) => {
            const b = state.bots.find((b) => b.id === id)!
            return (
              <button
                key={id}
                className="new-choice"
                onClick={() => select(state.threads.find((t) => !t.group && t.botIds[0] === id)!.id)}
              >
                <Avatar bot={b} size={32} />
                <b>{b.name}</b>
                <ChevronRight />
              </button>
            )
          })}
        </Panel>
      )}
      {deleting && (
        <DeleteBotDialog
          bot={deleting}
          action={action}
          close={() => deleteBot(undefined)}
          removed={() => {
            deleteBot(undefined)
            if (modal === 'edit') close()
          }}
        />
      )}
      {(modal === 'create' || (modal === 'edit' && editingBot)) && (
        <Panel
          key={modal}
          title={
            modal === 'edit'
              ? __BRANDED__ && phone
                ? 'Edit Bot'
                : 'Bot settings'
              : __BRANDED__
                ? 'Create new Bot'
                : 'New bot'
          }
          back={__BRANDED__ && phone && modal === 'edit'}
          close={close}
        >
          <BotEditor
            phone={phone}
            bot={modal === 'edit' ? editingBot : undefined}
            initialAvatar={modal === 'edit' && editor?.avatar}
            deleteBot={deleteBot}
            newGroup={__BRANDED__ && state.bots.length >= 2 ? () => show('group') : undefined}
            action={action}
            select={select}
            csrf={state.csrf}
            providers={state.providers}
          />
        </Panel>
      )}
      {modal === 'group-profile' && thread?.group && (
        <Suspense
          fallback={
            <span className="connection" role="status">
              Opening group profile…
            </span>
          }
        >
          <GroupProfile key={thread.id} thread={thread} bots={state.bots} action={action} close={close} />
        </Suspense>
      )}
      {modal === 'group' && (
        <Panel title="New group" close={close}>
          <GroupEditor bots={state.bots} action={action} select={select} />
        </Panel>
      )}
      {alertChat && !modal && (
        <div className="update alert-link" role="status">
          <button onClick={() => select(alertChat.id, alertLink?.focus)}>Open {alertChat.title}</button>
          <button aria-label="Dismiss notification link" onClick={() => deferAlert(undefined)}>
            <X size={16} />
          </button>
        </div>
      )}
      {modal === 'update' && (
        <UpdatePanel close={close} unfinished={!!(drafts.size || canvases.size)} />
      )}
      {update && !alertChat && !modal && (
        <button className="update" onClick={() => show('update')}>
          <RefreshCw size={14} /> Update available
        </button>
      )}
    </DevicePlace.Provider>
  )
}
function App() {
  const [state, set] = useState<Snapshot>()
  const [login, lock] = useState<false | 'phone' | 'owner' | 'gateway'>(false)
  const [error, showError] = useState('')
  const [seat, take] = useState('local')
  const [line, redial] = useState(0)
  const [{ refresh, follow, wake, ended }] = useState(() => {
    // This is the sync cursor for one serial request queue. It is never read by rendering.
    let cache: Snapshot | undefined
    let waiting = 0
    // What is on screen, and since when its connection is gone.
    let shown: Snapshot | undefined
    let lost = 0
    let remote = false
    // A paired phone that got an answer other than its chats. Only the owner
    // asks again after that.
    let isPaired = false
    let over = false
    let again: ReturnType<typeof setTimeout> | undefined
    const seatOf = createSeats()
    const limit = createLimit(() => {
      clear()
      showError('Offline. Reconnect to sync your conversations.')
      // The stopped request may only have been slow. Ask once more.
      void sync()
    })
    function clear() {
      limit.answered()
      shown = undefined
      set(undefined)
    }
    const sync = coalesce(async () => {
      const previous = cache
      const paired = () => __BRANDED__ && shown?.phoneAlerts !== undefined
      const late = paired() ? limit.start() : undefined
      const opening = __BRANDED__ && !previous && takeOpening()
      try {
        const query = previous?.cursor ? '?since=' + encodeURIComponent(previous.cursor) : ''
        const read = () =>
          request<Snapshot>(
            '/api/state' + query,
            undefined,
            undefined,
            (__BRANDED__ ? remote : previous?.remote)
              ? AbortSignal.any([AbortSignal.timeout(15000), ...(late ? [late] : [])])
              : __BRANDED__ && !shown
                ? AbortSignal.timeout(30000)
                : undefined,
          )
        const data = opening ? await opening.state : await read().catch(async (e) => {
          // A verified identity proxy can sign this device in without the key.
          if (failure(e) !== 'Sign in again.' || e instanceof GatewayExpired || e instanceof PairingRequired)
            throw e
          const renewed = await request('/api/login/access', {}).then(
            () => true,
            (reason) => {
              // Lost on the way. That is no answer about this login.
              if (__BRANDED__ && shown && dropped(reason)) throw reason
              return false
            },
          )
          if (!renewed) throw e
          return read()
        })
        if (opening) opening.signal.throwIfAborted()
        if (__BRANDED__ && !shown) await beforeFirstDraw()
        // Startup has already merged any follow-up for slow AI checks.
        const fresh = opening ? data : mergeSnapshot(previous, data)
        const place = __BRANDED__ ? await seatOf(fresh) : fresh.remote ? fresh.csrf : 'local'
        if (opening) opening.signal.throwIfAborted()
        late?.throwIfAborted()
        limit.answered()
        const calm = __BRANDED__ && !!shown && !waiting
        cache = shown = fresh
        remote = !!fresh.remote
        isPaired = fresh.phoneAlerts !== undefined
        over = false
        lost = 0
        clearTimeout(again)
        lock(false)
        showError('')
        // Server news draws in the background. An action that waits for its
        // result, such as opening a new chat, still sees it at once.
        const draw = () => {
          take(place)
          set(fresh)
        }
        if (calm) startTransition(draw)
        else draw()
      } catch (e) {
        cache = undefined
        clearTimeout(again)
        if (opening && opening.slept()) {
          finishOpening()
          // A sleeping phone is not offline. Read again as soon as it wakes.
          const resume = () => {
            if (document.hidden) return
            document.removeEventListener('visibilitychange', resume)
            void sync()
          }
          if (document.hidden) document.addEventListener('visibilitychange', resume)
          else resume()
          return
        }
        over = isPaired && !dropped(e)
        if (e instanceof GatewayExpired) {
          // Drafts stay on the device. The worker session may still be valid.
          clear()
          lock('gateway')
          showError('')
        } else if (failure(e) === 'Sign in again.') {
          void clearOnSignOut()
          if (__BRANDED__) noteSignOut()
          clear()
          lock(e instanceof PairingRequired ? 'phone' : 'owner')
          showError('')
        } else {
          if (paired() && dropped(e)) {
            // Try again quietly. The limit above clears the screen in time.
            again = setTimeout(() => void sync(), 700)
            return
          }
          if (__BRANDED__ && shown && !paired()) {
            // Try again quietly before saying anything.
            lost ||= Date.now()
            const left = lost + grace - Date.now()
            again = setTimeout(() => void sync(), left > 0 ? Math.min(700, left) : 5000)
            if (left > 0) return
          }
          // A paired phone whose access ended gets an answer, so its chats leave at once.
          if (paired() || (!__BRANDED__ && previous?.phoneAlerts !== undefined)) clear()
          showError('Offline. Reconnect to sync your conversations.')
        }
      }
    })
    const refresh = () => {
      waiting++
      return sync().finally(() => waiting--)
    }
    // A phone that slept starts with a fresh wait. A paired one never does.
    const wake = () => {
      lost = 0
      limit.check()
      return sync()
    }
    return { refresh, follow: sync, wake: __BRANDED__ ? wake : sync, ended: () => over }
  })
  useEffect(() => {
    let disposed = false
    queueMicrotask(() => {
      if (!disposed) void refresh()
    })
    return () => {
      disposed = true
    }
  }, [refresh])
  useLayoutEffect(() => {
    if (__BRANDED__ && (state || login || error)) finishOpening()
  }, [state, login, error])
  const connected = !!state
  useEffect(() => {
    if (__BRANDED__ && connected) warmPanels()
  }, [connected])
  useEffect(() => {
    if (!error || connected || login) return
    let timer: ReturnType<typeof setTimeout> | undefined
    let gone = false
    const later = () => {
      clearTimeout(timer)
      if (__BRANDED__ && !gone && !document.hidden && !ended()) timer = setTimeout(retry, 5000)
    }
    const retry = () => {
      clearTimeout(timer)
      if (document.hidden || (__BRANDED__ && ended())) return
      void refresh().finally(later)
    }
    later()
    window.addEventListener('online', retry)
    document.addEventListener('visibilitychange', retry)
    return () => {
      gone = true
      clearTimeout(timer)
      window.removeEventListener('online', retry)
      document.removeEventListener('visibilitychange', retry)
    }
  }, [error, connected, login, refresh, ended])
  // A network can die without a sign. A paired phone in use asks now and then,
  // so the limit on its chats also starts when nothing else is going on.
  const watched = __BRANDED__ && state?.phoneAlerts !== undefined
  useEffect(() => {
    if (!watched) return
    const timer = setInterval(() => {
      if (!document.hidden) void follow()
    }, 30000)
    return () => clearInterval(timer)
  }, [watched, follow])
  useEffect(() => {
    if (!connected) return
    const stream = new EventSource('/api/events?writing=1')
    if (checkRelease) {
      stream.addEventListener('open', checkRelease)
      stream.addEventListener('update', checkRelease)
    }
    const release = connectAnswers(stream)
    let retry: ReturnType<typeof setTimeout> | undefined
    stream.onmessage = () => void follow()
    stream.onerror = () => {
      void follow()
      // A browser gives up for good after an error page, such as from a proxy
      // in front of a restarting server.
      if (__BRANDED__ && stream.readyState === EventSource.CLOSED) {
        clearTimeout(retry)
        retry = setTimeout(() => redial((n) => n + 1), 3000)
      }
    }
    const sync = () => {
      if (!document.hidden) void wake()
    }
    document.addEventListener('visibilitychange', sync)
    window.addEventListener('online', sync)
    window.addEventListener('pageshow', sync)
    return () => {
      clearTimeout(retry)
      release()
      stream.close()
      document.removeEventListener('visibilitychange', sync)
      window.removeEventListener('online', sync)
      window.removeEventListener('pageshow', sync)
    }
  }, [connected, follow, wake, line, state?.csrf])
  return (
    <>
      {error && (
        <button className="connection" onClick={refresh}>
          {error} Retry
        </button>
      )}
      {state ? (
        <ReminderFeed.Provider value={__BRANDED__ && state.sharedReminders ? { ids: state.sharedReminders, csrf: state.csrf, refresh } : undefined}>
          <Workspace key={seat} state={state} refresh={refresh} />
        </ReminderFeed.Provider>
      ) : login === 'phone' ? (
        <Suspense
          fallback={
            <div className="welcome">
              <Mark />
            </div>
          }
        >
          <PairDevice refresh={refresh} />
        </Suspense>
      ) : login === 'gateway' ? (
        <div className="welcome">
          <div className="stack signin">
            <Mark />
            <h1>Sign in again</h1>
            <p>Your secure connection expired.</p>
            {/* Return through a network navigation in this installed app. The
                proxy may redirect back across sites, which API routes reject. */}
            <button className="pill primary" onClick={() => __BRANDED__ ? reloadHere() : location.assign('/api/access')}>
              Continue
            </button>
          </div>
        </div>
      ) : login ? (
        <div className="welcome">
          <form
            className="stack signin"
            onSubmit={async (e) => {
              e.preventDefault()
              try {
                await request('/api/login', { key: new FormData(e.currentTarget).get('key') })
                await refresh()
              } catch (error) {
                const message = failure(error)
                showError(
                  message === 'Please wait a minute before trying again.' ||
                    message === 'Sign out an older login in Settings → Account on another device.'
                    ? message
                    : 'Unable to sign in. Check the owner key.',
                )
              }
            }}
          >
            <Mark />
            <h1>Sign in to RGOS</h1>
            <input
              aria-label="Owner key"
              type="password"
              name="key"
              autoComplete="current-password"
              placeholder="Owner key"
              required
            />
            <button className="pill primary" type="submit">
              Sign in
            </button>
          </form>
        </div>
      ) : __BRANDED__ && document.getElementById('opening') ? null : (
        <div className="welcome">
          <Mark />
        </div>
      )}
    </>
  )
}
if (__BRANDED__) installHoverLabels()
void registerServiceWorker()
const checkRelease = __BRANDED__ ? startAutoUpdate() : undefined
createRoot(document.getElementById('root')!).render(<App />)
