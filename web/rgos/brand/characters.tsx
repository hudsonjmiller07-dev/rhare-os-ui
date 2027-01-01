import { faces } from '../bot-glyph'
import { botShapes, type Glyph } from '../bot-styles'

// The bot icons are the app's own set, in bot-glyph.tsx. This adds their
// movement, the ring around a chosen one and the colors they are shown in.
const order = botShapes.map((shape): Glyph => `Bot${shape}`)

// The same bot always gets the same character, on every device.
export const characterFor = (id: string): Glyph => order[scramble(id) % order.length]
function scramble(text: string) {
  let hash = 2166136261
  for (const char of text) hash = Math.imul(hash ^ char.codePointAt(0)!, 16777619)
  hash = Math.imul(hash ^ (hash >>> 15), 2246822507)
  return (hash ^ (hash >>> 13)) >>> 0
}
function faceColor(color: string) {
  const [r, g, b] = [1, 3, 5].map((at) => {
    const value = parseInt(color.slice(at, at + 2), 16) / 255
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.12 ? '#17191d' : '#fbf6ee'
}
// Eyes are written as two strokes: "Mx y l dx dy Mx y l dx dy".
function eyeCenter(eyes: string) {
  const [ax, ay, adx, ady, bx, by, bdx, bdy] = eyes.match(/-?[\d.]+/g)!.map(Number)
  return [(ax + bx + (adx + bdx) / 2) / 2, (ay + by + (ady + bdy) / 2) / 2]
}
// idle: rests. working: sways and looks around. waiting: leans and looks up at
// you. done: one happy hop. Without a state it stays still.
export type CharacterState = 'idle' | 'working' | 'waiting' | 'done'
export function Character({
  icon,
  color,
  size,
  state,
  ring,
}: {
  icon: Glyph
  color: string
  size?: number
  state?: CharacterState
  ring?: boolean // an outline that follows the character's own shape
}) {
  const [outline, eyes] = faces[icon]
  const body = <path d={outline} />
  // The middle of the two eyes, so a blink closes them where they are.
  const [x, y] = eyeCenter(eyes)
  color = shownColor(color)
  return (
    <svg
      className="bot-character-art"
      data-state={state}
      width={size}
      height={size}
      viewBox="0 0 40 40"
      aria-hidden="true"
      fill="currentColor"
      style={{ color }}
    >
      {ring && <g className="bot-character-ring">{body}</g>}
      {ring && <g className="bot-character-gap">{body}</g>}
      {body}
      <g transform={`translate(${x} ${y})`}>
        <g className="bot-character-face">
          <g className="bot-character-eyes">
            <path
              d={eyes}
              transform={`translate(${-x} ${-y})`}
              fill="none"
              stroke={faceColor(color)}
              strokeWidth="3.6"
              strokeLinecap="round"
            />
          </g>
        </g>
      </g>
    </svg>
  )
}

// Every value here is one the server already accepts.
// Each saved value is shown as one of twelve softer tones, so older choices and
// the server's checks stay valid and every bot shares one palette.
const tones: Record<string, string> = {
  '#ffffff': '#ffffff',
  '#a36d3a': '#9d7349',
  '#fe3241': '#ef464b',
  '#fc670e': '#ef7134',
  '#f69412': '#e59c36',
  '#b17a0e': '#f6d43d',
  '#14c16f': '#57c176',
  '#14baa5': '#5ab4aa',
  '#1e87fc': '#4088ec',
  '#925dfc': '#8d5ffd',
  '#fd369b': '#ee489c',
  '#777777': '#757575',
  '#3064d8': '#4088ec',
  '#455366': '#4088ec',
  '#5855ba': '#8d5ffd',
  '#763ded': '#8d5ffd',
  '#b82261': '#ee489c',
  '#d72038': '#ef464b',
  '#e16b16': '#ef7134',
  '#26804d': '#57c176',
  '#096e66': '#5ab4aa',
  '#0c8eac': '#5ab4aa',
}
export const shownColor = (saved: string) => tones[saved] ?? saved
const paints = [
  ['White', '#ffffff'],
  ['Brown', '#a36d3a'],
  ['Red', '#fe3241'],
  ['Orange', '#fc670e'],
  ['Amber', '#f69412'],
  ['Yellow', '#b17a0e'],
  ['Green', '#14c16f'],
  ['Teal', '#14baa5'],
  ['Blue', '#1e87fc'],
  ['Purple', '#925dfc'],
  ['Pink', '#fd369b'],
  ['Gray', '#777777'],
] as const
// Red through Pink. White, Brown and Gray are only ever chosen by hand.
const bright = paints.slice(2, -1).map(([, hex]) => hex as string)

// What each bot on screen is wearing, so a new bot can start with a rare color.
const worn = new Map<string, string>()
export function savedColor(id: string, name: string, preferred?: string) {
  const color =
    preferred ?? (name.trim().toUpperCase() === 'CEO' ? '#1e87fc' : bright[scramble('color ' + id) % bright.length])
  if (id !== 'new') worn.set(id, shownColor(color))
  return color
}
const pick = <T,>(list: readonly T[]) => list[Math.floor(Math.random() * list.length)]
export function freshCharacter() {
  const used = [...worn.values()]
  const count = (hex: string) => used.filter((color) => color === shownColor(hex)).length
  const least = Math.min(...bright.map(count))
  return {
    avatar: { shape: 'Circle' as const, icon: pick(order) },
    color: pick(bright.filter((hex) => count(hex) === least)),
  }
}
// Slim characters are drawn larger, so every preview looks about equally wide.
const wide: Glyph[] = ['BotCloud', 'BotPill', 'BotTriangle', 'BotFrost', 'BotRound', 'BotSpark']
export const previewSize = (icon?: Glyph) => (!icon ? 76 : wide.includes(icon) ? 84 : 96)
export function CharacterGrid({
  icon,
  color,
  disabled,
  choose,
  paint,
}: {
  icon?: string
  color: string
  disabled?: boolean
  choose: (icon: Glyph) => void
  paint: (color: string) => void
}) {
  return (
    <div className="rb-card rb-characters">
      <div className="rb-faces" role="group" aria-label="Character">
        {order.map((id) => (
          <button
            key={id}
            type="button"
            title={id.slice(3)}
            aria-label={id.slice(3)}
            aria-pressed={icon === id}
            disabled={disabled}
            onClick={() => choose(id)}
          >
            <Character icon={id} color={id === 'BotFrost' && icon !== id ? '#8fa8c8' : color} size={32} ring={icon === id} />
          </button>
        ))}
      </div>
      <div className="rb-paints" role="group" aria-label="Bot color">
        {paints.map(([name, hex]) => (
          <button
            key={hex}
            type="button"
            title={name}
            aria-label={name}
            aria-pressed={shownColor(color) === shownColor(hex)}
            disabled={disabled}
            onClick={() => paint(hex)}
          >
            <span style={{ background: shownColor(hex) }} />
          </button>
        ))}
      </div>
    </div>
  )
}
