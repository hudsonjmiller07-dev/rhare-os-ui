import { useLayoutEffect, useRef, useState } from 'react'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { type Action, type Routine, type Snapshot, type Thread, failure } from './client'
import { Portrait } from './marks'
import { Panel, Switch } from './panels'
import { useRoster } from './roster'
import { ScheduleText } from './routines'
import './team-routines.css'

const filters = ['All', 'On', 'Off'] as const
// Beyond a week a weekday alone would name the wrong day.
function next(time: number) {
  const far = time - Date.now() > 6 * 86400000
  return new Intl.DateTimeFormat('en-US', {
    weekday: 'short',
    month: far ? 'short' : undefined,
    day: far ? 'numeric' : undefined,
    hour: 'numeric',
    minute: '2-digit',
  }).format(time)
}
const attention = (routine: Routine) => ['error', 'missed'].includes(routine.history[0]?.status ?? '')

export default function TeamRoutines({
  state,
  action,
  close,
  open,
}: {
  state: Snapshot
  action: Action
  close: () => void
  open: (routine: Routine) => void
}) {
  const roster = useRoster(state.threads, true, state)
  const chats = [
    ...roster.pinned,
    ...roster.groups.flatMap((g) => g.chats),
    ...roster.rest,
    ...roster.hidden,
  ].filter((t) => !t.group)
  // Ended one-time messages can no longer be switched on or off.
  const live = (state.routines ?? []).filter((r) => !r.ended)
  const groups = chats
    .map((thread) => ({ thread, all: live.filter((r) => r.threadId === thread.id) }))
    .filter((group) => group.all.length)
  const total = groups.reduce((sum, group) => sum + group.all.length, 0)
  const on = groups.reduce((sum, group) => sum + group.all.filter((r) => !r.paused).length, 0)

  const [filter, choose] = useState<(typeof filters)[number]>('All')
  const [query, search] = useState('')
  // Decided on opening, so switching the last one off does not fold its group.
  const [running] = useState(() => new Set(live.filter((r) => !r.paused).map((r) => r.threadId)))
  const [toggled, fold] = useState<Record<string, boolean>>({})
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set())
  const [stopping, setStopping] = useState<ReadonlySet<string>>(new Set())
  const [errors, setErrors] = useState<Record<string, string>>({})
  const pending = useRef(new Set<string>())
  const latest = useRef(live)
  useLayoutEffect(() => {
    latest.current = live
  })

  async function set(routine: Routine, paused: boolean) {
    if (pending.current.has(routine.id)) return true
    pending.current.add(routine.id)
    setBusy(new Set(pending.current))
    setErrors((rows) => ({ ...rows, [routine.id]: '' }))
    try {
      await action({ type: 'setRoutinePaused', id: routine.id, revision: routine.revision, paused })
      return true
    } catch (e) {
      setErrors((rows) => ({ ...rows, [routine.id]: failure(e) }))
      return false
    } finally {
      pending.current.delete(routine.id)
      setBusy(new Set(pending.current))
    }
  }
  async function switchOff(thread: Thread, routines: Routine[]) {
    setStopping((ids) => new Set(ids).add(thread.id))
    for (const { id } of routines.filter((r) => !r.paused)) {
      const routine = latest.current.find((r) => r.id === id)
      if (routine && !routine.paused && !(await set(routine, true))) break
    }
    setStopping((ids) => new Set([...ids].filter((id) => id !== thread.id)))
  }

  const needle = query.trim().toLowerCase()
  const shown = groups
    .map((group) => ({
      ...group,
      rows: group.all.filter(
        (r) =>
          (filter === 'All' || (filter === 'On') !== r.paused) &&
          (!needle ||
            [r.title, r.prompt, group.thread.title].some((text) => text.toLowerCase().includes(needle))),
      ),
    }))
    // A failure stays on screen even when the filter no longer matches its row.
    .filter((group) => group.rows.length || group.all.some((r) => errors[r.id]))

  return (
    <Panel
      title="Team routines"
      description="Every bot’s scheduled work. Switch on what you want running."
      close={close}
    >
      <div className="tr">
        {total > 0 && (
          <>
            <p className="tr-count" role="status">
              {on} on · {total - on} off
            </p>
            <div className="tr-filters" role="group" aria-label="Show routines">
              {filters.map((value) => (
                <button
                  type="button"
                  key={value}
                  aria-pressed={filter === value}
                  onClick={() => choose(value)}
                >
                  {value}
                </button>
              ))}
            </div>
            <input
              className="rp-input"
              type="search"
              aria-label="Search routines"
              placeholder="Search routines…"
              autoComplete="off"
              value={query}
              onChange={(e) => {
                search(e.target.value)
                // Every new search starts with its matches showing.
                fold((rows) =>
                  Object.fromEntries(Object.entries(rows).filter(([key]) => !key.startsWith('search:'))),
                )
              }}
            />
          </>
        )}
        {!total ? (
          <p className="tr-empty">No routines yet. Ask any bot to set one up.</p>
        ) : (
          !shown.length && <p className="tr-empty">Nothing matches.</p>
        )}
        {shown.map(({ thread, all, rows }) => {
          const key = (needle ? 'search:' : '') + thread.id
          const expanded = toggled[key] ?? (!!needle || total <= 30 || running.has(thread.id))
          const active = all.filter((r) => !r.paused).length
          const switchingOff = stopping.has(thread.id)
          const count = active + ' of ' + all.length + ' on'
          return (
            <section key={thread.id} className="rp-card tr-group" aria-label={thread.title}>
              <div className="tr-head">
                <h3>
                  <button
                    type="button"
                    aria-expanded={expanded}
                    onClick={() => fold({ ...toggled, [key]: !expanded })}
                  >
                    <Portrait bots={state.bots} thread={thread} size={28} />
                    <span className="tr-name">
                      <b dir="auto">{thread.title}</b> <small>{count}</small>
                    </span>
                    {expanded ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                  </button>
                </h3>
                {(active > 0 || switchingOff) && (
                  <button
                    type="button"
                    className="tr-off"
                    aria-label={'Switch all off · ' + thread.title}
                    disabled={switchingOff || all.some((r) => busy.has(r.id))}
                    onClick={() => void switchOff(thread, all)}
                  >
                    Switch all off
                  </button>
                )}
              </div>
              {expanded && (
                <ul>
                  {all
                    .filter((r) => rows.includes(r) || errors[r.id])
                    .map((r) => (
                      <li key={r.id} aria-label={r.title}>
                        <div className="tr-row">
                          <button
                            type="button"
                            className="tr-title"
                            aria-description={'Open in ' + thread.title}
                            onClick={() => open(r)}
                          >
                            {r.title}
                          </button>
                          <Switch
                            label={r.title + ' · ' + thread.title}
                            value={!r.paused}
                            disabled={
                              switchingOff ||
                              busy.has(r.id) ||
                              (r.frequency === 'webhook' && r.paused && !r.webhook?.configured)
                            }
                            change={() => void set(r, !r.paused)}
                          />
                        </div>
                        <p className="rp-detail">
                          <ScheduleText schedule={r} />
                        </p>
                        {!r.paused && r.nextAt != null && <p className="rp-detail">Next: {next(r.nextAt)}</p>}
                        {attention(r) && <p className="tr-attention">Needs attention</p>}
                        {errors[r.id] && <div role="alert">{errors[r.id]}</div>}
                      </li>
                    ))}
                </ul>
              )}
            </section>
          )
        })}
      </div>
    </Panel>
  )
}
