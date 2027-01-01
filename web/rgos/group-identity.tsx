import { useState } from 'react'
import { Check, LoaderCircle, MonitorSmartphone } from 'lucide-react'
import { failure, type Action, type Bot, type Thread } from './client'
import { Panel } from './panels'
import { Portrait } from './marks'
import { BotGrid } from './bot-picker'
import './group-identity.css'

type Props = { thread: Thread; bots: Bot[]; action: Action; close: () => void }
type Look = Thread['groupAvatar']

function sameAvatar(a: Look, b: Look) {
  return a?.icon === b?.icon && a?.shape === b?.shape && a?.color === b?.color
}

export default function GroupProfile({ thread, bots, action, close }: Props) {
  // A live update must not replace the original values used for conflict detection.
  const [initial] = useState(() => ({ id: thread.id, title: thread.title, avatar: thread.groupAvatar }))
  const [name, setName] = useState(initial.title)
  const [avatar, setAvatar] = useState<Look>(initial.avatar)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const unchanged = name === initial.title
  // Groups generated from several bot names can have longer original titles.
  const title = unchanged ? initial.title : name.trim()
  const invalid =
    !unchanged &&
    (title.length > 100 ||
      !/[^\s\p{Cf}]/u.test(title) ||
      /[\p{Cc}\p{Cs}\p{Zl}\p{Zp}\p{Bidi_Control}]/u.test(title))
  const changed = title !== initial.title || !sameAvatar(avatar, initial.avatar)
  const mosaic = { ...thread, groupAvatar: undefined }
  return (
    <Panel title="Group profile" close={close} locked={saving}>
      <form
        className="rp-form gp-form"
        onSubmit={async (event) => {
          event.preventDefault()
          if (saving || invalid || !changed) return
          setSaving(true)
          setError('')
          try {
            await action({
              type: 'editGroup',
              threadId: initial.id,
              title,
              expectedTitle: initial.title,
              groupAvatar: avatar ?? null,
              expectedAvatar: initial.avatar ?? null,
            })
            close()
          } catch (e) {
            setError(failure(e))
            setSaving(false)
          }
        }}
      >
        <div className="rp-identity">
          <Portrait thread={{ ...thread, groupAvatar: avatar }} bots={bots} size={54} />
          <label className="rp-profile">
            <span className="rp-label">Group name</span>
            <input
              className="rp-input"
              dir="auto"
              autoComplete="off"
              value={name}
              maxLength={100}
              aria-invalid={invalid}
              aria-describedby={invalid ? 'gp-name-error' : undefined}
              disabled={saving}
              onChange={(event) => setName(event.target.value)}
            />
          </label>
        </div>
        {invalid && (
          <div id="gp-name-error" role="alert">
            Use one line of up to 100 characters.
          </div>
        )}
        <fieldset className="rp-field" disabled={saving}>
          <legend className="rp-label">Group icon</legend>
          <button
            className="gp-mosaic"
            aria-label="Use member mosaic"
            aria-pressed={!avatar}
            type="button"
            onClick={() => setAvatar(undefined)}
          >
            <Portrait thread={mosaic} bots={bots} size={32} />
            <span>Member mosaic</span>
            {!avatar && <Check size={17} />}
          </button>
          <BotGrid
            icon={avatar?.icon}
            color={avatar?.color ?? '#1e87fc'}
            pick={(icon, color) => setAvatar({ icon, color, shape: 'Circle' })}
          />
        </fieldset>
        <div className="rp-submit">
          {error && <div role="alert">{error}</div>}
          <p className="rp-note gp-scope">
            <MonitorSmartphone size={16} aria-hidden="true" />
            <span>
              Syncs to your RGOS devices.
              <span className="gp-context"> Members and chat colors stay the same.</span>
            </span>
          </p>
          <button type="submit" disabled={saving || invalid || !changed} aria-busy={saving}>
            {saving && <LoaderCircle size={16} className="rp-spin" />} Save changes
          </button>
        </div>
      </form>
    </Panel>
  )
}
