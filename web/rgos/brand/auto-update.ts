// An open copy waits for the owner to tap Update on any device. Long
// sleeps and fresh launches catch up locally before the old UI appears.
//
// The version is the list of hashed files named by the page. It works the same
// with a service worker (browser, phone) and without one (the Mac window).
import { useEffect, useRef, useSyncExternalStore } from 'react'
import { applyUpdate, onUpdateReady, swRegistration } from '@/pwa/register'
import type { Message } from '../client'
import { savedInDraft } from '../attachment-limits'
import type { DraftBook } from '../draft-book'
import type { PageSession } from '../page-model'
import { freeWorker, jamAfter, startHandover } from './handover'
import { complete, published, reloadHere, runningCopy, selectRelease, status, type Version } from './release'

const every = 3 * 60_000
const quiet = 3_000 // since any tap, key or scroll
const midSentence = 15_000 // since the last key while the composer has text
const longSleep = 5 * 60_000
const poll = 4_000 // small authenticated check, also repairs a missed stream event
const pickerLimit = 10 * 60_000 // for a file picker that never reports back
const pickerReturn = 20_000 // a chosen photo can still be on its way
const drawLimit = 15_000 // for a preview that can't be drawn
const switchLimit = 4_000 // Chrome can leave the new worker waiting for good
const reloadLimit = 3_000 // and then a reload hanging, which a second one ends
const reloadRetry = 5_000 // after a press, time for a slow network to answer
const turnLimit = 10_000 // for another tab that is updating
const triedKey = 'rgos.auto-update.tried.v1'
const retryKey = 'rgos.auto-update.retry.v1'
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
type Next = { key: string; step: 'ready' | 'switching' | 'switched' | 'failed'; held?: boolean }
let next: Next | undefined
let checking: Promise<boolean> | undefined
let selected: string | undefined
let asked = 0 // when the owner pressed the button
let running: Version | undefined
let freshNavigation = false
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
    // A saved draft can contain only the name of a large attachment.
    // Reloading would discard its bytes even after a successful save.
    if (draft.files && savedInDraft(draft.files).length !== draft.files.length) return unsent
    if (!enabled || unlocking || problems.has(thread)) return unsent
    const slot = active.get(thread)
    if (!slot) return unsent
    // A chat puts back its saved copy by itself only when there is just one.
    if (copies.some((copy) => copy.thread === thread && copy.id !== slot.id)) return 'Check your saved drafts first'
  }
  // A key on its way to the Vault is never stored as a draft.
  const typed = document.querySelector<HTMLTextAreaElement>('.composer textarea')?.value ?? ''
  const draft = threadId ? drafts.get(threadId) : undefined
  return !typed || (draft?.next ?? draft?.text) === typed ? '' : unsent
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
  if (Date.now() < picking || document.querySelector('.file-drop')) return 'Waiting for your file'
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
const chosen = () => !!next && next.key === selected
const busy = (hidden: boolean) => (!hidden && active()) || !!blocker()

/** A new version swaps files for others. Merely more or fewer is not one. */
function sameVersion(a: Version, b: Version) {
  const extra = (x: Version, y: Version) => x.files.some((file) => !y.files.includes(file))
  return a.entry === b.entry && !(extra(a, b) && extra(b, a))
}

async function workerKey(options: RequestInit) {
  const response = await fetch('/sw.js', options)
  if (!response.ok) return
  const digest = await crypto.subtle.digest('SHA-256', await response.arrayBuffer())
  return 'worker ' + [...new Uint8Array(digest)].map((n) => n.toString(16).padStart(2, '0')).join('')
}
// Give the offline worker time to catch up. An unavailable /sw.js must
// not veto a verified online release, or hold the next check indefinitely.
async function boundedWorker<T>(operation: Promise<T>, patience = 20_000) {
  let timer: number | undefined
  try {
    return await Promise.race([
      operation,
      new Promise<null>((resolve) => { timer = window.setTimeout(() => resolve(null), patience) }),
    ])
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}
// A stream message is only a hint. Check the exact live release with this
// device's own session on connect, resume and after a missed notification.
async function checkRelease(catchingUp = false) {
  if (!running || !navigator.onLine) return false
  const current = await status()
  if (!current) return false
  if (next && next.key !== current.release && !next.key.startsWith('worker ')) next.held = true
  // A local wake must never publish a choice for other windows. Bind it
  // to exactly one verified release, just like a remote selection.
  if (current.requested || catchingUp) selected = current.release
  else if (selected !== current.release) selected = undefined
  if (current.release !== running.key || next) {
    if (next?.key !== current.release || next.held || next.step === 'failed') {
      if (!(await check())) return false
    }
    if (chosen()) attempt()
    if (current.release !== running.key && next?.key !== current.release) return false
  }
  return true
}

/** Looks for a new version. False when the server gave no complete answer. */
function check(patience = 20_000) {
  if (next?.step === 'switching' || (next?.step === 'switched' && !next.held)) return Promise.resolve(true)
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
  const found = await boundedWorker(swRegistration(), Math.min(1500, patience))
  const reg = found?.active ? found : null
  let key: string | undefined = fresh.key
  if (sameVersion(fresh, running)) {
    // The online document can already be current even when the worker
    // missed skip-waiting. Finish that handoff without reloading it again.
    if (freshNavigation && reg?.waiting) reg.waiting.postMessage({ kind: 'skip-waiting' })
    // Only icons or the worker itself changed.
    key = !freshNavigation && reg?.waiting ? await workerKey(fresh.options) : undefined
    if (!key) {
      next = undefined
      asked = 0
      show('hidden')
      return true
    }
  }
  // A failed reload may have been served by yesterday's worker. Revalidate
  // the whole release before another attempt, even when its name hasn't changed.
  const retry = fresh.entry !== running.entry && retryDue(key)
  if (next?.key === key && !retry) {
    if (next.held) {
      next.held = false
      if (!asked && view.phase !== 'failed') show('ready')
    }
    return true
  }
  if (!(await complete(fresh, patience))) return false
  // Start the installation in parallel. An old or stalled worker must not
  // suppress the button. A marked navigation also works before it takes over.
  if (reg && !reg.installing && !reg.waiting) void boundedWorker(reg.update())
  // Reloading for it once changed nothing, and the app itself is the same.
  if (fresh.entry === running.entry && already(key)) return true
  next = { key, step: 'ready' }
  if (!asked) show('ready')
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
// Keep the two quick attempts for older workers. A stale shell must not
// lock this window out for the rest of the session. Space further attempts
// out, including across reloads. Never retry a worker-only change this way.
function retryDue(key: string) {
  try {
    const record = JSON.parse(sessionStorage.getItem(retryKey) ?? 'null')
    return record?.key === key && Date.now() >= record.after
  } catch {
    return false
  }
}
function claim(key: string) {
  try {
    const list = tried()
    const again = 'again ' + key
    const worker = !!navigator.serviceWorker?.controller
    const mark = !list.includes(key) ? key : worker && !list.includes(again) ? again : undefined
    if (!mark) {
      if (key.startsWith('worker ')) return false
      const record = JSON.parse(sessionStorage.getItem(retryKey) ?? 'null')
      if (record?.key !== key) {
        sessionStorage.setItem(retryKey, JSON.stringify({ key, after: Date.now() + every }))
        return false
      }
      if (!retryDue(key)) return false
      const delay = Math.min((record.delay ?? every) * 2, 30 * 60_000)
      const value = JSON.stringify({ key, delay, after: Date.now() + delay })
      sessionStorage.setItem(retryKey, value)
      return sessionStorage.getItem(retryKey) === value
    }
    sessionStorage.removeItem(retryKey)
    const value = JSON.stringify([...new Set([...list, running?.key, mark])].slice(-20))
    sessionStorage.setItem(triedKey, value)
    return sessionStorage.getItem(triedKey) === value
  } catch {
    return false
  }
}
const away = () => document.visibilityState === 'hidden'

function attempt(hidden = away()) {
  if (!navigator.onLine || !next || asked || next.held || next.step === 'switching') return
  if (next.step === 'failed') return show('failed', unfinished)
  if (!chosen()) return
  if (busy(hidden)) return
  if (next.step === 'switched') return reopen()
  if (!claim(next.key)) {
    next.step = 'failed'
    return show('failed', unfinished)
  }
  const target = next
  void swap(target).then(() => {
    // A newer release or new typing can arrive during the worker handoff.
    if (next === target && !target.held && chosen() && !asked && !busy(away())) reopen()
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
      // An immediate tap can beat installation. Let the installing worker
      // reach waiting before asking it to activate. Otherwise a second
      // release can strand the old offline shell and its cached files.
      // Keep this inside the existing time limit, even on a stalled install.
      const started = performance.now()
      const reg = await boundedWorker(swRegistration(), 250)
      const worker = reg?.installing
      if (worker && !reg.waiting && worker.state === 'installing') {
        await new Promise<void>((resolve) => {
          const finish = () => {
            clearTimeout(limit)
            worker.removeEventListener('statechange', finish)
            resolve()
          }
          const limit = setTimeout(finish, 1500)
          worker.addEventListener('statechange', finish)
        })
      }
      await new Promise<void>((changed) => {
        const limit = setTimeout(() => {
          cancel()
          changed()
        }, Math.max(0, switchLimit - (performance.now() - started)))
        let jam = 0
        const done = () => {
          clearTimeout(limit)
          clearTimeout(jam)
          changed()
        }
        if (reg?.waiting) {
          startHandover()
          jam = window.setTimeout(freeWorker, jamAfter)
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
let reloads = 0
function reopen() {
  // Asking again cancels a reload that is only slow, so wait longer each time.
  if (Date.now() - reopened < reloadLimit * 2 ** Math.min(reloads - 1, 3)) return
  reopened = Date.now()
  reloads++
  if (view.phase !== 'hidden') show('working')
  remember()
  // Mark this reload for the worker without discarding the phone drawer
  // or back stack held in history.state. The new page removes the marker.
  reloadHere()
}

/**
 * The button. A reply carries on by itself on the server, so it does not wait
 * for one. It never drops unsent work: it says why and goes ahead once it can.
 * Each press loads the new version once. A reload that hangs is asked for again.
 */
export function updateNow() {
  if (!next || asked || view.phase === 'working') return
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
  // Signal the other devices immediately, even if this device has to wait
  // for a recording or draft. Never carry a tap over to a different build.
  const release = next!.key
  try {
    const target = release.startsWith('worker ') ? running!.key : release
    if (!(await selectRelease(target))) return fail(unfinished)
  } catch {
    if (next?.key === release) next.held = true
    return fail(unreachable)
  }
  let checked = false
  for (;;) {
    if (!current()) return
    if (next?.key !== release) {
      asked = 0
      return show('ready')
    }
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
    if (target.step === 'switched' && !target.held) break
    if (target.held) checked = false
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
  // Chrome can lose a reload while the worker changes over, and the old
  // page then stays for good. A second one ends it, as in attempt().
  await pause(reloadRetry)
  if (current() && navigator.onLine && !blocker()) reopen()
  // Still here, so the reload was refused.
  await pause(15_000 - reloadRetry)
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
    // Prefer the exact message anchor over a text guess on newer builds.
    if (stream.hasAttribute('data-resumed')) {
      if (focused) stop()
      return
    }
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
  const url = new URL(location.href)
  freshNavigation = performance.getEntriesByType('navigation').some(
    (entry) => (entry as PerformanceNavigationTiming).type === 'reload',
  )
  if (url.searchParams.has('rgos_reload')) {
    freshNavigation = true
    url.searchParams.delete('rgos_reload')
    history.replaceState(history.state, '', url.href)
  }
  running = runningCopy()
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
  // A suspended phone may have missed the stream. Keep its old screen out
  // of sight during the check, unless there is live work to resume.
  let wake = 0
  let hiddenAt = away() ? Date.now() : 0
  let closedWindow = false
  const hide = () => {
    hiddenAt ||= Date.now()
    attempt(true)
  }
  const resume = async () => {
    if (!hiddenAt || away()) return look()
    const long = closedWindow || Date.now() - hiddenAt >= longSleep
    closedWindow = false
    hiddenAt = 0
    const mine = ++wake
    const root = document.documentElement
    const safe = !asked && !busy(false) && navigator.onLine
    if (safe) root.setAttribute('data-checking-release', '')
    const reveal = () => {
      if (mine === wake) root.removeAttribute('data-checking-release')
    }
    const limit = setTimeout(reveal, 8000)
    // The state request renews the owner's login after a restart. Give it
    // time to finish if this probe came back signed out or was interrupted.
    for (const delay of [0, 250, 750, 1500]) {
      if (delay) await pause(delay)
      if (mine !== wake || away()) break
      if (await checkRelease(safe && long && root.hasAttribute('data-checking-release'))) break
    }
    if (!chosen() || busy(false) || next?.step === 'failed') {
      clearTimeout(limit)
      reveal()
    }
    look()
  }
  document.addEventListener('visibilitychange', () => away() ? hide() : void resume())
  addEventListener('pagehide', hide)
  // Closing the first Mac window keeps its WebView in memory. Treat
  // reopening it like a new launch even if it was closed only briefly.
  addEventListener('rgos:window-hidden', () => {
    closedWindow = true
    hide()
  })
  addEventListener('focus', () => hiddenAt ? void resume() : look())
  addEventListener('online', () => {
    void checkRelease()
    look()
  })
  addEventListener('pageshow', event => event.persisted ? void resume() : look())
  // A dynamically loaded app may start after pageshow.
  if (document.readyState === 'complete') look()
  onUpdateReady(() => void check())
  // Suspended copies check again on wake, even if every event was missed.
  setInterval(checkRelease, poll)
  setInterval(() => void check(), every)
  setInterval(() => {
    if (next) attempt()
  }, 1000)
  return () => void checkRelease()
}
