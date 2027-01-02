import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent } from 'react'
import { ArrowUpRight, LockKeyhole } from 'lucide-react'

// This Vault operation returns a state only, never entries or import batches.
// Keep Origin on same-origin POSTs in WebKit without disclosing a chat path.
async function sendVaultImport<T>(csrf: string, data: object, signal: AbortSignal): Promise<T> {
  if (window.top !== window) throw Error()
  const body = new TextEncoder().encode(JSON.stringify(data))
  try {
    // Fetch takes its own copy of a BufferSource during request creation.
    return fetch('/api/vault/import', {
      method: 'POST', mode: 'same-origin', credentials: 'same-origin', redirect: 'error',
      cache: 'no-store', referrerPolicy: 'strict-origin', signal,
      headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf, 'X-Requested-With': 'XMLHttpRequest' },
      body,
    }).then(response => {
      if (!response.ok) throw Error()
      return response.json()
    })
  } finally {
    body.fill(0)
  }
}

const ownerTap = (event: MouseEvent) => event.isTrusted && window.top === window &&
  (!navigator.userActivation || navigator.userActivation.isActive)

type Props = { csrf: string; onSaved: () => void; cancel: () => void }
type Status = { state: 'add' } | { state: 'conflict' } | { state: 'enabled' }
  | { state: 'saved'; id: string; revision: number; imported: boolean }
const pasteHint = 'Paste just the project key, on one line, without the name.'

export function ConnectionKey({ csrf, onSaved, cancel }: Props) {
  const secret = useRef<HTMLInputElement>(null)
  const active = useRef<AbortController | null>(null)
  const sending = useRef(false)
  const [status, setStatus] = useState<Status>()
  const [consent, allow] = useState(false)
  const [busy, lock] = useState(false)
  const [problem, warn] = useState('')
  const [attempt, retry] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    active.current = controller
    const { signal } = controller
    setStatus(undefined)
    allow(false)
    warn('')
    lock(false)
    sending.current = false
    sendVaultImport<Status>(csrf, { action: 'connectionKey' }, AbortSignal.any([signal, AbortSignal.timeout(15000)]))
      .then(result => {
        if (signal.aborted) return
        if (!['add', 'saved', 'enabled', 'conflict'].includes(result.state)) throw Error()
        setStatus(result)
      })
      .catch(() => {
        if (!signal.aborted) warn('Can’t open Vault. Sign in as the owner, stop any bot using your Mac and retry.')
      })
    return () => controller.abort()
  }, [csrf, attempt])

  // No secret in React state, closing animations or back/forward restores.
  useLayoutEffect(() => {
    const field = secret.current
    const clear = () => { if (field) field.value = '' }
    window.addEventListener('pagehide', clear)
    return () => {
      clear()
      window.removeEventListener('pagehide', clear)
    }
  }, [status, csrf])

  async function save(event: MouseEvent) {
    const signal = active.current?.signal
    if (!ownerTap(event) || !signal || signal.aborted || sending.current || !consent ||
      (status?.state !== 'add' && status?.state !== 'saved')) return
    const value = secret.current?.value.trim()
    if (secret.current) secret.current.value = ''
    if (status.state === 'add' && (!value || value.length > 8192 || /\s|^[\w-]+=[^=]/u.test(value))) {
      warn(pasteHint)
      secret.current?.focus()
      return
    }
    sending.current = true
    lock(true)
    warn('')
    try {
      const result = await sendVaultImport<Status>(csrf, {
        action: 'connectComposio', project: true,
        ...(status.state === 'saved' ? { id: status.id, revision: status.revision } : { value }),
      }, AbortSignal.any([signal, AbortSignal.timeout(25000)]))
      if (result.state !== 'enabled') throw Error()
    } catch {
      if (!signal.aborted) {
        setStatus(undefined)
        warn('Couldn’t confirm the save. Check Vault for COMPOSIO_API_KEY before trying again.')
        lock(false)
        sending.current = false
      }
      return
    }
    if (!signal.aborted) onSaved()
  }

  return <>
    <div className="ca-intro">
      <LockKeyhole aria-hidden="true" />
      <div><h2>Add your connection key</h2><p>Vault · COMPOSIO_API_KEY</p></div>
    </div>
    {!status && !problem && <p role="status" className="ca-body">Checking Vault…</p>}
    {status?.state === 'conflict' && <p role="alert" className="ca-error">
      Check your Composio entries in Vault. Keep one project key named COMPOSIO_API_KEY.
    </p>}
    {status?.state === 'enabled' && <p role="status" className="ca-note">
      Your saved key is already enabled. To change it, edit COMPOSIO_API_KEY in Vault.
    </p>}
    {(status?.state === 'add' || status?.state === 'saved') && <div className="ca-box" aria-busy={busy}>
      {status.state === 'add' ? <>
        <p>
          <a className="ca-plan" href="https://app.composio.dev/" target="_blank" rel="noopener noreferrer">
            Open Composio <ArrowUpRight size={14} aria-hidden="true" />
          </a>{' '}and create a private project just for Rhare OS. Copy its API key and paste it here.
        </p>
        <label className="ca-input">
          <span>Composio project key</span>
          <input ref={secret} type="password" disabled={busy} autoComplete="off" autoCorrect="off"
            autoCapitalize="none" spellCheck={false} placeholder="Paste key"
            data-1p-ignore="" data-bwignore="" data-lpignore="true" data-form-type="other"
            onInput={() => warn('')}
            onPaste={e => {
              if (/[\r\n]/.test(e.clipboardData.getData('text'))) {
                e.preventDefault()
                e.currentTarget.value = ''
                warn(pasteHint)
              }
            }}
          />
        </label>
      </> : <>
        <b>Vault already has a key</b>
        <p>Use it only if the project belongs to you and is just for Rhare OS. To change it, open Vault.</p>
        {status.imported && <p>Using this key ends undo for its whole file import.</p>}
      </>}
      <label className="ca-check">
        <input type="checkbox" checked={consent} disabled={busy} onChange={e => allow(e.currentTarget.checked)} />
        <span>Connect all Composio profiles. All bots can use connected apps in this project.</span>
      </label>
      <button type="button" className="pill primary" disabled={!consent || busy} onClick={save}>
        {busy ? 'Saving…' : status.state === 'saved' ? 'Use saved key' : 'Save to Vault'}
      </button>
    </div>}
    {problem && <p role="alert" className="ca-error">{problem}</p>}
    <div className="ca-actions">
      {status?.state === 'enabled'
        ? <button type="button" className="ca-cta" onClick={onSaved}>Return to apps</button>
        : <button type="button" className="ca-link" onClick={cancel} disabled={busy}>Cancel</button>}
      {!status && problem && <button type="button" className="ca-cta" onClick={() => retry(n => n + 1)}>Retry</button>}
    </div>
  </>
}
