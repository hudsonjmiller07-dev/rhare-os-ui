import { useState } from 'react'
import { ArrowUpRight } from 'lucide-react'
import { type Snapshot, type Run } from './client'
import { isBackgroundRun, visibleChatState } from './background'
import './usage.css'

type Status = Run['status']
const labels = {
  done: 'Completed',
  working: 'Working',
  paused: 'Paused',
  stopped: 'Stopped',
  error: 'Failed',
}
const days = (date: Date, delta: number) =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate() + delta)
const midnight = (ms: number) => days(new Date(ms), 0).getTime()
const format = (date: Date | number, style: Intl.DateTimeFormatOptions) =>
  new Date(date).toLocaleDateString(undefined, style)
const dayLabel = (date: number) => format(date, { month: 'short', day: 'numeric' })

export function TaskUsage({
  state,
  select,
}: {
  state: Snapshot
  select: (id: string, focus?: { id: string; fromPanel?: boolean }) => void
}) {
  const [date, filter] = useState<number>()
  const [kind, choose] = useState<Status>()
  const [limit, show] = useState(5)
  const today = new Date()
  const week = Array.from({ length: 7 }, (_, i) => days(today, i - 6).getTime())
  // Count the original jobs, including those that have no row in chat. Never
  // render a background instruction or use its hidden message as a jump target.
  const requests = new Set(state.messages.filter((m) => !m.botId && !m.steer && m.text).map((m) => m.runId))
  const visible = visibleChatState(state).messages
  const prompts = new Map(visible.filter((m) => !m.botId && !m.steer && m.text).map((m) => [m.runId, m]))
  const results = new Map(
    visible.filter((m) => m.botId && m.status === 'done' && !m.handoffTo && !m.handoffFrom &&
      (!m.between || (m.botId === m.between[0] && !m.text.startsWith('@'))) &&
      (m.text.trim() || m.attachments?.length)).map((m) => [m.runId, m]),
  )
  const routines = new Map(state.routines?.map((r) => [r.id, r.title]))
  const threads = new Map(state.threads.map((t) => [t.id, t.title]))
  const counts = new Map<number, number>()
  const tasks = state.runs.filter((run) => !run.importedNote && requests.has(run.id))
  for (const run of tasks) {
    const day = midnight(run.createdAt)
    counts.set(day, (counts.get(day) || 0) + 1)
  }
  const max = Math.max(1, ...week.map((day) => counts.get(day) || 0))
  const period = date == null ? tasks : tasks.filter((t) => midnight(t.createdAt) === date)
  const matches = (kind ? period.filter((r) => kind === r.status) : [...period]).reverse()
  const title = date != null ? dayLabel(date) : 'All time'
  return (
    <section className="rp-section usage">
      <h3>Tasks</h3>
      <div className="rp-card">
        <div className="usage-header">
          <span className="usage-total">
            <span>Total</span>
            <strong>{period.length.toLocaleString()}</strong>
          </span>
          <span>
            {date == null ? (
              title
            ) : (
              <button
                className="pill"
                onClick={() => {
                  filter(undefined)
                  show(5)
                }}
                aria-label="Show all dates"
              >
                {title} ×
              </button>
            )}
          </span>
        </div>
        <div className="usage-week" role="group" aria-label="Tasks started in the last seven days">
          {week.map((day) => {
            const n = counts.get(day) || 0
            const label = dayLabel(day) + ' · ' + n.toLocaleString() + (n === 1 ? ' task' : ' tasks')
            return (
              <button
                key={day}
                aria-label={label}
                title={label}
                aria-pressed={date === day}
                onClick={() => {
                  filter(date === day ? undefined : day)
                  show(5)
                }}
              >
                <span>{n.toLocaleString()}</span>
                <span className="usage-plot">
                  <i style={{ height: n ? Math.max(7, (n / max) * 100) + '%' : '2px' }} data-empty={!n} />
                </span>
                <span>{format(day, { weekday: 'short' })}</span>
              </button>
            )
          })}
        </div>
        <div className="usage-kinds" role="group" aria-label="Filter by status">
          {(Object.keys(labels) as Status[]).map((k) => (
            <button
              key={k}
              aria-pressed={kind === k}
              onClick={() => {
                choose(kind === k ? undefined : k)
                show(5)
              }}
            >
              <i data-kind={k} />
              <span>{labels[k]}</span>
              <strong>{period.filter((r) => r.status === k).length.toLocaleString()}</strong>
            </button>
          ))}
        </div>
      </div>
      <div className="usage-history">
        <h3 aria-live="polite">
          {kind ? labels[kind] : 'Recent tasks'} · {title}
        </h3>
        {matches.length ? (
          <div className="rp-card">
            {matches.slice(0, limit).map((r) => {
              const source = isBackgroundRun(r) ? results.get(r.id) : prompts.get(r.id)
              const target = source?.threadId === r.threadId ? source.id : undefined
              const label = r.routineId ? (routines.get(r.routineId) ?? 'Former routine')
                : r.approvalMessageId ? 'Approved action'
                : r.boardTask ? 'Board task'
                : source?.text ?? 'Task'
              const time = new Date(r.createdAt).toLocaleTimeString(undefined, {
                hour: 'numeric',
                minute: '2-digit',
              })
              return (
                <button
                  key={r.id}
                  className="rp-row"
                  disabled={!target}
                  onClick={() => target && select(r.threadId, { id: target, fromPanel: true })}
                >
                  <i data-kind={r.status} />
                  <span className="rp-grow">
                    <span className="usage-task">{label.slice(0, 220)}</span>
                    <span className="rp-detail usage-source">{threads.get(r.threadId)}</span>
                    <span className="rp-detail usage-stamp">
                      {labels[r.status]} ·{' '}
                      <time dateTime={new Date(r.createdAt).toISOString()}>
                        {dayLabel(r.createdAt)}, {time}
                      </time>
                    </span>
                  </span>
                  {target && <ArrowUpRight size={16} />}
                </button>
              )
            })}
            {matches.length > limit && (
              <button className="rp-row" onClick={() => show(limit + 10)}>
                Show more tasks
              </button>
            )}
          </div>
        ) : (
          <p className="rp-tip">
            {tasks.length
              ? 'No tasks match this selection.'
              : 'Your requests will appear here. Files sent without text are excluded.'}
          </p>
        )}
      </div>
    </section>
  )
}
