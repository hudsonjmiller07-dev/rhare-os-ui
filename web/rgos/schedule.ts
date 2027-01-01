import type { Routine } from './client'

export type Suggestion = Pick<Routine, 'frequency' | 'prompt' | 'time' | 'weekday' | 'date'>
const pad = (n: number) => String(n).padStart(2, '0')
export function localDate(offset = 0, now = new Date()) {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset, 12)
  return [d.getFullYear(), pad(d.getMonth() + 1), pad(d.getDate())].join('-')
}

// A locally parsed suggestion opens a review form only. A message, quote,
// model response, or Enter key can never approve a background task.
export function scheduleSuggestion(input: string): Suggestion | undefined {
  const parts = input
    .trim()
    .match(
      /^(?:remind me )?(today|tomorrow|(?:on )?\d{4}-\d\d-\d\d|daily|every day|weekdays|every weekday|every (?:sunday|monday|tuesday|wednesday|thursday|friday|saturday)) at (\d{1,2})(?::(\d{2}))?(?!:\d)(?: *(am|pm)\b)?(?:\s*[,–—:-]\s*|\s+)(?:to\s+)?([\s\S]+)$/i,
    )
  if (!parts) return
  const day = parts[1].toLowerCase(),
    suffix = parts[4]?.toLowerCase()
  let hour = Number(parts[2])
  const minute = Number(parts[3] ?? 0)
  if (minute >= 60 || (suffix ? hour === 0 || hour > 12 : hour >= 24)) return
  if (suffix) hour = (hour % 12) + (suffix === 'pm' ? 12 : 0)
  const time = pad(hour) + ':' + pad(minute)
  const prompt = parts[5].trim()
  // A malformed time or an explicit zone must not silently become a bot request.
  if (
    !prompt ||
    /^(?:am|pm|a\.m\.?|p\.m\.?|UTC|GMT|[EPACM][DS]?T|[A-Z][a-z]+\/[A-Z_]+|[+-]?\d\d?:\d\d)(?=[\s,.+-]|$)/i.test(
      prompt,
    )
  )
    return
  if (/\d/.test(day)) {
    const iso = day.replace(/^on /, '')
    const instant = Date.parse(iso + 'T12:00:00Z')
    if (!Number.isFinite(instant) || new Date(instant).toISOString().slice(0, 10) !== iso) return
  }
  const weekday = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'].indexOf(
    day.slice(6),
  )
  if (weekday >= 0) return { time, prompt, frequency: 'weekly', weekday }
  const base = { time, prompt, weekday: null }
  if (day === 'daily' || day === 'every day') return { ...base, frequency: 'daily' }
  if (day === 'weekdays' || day === 'every weekday') return { ...base, frequency: 'weekdays' }
  return {
    ...base,
    frequency: 'once',
    date: day === 'today' ? localDate() : day === 'tomorrow' ? localDate(1) : day.replace(/^on /, ''),
  }
}
