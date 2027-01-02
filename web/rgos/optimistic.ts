import type { Bot, Message, Run, Snapshot, Thread } from './client'

// The screen answers a click at once. The server still decides: this preview
// lies over its state until the next read, or is dropped if it says no.
// Only list actions whose result is known in full before the server replies.
type Payload = Record<string, unknown>
export type Preview = (state: Snapshot) => Snapshot

const each = <T extends { id: string }>(rows: T[], id: unknown, change: (row: T) => T) =>
  rows.map((row) => (row.id === id ? change(row) : row))

// These hold nothing back once accepted. A form or button can finish without
// also waiting for the next read. Others, such as a routine, need its new
// revision before they can change again.
const settled = new Set(['stop', 'resume', 'react', 'setRecall', 'updateBot', 'editGroup', 'setGroupAlerts'])
export const finishesEarly = (payload: Payload) => settled.has(String(payload.type))

export function preview(payload: Payload): Preview | undefined {
  const { type, runId } = payload
  if (type === 'stop' || type === 'resume') {
    const stop = type === 'stop'
    const open = (status: Run['status']) => status === 'paused' || (stop && status === 'working')
    return (state) => {
      if (!state.runs.some((run) => run.id === runId && open(run.status))) return state
      const status = stop ? 'stopped' : 'working'
      return {
        ...state,
        runs: each(state.runs, runId, ({ queued: _, ...run }) => ({ ...run, status })),
        messages: state.messages.map((message): Message => {
          if (message.runId !== runId || !open(message.status)) return message
          const { progress: _, queued: __, ...rest } = message
          return { ...rest, status, text: stop ? 'Stopped.' : '' }
        }),
      }
    }
  }
  if (type === 'react') {
    const { messageId, emoji, active } = payload as { messageId: string; emoji: string; active: boolean }
    return (state) => ({
      ...state,
      messages: each(state.messages, messageId, (message) => {
        const others = message.reactions?.filter((row) => row.botId || row.emoji !== emoji) ?? []
        if (!active) return { ...message, reactions: others }
        const chosen = message.reactions?.some((row) => !row.botId && row.emoji === emoji)
        return chosen ? message : { ...message, reactions: [...others, { emoji }] }
      }),
    })
  }
  if (type === 'setRecall') {
    return (state) => ({
      ...state,
      runs: each(state.runs, runId, ({ excluded: _, ...run }) =>
        payload.excluded ? { ...run, excluded: true } : run,
      ),
    })
  }
  if (type === 'updateBot') {
    const { botId, name, instructions, order, roleTitle, roleShared } = payload as Partial<Bot> & {
      botId: string
    }
    const known = Object.fromEntries(
      Object.entries({ name, instructions, order }).filter(([, value]) => value !== undefined),
    )
    return (state) => ({
      ...state,
      bots: each(state.bots, botId, (bot) => ({
        ...bot,
        ...known,
        ...(roleTitle !== undefined && { roleTitle: roleTitle || undefined, roleShared }),
      })),
      threads: !name
        ? state.threads
        : state.threads.map((thread) =>
            !thread.group && thread.botIds[0] === botId ? { ...thread, title: name } : thread,
          ),
    })
  }
  if (type === 'editGroup') {
    const { title, groupAvatar } = payload as { title: string; groupAvatar: Thread['groupAvatar'] | null }
    return (state) => ({
      ...state,
      threads: each(state.threads, payload.threadId, (thread) => ({
        ...thread,
        title,
        groupAvatar: groupAvatar ?? undefined,
      })),
    })
  }
  if (type === 'setGroupAlerts') {
    const alerts = (payload.settings as Thread['alerts'] | null) ?? undefined
    return (state) => ({
      ...state,
      threads: each(state.threads, payload.threadId, (thread) => ({ ...thread, alerts })),
    })
  }
  if (type === 'setRoutinePaused') {
    return (state) => ({
      ...state,
      routines:
        state.routines &&
        each(state.routines, payload.id, (routine) => ({ ...routine, paused: !!payload.paused })),
    })
  }
}
