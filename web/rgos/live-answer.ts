import { useState, useSyncExternalStore } from 'react'

// Only the open activity panel reads provisional output. Keeping it outside the workspace
// means a token won't re-render the inbox, trigger a refresh or enter search.
const prefixes = new Map<string, string>()
const subscribers = new Set<() => void>()

function subscribe(fn: () => void) {
  subscribers.add(fn)
  return () => {
    subscribers.delete(fn)
  }
}

export function useLiveAnswer(id?: string) {
  return useSyncExternalStore(subscribe, () => (id ? (prefixes.get(id) ?? '') : ''))
}

// The line only sees whether an answer has begun. A close event can
// precede the final snapshot. Keep the wording until that row lands or
// the server gives a retry its own, different writing ID.
export function useWritingStarted(id?: string) {
  const started = useSyncExternalStore(subscribe, () => !!id && prefixes.has(id))
  const [seen, remember] = useState<string>()
  if (started && id !== seen) remember(id)
  return started || (!!id && id === seen)
}

export function connectAnswers(stream: EventSource) {
  function notify() {
    for (const fn of subscribers) fn()
  }
  function reset() {
    if (!prefixes.size) return
    prefixes.clear()
    notify()
  }
  function update(event: MessageEvent<string>) {
    let data
    try {
      data = JSON.parse(event.data)
    } catch {
      return
    }
    if (
      typeof data?.id !== 'string' ||
      !/^[\da-f-]{36}$/.test(data.id) ||
      typeof data.text !== 'string' ||
      data.text.length > 32000
    )
      return
    prefixes.delete(data.id)
    if (data.text) {
      // Bound references even after a connection drops a closing event.
      if (prefixes.size >= 8) prefixes.delete(prefixes.keys().next().value!)
      prefixes.set(data.id, data.text)
    }
    notify()
  }
  stream.addEventListener('writing', update as EventListener)
  stream.addEventListener('error', reset)
  return () => {
    stream.removeEventListener('writing', update as EventListener)
    stream.removeEventListener('error', reset)
    reset()
  }
}
