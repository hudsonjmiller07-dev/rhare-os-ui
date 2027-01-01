import { useLayoutEffect, useRef, useState } from 'react'
import { Avatar } from './marks'
import { BotGlyph } from './bot-glyph'
import { botPalette, botShapes, isGlyph, type Glyph } from './bot-styles'
import type { BotAvatar } from './preferences'
import { CharacterGrid } from './brand/characters'
import './bot-picker.css'

declare const __BRANDED__: boolean
const blue = '#1e87fc'
type Icon = NonNullable<BotAvatar['icon']>
type GridProps = {
  icon?: Icon
  color: string
  pick: (icon: Icon, color: string) => void
}
export function BotGrid({ icon, color, pick }: GridProps) {
  const active = isGlyph(icon) ? icon : undefined
  if (__BRANDED__)
    return (
      <CharacterGrid
        icon={active}
        color={color}
        choose={(next) => pick(next, color)}
        paint={(next) => pick(active ?? 'BotRound', next)}
      />
    )
  return (
    <div className="bp-grid">
      <div className="bp-faces" role="group" aria-label="Bot shape">
        {botShapes.map((label) => {
          const value: Glyph = `Bot${label}`
          return (
            <button
              key={label}
              type="button"
              title={label.toLowerCase()}
              aria-label={label}
              aria-pressed={active === value}
              onClick={() => pick(value, color)}
            >
              <BotGlyph icon={value} size={40} color={value === 'BotFrost' && !active ? '#8fa8c8' : color} />
            </button>
          )
        })}
      </div>
      <div className="bp-palette" role="group" aria-label="Bot palette">
        {botPalette.map(([name, hex]) => (
          <button
            key={name}
            type="button"
            title={name}
            aria-label={name}
            aria-pressed={active !== undefined && color === hex}
            onClick={() => pick(active ?? 'BotRound', hex)}
          >
            <span style={{ backgroundColor: hex }} />
          </button>
        ))}
      </div>
    </div>
  )
}

type Props = {
  identity: { id: string; name: string }
  initial: BotAvatar
  color: string
  close: () => void
  apply: (value: BotAvatar, color: string) => void
  advanced: (mode?: 'Photo' | 'AI image') => void
}
export default function BotPicker({ identity, initial, color, close, apply, advanced }: Props) {
  const [choice, choose] = useState<{ value: BotAvatar; color: string }>()
  const preview = choice?.value ?? initial
  const paint = choice?.color ?? color
  const panel = useRef<HTMLDivElement>(null)
  const active =
    choice &&
    (initial.icon !== preview.icon ||
      initial.photo !== preview.photo ||
      initial.shape !== preview.shape ||
      paint !== color)
  useLayoutEffect(() => {
    const el = panel.current
    if (!el) return
    el.querySelector<HTMLButtonElement>('[aria-pressed=true]')?.focus({ preventScroll: true })
    el.scrollIntoView({ block: window.innerHeight < 800 ? 'start' : 'nearest' })
  }, [])
  return (
    <div
      className="bp-picker"
      id="avatar-options"
      ref={panel}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault()
          e.stopPropagation()
          close()
        }
      }}
    >
      <div className="bp-preview">
        <Avatar bot={identity} size={64} appearance={preview} color={paint} />
      </div>
      <div className="bp-box">
        <div className="bp-actions">
          <button
            type="button"
            aria-pressed="true"
            onClick={() =>
              (
                panel.current?.querySelector<HTMLButtonElement>('.bp-faces button[aria-pressed=true]') ??
                panel.current?.querySelector<HTMLButtonElement>('.bp-faces button')
              )?.focus()
            }
          >
            Bot
          </button>
          <button type="button" onClick={() => advanced('AI image')}>
            Generate
          </button>
          <button type="button" onClick={() => advanced('Photo')}>
            Upload
          </button>
          <button type="button" onClick={() => choose({ value: { shape: 'Circle' }, color: '#455366' })}>
            Reset
          </button>
        </div>
        <BotGrid
          icon={preview.icon}
          color={isGlyph(preview.icon) ? paint : blue}
          pick={(icon, next) => choose({ value: { shape: 'Circle', icon }, color: next })}
        />
        <div className="bp-buttons">
          <button type="button" onClick={close}>
            Cancel
          </button>
          <button
            type="button"
            data-avatar-apply={active || undefined}
            disabled={!active}
            onClick={() => apply(preview, paint)}
          >
            Set avatar
          </button>
        </div>
      </div>
      <button type="button" className="bp-more" onClick={() => advanced()}>
        More styles
      </button>
    </div>
  )
}
