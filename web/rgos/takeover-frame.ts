// The owner's side of a page that waits in the bots' browser: one step at a
// time, a fresh picture after each, and nothing of it kept anywhere.
export type Frame = { picture: string; host: string; width: number; height: number }
export type Step =
  | { action: 'look'; width?: number; height?: number }
  | { action: 'tap'; x: number; y: number }
  | { action: 'type'; text: string }
  | { action: 'key'; key: 'Enter' | 'Backspace' | 'Tab' }
  | { action: 'scroll'; by: number }
  | { action: 'done' | 'stop' }
export type Call = (step: Step & { id: string }) => Promise<Frame | { ended: true }>

/** Where a tap on the shown picture is on the real page. */
export function pagePoint(box: { left: number; top: number; width: number; height: number }, frame: Frame, x: number, y: number) {
  const part = (at: number, start: number, size: number, full: number) =>
    Math.min(full - 1, Math.max(0, Math.round(((at - start) / (size || 1)) * full)))
  return { x: part(x, box.left, box.width, frame.width), y: part(y, box.top, box.height, frame.height) }
}
/** The page takes the shape of the space it is shown in, so text stays readable. */
export function pageSize(width: number, height: number) {
  const fit = (size: number, most: number) => Math.min(most, Math.max(280, Math.round(size)))
  return { width: fit(width, 1280), height: fit(height, 1400) }
}

type Hear = { frame: (frame: Frame) => void; busy: (busy: boolean) => void; problem: (text: string) => void; ended: (how: 'done' | 'stop' | 'closed') => void }
/**
 * Sends steps one after the other. In between it asks for a new picture, but
 * never while a step waits and never when the app is in the background.
 */
export function createTurn(id: string, call: Call, hear: Hear, { every = 1500, visible = () => document.visibilityState === 'visible' } = {}) {
  let line: Promise<unknown> = Promise.resolve()
  let waiting = 0
  let over = false
  let timer: ReturnType<typeof setTimeout> | undefined
  function next() {
    clearTimeout(timer)
    if (!over) timer = setTimeout(() => (visible() && !waiting ? void send({ action: 'look' }, true) : next()), every)
  }
  function send(step: Step, quiet = false): Promise<boolean> {
    clearTimeout(timer)
    waiting++
    if (!quiet) hear.busy(true)
    const run = async () => {
      if (over) return false
      try {
        const reply = await call({ ...step, id })
        if (over) return false
        if ('ended' in reply) {
          over = true
          hear.ended(step.action === 'done' ? 'done' : 'stop')
        } else {
          hear.frame(reply)
          if (!quiet) hear.problem('')
        }
        return true
      } catch (error) {
        if (over) return false
        const text = error instanceof Error ? error.message : 'Please try again.'
        if (/page has closed/i.test(text)) {
          over = true
          hear.ended('closed')
        } else hear.problem(text)
        return false
      } finally {
        waiting--
        if (!over && !waiting) {
          hear.busy(false)
          next()
        }
      }
    }
    const result = line.then(run)
    line = result
    return result
  }
  return {
    send,
    close() {
      over = true
      clearTimeout(timer)
    },
  }
}
