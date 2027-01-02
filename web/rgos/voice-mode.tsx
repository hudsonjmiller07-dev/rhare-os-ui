import { steeringLabel } from './task-index'
import { useCallback, useEffectEvent, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import {
  AudioLines,
  Check,
  ListChecks,
  Mic,
  MicOff,
  Pause,
  Phone,
  PhoneOff,
  Play,
  Send,
  Square,
  Volume2,
  VolumeX,
} from 'lucide-react'
import { names, type Action, type Bot, type Model, type Snapshot, type Thread } from './client'
import { Avatar } from './marks'
import { Panel, Switch } from './panels'
import { useReadAloud } from './read-aloud'
import { Recognition, problems, type Recognizer } from './voice-input'
import './voice-mode.css'

type Props = {
  state: Snapshot
  thread: Thread
  bot: Bot
  action: Action
  model?: Model
  call?: boolean
  answerQuestions?: (id: string) => void
  close: () => void
}

const maxTurns = 5
type Session = {
  auto: boolean
  turns: number
  timer?: number
  mic?: Recognizer
  reviewing?: boolean
  pending?: string
  reading?: string
  started: number
}
type Exchange = { id: string; words: string; reply: string; provider: Model }
type Stage =
  | 'ready'
  | 'starting'
  | 'listening'
  | 'review'
  | 'waiting'
  | 'speaking'
  | 'silent'
  | 'next'
  | 'paused'
  | 'questions'
  | 'done'
const headings: Record<Stage, string> = {
  ready: 'Ready to talk',
  starting: 'Opening microphone…',
  listening: 'Listening',
  review: 'Review your message',
  waiting: 'Waiting for a reply…',
  speaking: 'Reading reply',
  silent: 'Reply ready',
  next: 'Your turn next',
  paused: 'Voice paused',
  questions: 'Voice paused',
  done: 'Turn complete',
}
// Some devices can pick up the tail of their own playback. Require review
// for phrases repeated from the previous reply, even in hands-free mode.
function repeated(answer: string, words: string) {
  const plain = (s: string) =>
    s
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim()
  const heard = plain(words)
  return !heard || (' ' + plain(answer) + ' ').includes(' ' + heard + ' ')
}

export default function VoiceMode({
  state,
  thread,
  bot,
  model,
  action,
  call = false,
  answerQuestions,
  close,
}: Props) {
  const { supported, read, stop } = useReadAloud(bot.id)
  const [stage, setStage] = useState<Stage>('ready')
  const [auto, handsFree] = useState(call)
  const [muted, setMuted] = useState(false)
  const [turn, count] = useState(0)
  const [text, edit] = useState('')
  const [answer, reply] = useState('')
  const [note, explain] = useState('')
  const [runId, track] = useState('')
  const [history, saveTurn] = useState<Exchange[]>([])
  const [seconds, setSeconds] = useState(0)
  const [stopping, stopPending] = useState(false)
  const current = useRef<Session | null>(null)
  const lastReply = useRef('')
  const controls = useRef<HTMLDivElement>(null)
  const [scope] = useState(() => [thread.id, bot.id, bot.name, model, ...bot.order].join('\0'))
  const noVoice = 'No on-device voice available. You can still speak and read replies as text.'
  const blocked =
    thread.group || thread.botIds.length !== 1 || thread.botIds[0] !== bot.id
      ? 'Choose a one-to-one chat for Voice mode.'
      : scope !== [thread.id, bot.id, bot.name, model, ...bot.order].join('\0') ||
          (model && !bot.order.includes(model))
        ? 'The bot or its models changed. Close and reopen Voice mode to continue.'
        : typeof Recognition !== 'function' || !window.isSecureContext
          ? 'Speech recognition isn’t available here. Try a supported browser over HTTPS or localhost.'
          : !supported && !muted
            ? noVoice
            : !bot.order.some((id) => state.providers[id]?.ready)
              ? 'Connect an allowed subscription for this bot before starting.'
              : !bot.order.some((id) => state.providers[id]?.ready && !state.providers[id].quotaHold)
                ? 'Usage limit reached. Check your subscriptions before starting Voice mode.'
                : state.storage?.state === 'critical'
                  ? 'Free up space on your RGOS host before starting.'
                  : ''

  // Invalidate the owner of all callbacks before calling either browser API.
  // Abort, cancel, and old promises can still synchronously dispatch events.
  const release = useCallback(() => {
    const session = current.current
    current.current = null
    window.clearTimeout(session?.timer)
    const mic = session?.mic
    if (mic) {
      mic.onstart = mic.onresult = mic.onend = mic.onerror = null
      try {
        mic.abort()
      } catch {
        // The browser already released this input.
      }
    }
    stop()
  }, [stop])

  const pause = useCallback(
    (reason = '') => {
      const session = current.current
      if (!session) return
      release()
      handsFree(call && session.auto)
      edit('')
      explain(reason)
      setStage('paused')
    },
    [release, call],
  )

  useLayoutEffect(() => {
    // Review has already released the mic and disabled automatic sending.
    // Keep the owner's unsent edits in this panel when they switch apps.
    const interrupt = (reason: string) => {
      if (!current.current?.reviewing) pause(reason)
    }
    const away = () => interrupt('Voice stops when you leave this screen. Sent messages stay in chat.')
    const visibility = () => {
      if (document.hidden) away()
    }
    const offline = () => interrupt('Connection lost. Check the chat before starting again.')
    document.addEventListener('visibilitychange', visibility)
    window.addEventListener('pagehide', away)
    window.addEventListener('rgos:window-hidden', away)
    window.addEventListener('offline', offline)
    return () => {
      document.removeEventListener('visibilitychange', visibility)
      window.removeEventListener('pagehide', away)
      window.removeEventListener('rgos:window-hidden', away)
      window.removeEventListener('offline', offline)
      release()
    }
  }, [pause, release])
  useLayoutEffect(() => {
    if (blocked) pause()
  }, [blocked, pause])

  const asking = stage === 'questions'
  const question = asking
    ? state.messages.find(
        (m) => m.runId === runId && m.threadId === thread.id && m.botId === bot.id && m.clarification,
      )
    : undefined
  const pendingQuestions =
    question?.clarification &&
    !question.clarification.answeredBy &&
    !blocked &&
    state.runs.some((run) => run.id === runId && run.status === 'done' && !run.excluded && !run.recallBlocked)
  useLayoutEffect(() => {
    if (asking && !pendingQuestions) stop()
  }, [asking, pendingQuestions, stop])
  const idle = stage === 'ready' || stage === 'paused' || stage === 'done' || asking
  useLayoutEffect(() => {
    const session = current.current
    if (idle || !session) return
    const timer = window.setInterval(() => {
      if (current.current === session) setSeconds(Math.floor((performance.now() - session.started) / 1000))
    }, 1000)
    return () => window.clearInterval(timer)
  }, [idle])
  useLayoutEffect(() => {
    const row = controls.current
    if (!row) return
    // Keep End and Pause reachable on a short screen as the transcript grows.
    if (!idle || asking) row.scrollIntoView({ block: 'nearest' })
    if (document.activeElement === document.body) row.focus({ preventScroll: true })
  }, [stage, idle, asking])

  function timeout(session: Session, delay: number, fn: () => void) {
    window.clearTimeout(session.timer)
    session.timer = window.setTimeout(() => {
      if (current.current === session) fn()
    }, delay)
  }

  async function send(session: Session, words: string) {
    if (current.current !== session || document.hidden || blocked || session.pending || session.mic) return
    words = words.trim()
    if (!words || words.length > 16000) return
    session.reviewing = false
    session.pending = 'sending'
    stopPending(false)
    session.turns++
    setStage('waiting')
    edit(words)
    explain('')
    timeout(session, 120000, () => pause('Still waiting. Check the message in chat before trying again.'))
    try {
      const result = await action({
        type: 'send',
        text: words,
        botId: bot.id,
        threadId: thread.id,
        model,
        requestId: crypto.randomUUID(),
      })
      if (current.current !== session) return
      if (!result.runId || result.threadId !== thread.id) throw Error()
      session.pending = result.runId
      track(result.runId)
    } catch {
      if (current.current === session) pause('Couldn’t confirm the send. Check chat before sending again.')
    }
  }

  function listen(session: Session) {
    if (current.current !== session || !Recognition || document.hidden || blocked) return
    setStage('starting')
    count(session.turns + 1)
    edit('')
    explain('')
    reply('')
    let words = ''
    let final = false
    try {
      if (window.speechSynthesis?.speaking || window.speechSynthesis?.pending)
        return pause('Audio is still playing. Wait for it to finish before starting again.')
      const mic = new Recognition()
      session.mic = mic
      const active = () => current.current === session && session.mic === mic && !document.hidden
      mic.lang = navigator.language
      mic.continuous = false
      mic.interimResults = true
      mic.onstart = () => {
        if (active()) setStage('listening')
      }
      mic.onerror = ({ error }) => {
        if (active()) pause(problems[error] || 'Speech recognition stopped. Try again or use the keyboard.')
      }
      mic.onresult = ({ results }) => {
        if (!active()) return
        // Each event is the full current hypothesis. Never append a corrected
        // interim transcript, or send on the first of several final events.
        const parts = Array.from(results)
        words = parts
          .map((p) => p[0]?.transcript?.trim() ?? '')
          .join(' ')
          .trim()
        final = parts.length > 0 && parts.every((p) => p.isFinal === true)
        edit(words)
      }
      mic.onend = () => {
        if (!active()) return
        session.mic = undefined
        window.clearTimeout(session.timer)
        if (!words) return pause(problems['no-speech'])
        if (session.auto && final && words.length <= 16000 && !repeated(lastReply.current, words)) {
          void send(session, words)
        } else {
          if (session.auto) explain('Check what the microphone picked up before sending.')
          session.auto = false
          session.reviewing = true
          handsFree(false)
          setStage('review')
        }
      }
      timeout(session, 45000, () => pause('Listening timed out. Nothing was sent.'))
      mic.start()
    } catch {
      pause('Couldn’t start speech recognition. Check browser permissions and try again.')
    }
  }

  function start() {
    if (blocked || current.current || document.hidden) return
    const session = { auto, turns: 0, started: performance.now() }
    setSeconds(0)
    if (stage !== 'paused') saveTurn([])
    current.current = session
    listen(session)
  }

  function finish() {
    const session = current.current
    if (!session?.mic) return
    // An explicit end to dictation always allows review. Some browsers
    // deliver the final text asynchronously after stop().
    session.auto = false
    handsFree(false)
    try {
      session.mic.stop()
    } catch {
      pause('Couldn’t finish dictation. Nothing was sent.')
    }
  }

  // Stop only a confirmed run in this chat. Ending a call is deliberately
  // different: no microphone or playback survives, but submitted work can finish.
  async function interruptRequest() {
    const session = current.current
    if (!session || stopping || !runId || session.pending !== runId) return
    stopPending(true)
    try {
      await action({ type: 'stop', runId })
      if (current.current === session && session.pending === runId) pause('Request stopped.')
    } catch {
      if (current.current === session && session.pending === runId)
        pause('Couldn’t confirm the stop. Check the task in chat.')
    }
  }

  function finishTurn(session: Session) {
    release()
    handsFree(call && session.auto)
    setStage('done')
    if (session.auto && session.turns >= maxTurns)
      explain('Five turns complete. Start a new session to continue.')
  }

  // A silent reply has no audible cue for another turn. Keep the mic off
  // until the owner asks, even if playback just ended and a timer is armed.
  function silentReply(session: Session) {
    session.reading = undefined
    window.clearTimeout(session.timer)
    if (!session.auto || session.turns >= maxTurns) return finishTurn(session)
    stop()
    setStage('silent')
  }

  function toggleSpeaker() {
    setMuted(!muted)
    if (muted) return
    const session = current.current
    if (session && (session.reading || stage === 'next')) silentReply(session)
    else stop() // Includes a question announcement after the mic session has ended.
  }

  function interrupt() {
    const session = current.current
    if (!session?.reading || stage !== 'speaking') return
    session.reading = undefined
    window.clearTimeout(session.timer)
    stop()
    // Only this explicit Talk action can interrupt playback and reopen
    // the microphone. Never restart on a late cancellation event.
    if (session.turns >= maxTurns) return finishTurn(session)
    listen(session)
  }

  // The chat can also receive routine results, handoffs or another device's
  // messages. Only the final answer to this exact request can start playback.
  const receive = useEffectEvent(() => {
    const session = current.current
    if (!session || !runId || session.pending !== runId || document.hidden || blocked) return
    const run = state.runs.find((r) => r.id === runId && r.threadId === thread.id)
    if (!run || run.status === 'working') return
    if (run.status !== 'done') {
      pause(
        run.status === 'paused'
          ? 'The request paused. Check your subscriptions and resume it in chat.'
          : 'The request stopped or failed. Check chat for details.',
      )
      return
    }
    const rows = state.messages.filter((m) => m.runId === runId && m.threadId === thread.id)
    const owner = rows.find((m) => !m.botId)
    // What the working bot took mid-turn has no reply of its own: the running turn answers it in chat.
    if (owner?.steer === 'seen') {
      session.pending = undefined
      finishTurn(session)
      return
    }
    const botReply = rows.findLast((m) => m.botId === bot.id && m.status === 'done')
    if (
      !owner ||
      owner.text !== text ||
      !botReply?.text.trim() ||
      !botReply.provider ||
      !bot.order.includes(botReply.provider)
    )
      return pause('Couldn’t verify the reply. Read it in chat.')
    session.pending = undefined
    const provider = botReply.provider
    const questions = botReply.clarification?.questions.map((item, i) => i + 1 + '. ' + item.question)
    saveTurn((turns) => [
      ...turns.slice(1 - maxTurns),
      { id: runId, words: owner.text, reply: [botReply.text, ...(questions ?? [])].join('\n'), provider },
    ])
    // A form is a decision point. Never feed its introduction into the
    // hands-free loop or send the next utterance as an unrelated request.
    if (questions) {
      release()
      setStage('questions')
      if (!muted && !botReply.clarification?.answeredBy && !run.excluded && !run.recallBlocked)
        read(
          questions.length === 1
            ? 'Voice paused. Answer one question in chat.'
            : 'Voice paused. Answer the questions in chat.',
        )
      return
    }
    reply(botReply.text)
    if (muted) return silentReply(session)
    session.reading = runId
    lastReply.current = botReply.text
    setStage('speaking')
    timeout(session, 180000, () => pause('Playback timed out. Read the rest in chat.'))
    read(botReply.text, (ok, spoken) => {
      if (current.current !== session || session.reading !== runId || document.hidden) return
      session.reading = undefined
      if (!ok) return pause('Couldn’t play the reply with a local voice. Read it in chat.')
      if (spoken) lastReply.current = spoken
      if (session.auto && session.turns < maxTurns) {
        setStage('next')
        timeout(session, 850, () => listen(session))
      } else finishTurn(session)
    })
  })
  useLayoutEffect(() => {
    if (!runId || current.current?.pending !== runId) return
    // Let the chat commit the snapshot and finish any teardown before
    // starting browser playback. A close or pause revokes this turn.
    queueMicrotask(() => {
      if (current.current?.pending === runId) receive()
    })
  }, [runId, state])

  const reviewing = stage === 'review'
  const listening = stage === 'listening'
  const speaking = stage === 'speaking'
  const waiting = stage === 'waiting'
  const latest = history.at(-1)
  const activeRun = waiting ? state.runs.find((run) => run.id === runId && run.status === 'working') : undefined
  const delivery = steeringLabel(state.messages, activeRun) || (activeRun?.queued ? 'Queued in chat' : undefined)
  const cancellable =
    waiting &&
    state.runs.some((run) => run.id === runId && run.threadId === thread.id && run.status === 'working')
  const route = [model || bot.order[0], ...bot.order.filter((id) => id !== (model || bot.order[0]))]
  const Icon = blocked
    ? MicOff
    : asking
      ? ListChecks
      : speaking
        ? Volume2
        : stage === 'waiting'
          ? AudioLines
          : reviewing || stage === 'done' || stage === 'silent'
            ? Check
            : Mic
  function end() {
    release()
    close()
  }
  return (
    <Panel title={call ? 'Voice call' : 'Voice mode'} close={end}>
      <div className={call ? 'vm vm-call' : 'vm'} data-stage={stage}>
        <div className="vm-target">
          {!call && <Avatar bot={bot} size={34} />}
          <div>
            <strong dir="auto">{bot.name}</strong>
            <span>{route.map((id) => names[id]).join(' → ')}</span>
          </div>
          {!idle && (
            <small>
              {call && (
                <time>{Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0')} · </time>
              )}
              {auto ? (call ? 'Turn ' : 'Hands-free · ') + turn + ' / ' + maxTurns : 'Review first'}
            </small>
          )}
        </div>
        <div className="vm-orb" aria-hidden="true">
          <div>{call ? <Avatar bot={bot} size={66} /> : <Icon size={29} strokeWidth={1.9} />}</div>
          {[1, 2].map((side) => (
            <span key={side}>
              {[9, 20, 35, 15, 30, 24, 10, 18, 6].map((height, index) => (
                <i
                  key={index}
                  style={
                    {
                      height,
                      '--delay': -(side * 3 + index * 1.3) / 10 + 's',
                    } as CSSProperties
                  }
                />
              ))}
            </span>
          ))}
        </div>
        <h3 role="status">{blocked ? 'Voice unavailable' : delivery ?? headings[stage]}</h3>
        {blocked ? (
          <>
            <p role="alert">{blocked}</p>
            {blocked === noVoice && (
              <div className="vm-buttons">
                <button type="button" onClick={() => setMuted(true)}>
                  <VolumeX size={18} /> Use text replies
                </button>
              </div>
            )}
          </>
        ) : (
          <>
            <div className="vm-signal">
              {!idle && (
                <span>
                  {listening ? <Mic size={14} /> : <MicOff size={14} />}
                  {listening ? 'Mic on' : stage === 'starting' ? 'Starting mic' : 'Mic off'}
                  {speaking && latest && ' · ' + names[latest.provider]}
                </span>
              )}
              <button
                type="button"
                role="switch"
                aria-label="Spoken replies"
                aria-checked={!muted}
                disabled={!supported}
                onClick={toggleSpeaker}
              >
                {muted ? <VolumeX size={16} /> : <Volume2 size={16} />}
                {muted ? 'Speaker off' : 'Speaker on'}
              </button>
            </div>
            {asking ? (
              <>
                <p className="vm-note">
                  {pendingQuestions
                    ? 'Your mic is off. Review the choices in chat.'
                    : question?.clarification?.answeredBy
                      ? 'These questions have already been answered in chat.'
                      : 'These questions are no longer available.'}
                </p>
                {pendingQuestions && (
                  <ol className="vm-transcript vm-questions" tabIndex={0}>
                    {question.clarification?.questions.map((item) => (
                      <li key={item.question} dir="auto">
                        {item.question}
                      </li>
                    ))}
                  </ol>
                )}
              </>
            ) : reviewing ? (
              <textarea
                className="rp-input"
                aria-label="Your message"
                rows={3}
                value={text}
                onChange={(e) => edit(e.target.value)}
                autoComplete="off"
              />
            ) : answer && (speaking || stage === 'done' || stage === 'next' || stage === 'silent') ? (
              <p className="vm-transcript" dir="auto" tabIndex={0}>
                {answer}
              </p>
            ) : !idle ? (
              <p className="vm-transcript" dir="auto">
                {text || (listening ? 'Speak now, then wait for silence.' : 'Please wait…')}
              </p>
            ) : null}
            {note && <p className="vm-note">{note}</p>}
            {reviewing && text.trim().length > 16000 && (
              <p role="alert">Shorten the message to 16,000 characters.</p>
            )}
            {idle && !asking && (
              <>
                <div className="vm-option">
                  <div>
                    <strong>Hands-free</strong>
                    <p>
                      {auto
                        ? muted
                          ? 'Send each final transcript automatically. Tap Speak again after each reply, up to 5 turns.'
                          : 'Send each final transcript automatically. Listen again after each reply, up to 5 turns.'
                        : 'Review and edit your words before sending.'}
                    </p>
                  </div>
                  <Switch label="Hands-free" value={auto} change={() => handsFree(!auto)} />
                </div>
                <p className="vm-privacy">
                  Your browser may send audio to its speech service. Sent text goes to this chat and its
                  allowed models. {muted ? 'Replies appear as text.' : 'Replies play with a local voice.'}{' '}
                  {call && 'Keep this screen open.'}
                </p>
              </>
            )}
            <div className="vm-buttons" ref={controls} role="group" aria-label="Voice controls" tabIndex={-1}>
              {asking ? (
                <>
                  {pendingQuestions && answerQuestions && (
                    <button
                      type="button"
                      className="vm-primary"
                      onClick={() => {
                        end()
                        answerQuestions(question.id)
                      }}
                    >
                      <ListChecks size={18} /> Answer questions in chat
                    </button>
                  )}
                  <button type="button" className="vm-end" onClick={end}>
                    {call ? 'End call' : 'Back to chat'}
                  </button>
                </>
              ) : idle ? (
                <>
                  <button key="start" type="button" className="vm-primary" onClick={start}>
                    {call ? <Phone size={18} /> : stage === 'paused' ? <Play size={18} /> : <Mic size={18} />}
                    {call
                      ? stage === 'paused'
                        ? 'Resume call'
                        : 'Start call'
                      : auto
                        ? 'Start hands-free'
                        : stage === 'ready'
                          ? 'Start'
                          : stage === 'paused'
                            ? 'Resume'
                            : 'Talk again'}
                  </button>
                  {call && stage !== 'ready' && (
                    <button type="button" className="vm-end" onClick={end}>
                      <PhoneOff size={17} /> End call
                    </button>
                  )}
                </>
              ) : reviewing ? (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      release()
                      handsFree(false)
                      edit('')
                      explain('')
                      setStage('ready')
                    }}
                  >
                    Discard
                  </button>
                  <button
                    type="button"
                    className="vm-primary"
                    disabled={!text.trim() || text.trim().length > 16000}
                    onClick={() => {
                      if (current.current) void send(current.current, text)
                    }}
                  >
                    <Send size={16} />
                    Send
                  </button>
                  {call && (
                    <button type="button" className="vm-end" onClick={end}>
                      End call
                    </button>
                  )}
                </>
              ) : (
                <>
                  {speaking && (
                    <button key="interrupt" type="button" className="vm-primary" onClick={interrupt}>
                      {turn >= maxTurns ? 'Stop reading' : 'Interrupt & speak'}
                    </button>
                  )}
                  {stage === 'silent' && (
                    <button
                      key="again"
                      type="button"
                      className="vm-primary"
                      onClick={() => {
                        if (current.current) listen(current.current)
                      }}
                    >
                      <Mic size={16} /> Speak again
                    </button>
                  )}
                  {listening && (
                    <button key="review" type="button" className="vm-primary" onClick={finish}>
                      Review
                    </button>
                  )}
                  {cancellable && (
                    <button
                      key="stop"
                      type="button"
                      disabled={stopping}
                      onClick={() => void interruptRequest()}
                    >
                      {stopping ? 'Stopping…' : 'Stop task'}
                    </button>
                  )}
                  <button
                    key="pause"
                    type="button"
                    onClick={() => pause(stage === 'waiting' ? 'Sent requests continue in chat.' : '')}
                  >
                    <Pause size={16} />
                    Pause
                  </button>
                  <button key="end" type="button" className="vm-end" onClick={end}>
                    {call ? <PhoneOff size={17} /> : <Square size={14} fill="currentColor" />}
                    {call ? 'End call' : 'End'}
                  </button>
                </>
              )}
            </div>
            {!idle && !reviewing && (
              <p className="vm-caption">
                {waiting
                  ? 'Ending voice leaves sent requests in chat.'
                  : listening
                    ? 'Review stops the mic. Pause discards this take.'
                    : speaking && turn < maxTurns
                      ? 'Interrupt to stop playback and turn your mic back on.'
                      : stage === 'silent'
                        ? 'Speak again turns your mic back on.'
                        : 'Pause to stop Voice mode.'}
              </p>
            )}
            {call && !!history.length && (
              <details className="vm-history">
                <summary>
                  Call transcript · {history.length} {history.length === 1 ? 'reply' : 'replies'}
                </summary>
                {history.map((exchange) => (
                  <div key={exchange.id}>
                    <strong>You</strong>
                    <p dir="auto">{exchange.words}</p>
                    <strong>
                      {bot.name} · {names[exchange.provider]}
                    </strong>
                    <p dir="auto">{exchange.reply}</p>
                  </div>
                ))}
              </details>
            )}
          </>
        )}
      </div>
    </Panel>
  )
}
