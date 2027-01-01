// The picker uses its own palette. Existing bot, group and role colors
// stay valid and preserve their ordering.
export const botPalette = [
  ['White', '#ffffff'],
  ['Brown', '#a36d3a'],
  ['Red', '#fe3241'],
  ['Orange', '#fc670e'],
  ['Amber', '#f69412'],
  ['Green', '#14c16f'],
  ['Teal', '#14baa5'],
  ['Blue', '#1e87fc'],
  ['Purple', '#925dfc'],
  ['Pink', '#fd369b'],
  ['Gray', '#777777'],
] as const
export const botShapes = [
  'Round',
  'Cloud',
  'Square',
  'Spark',
  'Clover',
  'Drop',
  'Star',
  'Egg',
  'Pill',
  'Triangle',
  'Arch',
  'Sun',
  'Hex',
  'Frost',
] as const
export type Glyph = `Bot${(typeof botShapes)[number]}`
export function isGlyph(icon?: string): icon is Glyph {
  return !!icon && botShapes.some((name) => icon === 'Bot' + name)
}
