import { useEffect, useMemo, useRef } from 'react'
import { request, type Snapshot } from '../client'
import { readEvent } from '../unread'
import { aside } from './bot-messages'

// Only visible bot replies count. The background-chat projection has already
// removed hidden prompts, intermediate narration and quiet results.
export function useReplyDots(state: Snapshot, selected: string | undefined, refresh: () => Promise<void>) {
  const { csrf, messages, sharedReads } = state
  const waiting = useMemo(() => {
    const byChat = new Map<string, string[]>()
    if (sharedReads) for (const m of messages) {
      if (!m.unreadReceipt || !m.botId || aside(m)) continue
      const receipts = byChat.get(m.threadId) ?? []
      receipts.push(m.unreadReceipt)
      byChat.set(m.threadId, receipts)
    }
    return byChat
  }, [messages, sharedReads])
  const sending = useRef(new Set<string>())
  useEffect(() => {
    if (!sharedReads || !waiting.size) return
    async function acknowledge(threadId: string) {
      const sent = sending.current
      const receipts = waiting.get(threadId)?.filter(id => !sent.has(id))
      if (!receipts?.length) return
      receipts.forEach(id => sent.add(id))
      try {
        for (let i = 0; i < receipts.length; i += 256) {
          await request('/api/action', { type: 'readReplies', threadId, receipts: receipts.slice(i, i + 256) },
            csrf, AbortSignal.timeout(10000))
        }
        await refresh()
      } catch {
        // A later snapshot or reconnect will retry. Never mark a newer reply.
      } finally {
        receipts.forEach(id => sent.delete(id))
      }
    }
    function check() {
      if (selected && !document.hidden) void acknowledge(selected)
    }
    function mark(event: Event) {
      void acknowledge((event as CustomEvent<string>).detail)
    }
    check()
    document.addEventListener('visibilitychange', check)
    window.addEventListener('online', check)
    window.addEventListener(readEvent, mark)
    return () => {
      document.removeEventListener('visibilitychange', check)
      window.removeEventListener('online', check)
      window.removeEventListener(readEvent, mark)
    }
  }, [waiting, sharedReads, selected, csrf, refresh])
  return useMemo(() => new Set(waiting.keys()), [waiting])
}
