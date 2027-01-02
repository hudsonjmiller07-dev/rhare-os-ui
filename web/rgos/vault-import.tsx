import { useEffect, useRef, useState, type MouseEvent } from 'react'
import { FileKey } from 'lucide-react'
import { canonicalKey, describeKey, MAX_BYTES, parseKeys } from '../../rgos/server/vault-formats.mjs'
import type { Entry } from './vault'
import './vault-import.css'

type Batch = { id: string; names: string[]; remaining: number }
type Result = { entries: Entry[]; batches: Batch[] }
type Bot = { id: string; name: string }
type Pick = { source: string; name: string; selected: boolean; blocked: boolean; old?: { id: string; revision: number } }
type Props = { csrf: string; rows: Entry[]; bots: Bot[]; changed: (rows: Entry[]) => void }

// Only display fixed messages. Never echo proxy responses or file data.
class ImportDenied extends Error {}
async function refusal(response: Response) {
  if (response.status === 401) return 'Your sign-in expired. Sign in again to import.'
  if (response.status === 403) {
    const body = await response.json().catch(() => null)
    switch (body?.code) {
      case 'csrf_invalid': return 'Your session changed. Reload the app before importing.'
      case 'vault_paired': return 'Sign in as the owner to import. Paired devices cannot import.'
      case 'vault_busy': return 'A bot is using your Mac. Wait for it to finish or stop it, then try again.'
      case 'vault_unavailable': return 'File import is unavailable on this server.'
      default: return 'The server could not verify this request. Open the app directly and try again.'
    }
  }
  if (response.status === 400) return 'The server could not read the import request. Reopen Vault and try again.'
  return 'The server could not check Vault. Try again in a moment.'
}

// Keep the POST on the same origin and refuse login redirects.
async function send(csrf: string, data: object, signal: AbortSignal): Promise<Result> {
  if (window.top !== window) throw new ImportDenied('Open the app directly to import.')
  const body = new TextEncoder().encode(JSON.stringify(data))
  try {
    // Fetch copies BufferSource immediately. Wipe our copy before waiting.
    return fetch('/api/vault/import', {
      method: 'POST', mode: 'same-origin', credentials: 'same-origin', redirect: 'error',
      // Keep the exact Origin on POST without disclosing a chat path.
      cache: 'no-store', referrerPolicy: 'strict-origin', signal,
      headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf, 'X-Requested-With': 'XMLHttpRequest' },
      body,
    }).then(async response => {
      if (!response.ok) throw new ImportDenied(await refusal(response))
      const result = await response.json()
      if (!Array.isArray(result?.entries) || !Array.isArray(result?.batches)) throw Error()
      return result
    })
  } finally {
    body.fill(0)
  }
}

const ownerTap = (event: MouseEvent) => event.isTrusted && window.top === window &&
  (!navigator.userActivation || navigator.userActivation.isActive)

function review(bytes: Uint8Array, rows: Entry[]): Pick[] {
  return parseKeys(bytes).map(({ source, name }) => {
    const matches = rows.filter(row => row.kind === 'env' &&
      canonicalKey(row.fields.variable || '').toLowerCase() === name.toLowerCase())
    const [existing] = matches
    const known = describeKey(name)
    const blocked = matches.length > 1 || !!existing?.server ||
      name === 'POSTIZ_API_URL' || name === 'RGOS_INSTAGRAM_ACCESS'
    return {
      source, name, blocked, selected: !!known && !known.review && !existing && !blocked,
      old: existing && { id: existing.id, revision: existing.revision },
    }
  })
}

export function VaultImport({ csrf, rows, bots, changed }: Props) {
  const input = useRef<HTMLInputElement>(null)
  const file = useRef<Uint8Array | null>(null)
  const controller = useRef<AbortController | null>(null)
  const [preview, setPreview] = useState<Pick[]>([])
  const [batches, setBatches] = useState<Batch[]>([])
  const [ready, setReady] = useState(false)
  const [attempt, retry] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, warn] = useState('')
  const [notice, notify] = useState('')
  const message = useRef<HTMLDivElement>(null)
  function clear() {
    file.current?.fill(0)
    file.current = null
  }
  useEffect(() => {
    const active = new AbortController()
    controller.current = active
    setReady(false)
    setBusy(false)
    setPreview([])
    setBatches([])
    warn('')
    notify('')
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted) retry(n => n + 1)
    }
    const forget = () => {
      active.abort()
      clear()
      setPreview([])
      setReady(false)
    }
    window.addEventListener('pagehide', forget)
    window.addEventListener('pageshow', restore)
    send(csrf, { action: 'status' }, active.signal).then(result => {
      if (active.signal.aborted) return
      setBatches(result.batches)
      setReady(true)
    }).catch(error => {
      if (!active.signal.aborted) warn(error instanceof ImportDenied ? error.message :
        'Could not reach Vault. Check your connection and sign-in, then try again.')
    })
    return () => {
      window.removeEventListener('pagehide', forget)
      window.removeEventListener('pageshow', restore)
      active.abort()
      clear()
    }
  }, [csrf, attempt])
  useEffect(() => {
    if (!preview.length) return
    const timeout = window.setTimeout(() => {
      clear()
      setPreview([])
      warn('Preview closed after 10 minutes. Choose the file again.')
    }, 600000)
    return () => clearTimeout(timeout)
  }, [preview.length])
  useEffect(() => {
    if (notice || error) message.current?.scrollIntoView({ block: 'nearest' })
  }, [notice, error])

  async function choose(selected: File) {
    const signal = controller.current!.signal
    warn('')
    notify('')
    setBusy(true)
    try {
      if (selected.size > MAX_BYTES || !selected.size) throw Error()
      const bytes = new Uint8Array(await selected.arrayBuffer())
      if (signal.aborted) return void bytes.fill(0)
      file.current = bytes
      setPreview(review(bytes, rows))
    } catch {
      clear()
      if (!signal.aborted) warn('Nothing imported. Use a UTF-8 text file up to 64 KB with unique names and single-line values. Check every line.')
    } finally {
      if (!signal.aborted) setBusy(false)
    }
  }

  function submit() {
    // No file, path or raw value enters React state. Reparse the same
    // bytes, send only checked rows, then release the buffer immediately.
    try {
      const parsed = parseKeys(file.current!)
      const keys = preview.flatMap(({ selected, old, name }, i) => {
        if (!selected) return []
        if (name !== parsed[i].name) throw Error()
        return [{ name, value: parsed[i].value, replace: old, keep: true }]
      })
      return send(csrf, { action: 'import', keys }, controller.current!.signal)
    } finally {
      clear()
      setPreview([])
    }
  }

  async function run(event: MouseEvent, action: 'import' | 'undo' | 'grant', details?: object) {
    if (!ownerTap(event) || busy || !ready) return
    const signal = controller.current!.signal
    warn('')
    notify('')
    setBusy(true)
    try {
      const result = await (action === 'import' ? submit() : send(csrf, { action, ...details }, signal))
      if (signal.aborted) return
      changed(result.entries)
      setBatches(result.batches)
      notify(action === 'import' ? 'Imported. Delete the file from your Desktop and empty the Trash.' :
        action === 'undo' ? 'Import undone.' : 'Private jobs saved.')
    } catch (error) {
      if (!signal.aborted) warn(error instanceof ImportDenied ? error.message :
        'Could not confirm this change. Reopen Vault and check the names before trying again.')
    } finally {
      if (!signal.aborted) setBusy(false)
    }
  }

  return <section className="vt-import" aria-label="File import" aria-busy={busy}>
    <input type="file" ref={input} hidden tabIndex={-1} autoComplete="off"
      onChange={event => {
        const files = event.currentTarget.files
        const selected = files?.length === 1 && files[0]
        event.currentTarget.value = ''
        if (selected && event.isTrusted && ready && !busy && !preview.length) void choose(selected)
      }} />
    {!preview.length && <>
      <button className="vt-pick" type="button" disabled={!ready || busy}
        onClick={event => { if (ownerTap(event)) input.current?.click() }}>
        <FileKey size={17} /> Import keys from a file
      </button>
      <p>Choose one .env, JSON or two-column CSV file up to 64 KB.</p>
    </>}
    <div ref={message}>
      {error && <p role="alert">{error}</p>}
      {error && !ready && <button type="button" className="vt-pick" onClick={event => {
        if (ownerTap(event)) { warn(''); retry(n => n + 1) }
      }}>Try again</button>}
      {notice && <p role="status">{notice}</p>}
    </div>
    {preview.length > 0 ? <div className="vt-box">
      <strong>Choose keys to import</strong>
      <p>Bots can see saved names. Check that each name is safe to share. Replacing a key clears its private jobs.</p>
      {preview.map(pick => {
        const known = describeKey(pick.name)
        return <label key={pick.name}>
          <input type="checkbox" checked={pick.selected} disabled={pick.blocked || busy}
            onChange={event => {
              const selected = event.currentTarget.checked
              setPreview(preview.map(row => row === pick ? { ...row, selected } : row))
            }} />
          <span><bdi>{pick.source}{pick.source !== pick.name && ' → ' + pick.name}</bdi>
            <small>{known ? 'Known · ' + known.purpose : 'Unknown · Check to keep'}</small>
            {pick.old && <strong>Already saved{!pick.blocked && ' · Check to replace'}</strong>}
            {pick.blocked && <small>Review separately in Vault. Skipped for safety.</small>}
          </span>
        </label>
      })}
      <div className="vt-actions">
        <button type="button" onClick={() => { clear(); setPreview([]) }}>Cancel</button>
        <button type="button" disabled={busy || !preview.some(p => p.selected)} className="vt-primary"
          onClick={e => void run(e, 'import')}>Import</button>
      </div>
    </div> : batches.map(batch => <Receipt key={batch.id} {...{ batch, bots, rows, busy, run }} />)}
  </section>
}

function Receipt({ batch, bots, rows, busy, run }: {
  batch: Batch; bots: Bot[]; rows: Entry[]; busy: boolean
  run: (event: MouseEvent, action: 'grant' | 'undo', details: object) => void
}) {
  const [seconds, setSeconds] = useState(Math.ceil(batch.remaining / 1000))
  const [choices, select] = useState<Record<string, string[]>>({})
  useEffect(() => {
    const end = Date.now() + batch.remaining
    const tick = () => setSeconds(Math.ceil((end - Date.now()) / 1000))
    tick()
    const timer = setInterval(tick, 1000)
    return () => clearInterval(timer)
  }, [batch])
  if (seconds <= 0) return null
  const imported = rows.filter(r => r.kind === 'env' && batch.names.includes(r.fields.variable))
  const eligible = imported.filter(r => r.jobUse && r.canToggle)
  const grants = eligible.filter(row => choices[row.id]).map(({ id, revision }) =>
    ({ id, revision, jobBots: choices[id] }))
  return <div className="vt-box">
    <strong>Imported keys</strong>
    <p>{batch.names.join(', ')}</p>
    <p>Editing or removing one of these keys ends undo for this import.</p>
    <div className="vt-actions">
      <small>{Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')} left</small>
      <button type="button" disabled={busy} onClick={e => run(e, 'undo', { id: batch.id })}>Undo import</button>
    </div>
    <strong>Private jobs</strong>
    {eligible.length > 0 && <p>Only bots you choose can run these jobs. Other connections have separate permissions.</p>}
    {imported.map(row => {
      const name = row.fields.variable
      if (!eligible.includes(row)) return <p key={row.id}>{name} · No private job available</p>
      const ids = choices[row.id] ?? row.jobBots ?? []
      return <details key={row.id}>
        <summary>{name} · {ids.length} selected</summary>
        <p>{row.jobUse}</p>
        <p>Suggested for {describeKey(name)?.suggestion}. Select only bots you trust.</p>
        {bots.map(bot => <label key={bot.id}>
          <input type="checkbox" disabled={busy} checked={ids.includes(bot.id)} onChange={e => {
            const next = e.currentTarget.checked ? [...ids, bot.id] : ids.filter(id => id !== bot.id)
            select({ ...choices, [row.id]: next })
          }} />
          <bdi>{bot.name}</bdi> <small>· {bot.id.slice(0, 8)}</small>
        </label>)}
      </details>
    })}
    {eligible.length > 0 && <div className="vt-actions">
      <button type="button" className="vt-primary" disabled={busy || !grants.length}
        onClick={e => { run(e, 'grant', { id: batch.id, grants }); select({}) }}>Save private jobs</button>
    </div>}
  </div>
}
