import type { Message, Run, Snapshot, Thread } from './client'

export type CurrentTask = {
  run: Run
  request?: Message
  marker?: Message
  workingBots?: Set<string>
  steps: number
  order: number
  multiStep: boolean
}
export type Group = { paused: CurrentTask[]; working: CurrentTask[] }
type Source = { run: Run; order: number; replies: number; first?: Message; byThread: Map<string, CurrentTask> }

// A message sent while a bot works joins that turn. The turn already running
// answers it, so its own run is no second task.
const steeredRuns = (messages: Message[]) =>
  new Set(messages.filter((m) => !m.botId && m.steer).map((m) => m.runId))

// A follow-up keeps a queued placeholder until the running bot picks it up.
// Use the owner's live delivery mark on every surface that can show the run.
export function steeringLabel(messages: Iterable<Message>, run?: Run) {
  if (run?.status !== 'working') return
  for (const message of messages) {
    if (message.runId !== run.id || message.botId || !message.steer) continue
    return message.steer === 'seen' ? 'Seen while working' : 'Joining at the next step'
  }
}

// Such a run's own reply row never speaks: leave it out of the chat.
export function withoutSteered(messages: Message[]) {
  const steered = steeredRuns(messages)
  if (!steered.size) return messages
  return messages.filter(
    (m) =>
      !m.botId ||
      !steered.has(m.runId) ||
      m.status === 'paused' ||
      (m.status !== 'working' && (!!m.text || !!m.attachments?.length)),
  )
}

// Runs of the messages still waiting for this turn. Stopping the turn must stop
// them too, or they would start on their own. Cancelling one stops only that one.
export function waitingBehind({ messages, runs }: Snapshot, runId: string) {
  const root = runs.find((r) => r.id === runId)
  if (!root || steeredRuns(messages).has(runId)) return []
  const waiting = messages.filter(
    (m) => !m.botId && m.threadId === root.threadId && m.steer === 'waiting',
  )
  if (!waiting.length) return []
  // Older snapshots have only the recipient on a queued placeholder. Match
  // that bot within the originating thread, never a helper in another chat.
  const working = new Set<string>()
  for (const m of messages) {
    if (m.runId === runId && m.threadId === root.threadId && m.botId &&
        (m.status === 'working' || m.status === 'paused')) working.add(m.botId)
  }
  const matching = new Set<string>()
  for (const m of messages) {
    if (m.threadId === root.threadId && m.botId && working.has(m.botId)) matching.add(m.runId)
  }
  return waiting
    .filter((m) => m.steerRunId ? m.steerRunId === runId : !root.queued && matching.has(m.runId))
    .map((m) => m.runId)
}

// A request belongs to its original chat and can also have several active
// branches in a group. Keep one row per chat and run, with a jump target
// from that chat only. A group must not inherit the private request text.
export function taskIndex(runs: Run[], messages: Message[], trackBots = false) {
  const groups = new Map<string, Group>()
  const active = new Map<string, Source>()
  function add(threadId: string, { run, byThread, order }: Source) {
    const entry: CurrentTask = { run, steps: 0, multiStep: false, order }
    byThread.set(threadId, entry)
    let group = groups.get(threadId)
    if (!group) {
      group = { paused: [], working: [] }
      groups.set(threadId, group)
    }
    const rows = run.status === 'paused' ? group.paused : group.working
    rows.push(entry)
    return entry
  }
  const steered = steeredRuns(messages)
  for (const [order, run] of runs.entries()) {
    if (run.status !== 'working' && run.status !== 'paused') continue
    // A paused one keeps its row, which holds Resume and Stop.
    if (run.status === 'working' && steered.has(run.id)) continue
    const source = { run, order, replies: 0, byThread: new Map<string, CurrentTask>() }
    active.set(run.id, source)
    add(run.threadId, source)
  }
  if (!active.size) return groups
  for (const message of messages) {
    const source = active.get(message.runId)
    if (!source) continue
    const { run, byThread } = source
    let task = byThread.get(message.threadId)
    if (!message.botId) {
      if (task && run.threadId === message.threadId) task.request ??= message
      continue
    }
    // Even a finished branch matters when deciding whether a one-click
    // Stop is safe for the whole run, including final review in the lead chat.
    // A first note and the same bot's live answer are still one step.
    const note = source.first
    if (
      !note || note.status !== 'done' || note.botId !== message.botId ||
      note.threadId !== message.threadId || message.progress?.phase !== 'answer'
    ) source.replies++
    source.first ??= message
    // Until every branch settles, a paused step alone cannot be resumed.
    if (run.status !== message.status) continue
    task ??= add(message.threadId, source)
    task.marker ??= message
    if (trackBots && run.status === 'working' && !run.queued) {
      task.workingBots ??= new Set()
      task.workingBots.add(message.botId)
    }
    task.steps++
    if (message.progress?.phase === 'step') task.multiStep = true
  }
  for (const { run, byThread, replies } of active.values()) {
    const multiStep = replies > 1 || byThread.size > 1 || !!run.comparison
    for (const task of byThread.values()) task.multiStep ||= multiStep
  }
  return groups
}

export function quickStop(task: CurrentTask, threadId: string) {
  return (
    task.run.status === 'working' && task.run.threadId === threadId && task.steps === 1 && !task.multiStep
  )
}

function excerpt(text: string) {
  const value = text.trim().replace(/\s+/g, ' ')
  return value.length > 160 ? Array.from(value).slice(0, 159).join('') + '…' : value
}

// Short previews can coincide even when a long request differs after the
// second visible line on a phone. Number them in original request order,
// independent of the status sections, marker arrival order and clock ties.
export function taskLabels(tasks: CurrentTask[], threadId: string, threads: Thread[]) {
  const names = new Map(threads.map((thread) => [thread.id, thread.title]))
  const labels = new Map<string, { text: string; number?: number }>()
  const matches = new Map<string, string[]>()
  for (const { run, request } of [...tasks].sort((a, b) => a.order - b.order)) {
    const origin = names.get(run.threadId)
    const text =
      run.threadId !== threadId
        ? origin
          ? 'Handoff from ' + origin
          : 'Delegated task'
        : run.approvalMessageId || run.boardTask
          ? 'Approved task'
          : run.routineId
            ? 'Routine'
            : excerpt(request?.text || '') || request?.attachments?.[0]?.name || 'Attachment'
    labels.set(run.id, { text })
    const key = Array.from(text.normalize()).slice(0, 24).join('')
    const ids = matches.get(key) ?? []
    ids.push(run.id)
    matches.set(key, ids)
  }
  for (const ids of matches.values()) {
    if (ids.length > 1) ids.forEach((id, index) => (labels.get(id)!.number = index + 1))
  }
  return labels
}
