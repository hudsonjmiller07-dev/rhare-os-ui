import type { ReactNode } from 'react'
import type { Bot, Thread } from '../client'

// In a group, a bot's name and its avatar lead to that bot's own chat. A bot
// without one keeps plain text.
export function OpenBot({
  bot,
  threads,
  open,
  avatar,
  children,
}: {
  bot?: Bot
  threads: Thread[]
  open: (id: string) => void
  // The name above already offers the same step to the keyboard.
  avatar?: boolean
  children: ReactNode
}) {
  const own = bot && threads.find((t) => !t.group && t.botIds[0] === bot.id)
  if (!own) return children
  return (
    <button
      type="button"
      className="open-bot"
      aria-label={'Open ' + bot.name + '’s chat'}
      tabIndex={avatar ? -1 : undefined}
      onClick={() => open(own.id)}
    >
      {children}
    </button>
  )
}
