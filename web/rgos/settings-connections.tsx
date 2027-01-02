// Settings → Connections: other services, added by their MCP address. The
// token goes into the Vault and never comes back to this page.
import { useEffect, useRef, useState } from 'react'
import { failure, request } from './client'
import './settings-allowed.css'

type Service = { id: string; revision: number; label: string; address: string }

export function OtherServices({ csrf }: { csrf: string }) {
  const [rows, show] = useState<Service[]>()
  const [busy, wait] = useState(false)
  const [adding, add] = useState(false)
  const [removing, ask] = useState('')
  const [said, say] = useState<{ text: string; problem?: boolean }>()
  const heading = useRef<HTMLHeadingElement>(null)
  const form = useRef<HTMLFormElement>(null)
  useEffect(() => {
    const stop = new AbortController()
    void request<Service[]>('/api/vault', { action: 'connections', op: 'list' }, csrf, stop.signal)
      .then(show)
      .catch((error) => { if (!stop.signal.aborted) say({ text: failure(error), problem: true }) })
    return () => stop.abort()
  }, [csrf])

  async function change(data: object, done: string) {
    if (busy) return
    wait(true)
    say(undefined)
    try {
      show(await request<Service[]>('/api/vault', { action: 'connections', ...data }, csrf))
      say({ text: done })
      add(false)
      ask('')
      // The pressed button is gone. Keep the keyboard and VoiceOver near it.
      requestAnimationFrame(() => heading.current?.focus({ preventScroll: true }))
    } catch (error) {
      say({ text: failure(error), problem: true })
    } finally {
      wait(false)
    }
  }
  function save() {
    const field = (name: string) => form.current?.elements.namedItem(name) as HTMLInputElement
    const token = field('service-token').value
    field('service-token').value = '' // Never keep it, also when saving fails.
    void change({ op: 'add', label: field('service-name').value.trim(), address: field('service-address').value.trim(), token },
      'Saved. Ask a bot what it can do there.')
  }

  return (
    <section className="rp-section sa-section" data-setting="Other services">
      <h3 tabIndex={-1} ref={heading}>Other services</h3>
      <div className="rp-card">
        {rows?.map(({ id, revision, label, address }) => (
          <div className="rp-row" key={id}>
            <span className="rp-grow">
              <bdi>{label}</bdi>
              <span className="rp-detail">{address}</span>
            </span>
            {removing === id && (
              <button type="button" className="pill" disabled={busy} onClick={() => ask('')}>Keep</button>
            )}
            <button
              type="button"
              className="pill"
              disabled={busy}
              aria-label={(removing === id ? 'Remove now, ' : 'Remove ') + label}
              onClick={() => (removing === id ? void change({ op: 'remove', id, revision }, label + ' is removed.') : ask(id))}
            >
              {removing === id ? 'Remove now' : 'Remove'}
            </button>
          </div>
        ))}
        {adding ? (
          <form ref={form} autoComplete="off" onSubmit={(event) => { event.preventDefault(); save() }}>
            <label className="rp-row sa-field">
              Name
              <input className="rp-input" name="service-name" required maxLength={64} disabled={busy}
                autoFocus={!matchMedia('(pointer: coarse)').matches /* iOS would leave it behind the keyboard */} />
            </label>
            <label className="rp-row sa-field">
              Address
              <input className="rp-input" name="service-address" type="url" required maxLength={512} disabled={busy}
                placeholder="https://example.org/mcp" autoCapitalize="none" spellCheck={false} />
            </label>
            <label className="rp-row sa-field">
              Access token (optional)
              <input className="rp-input" name="service-token" type="password" autoComplete="new-password" maxLength={4096} disabled={busy} />
            </label>
            <div className="rp-row">
              <span className="rp-grow" />
              <button type="button" className="pill" disabled={busy} onClick={() => { add(false); say(undefined) }}>Cancel</button>
              <button type="submit" className="pill" disabled={busy}>{busy ? 'One moment…' : 'Save'}</button>
            </div>
          </form>
        ) : (
          <div className="rp-row">
            <span className="rp-grow">Add a service</span>
            <button type="button" className="pill" disabled={busy || !rows} onClick={() => { say(undefined); add(true) }}>Add</button>
          </div>
        )}
      </div>
      <p className={'rp-tip' + (said?.problem ? ' sa-problem' : '')} role={said?.problem ? 'alert' : 'status'}>{said?.text}</p>
      <p className="rp-tip">Use the address your service gives you. Your access token stays in your Vault. Bots ask before each use unless you always allow them to read. Change this in Permissions.</p>
    </section>
  )
}
