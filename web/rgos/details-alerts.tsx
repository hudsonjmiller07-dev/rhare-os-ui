import { useState, type ReactNode } from 'react'
import { Bell, BellOff, ChevronDown, Users } from 'lucide-react'
import { failure, type Action, type Bot, type GroupNotifications, type Thread } from './client'

type Props = {
  thread: Thread
  members: Bot[]
  action: Action
  memberRow: (bot: Bot) => ReactNode
}

export function MemberNotifications({ thread, members, action, memberRow }: Props) {
  const [busy, saving] = useState(false)
  const [error, warn] = useState('')
  const settings = thread.alerts
  async function save(next: GroupNotifications | null) {
    if (busy) return
    warn('')
    saving(true)
    try {
      await action({
        type: 'setGroupAlerts',
        threadId: thread.id,
        settings: next,
        expected: settings ?? null,
      })
    } catch (cause) {
      warn(failure(cause))
    } finally {
      saving(false)
    }
  }
  return (
    <section className="dt-section dt-notices" aria-label="Group notifications">
      <div className="dt-heading">
        <h3>Notifications</h3>
        <span role="status">{busy && 'Saving…'}</span>
      </div>
      <div className="dt-modes" role="group" aria-label="Completion alerts">
        <button disabled={busy} aria-pressed={!settings} onClick={() => settings && void save(null)}>
          <Users size={15} /> Summary
        </button>
        <button
          disabled={busy}
          aria-pressed={!!settings}
          onClick={() =>
            !settings && void save(Object.fromEntries(thread.botIds.map((id) => [id, 'all' as const])))
          }
        >
          <Bell size={15} /> By bot
        </button>
      </div>
      <p>
        {settings
          ? 'Only me covers replies to your requests, including @everyone. All also covers replies to other bots.'
          : 'One alert when a task finishes. Choose By bot to set reply alerts for each member.'}
      </p>
      {error && (
        <p className="dt-notice-error" role="alert">
          {error}
        </p>
      )}
      <div className="dt-members" role="group" aria-label={'Group members · ' + members.length}>
        {members.map((bot) => (
          <div className="dt-member" key={bot.id}>
            {memberRow(bot)}
            {settings && (
              <label className="dt-picker" data-level={settings[bot.id]}>
                {settings[bot.id] === 'mute' ? <BellOff size={14} /> : <Bell size={14} />}
                <span>{{ all: 'All', mine: 'Only me', mute: 'Mute' }[settings[bot.id]]}</span>
                <ChevronDown size={13} />
                <select
                  aria-label={'Notifications for ' + bot.name}
                  value={settings[bot.id]}
                  disabled={busy}
                  onChange={(e) =>
                    void save({ ...settings, [bot.id]: e.target.value as GroupNotifications[string] })
                  }
                >
                  <option value="all">All</option>
                  <option value="mine">Only me</option>
                  <option value="mute">Mute</option>
                </select>
              </label>
            )}
          </div>
        ))}
      </div>
      <p>
        These choices apply wherever task alerts are on. A muted chat stays silent on that device.
        {settings && ' Pauses and errors use one group alert.'}
      </p>
      <p>Names stay hidden unless you enable Show chat names on that device.</p>
    </section>
  )
}
