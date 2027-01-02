import { useState } from 'react'
import { CalendarClock, Check, Trash2, TriangleAlert } from 'lucide-react'
import { failure, type Action, type Message } from './client'
import './postiz-card.css'

const verbs = { draft: 'Save draft', schedule: 'Schedule', now: 'Post now', delete: 'Delete' }
const services: Record<string, string> = {
  x: 'X',
  tiktok: 'TikTok',
  youtube: 'YouTube',
  linkedin: 'LinkedIn',
  'linkedin-page': 'LinkedIn Page',
  'instagram-standalone': 'Instagram',
}
const title = (s: string) => services[s] ?? s.charAt(0).toUpperCase() + s.slice(1)

// The exact posts a bot prepared. Nothing reaches Postiz until Approve.
export function PostizCard({ message, action }: { message: Message; action: Action }) {
  const [busy, setBusy] = useState(false)
  const [error, report] = useState('')
  const { status, items } = message.postiz!
  async function send(type: 'approvePostiz' | 'dismissPostiz') {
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
  const failed = items.filter((item) => item.result && item.result !== 'done').length
  return (
    <section className="postiz-card" aria-label="Postiz approval">
      {items.map((item, i) => (
        <article key={i}>
          <header>
            {item.result === 'done' ? (
              <Check size={15} />
            ) : item.result ? (
              <TriangleAlert size={15} />
            ) : item.action === 'delete' ? (
              <Trash2 size={15} />
            ) : (
              <CalendarClock size={15} />
            )}
            <strong>{verbs[item.action]}</strong>
            <span>
              {title(item.service)}
              {item.account && ' · @' + item.account.replace(/^@/, '')}
              {item.trial && ' · Trial reel'}
            </span>
          </header>
          {item.action !== 'now' && item.at && (
            <time dateTime={item.at}>
              {new Date(item.at).toLocaleString(undefined, {
                weekday: 'short',
                month: 'short',
                day: 'numeric',
                hour: 'numeric',
                minute: '2-digit',
                timeZoneName: 'short',
              })}
            </time>
          )}
          {item.text && <p>{item.text}</p>}
          {!!item.media.length && <small>{item.media.join(', ')}</small>}
          {item.note && <p role="alert">{item.note}</p>}
        </article>
      ))}
      {error && <p role="alert">{error}</p>}
      <footer role="status">
        {status === 'ready' ? (
          <>
            <button type="button" className="pill primary" disabled={busy} onClick={() => void send('approvePostiz')}>
              {items.length > 1 ? 'Approve all ' + items.length : verbs[items[0].action]}
            </button>
            <button type="button" className="pill" disabled={busy} onClick={() => void send('dismissPostiz')}>
              Dismiss
            </button>
          </>
        ) : status === 'running' ? (
          'Sending to Postiz…'
        ) : status === 'dismissed' ? (
          'Dismissed'
        ) : status === 'unknown' ? (
          'RGOS stopped partway. Check Postiz before trying again.'
        ) : failed ? (
          failed + ' of ' + items.length + ' need attention'
        ) : (
          'Done in Postiz'
        )}
      </footer>
    </section>
  )
}
