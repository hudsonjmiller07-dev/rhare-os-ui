import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { Run, Snapshot } from './client'

declare const __BRANDED__: boolean

// The run order is append-only, including across incremental snapshots. Track
// the last observed ID plus unresolved tasks, since an old pause can be resumed
// after many newer messages. No names, excerpts or provider details are stored.
const key = 'rgos.unread.v1'
const limit = 256
type RecordIds = {
  first: string | null
  through: string | null
  working: string[]
  paused: string[]
  unread: string[]
}
const valid = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(value)
function decode(raw: string | null): RecordIds | null {
  if (!raw || raw.length > 70000) return null
  try {
    const data = JSON.parse(raw)
    if ((data.first !== null && !valid(data.first)) || (data.through !== null && !valid(data.through)))
      return null
    if (
      [data.working, data.paused, data.unread].every(
        (ids) => Array.isArray(ids) && ids.length <= limit && ids.every(valid),
      )
    )
      return data
  } catch {
    // Seed from the next snapshot if browser storage is empty or corrupt.
  }
  return null
}

// Preserve at least one recent result per chat before filling the remaining
// slots. A burst of work in one chat must not displace another chat's dot.
function bounded(ids: string[], byId: Map<string, Run>) {
  if (ids.length <= limit) return ids
  const kept = new Set<string>()
  const chats = new Set<string>()
  for (let i = ids.length - 1; i >= 0 && kept.size < limit; i--) {
    const run = byId.get(ids[i])
    if (!run) continue
    // A pause can later be stopped. Preserve a separate completed result.
    const slot = run.threadId + (run.status === 'paused' ? ':paused' : '')
    if (!chats.has(slot)) {
      kept.add(run.id)
      chats.add(slot)
    }
  }
  for (let i = ids.length - 1; i >= 0 && kept.size < limit; i--) kept.add(ids[i])
  return ids.filter((id) => kept.has(id))
}

export function observe(
  previous: RecordIds | null,
  runs: Run[],
  filesOnly: Set<string>,
  byId: Map<string, Run>,
  before?: Run[],
): RecordIds {
  // Deleting a bot removes its direct runs. Only move a missing cursor
  // back when this tab actually saw it before the deletion.
  if (
    __BRANDED__ &&
    previous?.through &&
    before?.at(-1)?.id === previous.through &&
    (!byId.has(previous.through) || (previous.first && !byId.has(previous.first)))
  ) {
    previous = {
      ...previous,
      first: null,
      through: before.findLast((run) => byId.has(run.id))?.id ?? null,
      unread: previous.unread.filter((id) => byId.has(id)),
    }
  }
  if (previous?.first && runs.length && runs[0].id !== previous.first) previous = null
  const through = previous?.through ? runs.findIndex((r) => r.id === previous?.through) : -1
  // Another tab can be ahead of this snapshot. Never roll back its progress.
  if (previous?.through && through === -1) return previous
  const tracking = new Set(previous?.working)
  const paused = new Set(previous?.paused)
  const unread = new Set(previous?.unread)
  const workingIds: string[] = [],
    pausedIds: string[] = []
  for (const [index, run] of runs.entries()) {
    const { id, status } = run
    // A reaction without words is nothing to read.
    if (run.quiet) {
      unread.delete(id) // A pause may have been unread when another device resumed.
      continue
    }
    if (filesOnly.has(id)) continue
    const added = !!previous && index > through
    if (previous && !added && !tracking.has(id) && !paused.has(id)) continue
    if (status === 'working' || status === 'stopped') {
      if (status === 'working') workingIds.push(id)
      unread.delete(id)
    } else {
      if (status === 'paused') pausedIds.push(id)
      if (added || tracking.has(id) || (paused.has(id) && status !== 'paused')) unread.add(id)
    }
  }
  return {
    first: runs[0]?.id ?? null,
    through: runs.at(-1)?.id ?? null,
    working: bounded(workingIds, byId),
    paused: bounded(pausedIds, byId),
    unread: bounded([...unread], byId),
  }
}

// Marking a chat read from the list, without opening it.
export const readEvent = 'rgos:thread-read'
export const markThreadRead = (id: string) => window.dispatchEvent(new CustomEvent(readEvent, { detail: id }))

function createTracker() {
  let saved: RecordIds | null = null
  let local = true
  const listeners = new Set<() => void>()
  function read() {
    if (local) {
      try {
        return decode(localStorage.getItem(key))
      } catch {
        local = false
      }
    }
    return saved
  }
  saved = read()
  function update(change: (prev: RecordIds | null) => RecordIds | null) {
    const previous = read()
    const next = change(previous)
    const value = JSON.stringify(next)
    if (local && next && value !== JSON.stringify(previous)) {
      try {
        localStorage.setItem(key, value)
      } catch {
        local = false
      }
    }
    if (value !== JSON.stringify(saved)) {
      saved = next
      listeners.forEach((listener) => listener())
    }
  }
  return {
    snapshot: () => saved,
    subscribe(listener: () => void) {
      listeners.add(listener)
      function sync(event: StorageEvent) {
        if (event.key === key || event.key === null) update((data) => data)
      }
      window.addEventListener('storage', sync)
      return () => {
        window.removeEventListener('storage', sync)
        listeners.delete(listener)
      }
    },
    update,
  }
}

export function useUnread(state: Snapshot, selected?: string): ReadonlySet<string> {
  const shared = __BRANDED__ && state.sharedReads
  const [tracker] = useState(createTracker)
  const saved = useSyncExternalStore(tracker.subscribe, tracker.snapshot)
  const before = useRef<Run[]>(undefined)
  const byId = useMemo(() => new Map(state.runs.map((run) => [run.id, run])), [state.runs])
  useLayoutEffect(() => {
    if (shared) return
    const filesOnly = new Set<string>()
    for (const message of state.messages) {
      if (!message.botId && !message.text && message.attachments?.length) filesOnly.add(message.runId)
    }
    tracker.update((previous) => observe(previous, state.runs, filesOnly, byId, before.current))
    before.current = state.runs
  }, [shared, state.messages, state.runs, tracker, byId])

  useEffect(() => {
    if (!__BRANDED__ || shared) return
    function mark(event: Event) {
      const { detail } = event as CustomEvent<string>
      tracker.update(
        (previous) =>
          previous && {
            ...previous,
            unread: previous.unread.filter((id) => byId.get(id)?.threadId !== detail),
          },
      )
    }
    window.addEventListener(readEvent, mark)
    return () => window.removeEventListener(readEvent, mark)
  }, [shared, byId, tracker])

  useLayoutEffect(() => {
    if (shared || !selected || !saved?.unread.length) return
    function acknowledge() {
      if (document.hidden) return
      tracker.update((previous) => {
        if (!previous) return null
        const paused = new Set(previous.paused)
        return {
          ...previous,
          unread: previous.unread.filter((id) => {
            const run = byId.get(id)
            if (!run || run.threadId !== selected) return true
            // A stale tab still seeing the pause must not acknowledge a newer
            // result arriving from the same run in another tab.
            return paused.has(id) ? run.status !== 'paused' : run.status !== 'done' && run.status !== 'error'
          }),
        }
      })
    }
    acknowledge()
    document.addEventListener('visibilitychange', acknowledge)
    return () => document.removeEventListener('visibilitychange', acknowledge)
  }, [shared, byId, saved, selected, tracker])
  return useMemo(() => {
    const unread = new Set<string>()
    for (const id of saved?.unread ?? []) {
      const run = byId.get(id)
      if (run) unread.add(run.threadId)
    }
    return unread
  }, [byId, saved])
}
