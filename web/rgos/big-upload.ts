// Files above 25 MB go up in parts, so a dropped connection loses one part at
// most and the page never holds the whole file in memory.
import { lost, type Attachment } from './client'

// How far one file has got. Absent while nothing is going up.
export type Progress = { sent: number; paused: boolean; retry: () => void; cancel: () => void }
type Transfer = {
  // The upload on the server, kept so a later try goes on where this one ended.
  id: string
  part: number
  // The file is there whole. The id stays until the message has gone.
  done?: boolean
  value?: Progress
  listeners: Set<() => void>
}

// A sent row can unmount while another chat is open, so the state stays with
// the File for as long as the draft holds it.
const transfers = new WeakMap<File, Transfer>()
export function transfer(file: File) {
  let current = transfers.get(file)
  if (!current) transfers.set(file, (current = { id: '', part: 0, listeners: new Set() }))
  return current
}
export function watchProgress(file: File) {
  const current = transfer(file)
  return {
    snapshot: () => current.value,
    subscribe(listener: () => void) {
      current.listeners.add(listener)
      return () => void current.listeners.delete(listener)
    },
  }
}
export function showProgress(file: File, value?: Progress) {
  const current = transfer(file)
  current.value = value
  for (const listener of current.listeners) listener()
}

// Leaving or reloading would drop what is going up, so the browser asks first.
// The app's own updater asks the same way and waits.
let running = 0
function warn(event: BeforeUnloadEvent) {
  event.preventDefault()
  event.returnValue = ''
}
export async function guardLeaving<T>(work: () => Promise<T>) {
  if (!running++) window.addEventListener('beforeunload', warn)
  try {
    return await work()
  } finally {
    if (!--running) window.removeEventListener('beforeunload', warn)
  }
}

// The message has gone, so there is nothing left to free.
export function forgetUpload(file: File) {
  const current = transfers.get(file)
  if (current) current.id = ''
}
// Frees what an unsent file holds on the server. A file that is already an
// attachment is refused there, which is fine.
export function discardUpload(file: File, csrf: string) {
  const current = transfers.get(file)
  if (!current?.id) return
  const id = current.id
  current.id = ''
  void fetch('/api/uploads/' + encodeURIComponent(id), {
    method: 'DELETE',
    redirect: 'error',
    headers: { 'X-CSRF-Token': csrf, 'X-Requested-With': 'XMLHttpRequest' },
    signal: AbortSignal.timeout(20_000),
  }).catch(() => {})
}

export const nearlyFull = 'The server is nearly full. Delete some big files first.'
const holding = 'Unfinished uploads are holding the space. Cancel them or try again in half an hour.'
const unreadable = 'That file could not be read. Choose it again.'
// Waits between tries, before the upload pauses and asks the owner.
const waits = [500, 1000, 2000, 4000]
// No part takes this long unless the connection is gone without saying so.
const stall = 180_000

class Refused extends Error {}
class Again extends Error {}
type Reply = { id?: string; have?: number; part?: number; attachment?: Attachment }

function until(signal: AbortSignal, ms?: number, wake?: (resume: () => void) => void) {
  return new Promise<void>((resolve, reject) => {
    signal.throwIfAborted()
    const done = () => {
      clearTimeout(timer)
      signal.removeEventListener('abort', stop)
      resolve()
    }
    const stop = () => {
      clearTimeout(timer)
      reject(signal.reason)
    }
    const timer = ms === undefined ? undefined : setTimeout(done, ms)
    signal.addEventListener('abort', stop, { once: true })
    wake?.(done)
  })
}

async function call(path: string, init: RequestInit, signal: AbortSignal) {
  const response = await fetch(path, {
    ...init,
    redirect: 'error',
    signal: AbortSignal.any([signal, AbortSignal.timeout(stall)]),
  }).catch(lost)
  const body = (await response.json().catch(() => null)) as (Reply & { message?: string; error?: string }) | null
  const said = body?.message || body?.error
  const { status } = response
  if (said === holding) throw new Refused(holding)
  if (status === 401) throw new Refused('Sign in again.')
  if (status === 413) throw new Refused(said || 'That file is too big.')
  if (status === 507) throw new Refused(said || nearlyFull)
  return { status, body, said }
}

export async function uploadBig(file: File, csrf: string, signal: AbortSignal): Promise<Attachment> {
  const current = transfer(file)
  const headers = { 'X-CSRF-Token': csrf, 'X-Requested-With': 'XMLHttpRequest' }
  const own = new AbortController()
  const stopped = AbortSignal.any([signal, own.signal])
  let sent = 0,
    paused = false,
    resume = () => {}
  const report = () =>
    showProgress(file, { sent, paused, retry: () => resume(), cancel: () => own.abort() })
  const address = () => '/api/uploads/' + encodeURIComponent(current.id)
  // Where to go on is unknown until the server has said, here or in a reply.
  let known = false,
    tries = 0,
    restarts = 0
  // Going up again after it was all there: let go of the first one.
  if (current.done) discardUpload(file, csrf)
  current.done = false
  report()
  try {
    for (;;) {
      stopped.throwIfAborted()
      try {
        if (!current.id) {
          const { status, body, said } = await call(
            '/api/uploads',
            {
              method: 'POST',
              headers: { ...headers, 'Content-Type': 'application/json' },
              body: JSON.stringify({ name: file.name, size: file.size, type: file.type || undefined }),
            },
            stopped,
          )
          if (status >= 500 || status === 408 || status === 429) throw new Again()
          if (status >= 300 || !body?.id || !(body.part! > 0))
            throw new Refused(said || 'Could not upload the file.')
          current.id = body.id
          current.part = body.part!
          sent = body.have || 0
          known = true
        } else if (!known) {
          const { status, body, said } = await call(address(), { headers }, stopped)
          if (status === 404) {
            // The server dropped it. Start over, but not for ever.
            current.id = ''
            if (++restarts > 2) throw new Refused(said || 'Could not upload the file.')
            continue
          }
          if (status !== 200 || !Number.isSafeInteger(body?.have)) throw new Again()
          sent = body!.have!
          known = true
        }
        report()
        // With everything there, an empty last part asks for the finished file.
        const slice = file.slice(sent, sent + current.part)
        const bytes = await slice.arrayBuffer().catch(() => {
          throw new Refused(unreadable)
        })
        if (bytes.byteLength !== slice.size) throw new Refused(unreadable)
        const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
        stopped.throwIfAborted()
        const { status, body, said } = await call(
          address() + '?at=' + sent,
          {
            method: 'PUT',
            headers: {
              ...headers,
              'Content-Type': 'application/octet-stream',
              'x-rgos-part-sha256': Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join(''),
            },
            body: bytes,
          },
          stopped,
        )
        const have = body?.have
        const placed = Number.isSafeInteger(have) && have! >= 0 && have! <= file.size
        if (status === 409 && placed) {
          // The server is elsewhere, so go on from there. Never in a tight loop.
          const moved = have !== sent
          sent = have!
          if (!moved) throw new Again()
          if (++tries > waits.length) throw new Again()
          continue
        }
        if (status === 404) {
          current.id = ''
          known = false
          if (++restarts > 2) throw new Refused(said || 'Could not upload the file.')
          continue
        }
        if (status === 422 || status === 409 || status === 408 || status === 429 || status >= 500)
          throw new Again()
        if (status >= 300) throw new Refused(said || 'Could not upload the file.')
        if (body?.attachment?.id) {
          sent = file.size
          report()
          current.done = true
          return body.attachment
        }
        if (!placed || have! <= sent) throw new Again()
        sent = have!
        tries = 0
      } catch (error) {
        if (stopped.aborted || error instanceof Refused) throw error
        if (tries < waits.length) {
          await until(stopped, waits[tries++])
          // A lost reply may have hidden a saved part.
          if (!(error instanceof Again)) known = false
          continue
        }
        paused = true
        report()
        await until(stopped, undefined, (done) => (resume = done))
        paused = false
        tries = 0
        known = false
        report()
      }
    }
  } catch (error) {
    showProgress(file)
    // Only his Cancel throws the parts away. Anything else can go on later.
    if (own.signal.aborted) {
      discardUpload(file, csrf)
      throw Error('Upload cancelled.')
    }
    throw error
  }
}
