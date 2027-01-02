import { useState } from 'react'
import { Key } from 'lucide-react'
import { failure, type Action, type Message } from './client'
import './agent-approval-card.css'

function statusLine(status: NonNullable<Message['approval']>['status']) {
  switch (status) {
    case 'pending':
      return 'Waiting for the reply to finish'
    case 'running':
      return 'Approved. Working on it…'
    case 'done':
      return 'Approved'
    case 'failed':
      return 'Approved, but the action failed.'
    case 'dismissed':
      return 'Not approved'
    default:
      return 'RGOS could not confirm what happened.'
  }
}

// What a bot wants to spend. Nothing happens until Approve.
export function ApprovalCard({ message, action }: { message: Message; action: Action }) {
  const [busy, setBusy] = useState(false)
  const [error, report] = useState('')
  const { status, summary, details, keys, result } = message.approval!
  const uses = Array.isArray(keys) && keys.every((key) => typeof key === 'string') && keys.join(', ')
  async function send(type: 'approveRequest' | 'dismissRequest') {
    setBusy(true)
    report('')
    try {
      await action({ type, messageId: message.id })
    } catch (e) {
      report(failure(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="agent-approval-card" aria-label="Approval request">
      <strong dir="auto">{typeof summary === 'string' && summary}</strong>
      {typeof details === 'string' && details && <p dir="auto">{details}</p>}
      {uses && <small><Key size={14} aria-hidden="true" style={{ display: 'inline' }} /> Uses: {uses}</small>}
      {error && <p role="alert">{error}</p>}
      <footer role="status">
        {status === 'ready' ? (
          <>
            <button
              type="button"
              className="pill primary"
              disabled={busy}
              onClick={() => void send('approveRequest')}
            >
              Approve
            </button>
            <button
              type="button"
              className="pill"
              disabled={busy}
              onClick={() => void send('dismissRequest')}
            >
              Dismiss
            </button>
          </>
        ) : (
          statusLine(status)
        )}
        {(status === 'failed' || status === 'done') && typeof result === 'string' && result && <p dir="auto">{result}</p>}
      </footer>
    </section>
  )
}
