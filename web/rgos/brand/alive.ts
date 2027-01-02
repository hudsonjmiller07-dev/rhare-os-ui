// The eyes of a bot's character follow the mouse while it is over the character
// or its row. One listener waits for the mouse to enter such a place, and only
// that place is measured while the mouse moves there. Touch never does this.
import type { CSSProperties } from 'react'
import type { Glyph } from '../bot-styles'

// How far the eyes can go and stay on the face, in the drawing's 40 units: the
// middle of an oval, measured from where the eyes rest, and its two radii. And
// how far the body turns to stand up straight.
const bodies: Record<Glyph, [x: number, y: number, rx: number, ry: number, up: number]> = {
  BotRound: [-2.5, 2.5, 5, 4, 8],
  BotCloud: [-1, 1, 5, 4, 7],
  BotSquare: [0, 0, 5, 4, 16],
  BotSpark: [-2.5, 2, 5, 3.5, 11],
  BotClover: [-0.5, 0, 5, 4, 14],
  BotDrop: [-1.5, 0, 5, 4, 12],
  BotStar: [0, 0, 5, 4, 12],
  BotEgg: [-3, 3, 5, 4, 14],
  BotPill: [0, 1.5, 5, 4, 17],
  BotTriangle: [-2.5, 2, 5, 4, 20],
  BotArch: [0, 0, 5, 4, 14],
  BotSun: [0, 0, 5, 4, 11],
  BotHex: [0, 0, 5, 4, 12],
  BotFrost: [0, 0.5, 4, 4, 10],
}
export const bodyStyle = (icon: Glyph) => {
  const [x, y, rx, ry, up] = bodies[icon]
  return {
    '--eye-x': x + 'px',
    '--eye-y': y + 'px',
    '--eye-rx': rx + 'px',
    '--eye-ry': ry + 'px',
    '--up': up + 'deg',
    // Bots that work side by side do not move in step.
    '--pace': 6.4 + (Object.keys(bodies).indexOf(icon) % 5) * 0.45 + 's',
  } as CSSProperties
}

const places = '.roster-row, .who-toggle, .intro .avatar, .intro .mosaic, .rb-portrait, .bot-character'
let place: Element | null = null
let eyes: SVGSVGElement[] = []
let frame = 0
let mouse = { x: 0, y: 0 }
function look() {
  frame = 0
  // Every position is read before the first one is written.
  if (eyes.some((art) => !art.isConnected)) return rest()
  const spots = eyes.map((art) => art.parentElement!.getBoundingClientRect())
  eyes.forEach((art, i) => {
    const { left, top, width, height } = spots[i]
    if (!width) return
    // Full reach just outside the character, so it also looks along its row.
    let x = (mouse.x - left - width / 2) / (width * 0.6)
    let y = (mouse.y - top - height / 2) / (height * 0.6)
    const far = Math.hypot(x, y)
    if (far > 1) [x, y] = [x / far, y / far]
    art.style.setProperty('--look-x', x.toFixed(3))
    art.style.setProperty('--look-y', y.toFixed(3))
    art.dataset.look = ''
  })
}
function move(event: PointerEvent) {
  mouse = { x: event.clientX, y: event.clientY }
  frame ||= requestAnimationFrame(look)
}
function rest() {
  if (!place) return
  cancelAnimationFrame(frame)
  frame = 0
  document.removeEventListener('pointermove', move)
  for (const art of eyes) delete art.dataset.look
  place = null
  eyes = []
}
function enter(event: PointerEvent) {
  const next = event.pointerType === 'mouse' && event.target instanceof Element ? event.target.closest(places) : null
  if (next === place && eyes.every((art) => art.isConnected)) return
  rest()
  if (!next) return
  eyes = [...next.querySelectorAll<SVGSVGElement>('.bot-character-art')]
  if (!eyes.length) return
  place = next
  document.addEventListener('pointermove', move, { passive: true })
  move(event)
}
let started = false
export function followMouse() {
  if (started) return
  started = true
  const visibility = () => {
    if (document.hidden) rest()
    document.documentElement.toggleAttribute('data-characters-paused', document.hidden)
  }
  visibility()
  document.addEventListener('visibilitychange', visibility)
  document.addEventListener('pointerover', enter, { passive: true })
  document.documentElement.addEventListener('pointerleave', rest)
}
