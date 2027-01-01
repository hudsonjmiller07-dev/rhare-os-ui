import type { Model, Snapshot } from './client'

// Provider activity is shared across bots. Only display a known outcome,
// never raw client logs or an estimated balance or reset time.
const labels = new Map([
  ['ok', 'Completed'],
  ['quota', 'Limit reached'],
  ['rate', 'Rate limited'],
  ['unavailable', 'Unavailable'],
  ['transient', 'Temporary error'],
  ['denied', 'Declined'],
  ['restricted', 'Access changed'],
  ['failed', 'Failed'],
])
const dates = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })
export function lastAttempt(provider: Snapshot['providers'][Model]) {
  const attempt = provider.lastAttempt
  if (!attempt || !Number.isSafeInteger(attempt.ended) || attempt.ended <= 0) return
  const label = labels.get(attempt.outcome)
  const date = new Date(attempt.ended)
  if (!label || !Number.isFinite(date.getTime())) return
  return { label, time: dates.format(date), iso: date.toISOString() }
}
