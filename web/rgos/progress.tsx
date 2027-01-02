import { useEffect, useState } from 'react'
import { safeCaption } from '../../rgos/server/work-line.mjs'
import { names, type Bot, type Message } from './client'
import { useLiveAnswer, useWritingStarted } from './live-answer'
import { Avatar } from './marks'
import './progress.css'

export function progressCopy(progress: Message['progress']) {
  if (!progress) return 'Handling it'
  const { phase, note, doing } = progress
  // Older servers can send free-form tool notes or a model's own words.
  // Only fixed descriptions of known work belong beside the bot's face.
  const caption = safeCaption(note)
  if (caption) return caption
  if (phase === 'tool') return 'Handling it'
  if (phase === 'computer') return progress.computer?.question ? 'Waiting for you' : 'Using your computer'
  if (phase === 'board') return 'Checking the team'
  if (phase === 'memory') return 'Reading saved notes'
  if (phase === 'review') return 'Putting it together'
  if (phase === 'image') return 'Reviewing your image'
  if (phase === 'compare') return 'Preparing a comparison'
  if (phase === 'handoff') return 'Checking the handoff'
  if (phase === 'step') return progress.step && progress.step === progress.total ? 'Putting it together' : 'Following the plan'
  if (doing === 'Reading the web page') return 'Reading a web page'
  if (doing === 'Editing the page' || doing === 'Running the routine' || doing === 'Writing your brief' ||
      doing === 'Searching the web' || doing === 'Reading a web page' || doing === 'Applying your update') return doing
  return 'Handling it'
}

// Use the clock only for neutral check-ins. A real change always takes
// precedence. Never infer an action from chat text or a model's draft.
const reminders = ['Getting it done', 'Working on it', 'Still on it']
export function timedCaption(step: string, elapsed: number, writing: boolean) {
  if (step === 'Waiting for you' || step === 'In the queue') return { label: step, delay: 0 }
  if (step === 'Handling it' || step === 'Sending it') {
    if (elapsed < 1800) return { label: 'Handling it', delay: 1800 - elapsed }
    if (step === 'Sending it') return { label: step, delay: 0 }
    elapsed -= 1800
    step = 'Thinking it through'
  }
  if (elapsed >= 5000 && /^(Checked |Ran )/.test(step)) {
    elapsed -= 5000
    step = 'Thinking it through'
  }
  const beat = Math.floor(elapsed / 5000)
  const delay = 5000 - elapsed % 5000
  if (writing) return { label: beat % 2 ? (step === 'Typing' ? 'Putting it together' : 'Typing') : step, delay }
  // Bring the specific action back between check-ins while it is still active.
  const label = beat % 2 ? reminders[Math.floor(beat / 2) % reminders.length] : step
  return { label, delay }
}

function useCaption(step: string, started: number, writing: boolean) {
  const [tick, setTick] = useState(() => ({ step, started, writing, elapsed: 0 }))
  const changed = tick.step !== step || tick.started !== started || tick.writing !== writing
  const label = timedCaption(step, changed ? 0 : tick.elapsed, writing).label
  useEffect(() => {
    // Anchor initial thinking across devices and reloads. A streaming answer
    // or a newly reported tool gets its own full interval on screen.
    const now = Date.now()
    const origin = step === 'Handling it' && started > 0 ? Math.min(started, now) : now
    let timer: number | undefined
    function advance() {
      const elapsed = Math.max(0, Date.now() - origin)
      setTick({ step, started, writing, elapsed })
      const { delay } = timedCaption(step, elapsed, writing)
      if (delay) timer = window.setTimeout(advance, delay)
    }
    advance()
    return () => window.clearTimeout(timer)
  }, [step, started, writing])
  return label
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

type WorkingProps = { message: Message; bot?: Bot; asks?: boolean; inspect: () => void }
export function Working({ message, bot, asks, inspect }: WorkingProps) {
  const { progress, queued } = message
  const writing = useWritingStarted(progress?.writingId)
  const step = queued ? 'In the queue' : asks ? 'Waiting for you'
    : !message.runId ? 'Sending it'
    // A web event can be the last reported step even after the final
    // answer has started streaming. Its old caption must yield to writing.
    : writing ? (progress?.note === 'Typing' ? 'Typing' : 'Putting it together') : progressCopy(progress)
  const label = useCaption(step, progress?.started ?? message.createdAt,
    step === 'Typing' || (step === 'Putting it together' && (writing || progress?.phase === 'tool')))
  const provider = progress?.provider ? names[progress.provider] : ''
  const about = [bot?.name, label, progress?.fallback && provider ? 'Switched to ' + provider : provider]
    .filter(Boolean).join(' · ')
  // Paint each event immediately. Announce only a settled change, without
  // giving the transcript a new entry for each step or each streamed token.
  const [spoken, announce] = useState('')
  useEffect(() => {
    const activity = step === 'Handling it' ? 'Thinking it through' : step
    const timer = window.setTimeout(() => announce([bot?.name, activity].filter(Boolean).join(' · ')), 950)
    return () => window.clearTimeout(timer)
  }, [bot?.name, step])
  return (
    <>
      <button
        type="button"
        className="working live-task"
        onClick={inspect}
        title={about + ' · Task activity'}
        aria-label="View task activity"
        aria-description={about}
        aria-live="off"
      >
        {bot && <span className="at-work"><Avatar bot={bot} size={26} state={queued ? undefined : 'working'} /></span>}
        <span className="task-words">{label}</span>
      </button>
      <span className="task-announcement" role="status" aria-live="polite" aria-atomic="true">{spoken}</span>
    </>
  )
}
