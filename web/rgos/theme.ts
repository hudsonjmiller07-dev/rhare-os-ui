import { useInsertionEffect, useSyncExternalStore } from 'react'
import type { Bot, Thread } from './client'
import { botColor } from './marks'
import { preferredTheme, usePreferences } from './preferences'

const scheme = matchMedia('(prefers-color-scheme: light)')
const subscribe = (listener: () => void) => {
  scheme.addEventListener('change', listener)
  return () => scheme.removeEventListener('change', listener)
}
const lightMode = () => scheme.matches
type Mode = 'dark' | 'light'
function resolve(theme: ReturnType<typeof preferredTheme>, light: boolean): Mode {
  return theme === 'system' ? (light ? 'light' : 'dark') : theme
}
declare const __BRANDED__: boolean
function paint(mode: Mode) {
  const root = document.documentElement
  if (__BRANDED__ && root.dataset.theme !== mode) {
    // Change every colour in one frame. brand/theme.css pauses transitions.
    root.dataset.themeSwitch = ''
    requestAnimationFrame(() => requestAnimationFrame(() => delete root.dataset.themeSwitch))
  }
  root.dataset.theme = mode
  document
    .querySelector('meta[name=theme-color]')
    ?.setAttribute('content', mode === 'dark' ? '#111214' : '#ffffff')
}
// Show the saved scheme during startup, including a slow sign-in or pairing.
paint(resolve(preferredTheme(), lightMode()))
// Sign-in and loading screens do not mount useTheme, so follow the system here.
if (__BRANDED__) subscribe(() => paint(resolve(preferredTheme(), lightMode())))

// Compute contrast in linear sRGB. Keep the chosen swatch itself unchanged
// and choose the higher-contrast foreground for the bubble and its controls.
function channels(hex: string) {
  return [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16))
}
function luminance(color: string) {
  const [r, g, b] = channels(color).map((v) => {
    const c = v / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
function ink(color: string) {
  const y = luminance(color) + 0.05
  return 1.05 / y >= y / 0.05 ? '#ffffff' : '#000000'
}

// Fine details and focus outlines sit against the surrounding UI instead
// of the chosen swatch. Lift dark colors or deepen light ones as necessary.
function outline(color: string, mode: Mode) {
  const light = mode === 'light'
  const surface = luminance(light ? '#eceef1' : '#26282c') + 0.05
  const rgb = channels(color)
  for (let i = 0; i <= 20; i++) {
    const next =
      '#' +
      rgb
        .map((c) =>
          Math.round(c + ((light ? 0 : 255) - c) * (i / 20))
            .toString(16)
            .padStart(2, '0'),
        )
        .join('')
    const level = luminance(next) + 0.05
    if ((light ? surface / level : level / surface) >= 4.5) return next
  }
  return light ? '#000000' : '#ffffff'
}

export function useTheme(bot?: Bot, thread?: Thread) {
  const { theme, accent, groupColors } = usePreferences()
  const mode = resolve(theme, useSyncExternalStore(subscribe, lightMode))
  const custom = thread?.group && Object.hasOwn(groupColors, thread.id) && groupColors[thread.id]
  const sender = custom || thread?.groupAvatar?.color || (bot ? botColor(bot) : '#3064d8')
  const chosen = accent === 'bot' ? sender : accent
  // Before anything measures the page, so a chat switch styles it once, not twice.
  useInsertionEffect(() => {
    paint(mode)
    const style = document.documentElement.style
    const foreground = ink(sender)
    const detail = outline(chosen, mode)
    style.setProperty('--accent', chosen)
    style.setProperty('--blue', detail)
    style.setProperty('--on-blue', ink(detail))
    style.setProperty('--sender', sender)
    style.setProperty('--sender-focus', outline(sender, mode))
    style.setProperty('--sender-text', foreground)
    style.setProperty('--sender-inset', foreground === '#ffffff' ? '#00000026' : '#ffffff40')
  }, [mode, chosen, sender])
}
