// Shared by the installed launch screen and the full app. Keep this data
// independent of React, preferences, animations and the DOM.
import { botShapes, isGlyph, type Glyph } from '../bot-styles'

// Silhouettes use the same 40-unit grid at picker, roster and profile sizes.
// Eyes follow the face rather than the bounding box of its outline.
export const faces: Record<Glyph, [string, string]> = {
  BotRound: ['M36.5 20a16.5 16.5 0 1 1-33 0 16.5 16.5 0 1 1 33 0', 'M20 12l3 5M27 9l3 5'],
  BotCloud: [
    'M4 23C1 11 9 4 20 6Q30 3 33 13C42 18 37 30 29 31Q25 37 17 34C8 39 1 32 4 23Z',
    'M19 14l2.5 5M26 12l2 5',
  ],
  BotSquare: [
    'M5 9L23 4Q28 3 30 7L38 25Q39 29 34 31L17 36Q12 38 10 33L2 16Q0 11 5 9Z',
    'M18 18l2.5 4.5M25 16l2.5 4.5',
  ],
  BotSpark: [
    'M13 1C17-2 23 4 27 12C35 13 41 15 40 19Q39 23 31 28C31 34 30 39 26 40C22 41 19 36 15 29C7 29 0 27 0 23Q0 19 10 13C10 7 10 3 13 1Z',
    'M17 16l2.5 5M24 14l3 5',
  ],
  BotClover: [
    'M17 7Q24 0 31 8Q35 12 33 17C43 25 34 36 26 33C18 41 8 35 9 28C-3 22 4 6 17 7Z',
    'M17 17l3 5M24 15l3 5',
  ],
  BotDrop: [
    'M4 13C7 8 13 9 18 6C26 1 36 4 36 13Q36 22 30 31C26 40 17 32 11 29C2 25-2 18 4 13Z',
    'M20 14l2.5 5M27 11l2.5 5',
  ],
  BotStar: [
    'M10 8Q15-1 22 8C30 2 35 10 33 16C43 20 37 28 32 29Q30 41 21 35C14 42 6 36 7 28Q-3 24 4 15Q7 13 10 8Z',
    'M17 17l3 5M24 15l3 5',
  ],
  BotEgg: ['M11 5C22 3 31 7 35 16C41 29 31 39 19 37C6 36 1 26 7 15Q9 10 11 5Z', 'M22 15l3 5M29 12l2.5 5'],
  BotPill: ['M4 15C7 10 18 7 25 6C39 4 44 24 31 29L19 33C5 38-3 25 4 15Z', 'M18 14l2.5 5M26 11l2.5 5'],
  BotTriangle: [
    'M9 9C11 3 16 2 22 5Q30 8 37 17C42 24 39 28 31 33C24 37 13 42 8 40C2 37 7 15 9 9Z',
    'M20 16l4 2.5M26 12.2l4 3',
  ],
  BotArch: [
    'M12 6Q15 1 20 5L30 10Q32 12 34 16L38 27Q40 32 34 33L12 38Q8 39 6 34L3 25Q2 22 5 18Z',
    'M17 19l2.5 5M24 17l2.5 5',
  ],
  BotSun: [
    'M11 9Q14-3 21 6L25 10Q37 5 34 16L38 19Q44 24 34 29Q39 41 27 38L21 33Q11 40 10 29Q-2 25 5 18Q-1 10 11 9Z',
    'M18 19l3 5M25 17l3 5',
  ],
  BotHex: [
    'M12 6Q14 3 18 4L28 8Q31 9 33 13L37 21Q38 24 35 27L29 35Q27 38 23 37L12 33Q9 32 8 29L3 20Q2 17 5 14Z',
    'M17 18l3 5M25 16l3 5',
  ],
  BotFrost: [
    'M11 4L15 6L17 2L20 5L21 9L24 8L22 4L27 5L30 9L33 7L35 11L31 12L34 16L38 15L39 19L35 21L39 25L36 28L32 24L30 27L36 32L32 35L27 31L28 36L23 38L21 33L18 33L18 37L13 36L13 32L8 34L6 30L10 27L7 25L3 26L1 22L6 20L2 16L5 13L10 16L11 13L6 9L8 6L13 10Z',
    'M16 18l3 5M23 16l3 5',
  ],
}

export const order = botShapes.map((shape): Glyph => `Bot${shape}`)

// The same bot always gets the same character, on every device.
export const characterFor = (id: string): Glyph => order[scramble(id) % order.length]
function scramble(text: string) {
  let hash = 2166136261
  for (const char of text) hash = Math.imul(hash ^ char.codePointAt(0)!, 16777619)
  hash = Math.imul(hash ^ (hash >>> 15), 2246822507)
  return (hash ^ (hash >>> 13)) >>> 0
}
export function faceColor(color: string) {
  const [r, g, b] = [1, 3, 5].map((at) => {
    const value = parseInt(color.slice(at, at + 2), 16) / 255
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.12 ? '#17191d' : '#fbf6ee'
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
export const paints = [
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
export const bright = paints.slice(2, -1).map(([, hex]) => hex as string)

export function defaultColor(id: string, name: string) {
  return name.trim().toUpperCase() === 'CEO' ? '#1e87fc' : bright[scramble('color ' + id) % bright.length]
}

export function openingFace(id: string, name: string, icon?: string, color?: string) {
  const [outline, eyes] = faces[isGlyph(icon) ? icon : characterFor(id)]
  const fill = shownColor(color && Object.hasOwn(tones, color) ? color : defaultColor(id, name))
  return { outline, eyes, fill, stroke: faceColor(fill) }
}
