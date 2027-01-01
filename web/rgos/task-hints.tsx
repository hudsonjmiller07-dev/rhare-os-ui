import { useEffect, useState } from 'react'
import { ChevronRight, X } from 'lucide-react'
import { relatedTasks } from './team-matches'
import type { Task } from './work-board'
import { request } from './client'
import './task-hints.css'

const stages = {
  active: 'In progress',
  working: 'Working',
  done: 'Completed',
  review: 'Needs review',
  blocked: 'Blocked',
  released: 'Released',
}
export type BoardWatch = { scope: string; member: string }
const preference = 'rgos:task-hints:v1'
const path = '/api/team-tasks'
export function readWatch(): BoardWatch | undefined {
  try {
    const saved = JSON.parse(sessionStorage.getItem(preference) ?? 'null')
    if (typeof saved?.scope === 'string' && typeof saved?.member === 'string')
      return { scope: saved.scope, member: saved.member }
  } catch {
    /* Private browsing can restrict session storage. */
  }
}
export function writeWatch(value?: BoardWatch) {
  try {
    if (value) sessionStorage.setItem(preference, JSON.stringify(value))
    else sessionStorage.removeItem(preference)
  } catch {
    /* Remain active in the current view only. */
  }
}
// Never transmit the draft or any of its terms. Fetch the same recent list
// as the board and drop previous results after any access or scope change.
export function TaskHints({
  watch,
  csrf,
  draft,
  open,
}: {
  watch: BoardWatch
  csrf: string
  draft: string
  open: (task?: Task) => void
}) {
  const [rows, setRows] = useState<Task[]>([])
  const [issue, problem] = useState(false)
  const [dismissed, hide] = useState('')
  useEffect(() => {
    const abort = new AbortController()
    let timer: number | undefined
    let busy = false
    async function refresh() {
      if (document.hidden || busy || abort.signal.aborted) return
      busy = true
      window.clearTimeout(timer)
      const read = new AbortController()
      const cancel = () => read.abort()
      const timeout = window.setTimeout(cancel, 16000)
      abort.signal.addEventListener('abort', cancel, { once: true })
      try {
        const signal = read.signal
        const result = await request<{ tasks: Task[]; member: { id: string } }>(
          path,
          { action: 'list', scope: watch.scope },
          csrf,
          signal,
        )
        if (signal.aborted || document.hidden) return
        if (result.member.id !== watch.member) throw Error()
        setRows(result.tasks.filter((item) => item.stage !== 'released'))
        problem(false)
      } catch {
        if (!abort.signal.aborted) {
          setRows([])
          problem(true)
        }
      } finally {
        abort.signal.removeEventListener('abort', cancel)
        window.clearTimeout(timeout)
        busy = false
        if (!abort.signal.aborted) timer = window.setTimeout(refresh, 20000)
      }
    }
    function visible() {
      if (document.hidden) setRows([])
      else void refresh()
    }
    void refresh()
    document.addEventListener('visibilitychange', visible)
    return () => {
      abort.abort()
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', visible)
    }
  }, [watch, csrf])
  const title = draft.trim().split('\n')[0].slice(0, 280)
  if (!title || title.length < 5) return null
  const match = relatedTasks(title, rows)[0]
  const key = match ? match.id + '-' + match.revision : 'unavailable'
  if ((!issue && !match) || dismissed === key) return null
  return (
    <div className="task-hint">
      <button
        onClick={() => open(match)}
        aria-label={match ? 'Review possible duplicate' : 'Check team task access'}
      >
        {match ? (
          <span>
            <strong>
              {stages[match.stage]} · <bdi>{match.owner}</bdi>
            </strong>
            <span>
              <bdi>{match.project}</bdi> · <bdi>{match.title}</bdi>
            </span>
          </span>
        ) : (
          <span>Couldn’t check for duplicate work. Reopen Team tasks.</span>
        )}
        <ChevronRight size={16} />
      </button>
      <button aria-label="Dismiss task suggestion" onClick={() => hide(key)}>
        <X size={14} />
      </button>
    </div>
  )
}
