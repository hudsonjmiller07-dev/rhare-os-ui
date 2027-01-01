// Settings → Permissions: what bots keep an eye on, with pause and remove. The
// list is there only when a bot watches something. A chat sets a watch up.
import { useRef, useState } from 'react'
import { failure, type Action, type Snapshot } from './client'
import './settings-allowed.css'

type Watch = {
  id: string; threadId: string; botId: string; title: string
  minutes: number; paused: boolean; nextAt: number | null; revision: number; failures: number
}
/** What the server adds for this list. */
export type WatchState = Snapshot & { watches?: Watch[] }

const time = new Intl.DateTimeFormat(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' })
function every(minutes: number) {
  const [n, unit] = minutes % 1440 === 0 ? [minutes / 1440, 'day'] : minutes % 60 === 0 ? [minutes / 60, 'hour'] : [minutes, 'minute']
  return n === 1 ? 'Every ' + unit : 'Every ' + n + ' ' + unit + 's'
}

export function Watches({ state, action }: { state: WatchState; action: Action }) {
  const [busy, wait] = useState('')
  const [problem, warn] = useState('')
  const section = useRef<HTMLElement>(null)
  const watches = state.watches ?? []
  if (!watches.length) return null
  async function change({ id, revision }: Watch, what: 'pause' | 'resume' | 'remove') {
    if (busy) return
    wait(id + what)
    warn('')
    const page = section.current?.closest<HTMLElement>('.rp-settings')
    try {
      await action({ type: 'manageWatch', id, revision, action: what })
      // The row is gone. Keep the keyboard and VoiceOver near it.
      if (what === 'remove') requestAnimationFrame(() => {
        const near = section.current?.isConnected ? section.current.querySelector<HTMLElement>('h3') : page?.querySelector<HTMLElement>('.rp-title')
        near?.focus({ preventScroll: true })
      })
    } catch (error) {
      warn(failure(error))
    } finally {
      wait('')
    }
  }
  return (
    <section className="rp-section sa-section" data-setting="Watching" ref={section}>
      <h3 tabIndex={-1}>Watching</h3>
      <div className="rp-card">
        {watches.map((watch) => {
          const { id, title, paused } = watch
          const name = state.bots.find((bot) => bot.id === watch.botId)?.name ?? 'A bot'
          const main = paused ? 'resume' : 'pause'
          return (
            <div className="rp-row" key={id}>
              <span className="rp-grow">
                <bdi>{title}</bdi>
                <span className="rp-detail">
                  <bdi>{name}</bdi> · {paused ? 'Paused' : every(watch.minutes)}
                  {!paused && watch.nextAt !== null && ' · Next ' + time.format(watch.nextAt)}
                  {!paused && watch.failures > 0 && ' · The last check did not work'}
                </span>
              </span>
              <button type="button" className="pill" disabled={!!busy} aria-label={(paused ? 'Resume ' : 'Pause ') + title}
                onClick={() => void change(watch, main)}>
                {busy === id + main ? 'One moment…' : paused ? 'Resume' : 'Pause'}
              </button>
              <button type="button" className="pill" disabled={!!busy} aria-label={'Remove ' + title}
                onClick={() => void change(watch, 'remove')}>
                {busy === id + 'remove' ? 'One moment…' : 'Remove'}
              </button>
            </div>
          )
        })}
      </div>
      {problem && <p className="rp-tip sa-problem" role="alert">{problem}</p>}
      <p className="rp-tip">Your bots tell you when something changes. Ask a bot to watch something else.</p>
    </section>
  )
}
