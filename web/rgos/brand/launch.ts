// Keep this entry independent of React, the editor, menus and chat history.
// Start reading the owner's saved conversations before importing the full UI.
import './opening.css'
import { checkInstalledCopy } from './release'
import { beginOpening, finishOpening } from './opening'

async function launch() {
  // Let the phone paint the small shell before it parses the full UI.
  // The two authenticated reads are already in flight. A hidden page can
  // skip frames, so never depend on the animation clock for startup.
  try {
    checkInstalledCopy()
    if (beginOpening()) await new Promise<void>(resolve => {
      const timer = setTimeout(resolve, 80)
      requestAnimationFrame(() => requestAnimationFrame(() => {
        clearTimeout(timer)
        resolve()
      }))
    })
  } catch {
    finishOpening()
  }
  await import('../main')
}
void launch().catch(() => {
  // A deployment can remove a chunk between reading the page and importing
  // it. Reuse the same one-retry limit as a missing entry in theme.js.
  finishOpening()
  try {
    const key = 'rgos.start-again.v1'
    if (Date.now() - Number(sessionStorage.getItem(key)) >= 60_000) {
      sessionStorage.setItem(key, String(Date.now()))
      location.reload()
      return
    }
  } catch { /* Private mode may have no storage. */ }
  const retry = document.createElement('button')
  retry.className = 'open-retry'
  retry.textContent = 'Couldn’t open. Try again'
  retry.onclick = () => location.reload()
  document.getElementById('root')?.replaceChildren(retry)
})
