import type { Message, Model, Run } from '../client'

// A provider's percentage is relative to its own plan. Count completed
// replies instead, and keep the standard order for ties.
export function frequentPlans(plans: Model[], messages: Message[], runs: Run[]) {
  if (plans.length <= 3) return plans
  const skip = new Set(runs.filter((r) => r.quiet || r.importedNote || r.excluded).map((r) => r.id))
  const count = new Map<Model, number>()
  for (const m of messages) {
    if (m.status !== 'done' || !m.botId || !m.provider || m.between || m.handoffTo || skip.has(m.runId)) continue
    if (!m.text && !m.attachments?.length) continue
    count.set(m.provider, (count.get(m.provider) ?? 0) + 1)
  }
  return plans.slice().sort((a, b) => (count.get(b) ?? 0) - (count.get(a) ?? 0)).slice(0, 2)
}
