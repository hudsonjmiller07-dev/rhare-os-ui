import { BotGlyph } from './bot-glyph'
import { isGlyph, type Glyph } from './bot-styles'
import { useLayoutEffect, useRef, type ReactNode } from 'react'
import { Menu } from '@base-ui/react/menu'
import { PanelsTopLeft } from 'lucide-react'
import { type Bot, type Model, type Thread } from './client'
import { getAvatar, getBotColor, type BotAvatar } from './preferences'
import chatgpt from './assets/openai.svg'
import claude from './assets/claude-color.svg'
import gemini from './assets/gemini-color.svg'
import grok from './assets/grok.svg'
import { OwnerFace } from './brand/owner-face'
import { Character, characterFor, savedColor, shownColor, type CharacterState } from './brand/characters'

declare const __BRANDED__: boolean

const marks = { chatgpt, claude, gemini, grok }
export function ProviderLogo({ id, size = 20 }: { id: Model; size?: number }) {
  return (
    <img
      aria-hidden="true"
      alt=""
      className={'provider-logo ' + id}
      draggable={false}
      src={marks[id]}
      width={size}
      height={size}
    />
  )
}
export function ProviderTile({ id }: { id: Model | 'computer' }) {
  return (
    <span className={'provider-tile ' + id}>
      {id === 'computer' ? <PanelsTopLeft size={23} /> : <ProviderLogo id={id} size={26} />}
    </span>
  )
}

type Identity = Pick<Bot, 'id' | 'name' | 'appearance'>
const colors = [
  '#763ded',
  '#d72038',
  '#0c8eac',
  '#26804d',
  '#b82261',
  '#e16b16',
  '#3064d8',
  '#096e66',
  '#5855ba',
  '#b17a0e',
]
export const botColor = (bot: Identity) => (__BRANDED__ ? shownColor(storedBotColor(bot)) : storedBotColor(bot))
// The value to save again. In a branded build the one on screen can differ.
export function storedBotColor(bot: Identity) {
  const preferred = getBotColor(bot.id, bot.appearance)
  if (__BRANDED__) return savedColor(bot.id, bot.name, preferred)
  if (preferred) return preferred
  if (bot.name.trim().toUpperCase() === 'CEO') return '#455366'
  const hash = Array.from(bot.name.toLowerCase()).reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7)
  return colors[hash % colors.length]
}
export function initials(name: string) {
  const words = name.trim().match(/[\p{L}\p{N}]+/gu) ?? []
  const raw = words.join('')
  if (!raw) return Array.from(name)[0] || '?'
  const label =
    Array.from(raw).length <= 3
      ? raw
      : words
          .map((w) => Array.from(w)[0])
          .slice(0, 3)
          .join('')
  return label.toUpperCase().slice(0, 3)
}
// Bold silhouettes stay distinct even in the small group mosaic.
const emblems: Record<Exclude<NonNullable<BotAvatar['icon']>, Glyph>, ReactNode> = {
  Orbit: (
    <g transform="rotate(-33 12 12)">
      <circle cx="12" cy="12" r="6.8" />
      <ellipse cx="12" cy="12" rx="11" ry="3.2" stroke="currentColor" strokeWidth="1.8" fill="none" />
    </g>
  ),
  Bloom: [0, 60, 120, 180, 240, 300].map((a) => (
    <ellipse key={a} cx="12" cy="6.6" rx="3.15" ry="5.8" transform={'rotate(' + a + ' 12 12)'} />
  )),
  Pilot: (
    <path
      fillRule="evenodd"
      d="M11 6V3a1 1 0 0 1 2 0v3h3q6 0 6 6v2q0 6-6 6H8q-6 0-6-6v-2q0-6 6-6zm-3 4a1.5 1.5 0 0 0-1.5 1.5v3a1.5 1.5 0 1 0 3 0v-3A1.5 1.5 0 0 0 8 10m8 0a1.5 1.5 0 0 0-1.5 1.5v3a1.5 1.5 0 1 0 3 0v-3A1.5 1.5 0 0 0 16 10"
    />
  ),
  Signal: (
    <path
      d="M3 11v2m4.5-6v10M12 3v18m4.5-13v8M21 10v4"
      stroke="currentColor"
      strokeWidth="3"
      strokeLinecap="round"
    />
  ),
  Prism: <path d="M12 1 2 9l10 4 10-4zm0 14-10-4 10 12 10-12z" />,
  Nova: (
    <path d="M10 3Q11 12 20 13Q11 14 10 23Q9 14 0 13Q9 12 10 3M19 0Q19 5 24 5Q19 5 19 10Q19 5 14 5Q19 5 19 0" />
  ),
  Peak: <path d="M1 20 11 2l3.1 5.5L7.4 20zm8.8 0 6.4-11.4L23 20z" />,
  Sail: <path d="M1 11 23 1 14 23l-3.2-9.1L18 6l-8.7 6.8z" />,
  Scout: (
    <path
      fillRule="evenodd"
      d="M2.5 11 3 3Q3 1 5 2.5l4.6 4Q12 6 14.4 6.5l4.6-4Q21 1 21 3l.5 8Q24 21 12 21T2.5 11M7 12v3a1.3 1.3 0 0 0 2.6 0v-3A1.3 1.3 0 0 0 7 12m7.4 0v3a1.3 1.3 0 0 0 2.6 0v-3a1.3 1.3 0 0 0-2.6 0"
    />
  ),
  Pixel: (
    <path
      fillRule="evenodd"
      d="M2 2h3v3h3v2h8V5h3V2h3v3h-3v3h3v3h2v6h-3v-3h-2v5H5v-5H3v3H0v-6h2V8h3V5H2zM7 11v4h3v-4zm7 0v4h3v-4zM2 19h3v3H2zm17 0h3v3h-3z"
    />
  ),
  Echo: (
    <path
      fillRule="evenodd"
      d="M10 3h4a8.5 8.5 0 1 1 0 17h-4l-6 3 1.2-4.5A8.5 8.5 0 0 1 10 3M6 11.5a1.5 1.5 0 1 0 3 0 1.5 1.5 0 1 0-3 0m4.5 0a1.5 1.5 0 1 0 3 0 1.5 1.5 0 1 0-3 0m4.5 0a1.5 1.5 0 1 0 3 0 1.5 1.5 0 1 0-3 0"
    />
  ),
  Owl: (
    <path
      fillRule="evenodd"
      d="M1 3 12 7 23 3l-1 10q-1 9-10 9T2 13zM4 12a3.4 3.4 0 1 0 6.8 0A3.4 3.4 0 1 0 4 12m9.2 0a3.4 3.4 0 1 0 6.8 0 3.4 3.4 0 1 0-6.8 0M10 16l2 3 2-3z"
    />
  ),
  Moon: <path d="M12 1a11 11 0 1 0 11 12A10 10 0 0 1 12 1m6 0q0 5 5 5-5 0-5 5 0-5-5-5 5 0 5-5" />,
  Sunbeam: (
    <>
      <circle cx="12" cy="12" r="6" />
      {[0, 45, 90, 135, 180, 225, 270, 315].map((angle) => (
        <rect
          key={angle}
          x="10.7"
          y=".3"
          width="2.6"
          height="4"
          rx="1.3"
          transform={'rotate(' + angle + ' 12 12)'}
        />
      ))}
    </>
  ),
  Comet: <path d="M2 12Q9 6 22 2 18 15 12 21a7 7 0 0 1-10-9M1 6 14 2 3 8zm16 15 5-12-2 11z" />,
  Bolt: <path d="M14 1 2 14h8L8 23 22 9h-9l3-8z" />,
  Sprout: <path d="M11 22v-6Q2 16 1 6q11 0 12 9v7zm2-9Q12 2 23 2q0 10-10 11" />,
  Heart: <path d="M12 22C9 19 1 14 1 8 1 2 8 0 12 6 16 0 23 2 23 8c0 6-8 11-11 14" />,
  Waves: (
    <path
      fill="none"
      stroke="currentColor"
      strokeWidth="3"
      strokeLinecap="round"
      d="M2 7q5-4 10-1t10-1M2 13q5-4 10-1t10-1M2 19q5-4 10-1t10-1"
    />
  ),
  Compass: (
    <path
      fillRule="evenodd"
      d="M12 1a11 11 0 1 0 0 22 11 11 0 1 0 0-22m6.5 4.5-9 4-4 9 9-4zM10 12a2 2 0 1 0 4 0 2 2 0 1 0-4 0"
    />
  ),
  Rover: (
    <path
      fillRule="evenodd"
      d="M3 12q0-7 9-7t9 7v2q0 7-9 7t-9-7zM5.5 13q0 4 4 4h5q4 0 4-4t-4-4h-5q-4 0-4 4M9 11q1 0 1 2t-1 2-1-2 1-2m6 0q1 0 1 2t-1 2-1-2 1-2M0 11h2v5H0zm22 0h2v5h-2z"
    />
  ),
  Beacon: (
    <>
      <circle cx="12" cy="3" r="2" />
      <path
        fillRule="evenodd"
        d="M11 4h2v3h4q4 0 4 4v8q0 3-3 3H6q-3 0-3-3v-8q0-4 4-4h4zm-5 6v6h12v-6zm2 1h2v4H8zm6 0h2v4h-2zm-5 7v1.6h6V18z"
      />
    </>
  ),
  Lens: (
    <>
      <path fillRule="evenodd" d="M5 3h14l5 9-5 9H5l-5-9zm7 3a6 6 0 1 0 .01 0" />
      <circle cx="12" cy="12" r="3.3" />
    </>
  ),
  Byte: (
    <path
      fillRule="evenodd"
      d="M5 4h14v3h3v4h2v6h-3v3H3v-3H0v-6h2V7h3zm0 5v5h4V9zm10 0v5h4V9zm-6 7v2h6v-2z"
    />
  ),
  Dash: <path fillRule="evenodd" d="M1 9l5-5h12l5 5-2 9-5 3H8l-5-3zm3 0 2 5 5 1-1-4zm16 0-6 2-1 4 5-1z" />,
}
// One scale-independent outline for the roster, the crop and the editor.
const flower =
  'polygon(' +
  Array.from({ length: 80 }, (_, i) => {
    const angle = (i * Math.PI) / 40
    const radius = 46 + 4 * Math.cos(8 * angle)
    return (
      (50 + radius * Math.cos(angle)).toFixed(1) + '% ' + (50 + radius * Math.sin(angle)).toFixed(1) + '%'
    )
  }).join(',') +
  ')'
const burst =
  'polygon(' +
  Array.from({ length: 24 }, (_, i) => {
    const a = (i * Math.PI) / 12
    const r = i % 2 ? 41 : 50
    return (50 + r * Math.cos(a)).toFixed(1) + '% ' + (50 + r * Math.sin(a)).toFixed(1) + '%'
  }).join(',') +
  ')'
export function avatarShape(shape: BotAvatar['shape']) {
  if (shape === 'Tile') return { borderRadius: '7%' }
  if (shape === 'Octagon')
    return {
      borderRadius: 0,
      clipPath: 'polygon(29% 0,71% 0,100% 29%,100% 71%,71% 100%,29% 100%,0 71%,0 29%)',
    }
  if (shape === 'Leaf') return { borderRadius: '50% 8% 50% 8%' }
  if (shape === 'Pebble') return { borderRadius: '62% 38% 65% 35% / 40% 54% 46% 60%' }
  if (shape === 'Bubble')
    return {
      borderRadius: '28% 28% 34% 14%',
      clipPath: 'polygon(0 0,100% 0,100% 88%,39% 88%,10% 100%,15% 88%,0 88%)',
    }
  if (shape === 'Burst') return { borderRadius: 0, clipPath: burst }
  if (shape === 'Flower') return { borderRadius: 0, clipPath: flower }
  if (shape === 'Arch') return { borderRadius: '50% 50% 14% 14%' }
  if (shape === 'Crest')
    return {
      borderRadius: 0,
      clipPath:
        'polygon(50% 0, 96% 13%, 96% 46%, 93% 60%, 85% 74%, 72% 86%, 50% 100%, 28% 86%, 15% 74%, 7% 60%, 4% 46%, 4% 13%)',
    }
  if (shape === 'Hexagon')
    return { borderRadius: 0, clipPath: 'polygon(50% 0, 94% 24%, 94% 76%, 50% 100%, 6% 76%, 6% 24%)' }
  return { borderRadius: shape === 'Circle' ? '50%' : '27%' }
}
export function Avatar({
  bot,
  size = 36,
  color,
  appearance,
  state,
}: {
  bot: Identity
  size?: number
  color?: string
  appearance?: BotAvatar
  state?: CharacterState
}) {
  const { shape, photo, icon, letters } = appearance ?? getAvatar(bot.id, bot.appearance)
  // Initials from older profiles were saved as rounded squares. Keep their
  // chat, pinned tile and header portraits consistent at every size. Explicit
  // previews still show the exact shape the owner is editing.
  const round = !appearance && (size <= 38 || (__BRANDED__ && !!letters && shape === 'Rounded'))
  const chars = letters || initials(bot.name)
  if (__BRANDED__ && !photo && (isGlyph(icon) || (!icon && !letters && shape === 'Circle')))
    return (
      <span
        className="avatar bot-glyph bot-character"
        aria-hidden="true"
        style={{ width: size, height: size }}
      >
        <Character
          icon={isGlyph(icon) ? icon : characterFor(bot.id)}
          color={color || botColor(bot)}
          size={size}
          state={state ?? (size >= 60 ? 'idle' : undefined)}
        />
      </span>
    )
  if (!photo && isGlyph(icon))
    return (
      <span
        className="avatar bot-glyph"
        data-glyph={icon}
        aria-hidden="true"
        style={{
          width: size,
          height: size,
          borderRadius: round ? '50%' : 0,
          background: round ? 'var(--surface)' : 'transparent',
          overflow: round ? 'hidden' : 'visible',
          boxShadow: 'none',
        }}
      >
        <BotGlyph icon={icon} color={color || botColor(bot)} size={round ? size*0.86 : size} />
      </span>
    )
  return (
    <span
      className="avatar"
      data-state={(__BRANDED__ && state) || undefined}
      aria-hidden="true"
      style={{
        width: size,
        height: size,
        ...avatarShape(round ? 'Circle' : shape),
        overflow: 'hidden',
        backgroundColor: __BRANDED__ && color ? shownColor(color) : color || botColor(bot),
        fontSize: size * (chars.length === 3 ? 0.3 : chars.length === 2 ? 0.365 : 0.5),
      }}
    >
      {photo ? (
        <img src={photo} alt="" draggable={false} width={size} height={size} />
      ) : icon && !isGlyph(icon) ? (
        <svg width={size * 0.64} height={size * 0.64} viewBox="0 0 24 24" fill="currentColor">
          {emblems[icon]}
        </svg>
      ) : (
        chars
      )}
    </span>
  )
}
export function Portrait({
  thread,
  bots,
  size = 36,
  owner,
  moods = {},
}: {
  thread: Thread
  bots: Bot[]
  size?: number
  // What a bot is doing right now, by its id. Only its own face shows it.
  moods?: Record<string, CharacterState>
  // On a Mac the owner is one of the faces in a group.
  owner?: { name: string; photo?: string }
}) {
  const members = thread.botIds.map((id) => bots.find((b) => b.id === id)!).filter(Boolean)
  if (!thread.group && members[0]) return <Avatar bot={members[0]} size={size} state={moods[members[0].id]} />
  // A large group shows a few faces. One that is at work is always among them.
  const faces = (count: number) => {
    const shown = members.slice(0, count)
    const busy = members.slice(count).filter((m) => moods[m.id] === 'working')
    for (let i = count - 1; i >= 0 && busy.length; i--) if (!moods[shown[i].id]) shown[i] = busy.shift()!
    return shown
  }
  if (thread.group && thread.groupAvatar)
    return (
      <Avatar
        bot={{ id: thread.id, name: thread.title }}
        color={thread.groupAvatar.color}
        appearance={
          // A group's own initials stay initials, not one bot's character.
          __BRANDED__ && !thread.groupAvatar.icon
            ? { ...thread.groupAvatar, letters: initials(thread.title) }
            : thread.groupAvatar
        }
        size={size}
        state={Object.values(moods)[0]}
      />
    )
  if (__BRANDED__ && owner) {
    const count = Math.min(members.length + 1, 4)
    const face = size * (count === 2 ? 0.52 : count === 3 ? 0.55 : 0.48)
    return (
      <span className={'mosaic count-' + count} aria-hidden="true" style={{ width: size, height: size }}>
        <OwnerFace owner={owner} size={face} updates={false} />
        {faces(3).map((m) => (
          <Avatar key={m.id} size={face} bot={m} state={moods[m.id]} />
        ))}
      </span>
    )
  }
  const count = Math.min(members.length, 4)
  // Larger groups show three bots and how many more there are, where that is big enough to read.
  const more = __BRANDED__ && size >= 28 && members.length > 4 ? members.length - 3 : 0
  const scale = __BRANDED__ ? (count === 2 ? 0.52 : count === 3 || more ? 0.55 : 0.48) : count === 2 ? 0.675 : 0.56
  return (
    <span
      className={'mosaic count-' + (more ? 'more' : count)}
      aria-hidden="true"
      style={{ width: size, height: size }}
    >
      {faces(more ? 3 : 4).map((m) => (
        <Avatar key={m.id} size={size * scale} bot={m} state={moods[m.id]} />
      ))}
      {more > 0 && <b style={{ fontSize: size * (more > 9 ? 0.32 : 0.41) }}>+{more}</b>}
    </span>
  )
}
export function Popup({
  label,
  description,
  button,
  className = '',
  side = 'top',
  align = 'end',
  children,
  variant = '',
  from,
}: {
  label: string
  description?: string
  button: ReactNode
  className?: string
  // Another menu opens this one, so its own button stays out of the way.
  from?: () => HTMLElement | null
  side?: 'top' | 'bottom' | 'right'
  align?: 'start' | 'end' | 'center'
  children: ReactNode
  variant?: string
}) {
  return (
    <Menu.Root modal={false}>
      <Menu.Trigger
        type="button"
        title={description ? label + ' · ' + description : label}
        aria-label={label}
        aria-description={description}
        className={className}
        tabIndex={from ? -1 : undefined}
        aria-hidden={from ? true : undefined}
      >
        {button}
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner side={side} align={align} sideOffset={8} collisionPadding={10} className="menu-pos">
          <Menu.Popup className={'menu ' + variant} finalFocus={from && (() => from() ?? true)}>
            {children}
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  )
}
export function Overlay({
  children,
  close,
  label,
  variant,
}: {
  children: ReactNode
  close: () => void
  label: string
  variant: string
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const dismiss = useRef(close)
  useLayoutEffect(() => {
    dismiss.current = close
  })
  useLayoutEffect(() => {
    const el = dialog.current!
    // A menu item can open this dialog while its popup is still closing.
    // Native focus restoration loses that item when the popup unmounts.
    const triggerId = document.activeElement?.closest('[role="menu"]')?.getAttribute('aria-labelledby')
    const trigger = triggerId && document.getElementById(triggerId)
    el.showModal()
    const cancel = (e: Event) => {
      e.preventDefault()
      dismiss.current()
    }
    el.addEventListener('cancel', cancel)
    return () => {
      el.removeEventListener('cancel', cancel)
      el.close()
      if (trigger)
        queueMicrotask(() => {
          if (trigger.isConnected && document.activeElement === document.body)
            trigger.focus({ preventScroll: true })
        })
    }
  }, [])
  return (
    <dialog
      className={'overlay ' + variant}
      ref={dialog}
      aria-label={label}
      onClick={(e) => {
        if (e.target === e.currentTarget) dismiss.current()
      }}
    >
      <div className="overlay-body">{children}</div>
    </dialog>
  )
}
