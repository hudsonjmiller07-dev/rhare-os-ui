import { Menu } from '@base-ui/react/menu'
import { ChevronRight, History } from 'lucide-react'
import type { Message } from '../client'

// Which earlier messages the bot was given for an answer. An entry in the
// message menu that opens the list; choosing one goes to that message.
export function EarlierMessages({
  sources,
  when,
  open,
}: {
  sources: Message[]
  when: (at: number) => string
  open: (id: string) => void
}) {
  if (!sources.length) return null
  return (
    <Menu.SubmenuRoot>
      <Menu.SubmenuTrigger className="earlier-entry">
        <History />
        {sources.length} earlier {sources.length === 1 ? 'message' : 'messages'}
        <ChevronRight className="earlier-more" />
      </Menu.SubmenuTrigger>
      <Menu.Portal>
        <Menu.Positioner sideOffset={4} collisionPadding={10} className="menu-pos">
          <Menu.Popup className="menu recall-sources" aria-label="Earlier messages in context">
            <div className="recall-title">Earlier messages shared with the bot</div>
            {sources.map((source) => (
              <Menu.Item key={source.id} onClick={() => open(source.id)}>
                <span>
                  <small>{when(source.createdAt)}</small>
                  <span>{source.text}</span>
                </span>
                <ChevronRight size={14} />
              </Menu.Item>
            ))}
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.SubmenuRoot>
  )
}
