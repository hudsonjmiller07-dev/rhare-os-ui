import { models, type Model } from './client'
import { shapes, swatches, symbols, type BotAvatar } from './preferences'
import { botPalette, isGlyph } from './bot-styles'

// Allow only display values and model names. Never spread a bot, a stored
// appearance or an untrusted JSON object into an action or a downloaded file.
type Setup = {
  name: string
  roleTitle: string
  order: Model[]
  avatar: Pick<BotAvatar, 'shape' | 'icon'> & { color: string }
}
export type BotSetup = Setup & { instructions: string }
export type Template = Setup & { format: 'rgos-bot'; version: 1; instructions?: string }
const maxBytes = 32 * 1024
const invalid = 'Choose an RGOS bot template in the supported JSON format.'
const unsafe =
  'This text looks like it contains credentials or embedded data. Remove it before using a template.'

// A conservative warning complements the owner's review. It's not a detector
// for all private information. Text is always rendered literally, never as HTML.
function sensitive(text: string) {
  const value = text.normalize('NFKC').replace(/\p{Cf}/gu, '')
  return (
    /(?:\b|_)(?:password|passcode|authorization|private[ _-]?key|api[ _-]?key|(?:access|refresh|auth|id)[ _-]?token|client[ _-]?secret|session[ _-]?cookie)\b/i.test(
      value,
    ) ||
    /(?:\b|_)(?:token|cookie|secret)["']?\s*(?:[:=]|\bis\s+\S)|_(?:token|secret|cookie)\b|\bbearer\s+\S/i.test(
      value,
    ) ||
    /(?:\b|_)(?:sk|gh[pousr]|oe|github_pat|xox[baprs])[-_][\w-]{8,}|\b(?:AKIA|ASIA)[A-Z0-9]{16}|\bAIza[\w-]{25,}|\beyJ[\w-]+\.[\w-]+\.[\w-]+/i.test(
      value,
    ) ||
    /:\/\/[^\s/]+:[^\s/]*@|\bdata:[\w+/.-]+[;,]|[\w+/=-]{160,}/i.test(value)
  )
}

function checkText(value: unknown, length: number, lines = false): asserts value is string {
  if (typeof value !== 'string' || value.length > length) throw Error(invalid)
  const checked = lines ? value.replace(/[\t\r\n]/g, ' ') : value
  if (/[\p{Cc}\p{Cs}\p{Bidi_Control}\p{Zl}\p{Zp}\u200b\u2060\ufeff]/u.test(checked))
    throw Error('Use plain text without hidden characters or direction overrides.')
  if (sensitive(value)) throw Error(unsafe)
}

function fields(value: unknown, keys: string[]): value is Record<string, unknown> {
  return (
    !!value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.keys(value).every((key) => keys.includes(key))
  )
}

export function checkedTemplate(value: unknown): Template {
  if (
    !fields(value, ['format', 'version', 'name', 'roleTitle', 'order', 'avatar', 'instructions']) ||
    value.format !== 'rgos-bot' ||
    value.version !== 1
  )
    throw Error(invalid)
  const { name, roleTitle, order, avatar, instructions } = value
  checkText(name, 64)
  checkText(roleTitle, 48)
  if (!/[^\s\p{Cf}]/u.test(name)) throw Error('Choose a bot name before using a template.')
  if (instructions !== undefined) checkText(instructions, 4000, true)
  if (
    !Array.isArray(order) ||
    !order.length ||
    order.length > models.length ||
    new Set(order).size !== order.length ||
    !order.every((id) => models.includes(id))
  )
    throw Error(
      'The template must list each allowed model at most once and include at least one supported model.',
    )
  if (!fields(avatar, ['color', 'icon', 'shape'])) throw Error(invalid)
  const { color, icon, shape } = avatar
  if (
    typeof color !== 'string' ||
    (color !== '#455366' && ![...swatches, ...botPalette].some(([, hex]) => hex === color)) ||
    !shapes.some((s) => s === shape) ||
    (icon !== undefined && (typeof icon !== 'string' || (!symbols.some((s) => s === icon) && !isGlyph(icon))))
  )
    throw Error('The template has an unsupported icon, shape or color.')
  return {
    format: 'rgos-bot',
    version: 1,
    name: name.trim(),
    roleTitle: roleTitle.trim(),
    order: [...order],
    avatar: { color, shape: shape as BotAvatar['shape'], ...(icon && { icon: icon as BotAvatar['icon'] }) },
    ...(instructions?.trim() && { instructions: instructions.trim() }),
  }
}

export async function readTemplate(file: File) {
  if (!file.size || file.size > maxBytes) throw Error('Choose a nonempty JSON file up to 32 KB.')
  let data: unknown
  try {
    data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer()))
  } catch {
    throw Error(invalid)
  }
  return checkedTemplate(data)
}

export function downloadTemplate(value: Template) {
  const file = new Blob([JSON.stringify(checkedTemplate(value), null, 2) + '\n'], {
    type: 'application/json',
  })
  if (file.size > maxBytes) throw Error('Shorten the instructions to fit in a 32 KB file.')
  const link = document.createElement('a')
  link.download = 'rgos-bot.json'
  link.href = URL.createObjectURL(file)
  try {
    document.body.append(link)
    link.click()
  } finally {
    link.remove()
    window.setTimeout(() => URL.revokeObjectURL(link.href), 15000)
  }
}
