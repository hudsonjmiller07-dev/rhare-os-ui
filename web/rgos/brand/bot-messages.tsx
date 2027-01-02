import {
  useLayoutEffect,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type ReactNode,
  type Ref,
} from 'react'
import { flushSync } from 'react-dom'
import { Menu } from '@base-ui/react/menu'
import { ArrowLeftRight } from 'lucide-react'
import type { Bot, Message, Run, Snapshot, Thread } from '../client'
import { Answer } from '../answer'
import { Avatar, botColor } from '../marks'
import { SharedFiles } from '../media'
import { MentionLinks } from '../mentions'
import { ToolSteps } from '../tool-steps'
import { Working } from '../progress'
import { chatTimeline } from './chat-timeline'

// When one bot messages another, the chat shows a single "Messaged" line in
// place of the raw messages, and the other bot's own chat shows "Message from".
// Both open the exchange itself. The server marks these messages. In a group,
// what members say to each other is public and has no mark.
export type Exchange = { key: string; run: string; from: string; to: string; messages: Message[] }
// `by` is the member who asked, for a group.
type Line = { kind: 'to' | 'from'; by?: string; peers: { id: string; key: string }[] }
export type BotTalk = {
  rows: Message[] // what the chat shows, with a stand-in message for each line
  lines: Map<string, Line>
  exchanges: Map<string, Exchange>
  hidden: Map<string, { key: string; line: string }> // where a message went that the chat leaves out
  turns: Map<string, string> // keeps one typing row in place while the work changes hands
  names: Map<string, string> // bots that are gone
  helpers: Map<string, string> // who really works, or waits, behind a row of this chat's bot
}

/** Said between two bots, out of the chat. What the asking bot then tells the
 * owner keeps the mark, so other bots stay out, but the chat shows it.
 * Every request to another bot starts with its @name. */
export const aside = (m: Message) => !!m.between && (m.botId === m.between[1] || m.text.startsWith('@'))

// One pass for the whole chat, only when messages or runs change.
export function botTalk(messages: Message[], runs: Map<string, Run>, threads: Thread[], thread: Thread) {
  const me = thread.group ? undefined : thread.botIds[0]
  const wanted = new Set<string>()
  for (const m of messages)
    if (m.between && (m.threadId === thread.id || runs.get(m.runId)?.threadId === thread.id ||
      (me && m.between.includes(me)))) wanted.add(m.runId)
  if (!wanted.size) return
  const myGroups = new Set(threads.filter((t) => t.group && me && t.botIds.includes(me)).map((t) => t.id))
  const talk: BotTalk = {
    rows: [],
    lines: new Map(),
    exchanges: new Map(),
    hidden: new Map(),
    turns: new Map(),
    names: new Map(),
    helpers: new Map(),
  }
  const spoke = new Set<string>() // run and bot, for each bot with a voice in the chat of that run
  const replies = new Map<string, number>()
  const lastRow = new Map<string, Message>()
  const lastLine = new Map<string, string>()
  const covered = new Map<string, { m: Message; exchange: Exchange }[]>()
  for (const m of messages) {
    const own = m.threadId === thread.id
    if (!own && !wanted.has(m.runId)) continue
    if (!m.between || !m.botId || !aside(m)) {
      if (m.botId) spoke.add(m.runId + m.botId)
      if (!own) continue
      talk.rows.push(m)
      lastRow.set(m.runId, m)
      const count = replies.get(m.runId)
      if (count !== undefined && m.botId) {
        talk.turns.set(m.id, m.runId + ':' + count)
        replies.set(m.runId, count + 1)
      }
      continue
    }
    const [from, to] = m.between
    if (m.formerBotName) talk.names.set(m.botId, m.formerBotName)
    const key = m.runId + ':' + [from, to].sort().join(':')
    let exchange = talk.exchanges.get(key)
    if (!exchange) {
      exchange = { key, run: m.runId, from, to, messages: [] }
      talk.exchanges.set(key, exchange)
    }
    exchange.messages.push(m)
    const asker = exchange.from
    // Private rows can live in the original chat or the recipient's DM.
    // A helper's follow-up belongs in its own DM too, while a group
    // member's assignment stays in that group.
    const origin = runs.get(m.runId)?.threadId
    const sentHere = origin === thread.id && thread.botIds.includes(asker)
    const sentByMe = me === asker && (!origin || !myGroups.has(origin))
    if (!own && !sentHere && !sentByMe && me !== exchange.to) continue
    const mine = me ? from === me || to === me : sentHere || spoke.has(m.runId + asker) || !lastLine.has(m.runId)
    const kind = me && asker !== me && exchange.to === me ? 'from' : 'to'
    // What a helper asks on its own shows in the helper's chat.
    const id = own && !mine ? lastLine.get(m.runId)! : 'line:' + m.runId + ':' + (me ? kind : asker)
    let line = talk.lines.get(id)
    if (!line) {
      line = { kind, by: me ? undefined : asker, peers: [] }
      talk.lines.set(id, line)
      // No run of its own, so nothing that belongs to a run lands on a line.
      const row: Message = { id, threadId: thread.id, runId: '', botId: 'line', provider: null, text: '', status: 'done', createdAt: m.createdAt }
      talk.rows.push(row)
      if (own || sentHere) {
        replies.set(m.runId, replies.get(m.runId) ?? 0)
        lastRow.set(m.runId, row)
        lastLine.set(m.runId, id)
      }
    }
    if (mine && !line.peers.some((peer) => peer.key === key))
      line.peers.push({ id: asker === me || !me ? exchange.to : asker, key })
    if (own) talk.hidden.set(m.id, { key, line: id })
    if (!own && !sentHere) continue
    if (!covered.has(m.runId)) covered.set(m.runId, [])
    covered.get(m.runId)!.push({ m, exchange })
  }
  // The bot of this chat that a helper works for, also through another helper.
  function host(run: string, { from }: Exchange) {
    if (me) return me
    const seen = new Set<string>()
    while (!spoke.has(run + from) && !seen.has(from)) {
      seen.add(from)
      from = [...talk.exchanges.values()].find((e) => e.run === run && e.to === from)?.from ?? from
    }
    return from
  }
  // Work that waits, pauses or fails out of sight still needs one place here
  // for its working line, Resume, Stop or Send again.
  const standIns = new Map<Message, Message>()
  for (const [run, rows] of covered) {
    const status = runs.get(run)?.status
    if (!status || status === 'done') continue
    const source = rows.find(({ m }) => m.status === status)
    if (!source || talk.rows.some((m) => m.runId === run && m.botId && m.status === status)) continue
    const { id, threadId, runId, provider, text, createdAt, progress } = source.m
    standIns.set(lastRow.get(run)!, {
      ...{ id, threadId, runId, provider, status, text, createdAt },
      botId: host(run, source.exchange),
      // The helper's own words about its work stay in the exchange.
      progress: { phase: 'handoff', started: progress?.started ?? createdAt },
    })
    talk.helpers.set(id, source.m.botId!)
    talk.turns.set(id, run + ':' + replies.get(run))
    talk.hidden.delete(id)
  }
  if (standIns.size)
    talk.rows = talk.rows.flatMap((m) => {
      const extra = standIns.get(m)
      return extra ? [m, extra] : [m]
    })
  // "I'll ask Ben" says nothing more once the answer stands below the line.
  for (const [id, line] of talk.lines) {
    if (line.kind !== 'to') continue
    const at = talk.rows.findIndex((row) => row.id === id)
    const note = talk.rows[at - 1]
    if (!note?.botId || note.status !== 'done' || !note.runId || runs.get(note.runId)?.status !== 'done') continue
    if (!line.peers.some(({ key }) => talk.exchanges.get(key)?.run === note.runId)) continue
    if (note.updates?.length || note.postiz || note.approval) continue
    if (note.text.length > 200 || note.text.trim().includes('\n') || note.attachments?.length || note.clarification) continue
    const end = talk.rows.findIndex((row, i) => i > at && row.runId === note.runId && row.botId === note.botId && row.status === 'done' && !!row.text)
    if (end < 0) continue
    const answer = talk.rows[end]
    if (note.steps?.length) talk.rows[end] = { ...answer, steps: [...note.steps, ...(answer.steps ?? [])] }
    talk.hidden.set(note.id, { key: line.peers[0].key, line: id })
    talk.rows.splice(at - 1, 1)
  }
  // A file a helper made is part of the answer it was made for.
  for (const [run, rows] of covered) {
    if (runs.get(run)?.status !== 'done') continue
    for (const { m, exchange } of rows) {
      if (!m.attachments?.length) continue
      const asker = host(run, exchange)
      const at = talk.rows.findLastIndex((row) => row.runId === run && row.botId === asker)
      if (at < 0) continue
      const answer = talk.rows[at]
      const have = answer.attachments ?? []
      const more = m.attachments.filter((file) => !have.some(({ name }) => name === file.name))
      if (more.length) talk.rows[at] = { ...answer, attachments: [...have, ...more] }
    }
  }
  return talk
}

// Opening an exchange redraws only the exchange, never the chat under it.
type Opened = { key: string; message?: string; pattern?: RegExp }
function createDoor() {
  let now: Opened | undefined
  const listeners = new Set<() => void>()
  return {
    read: () => now,
    set(next?: Opened) {
      now = next
      listeners.forEach((listener) => listener())
    },
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}
type Door = ReturnType<typeof createDoor>
export const useExchangeDoor = () => useState(createDoor)[0]

const person = (id: string, bots: Bot[], talk: BotTalk) =>
  bots.find((bot) => bot.id === id) ?? { id, name: talk.names.get(id) ?? 'Deleted bot' }

/** Who a private message was for. */
export function otherSide(m: Message, bots: Bot[]) {
  const id = m.between?.find((id) => id !== m.botId)
  return bots.find((bot) => bot.id === id)?.name ?? 'Deleted bot'
}

export function BotLine({
  id,
  talk,
  bots,
  door,
  day,
  place,
}: {
  id: string
  talk: BotTalk
  bots: Bot[]
  door: Door
  day?: ReactNode
  place?: Ref<HTMLElement>
}) {
  const { kind, by, peers } = talk.lines.get(id)!
  const people = peers.map((peer) => ({ ...peer, bot: person(peer.id, bots, talk) }))
  const words = kind === 'to' ? 'Messaged' : 'Message from'
  return (
    <div className={day ? 'turn dated' : 'turn'}>
      {day && <div className="day">{day}</div>}
      <div className="bot-line" ref={place as Ref<HTMLDivElement>}>
        <span>
          {by ? (
            <>
              <bdi>{person(by, bots, talk).name}</bdi> messaged
            </>
          ) : (
            words
          )}
        </span>
        {people.length > 2 ? (
          <Menu.Root modal={false}>
            <Menu.Trigger type="button" className="bot-line-peer" aria-label={'Choose from ' + people.length + ' Bots'}>
              <span className="bot-line-stack">
                {people.slice(0, 3).map(({ key, bot }) => (
                  <Avatar key={key} bot={bot} size={15} />
                ))}
              </span>
              <bdi>{people.length} Bots</bdi>
            </Menu.Trigger>
            <Menu.Portal>
              <Menu.Positioner side="bottom" align="center" sideOffset={4} collisionPadding={10} className="menu-pos">
                {/* The exchange takes the focus, not the line. */}
                <Menu.Popup className="menu bot-line-menu" finalFocus={() => !door.read()}>
                  {people.map(({ key, bot }) => (
                    <Menu.Item key={key} aria-label={'Open exchange with ' + bot.name} onClick={() => door.set({ key })}>
                      <Avatar bot={bot} size={17} />
                      <bdi>{bot.name}</bdi>
                    </Menu.Item>
                  ))}
                </Menu.Popup>
              </Menu.Positioner>
            </Menu.Portal>
          </Menu.Root>
        ) : (
          people.map(({ key, bot }, i) => (
            <span className="bot-line-part" key={key}>
              {i > 0 && <span className="bot-line-and">and</span>}
              <button
                type="button"
                className="bot-line-peer"
                aria-label={'Open exchange with ' + bot.name}
                title={bot.name}
                onClick={() => door.set({ key })}
              >
                <Avatar bot={bot} size={15} />
                <bdi>{bot.name}</bdi>
              </button>
            </span>
          ))
        )}
      </div>
    </div>
  )
}

type ViewProps = {
  talk?: BotTalk
  door: Door
  state: Snapshot
  thread: Thread
  runs: Map<string, Run>
  focus?: { id: string; pattern?: RegExp }
  select: (id: string) => void
  act: (type: string, runId: string) => unknown
  inspect: (runId: string) => void
  when: (time: number) => ReactNode
}
export function BotExchange(props: ViewProps) {
  const { talk, door, focus, state } = props
  const opened = useSyncExternalStore(door.subscribe, door.read)
  // Search, quotes, activity and links can lead to a message the chat leaves out.
  // Each visit counts once, and an alert can arrive before its message does.
  const target = focus && talk?.hidden.get(focus.id)?.key
  const seen = useRef<object>(undefined)
  useLayoutEffect(() => {
    if (!focus || seen.current === focus || !state.messages.some((m) => m.id === focus.id)) return
    seen.current = focus
    door.set(target ? { key: target, message: focus.id, pattern: focus.pattern } : undefined)
  }, [focus, target, door, state.messages])
  const exchange = opened && talk?.exchanges.get(opened.key)
  if (!talk || !exchange) return null
  return <View key={opened.key + (opened.message ?? '')} {...props} talk={talk} exchange={exchange} opened={opened} />
}

const layers = 'dialog[open],[role="dialog"],[role="alertdialog"],[role="menu"]:not([data-closed]),[role="listbox"]'
const joins = (a: Message | undefined, b: Message | undefined) =>
  !!a && !!b && a.botId === b.botId && b.createdAt - a.createdAt < 180000
const sameDay = (a: number, b: number) => new Date(a).toDateString() === new Date(b).toDateString()

function View({
  talk,
  door,
  state,
  thread,
  runs,
  select,
  act,
  inspect,
  when,
  exchange,
  opened,
}: ViewProps & { talk: BotTalk; exchange: Exchange; opened: Opened }) {
  const view = useRef<HTMLElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const opener = useRef<Element | null>(null)
  const atEnd = useRef(false)
  const { run: runId } = exchange
  const messages = useMemo(() => chatTimeline(exchange.messages), [exchange.messages])
  const from = person(exchange.from, state.bots, talk)
  const to = person(exchange.to, state.bots, talk)
  const run = runs.get(runId)

  function close() {
    flushSync(() => door.set())
    const target = opener.current
    if (target instanceof HTMLElement && target.isConnected && target !== document.body)
      target.focus({ preventScroll: true })
  }
  const latest = useRef(close)
  useLayoutEffect(() => {
    latest.current = close
  })
  useLayoutEffect(() => {
    const stream = list.current!
    const active = document.activeElement
    const menu = active?.closest('[role="menu"]')?.getAttribute('aria-labelledby')
    opener.current ??= menu ? document.getElementById(menu) : active
    stream.focus({ preventScroll: true })
    const found = opened.message && stream.querySelector('[aria-current="location"]')
    if (found) (found.querySelector('mark') ?? found).scrollIntoView({ block: 'center' })
    atEnd.current = stream.scrollHeight - stream.clientHeight - stream.scrollTop <= 1
  }, [])
  // An exchange still under way follows its newest message, as a chat does.
  const last = messages.at(-1)
  useLayoutEffect(() => {
    if (atEnd.current && list.current) list.current.scrollTop = list.current.scrollHeight
  }, [last?.id, last?.text, last?.status, messages.length])
  useEffect(() => {
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return
      if ([...document.querySelectorAll(layers)].some((layer) => layer !== view.current)) return
      event.preventDefault()
      latest.current()
    }
    // Choosing the open chat in the list goes back to it.
    const pick = ({ target }: MouseEvent) => {
      if (target instanceof Element && target.closest('.roster [aria-current="page"]')) latest.current()
    }
    window.addEventListener('keydown', escape, true)
    window.addEventListener('click', pick)
    return () => {
      window.removeEventListener('keydown', escape, true)
      window.removeEventListener('click', pick)
    }
  }, [])
  const visit = useMemo(
    () => (id: string) => (id === thread.id ? latest.current() : select(id)),
    [thread.id, select],
  )

  return (
    <MentionLinks bots={state.bots} threads={state.threads} select={visit}>
      <section
        ref={view}
        role="dialog"
        aria-label={'Exchange between ' + from.name + ' and ' + to.name}
        className="bot-exchange"
        onDragOver={(e) => {
          // The message box is out of sight, so files have nowhere to go.
          e.preventDefault()
          e.stopPropagation()
          e.dataTransfer.dropEffect = 'none'
        }}
      >
        <header className="bx-head">
          <h2 className="bx-pill">
            <Avatar bot={from} size={22} />
            <bdi>{from.name}</bdi>
            <ArrowLeftRight size={14} role="img" aria-label="and" />
            <Avatar bot={to} size={22} />
            <bdi>{to.name}</bdi>
          </h2>
        </header>
        <div
          className="bx-stream"
          ref={list}
          tabIndex={-1}
          onScroll={({ currentTarget: el }) => {
            atEnd.current = el.scrollHeight - el.clientHeight - el.scrollTop <= 1
          }}
        >
          <div className="transcript">
            {messages.map((m, i) => {
              const bot = person(m.botId!, state.bots, talk)
              const before = messages[i - 1]
              const newDay = !before || !sameDay(before.createdAt, m.createdAt)
              const cont = joins(before, m) && !newDay
              const next = messages[i + 1]
              const leads = joins(m, next) && next.status !== 'working' && sameDay(m.createdAt, next.createdAt)
              const typing = m.status === 'working'
              const found = opened.message === m.id
              const prefix = m.handoffTo && '@' + person(m.handoffTo, state.bots, talk).name + ' '
              const text = prefix && m.text.startsWith(prefix) ? m.text.slice(prefix.length) : m.text
              return (
                <div className={'turn' + (cont ? ' continuation' : '') + (leads ? ' leads' : '')} key={m.id}>
                  {newDay && <div className="day">{when(m.createdAt)}</div>}
                  {!cont && !typing && (
                    <div className="message-route turn-name" style={{ '--bot': botColor(bot) } as CSSProperties}>
                      <bdi>{bot.name}</bdi>
                    </div>
                  )}
                  <article
                    className={typing ? 'theirs is-typing' : 'theirs'}
                    aria-label={cont ? bot.name : undefined}
                    aria-current={found ? 'location' : undefined}
                  >
                    {!typing && <span className="turn-bot">{!leads && <Avatar bot={bot} size={22} />}</span>}
                    <div className="bubble">
                      {typing ? (
                        <Working message={m} bot={bot as Bot} inspect={() => inspect(m.runId)} />
                      ) : (
                        <>
                          {!!m.attachments?.length && <SharedFiles items={m.attachments} />}
                          <div className="msg">
                            {m.status === 'done' ? (
                              <Answer sender={m.botId!} text={text} pattern={found ? opened.pattern : undefined} />
                            ) : (
                              text
                            )}
                          </div>
                          {m.status === 'paused' && run?.status === 'paused' && (
                            <div className="ops">
                              {!run.retiredSource && (
                                <button type="button" className="pill primary" onClick={() => act('resume', m.runId)}>
                                  Resume
                                </button>
                              )}
                              <button type="button" className="pill" onClick={() => act('stop', m.runId)}>
                                Stop
                              </button>
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  </article>
                  {!typing && !!m.steps?.length && <ToolSteps steps={m.steps} />}
                </div>
              )
            })}
          </div>
        </div>
        <footer className="bx-foot">
          <button type="button" className="bx-close" onClick={close}>
            Close chat
          </button>
        </footer>
      </section>
    </MentionLinks>
  )
}
