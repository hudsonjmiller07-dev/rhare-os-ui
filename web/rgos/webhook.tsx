import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Check, ChevronLeft, Copy, Eye, EyeOff, KeyRound, Pencil, Webhook } from 'lucide-react'
import { type Action, type Bot, type Routine, failure, names, request } from './client'
import { Panel } from './panels'
import { usePreferences } from './preferences'
import './webhook.css'

type Props = {
  bot: Bot
  threadId: string
  current?: Routine
  action: Action
  csrf: string
  paired: boolean
  close: () => void
  open: (id?: string) => void
  history: ReactNode
}
const eventName = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,63}$/

function WebhookForm({ current, bot, threadId, action, close, open, paired }: Props) {
  const [version] = useState(current?.revision)
  const [requestId] = useState(() => crypto.randomUUID())
  const [title, name] = useState(current?.title ?? '')
  const [event, match] = useState(current?.webhook?.event ?? '')
  const [prompt, write] = useState(current?.prompt ?? '')
  const [confirmed, confirm] = useState('')
  const [busy, wait] = useState(false)
  const [error, report] = useState('')
  const prefs = usePreferences()
  const changed = current?.revision !== version
  const validEvent = eventName.test(event)
  const valid = !changed && !!title.trim() && !!prompt.trim() && validEvent
  const consent = JSON.stringify([threadId, bot.id, bot.name, bot.order, title, event, prompt, version])
  const mounted = useRef(false)
  useLayoutEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  async function save() {
    if (!valid || busy || confirmed !== consent) return
    wait(true)
    report('')
    try {
      const saved = await action({
        type: 'saveWebhook',
        requestId,
        threadId,
        ...(current && { id: current.id, revision: version }),
        event,
        title: title.trim(),
        prompt: prompt.trim(),
        models: bot.order,
        confirmed: true,
      })
      if (!saved.id) throw Error('Check Routines before trying to save again.')
      if (mounted.current) open(saved.id)
    } catch (error) {
      report(
        error instanceof TypeError || (error instanceof Error && error.name === 'TimeoutError')
          ? 'No confirmation received. Retry here or check Routines.'
          : failure(error),
      )
      wait(false)
    }
  }
  return (
    <Panel title={current ? 'Edit webhook' : 'New webhook'} close={close} locked={busy}>
      <form
        className="rp-form routine-editor wh-panel"
        onSubmit={(e) => {
          e.preventDefault()
          void save()
        }}
      >
        <button className="routine-back" disabled={busy} type="button" onClick={() => open()}>
          <ChevronLeft size={16} /> Routines
        </button>
        <fieldset
          className="rp-field"
          disabled={busy || changed}
          onChange={() => {
            confirm('')
            report('')
          }}
        >
          <label>
            <span className="rp-label">Name</span>
            <input
              required
              className="rp-input"
              autoComplete="off"
              maxLength={80}
              value={title}
              onChange={(e) => name(e.target.value)}
              placeholder="New order summary"
            />
          </label>
          <div>
            <label>
              <span className="rp-label">Event name</span>
              <input
                required
                className="rp-input"
                maxLength={64}
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                value={event}
                onChange={(e) => match(e.target.value)}
                placeholder="order.created"
                aria-invalid={!!event && !validEvent}
                aria-describedby="wh-event-hint"
              />
            </label>
            <p id="wh-event-hint" className="rp-note">
              {event && !validEvent
                ? 'Start with a letter or number. Use only A–Z, a–z, 0–9 and . _ : -'
                : 'Must match the sender’s event exactly, including capitalization.'}
            </p>
          </div>
          <label>
            <span className="rp-label">Instructions</span>
            <textarea
              className="rp-input"
              required
              maxLength={4000}
              rows={3}
              value={prompt}
              spellCheck={prefs.spellcheck}
              onChange={(e) => write(e.target.value)}
              placeholder="Summarize the order and flag missing details."
            />
          </label>
        </fieldset>
        <div>
          <div className="rp-card">
            <label className="rp-row routine-consent">
              <input
                type="checkbox"
                checked={confirmed === consent}
                disabled={!valid || busy}
                onChange={(e) => confirm(e.target.checked ? consent : '')}
              />
              <span className="rp-grow">
                Approve incoming events for {bot.name}
                <span className="rp-detail">
                  Uses your subscriptions · {bot.order.map((id) => names[id]).join(' → ')}
                </span>
                <span className="rp-detail">Up to 1 run per minute and 24 in any 24 hours.</span>
              </span>
            </label>
          </div>
          <p className="rp-note">
            The approved models receive event text in the background. Results appear in chat. The bot treats it as untrusted
            data. No memory, tools or external actions. Runs are excluded from recall.
          </p>
          <p className="rp-note">
            {current?.webhook?.configured
              ? 'Your existing key stays valid.'
              : paired
                ? 'Create the key on your Mac after saving.'
                : 'Create a key after saving to start receiving events.'}
            {current?.paused && ' This webhook stays paused.'}
          </p>
        </div>
        <div className="rp-submit">
          {changed ? (
            <div role="alert">This webhook changed. Reopen it before saving.</div>
          ) : (
            error && <div role="alert">{error}</div>
          )}
          <button type="submit" disabled={!valid || busy || confirmed !== consent}>
            {busy ? 'Saving…' : 'Save webhook'}
          </button>
        </div>
      </form>
    </Panel>
  )
}

function CopyField({ label, value, masked = false }: { label: string; value: string; masked?: boolean }) {
  const [notice, notify] = useState<'copied' | 'failed'>()
  const copyLabel = 'Copy ' + label[0].toLowerCase() + label.slice(1)
  const field = useRef<HTMLInputElement>(null)
  return (
    <div className="wh-field">
      <label>
        <span className="rp-label">{label}</span>
        <input
          className="rp-input"
          ref={field}
          readOnly
          autoComplete="off"
          spellCheck={false}
          value={masked ? '••••••••••••••••' : value}
          onFocus={(e) => e.target.select()}
        />
      </label>
      <button
        type="button"
        className="icon"
        aria-label={copyLabel}
        title={copyLabel}
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(value)
            notify('copied')
          } catch {
            if (!masked) {
              field.current?.focus()
              field.current?.select()
            }
            notify('failed')
          }
        }}
      >
        {notice === 'copied' ? <Check size={16} /> : <Copy size={16} />}
      </button>
      {notice && (
        <p className="rp-note" role="status">
          {notice === 'copied'
            ? label + ' copied.'
            : masked
              ? 'Show the key and copy manually.'
              : 'Copy the selected text manually.'}
        </p>
      )}
    </div>
  )
}

type Grant = { key: string; revision: number }
type Review = { kind: 'key' | 'remove'; revision: number }

function Details({
  current: r,
  open,
  paired,
  close,
  action,
  csrf,
  history,
  edit,
}: Props & { current: Routine; edit: () => void }) {
  const [review, confirm] = useState<Review>()
  const [busy, wait] = useState(false)
  const [error, report] = useState('')
  const [grant, setGrant] = useState<Grant>()
  const [visible, show] = useState(false)
  const key = grant && grant.revision >= (r.revision ?? Infinity) && !paired ? grant.key : undefined
  const configured = !!key || !!r.webhook?.configured
  const revision = key ? grant?.revision : r.revision
  const replaced = !!review && review.revision !== revision && !busy
  const secretPanel = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (key) secretPanel.current?.scrollIntoView({ block: 'nearest' })
  }, [key])
  const removal = review?.kind === 'remove'
  const mounted = useRef(false)
  useLayoutEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  function begin(kind: Review['kind']) {
    if (revision === undefined || busy) return
    report('')
    confirm({ kind, revision })
  }
  async function approve() {
    if (busy || !review || replaced || (!removal && paired)) return
    wait(true)
    report('')
    try {
      const data = { id: r.id, revision: review.revision, confirmed: true }
      if (removal) {
        await action({ type: 'removeWebhook', ...data })
        if (mounted.current) open()
      } else {
        // Only this response contains the key. Neither snapshots nor saved
        // drafts carry it. A new session or leaving this panel unmounts it.
        const result = await request<Grant>('/api/routines/key', data, csrf, AbortSignal.timeout(20000))
        if (!result.key || !Number.isSafeInteger(result.revision))
          throw Error('No key received. Reopen the webhook to check its status.')
        show(false)
        setGrant(result)
        confirm(undefined)
      }
    } catch (error) {
      if (!removal) setGrant(undefined)
      report(
        error instanceof TypeError || (error instanceof Error && error.name === 'TimeoutError')
          ? 'Could not confirm the change. Check the webhook before trying again.'
          : failure(error),
      )
    } finally {
      wait(false)
    }
  }
  return (
    <Panel title="Webhook" close={close} locked={busy}>
      <div className="rp-form wh-panel">
        <button type="button" className="routine-back" onClick={() => open()} disabled={busy}>
          <ChevronLeft size={16} /> Routines
        </button>
        <div className="rp-card">
          <button
            className="rp-row"
            type="button"
            aria-label="Edit webhook"
            onClick={edit}
            disabled={busy || !!review}
          >
            <Webhook size={19} />
            <span className="rp-grow">
              <b>{r.title}</b>
              <span className="rp-detail">
                {r.webhook?.event} · {r.paused ? 'Paused' : configured ? 'Waiting for events' : 'Needs key'}
              </span>
            </span>
            <Pencil size={15} />
          </button>
        </div>
        {paired ? (
          <p className="rp-detail">
            Manage the webhook URL and key on your Mac. The phone pairing address can’t receive events.
          </p>
        ) : (
          <>
            <div>
              <CopyField label="Webhook URL" value={location.origin + '/api/hooks/' + r.id} />
              <p className="rp-note">
                {location.protocol === 'http:'
                  ? 'Only apps on this computer can reach this address. Never forward the local server.'
                  : 'Senders need network access to this private HTTPS address.'}
              </p>
            </div>
            {key && (
              <div className="rp-card wh-secret" ref={secretPanel} key={grant?.revision}>
                <b role="status">Save your key now</b>
                <p className="rp-detail">
                  Store it in your password manager. You can’t see it again after you leave.
                </p>
                <CopyField label="Webhook key" value={key} masked={!visible} />
                <CopyField label="Authorization header" value={'Bearer ' + key} masked={!visible} />
                <button type="button" className="pill" onClick={() => show(!visible)}>
                  {visible ? <EyeOff size={15} /> : <Eye size={15} />}
                  {visible ? 'Hide key' : 'Show key'}
                </button>
              </div>
            )}
            {!review && (
              <div>
                <button
                  className={configured ? 'pill' : 'pill primary'}
                  type="button"
                  onClick={() => begin('key')}
                  disabled={busy}
                >
                  <KeyRound size={16} />
                  {configured ? 'Replace key' : 'Create key'}
                </button>
                {configured && !key && (
                  <p className="rp-note">A key was issued. Replace it if you lost it.</p>
                )}
                {r.paused && <p className="rp-note">Resume in Routines when you’re ready.</p>}
              </div>
            )}
          </>
        )}
        {review && (
          <div className="rp-card wh-review">
            <b>{removal ? 'Remove this webhook?' : configured ? 'Replace this key?' : 'Create a key?'}</b>
            <p className="rp-detail">
              {removal
                ? 'The key stops working and this routine is removed. Past messages stay in chat.'
                : 'Anyone with this key can submit matching events and use your subscription allowance.'}
              {!removal && configured && ' The current key will stop working immediately.'}
              {!removal && r.paused && ' This webhook stays paused.'}
            </p>
            {(replaced || error) && (
              <p role="alert">
                {replaced ? 'This webhook changed. Review its latest settings first.' : error}
              </p>
            )}
            <div>
              <button
                type="button"
                className="pill"
                disabled={busy}
                onClick={() => {
                  confirm(undefined)
                  report('')
                }}
              >
                Cancel
              </button>
              <button
                type="button"
                className={removal ? 'pill danger' : 'pill primary'}
                disabled={busy || replaced}
                onClick={approve}
              >
                {busy
                  ? 'Working…'
                  : removal
                    ? 'Confirm removal'
                    : configured
                      ? 'Confirm replacement'
                      : 'Confirm creation'}
              </button>
            </div>
          </div>
        )}
        {!paired && (
          <details className="wh-example">
            <summary>Example request</summary>
            <p className="rp-detail">
              POST JSON to the webhook URL. Set Content-Type to application/json and Authorization to Bearer
              followed by a space and your key.
            </p>
            <pre>
              {JSON.stringify(
                { id: 'order-123', event: r.webhook?.event, text: 'An order is ready for review.' },
                null,
                2,
              )}
            </pre>
            <p className="rp-detail">
              Use a unique ID for each event. Reuse it on retries. Match the event name exactly. Limit text to
              4,000 characters and leave out credentials.
            </p>
          </details>
        )}
        {!paired && (
          <details className="wh-example">
            <summary>Composio events</summary>
            <p className="rp-detail">
              Match the event name to the exact trigger slug in Composio. Set up the signed receiver on your
              host and select the fields this bot can read. Keep your webhook URL and key private.
            </p>
          </details>
        )}
        {!review && (
          <>
            <div>{history}</div>
            <button type="button" className="pill danger" onClick={() => begin('remove')} disabled={busy}>
              Remove webhook
            </button>
          </>
        )}
      </div>
    </Panel>
  )
}

export function WebhookRoutine(props: Props) {
  const [editing, edit] = useState(false)
  const { current } = props
  return current && !editing ? (
    <Details {...props} current={current} edit={() => edit(true)} />
  ) : (
    <WebhookForm
      {...props}
      open={(id) => {
        edit(false)
        props.open(id)
      }}
    />
  )
}
