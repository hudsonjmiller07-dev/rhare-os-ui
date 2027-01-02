import type { Message } from '../client'

declare const __BRANDED__: boolean

// The RGOS worker records a placeholder before an agent starts, and then
// timestamps the progress replies and final answer separately. These are
// display rows only. They never change the messages used for recall or replies.
export function chatTimeline(messages: Message[]) {
  const shown: Message[] = []
  const waiting = new Map<string, Message>()
  for (const m of messages) {
    if (m.botId) {
      m.updates?.forEach((text, i) => {
        shown.push({
          id: 'update:' + m.id + ':' + i,
          runId: m.runId,
          threadId: m.threadId,
          botId: m.botId,
          createdAt: m.updateTimes?.[i] ?? m.createdAt,
          status: 'done',
          provider: null,
          text,
        })
      })
      // Plain chats keep each queued task in place. The branded timeline has
      // one typing row per bot. Both receive rows after steering is filtered.
      if (__BRANDED__ && m.status === 'working' && m.progress?.phase !== 'computer') {
        const current = waiting.get(m.botId)
        if (!current || (current.queued && !m.queued)) waiting.set(m.botId, m)
        continue
      }
    }
    shown.push(m.answeredAt ? { ...m, createdAt: m.answeredAt } : m)
  }
  shown.sort((a, b) => a.createdAt - b.createdAt)
  return [...shown, ...waiting.values()]
}

// Optimistic sends occupy the same spot as the confirmed message.
export function showWaiting(rows: Message[], pending?: Message) {
  if (!pending) return rows
  const at = rows.findIndex((row) => row.status === 'working' && row.progress?.phase !== 'computer')
  return at < 0 ? [...rows, pending] : [...rows.slice(0, at), pending, ...rows.slice(at)]
}
