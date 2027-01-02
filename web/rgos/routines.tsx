import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowUpRight,
  CalendarClock,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Play,
  Plus,
  Webhook,
} from 'lucide-react'
import { type Action, type Bot, type Routine, type Snapshot, type Thread, names, failure } from './client'
import { Panel, Switch } from './panels'
import { usePreferences } from './preferences'
import './routines.css'
import './team-routines.css'
import { localDate, type Suggestion } from './schedule'
import { WebhookRoutine } from './webhook'

const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const local = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
const zones = ['UTC', ...(Intl.supportedValuesOf?.('timeZone') ?? [])]
const labels: Record<Routine['history'][number]['status'], string> = {
  done: 'Completed',
  working: 'Working',
  paused: 'Task paused',
  stopped: 'Stopped',
  error: 'Failed',
  storage: 'Skipped · Low storage',
  restricted: 'Skipped · Models changed',
  missed: 'Missed',
  duplicate: 'Skipped · Same message already scheduled',
  busy: 'Skipped · Previous task still open',
}
type Schedule = Pick<
  Routine,
  'frequency' | 'time' | 'weekday' | 'weekdays' | 'timezone' | 'date' | 'webhook' | 'cron' | 'everyMinutes' | 'intervalHours' | 'monthDay'
>
// Cron and interval schedules are set by the bot. The form cannot edit them.
const botSet = (frequency: Routine['frequency']) => frequency === 'cron' || frequency === 'interval'
const clock = (hour: number, minute: number, short = false) =>
  (hour % 12 || 12) +
  (short && !minute ? '' : ':' + String(minute).padStart(2, '0')) +
  (hour < 12 ? ' AM' : ' PM')
const joined = (values: string[]) =>
  values.length < 2 ? values.join('') : values.slice(0, -1).join(', ') + ' and ' + values.at(-1)

function interval(total: number) {
  const hours = Math.floor(total / 60)
  const minutes = total % 60
  if (total === 60) return 'Every hour'
  const parts = []
  if (hours) parts.push(hours + (hours === 1 ? ' hour' : ' hours'))
  if (minutes) parts.push(minutes + ' minutes')
  return 'Every ' + parts.join(' ')
}

// Only the common shapes get words. Anything less certain shows the expression.
function cronWords(expression: string) {
  const fields = expression.trim().split(/\s+/)
  if (fields.length !== 5) return
  const [minute, hour, date, month, day] = fields
  if (month !== '*') return
  const every = /^\*\/(\d+)$/.exec(minute)
  if (every) {
    const n = Number(every[1])
    // A step that does not divide the hour is not an even interval.
    const even = n > 0 && n < 60 && 60 % n === 0
    return even && hour === '*' && date === '*' && day === '*' ? interval(n) : undefined
  }
  if (!/^\d+$/.test(minute) || Number(minute) > 59) return
  const at = Number(minute)
  const range = /^(\d+)-(\d+)\/(\d+)$/.exec(hour)
  if (range) {
    const [from, to, step] = range.slice(1).map(Number)
    if (date !== '*' || day !== '*' || from > to || to > 23 || !step) return
    const last = from + Math.floor((to - from) / step) * step
    return (
      (step === 1 ? 'Every hour' : 'Every ' + step + ' hours') +
      ', ' +
      clock(from, at, true) +
      ' to ' +
      clock(last, at, true)
    )
  }
  if (!/^\d+(,\d+)*$/.test(hour)) return
  const hours = hour.split(',').map(Number)
  if (hours.some((n) => n > 23)) return
  const times = ' at ' + joined(hours.map((n) => clock(n, at)))
  if (date === '*') {
    if (day === '*') return 'Every day' + times
    if (day === '1-5') return 'Weekdays' + times
    return /^[0-7]$/.test(day) ? days[Number(day) % 7] + 's' + times : undefined
  }
  const span = /^(\d+)(?:-(\d+))?$/.exec(date)
  if (!span || day !== '*') return
  const from = Number(span[1])
  const to = Number(span[2] ?? span[1])
  if (from < 1 || to > 31 || from > to) return
  return (from === to ? 'On day ' + from : 'On days ' + from + '–' + to) + ' of the month' + times
}

function wording(schedule: Schedule): { words: string; code?: string; zone: string } {
  const { frequency, time, weekday, timezone } = schedule
  if (frequency === 'webhook')
    return { words: 'Webhook · ' + (schedule.webhook?.event ?? 'Event unavailable'), zone: '' }
  const zone = ' · ' + timezone.replaceAll('_', ' ')
  if (frequency === 'hourly')
    return { words: schedule.intervalHours === 1 ? 'Every hour' : 'Every ' + schedule.intervalHours + ' hours', zone }
  if (frequency === 'monthly')
    return {
      words: 'Monthly on day ' + schedule.monthDay + ((schedule.monthDay ?? 0) > 28 ? ' or the last day' : '') + ' at ' + time,
      zone,
    }
  if (botSet(frequency)) {
    const words =
      frequency === 'cron'
        ? cronWords(schedule.cron ?? '')
        : schedule.everyMinutes
          ? interval(schedule.everyMinutes)
          : undefined
    return {
      words: words ?? 'Custom schedule',
      code: words ? undefined : schedule.cron,
      zone: timezone === local ? '' : zone,
    }
  }
  const day =
    frequency === 'once'
      ? schedule.date || 'Choose a date'
      : frequency === 'daily'
        ? 'Daily'
        : frequency === 'weekdays'
          ? 'Weekdays'
          : frequency === 'selected'
            ? schedule.weekdays?.map((n) => days[n].slice(0, 3)).join(', ') || 'Choose days'
            : 'Every ' + days[weekday ?? 1]
  return { words: day + ' at ' + time, zone }
}
function describe(schedule: Schedule) {
  const { words, code, zone } = wording(schedule)
  return words + (code ? ' ' + code : '') + zone
}
export function ScheduleText({ schedule }: { schedule: Schedule }) {
  const { words, code, zone } = wording(schedule)
  return (
    <>
      {words}
      {code && (
        <>
          {' '}
          <code className="tr-code">{code}</code>
        </>
      )}
      {zone}
    </>
  )
}
function when(time: number, timezone: string) {
  try {
    return new Intl.DateTimeFormat(undefined, {
      timeZone: timezone,
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
      timeZoneName: 'short',
    }).format(time)
  } catch {
    return new Date(time).toISOString()
  }
}

type Destination = { answer?: string; started: number }
type HistoryProps = { targets: Map<string, Destination>; jump: (id: string) => void }

// Only link to the original run in the routine's chat.
function messageTargets(state: Snapshot, thread: Thread) {
  const { id: threadId, botIds } = thread
  const wanted = new Set<string>()
  for (const routine of state.routines ?? []) {
    if (routine.threadId !== threadId) continue
    for (const entry of routine.history) if (entry.runId) wanted.add(entry.runId)
  }
  const results = new Map<string, Destination>()
  if (!wanted.size) return results
  for (const run of state.runs) {
    if (run.threadId === threadId && wanted.has(run.id)) results.set(run.id, { started: run.createdAt })
  }
  for (const row of state.messages) {
    if (row.threadId !== threadId) continue
    const target = results.get(row.runId)
    if (!target) continue
    // Jump only to visible replies and interruptions. Launch instructions
    // are available in the routine editor and no longer have a chat bubble.
    if (row.botId !== botIds[0] || row.status === 'working' || row.handoffTo || row.handoffFrom) continue
    if (!target.answer || row.routineResult || row.status !== 'done') target.answer = row.id
  }
  return results
}

const localStamp = new Intl.DateTimeFormat(undefined, {
  year: 'numeric',
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
  timeZoneName: 'short',
})

function History({ routine, targets, jump, locked }: HistoryProps & { routine: Routine; locked?: boolean }) {
  const [last] = routine.history
  if (!last) return <p className="rp-detail">No runs yet</p>
  const latest = 'Last · ' + labels[last.status] + ' · ' + localStamp.format(last.at)
  return (
    <details className="routine-history">
      <summary aria-label={'Run history for ' + routine.title} aria-description={latest}>
        <span>{latest}</span>
        <ChevronDown size={15} />
      </summary>
      <p>Run history · Local time</p>
      <ol aria-label={'Recent runs for ' + routine.title}>
        {routine.history.map((entry) => {
          const target = entry.runId && targets.get(entry.runId)
          const id = target && target.answer
          const start = target && target.started
          return (
            <li key={entry.runId ?? entry.at} data-state={entry.status}>
              <div>
                <strong>{labels[entry.status]}</strong>
                <time dateTime={new Date(entry.at).toISOString()}>
                  {entry.manual ? 'Manual' : entry.event ? 'Webhook' : 'Scheduled'} ·{' '}
                  {localStamp.format(entry.at)}
                </time>
                {!entry.manual && start && start >= entry.at + 60000 && (
                  <time dateTime={new Date(start).toISOString()}>Sent · {localStamp.format(start)}</time>
                )}
              </div>
              {id && (
                <button
                  type="button"
                  disabled={locked}
                  onClick={() => jump(id)}
                  aria-description={localStamp.format(entry.at)}
                >
                  {entry.status === 'done' ? 'View reply' : 'View status'}
                  <ArrowUpRight size={14} />
                </button>
              )}
            </li>
          )
        })}
      </ol>
    </details>
  )
}

type FromComposer = { text: string; suggestion?: Suggestion; saved?: () => void }

function RoutineEditor({
  heading,
  description,
  close,
  bot,
  thread,
  action,
  current,
  links,
  from,
  back,
}: {
  bot: Bot
  thread: Thread
  action: Action
  current?: Routine
  links?: HistoryProps
  from?: FromComposer
  back: () => void
  heading: string
  description?: string
  close: () => void
}) {
  const mounted = useRef(false)
  useLayoutEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  const start = from?.suggestion
  const [version] = useState(current?.revision)
  const changed = current?.revision !== version || !!current?.ended
  const [title, name] = useState(
    () =>
      current?.title ??
      Array.from((start?.prompt ?? from?.text ?? '').replace(/\s+/g, ' ').trim())
        .slice(0, 64)
        .join(''),
  )
  const [requestId] = useState(() => (current ? undefined : crypto.randomUUID()))
  const [prompt, write] = useState(current?.prompt ?? start?.prompt ?? from?.text ?? '')
  const [frequency, repeat] = useState<Routine['frequency']>(
    current?.frequency ?? start?.frequency ?? (from ? 'once' : 'daily'),
  )
  const [date, setDate] = useState(() => current?.date ?? start?.date ?? localDate(1))
  const [time, schedule] = useState(current?.time ?? start?.time ?? '09:00')
  const [weekday, day] = useState(current?.weekday ?? start?.weekday ?? 1)
  const [weekdays, chooseDays] = useState(current?.weekdays ?? [1, 3, 5])
  const [timezone, zone] = useState(current?.timezone ?? local)
  const [confirmed, confirm] = useState('')
  const [error, report] = useState('')
  const [busy, wait] = useState(false)
  const prefs = usePreferences()
  const fixed = botSet(frequency)
  const spec = {
    frequency,
    ...(frequency === 'monthly' && { monthDay: current?.monthDay }),
    ...(frequency === 'hourly' && { intervalHours: current?.intervalHours, anchorAt: current?.anchorAt }),
    cron: frequency === 'cron' ? current?.cron : undefined,
    everyMinutes: frequency === 'interval' ? current?.everyMinutes : undefined,
    date: frequency === 'once' ? date : undefined,
    time: fixed ? '' : frequency === 'hourly' && current ? current.time : time,
    weekday: frequency === 'weekly' ? weekday : null,
    weekdays: frequency === 'selected' ? weekdays : undefined,
    timezone: frequency === 'hourly' && current ? current.timezone : timezone,
  }
  const models = bot.order.map((id) => names[id]).join(' → ')
  const consent = JSON.stringify([bot.id, bot.name, bot.order, prompt, title, spec])
  const valid =
    !changed &&
    (fixed || !!spec.time) &&
    (frequency !== 'once' || !!date) &&
    (frequency !== 'selected' || weekdays.length > 0) &&
    !!title.trim() &&
    !!prompt.trim() &&
    prompt.length <= 4000
  const edited =
    current &&
    (changed ||
      current.title !== title ||
      current.prompt !== prompt ||
      (!fixed &&
        (current.frequency !== frequency ||
          current.time !== spec.time ||
          current.timezone !== spec.timezone ||
          current.weekday !== spec.weekday ||
          JSON.stringify(current.weekdays) !== JSON.stringify(spec.weekdays) ||
          current.date !== spec.date)))
  return (
    <Panel title={heading} description={description} close={close} locked={busy}>
      <form
        className="rp-form routine-editor"
        onSubmit={async (e) => {
          e.preventDefault()
          if (busy || confirmed !== consent || !valid) return
          wait(true)
          report('')
          try {
            await action({
              type: 'saveRoutine',
              id: current?.id,
              revision: version,
              requestId,
              threadId: thread.id,
              title: title.trim(),
              prompt: prompt.trim(),
              ...(fixed
                ? { frequency, cron: spec.cron, everyMinutes: spec.everyMinutes, timezone }
                : spec),
              confirmed: true,
              models: bot.order,
            })
            if (!mounted.current) return
            from?.saved?.()
            back()
          } catch (e) {
            if (!mounted.current) return
            report(
              e instanceof Error && e.name === 'TimeoutError'
                ? 'No confirmation received. Retry here or check Routines.'
                : failure(e),
            )
            wait(false)
          }
        }}
      >
        <button type="button" className="routine-back" disabled={busy} onClick={back}>
          <ChevronLeft size={16} /> {from?.saved ? 'Back to draft' : 'Routines'}
        </button>
        <fieldset
          className="rp-field"
          disabled={busy}
          onChange={() => {
            confirm('')
            report('')
          }}
        >
          <label>
            <span className="rp-label">Name</span>
            <input
              className="rp-input"
              required
              maxLength={80}
              autoComplete="off"
              placeholder="Morning briefing"
              value={title}
              onChange={(e) => name(e.target.value)}
            />
          </label>
          <label>
            <span className="rp-label">Message</span>
            <textarea
              className="rp-input"
              required
              maxLength={4000}
              rows={3}
              spellCheck={prefs.spellcheck}
              placeholder="Summarize our open questions in this chat."
              value={prompt}
              onChange={(e) => write(e.target.value)}
            />
          </label>
          {fixed ? (
            <div>
              <span className="rp-label">Schedule</span>
              <p className="rp-card routine-preview">
                <ScheduleText schedule={spec} />
              </p>
              <p className="rp-note">Ask the bot to change this schedule.</p>
            </div>
          ) : (
            <>
              <div className="routine-clock">
                <label>
                  <span className="rp-label">Repeat</span>
                  <select
                    className="rp-input"
                    value={frequency}
                    onChange={(e) => repeat(e.target.value as Routine['frequency'])}
                  >
                    {current?.frequency === 'monthly' && <option value="monthly">Monthly on day {current.monthDay}</option>}
                    {current?.frequency === 'hourly' && <option value="hourly">Every {current.intervalHours} h</option>}
                    <option value="once">Once</option>
                    <option value="daily">Daily</option>
                    <option value="weekdays">Weekdays</option>
                    <option value="weekly">Weekly</option>
                    <option value="selected">Pick days</option>
                  </select>
                </label>
                <label>
                  <span className="rp-label">Time</span>
                  <input
                    className="rp-input"
                    required
                    type="time"
                    disabled={frequency === 'hourly'}
                    value={spec.time}
                    onChange={(e) => schedule(e.target.value)}
                  />
                </label>
              </div>
              {frequency === 'hourly' && <p className="rp-detail">The interval follows elapsed hours. Ask the bot to change the start time or interval.</p>}
              {frequency === 'once' && (
                <label>
                  <span className="rp-label">Date</span>
                  <input
                    className="rp-input"
                    aria-label="Date"
                    type="date"
                    required
                    value={date}
                    onChange={(e) => setDate(e.target.value)}
                  />
                </label>
              )}
              {frequency === 'weekly' && (
                <label>
                  <span className="rp-label">Day</span>
                  <select className="rp-input" value={weekday} onChange={(e) => day(Number(e.target.value))}>
                    {days.map((value, i) => (
                      <option key={value} value={i}>
                        {value}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {frequency === 'selected' && (
                <div role="group" aria-label="Days of week">
                  <span className="rp-label">Repeat on</span>
                  <div className="routine-days">
                    {days.map((value, i) => (
                      <button
                        key={value}
                        type="button"
                        aria-label={value}
                        aria-pressed={weekdays.includes(i)}
                        onClick={() => {
                          chooseDays(
                            weekdays.includes(i)
                              ? weekdays.filter((n) => n !== i)
                              : [...weekdays, i].sort((a, b) => a - b),
                          )
                          confirm('')
                          report('')
                        }}
                      >
                        {value.slice(0, 3)}
                      </button>
                    ))}
                  </div>
                  {!weekdays.length && (
                    <p className="rp-note" role="status">
                      Pick at least one day.
                    </p>
                  )}
                </div>
              )}
              <label>
                <span className="rp-label">Time zone</span>
                <select className="rp-input" disabled={frequency === 'hourly'} value={spec.timezone} onChange={(e) => zone(e.target.value)}>
                  {Array.from(new Set([local, current?.timezone ?? local, ...zones])).map((value) => (
                    <option value={value} key={value}>
                      {value.replaceAll('_', ' ')}
                    </option>
                  ))}
                </select>
              </label>
            </>
          )}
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
                Approve this {frequency === 'once' ? 'one-time' : 'recurring'} message to {bot.name}
                <span className="rp-detail">
                  <ScheduleText schedule={spec} />
                </span>
                <span className="rp-detail">Uses your subscriptions · {models}</span>
              </span>
            </label>
          </div>
          {from?.saved && <p className="rp-note">Scheduling replaces this draft. Nothing sends now.</p>}
          <p className="rp-note">
            Runs in the background. Results appear in this chat. Keep your host online. A message more than an hour late is skipped.
          </p>
          {current?.paused && <p className="rp-note">This routine stays paused after you save.</p>}
        </div>
        <div className="rp-submit">
          {changed ? (
            <div role="alert">This schedule changed. Reopen it to see the latest version.</div>
          ) : (
            error && <div role="alert">{error}</div>
          )}
          <button type="submit" disabled={!valid || busy || confirmed !== consent}>
            {busy ? 'Saving…' : current ? 'Save changes' : 'Schedule message'}
          </button>
        </div>
      </form>
      {current && links && current.history.length > 0 && (
        <div className="routine-times">
          <History routine={current} {...links} locked={busy || edited} />
          {edited && <p className="rp-note">Save or leave your edits before opening a message.</p>}
        </div>
      )}
    </Panel>
  )
}

type Review = { routine: Routine; bot: Bot }
function RunOnce({
  review,
  changed,
  action,
  back,
  close,
}: {
  review: Review
  changed: boolean
  action: Action
  back: (accepted?: boolean) => void
  close: () => void
}) {
  const { routine, bot } = review
  const [requestId] = useState(() => crypto.randomUUID())
  const [approved, approve] = useState(false)
  const [error, report] = useState('')
  const [busy, wait] = useState(false)
  async function run() {
    if (!approved || busy || changed) return
    wait(true)
    report('')
    try {
      await action({
        type: 'runRoutineNow',
        id: routine.id,
        revision: routine.revision,
        threadId: routine.threadId,
        prompt: routine.prompt,
        models: bot.order,
        requestId,
        confirmed: true,
      })
      back(true)
    } catch (e) {
      report(
        e instanceof TypeError || (e instanceof Error && e.name === 'TimeoutError')
          ? 'No confirmation received. Retry here with the same request or check Run history.'
          : failure(e),
      )
      wait(false)
    }
  }
  return (
    <Panel title="Run once now" description={routine.title} close={close} locked={busy}>
      <div className="rp-form routine-editor">
        <button type="button" className="routine-back" disabled={busy} onClick={() => back()}>
          <ChevronLeft size={16} /> Routines
        </button>
        <div>
          <span className="rp-label">Message to {bot.name}</span>
          <p className="rp-card schedule-original routine-preview">{routine.prompt}</p>
        </div>
        <div>
          <p>Only {bot.name} replies in this chat. No handoffs or external actions.</p>
          <p className="rp-note">
            {routine.frequency === 'webhook'
              ? 'This test uses only your instructions. It won’t send an event or change this webhook.'
              : routine.paused
                ? 'This routine stays paused.'
                : 'The schedule stays the same.'}{' '}
            <ScheduleText schedule={routine} />
          </p>
        </div>
        <div className="rp-card">
          <label className="rp-row routine-consent">
            <input
              type="checkbox"
              checked={approved && !changed}
              disabled={changed || busy}
              onChange={(e) => approve(e.target.checked)}
            />
            <span className="rp-grow">
              Approve one run now
              <span className="rp-detail">
                Uses your subscriptions · {bot.order.map((id) => names[id]).join(' → ')}
              </span>
            </span>
          </label>
        </div>
        <div className="rp-submit">
          {changed ? (
            <div role="alert">The routine or bot changed. Reopen it to review the latest settings.</div>
          ) : (
            error && <div role="alert">{error}</div>
          )}
          <button type="button" onClick={run} disabled={busy || changed || !approved}>
            {busy ? 'Sending…' : 'Run now'}
          </button>
        </div>
      </div>
    </Panel>
  )
}

export default function Routines({
  close,
  thread,
  state,
  action,
  routineId,
  jump,
  team,
}: {
  close: () => void
  thread: Thread
  state: Snapshot
  action: Action
  routineId?: string
  jump: (id: string) => void
  team: () => void
}) {
  const targets = useMemo(() => messageTargets(state, thread), [state, thread])
  const bot = state.bots.find((b) => b.id === thread.botIds[0])
  const items = state.routines?.filter((r) => r.threadId === thread.id)
  const [edit, open] = useState(routineId)
  const [review, preview] = useState<Review>()
  const [accepted, acknowledge] = useState(false)
  const [busy, wait] = useState('')
  const [error, report] = useState('')
  const current = items?.find((r) => r.id === edit)
  if (!bot || thread.group || !items)
    return (
      <Panel title="Routines" close={close}>
        <p className="rp-detail">Scheduling is unavailable for this chat.</p>
      </Panel>
    )
  if (review) {
    const latest = items.find((r) => r.id === review.routine.id)
    const changed =
      !latest ||
      latest.ended ||
      latest.revision !== review.routine.revision ||
      bot.id !== review.bot.id ||
      bot.name !== review.bot.name ||
      JSON.stringify(bot.order) !== JSON.stringify(review.bot.order)
    return (
      <RunOnce
        review={review}
        changed={changed}
        action={action}
        close={close}
        back={(sent = false) => {
          acknowledge(sent)
          preview(undefined)
        }}
      />
    )
  }
  if (current?.ended)
    return (
      <Panel title="Scheduled message" description={describe(current)} close={close}>
        <div className="rp-form">
          <button type="button" className="routine-back" onClick={() => open(undefined)}>
            <ChevronLeft size={16} /> Routines
          </button>
          <strong className="schedule-original">{current.title}</strong>
          <p className="schedule-original">{current.prompt}</p>
          <History routine={current} targets={targets} jump={jump} />
          <p className="rp-note">This schedule has ended. No further requests are planned.</p>
          <div className="rp-submit">
            <button onClick={() => open('repeat:' + current.id)}>Schedule another</button>
          </div>
        </div>
      </Panel>
    )
  const previous = edit?.startsWith('repeat:') && items.find((r) => r.id === edit.slice(7))
  if (current?.frequency === 'webhook' || edit === 'new-webhook')
    return (
      <WebhookRoutine
        key={JSON.stringify([thread.id, edit, state.csrf])}
        bot={bot}
        threadId={thread.id}
        current={current}
        action={action}
        csrf={state.csrf}
        paired={state.phoneAlerts !== undefined}
        close={close}
        open={open}
        history={current && <History routine={current} targets={targets} jump={jump} />}
      />
    )
  if (previous)
    return (
      <RoutineEditor
        heading="Schedule another message"
        close={close}
        key={edit}
        bot={bot}
        thread={thread}
        action={action}
        from={{ text: previous.prompt }}
        back={() => open(undefined)}
      />
    )
  if (current || edit === 'new')
    return (
      <RoutineEditor
        key={edit}
        heading={current ? 'Edit routine' : 'New routine'}
        close={close}
        bot={bot}
        thread={thread}
        action={action}
        current={current}
        links={{ targets, jump }}
        back={() => open(undefined)}
      />
    )
  async function toggle(routine: Routine) {
    if (busy) return
    acknowledge(false)
    wait(routine.id)
    report('')
    try {
      await action({
        type: 'setRoutinePaused',
        id: routine.id,
        revision: routine.revision,
        paused: !routine.paused,
      })
    } catch (e) {
      report(failure(e))
    } finally {
      wait('')
    }
  }
  return (
    <Panel title="Routines" description={'Schedules and incoming events for ' + bot.name} close={close}>
      <div className="routine-list">
        {items.length === 0 && (
          <div className="routine-empty">
            <CalendarClock size={28} />
            <b>Automate a message</b>
            <p className="rp-detail">
              Choose a schedule or let another app trigger a reply with a webhook. Keep your host online.
            </p>
          </div>
        )}
        <div className="routine-create">
          <button
            className="pill primary"
            disabled={!!busy}
            onClick={() => {
              acknowledge(false)
              report('')
              open('new')
            }}
          >
            <Plus size={15} /> New routine
          </button>
          <button
            className="pill"
            disabled={!!busy}
            onClick={() => {
              acknowledge(false)
              report('')
              open('new-webhook')
            }}
          >
            <Webhook size={15} /> New webhook
          </button>
        </div>
        <button type="button" className="tr-link" disabled={!!busy} onClick={team}>
          All team routines
        </button>
        {error && <div role="alert">{error}</div>}
        {accepted && (
          <p className="rp-note" role="status">
            Started in the background. You’ll see the result in chat.
          </p>
        )}
        {items.map((r) => (
          <section key={r.id} className="rp-card routine-entry" aria-label={r.title}>
            <div className="routine-row">
              <button
                aria-label={(r.ended ? 'View ' : 'Edit ') + r.title}
                disabled={!!busy}
                onClick={() => {
                  acknowledge(false)
                  report('')
                  open(r.id)
                }}
              >
                <b>{r.title}</b>
                <ChevronRight size={16} />
              </button>
              {!r.ended && (
                <Switch
                  label={r.title}
                  value={!r.paused}
                  disabled={!!busy || (r.frequency === 'webhook' && r.paused && !r.webhook?.configured)}
                  change={() => void toggle(r)}
                />
              )}
            </div>
            <p className="rp-detail">
              <ScheduleText schedule={r} />
            </p>
            <div className="routine-times">
              <div className="routine-next">
                <p>
                  {r.ended
                    ? 'Schedule ended'
                    : r.frequency === 'webhook' && !r.webhook?.configured
                      ? r.paused
                        ? 'Paused · Needs key'
                        : 'Needs key'
                      : r.paused
                        ? 'Paused'
                        : r.frequency === 'webhook'
                          ? 'Waiting for events'
                          : r.nextAt != null
                            ? 'Next · ' + when(r.nextAt, r.timezone)
                            : 'Next time unavailable'}
                </p>
                {!r.ended && (
                  <button
                    type="button"
                    aria-label={'Run now · ' + r.title}
                    disabled={!!busy}
                    onClick={() => {
                      report('')
                      preview({ routine: r, bot })
                    }}
                  >
                    <Play size={13} /> Run now
                  </button>
                )}
              </div>
              <History routine={r} targets={targets} jump={jump} locked={Boolean(busy)} />
            </div>
          </section>
        ))}
      </div>
    </Panel>
  )
}

export function ScheduleMessage({
  from,
  bot,
  thread,
  action,
  close,
}: {
  from: FromComposer
  bot: Bot
  thread: Thread
  action: Action
  close: () => void
}) {
  return (
    <RoutineEditor
      heading="Schedule message"
      description={
        from.suggestion
          ? 'Time and message filled in from your draft. Review them before approving.'
          : 'Choose when ' + bot.name + ' should receive your message.'
      }
      close={close}
      from={from}
      bot={bot}
      thread={thread}
      action={action}
      back={close}
    />
  )
}
