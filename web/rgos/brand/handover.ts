// Chrome can jam while a new worker takes over. If this page asks for a file
// at the same moment, the old worker starts again, the new one waits for good
// and every reload hangs on the old one.

/** The handover normally takes about a second. */
export const jamAfter = 2000
let until = 0
/** Panels wait with loading in the background until this is over. */
export const handingOver = () => Date.now() < until
export function startHandover() {
  until = Date.now() + 5000
}
/**
 * Ends a jam. Chrome lets go of the old worker when a page load through it is
 * called off, so load a small picture in a hidden frame and remove it. This
 * page itself is not touched.
 */
export function freeWorker() {
  const frame = document.createElement('iframe')
  frame.hidden = true
  frame.src = '/badge-72.png'
  document.body.append(frame)
  setTimeout(() => frame.remove(), 300)
}
