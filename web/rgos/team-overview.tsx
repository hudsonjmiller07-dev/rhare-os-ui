import { useMemo, type ReactNode } from 'react'
import {
  CircleDashed,
  CircleAlert,
  CircleCheck,
  Clock3,
  Folders,
  Layers2,
  List,
  Eye,
  Bot,
} from 'lucide-react'
import { projectKey } from '../../rgos/server/project-key.mjs'
import type { Task } from './work-board'
import { findOverlaps } from './team-matches'
import './team-overview.css'

type Status = Task['stage']
type Filter = Status | 'all' | 'unassigned' | 'overlap' | 'ongoing'
type Mode = 'recent' | 'bots' | 'projects'
export type TaskQuery = { search: string; filter: Filter; mode: Mode }
type Props = {
  tasks: Task[]
  truncated: boolean
  stages: Record<Status, string>
  query: TaskQuery
  change: (query: TaskQuery) => void
  row: (item: Task) => ReactNode
}
const modes = [
  { key: 'recent', label: 'Recent', Icon: List },
  { key: 'bots', label: 'Bots', Icon: Bot },
  { key: 'projects', label: 'Projects', Icon: Folders },
] as const
const metrics = [
  { key: 'ongoing', label: 'In progress', Icon: CircleDashed },
  { key: 'blocked', label: 'Blocked', Icon: CircleAlert },
  { key: 'review', label: 'Review', Icon: Eye },
  { key: 'done', label: 'Done', Icon: CircleCheck },
] as const
function counts(tasks: Task[]) {
  const total = { active: 0, working: 0, review: 0, blocked: 0, done: 0, released: 0 }
  for (const item of tasks) total[item.stage]++
  return { ...total, ongoing: total.active + total.working, tracked: tasks.length - total.released }
}
function grouped(tasks: Task[], mode: Mode) {
  const groups = new Map<string, { title: string; rows: Task[] }>()
  for (const item of tasks) {
    const bot = mode === 'bots'
    const assigned = item.stage !== 'released' && item.agent
    const key = bot ? (assigned ? 'bot:' + assigned : 'unassigned') : projectKey(item.project)
    const title = bot ? assigned || 'No bot assigned' : item.project
    const group = groups.get(key) ?? { title, rows: [] }
    group.rows.push(item)
    groups.set(key, group)
  }
  // Keep active bot assignments above the catch-all section.
  const unassigned = groups.get('unassigned')
  if (mode === 'bots' && unassigned) {
    groups.delete('unassigned')
    groups.set('unassigned', unassigned)
  }
  return [...groups]
}
export default function TeamOverview({ tasks, truncated, stages, query, change, row }: Props) {
  const { filter, search, mode } = query
  const overlaps = useMemo(() => findOverlaps(tasks), [tasks])
  const term = projectKey(search)
  const matches = useMemo(
    () =>
      term
        ? tasks.filter((item) =>
            projectKey([item.project, item.title, item.owner, item.agent, item.evidence].join(' ')).includes(
              term,
            ),
          )
        : tasks,
    [tasks, term],
  )
  const n = counts(matches)
  const possible = matches.filter((item) => overlaps.has(item.id))
  const visible = matches.filter(
    (item) =>
      filter === 'all' ||
      (filter === 'unassigned'
        ? !item.agent || item.stage === 'released'
        : filter === 'overlap'
          ? overlaps.has(item.id)
          : filter === 'ongoing'
            ? item.stage === 'working' || item.stage === 'active'
            : item.stage === filter),
  )
  const choose = (next: Filter) => change({ ...query, filter: next === filter ? 'all' : next })
  return (
    <>
      <div className="wo-summary">
        <div className="wb-line">
          <strong>
            {n.done} of {n.tracked} complete
          </strong>
          <span>
            {term ? 'Search results' : truncated ? 'Latest 200' : 'All tasks'}
            {n.released > 0 ? ' · ' + n.released + ' released' : ''}
          </span>
        </div>
        <div
          className="wo-meter"
          role="progressbar"
          aria-label="Task completion"
          aria-valuetext={n.done + ' of ' + n.tracked + ' complete, excluding released tasks'}
          aria-valuenow={n.tracked ? Math.round((100 * n.done) / n.tracked) : 0}
        >
          {metrics.map(
            ({ key }) =>
              n[key] > 0 && <span key={key} className={'wo-' + key} style={{ flexGrow: n[key] }} />,
          )}
        </div>
        <div className="wo-metrics">
          {metrics.map(({ key, label, Icon }) => (
            <button
              key={key}
              className={'wo-' + key}
              aria-pressed={filter === key}
              aria-label={
                'Show ' +
                (key === 'ongoing' ? 'in progress and working' : stages[key].toLowerCase()) +
                ' tasks'
              }
              aria-description={n[key] + ' tasks'}
              onClick={() => choose(key)}
            >
              <span>
                <Icon size={15} />
                {n[key]}
              </span>
              {label}
            </button>
          ))}
        </div>
        {(!!possible.length || filter === 'overlap') && (
          <button
            className="wo-overlaps"
            aria-pressed={filter === 'overlap'}
            onClick={() => choose('overlap')}
          >
            <Layers2 size={15} />
            Possible overlap · {possible.length} {possible.length === 1 ? 'task' : 'tasks'}
          </button>
        )}
      </div>
      <div className="wo-modes" role="group" aria-label="Group tasks">
        {modes.map(({ key, label, Icon }) => (
          <button key={key} aria-pressed={mode === key} onClick={() => change({ ...query, mode: key })}>
            <Icon size={15} />
            {label}
          </button>
        ))}
      </div>
      <div className="wb-filters">
        <input
          className="rp-input"
          type="search"
          aria-label="Search tasks"
          placeholder="Project, task, bot or note"
          value={search}
          onChange={(e) => change({ ...query, search: e.target.value })}
        />
        <select
          aria-label="Filter tasks"
          className="rp-input"
          value={filter}
          onChange={(e) => change({ ...query, filter: e.target.value as Filter })}
        >
          <option value="all">All tasks ({matches.length})</option>
          <option value="unassigned">No bot assigned</option>
          <option value="overlap">Possible overlap ({possible.length})</option>
          <option value="ongoing">In progress + working ({n.ongoing})</option>
          {(Object.keys(stages) as Status[]).map((key) => (
            <option key={key} value={key}>
              {stages[key]} ({n[key]})
            </option>
          ))}
        </select>
      </div>
      {truncated && <p>Showing the latest 200. Check a new task to find an older exact match.</p>}
      {filter === 'overlap' && (
        <p>
          Similar titles in the same project, excluding released work. Check the tasks before starting
          another. Clear search to see related titles outside your results.
        </p>
      )}
      {(term || filter !== 'all') && (
        <div className="wb-line wo-result">
          <span role="status">
            {visible.length} {visible.length === 1 ? 'result' : 'results'}
          </span>
          <button className="wb-link" onClick={() => change({ mode, search: '', filter: 'all' })}>
            Clear filters
          </button>
        </div>
      )}
      {!visible.length ? (
        <div className="wb-empty">
          <Clock3 size={22} />
          <strong>No matches</strong>
          <p>Try another search or filter.</p>
        </div>
      ) : mode === 'recent' ? (
        <div className="wb-list">{visible.map((item) => row(item))}</div>
      ) : (
        grouped(visible, mode).map(([key, { title, rows }]) => {
          const totals = counts(rows)
          const parts = [
            totals.working && totals.working + ' working',
            totals.active && totals.active + ' in progress',
            totals.blocked && totals.blocked + ' blocked',
            totals.review && totals.review + ' for review',
            totals.done && totals.done + ' done',
            totals.released && totals.released + ' released',
          ].filter(Boolean)
          return (
            <section className="wo-group" key={key} aria-label={title}>
              <header>
                <h3>
                  <bdi>{title}</bdi>
                </h3>
                <p>{parts.join(' · ')}</p>
              </header>
              <div className="wb-list">{rows.map((item) => row(item))}</div>
            </section>
          )
        })
      )}
    </>
  )
}
