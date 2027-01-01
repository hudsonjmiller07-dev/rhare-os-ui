// Rhare OS updates itself. When the server has a new version, this window
// loads it and reopens in the same place as soon as nothing would be lost.
//
// The version is the list of hashed files named by the page. It works the same
// with a service worker (browser, phone) and without one (the Mac window).
import { useEffect, useRef, useSyncExternalStore } from 'react'
import { applyUpdate, onUpdateReady, swRegistration } from '@/pwa/register'
import type { Message } from '../client'
import type { DraftBook } from '../draft-book'
import type { PageSession } from '../page-model'

const every = 3 * 60_000
const quiet = 3_000 // since any tap, key or scroll
const midSentence = 15_000 // since the last key while the composer has text
const buttonAfter = 4_000 // so a prompt update never flashes the button
const pickerLimit = 10 * 60_000 // for a file picker that never reports back
const pickerReturn = 20_000 // a chosen photo can still be on its way
const drawLimit = 15_000 // for a preview that can't be drawn
const switchLimit = 4_000 // Chrome can leave the new worker waiting for good
const reloadLimit = 3_000 // and then a reload hanging, which a second one ends
const turnLimit = 10_000 // for another tab that is updating
const triedKey = 'rgos.auto-update.tried.v1'
const placeKey = 'rgos.auto-update.place.v1'
const dialogs = 'dialog[open],[role="dialog"],[role="alertdialog"],[role="menu"]:not([data-closed])'

export type Guard = () => { unsaved: string; replying: boolean }
let guard: Guard | undefined

/** What the update button shows. The note is the reason, in a few words. */
export type UpdateView = { phase: 'hidden' | 'ready' | 'working' | 'waiting' | 'failed'; note: string }
let view: UpdateView = { phase: 'hidden', note: '' }
const watchers = new Set<() => void>()
function show(phase: UpdateView['phase'], note = '') {
  if (view.phase === phase && view.note === note) return
  view = { phase, note }
  for (const changed of watchers) changed()
}
const watch = (changed: () => void) => {
  watchers.add(changed)
  return () => void watchers.delete(changed)
}
export const useUpdate = () => useSyncExternalStore(watch, () => view)
const unfinished = 'The update didn’t finish. Try again.'
const unreachable = 'Can’t reach the server. Try again.'

// Held means the server stopped answering, so nothing reloads until it does.
type Next = { key: string; since: number; step: 'ready' | 'switching' | 'switched' | 'failed'; held?: boolean }
let next: Next | undefined
let checking: Promise<boolean> | undefined
let asked = 0 // when the owner pressed the button
let running: Version | undefined
let lastInput = 0
let lastKey = 0
let composing = false
let picking = 0 // a file may still arrive until then
let pickingEnds = 0
const touched = new Set<Element>()

/** Unsent work in the open workspace. Saved drafts come back after a reload. */
export function useUpdateGuard(view: {
  threadId?: string
  messages: Message[]
  modal: boolean
  drafts: DraftBook
  canvases: Map<string, unknown>
  pageSessions: Map<string, PageSession>
}) {
  const latest = useRef(view)
  useEffect(() => {
    latest.current = view
  })
  useEffect(() => {
    const check: Guard = () => {
      const { threadId, messages, modal, drafts, canvases, pageSessions } = latest.current
      return {
        unsaved: modal
          ? 'Close the open window first'
          : canvases.size > 0 || [...pageSessions.values()].some((session) => !!session.read().edit.trim())
            ? 'Save your open page first'
            : draftProblem(drafts, threadId),
        replying: messages.some((m) => m.threadId === threadId && m.status === 'working'),
      }
    }
    guard = check
    return () => {
      if (guard === check) guard = undefined
    }
  }, [])
}
function draftProblem(drafts: DraftBook, threadId?: string) {
  const { enabled, unlocking, active, saving, problems, copies } = drafts.snapshot()
  const unsent = 'Send or clear your message first'
  if (saving.size) return 'Saving your draft'
  for (const [thread, draft] of drafts) {
    if (draft.sending) return 'Sending your message'
    if (!enabled || unlocking || problems.has(thread)) return unsent
    const slot = active.get(thread)
    if (!slot) return unsent
    // A chat puts back its saved copy by itself only when there is just one.
    if (copies.some((copy) => copy.thread === thread && copy.id !== slot.id)) return 'Check your saved drafts first'
  }
  // A key on its way to the Vault is never stored as a draft.
  const typed = document.querySelector<HTMLTextAreaElement>('.composer textarea')?.value ?? ''
  return !typed || (threadId !== undefined && drafts.get(threadId)?.text === typed) ? '' : unsent
}

// The question at the end of blocker() makes previews still being drawn give
// up. Let the ones on screen finish before asking it.
const drawing = new WeakMap<Element, number>()
function drawingPreviews() {
  const now = Date.now()
  for (const canvas of document.querySelectorAll('.batch-thumb canvas:not([data-ready])')) {
    const box = canvas.getBoundingClientRect()
    const rail = canvas.closest('[role="region"]')?.getBoundingClientRect()
    if (!rail || box.right <= rail.left || box.left >= rail.right) {
      drawing.delete(canvas)
      continue
    }
    const since = drawing.get(canvas) ?? now
    drawing.set(canvas, since)
    if (now - since < drawLimit) return true
  }
  return false
}

/** Why a reload would throw something away or cut it off, or nothing. */
function blocker() {
  if (Date.now() < picking) return 'Waiting for your file'
  if (composing) return 'Finish typing first'
  if (document.querySelector('.recording')) return 'Finish your recording first'
  if (document.querySelector(dialogs)) return 'Close the open window first'
  for (const el of touched) {
    if (!el.isConnected || el.matches(':disabled')) touched.delete(el)
    else if (el instanceof HTMLInputElement && ['checkbox', 'radio'].includes(el.type)) {
      // A switch on its own saves at once. A choice in a form waits for its button.
      if (el.closest('form,fieldset')) return 'Finish the open form first'
    } else if ((el as HTMLInputElement).value || (el as HTMLElement).isContentEditable)
      return 'Finish the open form first'
  }
  const unsaved = guard?.().unsaved
  if (unsaved) return unsaved
  for (const media of document.querySelectorAll<HTMLMediaElement>('audio,video'))
    if (!media.paused && !media.ended) return 'Waiting for the sound to end'
  if (window.speechSynthesis?.speaking) return 'Waiting for the sound to end'
  if (drawingPreviews()) return 'Getting your photos ready'
  // Editors that guard their own changes answer this the way they would a reload.
  const safe = window.dispatchEvent(new Event('beforeunload', { cancelable: true }))
  return safe ? '' : 'Finish what’s open first'
}
function active() {
  const now = Date.now()
  if (now - lastInput < quiet) return true
  const typed = document.querySelector<HTMLTextAreaElement>('.composer textarea')?.value
  return (!!typed && now - lastKey < midSentence) || getSelection()?.isCollapsed === false
}
const busy = (away: boolean) => !!guard?.().replying || (!away && active()) || !!blocker()

type Version = { entry: string; files: string[]; key: string }
/** The files a page names, wherever its tags sit. Nothing without a start script. */
function read(page: Document): Version | undefined {
  const own = (el: Element) => el.getAttribute('src') ?? el.getAttribute('href') ?? ''
  const found = [...page.querySelectorAll('script[src],link[href]')].map(own)
  const files = [...new Set(found)].filter((file) => /^\/assets\/[^"?#]+\.(?:js|css)$/.test(file)).sort()
  const entry = [...page.querySelectorAll('script[type="module"][src]')].map(own).find((file) => files.includes(file))
  return entry ? { entry, files, key: files.join(' ') } : undefined
}
/** A new version swaps files for others. Merely more or fewer is not one. */
function sameVersion(a: Version, b: Version) {
  const extra = (x: Version, y: Version) => x.files.some((file) => !y.files.includes(file))
  return a.entry === b.entry && !(extra(a, b) && extra(b, a))
}

/** The version on the server, or nothing if it can't be read in full. */
async function published(patience: number) {
  // The query keeps the service worker from answering with its own copy.
  const options: RequestInit = { cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(patience) }
  const page = await fetch('/?fresh=' + Date.now(), options)
  if (!page.ok) return
  const version = read(new DOMParser().parseFromString(await page.text(), 'text/html'))
  return version && { ...version, options }
}
async function workerKey() {
  const response = await fetch('/sw.js', { cache: 'no-store', redirect: 'error' })
  if (!response.ok) return
  const digest = await crypto.subtle.digest('SHA-256', await response.arrayBuffer())
  return 'worker ' + [...new Uint8Array(digest)].map((n) => n.toString(16).padStart(2, '0')).join('')
}
/** Resolves once the new worker has finished installing, if there is one. */
async function workerSettled(reg: ServiceWorkerRegistration) {
  await reg.update()
  const until = Date.now() + 60_000
  while (reg.installing && Date.now() < until) await new Promise((r) => setTimeout(r, 250))
  return !reg.installing
}

/** Looks for a new version. False when the server gave no complete answer. */
function check(patience = 20_000) {
  if (next?.step === 'switching' || next?.step === 'switched') return Promise.resolve(true)
  if (!navigator.onLine) return Promise.resolve(false)
  checking ??= inTurn(() => inspect(patience))
    // Offline, signed out or mid-restart. The next check tries again.
    .catch(() => false)
    .finally(() => (checking = undefined))
  return checking
}
async function inspect(patience: number) {
  const fresh = await published(patience)
  if (!fresh || !running) return false
  // Even a page opened before the worker was ready is served by it next time.
  const found = await swRegistration()
  const reg = found?.active ? found : null
  let key: string | undefined = fresh.key
  if (sameVersion(fresh, running)) {
    // Only icons or the worker itself changed.
    key = reg?.waiting ? await workerKey() : undefined
    if (!key) {
      next = undefined
      asked = 0
      show('hidden')
      return true
    }
  }
  if (next?.key === key) {
    if (next.held) {
      next.held = false
      if (!asked) show('ready')
    }
    return true
  }
  // A half-copied deploy must not be opened.
  for (const file of fresh.files) {
    const response = await fetch(file, fresh.options)
    const type = response.headers.get('Content-Type') ?? ''
    if (!response.ok || !/javascript|css/.test(type)) return false
    await response.arrayBuffer()
  }
  if (reg && !(await workerSettled(reg))) return false
  // Reloading for it once changed nothing, and the app itself is the same.
  if (fresh.entry === running.entry && already(key)) return true
  next = { key, since: Date.now(), step: 'ready' }
  attempt()
  return true
}

const tried = (): string[] => {
  const value: unknown = JSON.parse(sessionStorage.getItem(triedKey) ?? '[]')
  return Array.isArray(value) ? value : []
}
function already(key: string) {
  try {
    return !key.startsWith('worker ') && tried().includes(key)
  } catch {
    return false
  }
}
/**
 * One automatic reload per version. With a service worker there is one more,
 * as the old worker may have answered the first. Without a record there is none.
 */
function claim(key: string) {
  try {
    const list = tried()
    const again = 'again ' + key
    const worker = !!navigator.serviceWorker?.controller
    const mark = !list.includes(key) ? key : worker && !list.includes(again) ? again : undefined
    if (!mark) return false
    const value = JSON.stringify([...new Set([...list, running?.key, mark])].slice(-20))
    sessionStorage.setItem(triedKey, value)
    return sessionStorage.getItem(triedKey) === value
  } catch {
    return false
  }
}
const away = () => document.visibilityState === 'hidden'

function attempt(hidden = away()) {
  if (!next || asked || next.held || next.step === 'switching') return
  if (next.step === 'failed') return show('failed', unfinished)
  if (busy(hidden)) {
    if (Date.now() - next.since >= buttonAfter) show('ready')
    return
  }
  if (next.step === 'switched') return reopen()
  if (!claim(next.key)) {
    next.step = 'failed'
    return show('failed', unfinished)
  }
  void swap(next).then(() => {
    // The owner may have started typing while the worker changed over.
    if (!asked && !busy(hidden || away())) reopen()
  })
}
/**
 * One tab at a time. Chrome can lose track when two switch or reload at the
 * same moment: neither then gets the new version. Goes ahead on its own where
 * there are no locks or another tab takes too long.
 */
async function inTurn<T>(work: () => Promise<T>): Promise<T> {
  let started = false
  const run = () => {
    started = true
    return work()
  }
  try {
    return await navigator.locks.request('rgos.update', { signal: AbortSignal.timeout(turnLimit) }, run)
  } catch (error) {
    if (started) throw error
    return work()
  }
}
/**
 * Puts the new worker in charge, where there is one. If Chrome doesn't finish
 * that, the next page load does, so after a while the page reloads anyway.
 * claim() keeps that from repeating.
 */
function swap(mine: Next) {
  mine.step = 'switching'
  return new Promise<void>((resolve) => {
    void inTurn(async () => {
      await new Promise<void>((changed) => {
        const limit = setTimeout(() => {
          cancel()
          changed()
        }, switchLimit)
        const done = () => {
          clearTimeout(limit)
          changed()
        }
        const cancel = applyUpdate(done, done)
      })
      mine.step = 'switched'
      resolve()
      // Leaving the page ends this turn. Give the reload time to start.
      await pause(2000)
    })
  })
}
let reopened = 0
function reopen() {
  if (Date.now() - reopened < reloadLimit) return
  reopened = Date.now()
  if (view.phase !== 'hidden') show('working')
  remember()
  location.reload()
}

/**
 * The button. A reply carries on by itself on the server, so it does not wait
 * for one. It never drops unsent work: it says why and goes ahead once it can.
 * Each press reloads once at most.
 */
export function updateNow() {
  if (!next || view.phase === 'working') return
  const mine = (asked = Date.now())
  show('working')
  void run(mine)
}
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
async function run(mine: number) {
  const current = () => asked === mine && next
  const fail = (note: string) => {
    if (asked !== mine) return
    asked = 0
    show('failed', note)
  }
  let checked = false
  for (;;) {
    if (!current()) return
    // Typing after the press counts too. A menu or a draft being saved is
    // usually done in a moment, so that says nothing.
    const why = blocker() || (lastInput > mine && !away() && active() ? 'Updates when you pause' : '')
    if (why) {
      if (Date.now() - mine > 600) show('waiting', why)
      checked = false
      await pause(150)
      continue
    }
    show('working')
    const target = next!
    if (target.step === 'switching') {
      await pause(150)
      continue
    }
    if (target.step === 'switched') break
    if (!checked) {
      // Without this, a stopped server would leave an error page behind.
      if (!(await check(10_000))) {
        if (next) next.held = true
        return fail(unreachable)
      }
      checked = true
      continue
    }
    // Recorded so this version is not also reloaded automatically.
    claim(target.key)
    await swap(target)
  }
  reopen()
  // Still here, so the reload was refused.
  await pause(15_000)
  if (next) next.step = 'failed'
  fail(unfinished)
}

// ---- Coming back to the same place -------------------------------------
type Place = { path: string; focus: boolean; mark?: number; fromEnd?: number; top?: number }

// Only a number leaves the page's memory, never the text of a message.
function fingerprint(turn: Element) {
  let n = 5381
  const text = turn.querySelector('article')?.textContent?.slice(0, 400) ?? ''
  for (let i = 0; i < text.length; i++) n = ((n * 33) ^ text.charCodeAt(i)) >>> 0
  return n
}
function remember() {
  const place: Place = {
    path: location.pathname + location.hash,
    focus: matchMedia('(hover: hover)').matches && !!document.activeElement?.closest('.composer textarea'),
  }
  const stream = document.querySelector('.stream')
  if (stream && stream.scrollHeight - stream.clientHeight - stream.scrollTop > 2) {
    const edge = stream.getBoundingClientRect().top
    const turns = [...stream.querySelectorAll('.turn')]
    const index = turns.findIndex((turn) => turn.getBoundingClientRect().bottom > edge)
    if (index >= 0) {
      place.mark = fingerprint(turns[index])
      place.fromEnd = turns.length - index
      place.top = turns[index].getBoundingClientRect().top - edge
    }
  }
  try {
    sessionStorage.setItem(placeKey, JSON.stringify(place))
  } catch {
    /* The chat still opens, at its latest message. */
  }
}
function returnTo() {
  let place: Place | undefined
  try {
    place = JSON.parse(sessionStorage.getItem(placeKey) ?? 'null') ?? undefined
    sessionStorage.removeItem(placeKey)
  } catch {
    return
  }
  if (!place || place.path !== location.pathname + location.hash) return
  const { mark, fromEnd, top, focus } = place
  let pages = 0
  let focused = !focus
  let settle = 0
  let stopped = false
  let found: Element | undefined
  const stop = () => {
    stopped = true
    observer.disconnect()
    clearTimeout(limit)
    clearTimeout(settle)
    for (const name of ['wheel', 'touchstart', 'pointerdown', 'keydown'])
      removeEventListener(name, stop, true)
  }
  const restore = () => {
    if (!focused) {
      const field = document.querySelector<HTMLTextAreaElement>('.composer textarea')
      if (field) {
        focused = true
        field.focus({ preventScroll: true })
      }
    }
    const stream = document.querySelector('.stream')
    if (fromEnd === undefined || top === undefined || !stream) return
    const turns = [...stream.querySelectorAll('.turn')]
    if (!turns.length) return
    if (turns.length < fromEnd) {
      const older = stream.querySelector<HTMLButtonElement>('.history-page')
      if (older && pages++ < 40) return older.click()
    }
    // A message may have arrived meanwhile, so look near the old position first.
    if (!found?.isConnected) {
      const guess = Math.max(0, turns.length - fromEnd)
      found = turns[guess]
      for (let d = 0; d < turns.length; d++) {
        const match = [turns[guess - d], turns[guess + d]].find((turn) => turn && fingerprint(turn) === mark)
        if (match) {
          found = match
          break
        }
      }
    }
    const shift = found.getBoundingClientRect().top - stream.getBoundingClientRect().top - top
    if (Math.abs(shift) > 1) stream.scrollTop += shift
    // The chat opens at its latest message, and pictures still settle for a
    // moment. Hold the place through that. Then the reader has it.
    if (!settle) {
      settle = window.setTimeout(stop, 1500)
      const hold = () => {
        if (stopped) return
        restore()
        requestAnimationFrame(hold)
      }
      requestAnimationFrame(hold)
    }
  }
  // Runs before the browser paints, so the chat never jumps.
  const observer = new MutationObserver(restore)
  const limit = window.setTimeout(stop, 15_000)
  observer.observe(document.getElementById('root')!, { childList: true, subtree: true })
  for (const name of ['wheel', 'touchstart', 'pointerdown', 'keydown'])
    addEventListener(name, stop, { capture: true, passive: true })
}

/** Call once at start-up, before the app draws. Production builds only. */
export function startAutoUpdate() {
  if (!import.meta.env.PROD) return
  running = read(document)
  if (!running) return
  returnTo()
  const used = () => {
    lastInput = Date.now()
  }
  for (const name of ['pointerdown', 'wheel', 'touchmove', 'keydown'])
    addEventListener(name, used, { capture: true, passive: true })
  const typed = (event: Event) => {
    lastInput = lastKey = Date.now()
    if (event.target instanceof Element && !event.target.closest('.composer textarea')) touched.add(event.target)
  }
  addEventListener('input', typed, true)
  addEventListener('change', typed, true)
  addEventListener('compositionstart', () => (composing = true), true)
  addEventListener('compositionend', () => (composing = false), true)

  // A file picker covers the page, so a press or focus here means it is gone.
  const fileField = (event: Event) => event.target instanceof HTMLInputElement && event.target.type === 'file'
  addEventListener('click', (event) => {
    if (fileField(event)) picking = pickingEnds = Date.now() + pickerLimit
  }, true)
  const returned = () => {
    if (picking) picking = Math.min(picking, Date.now() + pickerReturn)
  }
  addEventListener('focus', returned)
  // A phone can close its first picker menu and open the photos after it.
  addEventListener('blur', () => {
    if (Date.now() < picking) picking = pickingEnds
  })
  addEventListener('pointerdown', returned, { capture: true, passive: true })
  addEventListener('change', (event) => {
    // A moment for the app to take the file in.
    if (fileField(event)) picking = pickingEnds = Date.now() + 1500
  }, true)
  addEventListener('cancel', (event) => {
    if (fileField(event)) picking = pickingEnds = 0
  }, true)

  const look = () => {
    if (!away()) void check()
  }
  // Leaving is the best moment: an update already found is applied at once.
  document.addEventListener('visibilitychange', () => (away() ? attempt() : look()))
  addEventListener('rgos:window-hidden', () => attempt(true))
  addEventListener('online', look)
  addEventListener('pageshow', look)
  onUpdateReady(() => void check())
  // A computer window left in the background can update there, unseen. A phone
  // pauses this by itself.
  setInterval(() => void check(), every)
  setInterval(() => {
    if (next) attempt()
  }, 1000)
}
