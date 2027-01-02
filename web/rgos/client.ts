import type { BotAvatar, SharedAppearance } from './preferences'
import type { Draft, MessageFocus } from './chat'
import type { Approval } from './approval-card'
import type { Turn } from './browser-takeover'
import type { ToolStep } from './tool-steps'
export const names = { claude: 'Claude', gemini: 'Gemini', grok: 'Grok', chatgpt: 'ChatGPT' }
export type Model = keyof typeof names
export type Variants = Partial<Record<Model, string>>
type Plan = Snapshot['providers'][Model]

// Historic replies must make sense even after a model leaves the menu. Never
// resolve a reply against today's default or expand an old rolling alias.
export function modelName(id: Model, variant?: string, plan?: Plan) {
  if (!variant) return names[id]
  const display = plan?.modelNames?.[variant]
  if (typeof display === 'string' && display)
    return id === 'claude' && !/^Claude /i.test(display) ? 'Claude ' + display : display
  if (variant === 'opus' || variant === 'sonnet') return 'Claude ' + variant[0].toUpperCase() + variant.slice(1)
  if (variant.startsWith('gpt-')) return variant.replace(/^gpt-/, 'GPT-').replace(/-(sol|terra|luna|astra|codex)(?=-|$)/g,
    (_, name: string) => ' ' + name[0].toUpperCase() + name.slice(1))
  return variant.replace(/^claude-([a-z]+)-(\d+)-(\d{1,2})(?=$|-|\[)/i,
    (_, family: string, major: string, minor: string) => 'Claude ' + family[0].toUpperCase() + family.slice(1) + ' ' + major + '.' + minor)
}

export function menuName(id: Model, variant: string, plan: Plan) {
  return modelName(id, variant, plan).replace(/^Claude /, '')
}

export function defaultName(id: Model, plan: Plan, label = names[id] + ' default') {
  if (plan.defaultBlocked) return label + ' · Unavailable'
  if (plan.defaultVariant) return label + ' · ' + menuName(id, plan.defaultVariant, plan)
  if (plan.modelListPending || plan.modelNames || plan.variants?.length === 0) return label + ' · Model unconfirmed'
  return label
}

export function autoProvider(order: Model[], providers: Snapshot['providers']) {
  return order.find((key) => providers[key].ready && !providers[key].quotaHold && !providers[key].defaultBlocked)
}

export function autoName(order: Model[], providers: Snapshot['providers']) {
  const id = autoProvider(order, providers)
  return id ? defaultName(id, providers[id], 'Auto') : 'Auto'
}

export function savedModel(plan: Plan, value: string) {
  const resolved = plan.aliases?.[value] ?? value
  return plan.variants?.includes(resolved) ? resolved : plan.modelListPending ? value : undefined
}

export type Attachment = { id: string; name: string; type: string; size: number; deleted?: boolean }
export const models = Object.keys(names) as Model[]
export type Bot = {
  id: string
  name: string
  library?: { sources: number; enabled: boolean; isolated: boolean }
  roleTitle?: string
  roleShared?: boolean
  reportsTo?: string
  instructions: string
  order: Model[]
  appearance?: SharedAppearance
}
export type GroupNotifications = Record<string, 'all' | 'mine' | 'mute'>
export type Thread = {
  id: string
  title: string
  botIds: string[]
  group: boolean
  updatedAt: number
  alerts?: GroupNotifications
  // Questions and sign-in pages that wait for the owner in this chat.
  approvals?: Approval[]
  signIns?: Turn[]
  groupAvatar?: Required<Pick<BotAvatar, 'icon' | 'shape'>> & { color: string }
  /** The model the owner keeps for a bot in this chat. Without one it is Auto. */
  models?: Record<string, Model>
  variants?: Record<string, string>
  efforts?: Record<string, string>
}
type State = 'working' | 'paused' | 'error' | 'done' | 'stopped'
export type Comparison = { variants?: Variants; efforts?: Variants; models: Model[]; writer?: Model }
export type Run = {
  approvalMessageId?: string
  routineId?: string
  variants?: Variants
  efforts?: Variants
  alertTargets?: { botId?: string; messageId?: string }[]
  boardTask?: { sync: 'pending' | 'synced' | 'check'; started: boolean }
  queued?: true
  importedNote?: true
  specialistReview?: true
  visual?: boolean
  /** The bot answered with a reaction and no words. */
  quiet?: boolean
  imageProvider?: 'claude' | 'chatgpt'
  comparison?: Comparison & { answers: { id: string; model: Model }[]; final?: string }
  id: string
  threadId: string
  createdAt: number
  status: State
  excluded?: boolean
  revisionOf?: string
  recallBlocked?: boolean
  retiredSource?: true
  blockedBy?: string
}
export type Routine = {
  id: string
  threadId: string
  title: string
  prompt: string
  frequency: 'daily' | 'weekdays' | 'weekly' | 'once' | 'selected' | 'webhook' | 'monthly' | 'hourly' | 'cron' | 'interval'
  cron?: string
  everyMinutes?: number
  monthDay?: number
  intervalHours?: number
  anchorAt?: number
  webhook?: { event: string; configured: boolean }
  weekdays?: number[]
  date?: string
  ended?: boolean
  revision?: number
  time: string
  weekday: number | null
  timezone: string
  paused: boolean
  nextAt: number | null
  lastAt: number | null
  history: {
    manual?: boolean
    event?: boolean
    at: number
    runId?: string
    status: State | 'missed' | 'duplicate' | 'busy' | 'storage' | 'restricted'
  }[]
}
export type QuoteRange = [number, number]
export type QuestionCard = {
  question: string
  options: string[]
  multiSelect?: boolean
  allowFreeText?: boolean
  allowSkip?: boolean
  hints?: Record<number, { description?: string; recommended?: boolean; danger?: boolean }>
}
export type Message = {
  unreadReceipt?: string
  variant?: string
  /** Display only, on the final reply of a background routine. */
  routineResult?: true
  routineChanges?: { kind: 'created' | 'updated'; title: string; id?: string }[]
  effort?: string
  fallbackFrom?: Model
  selectedVariant?: string
  modelSource?: string
  handoffFrom?: string
  handoffTo?: string
  /** Two bots talking in private: who asked, and who was asked. */
  between?: [string, string]
  avatarReview?: {
    items: {
      id: string
      name: string
      shape: BotAvatar['shape']
      color: string
      version: string | null
      letters?: string
    }[]
    batch: boolean
    shapeOnly?: true
    attachment?: string
  }
  botRemoval?: { id: string; name: string }
  postiz?: {
    status: 'ready' | 'running' | 'done' | 'dismissed' | 'unknown'
    items: {
      action: 'draft' | 'schedule' | 'now' | 'delete'
      account: string
      service: string
      at?: string
      text: string
      media: string[]
      trial?: boolean
      result?: 'done' | 'failed' | 'unknown'
      note?: string
    }[]
  }
  // What the bot's tools did for this reply, newest last.
  // Short messages the bot sent while it was still working on this reply.
  updates?: string[]
  updateTimes?: (number | null)[]
  actions?: { tool: string; kind: 'read' | 'act'; summary: string; ok: boolean }[]
  actionTotals?: { count: number; failed: number }
  approval?: {
    summary: string
    details: string
    keys?: string[]
    status: 'pending' | 'ready' | 'running' | 'done' | 'failed' | 'dismissed' | 'unknown'
    result?: string
  }
  answeredAt?: number
  formerBotName?: string
  appRequest?: string
  connectRequest?: string
  connected?: true
  vaultRequest?: { kind: 'env' | 'login'; label: string; variable?: string; site?: string; saved?: true }
  reactions?: { botId?: string; emoji: string }[]
  clarification?: { questions: QuestionCard[]; answeredBy: string | null; remind?: true }
  progress?: {
    writingId?: string
    doing?: string
    phase?: 'board' | 'memory' | 'answer' | 'handoff' | 'step' | 'review' | 'image' | 'compare' | 'tool' | 'computer'
    note?: string
    computer?: { note?: string; question?: string; kind?: 'confirm' | 'mouse' }
    provider?: Model
    fallback?: boolean
    started: number
    step?: number
    total?: number
    // How many tools it has used so far.
    steps?: number
  }
  steps?: ToolStep[]
  queued?: true
  // On the owner's message: sent while a bot was working, to join that turn.
  steer?: 'waiting' | 'seen'
  steerRunId?: string
  quoteRange?: QuoteRange
  id: string
  threadId: string
  createdAt: number
  status: State
  runId: string
  botId: string | null
  provider: Model | null
  draftState?: 'saving' | 'saved' | 'unknown'
  route?: Model[]
  context?: string[]
  attachments?: Attachment[]
  text: string
}
export type StudioExport = {
  id: string
  threadId: string
  name: string
  status: 'queued' | 'rendering' | 'ready' | 'failed' | 'cancelled'
  progress: number
  size?: number
  error?: string
  createdAt: number
  expiresAt: number
}
export type Skill = {
  id: string
  name: string
  description: string
  body: string
  revision: number
  archived: boolean
}
export type OwnComputer = {
  linked: boolean
  name?: string
  online?: boolean
  ready?: boolean
  busy?: boolean
  problem?: 'permission' | 'locked' | 'starting'
}
export type Snapshot = {
  sharedReads?: boolean
  ownComputer?: OwnComputer
  autonomy?: { approvals: boolean; paused: boolean }
  owner?: { name: string; photo?: string; version?: string }
  mainBot?: string
  sharedPins?: string[]
  sharedReminders?: string[]
  planUsage?: boolean
  pendingProviders?: boolean
  profileRevisions?: Record<string, string>
  skills?: Skill[]
  backgroundExports?: boolean
  cursor?: string
  bots: Bot[]
  threads: Thread[]
  runs: Run[]
  routines?: Routine[]
  messages: Message[]
  storage?: { state: 'ok' | 'low' | 'critical' | 'unknown'; freeBytes: number | null }
  remote: boolean
  teamReading?: boolean
  sessionControls?: boolean
  sessionAlerts?: boolean
  browserEnabled?: boolean
  vaultEnabled?: boolean
  signInsEnabled?: boolean
  approvalRules?: { id: string; botId: string; tool: string; title: string; scope: string }[]
  macAlerts?: boolean
  canPair?: boolean
  sharing?: boolean
  phoneAlerts?: boolean
  publicKey: string | null
  csrf: string
  providers: Record<
    Model,
    {
      reason: string
      ready: boolean
      variants?: string[]
      defaultBlocked?: boolean
      ineligible?: 'credits' | 'limit'
      defaultVariant?: string
      modelNames?: Record<string, string>
      aliases?: Record<string, string>
      modelListPending?: boolean
      efforts?: Record<string, string[]>
      quotaHold?: { since: number }
      lastAttempt?: { outcome: string; ended: number }
    }
  >
}
export type Action = (
  payload: Record<string, unknown>,
) => Promise<{ id?: string; revision?: number; threadId?: string; runId?: string; botId?: string }>
export class PairingRequired extends Error {}
// An identity proxy in front of a hosted worker answers for itself once its
// own session ends. The worker always includes an error message.
export class GatewayExpired extends Error {}
declare const __BRANDED__: boolean
// Browsers word a lost connection in their own way, such as "Load failed".
// It stays a TypeError, since callers tell it from a refusal by that.
export function lost(error: unknown): never {
  throw typeof __BRANDED__ !== 'undefined' && __BRANDED__ && error instanceof TypeError
    ? new TypeError('Can’t reach the server. Try again.', { cause: error })
    : error
}
export async function request<T>(
  path: string,
  data?: object,
  csrf?: string,
  signal?: AbortSignal,
  readHeaders?: Record<string, string>,
): Promise<T> {
  const response = await fetch(
    path,
    data
      ? {
          method: 'POST',
          signal,
          headers: {
            'Content-Type': 'application/json',
            'X-CSRF-Token': csrf || '',
            'X-Requested-With': 'XMLHttpRequest',
          },
          body: JSON.stringify(data),
        }
      : { signal, headers: { ...readHeaders, 'X-Requested-With': 'XMLHttpRequest' } },
  ).catch(lost)
  if (response.status === 401) {
    const body = await response.json().catch(() => null)
    if (body?.pairing) throw new PairingRequired('Sign in again.')
    if (typeof body?.error !== 'string') throw new GatewayExpired('Sign in again.')
    throw Error('Sign in again.')
  }
  const result = await response.json().catch(lost)
  // Worker messages use the shared name. The build renames only the second one.
  if (!response.ok)
    throw Error(result.error?.replace(/\bRGO[S]\b/g, 'RGOS') || 'Check your connection and try again.')
  return result
}
export function failure(error: unknown) {
  return error instanceof Error ? error.message : 'Please try again.'
}

// A snapshot may arrive before Send returns. Another tab can post the
// same caption (or no caption) with a different set of uploads.
export function matchesPending(message: Message, draft: Draft) {
  const files = draft.files ?? []
  const attached = message.attachments ?? []
  return (
    message.id !== draft.after &&
    message.text.trim() === draft.text.trim() &&
    message.context?.[0] === draft.replyTo &&
    JSON.stringify(message.quoteRange) === JSON.stringify(draft.quoteRange) &&
    attached.length === files.length &&
    files.every((item, i) => item.uploadedFor === draft.outgoing?.id && item.uploaded?.id === attached[i].id)
  )
}

// Selecting even the same search hit again creates a new focus object.
export function followSend(from: MessageFocus | undefined, focus: MessageFocus | undefined, following: boolean) {
  return !__BRANDED__ || (from === focus && (!!focus || following))
}

// Every read lists all bots, chats and accounts, even when one message changed.
// Keep the earlier object for each unchanged entry so its part of the screen
// has nothing to redraw.
function keep<T>(previous: T, next: T): T {
  if (previous === next || !previous || !next || typeof previous !== 'object') return next
  if (Array.isArray(previous) && Array.isArray(next)) {
    const byId = new Map(previous.map((item) => [item?.id, item]))
    const items = next.map((item) => keep(byId.get(item?.id), item))
    return (items.length === previous.length && items.every((item, i) => item === previous[i])
      ? previous
      : items) as T
  }
  return JSON.stringify(previous) === JSON.stringify(next) ? previous : next
}
function settle(previous: Snapshot | undefined, next: Snapshot): Snapshot {
  if (!previous) return next
  const result = { ...next }
  for (const field of ['bots', 'threads', 'routines', 'skills', 'providers', 'profileRevisions'] as const)
    Object.assign(result, { [field]: keep(previous[field], next[field]) })
  return result
}

// A changed exchange replaces its messages as a unit. Keep the order of
// surviving rows and drop pause markers removed by resume. The first read,
// a worker restart or a stale cursor always returns a complete snapshot.
export function mergeSnapshot(
  previous: Snapshot | undefined,
  next: Snapshot & { delta?: boolean },
): Snapshot {
  // An older host or an incomplete probe can omit an account entirely.
  // Keep local tools available and fail closed for every omitted provider.
  if (models.some((id) => !next.providers?.[id])) {
    const providers = { ...next.providers }
    for (const id of models) providers[id] ??= { ready: false, reason: 'Account status unavailable.' }
    next = { ...next, providers }
  }
  next = settle(previous, next)
  // RGOS stores both halves of a private exchange in the recipient’s
  // chat. Use the worker's explicit routing, never an @ in ordinary text.
  const direct = new Set(next.threads.filter((thread) => !thread.group).map((thread) => thread.id))
  if (next.messages.some((m) => !m.between && (m.handoffTo || m.handoffFrom))) {
    next = { ...next, messages: next.messages.map((m): Message => {
      if (!m.botId || m.between || !direct.has(m.threadId)) return m
      if (m.handoffTo) return { ...m, between: [m.botId, m.handoffTo] }
      if (m.handoffFrom) return { ...m, between: [m.handoffFrom, m.botId] }
      return m
    }) }
  }
  if (!next.delta) return next
  if (!previous) throw Error('Missing initial conversation state.')
  if (!next.skills && previous.skills) next = { ...next, skills: previous.skills }
  if (!next.runs.length && !next.messages.length)
    return { ...next, runs: previous.runs, messages: previous.messages }
  const changed = new Set(next.runs.map((run) => run.id))
  const keep = new Set(next.messages.map((message) => message.id))
  const messages = new Map(
    previous.messages.filter((m) => !changed.has(m.runId) || keep.has(m.id)).map((m) => [m.id, m]),
  )
  const runs = new Map(previous.runs.map((run) => [run.id, run]))
  for (const run of next.runs) runs.set(run.id, run)
  for (const message of next.messages) messages.set(message.id, message)
  return { ...next, runs: [...runs.values()], messages: [...messages.values()] }
}

// Any events arriving during a request get one trailing read, including
// events during that read. Waiters must see updates that follow their action.
export function coalesce(read: () => Promise<void>) {
  let running: Promise<void> | undefined
  let dirty = false
  async function drain() {
    try {
      do {
        dirty = false
        await read()
      } while (dirty)
    } finally {
      running = undefined
    }
  }
  return () => {
    dirty = true
    return (running ??= drain())
  }
}
