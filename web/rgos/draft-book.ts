import { useEffect, useState } from 'react'
import { failure, request } from './client'
import type { Draft } from './chat'
import { inBox } from './brand/waiting'
import {
  ChangedDraft,
  unlock,
  listDrafts,
  clearDrafts,
  eraseDrafts,
  moveDraft,
  removeDraft,
  restoreDraft,
  storeDraft,
  type Slot,
  type Vault,
} from './draft-storage'

const preference = 'rgos.keep-drafts.v1'
const updated = 'rgos.drafts-changed.v1'
// Drafts are kept unless this device opted out. A missing choice means on.
const enabled = () => {
  try {
    return localStorage.getItem(preference) !== 'off'
  } catch {
    return true
  }
}
// A slot can already belong to another tab. Remember only the exact
// revisions cleared here, even if the clock changes before the next save.
const emptied = 'rgos.draft-emptied.v2.'
function marks() {
  const found = new Set<string>()
  try {
    for (const key of Object.keys(localStorage))
      if (key.startsWith(emptied)) found.add(key.slice(emptied.length))
  } catch {
    /* without it only the erasing itself counts */
  }
  return found
}
function mark(revision: string) {
  try {
    localStorage.setItem(emptied + revision, '1')
  } catch {
    /* as above */
  }
}
function unmark(revisions: Iterable<string>) {
  try {
    for (const revision of revisions) localStorage.removeItem(emptied + revision)
  } catch {
    /* as above */
  }
}
async function finishClearing() {
  const found = marks()
  if (!found.size) return
  await clearDrafts(found)
  unmark(found)
}
const supported = () => !!globalThis.indexedDB && !!globalThis.crypto?.subtle
const dataError = 'Drafts can’t be saved on this device right now. They stay while this tab is open.'
// A stuck browser store must not leave Send waiting forever.
const patience = 10000
const again = 5000
// Moving every copy to a new key can include 256 MiB of attachments.
const haul = 120000
class Stalled extends Error {}
function within<T>(work: Promise<T>, limit = patience) {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Stalled(dataError)), limit)
    work.then(resolve, reject).finally(() => clearTimeout(timer))
  })
}
const locks = (): LockManager | undefined => globalThis.navigator?.locks
const lockName = (id: string) => 'rgos.draft.' + id
type View = {
  enabled: boolean
  unlocking: boolean
  warning: string
  copies: Slot[]
  active: Map<string, Slot>
  saving: Set<string>
  problems: Map<string, string>
}
const blank = (): View => ({
  enabled: enabled(),
  unlocking: false,
  warning: '',
  copies: [],
  active: new Map(),
  saving: new Set(),
  problems: new Map(),
})
const explain = (e: unknown) => (e instanceof DOMException ? dataError : failure(e))

// A tab may hold its own unsent version of a conversation. Revision checks
// prevent one tab from silently overwriting a restored copy in another tab.
// One book serves the page, so a reconnect that rebuilds the workspace finds
// every open draft where it was. Leaving the workspace ends it.
let current: DraftBook | undefined
export class DraftBook extends Map<string, Draft> {
  private state = blank()
  private listeners = new Set<() => void>()
  private vault?: Vault
  private pending = new Map<string, Promise<void>>()
  private latest = new Map<string, number>()
  // The revision currently being written, including the first save.
  private writing = new Map<string, string>()
  private load = 0
  private list = 0
  private epoch = 0
  private csrf = ''
  private held = new Map<string, () => void>()
  private started = false
  private stale = false
  // Copies move to a new key as a unit. Nothing else touches them meanwhile.
  private moving?: Promise<void>
  private running = new Set<Promise<unknown>>()
  private async steady<T>(work: () => Promise<T>) {
    while (this.moving) await this.moving
    const task = work()
    this.running.add(task)
    try {
      return await task
    } finally {
      this.running.delete(task)
    }
  }
  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }
  snapshot = () => this.state
  private change(update: Partial<View>) {
    this.state = { ...this.state, ...update }
    if (update.active) this.hold(update.active)
    for (const notify of this.listeners) notify()
  }
  // A copy open in this tab holds a browser lock. Another tab can then tell
  // a copy in use from one left behind by a reload or a closed window.
  private hold(active: Map<string, Slot>) {
    const manager = locks()
    if (!manager) return
    const ids = new Set([...active.values()].map((slot) => slot.id))
    for (const [id, release] of this.held) {
      if (ids.has(id)) continue
      release()
      this.held.delete(id)
    }
    for (const id of ids) {
      if (this.held.has(id)) continue
      const stop = new AbortController()
      let dropped = false
      let release = () => {
        dropped = true
        stop.abort()
      }
      this.held.set(id, () => release())
      manager
        .request(lockName(id), { signal: stop.signal }, () => {
          if (dropped) return
          return new Promise<void>((free) => {
            release = free
          })
        })
        .catch(() => {
          /* released before the browser granted it */
        })
    }
  }
  private sync = async () => {
    const vault = this.vault
    if (!vault || this.moving) return
    const serial = ++this.list
    try {
      const copies = await listDrafts(vault.scope)
      if (this.vault !== vault || this.moving || this.list !== serial) return
      const active = new Map(this.state.active)
      const problems = new Map(this.state.problems)
      for (const [thread, copy] of active) {
        if (copies.some((s) => s.id === copy.id && s.revision === copy.revision)) continue
        active.delete(thread)
        if (this.has(thread))
          problems.set(thread, 'Another tab changed the saved copy. Edit to save your version.')
      }
      this.change({ copies, active, problems })
    } catch {
      if (this.vault === vault) this.change({ warning: dataError })
    }
  }
  private announce() {
    try {
      localStorage.setItem(updated, crypto.randomUUID())
    } catch {
      /* local save still succeeded */
    }
    void this.sync()
  }
  start(csrf: string) {
    this.csrf = csrf
    this.started = true
    // The earlier key keeps saving until this login has confirmed its own.
    this.stale = !!this.vault
    const change = (event: StorageEvent) => {
      if (event.key === updated) {
        void this.sync()
        return
      }
      if (event.key !== preference && event.key !== null) return
      if (!enabled()) this.reset()
      else if (!this.vault) {
        this.change({ enabled: true })
        void this.open()
      }
    }
    // Storage that failed at launch is tried again when the owner returns.
    const retry = () => {
      const waiting = this.vault ? this.stale : !this.state.unlocking && !!this.state.warning
      if (document.visibilityState === 'visible' && waiting && enabled() && supported()) void this.open(true)
    }
    window.addEventListener('storage', change)
    window.addEventListener('online', retry)
    document.addEventListener('visibilitychange', retry)
    if (enabled()) void this.open()
    return () => {
      window.removeEventListener('storage', change)
      window.removeEventListener('online', retry)
      document.removeEventListener('visibilitychange', retry)
      // A late unlock after a sign-out must never reopen the saved copies.
      this.load++
      this.started = false
      // A reconnect starts again in this same turn. Anything else is the end.
      queueMicrotask(() => {
        if (!this.started) this.close()
      })
    }
  }
  private close() {
    if (current === this) current = undefined
    this.load++
    this.epoch++
    this.vault = undefined
    this.hold(new Map())
  }
  // Opening needs no choice from the owner. A browser that cannot store
  // drafts keeps them in this tab and never holds up typing or sending.
  private open = async (quiet = false) => {
    const n = ++this.load
    if (!supported()) {
      this.change({ unlocking: false, warning: dataError })
      return
    }
    if (!quiet && !this.vault) this.change({ unlocking: true, warning: '' })
    try {
      const opened = await within(
        unlock(this.csrf).then(async (vault) => {
          await finishClearing().catch(() => {})
          return { vault, copies: await listDrafts(vault.scope) }
        }),
      )
      while (this.moving) await this.moving
      if (n !== this.load) return
      const { vault } = opened
      const prior = this.vault
      if (prior?.owner && vault.owner && prior.owner !== vault.owner) {
        // Someone else signed in here. Nothing on this page is theirs.
        this.close()
        this.clear()
        location.reload()
        return
      }
      let copies = opened.copies
      if (prior && prior.scope !== vault.scope) {
        const epoch = this.epoch
        await this.rekey(prior, vault)
        if (this.epoch !== epoch) return
        copies = await listDrafts(vault.scope)
        if (this.vault !== vault) return
        this.announce()
      } else this.vault ??= vault
      if (n === this.load) this.stale = false
      this.change({ unlocking: false, warning: '', copies })
      for (const [thread, draft] of this.entries())
        if (!this.state.active.has(thread) || this.state.problems.has(thread)) void this.save(thread, draft)
    } catch {
      if (n !== this.load) return
      if (!this.vault) this.change({ unlocking: false, warning: dataError })
      // Edits are still saved under the earlier key. Ask again shortly.
      else
        setTimeout(() => {
          if (n === this.load) void this.open(true)
        }, again)
    }
  }
  // Take every saved copy along to a new key, also for chats that are not open.
  // A copy that can't be moved but is open here is saved again from the page.
  private async rekey(from: Vault, to: Vault) {
    const epoch = this.epoch
    let moving = true
    const alive = () => moving && this.epoch === epoch && enabled()
    const active = new Map<string, Slot>()
    const manager = locks()
    const move = async () => {
      for (const slot of await listDrafts(from.scope)) {
        if (!alive()) return
        const own = this.state.active.get(slot.thread)
        const mine = own?.id === slot.id && own.revision === slot.revision
        try {
          if (mine) active.set(slot.thread, await moveDraft(from, to, slot, alive))
          else if (!manager) await moveDraft(from, to, slot, alive)
          // Another tab is editing this one. It has the old key too and takes it along.
          else
            await manager.request(lockName(slot.id), { ifAvailable: true }, async (lock) => {
              if (lock) await moveDraft(from, to, slot, alive)
            })
        } catch {
          if (mine && alive()) await removeDraft(slot).catch(() => {})
        }
      }
    }
    let done = () => {}
    this.moving = new Promise((resolve) => (done = resolve))
    try {
      await within(Promise.allSettled([...this.running])).catch(() => {})
      await within(move(), haul).catch(() => {})
      if (!alive()) return
      this.vault = to
      this.change({ active })
    } finally {
      moving = false
      this.moving = undefined
      done()
    }
  }
  enable = () => {
    try {
      localStorage.removeItem(preference)
    } catch {
      /* on is the default */
    }
    this.change({ enabled: true })
    return this.open()
  }
  private reset() {
    this.load++
    this.epoch++
    this.vault = undefined
    this.latest.clear()
    this.pending.clear()
    this.writing.clear()
    this.change({ ...blank(), enabled: false })
  }
  // Sign-out erases the saved copies and keeps the owner's choice.
  forget = async () => {
    this.reset()
    unmark(marks())
    // A browser without a draft store has nothing to erase.
    if (!globalThis.indexedDB) return
    try {
      await eraseDrafts()
    } catch {
      this.change({
        warning: 'Could not clear stored drafts. Check browser storage before leaving this device.',
      })
    }
  }
  disable = async () => {
    try {
      localStorage.setItem(preference, 'off')
    } catch {
      /* still off until this window reloads */
    }
    await this.forget()
  }
  private async save(thread: string, draft?: Draft, required = false) {
    let vault = this.vault
    if (!vault) return
    const epoch = this.epoch
    if (
      !draft &&
      !this.state.active.has(thread) &&
      !this.pending.has(thread) &&
      !this.state.problems.has(thread)
    )
      return
    const n = (this.latest.get(thread) || 0) + 1
    this.latest.set(thread, n)
    const saving = new Set(this.state.saving)
    saving.add(thread)
    this.change({ saving })
    // An intervening send is a barrier. Wait for its version to be durable
    // before any POST that can create a run. Skip superseded keystrokes.
    const active = () => this.vault === vault && this.epoch === epoch && enabled()
    const work = async () => {
      // The key may have changed while this edit waited its turn.
      if (this.vault && this.epoch === epoch) vault = this.vault
      if (!vault || !active()) {
        if (required) throw Error('Draft saving changed. Check this draft before sending.')
        return
      }
      if (!required && this.latest.get(thread) !== n) return
      const prior = this.state.active.get(thread)
      const revision = draft ? crypto.randomUUID() : ''
      if (draft) this.writing.set(thread, revision)
      // A second tab may already have finished clearing while we encrypted.
      const live = () => active() && this.writing.get(thread) === revision
      let slot: Slot | undefined
      try {
        if (draft) slot = await storeDraft(vault, thread, draft, prior, live, revision)
        else if (prior) await removeDraft(prior)
      } catch (e) {
        // The storage event may arrive after this transaction. Never overwrite
        // another tab's revision and never strand this tab on a stale pointer.
        if (draft && !live() && !required) {
          // The write never committed. The clear still covers the prior copy.
          unmark([revision])
          return
        }
        if (!(e instanceof ChangedDraft)) throw e
        if (draft) slot = await storeDraft(vault, thread, draft, undefined, live, revision)
      }
      if (!active()) {
        if (required) throw Error('Draft saving changed. Check this draft before sending.')
        return
      }
      const current = new Map(this.state.active)
      if (slot) current.set(thread, slot)
      else current.delete(thread)
      const problems = new Map(this.state.problems)
      problems.delete(thread)
      this.change({ active: current, problems })
      if (prior) unmark([prior.revision])
      this.announce()
    }
    const task = (this.pending.get(thread) ?? Promise.resolve()).then(() => this.steady(work))
    const handled = task
      .catch((e) => {
        if (!active()) return
        const problems = new Map(this.state.problems)
        problems.set(thread, explain(e))
        this.change({ problems })
      })
      .finally(() => {
        if (this.pending.get(thread) !== handled) return
        this.pending.delete(thread)
        this.writing.delete(thread)
        const saving = new Set(this.state.saving)
        saving.delete(thread)
        this.change({ saving })
      })
    this.pending.set(thread, handled)
    return required ? task : handled
  }
  update(thread: string, draft?: Draft) {
    if (draft) super.set(thread, draft)
    else {
      super.delete(thread)
      const prior = this.state.active.get(thread)
      if (prior) mark(prior.revision)
      const writing = this.writing.get(thread)
      if (writing) {
        mark(writing)
        this.writing.delete(thread)
      }
    }
    void this.save(thread, draft)
  }
  async beforeSend(thread: string, draft: Draft) {
    // Without a store the draft lives in this tab. Sending works as usual.
    if (!this.vault) return true
    try {
      await within(this.save(thread, draft, true))
      return true
    } catch (e) {
      // A store that stopped answering never holds a message back.
      if (e instanceof Stalled) return true
      // Drafts switched off or a sign-out during Send is for the owner to check.
      if (!this.state.problems.has(thread)) throw Error(explain(e), { cause: e })
      // Full or failing storage never holds a message back either. Drop the
      // older copy first so a sent message cannot come back after a reload.
      const prior = this.state.active.get(thread)
      if (!prior) return true
      try {
        await within(removeDraft(prior))
      } catch (stale) {
        // The strip already shows this problem. Clearing after the send tries
        // again. A copy another tab took over is no longer this tab's to drop.
        if (!(stale instanceof ChangedDraft)) return true
      }
      const active = new Map(this.state.active)
      active.delete(thread)
      this.change({ active })
      this.announce()
      return true
    }
  }
  async discard(slot: Slot) {
    await this.steady(() => this.drop(slot))
  }
  private async drop(slot: Slot) {
    await removeDraft(this.placed(slot))
    this.announce()
  }
  // A copy listed before a key change is the same copy under the new key.
  private placed(slot: Slot): Slot {
    if (!this.vault) throw Error(dataError)
    return { ...slot, scope: this.vault.scope }
  }
  resume(slot: Slot, currentChat?: () => boolean) {
    return this.steady(() => this.restore(slot, currentChat))
  }
  private async restore(slot: Slot, currentChat: () => boolean = () => true) {
    const vault = this.vault
    const epoch = this.epoch
    const thread = slot.thread
    if (!vault || this.has(thread)) throw Error('Finish the current draft before opening another.')
    slot = this.placed(slot)
    const canRestore = () => currentChat() && this.epoch === epoch && enabled() && !this.has(thread)
    let draft = await restoreDraft(vault, slot, canRestore)
    if (!canRestore()) throw Error('Your draft changed. Reopen the saved copy.')
    if (draft.outgoing) {
      // Lost responses are checked by the original request ID. No text,
      // attachments or model call are part of a receipt check.
      const receipt = await request<{ accepted: boolean }>(
        '/api/draft-recovery',
        { action: 'check', threadId: thread, requestId: draft.outgoing.id },
        this.csrf,
      )
      if (receipt.accepted) {
        if (!draft.next) {
          if (this.epoch === epoch) await this.drop(slot)
          return
        }
        // The message arrived. What was typed after it is still a draft.
        draft = inBox(draft)
      }
    }
    if (!canRestore()) throw Error('Your draft changed. Reopen the saved copy.')
    // Claim this exact revision before inserting text in a composer.
    const claimed = await storeDraft(vault, thread, draft, slot, canRestore)
    if (!canRestore()) {
      this.announce()
      throw Error('Your draft changed. Reopen the saved copy.')
    }
    super.set(thread, draft)
    const current = new Map(this.state.active)
    current.set(thread, claimed)
    this.change({ active: current })
    this.announce()
    return draft
  }
  // The automatic path for a chat that opens with one saved copy. A copy
  // another open tab is editing is left for the owner to choose. The text is
  // placed in the same turn as the last check, before any new keystroke.
  async reopen(slot: Slot, currentChat: () => boolean, place: (draft: Draft) => void) {
    const put = async () => {
      const draft = await this.restore(slot, currentChat)
      if (draft) place(draft)
      return draft ? 'placed' : 'sent'
    }
    const manager = locks()
    return this.steady<string>(async () => {
      if (!manager) return put()
      return manager.request(lockName(slot.id), { ifAvailable: true }, (lock) => (lock ? put() : 'busy'))
    })
  }
}

// The worker says whether this browser signed out or its login just ended, as
// with a restart. Then the copies stay, locked until the owner is back. With no
// answer nothing is erased yet: the next visit asks again.
async function signedOut() {
  try {
    const response = await fetch('/api/draft-recovery', { headers: { 'X-Requested-With': 'XMLHttpRequest' } })
    return response.status === 401 && (await response.json()).kept !== true
  } catch {
    return false
  }
}
export async function clearOnSignOut() {
  try {
    if (enabled() && (await signedOut())) await eraseDrafts()
  } catch {
    /* Without a login this browser can't get the key, even if storage was blocked. */
  }
}
export function useDraftBook(csrf: string) {
  const [book] = useState(() => (current ??= new DraftBook()))
  useEffect(() => book.start(csrf), [book, csrf])
  return book
}
