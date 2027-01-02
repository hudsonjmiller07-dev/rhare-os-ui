import type { Glyph } from './bot-styles'
import { Character } from './brand/characters'
import { faces } from './brand/portrait-data'

export { faces }

declare const __BRANDED__: boolean

export function BotGlyph({ icon, color, size }: { icon: Glyph; color: string; size: number }) {
  if (__BRANDED__) return <Character icon={icon} color={color} size={size} />
  const [outline, eyes] = faces[icon]
  return (
    <svg width={size} height={size} viewBox="0 0 40 40" aria-hidden="true" fill="none">
      <path
        d={outline}
        fill={color}
        stroke="#15171a"
        strokeOpacity={color === '#ffffff' ? 0.25 : 0}
        strokeWidth=".7"
      />
      <path d={eyes} stroke="#202020" strokeLinecap="round" strokeWidth="3.6" />
    </svg>
  )
}
