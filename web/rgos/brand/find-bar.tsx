import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown, ChevronUp, Search, X } from 'lucide-react'
import type { MessageFocus } from '../chat'
import type { Message } from '../client'

// Finding words in the open chat: a small bar over the messages. The newest
// match shows first, and the arrows step through the others in reading order.
export function FindBar({
  messages,
  asked,
  show,
  light,
  close,
}: {
  messages: Message[]
  // Grows each time the shortcut is pressed, so a second press starts over.
  asked: number
  show: (focus: MessageFocus) => void
  // Whether the match on screen is marked.
  light: (on: boolean) => void
  close: () => void
}) {
  const [query, search] = useState('')
  const [at, move] = useState<string>()
  const field = useRef<HTMLInputElement>(null)
  const text = useDeferredValue(query).trim()
  const pattern = useMemo(
    () => (text ? new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'iu') : undefined),
    [text],
  )
  const hits = useMemo(
    () =>
      pattern
        ? messages.filter((m) => pattern.test(m.text) || m.attachments?.some((file) => pattern.test(file.name)))
        : [],
    [messages, pattern],
  )
  // A letter more keeps the same message while it still matches.
  const known = hits.findIndex((m) => m.id === at)
  const index = known < 0 ? hits.length - 1 : known
  const id = hits[index]?.id
  useEffect(() => {
    if (id && pattern) {
      move(id)
      show({ id, pattern, quiet: true })
    }
    light(!!id)
  }, [id, pattern])
  useEffect(() => () => light(false), [])
  useEffect(() => {
    field.current?.focus({ preventScroll: true })
    field.current?.select()
  }, [asked])
  const step = (by: number) => hits.length && move(hits[(index + by + hits.length) % hits.length].id)
  const count = !text ? '' : hits.length ? index + 1 + ' of ' + hits.length : 'No matches'
  return (
    <div
      className="find-bar"
      role="search"
      aria-label="Find in chat"
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return
        if (e.key === 'Escape') {
          e.preventDefault()
          close()
        } else if (e.target === field.current && (e.key === 'Enter' || e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
          e.preventDefault()
          step(e.key === 'ArrowDown' || (e.key === 'Enter' && e.shiftKey) ? 1 : -1)
        }
      }}
    >
      <Search size={12} strokeWidth={2.2} aria-hidden="true" />
      <input
        ref={field}
        type="text"
        aria-label="Find in chat"
        placeholder="Find in chat"
        autoComplete="off"
        maxLength={1024}
        value={query}
        onChange={(e) => search(e.target.value)}
      />
      <small role="status">{count}</small>
      <i aria-hidden="true" />
      <button type="button" aria-label="Previous match" disabled={hits.length < 2} onClick={() => step(-1)}>
        <ChevronUp size={18} strokeWidth={1.6} />
      </button>
      <button type="button" aria-label="Next match" disabled={hits.length < 2} onClick={() => step(1)}>
        <ChevronDown size={18} strokeWidth={1.6} />
      </button>
      <button type="button" aria-label="Close find" onClick={close}>
        <X size={17} strokeWidth={1.6} />
      </button>
    </div>
  )
}
