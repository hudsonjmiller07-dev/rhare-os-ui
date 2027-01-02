import { useEffect } from 'react'
import type { Glyph } from '../bot-styles'
import { bright, defaultColor, faceColor, faces, order, paints, shownColor } from './portrait-data'
import { bodyStyle, followMouse } from './alive'
import './alive.css'

export { characterFor, shownColor } from './portrait-data'

// Eyes are written as two strokes: "Mx y l dx dy Mx y l dx dy".
function eyeCenters(eyes: string) {
  const [ax, ay, adx, ady, bx, by, bdx, bdy] = eyes.match(/-?[\d.]+/g)!.map(Number)
  return [
    [ax + adx / 2, ay + ady / 2],
    [bx + bdx / 2, by + bdy / 2],
  ]
}
// idle: rests. working: stands up, sways and looks around. waiting: leans and
// looks up at you. done: one happy hop. happy: an answer you have not seen yet.
// Without a state it stays still.
export type CharacterState = 'idle' | 'working' | 'waiting' | 'done' | 'happy'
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
  const [left, right] = eyeCenters(eyes)
  const [x, y] = [(left[0] + right[0]) / 2, (left[1] + right[1]) / 2]
  color = shownColor(color)
  const closed = state === 'happy' && [left, right].map(([x, y]) => `M${x - 2.4} ${y + 1.4}a2.4 2.8 0 0 1 4.8 0`).join('')
  useEffect(followMouse, [])
  return (
    <svg
      className="bot-character-art"
      data-state={state}
      width={size}
      height={size}
      viewBox="0 0 40 40"
      aria-hidden="true"
      fill="currentColor"
      style={{ ...bodyStyle(icon), color }}
    >
      {ring && <g className="bot-character-ring">{body}</g>}
      {ring && <g className="bot-character-gap">{body}</g>}
      {body}
      <g transform={`translate(${x} ${y})`}>
        <g className="bot-character-face">
          <g className="bot-character-gaze">
            <g className="bot-character-eyes">
              <path
                d={closed || eyes}
                transform={`translate(${-x} ${-y})`}
                fill="none"
                stroke={faceColor(color)}
                strokeWidth={closed ? 2.6 : 3.6}
                strokeLinecap="round"
              />
            </g>
          </g>
        </g>
      </g>
    </svg>
  )
}

// What each bot on screen is wearing, so a new bot can start with a rare color.
const worn = new Map<string, string>()
export function savedColor(id: string, name: string, preferred?: string) {
  const color = preferred ?? defaultColor(id, name)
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
