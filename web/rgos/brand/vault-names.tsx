// The name of a saved Vault entry inside a bot's words, as a small button that
// opens the Vault there.
//
// A name counts only when this owner's own Vault has it right now. Nothing a
// bot writes can make one. Only names and IDs are kept here.
import { createContext, useContext, useEffect, useEffectEvent, useMemo, useSyncExternalStore, type ReactNode } from 'react'
import { Lock } from 'lucide-react'
import { request, type Message } from '../client'
import { unbroken } from './links'

type Saved = { id: string; label: string; fields?: Record<string, string> }
type Index = { ids: Map<string, string>; pattern?: RegExp }
const empty: Index = { ids: new Map() }
let index = empty
let checked = 0
const listeners = new Set<() => void>()
const watch = (change: () => void) => {
  listeners.add(change)
  return () => void listeners.delete(change)
}

// "Stripe" or "Email" alone is an ordinary word far more often than a key.
const distinct = (name?: string): name is string => !!name && name.length >= 4 && /[\s_\d]/.test(name)

/** Every answer from /api/vault is the whole current list. */
export function rememberVault(entries: Saved[]) {
  if (!Array.isArray(entries)) return
  checked = Date.now()
  const ids = new Map<string, string>()
  for (const { id, label } of entries) if (distinct(label)) ids.set(label, id)
  for (const { id, fields } of entries) if (distinct(fields?.variable)) ids.set(fields.variable, id)
  if (ids.size === index.ids.size && [...ids].every(([name, id]) => index.ids.get(name) === id)) return
  const names = [...ids.keys()].sort((a, b) => b.length - a.length).map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  index = {
    ids,
    pattern: names.length
      ? new RegExp(String.raw`(?<![\p{L}\p{N}_$@./-])(?:${names.join('|')})(?![\p{L}\p{N}_@/=-])`, 'gu')
      : undefined,
  }
  for (const change of listeners) change()
}

// Where the Vault page should start, once.
let wanted = ''
export function wantedEntry() {
  const id = wanted
  wanted = ''
  return id
}

// Once a key is saved, RGOS tells the bot so in the owner's name. The card
// already says it, so that message isn't shown. Search leads to the card.
let noted: { messages?: Message[]; ids: Map<string, string> } = { ids: new Map() }
export function savedNotes(messages: Message[]) {
  if (noted.messages === messages) return noted.ids
  const ids = new Map<string, string>()
  const waiting = new Map<string, string>()
  for (const { id, botId, context, text, vaultRequest } of messages) {
    const replyTo = context?.length === 1 ? context[0] : ''
    if (vaultRequest?.saved) waiting.set(id, 'Saved “' + vaultRequest.label + '” in Vault.')
    // Only the first one is ours. The same words again are the owner's.
    else if (!botId && replyTo && waiting.get(replyTo) === text) {
      ids.set(id, replyTo)
      waiting.delete(replyTo)
    }
  }
  noted = { messages, ids }
  return ids
}

type Known = Index & { open: (id: string) => void }
const Names = createContext<Known | undefined>(undefined)

export type VaultLinks = { enabled: boolean; csrf: string; messages: Message[]; open: () => void }
export function VaultNames({ enabled, csrf, messages, open, children }: VaultLinks & { children: ReactNode }) {
  const current = useSyncExternalStore(watch, () => index)
  // Something was saved, perhaps on another device.
  const saves = useMemo(() => messages.filter((m) => m.vaultRequest?.saved).length, [messages])
  useEffect(() => {
    if (!enabled) return
    const controller = new AbortController()
    const read = (age: number) => {
      if (document.hidden || Date.now() - checked < age) return
      checked = Date.now()
      request<Saved[]>('/api/vault', { action: 'list' }, csrf, controller.signal).then(rememberVault, () => {
        // Without a current list, names are plain text.
        if (!controller.signal.aborted) rememberVault([])
      })
    }
    const back = () => read(15000)
    read(2000)
    document.addEventListener('visibilitychange', back)
    return () => {
      controller.abort()
      document.removeEventListener('visibilitychange', back)
    }
  }, [enabled, csrf, saves])
  const show = useEffectEvent((id: string) => {
    wanted = id
    open()
  })
  const known = useMemo(
    () => (enabled ? { ...current, open: (id: string) => show(id) } : undefined),
    [enabled, current],
  )
  return <Names.Provider value={known}>{children}</Names.Provider>
}

function Name({ name, id, open }: { name: string; id: string; open: Known['open'] }) {
  return (
    <button
      type="button"
      className={'vb-name' + unbroken(name)}
      aria-label={'Open ' + name + ' in your Vault'}
      onClick={() => open(id)}
    >
      <Lock aria-hidden="true" strokeWidth={2} />
      <bdi>{name}</bdi>
    </button>
  )
}
/** Text from a bot, with the names of saved entries as buttons. */
export function VaultText({ text, children }: { text: string; children: (rest: string) => ReactNode }) {
  const known = useContext(Names)
  if (!known?.pattern) return children(text)
  const parts: ReactNode[] = []
  let last = 0
  for (const hit of text.matchAll(known.pattern)) {
    if (parts.length >= 80) break
    if (hit.index > last) parts.push(<span key={'t' + last}>{children(text.slice(last, hit.index))}</span>)
    parts.push(<Name key={hit.index} name={hit[0]} id={known.ids.get(hit[0])!} open={known.open} />)
    last = hit.index + hit[0].length
  }
  if (!last) return children(text)
  return [...parts, <span key="end">{children(text.slice(last))}</span>]
}
/** Bots often write a variable as code. */
export function VaultCode({ text, children }: { text: string; children: ReactNode }) {
  const known = useContext(Names)
  const id = known?.ids.get(text)
  return id ? <Name name={text} id={id} open={known!.open} /> : children
}
