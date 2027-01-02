import { steeringLabel } from './task-index'
import { LiveDraft } from './progress'
import { ActionTrail } from './agent-activity'
import { useState, useEffect, useRef, useLayoutEffect } from 'react'
import {
  ArrowUpRight,
  Check,
  CircleAlert,
  Clock3,
  LoaderCircle,
  PencilLine,
  Play,
  Square,
} from 'lucide-react'
import {
  type Action,
  type Run,
  type Message,
  type Snapshot,
  type Model,
  modelName,
  names,
  request,
  failure,
} from './client'
import { Panel } from './panels'
import { Avatar, ProviderLogo } from './marks'
import './activity.css'

type Attempt = {
  phase: 'request' | 'review' | 'handoff' | 'step'
  step: number
  provider: Model | null
  outcome: string
  started: number
  ended: number | null
}
type Stage = {
  id: string
  parent: string | null
  state: string
  assignment: string | null
  messageId: string
  threadId: string
  botId: string
  provider: Model | null
  attempts: Attempt[]
}
type Details = {
  id: string
  status: Run['status']
  threadId: string
  owner: string
  replyTo: string | null
  requested: Model | null
  targets: { botId: string; allowed: Model[] }[]
  versions: { id: string; runId: string }[]
  stages: Stage[]
}
type Props = {
  state: Snapshot
  taskMessages: Message[]
  run: Run
  edit?: string
  action: Action
  close: () => void
  select: (thread: string, id?: string) => void
}
const labels: Record<string, string> = {
  queued: 'Queued',
  active: 'Working',
  working: 'Working',
  waiting: 'Waiting on team',
  error: 'Incomplete',
  paused: 'Paused',
  stopped: 'Stopped',
  done: 'Complete',
  ok: 'Answered',
  unavailable: 'Unavailable',
  denied: 'Declined',
  interrupted: 'Interrupted',
  transient: 'Service offline',
  quota: 'Usage limit',
  rate: 'Rate limited',
  failed: 'Failed',
  restricted: 'Access changed',
  incompatible: 'No shared model',
  quote_restricted: 'Reply unavailable',
}
function elapsed(a: Attempt) {
  if (a.ended == null) return ''
  const seconds = Math.max(0, Math.round((a.ended - a.started) / 1000))
  return seconds < 1
    ? '<1s'
    : seconds < 60
      ? seconds + 's'
      : Math.floor(seconds / 60) + 'm ' + (seconds % 60) + 's'
}

function EditRequest({
  data,
  owner,
  initialBot,
  state,
  submit,
  pending,
  back,
}: {
  data: Details
  owner: Message
  initialBot?: string
  state: Snapshot
  pending: boolean
  back: () => void
  submit: (payload: Record<string, unknown>) => void
}) {
  const [text, change] = useState(owner.text)
  const [bot, choose] = useState(
    () => data.targets.find((t) => t.botId === initialBot)?.botId ?? data.targets[0].botId,
  )
  const target = data.targets.find((t) => t.botId === bot) ?? data.targets[0]
  const [model, prefer] = useState<Model | ''>(() =>
    data.requested && target.allowed.includes(data.requested) ? data.requested : '',
  )
  const changed = bot !== target.botId || (model && !target.allowed.includes(model))
  const selected = model && target.allowed.includes(model) ? model : ''
  const outgoing = useRef<{ payload: string; id: string } | undefined>(undefined)
  function send() {
    const payload = {
      type: 'send',
      threadId: data.threadId,
      botId: target.botId,
      text,
      reviseRun: data.id,
      replyTo: data.replyTo,
      model: selected || null,
    }
    const key = JSON.stringify(payload)
    if (outgoing.current?.payload !== key) outgoing.current = { payload: key, id: crypto.randomUUID() }
    submit({ ...payload, requestId: outgoing.current.id })
  }
  return (
    <form
      className="rp-form task-edit"
      onSubmit={(e) => {
        e.preventDefault()
        if (!changed && !pending && text.trim()) send()
      }}
    >
      <label>
        <span className="rp-label">Request</span>
        <textarea
          rows={5}
          className="rp-input"
          value={text}
          onChange={(e) => change(e.target.value)}
          disabled={pending}
          maxLength={16000}
        />
      </label>
      <label>
        <span className="rp-label">Send to</span>
        <select
          className="rp-input"
          value={bot === target.botId ? bot : ''}
          disabled={pending || (bot === target.botId && data.targets.length === 1)}
          onChange={(e) => {
            choose(e.target.value)
            prefer('')
          }}
        >
          {bot !== target.botId && (
            <option value="" disabled>
              Choose a bot
            </option>
          )}
          {data.targets.map((t) => (
            <option key={t.botId} value={t.botId}>
              {state.bots.find((b) => b.id === t.botId)?.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        <span className="rp-label">Try first</span>
        <select
          className="rp-input"
          value={model && !selected ? 'unavailable' : selected}
          disabled={pending}
          onChange={(e) => prefer(e.target.value as Model | '')}
        >
          {model && !selected && (
            <option value="unavailable" disabled>
              Choose a model
            </option>
          )}
          <option value="">Auto · {names[target.allowed[0]]} first</option>
          {target.allowed.map((id) => (
            <option value={id} key={id}>
              {names[id]}
            </option>
          ))}
        </select>
      </label>
      {changed && <div role="alert">Access changed. Choose an available bot and model before sending.</div>}
      <p className="rp-note">
        Uses history from before the original request.{data.replyTo ? ' Keeps the quoted message.' : ''} Files
        stay on the original. No memory save or lookup.{' '}
        {target.allowed.length > 1 ? 'Other allowed models can take over.' : ''}
      </p>
      <div className="task-actions">
        <button type="button" disabled={pending} className="pill" onClick={back}>
          Back
        </button>
        <button className="pill primary" disabled={!!changed || pending || !text.trim()}>
          {pending ? 'Sending…' : 'Send new version'}
        </button>
      </div>
    </form>
  )
}

export default function TaskActivity({ state, taskMessages, run, edit, action, close, select }: Props) {
  const [data, set] = useState<Details>()
  const [editing, start] = useState(!!edit)
  const panelTop = useRef<HTMLDivElement>(null)
  const [problem, warn] = useState('')
  const [error, fail] = useState('')
  const [refresh, reload] = useState(0)
  const [pending, wait] = useState(false)
  const posting = useRef(false)
  useEffect(() => {
    const controller = new AbortController()
    let timer: number | undefined
    async function read() {
      try {
        const d = await request<Details>(
          '/api/activity/' + encodeURIComponent(run.id),
          undefined,
          undefined,
          controller.signal,
        )
        if (controller.signal.aborted) return
        set(d)
        warn('')
        if (d.status === 'working') timer = window.setTimeout(read, 1250)
      } catch (e) {
        if (!controller.signal.aborted) warn(failure(e))
      }
    }
    void read()
    return () => {
      controller.abort()
      window.clearTimeout(timer)
    }
  }, [run.id, run.status, run.excluded, run.recallBlocked, state.cursor, refresh])
  const owner = state.messages.find((m) => m.id === data?.owner)
  const canEdit =
    !!owner && !!data?.targets.length && !run.excluded && !run.recallBlocked && !run.retiredSource
  const form = !!(editing && canEdit && data && owner)
  const loaded = !!data
  useLayoutEffect(() => {
    const marker = panelTop.current
    if (marker?.parentElement) marker.parentElement.scrollTop = 0
    if (loaded) marker?.focus({ preventScroll: true })
  }, [form, loaded])
  async function submit(payload: Record<string, unknown>) {
    if (posting.current || !data) return
    posting.current = true
    wait(true)
    fail('')
    try {
      await action(payload)
      if (payload.type === 'send') select(data.threadId)
      else reload((n) => n + 1)
    } catch (e) {
      fail(failure(e))
    } finally {
      posting.current = false
      wait(false)
    }
  }
  const status = data?.status ?? run.status
  const steering = status === 'working' && steeringLabel(state.messages, run)
  const queued =
    !steering &&
    status === 'working' &&
    (data
      ? data.stages.some((s) => s.state === 'queued') && !data.stages.some((s) => s.state === 'active')
      : run.queued)
  return (
    <Panel
      close={() => {
        if (!posting.current) close()
      }}
      title={form ? 'New version' : 'Task activity'}
      description={form ? 'The original request and answers stay in this chat.' : undefined}
    >
      <div tabIndex={-1} ref={panelTop} />
      {problem && (
        <div role="alert">
          {problem}{' '}
          <button className="pill" onClick={() => reload((n) => n + 1)}>
            Retry
          </button>
        </div>
      )}
      {!data && !problem && (
        <p role="status" className="rp-note">
          Loading task…
        </p>
      )}
      {data && canEdit && owner && (
        <div hidden={!form}>
          <EditRequest
            data={data}
            owner={owner}
            state={state}
            initialBot={edit}
            pending={pending}
            back={() => {
              start(false)
              fail('')
            }}
            submit={submit}
          />
        </div>
      )}
      {data && !form && (
        <div className="task-log">
          <div className="task-state">
            <strong role="status" data-stage={queued ? 'queued' : status}>
              {status === 'working' && !queued ? (
                <LoaderCircle size={15} className="spin" />
              ) : status === 'done' ? (
                <Check size={15} />
              ) : status === 'error' ? (
                <CircleAlert size={15} />
              ) : (
                <Clock3 size={15} />
              )}
              {steering || (queued ? labels.queued : labels[status])}
            </strong>
            <time dateTime={new Date(run.createdAt).toISOString()}>
              {new Date(run.createdAt).toLocaleString(undefined, {
                month: 'short',
                day: 'numeric',
                hour: 'numeric',
                minute: '2-digit',
              })}
            </time>
          </div>
          {owner && (
            <button
              className="task-origin"
              onClick={() => select(data.threadId, data.owner)}
              aria-label="Open request"
            >
              <span>{owner.text || 'Attachment'}</span>
              <ArrowUpRight size={16} />
            </button>
          )}
          {data.versions.length > 1 && (
            <div className="task-versions" aria-label="Request versions" role="group">
              {data.versions.map((v, i) => (
                <button
                  key={v.id}
                  className="pill"
                  aria-current={v.runId === run.id ? 'true' : undefined}
                  disabled={v.runId === run.id || !state.messages.some((m) => m.id === v.id)}
                  onClick={() => select(data.threadId, v.id)}
                >
                  {i ? 'Version ' + (i + 1) : 'Original'}
                </button>
              ))}
            </div>
          )}
          {data.stages.map((s) => {
            const bot = state.bots.find((b) => b.id === s.botId)
            // Hidden background steps still have a tool log, but no chat row to jump to.
            const message = taskMessages.find((m) => m.id === s.messageId && m.runId === run.id)
            const canJump = state.messages.some((m) => m.id === s.messageId)
            const stage = s.state === 'waiting' && status === 'error' ? 'error' : s.state
            const person = (
              <>
                {bot && <Avatar bot={bot} size={34} />}
                <strong>{bot?.name}</strong>
                <span>{stage === 'queued' && steering ? steering : labels[stage]}</span>
              </>
            )
            return (
              <section key={s.id} className="task-stage" aria-label={bot?.name}>
                {canJump ? (
                  <button
                    className="task-person"
                    aria-label={(s.parent ? 'Open handoff from ' : 'Open answer from ') + bot?.name}
                    onClick={() => select(s.threadId, s.messageId)}
                  >
                    {person}
                    <ArrowUpRight size={15} />
                  </button>
                ) : (
                  <div className="task-person">{person}</div>
                )}
                {status === 'working' && <LiveDraft message={message} />}
                {!!message?.actions?.length && (
                  <ActionTrail actions={message.actions} totals={message.actionTotals} working={status === 'working'} />
                )}
                {s.assignment && <p className="task-assignment">{s.assignment}</p>}
                {message?.provider && message.status === 'done' && (
                  <p className="task-assignment" title={message.variant}>
                    {message.variant
                      ? 'Answered by ' + modelName(message.provider, message.variant, state.providers[message.provider])
                      : names[message.provider] + ' · Model not reported'}
                    {message.fallbackFrom && <><br />Fallback from {names[message.fallbackFrom]}</>}
                    {message.selectedVariant && message.selectedVariant !== message.variant && (
                      <><br />{message.variant ? 'Fallback. ' : ''}Requested {modelName(message.provider, message.selectedVariant)}</>
                    )}
                  </p>
                )}
                {s.attempts.length === 64 && <small>Showing the 64 most recent attempts</small>}
                {s.attempts.map((a, i) => (
                  <div className="task-attempt" key={i}>
                    {a.provider ? <ProviderLogo id={a.provider} size={15} /> : <Clock3 size={15} />}
                    <span>
                      {a.provider ? names[a.provider] : 'Access check'}
                      {a.phase === 'step' ? ' · Step ' + a.step : a.phase === 'review' ? ' · Review' : ''}
                    </span>
                    <span data-stage={a.outcome}>{labels[a.outcome]}</span>
                    {a.ended != null && <small>{elapsed(a)}</small>}
                  </div>
                ))}
                {!s.attempts.length && s.provider && (
                  <div className="task-attempt">
                    <ProviderLogo id={s.provider} size={15} />
                    {names[s.provider]}
                  </div>
                )}
              </section>
            )
          })}
          {run.retiredSource && (
            <p className="rp-note">
              {status === 'paused'
                ? 'This task used an earlier shared source. Stop it and start a new request.'
                : 'Earlier shared content stays in your transcript and cannot be reused for a new version.'}
            </p>
          )}
          {(status === 'working' || status === 'paused') && (
            <div className="task-actions">
              <button
                className="pill"
                disabled={pending}
                onClick={() => submit({ type: 'stop', runId: run.id })}
              >
                <Square size={12} />
                Stop task
              </button>
              {status === 'paused' && !run.retiredSource && (
                <button
                  className="pill primary"
                  disabled={pending || (run.visual && !state.providers[run.imageProvider ?? 'chatgpt'].ready)}
                  onClick={() => submit({ type: 'resume', runId: run.id })}
                >
                  <Play size={13} />
                  {run.visual ? 'Resume image with ' + names[run.imageProvider ?? 'chatgpt'] : 'Resume'}
                </button>
              )}
            </div>
          )}
          {canEdit && (
            <div className="task-actions">
              <button className="pill primary" onClick={() => start(true)}>
                <PencilLine size={14} />
                Edit and resend
              </button>
            </div>
          )}
          {status === 'done' && !canEdit && !run.retiredSource && owner?.text && (
            <p className="rp-note">To make a new version, check recall and the models shared by this team.</p>
          )}
        </div>
      )}
      {error && <div role="alert">{error}</div>}
    </Panel>
  )
}
