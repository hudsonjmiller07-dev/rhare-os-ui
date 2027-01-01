import type { Attachment } from './client'

const partSize = 8 * 1024 ** 2
type Update = { text: string; cancel: () => void }
function transfer() {
  let value: Update | undefined
  const listeners = new Set<() => void>()
  return {
    request: '',
    key: '',
    snapshot: () => value,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    update(next?: Update) {
      value = next
      for (const listener of listeners) listener()
    },
  }
}

// The sent row can unmount while a different chat is open. Keep the same
// progress and resume key with this File for the life of the draft.
const transfers = new WeakMap<File, ReturnType<typeof transfer>>()
export function videoTransfer(file: File) {
  let current = transfers.get(file)
  if (!current) transfers.set(file, current = transfer())
  return current
}

function pause(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    signal.throwIfAborted()
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', cancel)
      resolve()
    }, ms)
    function cancel() {
      clearTimeout(timer)
      reject(signal.reason)
    }
    signal.addEventListener('abort', cancel, { once: true })
  })
}

class Rejected extends Error {}
type Reply = { offset: number; processing: boolean; attachment?: Attachment; error?: string }
export async function uploadVideo(file: File, csrf: string, request: string, signal: AbortSignal): Promise<Attachment> {
  const current = videoTransfer(file)
  if (current.request !== request || !current.key) {
    current.key = crypto.randomUUID()
    current.request = request
  }
  const key = current.key
  const controller = new AbortController()
  const stopped = AbortSignal.any([signal, controller.signal])
  const cancel = () => controller.abort()
  const report = (text: string) => current.update({ text, cancel })
  const headers = {
    'X-CSRF-Token': csrf,
    'Content-Type': 'application/octet-stream',
    'X-RGOS-Name': encodeURIComponent(file.name),
    'X-RGOS-Upload': key,
    'X-RGOS-Total': String(file.size),
  }
  function send(action: string, offset: number, stop: AbortSignal, body?: Blob) {
    return fetch('/api/attachments', {
      method: 'POST', redirect: 'error', signal: stop, body,
      headers: { ...headers, 'X-RGOS-Video': action, 'X-RGOS-Offset': String(offset) },
    })
  }
  let offset = 0, retries = 0, poll = true
  report('Starting video upload…')
  try {
    for (;;) {
      stopped.throwIfAborted()
      const body = poll ? undefined : file.slice(offset, offset + partSize)
      let result: Reply
      try {
        const stop = AbortSignal.any([stopped, AbortSignal.timeout(body ? 120_000 : 20_000)])
        const response = await send(body ? 'part' : 'open', offset, stop, body)
        if (response.status === 409 || response.status === 408 || response.status >= 500 && response.status !== 507)
          throw Error()
        result = await response.json()
        if (!response.ok) throw new Rejected(result?.error || 'Unable to upload this video.')
        if (!Number.isSafeInteger(result.offset) || result.offset < 0 || result.offset > file.size)
          throw new Rejected('This server accepts videos up to 25 MB.')
      } catch (error) {
        if (error instanceof Rejected) throw error
        stopped.throwIfAborted()
        if (++retries > 8) throw Error('Video upload paused. Check your connection and send again to continue.')
        report('Reconnecting… ' + Math.floor(100 * offset / file.size) + '% uploaded')
        await pause(Math.min(10_000, 500 * 2 ** (retries - 1)), stopped)
        // The server may have saved the piece before the response was lost.
        poll = true
        continue
      }
      stopped.throwIfAborted()
      if (result.attachment?.id) return result.attachment
      if (result.offset > offset) retries = 0
      offset = result.offset
      poll = offset === file.size || result.processing
      if (poll) {
        report('Making a smaller video…')
        await pause(1500, stopped)
      } else {
        report('Uploading video… ' + Math.floor(100 * offset / file.size) + '%')
      }
    }
  } catch (error) {
    if (stopped.aborted || error instanceof Rejected) {
      current.key = ''
      void send('cancel', offset, AbortSignal.timeout(10_000)).catch(() => {})
    }
    if (controller.signal.aborted) throw Error('Video upload cancelled.')
    throw error
  } finally {
    current.update()
  }
}
