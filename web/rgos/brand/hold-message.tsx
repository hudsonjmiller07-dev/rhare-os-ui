import { useImperativeHandle, useRef, useState, type Ref, type RefObject } from 'react'
import { Copy } from 'lucide-react'
import { Answer } from '../answer'
import type { Message } from '../client'
import { Panel } from '../panels'
import { ReplyArrow, SpeakerMark } from './chat-icons'
import { HoldMenu, holdIcons, type HoldControl, type HoldRow } from './hold-menu'

const reactions = ['👍', '👎', '❤️', '😂', '🎉', '😮']
export type MessageHold = {
  open: (id: string, bubble: HTMLElement) => void
  // The full list of actions opened or closed inside this menu.
  tools: (open: boolean, reason?: string) => void
}
type Props = {
  ref: Ref<MessageHold>
  slot: RefObject<HTMLDivElement | null>
  find: (id: string) => Message | undefined
  canReply: (message?: Message) => boolean
  busy: boolean
  speaks: boolean
  focus: () => void
  reply: (id: string) => void
  unread: () => void
  copy: (value: string, id: string) => void
  read: (message: Message) => void
  react: (message: Message, emoji: string) => void
  pick: (id: string) => void
  more: (id: string) => void
  less: () => void
}

// The bubble gives a little under the finger before it lifts out of the chat.
export const pressed = (bubble: HTMLElement) =>
  matchMedia('(prefers-reduced-motion: reduce)').matches || !matchMedia('(max-width: 699px)').matches
    ? undefined
    : bubble.animate([{ transform: 'none' }, { transform: 'scale(0.98)' }], { duration: 260, delay: 140, easing: 'ease-out', fill: 'forwards' })

// Its own component, so opening it never draws the chat again.
export function HoldMessage({
  ref, slot, find, canReply, busy, speaks, focus, reply, unread, copy, read, react, pick, more, less,
}: Props) {
  const [held, hold] = useState<{ id: string; bubble: HTMLElement; from: Element | null }>()
  const [reading, select] = useState<Message>()
  const control = useRef<HoldControl>(null)
  useImperativeHandle(ref, () => ({
    open: (id, bubble) => hold({ id, bubble, from: document.activeElement }),
    tools(open, reason) {
      if (open || !control.current) return
      if (reason === 'item-press') control.current.close('picked')
      else if (reason === 'escape-key') control.current.fold()
    },
  }))
  const m = held && find(held.id)
  const text = reading && (
    <Panel title="Select text" close={() => select(undefined)}>
      <div className="hold-text">{reading.botId ? <Answer text={reading.text} /> : <p dir="auto">{reading.text}</p>}</div>
    </Panel>
  )
  if (!held || !m) return text
  const value = m.text || m.attachments?.map((a) => a.name).join('\n') || ''
  const copies = <Copy className="hold-copies" />
  const rows: (HoldRow | false)[] = [
    {
      id: 'reply',
      icon: <ReplyArrow />,
      label: 'Reply',
      disabled: !canReply(m) || busy,
      touch: focus,
      run: () => reply(m.id),
    },
    { id: 'unread', icon: holdIcons.unread, label: 'Mark as unread', run: unread },
    'line',
    { id: 'copy', icon: copies, label: 'Copy', disabled: !value, run: () => copy(value, m.id) },
    !!m.text && { id: 'select', icon: holdIcons.text, label: 'Select text', run: () => select(m) },
    !!m.botId && !!m.text && {
      id: 'aloud',
      icon: <SpeakerMark />,
      label: 'Read aloud',
      disabled: !speaks,
      run: () => read(m),
    },
    { id: 'request', icon: copies, label: 'Copy request ID', run: () => copy(m.runId, m.id) },
    'line',
    { id: 'more', label: 'More', more: slot },
  ]
  return (
    <>
    {text}
    <HoldMenu
      key={m.id}
      label="Message options"
      kind="message"
      source={held.bubble}
      side={m.botId ? 'left' : 'right'}
      control={control}
      top={
        m.status === 'done'
          ? [
              ...reactions.map((emoji) => ({
                id: 'react-' + emoji,
                icon: emoji,
                label: 'React ' + emoji,
                checked: !!m.reactions?.some((r) => !r.botId && r.emoji === emoji),
                disabled: busy,
                run: () => react(m, emoji),
              })),
              { id: 'reactions', icon: holdIcons.smile, label: 'More reactions', disabled: busy, run: () => pick(m.id) },
            ]
          : undefined
      }
      rows={rows.filter((row) => !!row)}
      opened={() => more(m.id)}
      folded={less}
      refocus={() => {
        // Back to where the owner was, but a phone's keyboard stays closed.
        const { from, bubble } = held
        const typing = from?.matches('input, textarea')
        if (from instanceof HTMLElement && from !== document.body && from.isConnected && !typing)
          return from.focus({ preventScroll: true })
        bubble.tabIndex = -1
        bubble.addEventListener('blur', () => bubble.removeAttribute('tabindex'), { once: true })
        bubble.focus({ preventScroll: true })
      }}
      done={() => {
        less()
        hold(undefined)
      }}
    />
    </>
  )
}
