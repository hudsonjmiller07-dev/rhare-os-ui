import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Menu } from '@base-ui/react/menu'
import {
  ArrowDown,
  ArrowUp,
  Bell,
  ChevronRight,
  CircleAlert,
  CircleHelp,
  Clock3,
  Copy,
  Eye,
  EyeOff,
  FolderInput,
  FolderPlus,
  FolderPlusCorner,
  Folders,
  Mail,
  MoreHorizontal,
  Pause,
  Pencil,
  Pin,
  PinOff,
  Settings2,
  Star,
  Trash2,
} from 'lucide-react'
import { failure, request, type Message, type Snapshot, type Thread } from './client'
import { initials, Portrait } from './marks'
import { isBackgroundRun } from './background'
import type { CharacterState } from './brand/characters'
import { Panel } from './panels'
import { taskIndex } from './task-index'
import { SectionsDialog, shift, useSections, type SectionDialog } from './sections'
import { plainText } from './writing-tools'
import { clearThreadUnread, markThreadUnread, useChatPress } from './roster-support'
import { TileCards } from './brand/hover-label'
import { CopyIdIcon, PinIcon, UnreadIcon, WindowsIcon } from './brand/menu-icons'
import { markThreadRead } from './unread'
import { usePagePosition } from './brand/device-place'
import { HoldChat, type HeldChat } from './brand/hold-chat'
import './roster.css'
import './roster-actions.css'

export { clearThreadUnread, markThreadUnread, useRosterUnread } from './roster-support'

// Only the hidden list stays on the device. Visibility is a presentation preference and
// never changes membership, notifications, permission checks or running work.
const key = 'rgos.roster.v1'
declare const __BRANDED__: boolean
type Placement = 'pinned' | 'hidden'
type Stored = Placement | 'hidden-pinned'
function readRoster(): Record<string, Stored> {
  try {
    const saved = JSON.parse(localStorage.getItem(key) || '{}')
    return Object.fromEntries(
      Object.entries(saved).filter(
        (entry): entry is [string, Stored] =>
          entry[1] === 'pinned' || entry[1] === 'hidden' || entry[1] === 'hidden-pinned',
      ),
    )
  } catch {
    return {}
  }
}

export function useRoster(threads: Thread[], expanded: boolean, state?: Snapshot, refresh?: () => Promise<void>) {
  const [stored, setPlacement] = useState(readRoster)
  const shared = __BRANDED__ ? state?.sharedPins : undefined
  const [failure, report] = useState('')
  const queue = useRef(Promise.resolve())
  const [pending, setPending] = useState(new Map<string, boolean>())
  const [legacy, migrated] = useState(() => {
    if (!shared) return []
    try { if (localStorage.getItem('rhare.pins-imported')) return [] } catch { /* optional */ }
    return Object.keys(stored).filter(id => stored[id] !== 'hidden' && threads.some(t => t.id === id))
  })
  const send = (data: object, done: (ok: boolean) => void) => {
    if (!state || !refresh) return
    queue.current = queue.current.then(async () => {
      report('')
      try {
        await request('/api/owner', data, state.csrf, AbortSignal.timeout(10000))
        await refresh()
        done(true)
      } catch {
        report('Could not sync pins. Reopen to try again.')
        done(false)
      }
    })
  }
  useEffect(() => {
    if (!shared || !refresh) return
    if (legacy.length) send({ importPins: legacy }, ok => {
      if (!ok) return
      try { localStorage.setItem('rhare.pins-imported', '1') } catch { /* import is idempotent */ }
      migrated([])
    })
    const failed = () => report('Could not sync your unread mark. Try again.')
    window.addEventListener('rhare:flag-failed', failed)
    return () => window.removeEventListener('rhare:flag-failed', failed)
  }, [])
  const visiblePins = new Set([...(shared ?? []), ...legacy])
  for (const [id, pin] of pending) pin ? visiblePins.add(id) : visiblePins.delete(id)
  // Hiding does not discard a pin, its position, or its section membership.
  const placement: Record<string, Placement> = Object.fromEntries(
    Object.entries(stored).map(([id, value]) => [id, value === 'hidden-pinned' ? 'hidden' : value]),
  )
  if (shared) {
    for (const id of Object.keys(placement)) if (placement[id] === 'pinned') delete placement[id]
    for (const id of visiblePins) if (!placement[id]) placement[id] = 'pinned'
  }
  const { sections, update } = useSections()
  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.key === key || event.key === null) setPlacement(readRoster())
    }
    window.addEventListener('storage', sync)
    return () => window.removeEventListener('storage', sync)
  }, [])
  function change(id: string, position?: Placement) {
    const next = { ...stored }
    if (shared) {
      if (position === 'hidden') next[id] = 'hidden'
      else delete next[id]
      if (position === 'pinned' || (!position && placement[id] === 'pinned')) {
        const pinned = !!position
        setPending(now => new Map(now).set(id, pinned))
        send({ pin: { id, pinned } }, () => setPending(now => {
          const copy = new Map(now)
          if (copy.get(id) === pinned) copy.delete(id)
          return copy
        }))
      }
    } else if (position === 'hidden' && next[id] === 'pinned') next[id] = 'hidden-pinned'
    else if (!position && next[id] === 'hidden-pinned') next[id] = 'pinned'
    else if (position) next[id] = position
    else delete next[id]
    setPlacement(next)
    try {
      localStorage.setItem(key, JSON.stringify(next))
    } catch {
      // Private browsing can limit persistence to this tab.
    }
  }
  const pins = Object.keys(placement).filter((id) => placement[id] === 'pinned')
  const pinned = threads.filter((t) => placement[t.id] === 'pinned')
  pinned.sort((a, b) => pins.indexOf(a.id) - pins.indexOf(b.id))
  const regular = threads.filter((t) => !placement[t.id])
  if (!__BRANDED__ && !expanded) regular.sort((a, b) => Number(b.group) - Number(a.group))
  const hidden = threads.filter((t) => placement[t.id] === 'hidden')
  const membership = new Map<string, Thread[]>()
  const groups = sections.map((section) => ({ section, chats: [] as Thread[] }))
  for (const { section, chats } of groups) for (const id of section.members) membership.set(id, chats)
  const rest: Thread[] = []
  for (const chat of regular) (membership.get(chat.id) ?? rest).push(chat)
  // Keyboard shortcuts follow visible chats first. Search, unread counts and
  // the empty-state check still need the chats behind folded headings.
  const visible = [...pinned, ...groups.flatMap((g) => (g.section.collapsed ? [] : g.chats)), ...rest]
  const list = [...visible, ...groups.flatMap((g) => (g.section.collapsed ? g.chats : []))]
  return { failure, visible, list, hidden, placement, change, pinned, groups, rest, sections, update }
}
type Roster = ReturnType<typeof useRoster>

function useOngoing({ runs, messages, threads }: Snapshot) {
  return useMemo(() => {
    // Work hidden from the chat should not ring the sidebar avatar either.
    const visible = new Set(messages.filter((m) => m.botId && m.status === 'working').map((m) => m.runId))
    const index = taskIndex(
      runs.filter((r) => r.status === 'paused' || (visible.has(r.id) && !isBackgroundRun(r))),
      messages,
      __BRANDED__,
    )
    // A question or a sign-in page there waits for the owner.
    const asking = new Set(threads.filter((t) => t.approvals?.length || t.signIns?.length).map((t) => t.id))
    return (id: string) => {
      const group = index.get(id)
      const queued = group?.working.filter((item) => item.run.queued).length ?? 0
      const running = (group?.working.length ?? 0) > queued
      const count = group?.paused.length ?? 0
      const waiting = count ? count + (count === 1 ? ' paused task' : ' paused tasks') : ''
      const asks = asking.has(id)
      // Each bot of a group moves on its own account.
      const busy = group?.working.flatMap(({ workingBots }) => workingBots ? [...workingBots] : []) ?? []
      const description = [asks && 'Needs you', running && 'Working', queued && queued + ' queued', waiting]
        .filter(Boolean)
        .join(' · ')
      return { asks, running, busy, queued, waiting, description }
    }
  }, [runs, messages, threads])
}

// The phone list can narrow to chats that are waiting for the owner.
export type RosterFilter = 'all' | 'unread' | 'attention'
const quiet = { runs: [], messages: [], threads: [] } as unknown as Snapshot
export function useRosterFilter(
  state: Snapshot,
  roster: Roster,
  unread: ReadonlySet<string>,
  last: Map<string, Message>,
  phone: boolean,
) {
  const [choice, choose] = useState<RosterFilter>('all')
  const ongoing = useOngoing(phone ? state : quiet)
  const value = phone ? choice : 'all'
  const matches = {
    all: roster.list,
    unread: phone ? roster.list.filter((t) => unread.has(t.id)) : [],
    attention: phone
      ? roster.list.filter((t) => {
          const { asks, waiting, description } = ongoing(t.id)
          return asks || !!waiting || (!description && last.get(t.id)?.status === 'error')
        })
      : [],
  }
  return {
    value,
    choose,
    counts: { unread: matches.unread.length, attention: matches.attention.length },
    chats: value === 'all' ? undefined : matches[value],
  }
}

const time = new Intl.DateTimeFormat([], { hour: 'numeric', minute: '2-digit' })
const date = new Intl.DateTimeFormat([], { month: 'short', day: 'numeric' })
function Preview({
  message,
  thread,
  status,
  running,
  asks,
}: {
  message?: Message
  thread: Thread
  status: string
  asks: boolean
  running: boolean
}) {
  // Bound Markdown parsing to the visible excerpt. The chat, search and
  // exports retain the complete source, including destinations and syntax.
  const text = message?.text.slice(0, 768)
  const preview = useMemo(() => (text ? plainText(text).replace(/\s+/g, ' ').trim() : ''), [text])
  const fallback =
    message?.attachments?.[0]?.name || (thread.group ? thread.botIds.length + ' bots' : 'New conversation')
  if (asks) return <small><b className="asks-you">Needs you</b>{preview && ' · ' + preview}</small>
  // A character that works moves. That says enough beside the last message.
  if (__BRANDED__ && running) return <small>{preview || fallback}</small>
  return <small>{running ? 'Working…' : (status ? status + ' · ' : '') + (preview || fallback)}</small>
}
function PlainPins({ className, children }: { className: string; preview?: unknown; children: ReactNode }) {
  return (
    <div className={className} role="group" aria-label="Pinned chats">
      {children}
    </div>
  )
}
const Pins = __BRANDED__ ? TileCards : PlainPins
// A bot that works moves by itself (brand/alive.css). This says so in words.
function Working() {
  return <i aria-label="Working" className={__BRANDED__ ? 'at-it' : 'busy-ring'} />
}
// Which faces of a chat move. A group shows each bot that is at work.
function moodsOf(t: Thread, { asks, running, busy }: { asks: boolean; running: boolean; busy: string[] }) {
  const moods: Record<string, CharacterState> = {}
  if (__BRANDED__ && running && !asks) {
    for (const id of t.group ? busy : t.botIds) moods[id] = 'working'
  }
  return moods
}
const nobody = { name: 'You' }
export function RosterList({
  state,
  roster,
  current,
  last,
  unread,
  select,
  editBot,
  deleteBot,
  openHidden,
  expanded,
  phone = false,
  only,
  showAll,
}: {
  state: Snapshot
  roster: Roster
  current?: string
  last: Map<string, Message>
  unread: ReadonlySet<string>
  select: (id: string) => void
  editBot: (id: string) => void
  deleteBot: (bot: { id: string; name: string }) => void
  openHidden: () => void
  expanded: boolean
  phone?: boolean
  only?: Thread[]
  showAll?: () => void
}) {
  const [menu] = useState(() => Menu.createHandle<Thread>())
  usePagePosition('rail', 'list', '.rail-list')
  const { list, hidden, placement, change, pinned: pins, groups, rest, sections, update } = roster
  const [sectionMenu] = useState(() => Menu.createHandle<string>())
  const [dialog, open] = useState<SectionDialog>()
  const desk = __BRANDED__ && !phone
  // The phone shows only the bots of a group.
  const owner = desk ? (state.owner ?? nobody) : undefined
  const roomy = __BRANDED__ && expanded
  const [warning, warn] = useState('')
  const [showHidden, disclose] = useState(false)
  const [copyFallback, setCopyFallback] = useState('')
  const [copied, confirmCopy] = useState(0)
  const returnTo = useRef('')
  // On a phone a held chat lifts out of the list. A mouse keeps the menu.
  const [held, hold] = useState<HeldChat>()
  const holds = __BRANDED__ && phone
  const press = useChatPress((button) => {
    returnTo.current = button.id
    const thread = state.threads.find((t) => 'roster-chat-' + t.id === button.id)
    if (holds && !mouse.current && thread)
      return hold({ thread, row: button.parentElement!, keys: typed.current })
    menu.open(button.dataset.trigger!)
  }, holds ? 400 : undefined)
  const sectionHold = useChatPress((button) => sectionMenu.open(button.dataset.trigger!), undefined, __BRANDED__)
  const ongoing = useOngoing(state)
  const today = new Date().toDateString()
  const hiddenUnread = hidden.filter((t) => unread.has(t.id)).length
  const hiddenPaused = hidden.some((t) => ongoing(t.id).waiting)
  const hiddenAsks = hidden.some((t) => ongoing(t.id).asks)
  const hiddenCurrent = hidden.some((t) => t.id === current)
  const hiddenTitle = __BRANDED__ && phone ? 'Hidden chats' : 'Hidden Bots'
  const hiddenDescription = [
    hidden.length + (hidden.length === 1 ? ' chat' : ' chats'),
    hiddenUnread && hiddenUnread + ' unread',
    hiddenAsks && 'Needs you',
    hiddenPaused && 'Paused tasks',
    hiddenCurrent && 'Current chat',
  ]
    .filter(Boolean)
    .join(' · ')
  useEffect(() => {
    if (!copied) return
    const timeout = window.setTimeout(() => confirmCopy(0), 2100)
    return () => window.clearTimeout(timeout)
  }, [copied])
  async function copy(id: string) {
    try {
      await navigator.clipboard.writeText(id)
      confirmCopy(Date.now())
    } catch {
      setCopyFallback(id)
    }
  }
  function preview(id: string) {
    const t = pins.find((chat) => chat.id === id)
    if (!t) return
    const m = last.get(id)
    const text =
      plainText(m?.text.slice(0, 768) ?? '').replace(/\s+/g, ' ').trim() ||
      m?.attachments?.[0]?.name ||
      (t.group ? t.botIds.length + ' bots' : 'New conversation')
    return { icon: <Portrait thread={t} bots={state.bots} size={16} owner={owner} />, name: t.title, text }
  }
  // A right click opens the menu at the pointer. Touch and keys use the row.
  const mouse = useRef(false)
  const typed = useRef(false)
  const [spot, setSpot] = useState<{ x: number; y: number }>()
  const windows = __BRANDED__ && !phone
  function visit(id: string) {
    clearThreadUnread(id)
    select(id)
  }
  function restore(id: string) {
    const row = document.getElementById('roster-chat-' + id)
    if (row) return row
    const section = sections.find((s) => s.members.includes(id))
    return (
      (section && document.getElementById('roster-section-' + section.id)) ||
      document.getElementById('roster-hidden')
    )
  }
  // After the menu, focus goes back to the row itself. The row may have moved,
  // so wait for it, and only show a focus ring to someone using the keyboard.
  function settleFocus(id: string, target: string) {
    requestAnimationFrame(() => {
      const active = document.activeElement
      if (active && active !== document.body && !active.closest('[role="menu"]')) return
      if (document.querySelector('[role="dialog"],[role="alertdialog"],dialog[open]')) return
      const el = (target && document.getElementById(target)) || restore(id)
      if (!el) return
      if (!typed.current) {
        const loud = () => {
          delete el.dataset.quiet
          el.removeEventListener('blur', loud)
          el.removeEventListener('keydown', loud)
        }
        el.dataset.quiet = ''
        el.addEventListener('blur', loud, { once: true })
        el.addEventListener('keydown', loud, { once: true })
      }
      el.focus({ preventScroll: !typed.current })
    })
  }
  // The star is on the bot the owner chose. Until then the first pinned one.
  const ownChat = (t: Thread) => !t.group && state.bots.some((b) => b.id === t.botIds[0])
  const main = __BRANDED__
    ? (state.threads.find((t) => ownChat(t) && t.botIds[0] === state.mainBot) ?? pins.find(ownChat))?.id
    : undefined
  async function makeMain(t: Thread) {
    warn('')
    try {
      await request('/api/owner', { mainBot: t.botIds[0] }, state.csrf, AbortSignal.timeout(30000))
    } catch (error) {
      warn(failure(error))
    }
  }
  async function reorder(id: string, offset: number) {
    warn(await update(shift(id, offset)))
  }
  function reveal(id: string) {
    change(id)
    if (hidden.length === 1) disclose(false)
    requestAnimationFrame(() => restore(id)?.focus())
  }
  function row(t: Thread, i: number, rows: Thread[]) {
    const m = last.get(t.id)
    const { asks, running, busy, queued, waiting, description: activity } = ongoing(t.id)
    const paused = !asks && !running && !queued && !!waiting
    const failed = !activity && m?.status === 'error'
    const pinned = placement[t.id] === 'pinned'
    const concealed = placement[t.id] === 'hidden'
    const previous = rows[i - 1]
    const split =
      !concealed &&
      !groups.length &&
      previous &&
      !pinned &&
      (placement[previous.id] === 'pinned' || (!__BRANDED__ && !expanded && previous.group !== t.group))
    const status = failed ? 'Failed' : activity
    const description = [concealed && 'Hidden', pinned && 'Pinned', status, unread.has(t.id) && 'Unread']
      .filter(Boolean)
      .join(' · ')
    const trigger = 'chat-actions-' + t.id
    const size = !expanded ? (__BRANDED__ ? 36 : 30) : !roomy || phone ? 32 : pinned ? 64 : 36
    const working = running && !asks
    const moods = moodsOf(t, { asks, running, busy })
    // An answer you have not seen yet.
    if (__BRANDED__ && !activity && m?.status === 'done' && m.botId && unread.has(t.id)) moods[m.botId] = 'happy'
    const when = m && new Date(m.createdAt)
    return (
      <div key={t.id}>
        {split && <div className="rail-sep" />}
        <div className="roster-row">
          <button
            {...press}
            id={'roster-chat-' + t.id}
            data-trigger={trigger}
            className="chat-link"
            aria-keyshortcuts="Shift+F10"
            data-unread={unread.has(t.id) || undefined}
            aria-label={t.title + (t.id === main ? ', main bot' : '')}
            aria-description={description || undefined}
            title={roomy ? undefined : __BRANDED__ && working ? t.title : [t.title, description].filter(Boolean).join(' · ')}
            aria-current={t.id === current ? 'page' : undefined}
            onClick={() => visit(t.id)}
          >
            <span className="portrait" data-working={(__BRANDED__ && working) || undefined}>
              <Portrait thread={t} bots={state.bots} size={size} owner={owner} moods={moods} />
              {t.id === main && (!__BRANDED__ || !unread.has(t.id)) && (
                <i className="main-star" aria-hidden="true">
                  <svg viewBox="0 0 24 24">
                    <path d="M12 2.6l2.9 5.9 6.5.9-4.7 4.6 1.1 6.5L12 17.4l-5.8 3.1 1.1-6.5L2.6 9.4l6.5-.9z" />
                  </svg>
                </i>
              )}
              {pinned && <Pin className="pinned" size={15} />}
              {asks && <CircleHelp size={18} className="asks" aria-hidden />}
              {working && <Working />}
              {!asks && !running && !!queued && <Clock3 size={16} className="queued" aria-hidden />}
              {paused && <Pause size={16} className="paused" />}
              {failed && <CircleAlert size={16} className="failed" />}
              {unread.has(t.id) && <i aria-label="Unread" className="dot" />}
            </span>
            {expanded && (
              <span className="rail-text">
                <strong>{t.title}</strong>
                {when && (
                  <time dateTime={when.toISOString()} title={when.toLocaleString()}>
                    {(when.toDateString() === today ? time : date).format(when)}
                  </time>
                )}
                <Preview message={m} thread={t} running={running} asks={asks} status={status} />
              </span>
            )}
          </button>
          {concealed && expanded && !desk && (
            <button
              className="icon rs-unhide"
              title="Unhide"
              aria-label={'Unhide ' + t.title}
              onClick={() => reveal(t.id)}
            >
              <Eye size={16} />
            </button>
          )}
          <Menu.Trigger
            className="icon roster-more"
            id={trigger}
            handle={menu}
            payload={t}
            onPointerDownCapture={() => {
              returnTo.current = ''
            }}
            onKeyDownCapture={() => {
              returnTo.current = ''
            }}
            aria-label={'Chat actions for ' + t.title}
            title={roomy ? undefined : 'Chat actions'}
          >
            <MoreHorizontal size={16} />
          </Menu.Trigger>
        </div>
      </div>
    )
  }
  return (
    <nav
      className="rail-list"
      aria-label="Chat list"
      // React also sends events from the open menu here. Those must not move it.
      onPointerDownCapture={(e) => {
        if (!__BRANDED__ || !e.currentTarget.contains(e.target as Node)) return
        mouse.current = e.pointerType === 'mouse'
        typed.current = false
        setSpot(undefined)
      }}
      onKeyDownCapture={(e) => {
        if (!__BRANDED__ || !e.currentTarget.contains(e.target as Node)) return
        mouse.current = false
        typed.current = true
        setSpot(undefined)
      }}
      onContextMenuCapture={(e) => {
        if (!__BRANDED__ || !e.currentTarget.contains(e.target as Node)) return
        if (mouse.current) setSpot({ x: e.clientX, y: e.clientY })
      }}
    >
      {only ? (
        only.length ? (
          only.map(row)
        ) : (
          <div className="sb-none">
            <p>No bots</p>
            <button className="pill" onClick={showAll}>
              Show all bots
            </button>
          </div>
        )
      ) : groups.length ? (
        <>
          {!__BRANDED__ && (
          <button
            className="rs-manage"
            aria-label="Manage sections"
            title="Manage sections"
            onClick={() => open({ mode: 'manage' })}
          >
            <Folders size={16} />
            {expanded && (
              <>
                <span>Sections</span>
                <Settings2 size={15} />
              </>
            )}
          </button>
          )}
          {!!pins.length && (
            <Pins className="rs-block rs-pins" preview={preview}>
              {expanded && <div className="rs-label">Pinned</div>}
              {pins.map(row)}
            </Pins>
          )}
          {groups.map(({ section: s, chats }) => {
            const active = chats.some((t) => t.id === current)
            const alerts = chats.filter((t) => unread.has(t.id)).length
            const waiting = chats.some((t) => ongoing(t.id).waiting)
            const asks = chats.some((t) => ongoing(t.id).asks)
            const info = [
              chats.length + ' ' + (chats.length === 1 ? 'chat' : 'chats'),
              alerts && alerts + ' unread',
              asks && 'Needs you',
              waiting && 'Paused tasks',
              active && 'Current chat',
            ]
              .filter(Boolean)
              .join(' · ')
            return (
              <div className="rs-block" key={s.id} role="group" aria-label={s.name}>
                <div className="rs-head">
                  <button
                    {...(__BRANDED__ && sectionHold)}
                    id={'roster-section-' + s.id}
                    data-trigger={__BRANDED__ ? 'section-actions-' + s.id : undefined}
                    aria-keyshortcuts={__BRANDED__ ? 'Shift+F10' : undefined}
                    className="rs-toggle"
                    aria-expanded={!s.collapsed}
                    aria-label={(s.collapsed ? 'Expand ' : 'Collapse ') + s.name}
                    title={s.name + ' · ' + info}
                    aria-description={info}
                    data-selected={(s.collapsed && active) || undefined}
                    onClick={async () =>
                      warn(
                        await update((rows) =>
                          rows.map((item) =>
                            item.id === s.id ? { ...item, collapsed: !item.collapsed } : item,
                          ),
                        ),
                      )
                    }
                  >
                    <ChevronRight className="rs-chevron" size={14} />
                    <span dir="auto">{expanded ? s.name : initials(s.name)}</span>
                    {s.collapsed && !!alerts && <i className="dot" />}
                    {s.collapsed && asks && <CircleHelp className="rs-asks" size={14} />}
                    {s.collapsed && waiting && !asks && <Pause className="rs-wait" size={12} />}
                    {expanded && <small>{chats.length}</small>}
                  </button>
                  {__BRANDED__ ? (
                    <Menu.Trigger
                      className="icon rs-more"
                      id={'section-actions-' + s.id}
                      handle={sectionMenu}
                      payload={s.id}
                      aria-label={'Section actions for ' + s.name}
                    >
                      <MoreHorizontal size={16} />
                    </Menu.Trigger>
                  ) : expanded && (
                    <button
                      className="icon"
                      aria-label={'Edit section ' + s.name}
                      title="Edit section"
                      onClick={() => open({ mode: 'edit', section: s })}
                    >
                      <MoreHorizontal size={16} />
                    </button>
                  )}
                </div>
                {!s.collapsed && chats.map(row)}
              </div>
            )
          })}
          {!!rest.length && (
            <div className="rs-block" role="group" aria-label="Other chats">
              {expanded ? <div className="rs-label">Other chats</div> : <div className="rail-sep" />}
              {rest.map(row)}
            </div>
          )}
        </>
      ) : roomy ? (
        <>
          {!!pins.length && (
            <Pins className="rs-block rs-pins" preview={preview}>
              <div className="rs-label">Pinned</div>
              {pins.map(row)}
            </Pins>
          )}
          {rest.map(row)}
        </>
      ) : (
        <>
          {list.map(row)}
          {!__BRANDED__ && (
            <button
              className="rs-manage"
              aria-label="New section"
              title="New section"
              onClick={() => open({ mode: 'edit' })}
            >
              <FolderPlus size={16} />
              {expanded && <span>New section</span>}
            </button>
          )}
        </>
      )}
      {(warning || roster.failure) && (
        <p role="alert" className="rs-warning">
          {warning || roster.failure}
        </p>
      )}
      {!only && !!hidden.length && (
        <div className="rs-hidden" role="group" aria-label={hiddenTitle}>
          <div className="rs-head">
            <button
              id="roster-hidden"
              className="rs-toggle"
              aria-expanded={showHidden}
              aria-label={(showHidden ? 'Collapse ' : 'Expand ') + hiddenTitle}
              aria-description={hiddenDescription}
              title={desk && expanded ? undefined : hiddenTitle + ' · ' + hiddenDescription}
              data-selected={(!showHidden && hiddenCurrent) || undefined}
              onClick={() => disclose(!showHidden)}
            >
              <ChevronRight className="rs-chevron" size={14} />
              {!(desk && expanded) && <EyeOff size={16} />}
              {expanded && <span>{hiddenTitle}</span>}
              {!showHidden && !!hiddenUnread && <i className="dot" />}
              {!showHidden && hiddenAsks && <CircleHelp size={14} className="rs-asks" />}
              {!showHidden && hiddenPaused && !hiddenAsks && <Pause size={12} className="rs-wait" />}
              {expanded && <small>{hidden.length}</small>}
            </button>
            {!__BRANDED__ && (
              <button
                className="icon"
                onClick={() => {
                  disclose(false)
                  openHidden()
                }}
                title="Manage hidden chats"
                aria-label="Hidden chats"
              >
                <MoreHorizontal size={16} />
              </button>
            )}
          </div>
          {showHidden && hidden.map(row)}
        </div>
      )}
      {!!copied && (
        <div role="status" className="rs-copied">
          Conversation ID copied
        </div>
      )}
      {copyFallback && (
        <Panel
          title="Conversation ID"
          description="Select and copy the ID below."
          close={() => setCopyFallback('')}
        >
          <input
            aria-label="Conversation ID"
            className="rp-input"
            readOnly
            value={copyFallback}
            onFocus={(e) => e.currentTarget.select()}
            onClick={(e) => e.currentTarget.select()}
          />
        </Panel>
      )}
      {dialog && (
        <SectionsDialog
          key={dialog.mode}
          state={state}
          dialog={dialog}
          open={open}
          close={() => open(undefined)}
          sections={sections}
          update={update}
          placement={placement}
        />
      )}
      {held && (
        <HoldChat
          key={held.thread.id}
          {...held}
          {...{ state, roster, copy, warn }}
          last={last.get(held.thread.id)}
          unread={unread.has(held.thread.id)}
          working={ongoing(held.thread.id).running}
          makeMain={ownChat(held.thread) && held.thread.id !== main ? () => void makeMain(held.thread) : undefined}
          newSection={() => open({ mode: 'edit', thread: held.thread })}
          hide={() => {
            change(held.thread.id, 'hidden')
            if (held.thread.id === current) select('')
          }}
          reveal={() => reveal(held.thread.id)}
          remove={() => deleteBot({ id: held.thread.botIds[0], name: held.thread.title })}
          refocus={() => {
            document.getElementById('roster-chat-' + held.thread.id)?.focus({ preventScroll: true })
            settleFocus(held.thread.id, '')
          }}
          close={() => hold(undefined)}
        />
      )}
      <Menu.Root handle={menu} modal={false}>
        {({ payload: t }) =>
          t && (
            <Menu.Portal>
              <Menu.Positioner
                side="bottom"
                align={spot ? 'start' : 'center'}
                anchor={spot && { getBoundingClientRect: () => new DOMRect(spot.x, spot.y, 0, 0) }}
                sideOffset={spot ? 2 : 5}
                collisionPadding={10}
                className="menu-pos"
              >
                <Menu.Popup
                  className={'menu rs-chat-menu' + (__BRANDED__ ? ' sb-menu' : '')}
                  onKeyDownCapture={(e) => {
                    if (e.key !== 'Escape') typed.current = true
                  }}
                  finalFocus={() => {
                    const target = returnTo.current
                    returnTo.current = ''
                    if (document.querySelector('[role="dialog"]')) return false
                    if (__BRANDED__) {
                      settleFocus(t.id, target)
                      return false
                    }
                    return target ? (document.getElementById(target) ?? restore(t.id) ?? true) : true
                  }}
                >
                  {placement[t.id] === 'hidden' && (
                    <Menu.Item onClick={() => reveal(t.id)}>
                      <Eye /> Unhide
                    </Menu.Item>
                  )}
                  {!(desk && placement[t.id] === 'hidden') && (
                  <Menu.Item
                    onClick={() => {
                      returnTo.current = 'roster-chat-' + t.id
                      if (placement[t.id] === 'hidden' && hidden.length === 1) disclose(false)
                      change(t.id, placement[t.id] === 'pinned' ? undefined : 'pinned')
                    }}
                  >
                    {placement[t.id] === 'pinned' ? (
                      <>
                        {__BRANDED__ ? <PinIcon off /> : <PinOff />}
                        {__BRANDED__ ? 'Unpin' : 'Unpin chat'}
                      </>
                    ) : (
                      <>
                        {__BRANDED__ ? <PinIcon /> : <Pin />}
                        {placement[t.id] === 'hidden' ? 'Unhide and pin' : __BRANDED__ ? 'Pin' : 'Pin chat'}
                      </>
                    )}
                  </Menu.Item>
                  )}
                  {__BRANDED__ && ownChat(t) && t.id !== main && (
                    <Menu.Item
                      onClick={() => {
                        returnTo.current = 'roster-chat-' + t.id
                        void makeMain(t)
                      }}
                    >
                      <Star /> Make main bot
                    </Menu.Item>
                  )}
                  {placement[t.id] !== 'hidden' && !(desk && placement[t.id] === 'pinned') && (
                    <>
                      {!!sections.length && (
                        <Menu.Item onClick={() => open({ mode: 'move', thread: t })}>
                          <FolderInput /> Move to section
                        </Menu.Item>
                      )}
                      <Menu.Item onClick={() => open({ mode: 'edit', thread: t })}>
                        {__BRANDED__ ? <FolderPlusCorner /> : <FolderPlus />} Move to new section
                      </Menu.Item>
                    </>
                  )}
                  {!__BRANDED__ && <Menu.Separator />}
                  {__BRANDED__ && unread.has(t.id) ? (
                    <Menu.Item
                      onClick={() => {
                        clearThreadUnread(t.id)
                        markThreadRead(t.id)
                      }}
                    >
                      <Bell /> Mark as read
                    </Menu.Item>
                  ) : (
                    <Menu.Item disabled={unread.has(t.id)} onClick={() => markThreadUnread(t.id)}>
                      {__BRANDED__ ? <UnreadIcon /> : <Mail />} Mark as unread
                    </Menu.Item>
                  )}
                  {windows && (
                    <Menu.Item onClick={() => window.open('/n/' + t.id, '_blank', 'popup,width=1000,height=800')}>
                      <WindowsIcon /> New window
                    </Menu.Item>
                  )}
                  {__BRANDED__ && <Menu.Separator />}
                  <Menu.Item onClick={() => copy(t.id)}>
                    {__BRANDED__ ? <CopyIdIcon /> : <Copy />} Copy conversation ID
                  </Menu.Item>
                  {!t.group && !desk && (
                    <Menu.Item onClick={() => editBot(t.botIds[0])}>
                      <Pencil /> Rename
                    </Menu.Item>
                  )}
                  {__BRANDED__ && <Menu.Separator />}
                  {placement[t.id] !== 'hidden' && (
                    <Menu.Item
                      aria-description={__BRANDED__ ? 'Hiding is local. Work and alerts continue.' : undefined}
                      onClick={() => {
                        returnTo.current = 'roster-hidden'
                        change(t.id, 'hidden')
                        if (t.id === current) select('')
                      }}
                    >
                      <EyeOff /> Hide from sidebar
                    </Menu.Item>
                  )}
                  {!__BRANDED__ && (
                    <>
                      <Menu.Separator />
                      <div className="menu-note roster-note">Hiding is local. Work and alerts continue.</div>
                    </>
                  )}
                  {!t.group && (
                    <Menu.Item
                      className="rs-delete-bot"
                      onClick={() => deleteBot({ id: t.botIds[0], name: t.title })}
                    >
                      <Trash2 /> {__BRANDED__ ? 'Delete' : 'Delete bot'}
                    </Menu.Item>
                  )}
                </Menu.Popup>
              </Menu.Positioner>
            </Menu.Portal>
          )
        }
      </Menu.Root>
      {__BRANDED__ && (
        <Menu.Root handle={sectionMenu} modal={false}>
          {({ payload: id }) => {
            const at = sections.findIndex((s) => s.id === id)
            const section = sections[at]
            const rename = (
              <Menu.Item onClick={() => open({ mode: 'edit', section })}>
                <Pencil /> Rename
              </Menu.Item>
            )
            return (
              section && (
                <Menu.Portal>
                  <Menu.Positioner
                    side="bottom"
                    align={spot ? 'start' : 'end'}
                    anchor={spot && { getBoundingClientRect: () => new DOMRect(spot.x, spot.y, 0, 0) }}
                    sideOffset={spot ? 2 : 5}
                    collisionPadding={10}
                    className="menu-pos"
                  >
                    <Menu.Popup
                      className="menu sb-menu rs-section-menu"
                      finalFocus={() => {
                        if (document.querySelector('[role="dialog"]')) return false
                        return document.getElementById('roster-section-' + id) ?? true
                      }}
                    >
                      {/* The phone lists the moves first. */}
                      {desk && rename}
                      <Menu.Item disabled={!at} onClick={() => reorder(section.id, -1)}>
                        <ArrowUp /> Move up
                      </Menu.Item>
                      <Menu.Item disabled={at === sections.length - 1} onClick={() => reorder(section.id, 1)}>
                        <ArrowDown /> Move down
                      </Menu.Item>
                      {!desk && rename}
                      <Menu.Separator />
                      <Menu.Item className="rs-delete-bot" onClick={() => open({ mode: 'edit', section, remove: true })}>
                        <Trash2 /> Delete
                      </Menu.Item>
                    </Menu.Popup>
                  </Menu.Positioner>
                </Menu.Portal>
              )
            )
          }}
        </Menu.Root>
      )}
    </nav>
  )
}

export function HiddenChats({
  state,
  roster,
  unread,
  close,
  select,
}: {
  state: Snapshot
  roster: Roster
  unread?: ReadonlySet<string>
  close: () => void
  select: (id: string) => void
}) {
  const ongoing = useOngoing(state)
  return (
    <Panel title="Hidden chats" description="Hidden on this device. Work and alerts continue." close={close}>
      {roster.hidden.map((t) => {
        const active = ongoing(t.id)
        const detail = [active.description, unread?.has(t.id) && 'Unread'].filter(Boolean).join(' · ')
        return (
          <div key={t.id} className="hidden-row">
            <button
              className="new-choice"
              aria-description={detail || undefined}
              title={detail || undefined}
              onClick={() => {
                clearThreadUnread(t.id)
                select(t.id)
              }}
            >
              <span className="portrait">
                <Portrait
                  thread={t}
                  bots={state.bots}
                  size={32}
                  moods={moodsOf(t, active)}
                />
                {active.asks && <CircleHelp size={18} className="asks" aria-hidden />}
                {!__BRANDED__ && active.running && !active.asks && <i aria-hidden="true" className="busy-ring" />}
                {!active.asks && !active.running && !!active.queued && <Clock3 size={16} className="queued" aria-hidden />}
                {!active.asks && !active.running && !active.queued && active.waiting && (
                  <Pause size={16} className="paused" />
                )}
                {unread?.has(t.id) && <i className="dot" aria-hidden="true" />}
              </span>
              <b>{t.title}</b>
            </button>
            <button
              className="pill"
              aria-label={'Unhide ' + t.title}
              onClick={() => {
                roster.change(t.id)
                if (roster.hidden.length === 1) close()
              }}
            >
              <Eye size={15} />
              Unhide
            </button>
          </div>
        )
      })}
      {!roster.hidden.length && <p>All chats are visible.</p>}
    </Panel>
  )
}
