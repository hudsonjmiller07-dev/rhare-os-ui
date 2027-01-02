import { useState, useEffect, useLayoutEffect, useRef } from 'react'
import { Menu } from '@base-ui/react/menu'
import { Dialog } from '@base-ui/react/dialog'
import {
  ChevronDown,
  ChevronRight,
  CreditCard,
  Globe,
  Plus,
  Search,
  Terminal,
  UserRound,
  Key,
  X,
} from 'lucide-react'
import { Frame } from './panels'
import { Popup } from './marks'
import { request, failure } from './client'
import { slideSheetsAway } from './brand/sheets'
import { Modal } from './brand/vault-box'
import { rememberVault, wantedEntry } from './brand/vault-names'
import './vault.css'
import { VaultImport } from './vault-import'

declare const __BRANDED__: boolean
if (__BRANDED__) slideSheetsAway()

const categories = {
  login: { title: 'Logins', single: 'Login', icon: Globe },
  payment: { title: 'Payments', single: 'Payment method', icon: CreditCard },
  contact: { title: 'Contact info', single: 'Contact info', icon: UserRound },
  env: { title: 'Env secrets', single: 'Env secret', icon: Terminal },
}
type Kind = keyof typeof categories
const kinds = Object.keys(categories) as Kind[]
export type Entry = {
  id: string
  kind: Kind
  label: string
  fields: Record<string, string> & { approval?: 'ask' | 'auto' }
  jobUse?: string
  jobBots?: string[]
  gated?: boolean
  canToggle?: boolean
  server: string
  project?: boolean
  preferred: boolean
  revision: number
}
export type VaultSeed = { multiple?: boolean; value?: string; variable?: string; login?: boolean }
type Page = { mode: 'list' } | { mode: 'detail'; item: Entry } | { mode: 'form'; kind: Kind; item?: Entry }
type Bot = { id: string; name: string }
type Props = {
  bots: Bot[]
  approvals?: boolean
  csrf: string
  initial?: VaultSeed
  clearPaste?: () => void
  close: () => void
  enabled: boolean
  /** Shown as a page inside Settings, which keeps the title and the frame. */
  inline?: (busy: boolean) => void
}

// Run before the browser mutates the textarea or the draft book sees input.
export function vaultPaste(paste: string, prefix: string): VaultSeed | undefined {
  const raw = paste.trim()
  if (!raw) return
  const pair = /^(?:export\s+)?([A-Z_][A-Z0-9_]{1,95})\s*=\s*(.+)$/.exec(raw)
  if (pair) return { variable: pair[1], value: pair[2].replace(/^(['"])(.*)\1$/, '$2') }
  if (/^(?:export\s+)?[A-Z_][A-Z0-9_]{1,95}[ \t]*=/m.test(raw) && /[\r\n]/.test(raw)) return { value: paste }
  const named =
    /^(?:[\w.-]+[ _-])?(?:password|passwd|passcode|token|secret|api[ _-]?key|access[ _-]?token|client[ _-]?secret|authorization)\s*(?::|=|\bis\b)\s*(?:Bearer\s+)?(.+)$/i.exec(
      raw,
    )
  if (named) return { value: named[1], login: /^(?:password|passwd|passcode)\b/i.test(raw) }
  if (
    /(?:^|[^a-zA-Z0-9_-])[a-zA-Z0-9_-]{64}(?:$|[^a-zA-Z0-9_-])/.test(raw) ||
    /^(?:sk[-_]|gh[pousr]_|github_pat_|xox[baprs]-|AIza|AKIA|rgwh_)[\w.-]{10,}$/.test(raw) ||
    /(?:password|passcode|secret|token|api[ _-]?key|\/vault)\s*[:=]?\s*$/i.test(prefix)
  )
    return {
      value: raw.length === 64 ? raw : paste,
      login: /(?:password|passcode)\s*[:=]?\s*$/i.test(prefix),
    }
  if (
    /\b(?:password|token|secret|api[ _-]?key)\s*[:=]\s*\S+|\b(?:sk-|ghp_|github_pat_|Bearer\s+)\S{12,}|-----BEGIN [^-]*PRIVATE KEY-----/i.test(
      raw,
    )
  )
    return { value: paste }
}

const fields: Record<Kind, [string, string, string, number][]> = {
  login: [
    ['site', 'Website', 'example.com', 200],
    ['username', 'Username', 'Email or username', 180],
  ],
  contact: [
    ['name', 'Full name', 'Name', 120],
    ['email', 'Email', 'Email address', 180],
    ['phone', 'Phone', 'Phone number', 40],
    ['company', 'Company', 'Organization', 120],
    ['address', 'Address', 'Street, city and postal code', 300],
  ],
  payment: [
    ['method', 'Provider', 'Card brand or wallet', 40],
    ['last4', 'Last four', '1234', 4],
    ['email', 'Account', 'Wallet email', 180],
  ],
  env: [['variable', 'Variable', 'SERVICE_API_KEY', 96]],
}
if (__BRANDED__)
  for (const kind of ['login', 'env'] as const)
    fields[kind].push(['note', 'When to use', 'Optional. Your bots can read this', 160])
function subtitle(item: Entry) {
  const f = item.fields
  switch (item.kind) {
    case 'payment':
      return f.last4 ? '•••• ' + f.last4 : f.email
    case 'login':
      return f.username
    case 'contact':
      return f.name || f.email || f.phone || f.company || f.address
    case 'env':
      return f.variable !== item.label ? f.variable : ''
  }
}

function Badge({ item }: { item: Entry }) {
  const Icon = categories[item.kind].icon
  const letters =
    item.kind === 'login'
      ? (item.fields.site || item.label)
          .replace(/^https?:\/\/(www\.)?/i, '')
          .slice(0, 1)
          .toUpperCase()
      : ''
  return (
    <span aria-hidden className={'vt-icon vt-' + item.kind} data-tint={item.label.charCodeAt(0) % 5}>
      {letters || <Icon size={15} strokeWidth={1.6} />}
    </span>
  )
}

function Editor({
  bots,
  approvals,
  kind,
  item,
  initial,
  save,
  cancel,
  busy,
}: {
  kind: Kind
  item?: Entry
  initial?: VaultSeed
  save: (input: object) => void
  cancel: () => void
  busy: boolean
  approvals: boolean
  bots: Bot[]
}) {
  const [variable, setVariable] = useState(item?.fields.variable ?? initial?.variable ?? '')
  const [hetzner, connect] = useState(!!item?.server)
  // Only an unchanged key the server has classified as non-spending can opt out.
  const [replacing, replace] = useState(false)
  const canToggle = approvals && kind === 'env' && item?.canToggle === true &&
    item.fields.variable === variable && !replacing
  const canGrant = kind === 'env' && !!item?.jobUse && item.canToggle && item.fields.variable === variable &&
    !replacing && !hetzner && !initial?.value
  const [approval, approve] = useState<'ask' | 'auto'>()
  const credential = kind === 'env' || kind === 'login'
  const multiple = initial?.multiple || /[\r\n]/.test(initial?.value || '')
  const form = useRef<HTMLFormElement>(null)
  // A closing dialog leaves a moving copy of itself. The secret isn't in it.
  useLayoutEffect(() => {
    const secret = __BRANDED__ && form.current?.querySelector<HTMLInputElement>('input[type=password]')
    return () => {
      if (secret) secret.value = ''
    }
  }, [])
  return (
    <form
      ref={form}
      className="vt-form"
      autoComplete="off"
      onSubmit={(e) => {
        e.preventDefault()
        const form = new FormData(e.currentTarget)
        const read = (key: string) => String(form.get(key) ?? '').trim()
        const value = form.get('value')
        const siteName = read('site')
          .replace(/^https?:\/\//i, '')
          .split(/[/?#]/)[0]
        const label = read('label') || read('variable') || siteName || read('name') || read('method')
        save({
          action: 'save',
          kind,
          label,
          ...(item && { id: item.id, revision: item.revision }),
          ...(canGrant && !value && { jobBots: form.getAll('jobBot') }),
          project: form.has('project'),
          server: hetzner ? read('server') : '',
          fields: {
            // A note is kept where this form doesn't show it.
            ...(item?.fields.note && { note: item.fields.note }),
            ...Object.fromEntries(fields[kind].map(([k]) => [k, read(k)])),
            ...(canToggle && !value && approval && { approval }),
          },
          ...(credential && value ? { value } : {}),
        })
      }}
    >
      <fieldset disabled={busy}>
        <div className="vt-box vt-table">
          <label>
            <span>Entry name</span>
            <input
              name="label"
              maxLength={80}
              defaultValue={item?.label}
              required={kind === 'contact' || kind === 'payment'}
              placeholder={
                kind === 'env'
                  ? 'Optional display name'
                  : kind === 'login'
                    ? 'Defaults to website'
                    : 'Display name'
              }
            />
          </label>
          {fields[kind].map(([key, title, hint, max]) => (
            <label key={key}>
              <span>{title}</span>
              <input
                name={key}
                onChange={key === 'variable' ? (e) => setVariable(e.target.value) : undefined}
                aria-label={title}
                placeholder={hint}
                maxLength={max}
                autoCapitalize="none"
                spellCheck={false}
                type={key === 'email' ? 'email' : 'text'}
                inputMode={key === 'last4' ? 'numeric' : key === 'phone' ? 'tel' : undefined}
                pattern={
                  key === 'last4' ? '[0-9]{4}' : key === 'variable' ? '[A-Za-z_][A-Za-z0-9_]*' : undefined
                }
                required={
                  key === 'username' ||
                  key === 'method' ||
                  (key === 'variable' && (!item || !!item.fields.variable))
                }
                defaultValue={item?.fields[key] ?? (key === 'variable' ? initial?.variable : '')}
              />
            </label>
          ))}
          {credential && (
            <label>
              <span>{kind === 'login' ? 'Password' : 'Value'}</span>
              <input
                type="password"
                name="value"
                onChange={(event) => replace(!!event.currentTarget.value)}
                autoComplete="new-password"
                aria-label={kind === 'login' ? 'Password' : 'API key or password'}
                defaultValue={multiple ? '' : initial?.value}
                required={!item}
                maxLength={8192}
                placeholder={item ? 'Leave blank to keep current value' : 'Paste here'}
              />
            </label>
          )}
        </div>
        {multiple && <p role="alert">Paste one value at a time. The original text stayed out of chat.</p>}
        {kind === 'env' && (
          <>
            {approvals && (
              <>
                {canToggle && (
                  <label className="vt-check">
                    <input
                      type="checkbox"
                      checked={approval ? approval === 'ask' : (item.gated ?? item.fields.approval === 'ask')}
                      onChange={(event) => approve(event.target.checked ? 'ask' : 'auto')}
                      aria-describedby="vt-approval-help"
                    />{' '}
                    Ask me before a bot uses this key
                  </label>
                )}
                <p className="vt-help" id="vt-approval-help">Spending always needs your approval.</p>
              </>
            )}
            {canGrant && item ? (
              <details className="vt-private">
                <summary>Private jobs ({item.jobBots?.length ?? 0} saved)</summary>
                <p className="vt-help">{item.jobUse}</p>
                <p className="vt-help">Select only bots you trust. Clear a box and save to stop future runs.</p>
                {bots.map(bot => (
                  <label className="vt-check" key={bot.id}>
                    <input type="checkbox" name="jobBot" value={bot.id} defaultChecked={item.jobBots?.includes(bot.id)} />
                    <bdi>{bot.name}</bdi> <small>· {bot.id.slice(0, 8)}</small>
                  </label>
                ))}
              </details>
            ) : item?.jobBots?.length ? (
              <p className="vt-help">Changing this key or its use clears private job access. Edit again to allow bots.</p>
            ) : null}
            {variable === 'COMPOSIO_API_KEY' ? (
              <label className="vt-check">
                <input type="checkbox" name="project" defaultChecked={!!item?.project} /> Connect all Composio
                profiles. All bots can check account status.
              </label>
            ) : (
              <label className="vt-check">
                <input type="checkbox" checked={hetzner} onChange={(e) => connect(e.target.checked)} />{' '}
                Connect Hetzner server status
              </label>
            )}
            {hetzner && (
              <label className="vt-box vt-server">
                <span>Hetzner server ID</span>
                <input
                  name="server"
                  required
                  inputMode="numeric"
                  pattern="[1-9][0-9]{0,14}"
                  placeholder="Numeric ID"
                  defaultValue={item?.server}
                />
              </label>
            )}
          </>
        )}
        <p className="vt-help">
          {kind === 'payment'
            ? 'Enter the last four digits or a wallet email. This saves a reference only and cannot authorize purchases.'
            : hetzner
              ? 'Use a Read token. Saving verifies the server with Hetzner. All agents can check its status.'
              : kind === 'env'
                ? 'All agents can see the entry and variable names' +
                  (__BRANDED__ ? ', and when to use it' : '') +
                  '. Values stay encrypted and are never added to model environments.'
                : 'All agents can see the entry name' +
                  (__BRANDED__ && kind === 'login' ? ' and when to use it' : '') +
                  '. Account and contact details stay out of prompts.'}
        </p>
        <div className="vt-actions">
          <button type="button" onClick={cancel}>
            Cancel
          </button>
          <button className="vt-primary" type="submit">
            {busy ? 'Saving…' : item ? 'Save changes' : 'Save to vault'}
          </button>
        </div>
      </fieldset>
    </form>
  )
}

export function SharedVault({ bots, approvals = false, csrf, initial, clearPaste, close, enabled, inline }: Props) {
  const [rows, setRows] = useState<Entry[]>([])
  const [tab, select] = useState<Kind | 'all'>('all')
  const [page, setPage] = useState<Page>(
    initial?.value ? { mode: 'form', kind: initial.login ? 'login' : 'env' } : { mode: 'list' },
  )
  const [query, search] = useState<string | null>(null)
  const [busy, lock] = useState(false)
  const [loading, wait] = useState(enabled)
  const [error, warn] = useState('')
  const [notice, notify] = useState('')
  const [confirm, remove] = useState(false)
  const searchInput = useRef<HTMLInputElement>(null)
  const active = useRef<AbortController | null>(null)
  const body = useRef<HTMLDivElement>(null)
  const tabs = useRef<HTMLDivElement>(null)
  // The branded Vault keeps its list, with an entry or a form in a dialog above it.
  const above = __BRANDED__ && !initial?.value && page.mode !== 'list'
  const listing = above || page.mode === 'list'
  const heading = useRef<HTMLHeadingElement>(null)
  const searching = query !== null
  useEffect(() => {
    if (!enabled) return
    const controller = new AbortController()
    active.current = controller
    request<Entry[]>('/api/vault', { action: 'list' }, csrf, controller.signal)
      .then((entries) => {
        if (controller.signal.aborted) return
        setRows(entries)
        if (__BRANDED__) {
          rememberVault(entries)
          const id = wantedEntry()
          if (entries.some((e) => e.id === id)) find(id)
        }
        const existing =
          initial?.variable && entries.find((e) => e.kind === 'env' && e.fields.variable === initial.variable)
        if (existing && initial?.value && !initial.multiple) {
          setPage({ mode: 'form', kind: 'env', item: existing })
          warn('Already saved. Review before replacing the existing value.')
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) warn('Could not open the vault. Check access and reopen it.')
      })
      .finally(() => {
        if (!controller.signal.aborted) wait(false)
      })
    return () => active.current?.abort()
  }, [csrf, enabled])
  useEffect(() => inline?.(busy), [inline, busy])
  useEffect(() => {
    if (searching && listing) searchInput.current?.focus()
  }, [searching, listing])
  useEffect(() => {
    const chosen = tabs.current?.querySelector<HTMLElement>('[aria-pressed=true]')
    // Scrolling to it would move the whole page while a sheet slides up.
    if (__BRANDED__ && chosen)
      tabs.current!.scrollLeft = chosen.offsetLeft - (tabs.current!.clientWidth - chosen.offsetWidth) / 2
    else chosen?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    if (body.current) body.current.scrollTop = 0
  }, [tab, listing, query])
  // Opened from its name in a chat: start at that entry.
  const [found, find] = useState('')
  useEffect(() => {
    const row = found && body.current?.querySelector<HTMLElement>('.vt-found')
    if (!row) return
    row.focus({ preventScroll: true })
    let area = row.parentElement
    while (area && (area.scrollHeight <= area.clientHeight || !/auto|scroll/.test(getComputedStyle(area).overflowY)))
      area = area.closest('.rp-popup') === area ? null : area.parentElement
    const [at, view] = [row, area].map((el) => el?.getBoundingClientRect())
    if (area && at && view) area.scrollTop += at.top + at.height / 2 - view.top - view.height / 2
  }, [found])
  // One page of the dialog replaces another. Keep the focus inside it.
  const step = page.mode + (page.mode === 'form' ? '' : confirm)
  useEffect(() => {
    if (!above) return
    const timer = setTimeout(() => {
      const popup = heading.current?.closest('[role="dialog"]')
      if (!popup?.contains(document.activeElement)) heading.current?.focus({ preventScroll: true })
    }, 50)
    return () => clearTimeout(timer)
  }, [above, step])
  function navigate(next: Page) {
    if (busy) return
    setPage(next)
    warn('')
    notify('')
    remove(false)
  }
  function back() {
    if (initial?.value) return close()
    if (page.mode === 'form' && page.item) navigate({ mode: 'detail', item: page.item })
    else navigate({ mode: 'list' })
  }
  async function change(input: object, message: string, category?: Kind) {
    if (busy || loading) return
    active.current?.abort()
    const controller = new AbortController()
    active.current = controller
    lock(true)
    warn('')
    notify('')
    try {
      const entries = await request<Entry[]>('/api/vault', input, csrf, controller.signal)
      if (controller.signal.aborted) return
      setRows(entries)
      if (__BRANDED__) rememberVault(entries)
      setPage({ mode: 'list' })
      remove(false)
      const addedJobKey = category === 'env' && entries.some(entry =>
        entry.jobUse && !rows.some(old => old.id === entry.id))
      notify(addedJobKey ? 'Saved. Edit this key to allow private jobs for specific bots.' : message)
      if (category) {
        select(category)
        search(null)
      }
      if (initial?.value) clearPaste?.()
    } catch (e) {
      if (!controller.signal.aborted) warn(failure(e))
    } finally {
      if (!controller.signal.aborted) lock(false)
    }
  }
  const payments = rows.filter((r) => r.kind === 'payment')
  const filtered = rows.filter((r) =>
    [r.label, ...Object.values(r.fields)].some((v) =>
      v.toLowerCase().includes(query?.trim().toLowerCase() || ''),
    ),
  )
  const count = (kind: Kind | 'all') =>
    kind === 'all' ? filtered.length : filtered.filter((r) => r.kind === kind).length
  const visible = filtered
    .filter((r) => tab === 'all' || r.kind === tab)
    .sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true, sensitivity: 'base' }))
  const title =
    page.mode === 'list'
      ? 'Vault'
      : page.mode === 'form'
        ? (page.item ? 'Edit ' : 'Add ') + categories[page.kind].single.toLowerCase()
        : page.item.label
  const item = page.mode === 'detail' ? page.item : null
  const Heading = inline ? 'h3' : Dialog.Title
  const form = page.mode === 'form' && (
    <Editor
      bots={bots}
      approvals={approvals}
      key={page.item?.id ?? 'new'}
      busy={busy || loading}
      initial={initial}
      kind={page.kind}
      item={page.item}
      save={(input) =>
        void change(
          input,
          page.item ? 'Changes saved.' : 'Saved for all agents. No chat message was created.',
          page.kind,
        )
      }
      cancel={back}
    />
  )
  const detail = item && (
    <>
      <dl className="vt-box vt-table">
        {fields[item.kind].map(([key, title]) =>
          item.fields[key] && !(__BRANDED__ && key === 'note') ? (
            <div key={key}>
              <dt>{title}</dt>
              <dd className={item.kind === 'env' ? 'vt-mono' : ''}>{item.fields[key]}</dd>
            </div>
          ) : null,
        )}
        {__BRANDED__ && (
          <div>
            <dt>Label</dt>
            <dd>{item.label}</dd>
          </div>
        )}
        {(item.kind === 'env' || item.kind === 'login') && (
          <div>
            <dt>{item.kind === 'env' ? 'Value' : 'Password'}</dt>
            {/* Always as many dots. The app doesn't know the length either. */}
            <dd className="vt-mask" aria-label="Hidden">
              {'•'.repeat(__BRANDED__ ? 14 : 12)}
            </dd>
          </div>
        )}
        {__BRANDED__ && item.fields.note && (
          <div>
            <dt>Hints</dt>
            <dd>{item.fields.note}</dd>
          </div>
        )}
        {item.server && (
          <div>
            <dt>Hetzner status</dt>
            <dd>Server {item.server}</dd>
          </div>
        )}
      </dl>
      {confirm && (
        <p className="vt-help">Remove this entry for all agents? This cannot be undone.</p>
      )}
      <div className="vt-actions">
        <button
          disabled={busy}
          className={confirm ? 'vt-remove vt-confirm' : 'vt-remove'}
          onClick={() =>
            confirm
              ? void change(
                  { action: 'remove', id: item.id, revision: item.revision },
                  'Entry removed.',
                )
              : remove(true)
          }
        >
          {confirm ? 'Confirm removal' : 'Remove'}
        </button>
        {confirm ? (
          <button disabled={busy} onClick={() => remove(false)}>
            Cancel
          </button>
        ) : (
          <>
            <button onClick={() => navigate({ mode: 'form', kind: item.kind, item })}>
              Edit
            </button>
            <button className="vt-primary" onClick={back}>
              Done
            </button>
          </>
        )}
      </div>
    </>
  )
  const content = (
    <div className={'vt ' + (listing ? 'vt-listing' : 'vt-compact') + (inline ? ' vt-inline' : '')}>
      <Heading className="vt-heading">
        {item && !above && <Badge item={item} />}
        <span>{above ? 'Vault' : title}</span>
      </Heading>
      {!enabled ? (
        <p role="alert">
          Vault unavailable. Your paste stayed out of chat. Unlock Keychain and restart RGOS or configure
          the worker’s vault key.
        </p>
      ) : (
        <>
          {listing && (
            <>
              <div className="vt-tools">
                <div ref={tabs} className="vt-tabs" role="group" aria-label="Vault categories">
                  {(['all', ...kinds] as const).map((k) => (
                    <button
                      key={k}
                      aria-pressed={tab === k}
                      onClick={() => {
                        select(k)
                        notify('')
                      }}
                    >
                      {k === 'all' ? 'All' : categories[k].title} <span>{count(k)}</span>
                    </button>
                  ))}
                </div>
                <button
                  aria-label={searching ? 'Close search' : 'Search vault'}
                  className="vt-search"
                  onClick={() => search(searching ? null : '')}
                >
                  {searching ? <X size={15} /> : <Search size={15} />}
                </button>
                <Popup
                  variant="vt-menu"
                  label="Add item"
                  side="bottom"
                  className="vt-add vt-primary"
                  button={
                    <>
                      {__BRANDED__ ? <><Plus size={20} /><span>Add item</span></> : 'Add item'}{' '}
                      <ChevronDown size={14} />
                    </>
                  }
                >
                  {kinds.map((k) => {
                    const Icon = categories[k].icon
                    return (
                      <Menu.Item key={k} onClick={() => navigate({ mode: 'form', kind: k })}>
                        <Icon />
                        {categories[k].single}
                      </Menu.Item>
                    )
                  })}
                </Popup>
              </div>
              {searching && (
                <input
                  className="vt-find"
                  ref={searchInput}
                  type="search"
                  placeholder="Search vault"
                  aria-label="Search vault"
                  value={query}
                  onChange={(e) => search(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      e.stopPropagation()
                      search(null)
                    }
                  }}
                />
              )}
            </>
          )}
          {notice && (
            <p className="vt-note" role="status">
              {notice}
            </p>
          )}
          {error && !above && <p role="alert">{error}</p>}
          <div className="vt-body" ref={body}>
            {listing && (
              <>
                {inline && !loading && !above && !initial && (
                  <VaultImport key={csrf} csrf={csrf} rows={rows} bots={bots} changed={entries => {
                    setRows(entries)
                    if (__BRANDED__) rememberVault(entries)
                  }} />
                )}
                {tab === 'payment' && (
                  <div className="vt-box vt-default">
                    <div>
                      Default payment method<p>For reference only. You approve every purchase.</p>
                    </div>
                    <select
                      aria-label="Default payment method"
                      value={payments.find((r) => r.preferred)?.id || ''}
                      disabled={!payments.length || busy}
                      onChange={(e) => {
                        const id = e.target.value
                        void change(
                          { action: 'default', id, revision: payments.find((r) => r.id === id)?.revision },
                          'Payment preference saved.',
                        )
                      }}
                    >
                      <option value="">Choose a payment method</option>
                      {payments.map((r) => (
                        <option value={r.id} key={r.id}>
                          {r.label} · {subtitle(r)}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
                {loading ? (
                  <p role="status">Opening vault…</p>
                ) : visible.length ? (
                  <div className="vt-box vt-items">
                    {tab === 'payment' && <div className="vt-saved">Saved</div>}
                    {visible.map((r) => (
                      <button key={r.id} className={r.id === found ? 'vt-found' : undefined} onClick={() => navigate({ mode: 'detail', item: r })}>
                        <Badge item={r} />
                        <span className="vt-copy">
                          <span>{r.label}</span>
                          {subtitle(r) && (
                            <small className={r.kind === 'env' ? 'vt-mono' : ''}>{subtitle(r)}</small>
                          )}
                        </span>
                        {r.preferred && <small>Default</small>}
                        <ChevronRight size={16} strokeWidth={1.5} />
                      </button>
                    ))}
                  </div>
                ) : (
                  !error && (
                    <div className="vt-box vt-empty">
                      <Key aria-hidden="true" size={26} strokeWidth={1.4} />
                      <strong>
                        {query
                          ? 'No matches'
                          : tab === 'all'
                            ? 'Your vault is empty'
                            : 'No ' + categories[tab].title.toLowerCase() + ' yet'}
                      </strong>
                      <p>
                        {query
                          ? 'Try another name or category.'
                          : 'Choose Add item to save an entry for all agents.'}
                      </p>
                    </div>
                  )
                )}
              </>
            )}
            {!above && form}
            {!above && detail}
          </div>
        </>
      )}
    </div>
  )
  const dialog = above && (
    <Modal
      first={() => heading.current}
      leave={(how) => {
        const typed = [...(heading.current?.closest('.vt')?.querySelectorAll('input') ?? [])].some(
          (el) => el.value !== el.defaultValue || el.checked !== el.defaultChecked,
        )
        // A stray click beside the form must not lose what was typed.
        if (!busy && !(typed && how === 'outside')) navigate({ mode: 'list' })
      }}
    >
      <div className="vt vt-compact">
        <Dialog.Title className="vt-heading" ref={heading} tabIndex={-1}>
          {item && <Badge item={item} />}
          <span>{title}</span>
        </Dialog.Title>
        {error && <p role="alert">{error}</p>}
        <div className="vt-body">
          {form}
          {detail}
        </div>
      </div>
    </Modal>
  )
  return inline ? (
    <>
      {content}
      {dialog}
    </>
  ) : (
    <Frame locked={busy} close={close}>
      {content}
      {dialog}
    </Frame>
  )
}
