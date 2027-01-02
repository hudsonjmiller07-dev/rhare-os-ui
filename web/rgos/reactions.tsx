import { useState } from 'react'
import { Check } from 'lucide-react'
import { failure, type Action, type Bot, type Message } from './client'
import { Panel } from './panels'
import './reactions.css'

const quick = ['👍', '❤️', '😂', '🙌', '🔥', '👀', '🎉', '💡', '🙏', '✅']
const matcher = (() => {
  try {
    // Construct at runtime so older WebViews can still open the chat.
    return new RegExp('^\\p{RGI_Emoji}$', 'v')
  } catch {
    return null
  }
})()
function single(value: string) {
  const text = value.trim()
  if (!text || text.length > 40) return ''
  if (matcher) {
    if (matcher.test(text)) return text
    // Some keyboards omit the emoji presentation selector on a heart.
    return text.length < 40 && matcher.test(text + '\ufe0f') ? text + '\ufe0f' : ''
  }
  // The server enforces the exact Unicode sequence on every request.
  if (!/[\p{Extended_Pictographic}\p{Regional_Indicator}\u20e3]/u.test(text)) return ''
  if (typeof Intl.Segmenter === 'function' && [...new Intl.Segmenter().segment(text)].length !== 1) return ''
  return text
}
type Props = {
  message: Message
  bots: Bot[]
  action: Action
  open: boolean
  close: () => void
}
export function MessageReactions(props: Props) {
  if (props.message.status !== 'done' || (!props.open && !props.message.reactions?.length)) return null
  return <Reactions {...props} />
}
function Reactions({ message, bots, action, open, close }: Props) {
  const [busy, wait] = useState(false)
  const [error, report] = useState('')
  const grouped = new Map<string, string[]>()
  const mine = new Set<string>()
  for (const { emoji, botId } of message.reactions ?? []) {
    const actors = grouped.get(emoji) ?? []
    if (!botId) mine.add(emoji)
    actors.push(botId ? (bots.find((b) => b.id === botId)?.name ?? 'Bot') : 'You')
    grouped.set(emoji, actors)
  }
  async function toggle(emoji: string) {
    if (busy || !emoji) return
    wait(true)
    report('')
    try {
      await action({ type: 'react', messageId: message.id, emoji, active: !mine.has(emoji) })
      if (open) close()
    } catch (cause) {
      report(failure(cause))
    } finally {
      wait(false)
    }
  }
  const label = (emoji: string) => (mine.has(emoji) ? 'Remove ' : 'Add ') + emoji + ' reaction'
  return (
    <>
      {!!grouped.size && (
        <div className={grouped.size <= 4 ? 'rx-anchor' : 'rx-many'}>
          <div className="rx-strip" role="group" aria-label="Reactions">
            {[...grouped].map(([emoji, names]) => (
              <button
                key={emoji}
                type="button"
                title={names.join(', ')}
                aria-label={label(emoji)}
                aria-description={names.join(', ')}
                aria-pressed={mine.has(emoji)}
                disabled={busy}
                onClick={() => toggle(emoji)}
              >
                <span>{emoji}</span>
                {names.length > 1 && <small>{names.length}</small>}
              </button>
            ))}
          </div>
        </div>
      )}
      {open ? (
        <Picker
          grouped={grouped}
          mine={mine}
          label={label}
          busy={busy}
          error={error}
          toggle={toggle}
          close={() => {
            report('')
            close()
          }}
        />
      ) : (
        error && (
          <div className="rx-error" role="alert">
            {error}
          </div>
        )
      )}
    </>
  )
}

function Picker({
  grouped,
  mine,
  label,
  busy,
  error,
  toggle,
  close,
}: {
  grouped: Map<string, string[]>
  mine: Set<string>
  label: (emoji: string) => string
  busy: boolean
  error: string
  toggle: (emoji: string) => void
  close: () => void
}) {
  const [value, enter] = useState('')
  const emoji = single(value)
  const full = mine.size >= 20
  const blocked = (item: string) => busy || (full && !mine.has(item))
  const invalid = !!value.trim() && !emoji
  return (
    <Panel
      title="React to message"
      description="Choose an emoji again to remove it."
      close={close}
    >
      <div className="rx-grid" role="group" aria-label="Quick reactions">
        {quick.map((item) => (
          <button
            key={item}
            type="button"
            aria-label={label(item)}
            data-tip={label(item)}
            aria-pressed={mine.has(item)}
            disabled={blocked(item)}
            onClick={() => toggle(item)}
          >
            {item}
            {mine.has(item) && <Check size={12} />}
          </button>
        ))}
      </div>
      <form
        className="rx-custom"
        onSubmit={(event) => {
          event.preventDefault()
          if (emoji && !blocked(emoji)) toggle(emoji)
        }}
      >
        <input
          className="rp-input"
          aria-label="Custom emoji"
          placeholder="Type or paste emoji"
          autoComplete="off"
          spellCheck={false}
          value={value}
          aria-invalid={invalid}
          disabled={busy}
          onChange={(event) => enter(event.currentTarget.value)}
        />
        <button className="pill primary" disabled={!emoji || blocked(emoji)}>
          {mine.has(emoji) ? 'Remove' : 'Add'}
        </button>
      </form>
      {invalid && <div role="alert">Enter one emoji.</div>}
      {full && <div className="rp-note">You have 20 reactions. Remove one to add another.</div>}
      {error && <div role="alert">{error}</div>}
      {!!grouped.size && (
        <div className="rx-list" role="group" aria-label="Who reacted">
          {[...grouped].map(([item, names]) => (
            <button
              key={item}
              type="button"
              aria-label={label(item)}
              aria-description={names.join(', ')}
              disabled={blocked(item)}
              onClick={() => toggle(item)}
            >
              <span>{item}</span>
              <span>{names.join(', ')}</span>
              <small>{mine.has(item) ? 'Remove' : 'Add'}</small>
            </button>
          ))}
        </div>
      )}
    </Panel>
  )
}
