import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { Pause, Play, Square, Volume2, X } from 'lucide-react'
import { Lexer, type MarkedToken, type Token } from 'marked'
import { choiceFor, voiceId } from './voice-choice'
import './read-aloud.css'

export type VoiceSample = {
  playing: boolean
  failed: boolean
  disabled: boolean
  play: (id: string) => void
  stop: () => void
}

type Reading = {
  engine: SpeechSynthesis
  voice: SpeechSynthesisVoice
  speed: number
  sample: boolean
  parts: string[]
  index: number
  paused: boolean
  speech?: SpeechSynthesisUtterance
  finished?: (ok: boolean, spoken?: string) => void
}
type Playback = { voice: string; paused: boolean; part: number; total: number }

// Speak the visible Markdown labels, never hidden link destinations. Some
// engines understand SSML, so model-supplied markup must remain plain text.
function narration(source: string) {
  function visit(tokens: Token[], depth = 0): string {
    if (depth > 24) throw Error()
    return tokens
      .map((token) => {
        const t = token as MarkedToken
        if (t.type === 'def') return ''
        if (t.type === 'checkbox') return t.checked ? 'Completed. ' : 'Incomplete. '
        if (t.type === 'list') return visit(t.items, depth + 1)
        if (t.type === 'table')
          return (
            [t.header, ...t.rows]
              .map((row) => row.map((cell) => visit(cell.tokens, depth + 1)).join(', '))
              .join('\n') + '\n'
          )
        const value =
          'tokens' in t && t.tokens?.length ? visit(t.tokens, depth + 1) : 'text' in t ? t.text : '\n'
        return ['paragraph', 'heading', 'list_item', 'code'].includes(t.type) ? value + '\n' : value
      })
      .join('')
  }
  let text = source
  try {
    if (source.length <= 64000) text = visit(Lexer.lex(source, { gfm: true }))
  } catch {
    // Match the plain-text fallback used for large or deeply nested answers.
  }
  return text.trim().replaceAll('<', '‹').replaceAll('>', '›')
}

// Short utterances keep long answers moving on mobile. Prefer sentence and
// word boundaries. Never split a UTF-16 surrogate pair in a long token.
function splitAnswer(text: string) {
  const parts: string[] = []
  let start = 0
  while (start < text.length) {
    let end = Math.min(start + 180, text.length)
    if (end < text.length) {
      const chunk = text.slice(start, end)
      const sentence = Math.max(
        ...['. ', '? ', '! ', '\n', '。', '！', '？'].map((s) => chunk.lastIndexOf(s)),
      )
      const word = chunk.lastIndexOf(' ')
      if (sentence >= 70) end = start + sentence + 1
      else if (word >= 70) end = start + word + 1
      else if (/[\uD800-\uDBFF]/.test(text[end - 1])) end--
    }
    const part = text.slice(start, end)
    if (part.trim()) parts.push(part)
    start = end
  }
  return parts
}

function localVoice(engine: SpeechSynthesis, previous?: SpeechSynthesisVoice, preferred?: string) {
  try {
    const voices = engine.getVoices().filter((voice) => voice.localService === true)
    // If a voice disappears, never let the browser fall back to a remote one.
    if (previous)
      return voices.find(
        (v) => v.voiceURI === previous.voiceURI && v.lang === previous.lang && v.name === previous.name,
      )
    const chosen = preferred && voices.find((voice) => voiceId(voice) === preferred)
    if (chosen) return chosen
    const lang = navigator.language.toLowerCase()
    const matches = voices.filter((v) => v.lang.toLowerCase() === lang)
    return (
      matches.find((v) => v.default) ??
      matches[0] ??
      voices.find((v) => v.lang.toLowerCase().split('-')[0] === lang.split('-')[0]) ??
      voices.find((v) => v.default) ??
      voices[0]
    )
  } catch {
    return undefined
  }
}

function cancel(job: Reading) {
  if (job.speech) job.speech.onend = job.speech.onerror = null
  job.speech = undefined
  try {
    job.engine.cancel()
  } catch {
    // The browser may have already removed the voice. Callbacks are detached.
  }
}

export function useReadAloud(botId?: string) {
  const current = useRef<Reading | null>(null)
  const [example, setExample] = useState<'playing' | 'failed' | null>(null)
  const [supported, enable] = useState(false)
  const [playback, show] = useState<Playback | 'error' | null>(null)

  const stop = useCallback(() => {
    const job = current.current
    current.current = null
    if (job) cancel(job)
    show(null)
    setExample(null)
  }, [])

  const stopExample = useCallback(() => {
    if (current.current?.sample) stop()
    else setExample(null)
  }, [stop])

  useEffect(() => {
    let engine: SpeechSynthesis
    try {
      engine = window.speechSynthesis
      if (!engine || typeof window.SpeechSynthesisUtterance !== 'function') return
    } catch {
      return
    }
    const check = () => {
      enable(Boolean(localVoice(engine)))
      if (current.current && !localVoice(engine, current.current.voice)) {
        const { finished, sample } = current.current
        stop()
        if (sample) setExample('failed')
        else show('error')
        finished?.(false)
      }
    }
    const visibility = () => {
      if (document.hidden) stop()
      else check()
    }
    engine.addEventListener('voiceschanged', check)
    document.addEventListener('visibilitychange', visibility)
    window.addEventListener('pagehide', stop)
    window.addEventListener('rgos:window-hidden', stop)
    check()
    return () => {
      engine.removeEventListener('voiceschanged', check)
      document.removeEventListener('visibilitychange', visibility)
      window.removeEventListener('pagehide', stop)
      window.removeEventListener('rgos:window-hidden', stop)
      const job = current.current
      current.current = null
      if (job) cancel(job)
    }
  }, [stop])

  function update(job: Reading) {
    if (job.sample) return setExample('playing')
    show({ voice: job.voice.name, paused: job.paused, part: job.index + 1, total: job.parts.length })
  }

  function fail(finished = current.current?.finished, sample = current.current?.sample) {
    stop()
    if (sample) setExample('failed')
    else show('error')
    finished?.(false)
  }

  function speak(job: Reading) {
    if (job !== current.current || job.paused) return
    if (document.hidden) return stop()
    try {
      const voice = localVoice(job.engine, job.voice)
      if (!voice) return fail()
      const speech = new SpeechSynthesisUtterance(job.parts[job.index])
      speech.lang = voice.lang
      speech.rate = job.speed
      speech.voice = voice
      if (speech.voice?.localService !== true) return fail()
      job.speech = speech
      speech.onend = () => {
        if (current.current !== job || job.speech !== speech) return
        job.speech = undefined
        job.index++
        if (job.index === job.parts.length) {
          current.current = null
          show(null)
          setExample(null)
          job.finished?.(true, job.parts.join(''))
        } else if (!job.paused) speak(job)
      }
      speech.onerror = () => {
        if (current.current === job && job.speech === speech) fail()
      }
      update(job)
      // Some engines stay paused after cancelling a previous answer.
      if (job.engine.paused) job.engine.resume()
      job.engine.speak(speech)
    } catch {
      fail()
    }
  }

  // Explicit cancellation is silent. Only a natural end or a playback error
  // can complete a conversation turn, even if a browser dispatches a late end.
  function read(text: string, finished?: Reading['finished'], author = botId, sample = false) {
    stop()
    if (!supported || document.hidden) return finished?.(false)
    const parts = splitAnswer(narration(text))
    if (!parts.length) return finished?.(false)
    try {
      const engine = window.speechSynthesis
      const choice = choiceFor(author)
      const voice = localVoice(engine, undefined, choice.voice)
      if (!voice) return fail(finished, sample)
      const job = { engine, voice, parts, index: 0, paused: false, finished, speed: choice.speed, sample }
      current.current = job
      speak(job)
    } catch {
      fail(finished, sample)
    }
  }

  function toggle() {
    const job = current.current
    if (!job) return
    if (document.hidden) return stop()
    if (!localVoice(job.engine, job.voice)) return fail()
    try {
      job.paused = !job.paused
      update(job)
      if (job.paused) job.engine.pause()
      else if (job.speech) job.engine.resume()
      else speak(job)
    } catch {
      fail()
    }
  }

  const player: ReactNode = playback && (
    <div className="aloud-player" role="group" aria-label="Read aloud">
      <Volume2 size={18} aria-hidden="true" />
      {playback === 'error' ? (
        <>
          <span role="alert">Couldn’t read aloud with an on-device voice.</span>
          <button type="button" onClick={stop} aria-label="Dismiss reading error">
            <X size={17} />
          </button>
        </>
      ) : (
        <>
          <div className="aloud-info">
            <div>
              <strong role="status">{playback.paused ? 'Paused' : 'Reading aloud'}</strong>
              {playback.total > 1 && (
                <span>
                  {playback.part} / {playback.total}
                </span>
              )}
            </div>
            <small>
              On device · <bdi>{playback.voice}</bdi>
            </small>
          </div>
          <button
            type="button"
            onClick={toggle}
            aria-label={playback.paused ? 'Resume reading' : 'Pause reading'}
          >
            {playback.paused ? (
              <Play size={17} fill="currentColor" />
            ) : (
              <Pause size={17} fill="currentColor" />
            )}
          </button>
          <button type="button" onClick={stop} aria-label="Stop reading">
            <Square size={14} fill="currentColor" />
          </button>
        </>
      )}
    </div>
  )
  const sample: VoiceSample = {
    playing: example === 'playing',
    failed: example === 'failed',
    play: (id) => read('Hi there. What would you like to work on today?', undefined, id, true),
    stop: stopExample,
    disabled: !supported,
  }
  return { read, stop, player, supported, sample }
}
