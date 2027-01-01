import { useEffect, useRef, useState } from 'react'
import { Menu } from '@base-ui/react/menu'
import { Ellipsis, EyeOff, Folder, Search, SquarePen, Trash2 } from 'lucide-react'
import BotTemplate from '../bot-template'
import type { Bot } from '../client'
import { storedBotColor } from '../marks'
import { Panel } from '../panels'
import { getAvatar } from '../preferences'
import { characterFor } from './characters'
import { CopyIdIcon } from './menu-icons'

// The two round buttons at the top right of a chat's page on phones.
export function ShareBot({ bot }: { bot: Bot }) {
  const [open, show] = useState(false)
  const { photo, shape, icon, letters } = getAvatar(bot.id, bot.appearance)
  // Without a choice of its own, a bot shows the character that belongs to it.
  const shown = photo ? undefined : (icon ?? (shape === 'Circle' && !letters ? characterFor(bot.id) : undefined))
  return (
    <>
      <button className="rb-round" aria-label="Share Bot" aria-haspopup="dialog" onClick={() => show(true)}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" aria-hidden="true">
          <path d="M9.5 5H6a2.5 2.5 0 0 0-2.5 2.5V18A2.5 2.5 0 0 0 6 20.5h11a2.5 2.5 0 0 0 2.5-2.5v-1.5" />
          <path d="M14.5 3 21 8.7l-6.5 5.8v-3.3c-2.9 0-5 .9-6.5 3.3.2-4.3 2.4-7.5 6.5-8z" />
        </svg>
      </button>
      {open && (
        <Panel
          title="Share Bot"
          description="Save how this Bot is set up as a file. Chats, files and passwords stay here."
          close={() => show(false)}
        >
          <BotTemplate
            source={{
              name: bot.name,
              roleTitle: bot.roleTitle ?? '',
              order: bot.order,
              instructions: bot.instructions ?? '',
              avatar: { color: storedBotColor(bot), shape, icon: shown },
            }}
            dirty={false}
            load={() => {}}
            close={() => show(false)}
          />
        </Panel>
      )}
    </>
  )
}

export function BotMenu({
  id,
  rename,
  find,
  library,
  hide,
  remove,
}: {
  id: string
  rename: () => void
  find?: () => void
  library: () => void
  hide?: () => void
  remove?: () => void
}) {
  const place = useRef<HTMLDivElement>(null)
  const [note, say] = useState('')
  useEffect(() => {
    if (!note) return
    const timer = window.setTimeout(() => say(''), 2100)
    return () => window.clearTimeout(timer)
  }, [note])
  async function copy() {
    try {
      await navigator.clipboard.writeText(id)
      say('ID copied')
    } catch {
      say('Couldn’t copy the ID')
    }
  }
  return (
    <div className="rb-menu" ref={place}>
      <Menu.Root modal={false}>
        <Menu.Trigger className="rb-round" aria-label="More">
          <Ellipsis size={19} />
        </Menu.Trigger>
        <Menu.Portal container={place}>
          {/* It opens over its own button. */}
          <Menu.Positioner side="bottom" align="end" sideOffset={-44} collisionPadding={8} className="rb-menu-place">
            <Menu.Popup className="rb-menu-list">
              <Menu.Item onClick={rename}>
                <SquarePen /> Rename
              </Menu.Item>
              {find && (
                <Menu.Item onClick={find}>
                  <Search /> Find in chat
                </Menu.Item>
              )}
              <Menu.Item onClick={library}>
                <Folder /> Library
              </Menu.Item>
              <Menu.Item onClick={() => void copy()}>
                <CopyIdIcon /> Copy ID
              </Menu.Item>
              {hide && (
                <Menu.Item className="rb-red" aria-description="Only on this device. Work and alerts continue." onClick={hide}>
                  <EyeOff /> Hide
                </Menu.Item>
              )}
              {remove && (
                <Menu.Item className="rb-red" onClick={remove}>
                  <Trash2 /> Delete Bot
                </Menu.Item>
              )}
            </Menu.Popup>
          </Menu.Positioner>
        </Menu.Portal>
      </Menu.Root>
      <span role="status" className={note ? 'rb-note' : 'rb-hidden'}>
        {note}
      </span>
    </div>
  )
}

export const LibraryIcon = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M10.5 20H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.7.9l.8 1.2a2 2 0 0 0 1.7.9H20a2 2 0 0 1 2 2v1.5" />
    <path d="M14 13v7.5M17.5 13v7.5M20.5 13.2l1.8 7.2" />
  </svg>
)
