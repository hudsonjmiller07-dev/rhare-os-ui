import type { Message, Run } from '../client'

// The first bot message nobody has seen yet, asked for while a chat opens.
// unread.ts marks the chat as read right after that first drawing, so this
// reads what it kept until then: results waiting to be seen, tasks that were
// still running, and whatever finished while the app was closed.
export function firstUnseen(rows: Message[], runs: Map<string, Run>): string | undefined {
  let saved: { through?: unknown; working?: unknown; unread?: unknown } | null = null
  try {
    saved = JSON.parse(localStorage.getItem('rgos.unread.v1') ?? 'null')
  } catch {
    return
  }
  if (!saved || typeof saved.through !== 'string') return
  const waiting = new Set<unknown>()
  for (const ids of [saved.unread, saved.working]) if (Array.isArray(ids)) for (const id of ids) waiting.add(id)
  let later = false
  const through = saved.through
  if (runs.has(through))
    for (const id of runs.keys()) {
      if (later) waiting.add(id)
      else later = id === through
    }
  return rows.find((m) => {
    const run = runs.get(m.runId)
    return m.botId && waiting.has(m.runId) && run && !run.quiet &&
      run.status !== 'working' && run.status !== 'stopped' && m.status === run.status
  })?.id
}

export function UnreadLine() {
  return (
    <div className="unread-line" role="separator" aria-label="Unread">
      <span aria-hidden>Unread</span>
    </div>
  )
}
