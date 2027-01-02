import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { flushSync } from 'react-dom'
import { ArrowUp, LoaderCircle, Mic, Square, SquarePen, X } from 'lucide-react'
import { Recognition, problems, type Recognizer } from '../voice-input'
import { canRecordSpeech, ServerSpeech } from './server-speech'
import { addWords, Take } from './voice-words'
import './voice-message.css'

const consent = 'rgos.voice-typing.v1'
export function voiceAllowed() {
  try {
    return localStorage.getItem(consent) === 'yes'
  } catch {
    return false
  }
}
function allowVoice() {
  try {
    localStorage.setItem(consent, 'yes')
  } catch {
    // Private windows can refuse storage. It asks again next time.
  }
}

const CHECK = 'Check the last words before sending. The recording ended before they were confirmed.'
const LOST = 'The last words couldn’t be written down. Check your connection and the message, then say them again.'
const touch = matchMedia('(max-width: 699px), (pointer: coarse)')
const homeScreen = () =>
  matchMedia('(display-mode: standalone)').matches && /iPhone|iPad|Macintosh/.test(navigator.userAgent) &&
  navigator.maxTouchPoints > 1
// The browser's service confirms the last phrase after the microphone closes.
const patience = 5000
// This browser's own service is missing or refused, so the owner's server
// writes the words. iPhone apps on the Home Screen have a service that never answers.
const noService = () => !Recognition || homeScreen()
let refused = noService()
export const onServer = () => refused && canRecordSpeech
/** Whether this device can turn speech into text at all. */
export const canDictate = !!Recognition || canRecordSpeech

/** New words must not move the cursor while the owner fixes earlier ones. With
 * the cursor at the end, the newest words stay in sight. */
function keepCaret(box: HTMLTextAreaElement | null, change: () => void) {
  if (!box) return change()
  const { value: old, selectionStart, selectionEnd, selectionDirection, scrollTop } = box
  const editing = document.activeElement === box && selectionStart < old.length
  change()
  if (box.value === old) return
  if (!editing) return void (box.scrollTop = box.scrollHeight)
  let same = 0
  while (same < old.length && old[same] === box.value[same]) same++
  const moved = (at: number) => (at <= same ? at : Math.max(same, at + box.value.length - old.length))
  box.setSelectionRange(moved(selectionStart), moved(selectionEnd), selectionDirection)
  box.scrollTop = scrollTop
}

type Sound = { since: number; level: number; real: boolean }
type Note = { text: string; recorder?: boolean }
type Session = {
  mic: Recognizer
  server?: ServerSpeech
  take: Take
  sound: Sound
  /** What to do with the words once the last phrase is confirmed. */
  after?: 'keep' | 'send'
  began: boolean
  timer?: number
  closeSound?: () => void
}

/** The loudness of the microphone, 0 to 1. Only Chromium shares it beside the
 * speech service and can say that no second permission question will follow.
 * Elsewhere the meter follows the words as they are heard. */
async function listenToLevel(session: Session, current: () => boolean) {
  try {
    if (!('userAgentData' in navigator)) return
    const allowed = await navigator.permissions.query({ name: 'microphone' as PermissionName })
    if (allowed.state !== 'granted' || !current()) return
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
    // The microphone is let go even if the meter below can't be made.
    const mute = () => stream.getTracks().forEach((track) => track.stop())
    if (!current()) return mute()
    session.closeSound = mute
    const context = new AudioContext()
    session.closeSound = () => {
      mute()
      void context.close().catch(() => undefined)
    }
    const meter = context.createAnalyser()
    meter.fftSize = 1024
    context.createMediaStreamSource(stream).connect(meter)
    const wave = new Float32Array(meter.fftSize)
    Object.defineProperty(session.sound, 'level', {
      get() {
        meter.getFloatTimeDomainData(wave)
        const loud = Math.sqrt(wave.reduce((sum, x) => sum + x * x, 0) / wave.length)
        return Math.min(1, Math.max(0, (20 * Math.log10(loud + 1e-5) + 55) / 40))
      },
    })
    session.sound.real = true
  } catch {
    // No level: the meter keeps its quiet movement.
  }
}

export function useVoiceMessage({
  text, setText, csrf, field, fail, send, stash,
}: {
  csrf: string
  text: string
  setText: (text: string) => void
  field: RefObject<HTMLTextAreaElement | null>
  fail: (message: string) => void
  /** Sends the message box, as the Send button does. */
  send: () => void
  /** Adds words to this chat's saved draft when the chat itself is closing. */
  stash: (words: string) => void
}) {
  const current = useRef<Session>(undefined)
  const [view, show] = useState<{ place: 'box' | 'bar'; ending?: 'keep' | 'send'; sound: Sound }>()
  const [words, hear] = useState({ settled: '', live: '' })
  const [note, tell] = useState<Note>()
  const [due, submit] = useState(0)
  const bar = view?.place === 'bar'

  const blocked = (): Note => ({
    recorder: true,
    text: onServer()
      ? 'Speech to text isn’t set up on your server yet. ' +
        (homeScreen() ? 'Use the microphone on your keyboard, or record a voice note.' : 'You can record a voice note instead.')
      : homeScreen()
      ? 'This app can’t turn speech into text from the Home Screen. Use the microphone on your keyboard, or record a voice note.'
      : 'Speech to text isn’t available in this browser. You can record a voice note instead.',
  })

  /** Lets go of the microphone. Nothing said after this counts. */
  function release() {
    const session = current.current
    current.current = undefined
    if (!session) return
    window.clearTimeout(session.timer)
    session.closeSound?.()
    const { mic } = session
    mic.onstart = mic.onresult = mic.onend = mic.onerror = null
    try {
      mic.abort()
    } catch {
      // The browser already closed it.
    }
    return session
  }
  /** Ends the recording with its words in the message box. */
  function finish({ trouble, interrupted }: { trouble?: Note | string; interrupted?: boolean } = {}) {
    const inBar = bar
    const session = release()
    if (!session) return
    const { take, after } = session
    if (inBar) setText(take.text)
    show(undefined)
    hear({ settled: '', live: '' })
    if (trouble) {
      if (typeof trouble === 'string') fail(trouble)
      else tell(trouble)
    } else if (take.unsure) fail(CHECK)
    else if (interrupted) {
      if (take.heard) tell({ text: 'Recording stopped. Your words are in the message box.' })
    } else if (!take.heard) {
      // On a Mac the typed message is in sight, and Send means that one.
      if (after === 'send' && !inBar && take.text.trim()) submit((n) => n + 1)
      else tell({ text: 'Didn’t catch that.' })
    } else if (after === 'send') submit((n) => n + 1)
    else if (!after) tell({ text: 'Recording stopped. Your words are in the message box.' })
  }
  const ended = useEffectEvent(finish)
  const sendNow = useEffectEvent(send)
  // In the render that holds the whole message, and before it is painted.
  useLayoutEffect(() => {
    if (due) sendNow()
  }, [due])

  function start() {
    if (!onServer()) allowVoice()
    tell(undefined)
    fail('')
    if (current.current || document.hidden) return
    let mic: Recognizer
    let server: ServerSpeech | undefined
    try {
      if (onServer()) mic = server = new ServerSpeech(csrf)
      else if (Recognition) mic = new Recognition()
      else throw Error()
    } catch {
      if (!onServer() && canRecordSpeech) {
        refused = true
        return start()
      }
      return tell(blocked())
    }
    const session: Session = {
      mic,
      server,
      take: new Take(text),
      sound: { since: performance.now(), level: 0, real: false },
      began: false,
    }
    const mine = () => current.current === session
    current.current = session
    mic.lang = navigator.language
    mic.continuous = true
    mic.interimResults = true
    mic.onstart = () => {
      if (!mine() || session.began) return
      session.began = true
      session.sound.since = performance.now()
      if (server) {
        Object.defineProperty(session.sound, 'level', { get: () => server.level })
        session.sound.real = true
      } else void listenToLevel(session, mine)
    }
    mic.onresult = ({ results }) => {
      if (!mine() || document.hidden) return
      session.began = true
      session.take.hear(results)
      if (!session.sound.real) session.sound.level = 1
      // In step with the keyboard, or a letter typed meanwhile could be lost.
      keepCaret(field.current, () => flushSync(() => heardWords(session.take)))
    }
    mic.onend = () => mine() && ended()
    mic.onerror = (event) => {
      if (!mine()) return
      const code = event?.error ?? ''
      const { after } = session
      session.after = undefined
      if (code === 'no-speech') ended({ trouble: session.take.heard ? undefined : { text: 'Didn’t catch that.' } })
      else if (code === 'aborted') ended({ interrupted: true })
      else if (code === 'service-not-allowed' || code === 'language-not-supported') {
        // Nothing was heard yet, so the server takes over in the same screen.
        if (canRecordSpeech && !session.take.heard && !after) takeOver()
        else ended({ trouble: blocked() })
      } else if (code === 'not-installed') {
        // The server can't do it yet, so the next press tries this browser again.
        refused = noService()
        ended({ trouble: blocked() })
      } else if (code === 'server') ended({ trouble: LOST })
      else ended({ trouble: problems[code] ?? 'Dictation unavailable. Check your microphone permission.' })
    }
    show({ place: touch.matches ? 'bar' : 'box', sound: session.sound })
    try {
      mic.start()
    } catch {
      mic.onerror({ error: '' })
    }
  }
  const takeOver = useEffectEvent(() => {
    refused = true
    release()
    start()
    if (!current.current) show(undefined)
  })
  const heardWords = useEffectEvent((take: Take) => {
    if (bar) hear({ settled: take.settled, live: take.live })
    else setText(take.text)
  })
  // Typing in the box while speaking. The words themselves arrive here too.
  useLayoutEffect(() => {
    const take = current.current?.take
    if (!take) return
    // A message that could not be sent can come back to the box meanwhile.
    if (bar) take.type(text)
    else if (text !== take.text) take.edit(text)
  }, [text, bar])

  /** Closes the microphone and waits for the last phrase. */
  function end(after: 'keep' | 'send') {
    const session = current.current
    if (!session) return
    const first = !session.after
    session.after = after
    show((now) => now && { ...now, ending: after })
    if (!first) return
    const { mic, server } = session
    session.timer = window.setTimeout(() => {
      if (current.current !== session) return
      if (!session.began) {
        if (canRecordSpeech) refused = true
        return ended({ trouble: server ? LOST : canRecordSpeech ? { text: 'Didn’t catch that. Try again.' } : blocked() })
      }
      // Without an answer there is no telling what is missing. Never send that.
      session.after = 'keep'
      ended(session.take.heard ? { trouble: CHECK } : undefined)
    }, server?.patience ?? patience)
    try {
      mic.stop()
    } catch {
      finish()
    }
  }
  function cancel() {
    const session = release()
    if (!session) return
    if (!bar) setText(session.take.typed)
    show(undefined)
    hear({ settled: '', live: '' })
  }
  /** Phone: the words go in the box, where they can be changed. */
  function edit() {
    const session = current.current
    if (!session) return
    flushSync(() => {
      setText(session.take.text)
      show((now) => now && { ...now, place: 'box', ending: 'keep' })
    })
    // iOS opens the keyboard only for a focus inside the tap itself.
    const box = field.current
    box?.focus({ preventScroll: true })
    box?.setSelectionRange(box.value.length, box.value.length)
    if (box) box.scrollTop = box.scrollHeight
    end('keep')
  }

  const leave = useEffectEvent(() => {
    const session = current.current
    if (!session) return
    session.after = undefined
    if (bar) stash(session.take.words)
    finish({ interrupted: true })
  })
  const close = useEffectEvent(() => {
    const session = release()
    if (session && bar) stash(session.take.words)
  })
  const escape = useEffectEvent((event: KeyboardEvent) => {
    if (event.key !== 'Escape' || event.isComposing || event.defaultPrevented || !current.current) return
    if (document.querySelector('dialog[open],[role="dialog"],[role="menu"]:not([data-closed])')) return
    event.preventDefault()
    event.stopPropagation()
    cancel()
  })
  const on = !!view
  useEffect(() => {
    if (!on) return
    const away = () => leave()
    const hidden = () => {
      if (document.hidden) leave()
    }
    const dialog = (event: FocusEvent) => {
      if (event.target instanceof Element && event.target.closest('dialog[open],[role="dialog"],[role="alertdialog"]'))
        leave()
    }
    const keys = (event: KeyboardEvent) => escape(event)
    // The chat list slides over the chat without closing it.
    const list = window.setInterval(() => {
      if (field.current?.closest('.drawer-open')) leave()
    }, 250)
    window.addEventListener('pagehide', away)
    window.addEventListener('rgos:window-hidden', away)
    document.addEventListener('visibilitychange', hidden)
    document.addEventListener('focusin', dialog, true)
    window.addEventListener('keydown', keys, true)
    return () => {
      window.clearInterval(list)
      window.removeEventListener('pagehide', away)
      window.removeEventListener('rgos:window-hidden', away)
      document.removeEventListener('visibilitychange', hidden)
      document.removeEventListener('focusin', dialog, true)
      window.removeEventListener('keydown', keys, true)
    }
  }, [on, field])
  useEffect(() => () => close(), [])
  useEffect(() => {
    if (!note || note.recorder) return
    const timer = window.setTimeout(() => tell(undefined), 6000)
    return () => window.clearTimeout(timer)
  }, [note])

  return {
    on,
    bar,
    sending: view?.ending === 'send',
    /** The microphone is closed and the server is writing the last words. */
    writing: !!view?.ending && !!current.current?.server,
    ending: !!view?.ending,
    sound: view?.sound,
    words,
    note,
    dismiss: () => tell(undefined),
    start,
    stop: () => end('keep'),
    send: () => end('send'),
    cancel,
    edit,
  }
}
type Voice = ReturnType<typeof useVoiceMessage>

// Pressing a button must not take the phone's keyboard away.
export const keepKeyboard = (event: { preventDefault: () => void }) => event.preventDefault()

/** The running time, and the sound of the last few seconds with now at the right. */
function Meter({ sound, size }: { sound: Sound; size: number }) {
  const [seconds, count] = useState(0)
  const track = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    const timer = window.setInterval(() => count(Math.floor((performance.now() - sound.since) / 1000)), 200)
    return () => window.clearInterval(timer)
  }, [sound])
  useEffect(() => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const marks = Array.from(track.current?.children ?? []) as HTMLElement[]
    const past = marks.map(() => 0)
    let beat = 0
    const timer = window.setInterval(() => {
      beat++
      // Without the real loudness: a slow ripple that rises as words are heard.
      const level = sound.real ? sound.level : 0.1 + 0.06 * Math.sin(beat / 3) + sound.level * (0.5 + 0.2 * Math.sin(beat * 1.7))
      if (!sound.real) sound.level *= 0.88
      past.push(level)
      past.shift()
      marks.forEach((mark, i) => {
        mark.style.height = past[i] < 0.12 ? '' : Math.round(5 + past[i] * 19) + 'px'
      })
    }, 80)
    return () => window.clearInterval(timer)
  }, [sound])
  return (
    <>
      <span className="vmsg-time">{Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0')}</span>
      <span className="vmsg-track" ref={track} aria-hidden="true">
        {Array.from({ length: size }, (_, i) => <i key={i} />)}
      </span>
    </>
  )
}

/** Mac: takes the place of the microphone button while recording. */
export function VoicePill({ voice }: { voice: Voice }) {
  return (
    <button
      type="button"
      className="vmsg-pill recording"
      aria-label="Stop dictation"
      title="Stop dictation"
      disabled={voice.ending}
      onClick={voice.stop}
    >
      <Square size={11} fill="currentColor" strokeWidth={0} />
      <Meter sound={voice.sound!} size={12} />
    </button>
  )
}

/** How many of the newest words are always in the bot's color. */
const RECENT = 5
/** Phone: takes the place of the message box while recording. */
export function VoiceBar({ voice, color }: { voice: Voice; color: string }) {
  const { settled, live } = voice.words
  // The newest words have the bot's color, whether or not they are confirmed
  // yet: our own server confirms a short sentence the moment it first shows.
  const open = live.split(' ').filter(Boolean)
  // Only the end is in sight, so only the end is drawn.
  const done = settled.slice(-160).split(' ').filter(Boolean)
  const recent = Math.max(0, Math.min(done.length, RECENT - open.length))
  const latest = [...done.splice(done.length - recent), ...open]
  const box = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    // The microphone button that had the focus is gone. Leave a keyboard open.
    if (!document.activeElement || document.activeElement === document.body) box.current?.focus({ preventScroll: true })
  }, [])
  return (
    <div
      className="vmsg-bar recording"
      role="group"
      aria-label="Voice message"
      tabIndex={-1}
      ref={box}
      style={{ '--vmsg-bot': color } as React.CSSProperties}
    >
      <div className="vmsg-words">
        <p>
          {settled || live ? (
            <>
              {!!done.length && <span>{done.join(' ')} </span>}
              {latest.map((word, i) => {
                const age = latest.length - 1 - i
                return (
                  <span key={i} className="vmsg-live" data-age={age < 3 ? undefined : age < 4 || i >= recent ? 1 : 2}>
                    {word}{' '}
                  </span>
                )
              })}
            </>
          ) : (
            <span className="vmsg-quiet">{voice.writing ? '\u00a0' : 'Listening…'}</span>
          )}
        </p>
      </div>
      <div className="vmsg-buttons">
        <button type="button" aria-label="Cancel voice message" onMouseDown={keepKeyboard} onClick={voice.cancel}>
          <X />
        </button>
        <button
          type="button"
          className="vmsg-send"
          aria-label="Send voice message"
          disabled={voice.sending}
          onMouseDown={keepKeyboard}
          onClick={voice.send}
        >
          {voice.sending ? <LoaderCircle className="spin" /> : <ArrowUp />}
        </button>
        <button type="button" aria-label="Edit before sending" onMouseDown={keepKeyboard} onClick={voice.edit}>
          <SquarePen />
        </button>
      </div>
      <div className="vmsg-meter">
        {voice.writing ? (
          <span className="vmsg-quiet" role="status">Writing it out…</span>
        ) : (
          <Meter sound={voice.sound!} size={60} />
        )}
      </div>
    </div>
  )
}

export function VoiceNote({ voice, record }: { voice: Voice; record: () => void }) {
  const note: Note | undefined = voice.writing ? { text: 'Writing it out…' } : voice.note
  if (!note) return null
  return (
    <div className="voice-notice vmsg-note" role="status">
      <Mic size={16} />
      <span>{note.text}</span>
      {note.recorder && (
        <button
          type="button"
          className="pill primary"
          onClick={() => {
            voice.dismiss()
            record()
          }}
        >
          Record voice note
        </button>
      )}
      <button
        type="button"
        className="icon"
        aria-label={voice.writing ? 'Cancel voice message' : 'Dismiss'}
        onClick={voice.writing ? voice.cancel : voice.dismiss}
      >
        <X size={16} />
      </button>
    </div>
  )
}
export { addWords }
