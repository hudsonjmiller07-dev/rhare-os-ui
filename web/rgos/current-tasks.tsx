import { useRef } from 'react'
import { Activity, ArrowUpRight, ChevronRight, Clock3, ListChecks, Pause, Square } from 'lucide-react'
import type { Snapshot, Thread } from './client'
import { isBackgroundRun } from './background'
import { Avatar } from './marks'
import { progressCopy } from './progress'
import { Panel } from './panels'
import { taskLabels, type CurrentTask, type Group } from './task-index'
import './current-tasks.css'

declare const __BRANDED__: boolean

type Props = {
  inline: boolean
  group?: Group
  open: boolean
  show: (open: boolean) => void
  single?: CurrentTask
  state: Snapshot
  thread: Thread
  inspect: (id: string) => void
  jump: (id: string) => void
  stop: (id: string) => void
}

const clock = new Intl.DateTimeFormat(undefined, {
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
})

export function CurrentTasks({
  inline,
  group,
  open,
  show,
  single,
  state,
  thread,
  inspect,
  jump,
  stop,
}: Props) {
  const launcher = useRef<HTMLButtonElement>(null)
  const paused = group?.paused ?? []
  const pending = group?.working ?? []
  const working = pending.filter((task) => !task.run.queued)
  const queued = pending.filter((task) => task.run.queued)
  const total = paused.length + pending.length
  if (!open && (__BRANDED__ || !total || inline)) return null
  const tasks = [...paused, ...pending]
  const labels = open ? taskLabels(tasks, thread.id, state.threads) : undefined
  // Background jobs remain available in the full list, without announcing
  // themselves or creating a Stop button beside the plain composer.
  const foreground = (task: CurrentTask) => !isBackgroundRun(task.run)
  const waiting = paused.filter(foreground).length
  const active = working.filter(foreground).length
  const later = queued.filter(foreground).length
  const count = waiting + active + later
  const description = [
    waiting && waiting + ' paused',
    active && active + ' in progress',
    later && later + ' queued',
  ]
    .filter(Boolean)
    .join(' · ')

  function close() {
    const composer = document.querySelector<HTMLTextAreaElement>('.send-area .composer textarea')
    show(false)
    // The launcher disappears when the final task finishes during review.
    requestAnimationFrame(() => {
      const target = launcher.current ?? composer
      if (target?.isConnected && document.activeElement === document.body)
        target.focus({ preventScroll: true })
    })
  }

  function row({ run, request, marker, steps }: CurrentTask) {
    const { text, number } = labels!.get(run.id)!
    const label = number ? text + ' · #' + number : text
    const bot = state.bots.find((item) => item.id === marker?.botId)
    const target = marker ?? request
    const anchor = target && state.messages.find((m) => m.id === target.id)
    const go = marker?.status === 'paused' ? 'Show paused message' : 'Show message'
    const time = clock.format(run.createdAt)
    const routes = run.visual ? [run.imageProvider ?? ('chatgpt' as const)] : bot?.order
    const held = routes?.length && routes.every((id) => state.providers[id]?.quotaHold)
    const note = run.retiredSource
      ? 'Earlier shared source · Stop only'
      : run.status === 'paused' && held
        ? 'Usage hold'
        : steps > 1
          ? steps + ' steps'
          : marker?.progress
            ? progressCopy(marker.progress)
            : !marker && run.status === 'working' && !run.queued
              ? (isBackgroundRun(run) ? 'Running in background' : 'Waiting for other bots')
              : (bot?.name ?? thread.title)
    return (
      <div key={run.id} className="ct-row">
        <button
          type="button"
          className="ct-open"
          aria-label={'Task activity for ' + label}
          aria-description={note + ' · ' + time}
          title={'View task activity · ' + label}
          onClick={() => {
            show(false)
            inspect(run.id)
          }}
        >
          {bot && steps === 1 && <Avatar bot={bot} size={29} />}
          <span className="ct-copy">
            <strong>
              {number && <span className="ct-number">#{number}</span>}
              <bdi>{text}</bdi>
            </strong>
            <span className="ct-meta">
              <span dir="auto">{note}</span>
              <time dateTime={new Date(run.createdAt).toISOString()}>{time}</time>
            </span>
          </span>
          <ChevronRight size={15} />
        </button>
        {anchor && (
          <button
            type="button"
            className="ct-jump"
            aria-label={go + ' for ' + label}
            aria-description={time}
            title={go}
            onClick={() => {
              show(false)
              jump(anchor.id)
            }}
          >
            <ArrowUpRight size={16} />
            Chat
          </button>
        )}
      </div>
    )
  }

  function section(items: CurrentTask[], name: string, Icon: typeof Activity) {
    if (!items.length) return null
    return (
      <div className="ct-section" role="group" aria-label={name}>
        <h3>
          <Icon size={15} />
          {name}
          <span>{items.length}</span>
        </h3>
        <div className="rp-card">{items.map(row)}</div>
      </div>
    )
  }

  return (
    <>
      {!__BRANDED__ && !!count && !inline && (
        <div className="ct-controls">
          <button
            type="button"
            ref={launcher}
            className="pill ct-trigger"
            aria-label="Current tasks"
            aria-description={description}
            aria-haspopup="dialog"
            title={'Current tasks · ' + description}
            onClick={() => show(true)}
          >
            <ListChecks size={16} />
            Current tasks
            <b>{count}</b>
            {!!waiting && <span>{waiting} paused</span>}
            <ChevronRight size={14} />
          </button>
          {single && foreground(single) && (
            <button
              type="button"
              className="pill stop-task"
              key={single.run.id}
              onClick={() => stop(single.run.id)}
            >
              <Square size={10} />
              Stop task
            </button>
          )}
        </div>
      )}
      {open && (
        <Panel title="Current tasks" close={close}>
          {total ? (
            <>
              <p className="ct-intro">Open a task to review activity or choose Chat to see its message.</p>
              {section(paused, 'Paused', Pause)}
              {section(working, 'In progress', Activity)}
              {section(queued, 'Queued', Clock3)}
              {tasks.some((task) => task.multiStep) && (
                <p className="rp-note">
                  Resuming or stopping a task affects all its steps, including handoffs.
                </p>
              )}
            </>
          ) : (
            <p role="status" className="rp-note">
              No current tasks
            </p>
          )}
        </Panel>
      )}
    </>
  )
}
