import { useState } from 'react'
import type { Run, Snapshot } from '../client'

const palette = ['#3d84f7', '#e8963a', '#4fb59a', '#8b5cf6', '#e5539b', '#8a8f98']
const views = [
  ['source', 'By source'],
  ['bot', 'By bot'],
  ['routine', 'By routine'],
] as const
type View = (typeof views)[number][0]
const date = (at: Date) => at.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })

/** Where this week's tasks came from, counted from the workspace itself. */
export function WeekUsage({ state }: { state: Snapshot }) {
  const [view, show] = useState<View>('source')
  const today = new Date()
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 6)
  // The same tasks as the history below: requests with text, without imported notes.
  const sent = new Set(state.messages.filter((m) => !m.botId && !m.steer && m.text).map((m) => m.runId))
  const runs = state.runs.filter((run) => !run.importedNote && sent.has(run.id) && run.createdAt >= start.getTime())
  const threads = new Map(state.threads.map((t) => [t.id, t]))
  const bots = new Map(state.bots.map((b) => [b.id, b.name]))
  // The run keeps its routine ID even after its receipt leaves the recent history.
  const byId = new Map(state.routines?.map((r) => [r.id, r.title]))
  const routines = new Map(
    (state.routines ?? []).flatMap((r) => r.history.flatMap((h) => (h.runId ? [[h.runId, r.title] as const] : []))),
  )
  const label = (run: Run) => {
    const thread = threads.get(run.threadId)
    const routine = run.routineId ? (byId.get(run.routineId) ?? 'Former routine') : routines.get(run.id)
    if (view === 'routine') return routine
    if (view === 'source') return routine ? 'Routines' : thread?.group ? 'Group chats' : 'You'
    return thread?.group ? 'Group chats' : (bots.get(thread?.botIds[0] ?? '') ?? 'Other')
  }
  const totals = new Map<string, number>()
  for (const run of runs) {
    const name = label(run)
    if (name) totals.set(name, (totals.get(name) ?? 0) + 1)
  }
  const ranked = [...totals].sort((a, b) => b[1] - a[1])
  const parts =
    ranked.length > palette.length
      ? [...ranked.slice(0, 5), ['Everything else', ranked.slice(5).reduce((sum, [, n]) => sum + n, 0)] as const]
      : ranked
  return (
    <section className="rp-section wu" data-setting="This week">
      <h3 tabIndex={-1}>This week</h3>
      <div className="rp-card">
        <div className="wu-top">
          <div>
            <strong>{runs.length.toLocaleString()}</strong>
            <span className="rp-detail">
              {runs.length === 1 ? 'task' : 'tasks'} · {date(start)} – {date(today)}
            </span>
          </div>
          <div className="wu-views" role="group" aria-label="Group tasks">
            {views.map(([id, name]) => (
              <button key={id} type="button" aria-pressed={view === id} onClick={() => show(id)}>
                {name}
              </button>
            ))}
          </div>
        </div>
        <div className="wu-bar" aria-hidden="true">
          {parts.map(([name, n], i) => (
            <i key={name} style={{ flexGrow: n, background: palette[i] }} />
          ))}
        </div>
        {parts.length ? (
          <ul className="wu-legend">
            {parts.map(([name, n], i) => (
              <li key={name}>
                <i style={{ background: palette[i] }} />
                <bdi>{name}</bdi>
                <span>{n.toLocaleString()}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="rp-detail">
            {view === 'routine' && runs.length ? 'No routines ran this week.' : 'No tasks this week.'}
          </p>
        )}
      </div>
    </section>
  )
}
