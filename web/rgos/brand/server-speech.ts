// Speech to text on the owner's own server, for apps whose browser has no
// speech service, such as one opened from an iPhone's Home Screen. It answers
// like the browser's service, so the recording screen is the same for both.
// The sound stays in memory here and is sent in short pieces. While someone
// talks, the newest piece is written again as it grows. A pause settles it.
import { request } from '../client'
import { InputUnavailable, letGo, recordingStream } from '../microphone'
import type { Recognizer } from '../voice-input'

const RATE = 16000
// Loudness is judged in steps of 20 ms.
const STEP = 320
const seconds = (n: number) => Math.round(n * RATE)
const PAUSE = seconds(0.6)
const LONGEST = seconds(8)
/** The last piece may be longer: one wait is shorter than two. */
const LAST = seconds(12)
const LIMIT = seconds(5 * 60)
/** New speech worth writing the piece again for, and worth starting with. */
const FRESH = seconds(0.3)
const FIRST = seconds(0.5)
/** Above this, a piece is written once, when it is finished. */
const SLOW = 6000

type Words = { transcript: string }
type Piece = { from: number; to: number; final: boolean; began: number; stop: AbortController }
class Refused extends Error {
  status: number
  constructor(status: number) {
    super('Refused')
    this.status = status
  }
}

export const canRecordSpeech =
  typeof navigator.mediaDevices?.getUserMedia === 'function' && typeof window.AudioContext === 'function'

export class ServerSpeech implements Recognizer {
  lang = ''
  continuous = true
  interimResults = true
  onstart: Recognizer['onstart'] = null
  onresult: Recognizer['onresult'] = null
  onerror: Recognizer['onerror'] = null
  onend: Recognizer['onend'] = null
  /** How long the last words may take after the microphone closes. */
  readonly patience = 60000
  level = 0

  private csrf: string
  private take?: Promise<string>
  private context?: AudioContext
  private stream?: MediaStream
  private sound = new Int16Array(seconds(20))
  private length = 0
  /** Everything before this is settled. */
  private from = 0
  private loud: number[] = []
  /** Where the newest speech ends, and how much speech there is in all. */
  private spoke = 0
  private speech = 0
  private settled: string[] = []
  /** A rough one was written in a hurry. It is shown, and never kept. */
  private draft = { text: '', to: 0, speech: 0, rough: false }
  private piece?: Piece
  private took = 0
  private rest = 0
  private failures = 0
  private since = 0
  private stopping = false
  private over = false
  private quieted = false
  /** This server writes drafts faster and less carefully. */
  private hasty = false
  private timer?: number
  private wake?: number

  constructor(csrf: string) {
    this.csrf = csrf
  }

  start() {
    // Inside the tap itself, or iOS keeps the sound paused.
    const context = (this.context = new AudioContext())
    this.take = request<{ take: string }>('/api/speech/start', {}, this.csrf).then(({ take }) => take)
    this.take.catch((error) => this.fail(missing(error) ? 'not-installed' : 'server'))
    void this.listen(context).catch((error) =>
      this.fail(
        error instanceof InputUnavailable || error?.name !== 'NotAllowedError' ? 'audio-capture' : 'not-allowed',
      ),
    )
  }
  private async listen(context: AudioContext) {
    const stream = await recordingStream()
    if (this.over) return letGo(stream)
    this.stream = stream
    // A phone call or another app can take the microphone away.
    stream.getAudioTracks()[0]?.addEventListener('ended', () => this.stop())
    void context.resume().catch(() => undefined)
    const tap = context.createScriptProcessor(2048, 1, 1)
    const ratio = context.sampleRate / RATE
    let sum = 0
    let count = 0
    let phase = 0
    tap.onaudioprocess = ({ inputBuffer }) => {
      if (this.over || this.stopping) return
      for (const value of inputBuffer.getChannelData(0)) {
        sum += value
        count++
        if (++phase < ratio) continue
        phase -= ratio
        this.add(sum / count)
        sum = count = 0
      }
    }
    context.createMediaStreamSource(stream).connect(tap)
    tap.connect(context.destination)
    this.timer = window.setInterval(() => this.next(), 100)
    this.onstart?.()
  }
  private add(value: number) {
    if (this.length === this.sound.length) {
      const larger = new Int16Array(this.sound.length * 2)
      larger.set(this.sound)
      this.sound = larger
    }
    this.sound[this.length++] = Math.max(-1, Math.min(1, value)) * 32767
    if (this.length % STEP) return
    let power = 0
    for (let i = this.length - STEP; i < this.length; i++) power += (this.sound[i] / 32768) ** 2
    const loud = Math.sqrt(power / STEP)
    this.loud.push(loud)
    this.level = Math.min(1, Math.max(0, (20 * Math.log10(loud + 1e-5) + 55) / 40))
    // The quietest moment of the last three seconds tells how loud the room is.
    // Anything clearly loud counts as speech: a lost word is worse than a lost pause.
    const room = Math.min(...this.loud.slice(-150))
    if (loud > Math.max(0.004, Math.min(0.02, room * 2))) {
      this.spoke = this.length
      this.speech += STEP
    }
    if (this.length >= LIMIT) this.stop()
  }

  /** What to write now, if anything. */
  private next() {
    if (this.over || this.piece || performance.now() < this.rest) return
    const { from, length, spoke, draft } = this
    if (spoke <= from) {
      // Nobody has spoken since. Keep a moment, for the start of the next word.
      if (this.stopping) return this.finish()
      this.from = Math.max(from, length - seconds(0.5))
      return
    }
    const paused = this.stopping || length - spoke >= PAUSE
    const most = this.stopping ? LAST : LONGEST
    const whole = length - from <= most || spoke - from <= most - seconds(0.3)
    if (paused && whole) {
      if (draft.to >= spoke && !draft.rough) return this.settle(draft.text, draft.to)
      return void this.write(Math.min(length, spoke + seconds(0.3)), true)
    }
    if (length - from >= most) return void this.write(this.quietest(from + most), true)
    if (this.speech - draft.speech >= (draft.to > from ? FRESH : FIRST) && this.took < SLOW) void this.write(length, false)
  }
  /** The quietest place to cut in the last three seconds before a point. */
  private quietest(end: number) {
    let best = end
    let least = Infinity
    for (let at = end - seconds(3); at <= end - STEP * 5; at += STEP) {
      const steps = this.loud.slice(at / STEP, at / STEP + 5)
      const sum = steps.reduce((all, x) => all + x, 0)
      if (sum < least) [least, best] = [sum, at + STEP * 2]
    }
    return Math.round(best / STEP) * STEP
  }
  private async write(to: number, final: boolean) {
    const piece: Piece = (this.piece = { from: this.from, to, final, began: performance.now(), stop: new AbortController() })
    const { speech } = this
    try {
      const { text, rough } = await this.send(piece, !final)
      if (this.over || this.piece !== piece) return
      this.took = performance.now() - piece.began
      this.failures = 0
      this.since = 0
      if (final) this.settle(text, to)
      else {
        // In a hurry the program can repeat itself or hear nothing. Then the
        // words already on the screen stay until a better answer.
        this.hasty = !!rough
        const good = !!text && text.split(' ').length <= 4 + (6 * (to - piece.from)) / RATE
        this.draft = { text: good ? text : this.draft.text, to, speech, rough: !!rough || !good }
        if (good) this.tell()
      }
    } catch (error) {
      if (this.over || this.piece !== piece) return
      this.piece = undefined
      if (missing(error)) return this.fail('not-installed')
      this.since ||= performance.now()
      const busy = error instanceof Refused && error.status === 429
      if (!busy) this.failures++
      // It keeps recording and tries again. The sound is still here.
      if (this.failures >= 3 || (this.stopping && performance.now() - this.since > 20000)) return this.fail('server')
      this.rest = performance.now() + 1000
    } finally {
      if (this.piece === piece) this.piece = undefined
      // At once, so the words keep up with him.
      this.next()
    }
  }
  private async send({ from, to, stop }: Piece, draft: boolean): Promise<{ text: string; rough?: boolean }> {
    const take = await this.take!
    const late = window.setTimeout(() => stop.abort(), 45000)
    const response = await fetch('/api/speech', {
      method: 'POST',
      signal: stop.signal,
      headers: {
        'Content-Type': 'application/octet-stream',
        'X-CSRF-Token': this.csrf,
        'X-Requested-With': 'XMLHttpRequest',
        'X-Rgos-Take': take,
        ...(draft && { 'X-Rgos-Draft': '1' }),
      },
      body: this.sound.slice(from, to),
    }).finally(() => window.clearTimeout(late))
    if (!response.ok) throw new Refused(response.status)
    return (await response.json()) as { text: string; rough?: boolean }
  }
  private settle(text: string, to: number) {
    if (text) this.settled.push(text)
    this.from = to
    this.draft = { text: '', to: 0, speech: this.speech, rough: false }
    this.tell()
  }
  private tell() {
    const line = (transcript: string, isFinal: boolean) => Object.assign([{ transcript }] as Words[], { isFinal })
    const results = this.settled.map((text) => line(text, true))
    if (this.draft.text) results.push(line(this.draft.text, false))
    this.onresult?.({ results: results as unknown as SpeechRecognitionResultList })
  }

  private quiet() {
    window.clearInterval(this.timer)
    if (this.stream && !this.quieted) letGo(this.stream)
    this.quieted = true
    void this.context?.close().catch(() => undefined)
    this.level = 0
  }
  /** Closes the microphone. The end comes once the last words are written. */
  stop() {
    if (this.over || this.stopping) return
    this.stopping = true
    this.quiet()
    // Still asking for the microphone.
    if (!this.stream) return this.finish()
    this.rest = 0
    // What is being written may already hold everything he said.
    // A rough one can't be kept, so it only holds up the careful one. A careful
    // one just begun is begun again when one piece can hold all that is left.
    const { piece } = this
    const stale = piece && piece.to < this.spoke && this.draft.to < this.spoke
    const young = piece && performance.now() - piece.began < 1200 && this.spoke - piece.from < LAST
    if (piece && (piece.final ? stale && young : stale || this.hasty)) {
      piece.stop.abort()
      this.piece = undefined
    }
    this.wake = window.setInterval(() => this.next(), 100)
    this.next()
  }
  private close() {
    this.over = true
    this.quiet()
    window.clearInterval(this.wake)
    this.piece?.stop.abort()
    this.sound = new Int16Array(0)
    // Hanging up already ends the work. This also forgets the recording.
    void this.take?.then((take) => request('/api/speech/cancel', { take }, this.csrf)).catch(() => undefined)
  }
  private finish() {
    if (this.over) return
    this.close()
    this.onend?.()
  }
  private fail(error: string) {
    if (this.over) return
    this.close()
    this.onerror?.({ error })
  }
  abort() {
    if (!this.over) this.close()
  }
}
const missing = (error: unknown) =>
  (error instanceof Refused && error.status === 503) || (error instanceof Error && /not set up/.test(error.message))
