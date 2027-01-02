import { Menu } from '@base-ui/react/menu'
import { createPortal } from 'react-dom'
import { CloudAlert, CloudDownload } from 'lucide-react'
import { updateNow, useUpdate } from './auto-update'

const labels = {
  ready: 'Update ready',
  working: 'Updating…',
  waiting: 'Update waiting',
  failed: 'Update didn’t finish. Try again',
}

/** Keep the round shortcut beside Connect apps. Put the labelled button
 * outside the drawer, which is inert while a phone chat is open. */
export function UpdateIcon() {
  const { phase, note } = useUpdate()
  if (phase === 'hidden') return null
  return <>
    <button
      className="sb-round up-icon"
      data-phase={phase}
      aria-label={labels[phase]}
      aria-busy={phase === 'working'}
      onClick={updateNow}
    >
      {phase === 'failed' ? <CloudAlert /> : <CloudDownload />}
    </button>
    {createPortal(
      <button
        type="button"
        className="up-pill"
        data-phase={phase}
        aria-description={note || undefined}
        aria-busy={phase === 'working'}
        onClick={updateNow}
      >
        {phase === 'ready' ? 'Update' : phase === 'failed' ? 'Retry' : phase === 'working' ? 'Updating…' : 'Waiting'}
      </button>,
      document.body,
    )}
  </>
}

export function UpdateDot() {
  const { phase } = useUpdate()
  return phase === 'hidden' ? null : <span className="up-dot" data-phase={phase} />
}

export function UpdateStatus() {
  const { phase, note } = useUpdate()
  return note ? createPortal(<span className="up-status" role="status">
    <span className="up-note" key={phase + note}>{note}</span>
  </span>, document.body) : null
}

export function UpdateItem() {
  const { phase } = useUpdate()
  if (phase === 'hidden') return null
  const label = phase === 'ready' ? 'New update available' : phase === 'failed' ? 'Update didn’t finish' : labels[phase]
  return (
    <Menu.Item className="up-install" data-phase={phase} aria-label={label} onClick={updateNow}>
      <span>{label}</span>
      <span>{phase === 'failed' ? 'Retry' : phase === 'ready' ? 'Install' : '…'}</span>
    </Menu.Item>
  )
}
