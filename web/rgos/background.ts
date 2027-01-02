import type { Message, Run, Snapshot } from './client'

// A tap on a routine's approval card can start another turn. Attribute it to
// that routine for usage, but announce the routine only once.
const isRoutineRun = (run?: Run) => !!run?.routineId && !run.approvalMessageId
export const isBackgroundRun = (run?: Run) => !!(run?.routineId || run?.approvalMessageId || run?.boardTask)

// Project the merged snapshot for conversation surfaces only. Never remove
// the real instruction, change its status, or infer intent from what it says.
export function visibleChatState(raw: Snapshot): Snapshot {
  const background = new Map<string, Run>()
  for (const run of raw.runs) if (isBackgroundRun(run)) background.set(run.id, run)
  // A directly typed schedule change stays in chat. Once the tool confirms
  // it, skip any narration of the change and show the receipt with the answer.
  const edits = new Set(raw.messages.filter((m) => m.routineChanges?.length).map((m) => m.runId))
  if (!background.size && !edits.size) return raw

  // A tool turn can produce a plan, a private exchange and a final answer.
  // Keep the answer in the originating chat, plus any cards needing attention.
  const results = new Map<string, Message>()
  const pending = new Set<string>()
  for (const m of raw.messages) {
    const run = background.get(m.runId)
    if (!run) continue
    if (run.status === 'working') pending.add(m.threadId)
    if (
      run.status === 'done' && m.status === 'done' && m.botId && m.threadId === run.threadId &&
      !m.handoffFrom && !m.handoffTo && (!m.between || m.botId === m.between[0]) &&
      (m.text.trim() || m.attachments?.length)
    ) results.set(run.id, m)
  }

  const messages: Message[] = []
  const lastVisible = new Map<string, number>()
  for (const m of raw.messages) {
    const run = background.get(m.runId)
    let row = m
    if (run && !m.botId) continue
    // Keep the Stop control when a bot is actually operating the owner's Mac.
    if (m.botId && (run || edits.has(m.runId))) {
      if (m.status === 'working' && m.progress?.phase !== 'computer') continue
      if (m.updates) row = { ...m, updates: undefined, updateTimes: undefined }
    }
    if (run) {
      const result = results.get(run.id) === m
      if (m.status === 'done' && !result && !m.approval && !m.clarification && !m.postiz &&
          !m.connectRequest && !m.appRequest && !m.vaultRequest && !m.avatarReview && !m.botRemoval &&
          !m.attachments?.length) continue
      if (run.status === 'done' && m.status !== 'done') continue
      if (result && isRoutineRun(run)) row = { ...row, routineResult: true }
    }
    messages.push(row)
    if (pending.has(m.threadId))
      lastVisible.set(m.threadId, Math.max(lastVisible.get(m.threadId) ?? 0, m.answeredAt ?? m.createdAt))
  }
  // The worker timestamps a thread when it queues the job. Keep the chat in
  // its previous place until something actually arrives for the owner.
  const threads = !pending.size ? raw.threads : raw.threads
    .map((t) => pending.has(t.id) ? { ...t, updatedAt: lastVisible.get(t.id) ?? 0 } : t)
    .sort((a, b) => b.updatedAt - a.updatedAt)
  return { ...raw, messages, threads }
}
