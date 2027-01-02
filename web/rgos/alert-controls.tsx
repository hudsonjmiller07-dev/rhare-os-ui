import { useEffect, useState, useRef } from 'react'
import { BellOff, BellRing, ChevronDown, ChevronRight, Send } from 'lucide-react'
import { request, type Snapshot } from './client'
import {
  checkBotAlert,
  localAlerts,
  localChoices,
  saveChoices,
  type AlertCheck,
  type AlertChoices,
} from './notifications'
import { Switch } from './panels'
import { Portrait } from './marks'
import { swRegistration } from '@/pwa/register'
import './alert-controls.css'

const path = '/api/v1/notifications/push/preferences'
async function device() {
  const endpoint = (await (await swRegistration())?.pushManager.getSubscription())?.endpoint
  if (!endpoint) throw Error()
  return endpoint
}
type Current = { prefs: AlertChoices; endpoint?: string }
async function readCurrent(local: boolean, csrf: string): Promise<Current> {
  if (local) return { prefs: localChoices() }
  const endpoint = await device()
  const prefs = await request<AlertChoices>(path, { endpoint }, csrf)
  // Missing registration or a worker that cannot protect stale writes.
  if (!prefs.revision) throw Error()
  return { prefs, endpoint }
}

function BotCheck({
  state,
  current,
  disabled,
  reload,
}: {
  state: Snapshot
  current: Current
  disabled: boolean
  reload: () => void
}) {
  const bots = state.threads.filter((chat) => !chat.group)
  const [opened, expand] = useState(false)
  const [id, choose] = useState(() => bots.find((chat) => location.pathname === '/n/' + chat.id)?.id ?? '')
  const [pending, wait] = useState(false)
  const [result, report] = useState<{ code: AlertCheck; revision: string }>()
  if (!bots.length) return null
  const local = localAlerts(state)
  const { prefs, endpoint } = current
  const thread = bots.find((chat) => chat.id === id)
  const muted = !!thread && prefs.muted.includes(thread.id)
  const status = result?.revision === prefs.revision ? result.code : undefined
  const names = new Set<string>()
  const duplicate = new Set<string>()
  for (const chat of bots) {
    if (names.has(chat.title)) duplicate.add(chat.title)
    names.add(chat.title)
  }
  async function send() {
    if (pending || !thread || disabled || muted) return
    wait(true)
    report(undefined)
    try {
      const code = await checkBotAlert(state, thread, prefs.revision, endpoint)
      report({ code, revision: prefs.revision })
    } catch {
      report({ code: 'failed', revision: prefs.revision })
    } finally {
      wait(false)
    }
  }
  const accepted = local ? 'Browser accepted the test.' : 'Push service accepted the test.'
  return (
    <>
      <button
        type="button"
        aria-label="Check a bot alert"
        aria-expanded={opened}
        className="rp-row"
        onClick={() => expand(!opened)}
      >
        <BellRing size={16} />
        <span className="rp-grow">
          Check a bot alert
          <span className="rp-detail">Try a direct chat link on this device without using a model.</span>
        </span>
        {opened ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
      </button>
      {opened && (
        <div role="group" className="ac-check" aria-label="Bot alert test">
          <div className="ac-choice">
            {thread && <Portrait thread={thread} bots={state.bots} size={32} />}
            <select
              aria-label="Bot to test"
              value={thread?.id ?? ''}
              disabled={pending}
              onChange={(e) => {
                choose(e.target.value)
                report(undefined)
              }}
            >
              <option value="" disabled>
                Choose a bot
              </option>
              {bots.map((chat) => (
                <option key={chat.id} value={chat.id}>
                  {chat.title}
                  {duplicate.has(chat.title) ? ' · ' + chat.id.slice(0, 6) : ''}
                  {prefs.muted.includes(chat.id) ? ' (muted)' : ''}
                </option>
              ))}
            </select>
          </div>
          <div className="rp-detail">
            {muted
              ? 'Muted on this device. Unmute this bot in Mute chats to test.'
              : prefs.names
                ? 'The bot’s name can appear on the lock screen. No message text is included.'
                : 'The alert shows RGOS only. No bot name or message text is included.'}
          </div>
          {status === 'changed' || status === 'muted' ? (
            <button
              type="button"
              className="pill"
              onClick={() => {
                report(undefined)
                reload()
              }}
            >
              Reload alert settings
            </button>
          ) : (
            <button
              type="button"
              className="pill primary"
              disabled={!thread || muted || pending || disabled || status === 'expired'}
              onClick={() => void send()}
            >
              <Send size={14} /> {pending ? 'Sending…' : 'Send bot test'}
            </button>
          )}
          {status && (
            <div role="status" className="ac-receipt">
              {status === 'accepted'
                ? accepted + ' Tap the alert to open this chat. Delivery isn’t confirmed here.'
                : status === 'changed' || status === 'muted'
                  ? 'Alert settings changed. Nothing was sent. Reload settings or turn Task alerts off and on.'
                  : status === 'expired'
                    ? 'This device’s registration expired. Turn Task alerts off and on to reconnect.'
                    : status === 'blocked'
                      ? 'Check notification permission on this device, then reopen Settings.'
                      : 'Couldn’t confirm the test. Check your connection and notification settings.'}
            </div>
          )}
          <div className="rp-detail">
            {local
              ? state.macAlerts
                ? 'Keep RGOS open. Test the menu bar app separately under RGOS → Mac task alerts → Test recent chat.'
                : 'Keep RGOS open. Check notification permissions for this browser and your device’s Focus settings.'
              : 'On iPhone, open RGOS from the Home Screen. Check Settings → Notifications → RGOS and Focus.'}
          </div>
        </div>
      )}
    </>
  )
}

export function AlertControls({ state, working }: { state: Snapshot; working?: boolean }) {
  const local = localAlerts(state)
  const [current, show] = useState<Current>()
  const prefs = current?.prefs
  const [error, warn] = useState('')
  const [busy, setBusy] = useState(false)
  const [opened, expand] = useState(false)
  const [query, filter] = useState('')
  const serial = useRef(0)
  const [attempt, retry] = useState(0)
  useEffect(() => {
    let open = true
    async function load() {
      const n = ++serial.current
      try {
        const next = await readCurrent(local, state.csrf)
        if (open && serial.current === n) {
          show(next)
          warn('')
        }
      } catch {
        if (open && serial.current === n) {
          show(undefined)
          warn(
            'Couldn’t load the alert settings for this device. Retry or turn Task alerts off and on to reconnect.',
          )
        }
      }
    }
    void load()
    const change = local ? 'storage' : 'rgos:push-restored'
    window.addEventListener(change, load)
    return () => {
      open = false
      window.removeEventListener(change, load)
    }
  }, [state.csrf, local, attempt])
  async function save(patch: Partial<Pick<AlertChoices, 'names' | 'muted' | 'previews'>>) {
    if (!prefs || !current || busy) return
    const next = { ...prefs, ...patch }
    if (next.muted.length > 256) {
      warn('Unmute a chat first. You can mute up to 256 chats on this device.')
      return
    }
    const n = ++serial.current
    setBusy(true)
    warn('')
    try {
      const { endpoint } = current
      if (local ? endpoint !== undefined : endpoint !== (await device())) throw Error()
      const saved = local
        ? await saveChoices(next)
        : await request<AlertChoices>(path, { endpoint, settings: next }, state.csrf)
      if (serial.current === n) show({ prefs: saved, endpoint })
    } catch {
      // Re-read once. Never replay the edit against a changed registration
      // or silently merge in a lock-screen setting the owner just disabled.
      const fresh = await readCurrent(local, state.csrf).catch(() => undefined)
      if (serial.current === n) {
        show(fresh)
        warn(
          fresh
            ? 'Couldn’t save alert settings. Current settings reloaded. Review them and try again.'
            : 'Couldn’t save alert settings. Check that alerts are still on.',
        )
      }
    } finally {
      setBusy(false)
    }
  }
  const chats = state.threads.filter((t) =>
    t.title.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()),
  )
  return (
    <>
      {prefs && (
        <>
          <div className="rp-row">
            <span className="rp-grow">
              Show chat names{' '}
              <span className="rp-detail">
                Show bot and group names on this device’s lock screen.
              </span>
            </span>
            <Switch
              label="Show chat names"
              value={prefs.names}
              disabled={busy || working}
              change={() => void save({ names: !prefs.names })}
            />
          </div>
          <div className="rp-row">
            <span className="rp-grow">
              Show the message in notifications
              <span className="rp-detail">
                Show the start of a reply or a short approval request on this device’s lock screen.
              </span>
            </span>
            <Switch
              label="Show the message in notifications"
              value={prefs.previews === true}
              disabled={busy || working}
              change={() => void save({ previews: !prefs.previews })}
            />
          </div>
          {state.threads.length > 0 && (
            <>
              <button
                type="button"
                aria-label="Mute chats"
                aria-expanded={opened}
                className="rp-row"
                onClick={() => expand(!opened)}
              >
                <BellOff size={16} />
                <span className="rp-grow">Mute chats</span>
                <span className="rp-detail">{prefs.muted.length || 'None'}</span>
                {opened ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
              </button>
              {opened && (
                <div className="ac-chats">
                  <input
                    type="search"
                    aria-label="Search chats to mute"
                    placeholder="Search chats"
                    value={query}
                    onChange={(e) => filter(e.target.value)}
                  />
                  <div role="group" aria-label="Mute alerts on this device">
                    {chats.map((t) => {
                      const muted = prefs.muted.includes(t.id)
                      return (
                        <div className="rp-row" key={t.id}>
                          <Portrait thread={t} bots={state.bots} size={30} />
                          <span className="rp-grow">{t.title}</span>
                          <Switch
                            value={muted}
                            label={'Mute ' + t.title}
                            disabled={busy || working}
                            change={() =>
                              void save({
                                muted: muted
                                  ? prefs.muted.filter((id) => id !== t.id)
                                  : [...prefs.muted, t.id],
                              })
                            }
                          />
                        </div>
                      )
                    })}
                    {!chats.length && <p className="rp-row rp-detail">No matching chats</p>}
                  </div>
                </div>
              )}
            </>
          )}
          <BotCheck
            state={state}
            current={current}
            disabled={busy || !!working}
            reload={() => retry((i) => i + 1)}
          />
        </>
      )}
      {error && (
        <div className="rp-row">
          <span className="rp-grow rp-detail" role="alert">
            {error}
          </span>
          <button type="button" className="pill" onClick={() => retry((i) => i + 1)}>
            Retry
          </button>
        </div>
      )}
    </>
  )
}
