import { useEffect, useState } from 'react'
import { Clock3 } from 'lucide-react'
import { names, type Bot, type Message } from './client'
import { useLiveAnswer } from './live-answer'
import { Avatar } from './marks'
import './progress.css'

declare const __BRANDED__: boolean

export function progressCopy(progress: Message['progress']) {
  if (__BRANDED__ && progress?.doing) return progress.doing
  if (!progress?.phase) return 'Preparing the request'
  const { phase, step, total } = progress
  if (phase === 'board') return 'Checking who’s working on this'
  if (phase === 'memory') return 'Looking through saved notes'
  if (phase === 'review') return 'Putting the answers together'
  if (phase === 'image') return 'Reviewing your image'
  if (phase === 'compare') return 'Writing a separate answer'
  if (phase === 'handoff') return 'Helping another bot'
  if (phase === 'step')
    return (
      'Step ' +
      step +
      ' of ' +
      total +
      (step === total ? ' · Finishing the answer' : ' · Working through the plan')
    )
  return 'Preparing an answer'
}
// Provisional text belongs to the on-demand activity view only.
export function LiveDraft({ message }: { message?: Message }) {
  const preview = useLiveAnswer(message?.progress?.writingId)
  return preview ? (
    <div className="live-answer" aria-busy="true" aria-live="off">
      {preview}
    </div>
  ) : null
}

// `asks`: its question or sign-in waits for the owner, below in the chat.
type WorkingProps = { message: Message; bot?: Bot; asks?: boolean; inspect: () => void }
export function Working(props: WorkingProps) {
  return __BRANDED__ ? <WorkingLine {...props} /> : <WorkingDots {...props} />
}

// One line of words for the job, or "Typing…" when nothing specific is known.
// A new phase or label only changes the words, so the row and icon stay put.
function WorkingLine({ message, bot, asks, inspect }: WorkingProps) {
  const { progress, queued } = message
  const since = progress?.started ?? message.createdAt
  // A quick reply should not flash other words. Clocks can differ by device.
  // What the server knew from the start, such as saving a key, shows at once.
  const [settled, settle] = useState(() => !!progress?.doing || Date.now() - since >= 600)
  const [now, tick] = useState(Date.now)
  useEffect(() => {
    if (settled) return
    const id = window.setTimeout(() => settle(true), 600)
    return () => window.clearTimeout(id)
  }, [settled])
  useEffect(() => {
    const id = window.setTimeout(() => tick(Date.now()), 60000 - (Math.max(0, Date.now() - since) % 60000) + 20)
    return () => window.clearTimeout(id)
  }, [since, now])
  const minutes = Math.max(0, Math.floor((now - since) / 60000))
  const label = queued ? 'Queued for ' + (bot?.name ?? 'reply') : asks ? 'Waiting for you' : progressCopy(progress)
  const provider = progress?.provider ? names[progress.provider] : ''
  const specific = !!progress && (!!progress.doing || (!!progress.phase && progress.phase !== 'answer'))
  const says = asks || (settled && specific)
  // The dots beside the button say that much, so the words are for reading aloud.
  const words = says ? label : 'Typing…'
  const steps = settled && specific && !asks ? (progress.steps ?? 0) : 0
  const note = queued ? label : progress?.fallback && provider ? 'Switched to ' + provider : ''
  const about = [bot?.name, label, provider].filter(Boolean).join(' · ')
  return (
    <button
      type="button"
      className="working live-task"
      data-quiet={(!says && !queued) || undefined}
      onClick={inspect}
      title={about + ' · Task activity'}
      aria-label="View task activity"
      aria-description={about}
    >
      {bot && <Avatar bot={bot} size={26} />}
      {queued ? (
        <Clock3 size={14} />
      ) : (
        <span className="task-words">
          <span>{words}</span>
          {steps > 1 && '\u00a0· '}
          {steps > 1 && <span>{steps + ' steps'}</span>}
          {minutes > 0 && '\u00a0· '}
          {minutes > 0 && (
            <span>
              {minutes < 60 ? minutes + 'm' : Math.floor(minutes / 60) + 'h ' + (minutes % 60) + 'm'}
            </span>
          )}
        </span>
      )}
      {note && <small>{note}</small>}
    </button>
  )
}

function WorkingDots({ message, bot, inspect }: WorkingProps) {
  const { progress, queued } = message
  const since = progress?.started ?? message.createdAt
  const [patient, setPatient] = useState(false)
  useEffect(() => {
    const id = window.setTimeout(() => setPatient(true), Math.max(0, since + 8000 - Date.now()))
    return () => window.clearTimeout(id)
  }, [since])
  const label = queued ? 'Queued for ' + (bot?.name ?? 'reply') : progressCopy(progress)
  const provider = progress?.provider ? names[progress.provider] : ''
  const update = queued
    ? label
    : progress?.fallback && provider
      ? 'Switched to ' + provider
      : patient && progress?.phase && progress.phase !== 'answer'
        ? label
        : ''
  return (
    <button
      type="button"
      className="working live-task"
      onClick={inspect}
      title={[bot?.name, label, provider, 'Task activity'].filter(Boolean).join(' · ')}
      aria-label="View task activity"
      aria-description={[bot?.name, label, provider].filter(Boolean).join(' · ')}
    >
      {bot && <Avatar bot={bot} size={26} />}
      {queued ? (
        <Clock3 size={14} />
      ) : (
        <span className="task-pulse" aria-hidden="true">
          <i />
          <i />
          <i />
        </span>
      )}
      {update && <small>{update}</small>}
    </button>
  )
}
