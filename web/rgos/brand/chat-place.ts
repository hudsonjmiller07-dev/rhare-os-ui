// A device bookmark contains identifiers and geometry only. The server sends the
// full timeline, but Rows initially mounts only a screenful at its newest end.
const key = 'rhare.chat-places.v1'
type Bookmark = { thread: string; id: string; top: number }
type Row = { id: string }

function bookmarks(): Bookmark[] {
  try {
    const data = JSON.parse(localStorage.getItem(key) ?? '[]')
    if (Array.isArray(data))
      return data.slice(0, 48).filter((p) =>
        typeof p?.thread === 'string' && p.thread.length <= 128 &&
        typeof p.id === 'string' && p.id.length <= 256 &&
        Number.isFinite(p.top) && Math.abs(p.top) < 1e7,
      ).map(({ thread, id, top }) => ({ thread, id, top }))
  } catch { /* Private storage is optional. */ }
  return []
}

export function chatPlace(thread: string, rows: Row[]) {
  const saved = bookmarks().find((p) => p.thread === thread)
  if (!saved) return
  const index = rows.findIndex((row) => row.id === saved.id)
  if (index < 0) return
  // Far back in history, use the same bounded window as message search. Keep
  // recent positions live all the way to the end without a Later messages step.
  return {
    first: Math.max(0, index - 8),
    end: index + 80 < rows.length ? index + 40 : undefined,
    resume: { id: saved.id, top: saved.top },
  }
}

// Each displayed timeline entry, including a bot exchange or progress update,
// has exactly one top-level turn. Older pages prepend more without changing end.
const turns = (stream: HTMLElement) => stream.querySelectorAll('.transcript > .turn')

export function restoreChatPlace(stream: HTMLElement, rows: Row[], end: number, resume: { id: string; top: number }) {
  const index = rows.findIndex((row) => row.id === resume.id)
  if (index < 0) return false
  const nodes = turns(stream)
  const row = nodes[nodes.length - end + index]
  if (!row) return false
  stream.scrollTop += row.getBoundingClientRect().top - stream.getBoundingClientRect().top - resume.top
  return true
}

export function rememberChatPlace(thread: string, stream: HTMLElement, rows: Row[], end: number, following: boolean) {
  if (!stream.clientHeight || !rows.length) return
  const next = bookmarks().filter((p) => p.thread !== thread)
  // At the bottom, always follow incoming messages, even on a later launch.
  if (!following) {
    const nodes = turns(stream)
    const edge = stream.getBoundingClientRect().top
    let i = 0
    while (i < nodes.length - 1 && nodes[i].getBoundingClientRect().bottom <= edge) i++
    const row = rows[end - nodes.length + i]
    if (!nodes[i] || !row || row.id === 'waiting' || row.id.startsWith('starting:')) return
    next.unshift({ thread, id: row.id, top: nodes[i].getBoundingClientRect().top - edge })
  }
  try {
    if (next.length) localStorage.setItem(key, JSON.stringify(next.slice(0, 48)))
    else localStorage.removeItem(key)
  } catch { /* No storage space. Reading and following still work. */ }
}
