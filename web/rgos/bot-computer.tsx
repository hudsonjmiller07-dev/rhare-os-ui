import { useEffect, useState } from 'react'
import { Globe, RefreshCw, Server } from 'lucide-react'
import { failure, request, type Bot } from './client'
import { Panel } from './panels'
import './bot-computer.css'

export type HostStatus = {
  configured: boolean
  host: string
  name: string
  os: string
  cores: number
  memory: number
  available: number
  disk?: number
  free?: number
  uptime: number
  browser: boolean
}

function Usage({ label, total, free }: { label: string; total: number; free: number }) {
  const used = Math.max(0, total - free)
  const gb = (bytes: number) => (bytes / 2 ** 30).toFixed(1)
  return (
    <div className="host-usage">
      <span>{label}</span>
      <span>
        {gb(used)} of {gb(total)} GiB used
      </span>
      <meter aria-label={label} min={0} max={total} value={used} />
    </div>
  )
}

export function HostDetails({
  bot,
  initial,
  count,
  browse,
}: {
  bot?: Bot
  initial?: HostStatus
  count: number
  browse?: () => void
}) {
  const [status, set] = useState(initial)
  const [error, report] = useState('')
  const [revision, reload] = useState(0)
  const url = bot ? '/api/computer/bot?botId=' + encodeURIComponent(bot.id) : '/api/computer'
  useEffect(() => {
    const controller = new AbortController()
    let busy = false
    const refresh = async () => {
      if (busy || document.hidden) return
      busy = true
      try {
        const data = await request<HostStatus>(url, undefined, undefined, controller.signal)
        if (!controller.signal.aborted) {
          set(data)
          report('')
        }
      } catch (e) {
        if (!controller.signal.aborted) report(failure(e))
      } finally {
        busy = false
      }
    }
    void refresh()
    const timer = setInterval(refresh, 15000)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      controller.abort()
      clearInterval(timer)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [url, revision])
  return (
    <section className="host-details">
      <div className="host-title">
        <Server size={21} />
        <h2>{status ? status.host + ' · ' + status.name : 'Shared server'}</h2>
        <button
          className="icon"
          title="Refresh computer"
          aria-label="Refresh computer"
          onClick={() => reload((r) => r + 1)}
        >
          <RefreshCw size={15} />
        </button>
      </div>
      {error ? (
        <p role="alert">{error}</p>
      ) : !status ? (
        <p role="status">Checking server…</p>
      ) : (
        <>
          <div>
            <strong>Online</strong> · {status.os} · {status.cores} CPU{status.cores === 1 ? '' : 's'} · Up{' '}
            {Math.floor(status.uptime / 3600)}h {Math.floor(status.uptime / 60) % 60}m
          </div>
          <p>
            {bot ? bot.name + ' runs on this server.' : 'RGOS runs on this server.'} Shared by {count}{' '}
            {count === 1 ? 'bot' : 'bots'}.
          </p>
          <Usage label="Memory" total={status.memory} free={status.available} />
          {status.disk !== undefined && status.free !== undefined && (
            <Usage label="Storage" total={status.disk} free={status.free} />
          )}
          <p>Web reader · {status.browser ? 'Available' : 'Unavailable'}</p>
          {status.browser && browse && (
            <button className="pill" onClick={browse}>
              <Globe size={15} /> Read a public page
            </button>
          )}
          <small>Server status only. There’s no interactive desktop in this view.</small>
        </>
      )}
    </section>
  )
}
export default function BotComputer({
  bot,
  close,
  browse,
  count,
}: {
  bot: Bot
  close: () => void
  browse?: () => void
  count: number
}) {
  return (
    <Panel title="Bot computer" close={close}>
      <HostDetails bot={bot} count={count} browse={browse} />
    </Panel>
  )
}
