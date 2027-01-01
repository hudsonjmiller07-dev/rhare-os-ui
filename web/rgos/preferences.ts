import { botPalette, isGlyph, type Glyph } from './bot-styles'
import { useEffect, useSyncExternalStore } from 'react'
import options from './avatar-options.json'

// This browser stores presentation choices only. Credentials, instructions,
// and chat data never go in the preferences record.
export const swatches = [
  ['Blue', '#3064d8'],
  ['Indigo', '#5855ba'],
  ['Purple', '#763ded'],
  ['Pink', '#b82261'],
  ['Red', '#d72038'],
  ['Orange', '#e16b16'],
  ['Amber', '#b17a0e'],
  ['Green', '#26804d'],
  ['Teal', '#096e66'],
  ['Sky', '#0c8eac'],
] as const

export const symbols = [
  'Rover',
  'Beacon',
  'Lens',
  'Byte',
  'Dash',
  'Orbit',
  'Bloom',
  'Pilot',
  'Signal',
  'Prism',
  'Nova',
  'Peak',
  'Sail',
  'Scout',
  'Pixel',
  'Echo',
  'Owl',
  'Moon',
  'Sunbeam',
  'Comet',
  'Bolt',
  'Sprout',
  'Heart',
  'Waves',
  'Compass',
] as const
export const shapes = [
  'Circle',
  'Rounded',
  'Hexagon',
  'Arch',
  'Crest',
  'Flower',
  'Tile',
  'Octagon',
  'Leaf',
  'Pebble',
  'Bubble',
  'Burst',
] as const
export type Design = Record<keyof typeof options, string>

// The photo remains usable when an old or malformed record has no valid parts.
export function robotParts(value: unknown): Design | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return
  const keys = Object.keys(options) as (keyof Design)[]
  const parts = value as Design
  if (
    Object.keys(parts).length !== keys.length ||
    !keys.every((key) => Object.hasOwn(parts, key) && options[key].includes(parts[key]))
  )
    return
  return Object.fromEntries(keys.map((key) => [key, parts[key]])) as Design
}

export type BotAvatar = {
  letters?: string
  shape: (typeof shapes)[number]
  icon?: (typeof symbols)[number] | Glyph
  photo?: string
  robot?: Design
}
export type SharedAppearance = Pick<BotAvatar, 'shape' | 'icon' | 'robot' | 'letters'> & {
  color: string
  version: string
  photo?: true
}
export const photoLimit = 48 * 1024

// Never render a stored URL. Only accept bounded, locally encoded JPEGs.
function readAvatars(value: unknown): Record<string, BotAvatar> {
  if (!value || typeof value !== 'object') return {}
  return Object.fromEntries(
    Object.entries(value).flatMap(([id, item]) => {
      if (!item || !shapes.includes(item.shape)) return []
      const avatar: BotAvatar = { shape: item.shape }
      const photo = item.photo
      if (
        typeof photo === 'string' &&
        photo.length <= photoLimit &&
        /^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]+=*$/.test(photo)
      ) {
        avatar.photo = photo
        avatar.robot = robotParts(item.robot)
      } else if (symbols.includes(item.icon) || isGlyph(item.icon)) avatar.icon = item.icon
      else if (typeof item.letters === 'string' && /^[\p{L}\p{N}]{1,3}$/u.test(item.letters)) avatar.letters = item.letters
      return [[id, avatar]]
    }),
  )
}

type Preferences = {
  theme: 'system' | 'light' | 'dark'
  accent: string
  spellcheck: boolean
  cmdEnter: boolean
  previewMarkdown: boolean
  textSize: 'small' | 'default' | 'large'
  colors: Record<string, string>
  groupColors: Record<string, string>
  avatars: Record<string, BotAvatar>
}

const key = 'rgos.preferences.v1'
const defaults: Preferences = {
  theme: 'dark',
  accent: 'bot',
  spellcheck: true,
  cmdEnter: false,
  previewMarkdown: false,
  textSize: 'default',
  colors: {},
  groupColors: {},
  avatars: {},
}

function read(): Preferences {
  try {
    const stored = JSON.parse(localStorage.getItem(key) || 'null')
    if (!stored || typeof stored !== 'object') return defaults
    const validColor = (value: unknown) => swatches.some(([, hex]) => hex === value)
    return {
      theme: ['light', 'system', 'dark'].includes(stored.theme) ? stored.theme : defaults.theme,
      accent: validColor(stored.accent) ? stored.accent : defaults.accent,
      spellcheck: stored.spellcheck !== false,
      cmdEnter: stored.cmdEnter === true,
      previewMarkdown: stored.previewMarkdown === true,
      textSize: ['small', 'default', 'large'].includes(stored.textSize) ? stored.textSize : defaults.textSize,
      avatars: readAvatars(stored.avatars),
      colors: Object.fromEntries(
        Object.entries(stored.colors || {}).filter(
          (entry): entry is [string, string] =>
            validColor(entry[1]) || botPalette.some(([, hex]) => hex === entry[1]) || entry[1] === '#455366',
        ),
      ),
      groupColors: Object.fromEntries(
        Object.entries(stored.groupColors || {}).filter(
          (entry): entry is [string, string] => /^[\w-]{1,80}$/.test(entry[0]) && validColor(entry[1]),
        ),
      ),
    }
  } catch {
    return defaults
  }
}

let current = read()
export function preferredTheme() {
  return current.theme
}
export function setGroupColor(id: string, color: string) {
  const groupColors = { ...current.groupColors }
  if (color === 'auto') delete groupColors[id]
  else if (swatches.some(([, hex]) => hex === color)) groupColors[id] = color
  else return
  setPreferences({ groupColors })
}
const listeners = new Set<() => void>()
function subscribe(fn: () => void) {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}
function publish(value: Preferences) {
  current = value
  listeners.forEach((fn) => fn())
}
if (typeof window !== 'undefined')
  window.addEventListener('storage', (e) => {
    if (e.key === key || e.key === null) publish(read())
  })

export function setPreferences(changes: Partial<Preferences>) {
  const updated = { ...current, ...changes }
  try {
    localStorage.setItem(key, JSON.stringify(updated))
  } catch {
    // Private browsing may restrict storage. Keep the change for this tab.
  }
  publish(updated)
}
export function hasLocalAppearance(id: string) {
  return Object.hasOwn(current.colors, id) || Object.hasOwn(current.avatars, id)
}
export function getBotColor(id: string, shared?: SharedAppearance): string | undefined {
  if (Object.hasOwn(current.colors, id)) return current.colors[id]
  return hasLocalAppearance(id) ? undefined : shared?.color
}
export function sharedAvatar(shared: SharedAppearance): BotAvatar {
  return {
    shape: shared.shape,
    ...(shared.letters && { letters: shared.letters }),
    ...(shared.icon ? { icon: shared.icon } : {}),
    ...(shared.photo && /^[0-9a-f-]{36}$/.test(shared.version)
      ? { photo: '/api/appearance/' + shared.version, robot: robotParts(shared.robot) }
      : {}),
  }
}
export function getAvatar(id: string, shared?: SharedAppearance): BotAvatar {
  if (Object.hasOwn(current.avatars, id)) return current.avatars[id]
  return shared && !hasLocalAppearance(id) ? sharedAvatar(shared) : { shape: 'Circle' }
}
export function clearAppearance(id: string) {
  if (!hasLocalAppearance(id)) return
  const colors = { ...current.colors },
    avatars = { ...current.avatars }
  delete colors[id]
  delete avatars[id]
  setPreferences({ colors, avatars })
}
export function saveAppearance(id: string, color?: string, avatar?: BotAvatar) {
  setPreferences({
    colors: color ? { ...current.colors, [id]: color } : current.colors,
    avatars: avatar ? { ...current.avatars, ...readAvatars({ [id]: avatar }) } : current.avatars,
  })
}
export function usePreferences() {
  const prefs = useSyncExternalStore(
    subscribe,
    () => current,
    () => defaults,
  )
  useEffect(() => {
    const value = { small: '14px', default: '15px', large: '17px' }[prefs.textSize]
    document.documentElement.style.setProperty('--message-size', value)
  }, [prefs.textSize])
  return prefs
}
