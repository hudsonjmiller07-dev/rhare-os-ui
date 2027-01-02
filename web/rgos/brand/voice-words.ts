// The words of one recording, kept apart from what was typed, so a recording
// can be thrown away without touching anything else in the message box.
export type Heard = ArrayLike<ArrayLike<{ transcript: string }> & { isFinal?: boolean }>

export const addWords = (text: string, words: string) =>
  words ? text + (text && !/\s$/.test(text) ? ' ' : '') + words : text
const split = (words: string) => words.split(/\s+/).filter(Boolean)
const plain = (words: string[]) => words.join(' ').toLowerCase().replace(/[^\p{L}\p{N} ]/gu, '')

export class Take {
  /** Words the speech service has confirmed, and the ones it may still change. */
  settled = ''
  live = ''
  /** Something was heard, even if the words have since been edited. */
  heard = false
  private parts: { text: string; spoken: boolean }[]
  private results: Heard = []
  // Everything before this point is already in `parts`, as it was edited.
  private from = 0
  // Words of a phrase still being heard when the message was edited over it.
  private taken: string[] = []
  private wrong = false
  private waiting = false

  constructor(typed: string) {
    this.parts = [{ text: typed, spoken: false }]
  }
  /** What is in the message box while the words are still beside it. */
  type(text: string) {
    this.parts = [{ text, spoken: false }]
  }
  private get base() {
    return this.parts.map((part) => part.text).join('')
  }
  get words() {
    return addWords(this.settled, this.live)
  }
  /** The whole message: what was typed, and then what was said. */
  get text() {
    return addWords(this.base, this.words)
  }
  /** The message without this recording. */
  get typed() {
    let text = ''
    let gap = false
    for (const part of this.parts) {
      if (part.spoken) gap = true
      else {
        // The words between two typed ones took their space with them.
        text += (gap && /\S$/.test(text) && /^\S/.test(part.text) ? ' ' : '') + part.text
        gap = false
      }
    }
    return text
  }
  /** The service has not confirmed the last phrase as it stands in the message. */
  get unsure() {
    return !!this.live || this.waiting || this.wrong
  }
  /** Speech services repeat every earlier phrase in each update. */
  hear(results: Heard) {
    this.results = results
    const settled: string[] = []
    const live: string[] = []
    const repeated: string[] = []
    let open = false
    this.waiting = false
    for (let i = 0; i < results.length; i++) {
      if (results[i].isFinal === false) open = true
      if (i < this.from) continue
      // A phrase in the making can arrive in several parts.
      const words = split(results[i][0]?.transcript ?? '')
      const again = words.splice(0, this.taken.length - repeated.length)
      if (open && again.length) this.waiting = true
      repeated.push(...again)
      ;(open ? live : settled).push(...words)
    }
    if (repeated.length < this.taken.length && open) this.waiting = true
    if (!this.waiting && plain(repeated) !== plain(this.taken)) this.wrong = true
    this.settled = settled.join(' ')
    this.live = live.join(' ')
    if (this.words) this.heard = true
  }
  /** The owner changed the message while speaking. Their version stands, and
   * what is said from here on goes after it. */
  edit(next: string) {
    const before = this.text
    const most = Math.min(before.length, next.length)
    let start = 0
    while (start < most && before[start] === next[start]) start++
    let end = 0
    while (end < most - start && before[before.length - 1 - end] === next[next.length - 1 - end]) end++

    const all = Array.from(this.results)
    const first = all.findIndex((result) => result.isFinal === false)
    const open = first < 0 ? all.length : first
    const added = next.slice(start, next.length - end)
    const change = (until: number) => {
      const parts = [...this.parts, { text: before.slice(this.base.length, until), spoken: true }]
      const cut = (from: number, to: number) => {
        let at = 0
        return parts.flatMap((part) => {
          const text = part.text.slice(Math.max(0, from - at), Math.max(0, to - at))
          at += part.text.length
          return text ? [{ ...part, text }] : []
        })
      }
      return [
        ...cut(0, start),
        ...(added ? [{ text: added, spoken: false }] : []),
        ...cut(before.length - end, until),
      ]
    }
    // Changed somewhere before the phrase still being heard: that stays open.
    if (this.live && !this.waiting && end >= this.live.length) {
      const parts = change(before.length - this.live.length)
      if (addWords(parts.map((part) => part.text).join(''), this.live) === next) {
        this.parts = parts
        this.taken = []
        this.from = open
        this.settled = ''
        return
      }
    }
    this.parts = change(before.length)
    this.from = open
    this.taken = all.slice(open).flatMap((result) => split(result[0]?.transcript ?? ''))
    this.waiting = this.taken.length > 0
    this.settled = this.live = ''
  }
}
