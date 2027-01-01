// Hands one original file to the device's own share sheet. Its look is in
// chat-files.css, so the dialog opens through chat-files.tsx.
import { useLayoutEffect, useRef, useState } from 'react'
import { FileText, Share } from 'lucide-react'
import type { Attachment } from './client'
import { Overlay } from './marks'

const url = (file: Attachment) => '/api/attachments/' + file.id
const attachmentLimit = 25 * 1024 ** 2

// Only prepare a single original. Recheck the attachment metadata when
// reading the bytes so an expired session or partial response can't be shared.
export async function original(file: Attachment, signal: AbortSignal) {
  if (!Number.isSafeInteger(file.size) || file.size <= 0 || file.size > attachmentLimit) throw Error()
  const response = await fetch(url(file), {
    signal,
    mode: 'same-origin',
    redirect: 'error',
    cache: 'no-store',
  })
  if (
    response.status !== 200 ||
    response.headers.get('Content-Type') !== file.type ||
    Number(response.headers.get('Content-Length')) !== file.size
  ) {
    await response.body?.cancel()
    throw Error()
  }
  const blob = await response.blob()
  if (blob.size !== file.size) throw Error()
  return new File([blob], file.name, { type: file.type })
}

export function supportsShare(file: Attachment) {
  if (
    !window.isSecureContext ||
    typeof navigator.share !== 'function' ||
    typeof navigator.canShare !== 'function' ||
    file.size <= 0 ||
    file.size > attachmentLimit
  )
    return false
  try {
    // Test the name and type without fetching the file just to show a button.
    const sample = new File([new Uint8Array(1)], file.name, { type: file.type })
    return navigator.canShare({ files: [sample] })
  } catch {
    return false
  }
}

export function ShareFile({ file, finish }: { file: Attachment; finish: (message?: string) => void }) {
  const [ready, setFile] = useState<File>()
  const [issue, report] = useState('')
  const [sharing, wait] = useState(false)
  const lock = useRef(false)
  const review = useRef<HTMLDivElement>(null)
  const { name, type, id, size } = file
  useLayoutEffect(() => {
    // Native dialogs focus the first button. A very long filename or short
    // landscape screen would then skip the beginning of the review.
    if (review.current) {
      review.current.scrollTop = 0
      review.current.focus({ preventScroll: true })
    }
    const request = new AbortController()
    const timeout = setTimeout(() => request.abort(), 60000)
    let disposed = false
    void original({ id, name, type, size }, request.signal)
      .then((value) => {
        if (disposed) return
        if (!navigator.canShare({ files: [value] })) {
          report('This device cannot share the selected file. Cancel and use Download instead.')
          return
        }
        setFile(value)
      })
      .catch(() => {
        if (!disposed)
          report('Could not prepare this file. Check your connection and try again, or use Download.')
      })
      .finally(() => clearTimeout(timeout))
    return () => {
      disposed = true
      clearTimeout(timeout)
      request.abort()
    }
  }, [id, name, type, size])

  async function share() {
    if (!ready || issue || lock.current) return
    lock.current = true
    wait(true)
    try {
      // Web Share needs fresh user activation. No await or transport before
      // this call. Never send a host URL, draft, title or message alongside it.
      const data = { files: [ready] }
      if (!navigator.canShare(data)) throw Error()
      await navigator.share(data)
      finish('Share sheet closed. Check the destination app for delivery.')
    } catch (error) {
      if ((error instanceof Error || error instanceof DOMException) && error.name === 'AbortError')
        finish('Share sheet dismissed.')
      else report('Could not share this file. Cancel and try again, or use Download.')
    } finally {
      lock.current = false
      wait(false)
    }
  }
  return (
    <Overlay
      label="Share file"
      variant="chat-file-share"
      close={() => {
        if (!lock.current) finish()
      }}
    >
      <div className="cf-review" tabIndex={-1} ref={review}>
        <h2>Share file</h2>
        <div className="cf-original">
          <FileText size={22} />
          <div>
            <strong dir="auto">{name}</strong>
            <small>
              {size.toLocaleString()} {size === 1 ? 'byte' : 'bytes'}
            </small>
          </div>
        </div>
        <p>
          Only this original file and its name go to the app you choose. The file may contain private
          details or location data. No chat link or message is included.
        </p>
        <p>Check the destination and recipient in your device’s share sheet.</p>
        {issue ? <p role="alert">{issue}</p> : !ready && <p role="status">Preparing file…</p>}
        <div className="cf-confirm">
          <button className="pill" disabled={sharing} onClick={() => finish()}>
            Cancel
          </button>
          <button className="pill primary" disabled={!ready || !!issue || sharing} onClick={share}>
            <Share size={16} /> {sharing ? 'Opening…' : 'Open share sheet'}
          </button>
        </div>
      </div>
    </Overlay>
  )
}
