import { useMemo, useState } from 'react'
import { Check, Copy, Eye, EyeOff, Folder, FolderInput, FolderPlusCorner, Pin, Share, SquarePen, Star, Trash2 } from 'lucide-react'
import { failure, request, type Message, type Snapshot, type Thread } from '../client'
import { Portrait, storedBotColor } from '../marks'
import { Panel, profileGuard } from '../panels'
import BotTemplate from '../bot-template'
import { getAvatar } from '../preferences'
import { clearThreadUnread, markThreadUnread } from '../roster-support'
import { move } from '../sections'
import { markThreadRead } from '../unread'
import type { useRoster } from '../roster'
import { plainText } from '../writing-tools'
import { HoldMenu, holdIcons, type HoldRow } from './hold-menu'

export type HeldChat = { thread: Thread; row: HTMLElement; keys?: boolean }
type Props = HeldChat & {
  state: Snapshot
  roster: ReturnType<typeof useRoster>
  last?: Message
  unread: boolean
  working: boolean
  makeMain?: () => void
  copy: (id: string) => void
  warn: (message: string) => void
  newSection: () => void
  hide: () => void
  reveal: () => void
  remove: () => void
  refocus: () => void
  close: () => void
}

// A finger held on a chat: its latest message above everything it can do.
export function HoldChat({
  thread: opened, row, keys, state, roster, last, unread, working, makeMain, copy, warn, newSection, hide, reveal, remove, refocus, close,
}: Props) {
  const thread = state.threads.find((t) => t.id === opened.id) ?? opened
  const [dialog, ask] = useState<'rename' | 'share'>()
  const [open, show] = useState(true)
  const { placement, change, sections, update } = roster
  const bot = thread.group ? undefined : state.bots.find((b) => b.id === thread.botIds[0])
  const hidden = placement[thread.id] === 'hidden'
  const pinned = placement[thread.id] === 'pinned'
  const own = !!last && !last.botId
  const text = useMemo(() => {
    const whole = plainText(last?.text.slice(0, 768) ?? '').trim()
    const start = [...whole].slice(0, 200).join('')
    return start.length < whole.length ? start.replace(/[\s.…]+$/, '') + '…' : whole
  }, [last?.text])
  const words =
    text || last?.attachments?.[0]?.name || (working ? 'Working…' : thread.group ? thread.botIds.length + ' bots' : 'New conversation')
  const section = sections.find((s) => s.members.includes(thread.id))
  const place = (to?: string) =>
    void update((rows) => move(rows, thread.id, to)).then(warn)
  const create = { id: 'section', icon: <FolderPlusCorner />, label: 'New section', run: newSection }
  const rows = (
    [
      unread
        ? { id: 'read', icon: holdIcons.unread, label: 'Mark read', run: () => (clearThreadUnread(thread.id), markThreadRead(thread.id)) }
        : { id: 'unread', icon: holdIcons.unread, label: 'Mark unread', run: () => markThreadUnread(thread.id) },
      !hidden && {
        id: 'pin',
        icon: <Pin className="hold-pin" />,
        label: pinned ? 'Unpin' : 'Pin',
        run: () => change(thread.id, pinned ? undefined : 'pinned'),
      },
      makeMain && { id: 'main', icon: <Star />, label: 'Make main bot', run: makeMain },
      !hidden &&
        (sections.length
          ? {
              id: 'move',
              icon: <FolderInput />,
              label: 'Move to',
              more: [
                ...sections.map((s) => ({
                  id: 'section-' + s.id,
                  icon: s === section ? <Check /> : <Folder />,
                  label: s.name,
                  checked: s === section,
                  run: () => place(s.id),
                })),
                ...(section ? [{ id: 'none', icon: <i />, label: 'No section', run: () => place() }] : []),
                'line',
                create,
              ],
            }
          : create),
      bot && { id: 'share', icon: <Share />, label: 'Share as template…', run: () => ask('share') },
      { id: 'rename', icon: <SquarePen />, label: 'Rename', run: () => ask('rename') },
      hidden
        ? { id: 'show', icon: <Eye />, label: 'Unhide', run: reveal }
        : { id: 'hide', icon: <EyeOff />, label: 'Hide', red: true, hint: 'Hiding is local. Work and alerts continue.', run: hide },
      {
        id: 'more',
        label: 'More',
        more: [
          hidden && { id: 'show-pinned', icon: <Pin className="hold-pin" />, label: 'Unhide and pin', run: () => change(thread.id, 'pinned') },
          { id: 'copy', icon: <Copy className="hold-copies" />, label: 'Copy ID', run: () => copy(thread.id) },
          bot && { id: 'delete', icon: <Trash2 />, label: 'Delete', red: true, run: remove },
        ].filter(Boolean),
      },
    ] as (HoldRow | false | undefined)[]
  ).filter((item) => !!item)
  const look = bot && getAvatar(bot.id, bot.appearance)
  return (
    <>
      {open && (
        <HoldMenu
          label={'Chat options for ' + thread.title}
          kind="chat"
          source={row}
          keys={keys}
          rows={rows}
          refocus={refocus}
          done={() => (dialog ? show(false) : close())}
          card={
            <>
              <header>
                <Portrait thread={thread} bots={state.bots} size={32} />
                <strong dir="auto">{thread.title}</strong>
              </header>
              <div className="hold-last">
                <p dir="auto" data-own={own || undefined}>
                  {words}
                </p>
              </div>
            </>
          }
        />
      )}
      {dialog === 'rename' && <Rename thread={thread} state={state} close={close} />}
      {dialog === 'share' && bot && look && (
        <Panel
          title="Share as template"
          description={bot.name + ' stays unchanged. Save the file, then send it to anyone you like.'}
          close={close}
        >
          <BotTemplate
            source={{
              name: bot.name,
              roleTitle: bot.roleTitle ?? '',
              order: bot.order,
              instructions: bot.instructions ?? '',
              avatar: { color: storedBotColor(bot), shape: look.shape, icon: look.photo ? undefined : look.icon },
            }}
            dirty={false}
            load={() => {}}
            close={close}
          />
        </Panel>
      )}
    </>
  )
}

function Rename({ thread, state, close }: { thread: Thread; state: Snapshot; close: () => void }) {
  // A live update must not replace the original values used for conflict detection.
  const [bot] = useState(() => (thread.group ? undefined : state.bots.find((b) => b.id === thread.botIds[0])))
  const [original] = useState(bot?.name ?? thread.title)
  const [name, rename] = useState(original)
  const [busy, wait] = useState(false)
  const [error, report] = useState('')
  const next = name.trim()
  async function save() {
    if (busy || !next) return
    if (next === original) return close()
    wait(true)
    report('')
    try {
      const guarded = bot && {
        id: bot.id,
        name: bot.name,
        instructions: bot.instructions ?? '',
        order: [...bot.order],
        roleTitle: bot.roleTitle ?? '',
        roleShared: bot.roleShared === true,
      }
      await request(
        '/api/action',
        guarded
          ? {
              type: 'updateBot',
              botId: guarded.id,
              expectedProfile: await profileGuard(guarded),
              name: next,
              instructions: guarded.instructions,
              order: guarded.order,
            }
          : {
              type: 'editGroup',
              threadId: thread.id,
              title: next,
              expectedTitle: original,
              groupAvatar: thread.groupAvatar ?? null,
              expectedAvatar: thread.groupAvatar ?? null,
            },
        state.csrf,
      )
      close()
    } catch (e) {
      report(failure(e))
      wait(false)
    }
  }
  return (
    <Panel title="Rename" close={close} locked={busy}>
      <form
        className="rp-form hold-rename"
        onSubmit={(e) => {
          e.preventDefault()
          void save()
        }}
      >
        <input
          className="rp-input"
          aria-label="Name"
          dir="auto"
          autoComplete="off"
          enterKeyHint="done"
          maxLength={bot ? 64 : 100}
          value={name}
          disabled={busy}
          onChange={(e) => rename(e.target.value)}
        />
        {error && <div role="alert">{error}</div>}
        <div className="rp-delete-actions">
          <button type="button" className="pill" disabled={busy} onClick={close}>
            Cancel
          </button>
          <button type="submit" className="pill primary" disabled={busy || !next} aria-busy={busy}>
            {busy ? 'Saving…' : 'Save'}
          </button>
        </div>
      </form>
    </Panel>
  )
}
