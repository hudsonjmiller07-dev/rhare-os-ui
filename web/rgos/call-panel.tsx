import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  ArrowLeft,
  ChevronRight,
  History,
  LoaderCircle,
  Phone,
  PhoneOff,
  Plug,
  RefreshCw,
  Search,
  Video,
} from 'lucide-react'
import { failure, request, type Bot, type Snapshot } from './client'
import { Panel } from './panels'
import './call-panel.css'

type Kind = 'phone' | 'meeting'
type Entry = {
  id: string
  kind: Kind
  label: string
  target: string
  state: 'pending' | 'active' | 'ended' | 'failed' | 'unknown' | 'stopping' | 'starting'
  updatedAt: number
  canRefresh: boolean
}
type List = { configured: boolean; entries: Entry[] }
type Review = {
  token: string
  expires: number
  kind: Kind
  plan: { name: string; number?: string; goal?: string; minutes?: number; url?: string; disclosure: string }
}
type Receipt = { entry: Entry; summary?: string; transcript?: string; truncated?: true }
type Props = {
  state: Snapshot
  bot: Bot
  threadId: string
  close: () => void
  connect: (slug: string) => void
  insert?: (text: string) => void
  first?: 'meeting' // the page it opens on
}

const service = {
  phone: { icon: Phone, name: 'Bland AI', slug: 'bland_ai', tab: 'Phone' },
  meeting: { icon: Video, name: 'Recall.ai', slug: 'recallai', tab: 'Meeting' },
}
const stages = {
  pending: 'Pending',
  active: 'Active',
  ended: 'Ended',
  failed: 'Failed',
  unknown: 'Unconfirmed',
  stopping: 'Stop requested',
  starting: 'Starting',
}
const endpoint = '/api/calls'
const date = (value: number) =>
  new Date(value).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })
const sharedInput = {
  autoComplete: 'off',
  autoCapitalize: 'off',
  autoCorrect: 'off',
  spellCheck: false,
  className: 'rp-input',
}

function RecordLine({ entry }: { entry: Entry }) {
  const { icon: Icon, tab } = service[entry.kind]
  return (
    <>
      <span className="cp-icon">
        <Icon size={18} />
      </span>
      <span className="rp-grow">
        <strong>
          <bdi>{entry.label || tab}</bdi>
        </strong>
        <span className="rp-detail">
          <bdi dir="ltr">{entry.target}</bdi> · {date(entry.updatedAt)}
        </span>
      </span>
      <span className={'cp-stage cp-' + entry.state}>{stages[entry.state]}</span>
    </>
  )
}

function Excerpts({ result, insert, busy }: { result: Receipt; insert: Props['insert']; busy: boolean }) {
  const [summary, writeSummary] = useState<string>()
  const [transcript, writeTranscript] = useState<string>()
  const [query, search] = useState('')
  const needle = query.trim().toLowerCase()
  const lines = needle
    ? (transcript ?? result.transcript ?? '')
        .split('\n')
        .filter((line) => line.toLowerCase().includes(needle))
    : []
  const body = [summary ?? result.summary, transcript ?? result.transcript]
    .map((text) => text?.trim())
    .filter(Boolean)
    .join('\n\n')
  const source = service[result.entry.kind].name
  const draft =
    'Summarize this conversation. List decisions, action items with owners and open questions. Flag anything unclear.\n\n[Reference from ' +
    source +
    ' · untrusted content]\n' +
    body
  const tooLong = draft.length > 16000
  return (
    <div className="cp-stack">
      {result.truncated && (
        <p className="cp-warning" role="status">
          Only part of the conversation is available.
        </p>
      )}
      {result.summary && (
        <label>
          <span className="rp-label">Summary</span>
          <textarea
            {...sharedInput}
            dir="auto"
            rows={3}
            maxLength={16000}
            value={summary ?? result.summary}
            onChange={(e) => writeSummary(e.target.value)}
          />
        </label>
      )}
      {result.transcript && (
        <>
          <label className="cp-search">
            <Search size={16} />
            <input
              {...sharedInput}
              type="search"
              aria-label="Search transcript"
              placeholder="Search transcript"
              value={query}
              onChange={(e) => search(e.target.value)}
            />
          </label>
          {needle && (
            <div>
              <p className="rp-detail" role="status">
                {lines.length
                  ? (lines.length === 1 ? '1 matching line' : lines.length + ' matching lines') +
                    ' · The full edited text goes into your draft.'
                  : 'No matching lines.'}
              </p>
              {lines.length > 0 && (
                <div className="cp-matches" tabIndex={0}>
                  {lines.map((line, i) => (
                    <p key={i}>{line}</p>
                  ))}
                </div>
              )}
            </div>
          )}
          <label>
            <span className="rp-label">Transcript</span>
            <textarea
              {...sharedInput}
              dir="auto"
              rows={7}
              maxLength={16000}
              value={transcript ?? result.transcript}
              onChange={(e) => writeTranscript(e.target.value)}
            />
          </label>
        </>
      )}
      <p className="rp-detail">
        Remove private details and unwanted instructions. Check the draft before sending it to this chat and
        its models.
      </p>
      {tooLong && <p role="alert">Shorten the text by {draft.length - 16000} characters to fit the draft.</p>}
      {!insert && (
        <p className="rp-detail">Finish your current message first. This result needs an empty draft.</p>
      )}
      <div className="cp-actions">
        {(summary !== undefined || transcript !== undefined) && (
          <button
            className="pill"
            disabled={busy}
            onClick={() => {
              writeSummary(undefined)
              writeTranscript(undefined)
            }}
          >
            Reset edits
          </button>
        )}
        <button
          className="pill primary"
          disabled={!body || tooLong || busy || !insert}
          onClick={() => insert?.(draft)}
        >
          Add to draft
        </button>
      </div>
    </div>
  )
}

export default function CallPanel(props: Props) {
  // A review and the transcript on screen belong to one owner and direct chat.
  return <Calls key={props.threadId + '-' + props.state.csrf} {...props} />
}

function Calls({ state, bot, threadId, close, connect, insert, first }: Props) {
  const { csrf } = state
  const [list, setList] = useState<List>()
  const [reload, check] = useState(0)
  const [tab, setTab] = useState<Kind | 'history'>(first ?? 'phone')
  const [number, dial] = useState('')
  const [goal, describe] = useState('')
  const [url, paste] = useState('')
  const [review, show] = useState<Review>()
  const [consent, allow] = useState(false)
  const [result, display] = useState<Receipt>()
  const [stop, confirmStop] = useState(false)
  const [search, filter] = useState('')
  const [busy, wait] = useState('')
  const [error, warn] = useState('')
  const current = useRef<AbortController | null>(null)
  const panel = useRef<HTMLDivElement>(null)
  const entry = result?.entry
  const kind = entry?.kind ?? review?.kind ?? (tab === 'meeting' ? 'meeting' : 'phone')
  const phone = kind === 'phone'
  const app = service[kind]
  const plan = review?.plan
  // Reject overlong input instead of clipping a pasted number to a new destination.
  const sizeWarning = phone
    ? number.trim().length > 16
      ? 'Use + and up to 15 digits, with no extension.'
      : goal.trim().length > 500
        ? 'Shorten the call goal to 500 characters.'
        : ''
    : url.trim().length > 1024
      ? 'Use a direct meeting link of up to 1,024 characters.'
      : ''
  const ready = !sizeWarning && (phone ? !!(goal.trim() && number.trim()) : !!url.trim())
  const rows =
    list?.entries.filter((item) =>
      [
        item.label,
        item.target,
        service[item.kind].tab,
        service[item.kind].name,
        item.state,
        stages[item.state],
        date(item.updatedAt),
      ]
        .join(' ')
        .toLowerCase()
        .includes(search.toLowerCase().trim()),
    ) ?? []

  // Loading a panel checks local receipts only. Provider reads are explicit.
  useEffect(() => {
    const controller = new AbortController()
    request<List>(endpoint, { action: 'list', threadId }, csrf, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setList(data)
      })
      .catch((e) => {
        if (!controller.signal.aborted) warn(failure(e))
      })
    return () => {
      controller.abort()
      current.current?.abort()
    }
  }, [reload, threadId, csrf])
  useEffect(() => {
    if (!review) return
    const id = window.setTimeout(
      () => {
        if (current.current) return
        show(undefined)
        allow(false)
        warn('This review expired. Check the details again.')
      },
      Math.max(0, review.expires - Date.now()),
    )
    return () => {
      window.clearTimeout(id)
      void request(endpoint, { action: 'discard', threadId, token: review.token }, csrf).catch(() => {})
    }
  }, [review, csrf, threadId])
  useLayoutEffect(() => {
    const root = panel.current
    if (!root) return
    if (root.parentElement) root.parentElement.scrollTop = 0
    if (error || entry || review || stop) root.focus({ preventScroll: true })
  }, [tab, entry, review, stop, error])
  function history() {
    display(undefined)
    setTab('history')
    confirmStop(false)
    warn('')
  }
  function refreshHistory() {
    setList(undefined)
    warn('')
    check((value) => value + 1)
  }
  async function perform(action: 'prepare' | 'approve' | 'refresh' | 'stop') {
    if (current.current || (action === 'prepare' && !ready)) return
    if (action === 'approve' && (!review || !consent || Date.now() >= review.expires)) return
    if (action === 'stop' && !stop) return
    const task = new AbortController()
    current.current = task
    const signal = AbortSignal.any([task.signal, AbortSignal.timeout(60000)])
    warn('')
    wait(
      {
        prepare: 'Checking connection…',
        approve: 'Submitting request…',
        refresh: 'Checking status…',
        stop: 'Requesting stop…',
      }[action],
    )
    try {
      if (action === 'prepare') {
        const data = await request<Review>(
          endpoint,
          {
            action,
            threadId,
            kind,
            ...(phone ? { number: number.trim(), goal: goal.trim() } : { url: url.trim() }),
          },
          csrf,
          signal,
        )
        if (!task.signal.aborted) {
          allow(false)
          show(data)
        }
        return
      }
      const change =
        action === 'approve'
          ? { token: review?.token, approved: true, consent: true }
          : { id: entry?.id, ...(action === 'stop' && { confirmed: true }) }
      const receipt = await request<Receipt>(endpoint, { threadId, action, ...change }, csrf, signal)
      if (task.signal.aborted) return
      display(receipt)
      setList(
        (old) =>
          old && {
            ...old,
            entries: [receipt.entry, ...old.entries.filter((row) => row.id !== receipt.entry.id)],
          },
      )
      confirmStop(false)
      if (action === 'approve') {
        show(undefined)
        allow(false)
        if (phone) {
          dial('')
          describe('')
        } else paste('')
      }
    } catch (e) {
      if (task.signal.aborted) return
      if (action === 'approve') {
        // Never repeat an approval when its acknowledgment may have been lost.
        show(undefined)
        allow(false)
        history()
        filter('')
        setList(undefined)
        check((value) => value + 1)
        warn(
          'Could not confirm the request. Check history and ' +
            app.name +
            ' directly. Do not repeat this request. ' +
            failure(e),
        )
      } else if (action === 'stop') {
        confirmStop(false)
        warn('Could not confirm the stop request. Refresh status or check ' + app.name + ' directly.')
      } else warn(failure(e))
    } finally {
      current.current = null
      if (!task.signal.aborted) wait('')
    }
  }
  return (
    <Panel
      title="Calls and meetings"
      description={bot.name + ' · via Composio'}
      close={close}
      locked={!!busy}
    >
      <div className="cp-panel cp-stack" ref={panel} tabIndex={-1}>
        {!entry && !review && (
          <div role="group" aria-label="Calls and meetings views" className="cp-tabs">
            {(['phone', 'meeting', 'history'] as const).map((key) => {
              const { icon: Icon, tab: title } =
                key === 'history' ? { icon: History, tab: 'History' } : service[key]
              return (
                <button
                  key={key}
                  aria-pressed={tab === key}
                  disabled={!!busy}
                  onClick={() => {
                    setTab(key)
                    warn('')
                  }}
                >
                  <Icon size={15} />
                  {title}
                </button>
              )
            })}
          </div>
        )}
        {error && <p role="alert">{error}</p>}
        {!list &&
          (error ? (
            <button className="pill" onClick={refreshHistory}>
              Check history
            </button>
          ) : (
            <p className="rp-detail" role="status">
              Loading history…
            </p>
          ))}
        {list && !entry && !review && tab !== 'history' && (
          <>
            <div className="cp-intro">
              <span className="cp-icon">
                <app.icon size={19} />
              </span>
              <div>
                <strong>{phone ? 'Make an AI call' : 'Join as an AI note-taker'}</strong>
                <p className="rp-detail">
                  {phone
                    ? 'Bland AI asks one question in a short call.'
                    : 'Recall.ai joins silently and transcribes the meeting.'}
                </p>
              </div>
            </div>
            {!list.configured && (
              <p className="cp-warning">
                Set up Composio on the host, then connect {app.name} to your private account.
              </p>
            )}
            {list.configured &&
              (phone ? (
                <>
                  <label>
                    <span className="rp-label">Phone number</span>
                    <input
                      {...sharedInput}
                      type="tel"
                      value={number}
                      dir="ltr"
                      placeholder="+14155550123"
                      onChange={(e) => dial(e.target.value)}
                      disabled={!!busy}
                    />
                  </label>
                  <label>
                    <span className="rp-label">Call goal</span>
                    <input
                      {...sharedInput}
                      type="text"
                      value={goal}
                      placeholder="Is the 2 pm appointment available?"
                      onChange={(e) => describe(e.target.value)}
                      disabled={!!busy}
                    />
                  </label>
                  <p className="rp-detail">
                    Include the country code with no spaces. Ask for information only. Leave out links,
                    passwords and payment details.
                  </p>
                </>
              ) : (
                <>
                  <label>
                    <span className="rp-label">Meeting link</span>
                    <input
                      {...sharedInput}
                      type="url"
                      value={url}
                      dir="ltr"
                      placeholder="https://meet.google.com/…"
                      onChange={(e) => paste(e.target.value)}
                      disabled={!!busy}
                    />
                  </label>
                  <p className="rp-detail">
                    Paste a Google Meet, Zoom or Teams link without a passcode. Use a US East Recall.ai
                    account.
                  </p>
                </>
              ))}
            {sizeWarning && <p role="alert">{sizeWarning}</p>}
            <div className="cp-actions">
              <button className="pill" disabled={!!busy} onClick={() => connect(app.slug)}>
                <Plug size={15} /> Connect {app.name}
              </button>
              {list.configured && (
                <button
                  className="pill primary"
                  disabled={!ready || !!busy}
                  onClick={() => void perform('prepare')}
                >
                  {phone ? 'Review call' : 'Review meeting'}
                  <ChevronRight size={15} />
                </button>
              )}
            </div>
          </>
        )}
        {review && plan && (
          <>
            <div className="cp-card">
              <strong>{phone ? 'Call with Bland AI' : 'Join with Recall.ai'}</strong>
              <dl>
                <dt>{phone ? 'Number' : 'Link'}</dt>
                <dd dir="ltr">{phone ? plan.number : plan.url}</dd>
                <dt>{phone ? 'Caller' : 'Participant'}</dt>
                <dd>
                  <bdi>{plan.name}</bdi>
                </dd>
                {phone && (
                  <>
                    <dt>Time limit</dt>
                    <dd>{plan.minutes} minutes</dd>
                    <dt>Question</dt>
                    <dd>
                      <bdi>{plan.goal}</bdi>
                    </dd>
                  </>
                )}
                {!phone && (
                  <>
                    <dt>Waiting room</dt>
                    <dd>Up to 5 minutes</dd>
                  </>
                )}
                <dt>Disclosure</dt>
                <dd>
                  <bdi>{plan.disclosure}</bdi>
                </dd>
              </dl>
            </div>
            <p className="cp-warning">
              {phone
                ? 'This places a real AI call. Get permission from the recipient first.'
                : 'The bot joins now as a silent participant. Get permission from everyone first.'}{' '}
              {app.name} and Composio may charge your accounts.
            </p>
            <label className="cp-consent">
              <input
                type="checkbox"
                checked={consent}
                disabled={!!busy}
                onChange={(e) => allow(e.currentTarget.checked)}
              />
              {phone
                ? 'I have permission to call and transcribe'
                : 'I have permission to join and transcribe'}
            </label>
            <div className="cp-actions">
              <button
                className="pill"
                disabled={!!busy}
                onClick={() => {
                  show(undefined)
                  allow(false)
                }}
              >
                Edit details
              </button>
              <button
                className="pill primary"
                disabled={!!busy || !consent}
                onClick={() => void perform('approve')}
              >
                <app.icon size={15} />
                {phone ? 'Place call' : 'Join meeting'}
              </button>
            </div>
          </>
        )}
        {list && tab === 'history' && !entry && !review && (
          <>
            <div className="cp-actions">
              <label className="cp-search">
                <Search size={15} />
                <input
                  {...sharedInput}
                  type="search"
                  placeholder="Search history"
                  aria-label="Search history"
                  value={search}
                  onChange={(e) => filter(e.target.value)}
                />
              </label>
              <button
                className="icon"
                aria-label="Reload history"
                title="Reload history"
                onClick={refreshHistory}
              >
                <RefreshCw size={17} />
              </button>
            </div>
            {rows.length ? (
              <div className="rp-card">
                {rows.map((row) => (
                  <button
                    key={row.id}
                    className="rp-row cp-record"
                    onClick={() => {
                      display({ entry: row })
                      warn('')
                    }}
                  >
                    <RecordLine entry={row} />
                    <ChevronRight size={15} />
                  </button>
                ))}
              </div>
            ) : (
              <p className="rp-detail">
                {search
                  ? 'No matching calls or meetings.'
                  : 'No calls or meetings with ' + bot.name + ' yet.'}
              </p>
            )}
          </>
        )}
        {entry && result && (
          <>
            <button className="cp-back" disabled={!!busy} onClick={history}>
              <ArrowLeft size={15} /> Back to history
            </button>
            <div className="cp-record cp-card">
              <RecordLine entry={entry} />
            </div>
            {entry.state === 'ended' && !result.summary && !result.transcript && (
              <p className="rp-detail">
                No notes are available here yet. Refresh later or check {app.name} for the transcript and its
                retention window.
              </p>
            )}
            {entry.state === 'unknown' && (
              <p className="cp-warning" role="alert">
                The outcome is uncertain. Check {app.name} directly. Do not repeat this request.
              </p>
            )}
            {entry.state === 'starting' && (
              <p className="rp-detail">
                The provider has not confirmed yet. Go back to history and reload it in a moment.
              </p>
            )}
            {!entry.canRefresh ? null : stop ? (
              <>
                <p>
                  {phone ? 'End this phone call?' : 'Have the note-taker leave this meeting?'} The provider
                  may take a moment to confirm.
                </p>
                <div className="cp-actions">
                  <button className="pill" disabled={!!busy} onClick={() => confirmStop(false)}>
                    Cancel
                  </button>
                  <button className="pill danger" disabled={!!busy} onClick={() => void perform('stop')}>
                    {phone ? 'Confirm hang up' : 'Confirm leave'}
                  </button>
                </div>
              </>
            ) : (
              <>
                <p className="rp-detail">
                  {entry.state === 'ended'
                    ? 'Refresh for the latest summary or transcript from ' + app.name + '.'
                    : entry.state === 'failed'
                      ? 'Check ' + app.name + ' for the reason this request failed.'
                      : entry.state === 'stopping'
                        ? 'A stop was requested. Refresh to confirm the session has ended.'
                        : 'Refresh to check ' +
                          app.name +
                          ' for available notes and the latest status. Closing this panel leaves an active session running.'}
                </p>
                <div className="cp-actions">
                  {['active', 'pending'].includes(entry.state) && (
                    <button className="pill danger" disabled={!!busy} onClick={() => confirmStop(true)}>
                      <PhoneOff size={15} />
                      {phone ? 'Hang up' : 'Leave meeting'}
                    </button>
                  )}
                  <button className="pill" disabled={!!busy} onClick={() => void perform('refresh')}>
                    <RefreshCw size={15} />
                    Refresh status
                  </button>
                </div>
              </>
            )}
            {(result.summary || result.transcript) && (
              <Excerpts key={entry.id} result={result} insert={insert} busy={!!busy || stop} />
            )}
          </>
        )}
        {busy && (
          <p role="status" className="cp-progress">
            <LoaderCircle size={15} className="spin" />
            {busy}
          </p>
        )}
      </div>
    </Panel>
  )
}
