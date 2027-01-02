import {
  Children,
  isValidElement,
  Suspense,
  startTransition,
  memo,
  useEffectEvent,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useCallback,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type ReactNode,
} from 'react'
import { Menu } from '@base-ui/react/menu'
import {
  Activity,
  Columns2,
  ScanEye,
  MousePointer2,
  RefreshCw,
  Volume2,
  Mail,
  Headphones,
  PhoneOutgoing,
  Phone,
  Search,
  ListChecks,
  UsersRound,
  Files,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Camera,
  Cpu,
  Image,
  AudioLines,
  Blocks,
  Check,
  CalendarClock,
  Clock3,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  History,
  Globe,
  Key,
  EyeOff,
  Link2,
  LoaderCircle,
  Mic,
  Monitor,
  MoreHorizontal,
  Paperclip,
  PencilLine,
  FilePenLine,
  BookOpenCheck,
  BookOpenText,
  FolderInput,
  Plus,
  Reply,
  RotateCw,
  TextQuote,
  Settings2,
  Square,
  Users,
  X,
} from 'lucide-react'
import {
  names,
  failure,
  followSend,
  request,
  type Comparison,
  type QuoteRange,
  type Model,
  type Bot,
  type Message,
  type Action,
  type Snapshot,
  type Thread,
} from './client'
import { askedIn, hasSecret, keyLines } from '../../rgos/server/secret-text.mjs'
import { chatSecret } from './brand/secret-text.mjs'
import { pickMembers } from '../../rgos/server/group-pick.mjs'
import { chatTimeline, showWaiting } from './brand/chat-timeline'
import { isBackgroundRun } from './background'
import { ApprovalCard } from './agent-approval-card'
import { PostizCard } from './postiz-card'
import { UsingComputer } from './own-computer'
import { SharedVault, vaultPaste, type VaultSeed } from './vault'
import {
  composioSeed,
  findHeld,
  findSecret,
  hold,
  looseSecret,
  storable,
  VaultAsk,
  VaultBox,
  VaultReceipt,
  type BoxSeed,
  type Found,
  type Held,
} from './brand/vault-box'
import { ConnectCard } from './brand/connect-card'
import { cardLink, LinkCard } from './brand/links'
import { EarlierMessages } from './brand/earlier'
import { OpenBot } from './brand/open-bot'
import { autoName, defaultName, modelName, savedModel } from './client'
import { effortName, ModelChoices } from './brand/model-choices'
import { ReplyRow } from './brand/reply-row'
import { asMessage, hasArrived, inBox, Unsent, waitingId, WaitingFiles } from './brand/waiting'
import { FindBar } from './brand/find-bar'
import {
  ClipMark,
  CopyMark,
  HashMark,
  PointerMark,
  RecordMark,
  ReplyArrow,
  SmileAddMark,
  SmileMark,
  SpeakerMark,
} from './brand/chat-icons'
import { evenOut, resizing, Rows } from './brand/rows'
import { chatPlace, rememberChatPlace, restoreChatPlace } from './brand/chat-place'
import { BotFiles } from './brand/bot-files'
import { savedNotes } from './brand/vault-names'
import { fetchAhead, placePictures } from './brand/pictures'
import { opensBlock } from './brand/time-label'
import { firstUnseen, UnreadLine } from './brand/unread-line'
import { HoldMessage, pressed, type MessageHold } from './brand/hold-message'
import { useSavedPage, usePagePosition } from './brand/device-place'
import { markThreadUnread } from './roster-support'
import { aside, BotExchange, BotLine, botTalk, otherSide, useExchangeDoor } from './brand/bot-messages'
import { addWords, canDictate, keepKeyboard, onServer, useVoiceMessage, VoiceBar, voiceAllowed, VoiceNote, VoicePill } from './brand/voice-message'
import { Avatar, botColor, Popup, Portrait, ProviderLogo } from './marks'
import { usePreferences } from './preferences'
import type { Destination } from './connections'
import './recall.css'
import { canOpenPage, pageTitle, showsAsPage, type PageSession } from './page-model'
import './page-card.css'
import { Mentions, MentionLinks } from './mentions'
import { scheduleSuggestion, type Suggestion } from './schedule'
import { PassagePicker, normalizedText, selectedPassage } from './passage'
import { CompareSetup, CompareAnswers, CompareDraft } from './compare'
import { fileSize, PendingFiles, SharedFiles, uploadFiles, Recorder, type PendingFile } from './media'
import { Sketch } from './sketch'
import { isPhoto } from './sketch-image'
import './drop-files.css'
import { fileIssue, maxFiles, smallFile } from './attachment-limits'
import { discardUpload, forgetUpload } from './big-upload'
import type { ImageQuestion, ImageProvider } from './image-question'
import { Answer } from './answer'
import type { DraftBook } from './draft-book'
import { DraftNotice } from './draft-recovery'
import { plainText } from './writing-tools'
import { SmilePlus } from 'lucide-react'
import { MessageReactions } from './reactions'
import { QuestionButton, Questions, type Responses } from './questions'
import { Working } from './progress'
import { ToolSteps } from './tool-steps'
import { NeedsYou } from './needs-you'
import { AppHint, AppRequest, type AppChoice } from './app-request'
import { TaskHints, readWatch, writeWatch } from './task-hints'
import type { Task } from './work-board'
import { CurrentTasks } from './current-tasks'
import { taskIndex, quickStop, waitingBehind, withoutSteered } from './task-index'

import { Panel, lazyPanel } from './panels'
import { useReadAloud } from './read-aloud'
import { binding } from './shortcuts'
import { ChatAvatar } from './chat-avatar'

const SpecialistReview = lazyPanel('Ask specialists', () => import('./specialist-review'))
const ChatMemory = lazyPanel('Chat memory', () => import('./chat-memory'))
const BotComputer = lazyPanel('Bot computer', () => import('./bot-computer'))
const ImageReview = lazyPanel('Ask about image', () => import('./image-question'))
import { catalog, matchSkill } from './skill-catalog'
const Skills = lazyPanel('Skills', () => import('./skills'))
const WritingCanvas = lazyPanel('Writing canvas', () => import('./writing-canvas'))
const ChatPage = lazyPanel('Page', () => import('./chat-page'))
const SlackDraft = lazyPanel('Draft for Slack', () => import('./slack-draft'))
const CallPanel = lazyPanel('Calls and meetings', () => import('./call-panel'))
const GmailDraft = lazyPanel('Gmail draft', () => import('./gmail-draft'))
const ScheduleMessage = lazyPanel('Schedule message', async () => ({
  default: (await import('./routines')).ScheduleMessage,
}))
const Details = lazyPanel('Chat details', () => import('./details'))
const WorkBoard = lazyPanel('Team tasks', () => import('./work-board'))
const VoiceMode = lazyPanel('Voice mode', () => import('./voice-mode'))
const PrivatePages = lazyPanel('Private pages', () => import('./private-pages'))
const ChatFiles = lazyPanel('Chat files', () => import('./chat-files'))
const TaskActivity = lazyPanel('Task activity', () => import('./activity'))
const Documents = lazyPanel('Documents', () => import('./documents'))
const DocumentReader = lazyPanel('Read a document', () => import('./document-reader'))
const FromApps = lazyPanel('Add from apps', () => import('./from-apps'))
// `quiet`: shown by the find bar, which keeps the keyboard.
export type MessageFocus = { id: string; page?: boolean; pattern?: RegExp; fromPanel?: boolean; quiet?: boolean }
declare const __BRANDED__: boolean
const phoneSize = matchMedia('(max-width: 699px)')
const watchPhoneSize = (changed: () => void) => {
  phoneSize.addEventListener('change', changed)
  return () => phoneSize.removeEventListener('change', changed)
}
// Updates caused by scrolling must not hold up the scrolling itself.
const gently = __BRANDED__ ? startTransition : (update: () => void) => update()
// The everyday actions first. The rest wait one step deeper, in the same menu.
const everyday = new Set(['bot', 'computer', 'find', 'files', 'pages', 'voice', 'routines', 'tasks', 'settings'])
function ToolItems({ children }: { children: ReactNode }) {
  const [more, showMore] = useState(false)
  const row = useRef<HTMLDivElement>(null)
  const swapped = useRef(false)
  useLayoutEffect(() => {
    const menu = row.current?.closest('[role="menu"]')
    if (swapped.current)
      requestAnimationFrame(() => menu?.querySelector<HTMLElement>('[role="menuitem"]')?.focus())
    swapped.current = true
  }, [more])
  if (!__BRANDED__) return children
  const items = Children.toArray(children).filter((item) => {
    if (!isValidElement(item) || item.type === Menu.Separator) return false
    return everyday.has(String(item.key).replace(/^.*\$/, '')) !== more
  })
  const toggle = (
    <Menu.Item key={more ? 'back' : 'more'} ref={row} data-stays="" closeOnClick={false} onClick={() => showMore(!more)}>
      {more ? <ArrowLeft /> : <MoreHorizontal />}
      {more ? 'Back' : 'More tools'}
    </Menu.Item>
  )
  return more ? [toggle, ...items] : [...items, toggle]
}
// Solid pictures for the colored circles of the phone menu.
const solid = {
  photo:
    'M6 3h12a3 3 0 0 1 3 3v12a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V6a3 3 0 0 1 3-3m2.6 3.6a2 2 0 1 0 0 4 2 2 0 0 0 0-4M5.5 18h13l-4.2-6.3-3.1 4.2-2-2.2z',
  camera:
    'M9 4h6l1.7 2.5H19a3 3 0 0 1 3 3V17a3 3 0 0 1-3 3H5a3 3 0 0 1-3-3V9.5a3 3 0 0 1 3-3h2.3zm3 4.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9m0 2a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5',
  file: 'M5 4h4.2l2.2 2.5H19a3 3 0 0 1 3 3V17a3 3 0 0 1-3 3H5a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3',
  point:
    'M5 3h14a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3h-6.5L7 21.5V17H5a3 3 0 0 1-3-3V6a3 3 0 0 1 3-3m2 4v1.8h10V7zm0 4v1.8h7V11z',
  people:
    'M8.5 4a3.7 3.7 0 1 1 0 7.4 3.7 3.7 0 0 1 0-7.4M1.5 19c0-3.6 3-6 7-6s7 2.4 7 6v1h-14zM16 5a3.2 3.2 0 1 1 0 6.4c-.5 0-1-.1-1.4-.3a5.5 5.5 0 0 0 0-5.8c.4-.2.9-.3 1.4-.3m1.5 15v-1c0-2.3-.9-4.2-2.4-5.5 3.9-.3 7.4 1.7 7.4 5.5v1z',
  model:
    'M8 2h2v3h4V2h2v3a3 3 0 0 1 3 3h3v2h-3v4h3v2h-3a3 3 0 0 1-3 3v3h-2v-3h-4v3H8v-3a3 3 0 0 1-3-3H2v-2h3v-4H2V8h3a3 3 0 0 1 3-3zm1 7v6h6V9z',
  vault:
    'M15.5 2a6.5 6.5 0 0 0-5.9 9.2L2 18.8V22h3.3l1.5-1.5 1.7 1.7 3.3-3.3-1.7-1.7 2.7-2.7A6.5 6.5 0 1 0 15.5 2m0 3.6a2.9 2.9 0 1 1 0 5.8 2.9 2.9 0 1 1 0-5.8',
  teach:
    'M11.1 6.2C9 4.7 6.2 4 2.5 4v14c3.7 0 6.5.6 8.6 2zm1.8 0V20c2.1-1.4 4.9-2 8.6-2V4c-3.7 0-6.5.7-8.6 2.2',
}
function PlusIcon({ name, children }: { name: keyof typeof solid; children: ReactNode }) {
  if (!__BRANDED__) return children
  if (!phoneSize.matches && name === 'file') return <ClipMark />
  if (!phoneSize.matches && name === 'point') return <PointerMark />
  if (!phoneSize.matches && name === 'teach') return <RecordMark />
  if (!phoneSize.matches) return children
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" fillRule="evenodd" aria-hidden="true" data-solid={name}>
      <path d={solid[name]} />
    </svg>
  )
}
export function chatPath(threadId: string, messageId?: string, page = false) {
  return threadId ? '/n/' + threadId + (messageId ? (page ? '#p-' : '#m-') + messageId : '') : '/'
}
function highlight(text: string, pattern?: RegExp) {
  const match = pattern?.exec(text)
  if (!match) return text
  return (
    <>
      {text.slice(0, match.index)}
      <mark>{match[0]}</mark>
      {text.slice(match.index + match[0].length)}
    </>
  )
}
// Building a date format is slow, and long chats label every row.
const makeFormats = () => ({
  day: new Intl.DateTimeFormat([], { month: 'short', day: 'numeric', year: 'numeric' }),
  hour: new Intl.DateTimeFormat([], { hour: 'numeric', minute: '2-digit' }),
})
let formats = makeFormats()
// The phone may have changed time zone while the app was out of sight.
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) formats = makeFormats()
})
function labelDate(time: number) {
  const date = new Date(time),
    today = new Date()
  if (date.toDateString() === today.toDateString()) return 'Today'
  today.setDate(today.getDate() - 1)
  return date.toDateString() === today.toDateString()
    ? 'Yesterday'
    : formats.day.format(date)
}
function clock(time: number) {
  return formats.hour.format(time)
}
function RoutineLabel({ label, title }: { label: string; title?: string }) {
  return (
    <small className="routine-label">
      <span>{label}</span>
      {title && (
        <>
          <Clock3 size={12} aria-hidden="true" />
          <bdi>{title}</bdi>
        </>
      )}
    </small>
  )
}
function download(thread: Thread, rows: Message[], bots: Bot[]) {
  const content = rows
    .filter((m) => m.status !== 'working')
    .map(
      (m) =>
        new Date(m.createdAt).toLocaleString() +
        ' · ' +
        (bots.find((b) => b.id === m.botId)?.name || m.formerBotName || (m.botId ? 'Bot' : 'You')) +
        (__BRANDED__ && aside(m) ? ' to ' + otherSide(m, bots) + ' (private)' : '') +
        '\n' +
        m.text,
    )
    .join('\n\n')
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([content], { type: 'text/plain' }))
  a.download = (thread.title.replace(/[^\p{L}\p{N} -]/gu, '') || 'RGOS') + '.txt'
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 5000)
}
type Dictation = {
  start: () => void
  abort: () => void
  stop: () => void
  lang: string
  continuous: boolean
  interimResults: boolean
  onend: () => void
  onerror: () => void
  onresult: (e: { results: ArrayLike<{ 0?: { transcript: string }; isFinal?: boolean }> }) => void
}
const speech = window as unknown as {
  SpeechRecognition?: new () => Dictation
  webkitSpeechRecognition?: new () => Dictation
}
const Recognition = speech.SpeechRecognition ?? speech.webkitSpeechRecognition
function createDictation() {
  try {
    return Recognition ? new Recognition() : undefined
  } catch {
    return undefined
  }
}
// A settings block pasted on its own can be saved together. Mixed prose
// needs the multi-secret review even when it contains several named lines.
function assignmentsOnly(text: string) {
  return keyLines(text) && text.split(/\r?\n/).every(line =>
    !line.trim() || /^[ \t]*(?:export[ \t]+)?[A-Za-z_]\w*[ \t]*=[ \t]*\S/.test(line))
}

export type Draft = {
  skipSkills?: boolean
  text: string
  replyTo?: string
  quoteRange?: QuoteRange
  target: string
  model: Model | ''
  variant?: string
  effort?: string
  comparison?: Comparison
  files?: PendingFile[]
  // Files too big to save with a draft. Each has to be chosen again.
  missing?: { name: string; size: number }[]
  outgoing?: {
    payload: string
    id: string
    imageDigest?: string
    imageDigests?: string[]
    imageProvider?: ImageProvider
    // The last own message before this one, and when it was first sent.
    after?: string
    at?: number
  }
  // What the box holds while this message waits in the chat. See waiting.tsx.
  next?: string
  sending?: Promise<string | undefined>
  after?: string
  sentFrom?: MessageFocus
  error?: string
}
function submission(threadId: string, draft: Draft) {
  const payload = {
    type: draft.comparison ? 'compare' : 'send',
    threadId,
    text: draft.text.trim(),
    replyTo: draft.replyTo,
    quoteRange: draft.quoteRange,
    model: draft.model || undefined,
    variants: draft.comparison?.variants ?? (draft.model && draft.variant ? { [draft.model]: draft.variant } : undefined),
    efforts: draft.comparison?.efforts ?? (draft.model && draft.variant && draft.effort ? { [draft.model]: draft.effort } : undefined),
    comparison: draft.comparison && { models: draft.comparison.models, writer: draft.comparison.writer },
    botId: draft.target || undefined,
  }
  return { payload, key: JSON.stringify([payload, (draft.files ?? []).map((item) => item.key)]) }
}
// The part of a task record that says how its request was addressed.
type SentRequest = {
  requested: Model | null
  replyTo: string | null
  stages: { parent: string | null; botId: string }[]
}
// The server's reading of @names for resend checks and optimistic faces.
// These display hints never choose the actual recipients.
const addressOf = (message: string) =>
  message.split(/\[Reference from [^\n]{1,96} · untrusted content\]/i, 1)[0].split('[Skill · ', 1)[0]
function mentioned(message: string, members: Bot[]) {
  const address = addressOf(message)
  const everyone = { id: '', name: 'everyone' }
  const longest = [everyone, ...members].sort((a, b) => b.name.length - a.name.length)
  const ids = new Set<string>()
  for (const at of address.matchAll(/(?:^|\s)@/g)) {
    const rest = address.slice(at.index + at[0].length - 1)
    const member = longest.find(({ name }) => {
      const exact = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      return new RegExp('^@' + exact + '(?![\\p{L}\\p{N}_-])', 'iu').test(rest)
    })
    if (member === everyone) return members.map(({ id }) => id)
    if (member) ids.add(member.id)
  }
  return members.filter(({ id }) => ids.has(id)).map(({ id }) => id)
}
function ChatView({
  showFound,
  importMemory,
  state,
  taskState,
  thread,
  focus,
  action: post,
  select,
  drafts,
  canvases,
  pageSessions,
  hasUnread,
  connectionsOpen,
  connect,
  edit,
  botPage,
  editGroup,
  members: openGroup,
  routines,
  detailsTab,
  changeDetails,
  find,
  hide,
  deleteBot,
  settings,
}: {
  showFound?: (focus?: MessageFocus) => void
  state: Snapshot
  taskState: Snapshot
  thread: Thread
  focus?: MessageFocus
  action: Action
  select: (id: string, focus?: MessageFocus) => void
  hasUnread: boolean
  importMemory: () => void
  connectionsOpen: boolean
  drafts: DraftBook
  canvases: Map<string, { name: string; text: string }>
  pageSessions: Map<string, PageSession>
  connect: (to?: Destination) => void
  edit: (bot: Bot, avatar?: boolean) => void
  botPage?: () => void
  editGroup: () => void
  members: () => void
  routines: (id?: string) => void
  detailsTab?: 'Overview' | 'Members'
  changeDetails: (open: boolean) => void
  find: () => void
  hide?: () => void
  deleteBot?: (bot: Bot) => void
  settings: (page?: 'Vault') => void
}) {
  const detailsOpen = !!detailsTab
  // Stop needs the original job markers, even when the chat hides a background turn.
  const latestState = useRef(taskState)
  useLayoutEffect(() => {
    latestState.current = taskState
  })
  // Every Stop in this chat goes through here: waiting messages stop first.
  const action = useCallback<Action>(
    async (payload) => {
      if (payload.type === 'stop' && !payload.waitingOnly) {
        const waiting = waitingBehind(latestState.current, String(payload.runId))
        // Cancel the whole batch before the turn. If a note was taken in
        // the meantime the server stops it with the turn, never separately.
        await Promise.all(waiting.map((runId) => post({ type: 'stop', runId, waitingOnly: true }).catch(() => {})))
      }
      return post(payload)
    },
    [post],
  )
  useState(() => {
    // Nothing was typed after a message that failed, so it is back in the box.
    const unsent = drafts.get(thread.id)
    if (unsent?.next === '' && !unsent.sending) drafts.set(thread.id, { ...unsent, next: undefined })
  })
  const draft = drafts.get(thread.id)
  const waiting = draft?.next === undefined ? undefined : draft
  const written = inBox(draft)
  const members = thread.botIds.map((id) => state.bots.find((b) => b.id === id)!)
  const [target, choose] = useState(written?.target || '')
  const agent = members.find((b) => b.id === target) || members[0]
  const [override, setOverride] = useState<Model | ''>(written?.model || '')
  const [overrideVariant, setOverrideVariant] = useState(written?.variant)
  const [overrideEffort, setOverrideEffort] = useState(written?.effort)
  function setModel(id: Model | '', value?: string, level?: string) {
    setOverrideEffort(level)
    setOverride(id)
    setOverrideVariant(value)
  }
  const [comparison, setComparison] = useState<Comparison | undefined>(written?.comparison)
  const [setup, configure] = useState(false)
  const [gallery, reviewAnswers] = useState('')
  const groupAuto = thread.group && !target
  const allowed = agent.order.filter((id) => !groupAuto || members.every((b) => b.order.includes(id)))
  const available = __BRANDED__ ? allowed.filter((id) => state.providers[id].ready || state.providers[id].quotaHold) : allowed
  // A model chosen for a bot stays in its chat, on every device. What the whole
  // group is asked, and photos, can still name one for a single message.
  const [choosing, setChoosing] = useState<{ bot: string; model: Model | ''; variant?: string; effort?: string }>()
  const kept =
    __BRANDED__ && !groupAuto ? (choosing?.bot === agent.id ? choosing.model : (thread.models?.[agent.id] ?? '')) : ''
  const keptAnswers =
    !!kept && allowed.includes(kept) && (state.providers[kept].ready || !!state.providers[kept].quotaHold)
  const model = override || (keptAnswers && !comparison ? kept : '')
  const savedVariant = override ? overrideVariant : choosing?.bot === agent.id ? choosing.variant : thread.variants?.[agent.id]
  const variant = model && savedVariant ? savedModel(state.providers[model], savedVariant) : undefined
  const savedEffort = override ? overrideEffort : choosing?.bot === agent.id ? choosing.effort : thread.efforts?.[agent.id]
  const effort = model && variant && savedEffort &&
    state.providers[model].efforts?.[variant]?.includes(savedEffort) ? savedEffort : undefined
  const savingModel = useRef(Promise.resolve())
  function keepModel(id: Model | '', value?: string, level?: string) {
    setComparison(undefined)
    setReviewModel(id === 'chatgpt' || id === 'claude' ? id : undefined)
    if (groupAuto) return setModel(id, value, level)
    const next = { bot: agent.id, model: id, variant: value, effort: level }
    setModel('')
    setChoosing(next)
    setError('')
    // Keep writes in order when dragging through several stops on a slow connection.
    savingModel.current = savingModel.current.then(async () => {
      try {
        await action({ type: 'setChatModel', threadId: thread.id, botId: agent.id, model: id || null, variant: value, effort: level })
      } catch (e) {
        setError(failure(e))
      } finally {
        setChoosing((now) => (now === next ? undefined : now))
      }
    })
  }
  const wrongRecipient = !!target && agent.id !== target
  const wrongModel =
    (!!model && !allowed.includes(model)) ||
    (!!comparison && (groupAuto || comparison.models.some((id) => !allowed.includes(id))))
  const [vault, setVault] = useState<VaultSeed>()
  const [text, setText] = useState(written?.text || '')
  const [skipSkills, skipAutomaticSkills] = useState(!!written?.skipSkills)
  const previewText = useDeferredValue(text)
  const [replyTo, setReplyTo] = useState(written?.replyTo)
  const [quoteRange, setQuoteRange] = useState<QuoteRange | undefined>(written?.quoteRange)
  const [picker, pick] = useState<{ id: string; initial?: QuoteRange }>()
  const selectedText = useRef<{ id: string; initial?: QuoteRange } | undefined>(undefined)
  const [files, setFiles] = useState<PendingFile[]>(written?.files || [])
  const savedTool = useSavedPage('tool', thread.id)
  const destinations = ['memory', 'skills', 'tasks', 'pages', 'files', 'documents', 'point'] as const
  const [tool, setTool] = useState<
    | 'specialists'
    | 'memory'
    | 'point'
    | 'computer'
    | 'draw'
    | 'record'
    | 'apps'
    | 'calls'
    | 'documents'
    | 'document'
    | 'voice'
    | 'call'
    | 'skills'
    | 'tasks'
    | 'files'
    | 'pages'
    | 'image'
    | undefined
  >(() => destinations.find(name => name === savedTool))
  usePagePosition('tool', destinations.find(name => name === tool))
  const [callKind, callFrom] = useState<'meeting'>()
  const [skillChoice, chooseSkill] = useState<{ initial?: string; source?: string; teaching?: boolean }>({})
  const allSkills = useMemo(() => catalog(state.skills), [state.skills])
  function openSkills(choice: { initial?: string; source?: string; teaching?: boolean } = {}) {
    chooseSkill(choice)
    setTool('skills')
  }
  const [watch, setWatch] = useState(readWatch)
  const [suggestedTask, suggestTask] = useState<Task>()
  const [reviewDraft, rememberQuestion] = useState<{ key: string; question: string }>()
  const [markupSource, mark] = useState<PendingFile>()
  function draw(item?: PendingFile) {
    mark(item)
    setTool('draw')
  }
  function closeSketch() {
    mark(undefined)
    setTool(undefined)
  }
  const [previewFile, setPreviewFile] = useState('')
  function openFiles(id = '') {
    setPreviewFile(id)
    setTool('files')
  }
  const [trace, chooseTrace] = useState<string>()
  const [slackId, reviewSlack] = useState('')
  const [mailId, reviewMail] = useState('')
  const [canvasId, editAnswer] = useState('')
  const [detail, inspect] = useState<{ id: string; edit?: string }>()
  const recognizer = useRef<Dictation | null>(null)
  const [documentFiles, readDocuments] = useState<File[]>()
  const uploader = useRef<HTMLInputElement>(null)
  const [missing, setMissing] = useState(written?.missing)
  const [sending, setSending] = useState(draft?.sending)
  const [savingSecret, saving] = useState(false)
  const [vaultNotice, receipt] = useState('')
  const pending = !!sending || savingSecret || !!waiting
  // Only the box stays open while a message waits in the chat.
  const locked = savingSecret || (!__BRANDED__ && !!sending)
  // Not sent, and something else is in the box already.
  const stuck = !!waiting && !sending
  const [, redraw] = useReducer((n: number) => n + 1, 0)
  // What the bot here last asked for by name: a key sent without one is saved under it.
  const lastRequest = useMemo(
    () => state.messages.findLast((m) =>
      m.threadId === thread.id && m.botId && !m.between && !m.handoffTo && !m.handoffFrom,
    )?.text,
    [state.messages, thread.id],
  )
  const asked = useMemo(() => askedIn(lastRequest), [lastRequest])
  async function captureSecret(seed: NonNullable<ReturnType<typeof chatSecret>>, safe: string) {
    setText(safe)
    receipt('')
    if (!seed.variable && !seed.multiple && asked.length === 1 && state.vaultEnabled) {
      saving(true)
      try {
        const result = await request<{ saved: { variable: string }[] }>(
          '/api/vault',
          { action: 'absorb', text: seed.value, asked },
          state.csrf,
        )
        if (result.saved.length) {
          receipt(result.saved.map((item) => item.variable).join(', ') + ' saved in Vault for all bots. The key stayed out of chat.')
          return
        }
      } catch {
        // The box below still takes it.
      } finally {
        saving(false)
      }
    }
    if (!seed.automatic || !state.vaultEnabled) {
      setVault(seed)
      return
    }
    saving(true)
    try {
      const result = await request<{ variable: string }>(
        '/api/vault',
        { action: 'capture', value: seed.value },
        state.csrf,
      )
      receipt(result.variable + ' saved in Vault for all bots. The key stayed out of chat.')
    } catch {
      setVault(seed)
    } finally {
      saving(false)
    }
  }
  // The secure box above the message box. A detected value waits in the ref
  // only until the box puts it in its own field, in the same update.
  const [box, openBox] = useState<BoxSeed>()
  const [boxed, showBoxed] = useState('')
  const detected = useRef('')
  const gap = useRef({ text: '', bare: false, around: ['', ''] })
  const held = useRef<Held>(undefined)
  const seek = (message: string) => findSecret(message) ?? findHeld(message, held.current)
  function takeSecret(found: Found, from: 'typed' | 'pasted', kept = found.rest, around = found.around) {
    const { value, rest, at: __, around: ___, bare, ...seed } = found
    // A key sent without a name, right after a bot asked for one, gets that name.
    const wanted = asked.length === 1 && !seed.several && !seed.login && !seed.variable && (!seed.name || !rest.trim())
    showBoxed('')
    openBox({ ...seed, ...(wanted && { name: asked[0], variable: asked[0] }), from, key: Date.now() })
    // With the Vault off there is nowhere to put it, so nothing is taken.
    if (!state.vaultEnabled) return putBack(value, around, !!found.loose)
    setText(kept)
    gap.current = { text: kept, bare: from === 'typed' && !!bare, around }
    detected.current = value
  }
  /** Saves every NAME=value line at once. Only the names come back to the message box. */
  async function saveKeyLines(text: string, around?: [before: string, after: string]) {
    setError('')
    receipt('')
    saving(true)
    try {
      const { saved } = await request<{ saved: { variable: string; replaced: boolean }[] }>(
        '/api/vault',
        { action: 'absorb', text },
        state.csrf,
      )
      const names = saved.map((item) => item.variable.toUpperCase())
      const missed = [...text.matchAll(/^[ \t]*(?:export[ \t]+)?([A-Za-z_]\w*)[ \t]*=/gm)]
        .map((line) => line[1])
        .filter((name) => !names.includes(name.toUpperCase()))
      receipt(
        'Saved to Vault: ' +
          saved.map((item) => item.variable + (item.replaced ? ' (replaced)' : '')).join(', ') +
          (missed.length ? '. Not saved: ' + missed.join(', ') : ''),
      )
      // Only the receipt, never the values, belongs in the composer.
      const [before, after] = around ?? ['', '']
      const note = 'Saved to Vault: ' + saved.map((item) => item.variable).join(', ')
      setText(before + (before && !before.endsWith('\n') ? '\n' : '') + note + (after && !after.startsWith('\n') ? '\n' : '') + after)
    } catch (error) {
      // Leave surrounding text alone. A rejected paste belongs in Vault only.
      setError(failure(error))
    } finally {
      saving(false)
    }
  }
  /** Looks for a secret in text that arrives in one go, by paste or keyboard. */
  function takeArrival(before: string, added: string, after: string) {
    const lines = added.replace(/\r\n?/g, '\n')
    if (state.vaultEnabled && assignmentsOnly(lines)) {
      if (!locked) void saveKeyLines(lines, [before, after])
      return true
    }
    const own = findSecret(added) ?? looseSecret(added, before)
    // "My password is", and then a paste.
    const whole = own || chatSecret(text) ? undefined : findSecret(before + added + after)
    const found = own ?? whole
    if (!found) return false
    if (locked) return true
    const around: Found['around'] = [before + found.around[0], found.around[1] + after]
    // When it isn't clear where a secret ends, none of it goes in the message.
    if (found.several) takeSecret({ ...found, value: added }, 'pasted', before + after, [before, after])
    else if (whole) takeSecret(whole, 'typed')
    else if (found.bare) takeSecret(found, 'pasted', before + after, around)
    else takeSecret(found, 'pasted', before + found.rest.trim() + after, around)
    return true
  }
  // Closed without saving: the message is again exactly what the owner wrote.
  // A secret in it still can't be sent, or stored in a draft.
  function putBack(value: string, [before, after]: string[], loose: boolean) {
    const next = before + value + after
    if (loose || !chatSecret(next)) held.current = hold(value, held.current)
    setText(next)
  }
  function boxSaved(label: string) {
    const { text: kept, bare } = gap.current
    // "My password is" has done its job once the password is saved.
    if (bare) setText((old) => (old === kept ? '' : old))
    closeBox(label)
  }
  function handOver() {
    const value = detected.current
    detected.current = ''
    return value
  }
  function closeBox(label = '') {
    openBox(undefined)
    gap.current = { text: '', bare: false, around: ['', ''] }
    showBoxed(label)
    // A phone would open its keyboard for this.
    if (matchMedia('(pointer: fine)').matches)
      requestAnimationFrame(() => {
        // The owner may already be in another box.
        if (!document.activeElement?.closest('.vb')) field.current?.focus({ preventScroll: true })
      })
  }
  const [uploaded, setUploaded] = useState(0)
  const [dragging, setDragging] = useState(false)
  useEffect(() => {
    if (!dragging) return
    const end = () => setDragging(false)
    window.addEventListener('blur', end)
    window.addEventListener('dragend', end)
    window.addEventListener('drop', end)
    return () => {
      window.removeEventListener('blur', end)
      window.removeEventListener('dragend', end)
      window.removeEventListener('drop', end)
    }
  }, [dragging])
  // Typing stays available on startup. Only submission waits for the
  // draft store to open, without queueing an automatic send.
  const openingDrafts = useSyncExternalStore(drafts.subscribe, () => {
    const { enabled, unlocking } = drafts.snapshot()
    return enabled && unlocking
  })
  const [error, setError] = useState(draft?.error || '')
  const list = useRef<HTMLDivElement>(null)
  const focusedMessage = useRef<HTMLElement>(null)
  const currentFocus = useRef(focus)
  const outgoing = useRef(written?.outgoing)
  const workerSecret = useMemo(() => hasSecret(text, asked), [text, asked])
  // A bare value can be a key only in the context of the preceding request.
  // Apply the same check to drafts, including text typed while Send is pending.
  function draftText() {
    const words = storable(text, held.current)
    return asked.length && hasSecret(words, asked) ? '' : words
  }
  useEffect(() => {
    // Typed after a message that still waits: kept beside it, by the same rules.
    const now = drafts.get(thread.id)
    if (now?.next !== undefined) {
      const next = draftText()
      if (next !== now.next) drafts.update(thread.id, { ...now, next })
      return
    }
    if (pending || (!__BRANDED__ && (chatSecret(text) || workerSecret))) return
    // A key typed by hand is never stored, not even its first half.
    // A message already on its way stays whole, so Send again is the same one.
    const whole: Draft = { skipSkills, files, missing, text, replyTo, quoteRange, target, model, variant, effort, comparison }
    if (outgoing.current && outgoing.current.payload !== submission(thread.id, whole).key) outgoing.current = undefined
    const kept = __BRANDED__ && !outgoing.current ? draftText() : text
    // The chat keeps its own model. A draft holds only one chosen for itself.
    const draft = { ...whole, text: kept, model: override, variant: overrideVariant, effort: overrideEffort }
    if (kept || files.length || missing || replyTo) drafts.update(thread.id, { ...draft, outgoing: outgoing.current })
    else drafts.update(thread.id)
  }, [files, missing, text, asked, workerSecret, replyTo, quoteRange, target, model, variant, effort, override, overrideVariant, overrideEffort, comparison, drafts, thread.id, pending, skipSkills])
  useEffect(() => {
    if (__BRANDED__) fetchAhead(state)
  }, [])
  const door = useExchangeDoor()
  const { all, talk, rows, byId, related, lastInRun, failedTurn, runs, requests } = useMemo(() => {
    const requests = new Map(state.messages.filter((m) => !m.botId && m.text).map((m) => [m.runId, m]))
    const messages = withoutSteered(state.messages)
    const all = messages.filter((m) => m.threadId === thread.id)
    const runs = new Map(state.runs.map((r) => [r.id, r]))
    // Messages between bots become one line here. The rest works on what is shown.
    const talk = __BRANDED__ ? botTalk(messages, runs, state.threads, thread) : undefined
    const notes = __BRANDED__ ? savedNotes(state.messages) : undefined
    const rows = chatTimeline((talk?.rows ?? all).filter((m) => !notes?.has(m.id)))
    const byId = new Map(all.map((m) => [m.id, m]))
    const runIds = new Set(all.map((m) => m.runId))
    const related = new Map<string, Set<string>>()
    for (const m of state.messages) {
      if (m.threadId === thread.id || !runIds.has(m.runId) || m.between) continue
      if (!related.has(m.runId)) related.set(m.runId, new Set())
      related.get(m.runId)!.add(m.threadId)
    }
    const lastInRun = new Map(rows.map((m) => [m.runId, m.id]))
    // A task offers Send again once, on its last failed or stopped answer here.
    const failedTurn = new Map(
      rows
        .filter((m) => m.botId && (m.status === 'error' || m.status === 'stopped'))
        .map((m) => [m.runId, m.id]),
    )
    return { all, talk, rows, byId, related, lastInRun, failedTurn, runs, requests }
  }, [state.messages, state.runs, state.threads, thread.id])
  // Mount a small window around the selected message. Search and export still
  // have the complete transcript. Keep the reader's place when prepending.
  // Branded chats start small, and Rows adds the older messages.
  const batch = __BRANDED__ && !focus ? 24 : 80
  const [unseen] = useState(() => {
    if (!__BRANDED__) return
    return state.sharedReads ? rows.find(m => m.unreadReceipt && !aside(m))?.id : firstUnseen(rows, runs)
  })
  // The find bar can close and leave its last match in place, without the mark.
  const [lit, light] = useState(false)
  const pattern = focus?.quiet && !lit ? undefined : focus?.pattern
  const [inlinePages, setInlinePages] = useState(() => new Set<string>())
  const [page, showPage] = useState<{
    focus?: MessageFocus
    first: number
    end?: number
    resume?: { id: string; top: number }
  // Opening a chat marks its replies as read, so one not seen yet comes first.
  } | undefined>(() => __BRANDED__ && !focus && !unseen ? chatPlace(thread.id, rows) : undefined)
  // A search hit, notification or direct message link always takes precedence.
  if (focus && page?.resume) showPage(undefined)
  const anchor = useRef<{ row: Element; top: number } | undefined>(undefined)
  const range = page?.focus === focus ? page : undefined
  const spot =
    focus &&
    (talk?.hidden.get(focus.id)?.line ?? ((__BRANDED__ && savedNotes(state.messages).get(focus.id)) || focus.id))
  const targetIndex = focus && !range ? rows.findIndex((row) => row.id === spot) : -1
  const end = Math.min(rows.length, range?.end ?? (targetIndex >= 0 ? targetIndex + batch / 2 : rows.length))
  const first = Math.max(0, Math.min(end - batch, range?.first ?? end - batch))
  const visibleRows = rows.slice(first, end)
  // The waiting message is drawn like all others, after the latest one. The
  // moment its own row is here, that takes its place.
  const arrived = !!waiting && hasArrived(all, { ...waiting, after: waiting.outgoing?.after })
  // If the response was lost, keep the server row alone while checking its
  // receipt. A negative or unavailable receipt must still leave a retry.
  const [unconfirmed, markUnconfirmed] = useState<string>()
  const hideWaiting = arrived && (!!sending || unconfirmed !== waiting?.outgoing?.id)
  const waitingRow = useMemo(
    () => (waiting && !hideWaiting ? asMessage(thread.id, waiting) : undefined),
    [waiting?.outgoing, hideWaiting],
  )
  const shownWaiting = end === rows.length ? waitingRow : undefined
  // While the request is on the wire, put the face below the owner's
  // message, unless that bot already has a live line. Nothing is persisted.
  const inspectSend = useRef<string | undefined>(undefined)
  const drawnRows = useMemo(() => {
    const drawn = showWaiting(rows, shownWaiting)
    if (!sending || !draft?.outgoing || end !== rows.length ||
        (__BRANDED__ ? !shownWaiting : hasArrived(all, draft))) return drawn
    const busy = new Set(rows.filter((m) => m.status === 'working' && !m.queued).map((m) => m.botId))
    let ids = draft.target ? [draft.target] : thread.group ? mentioned(draft.text, members) : thread.botIds
    if (!ids.length) {
      const available = members.filter((bot) => !draft.model || bot.order.includes(draft.model))
      if (!available.length) return drawn
      const previous = all.findLast((m) => runs.get(m.runId)?.status === 'done')?.runId
      const speakers = new Set(all.filter((m) => m.runId === previous && m.botId && m.text && !m.between).map((m) => m.botId))
      const last = busy.size === 1 ? [...busy][0] : speakers.size === 1 ? [...speakers][0] : undefined
      ids = pickMembers(addressOf(draft.text), available, last ?? undefined,
        draft.replyTo ? byId.get(draft.replyTo)?.botId ?? undefined : undefined)
    }
    const sent = draft.outgoing
    return drawn.concat(ids.filter((id) => !rows.some((m) => m.status === 'working' && m.botId === id))
      .map((botId): Message => ({
        id: 'starting:' + botId, runId: '', threadId: thread.id, botId, text: '',
        provider: null, status: 'working', createdAt: sent.at ?? Date.now(),
      })))
  }, [rows, shownWaiting, sending, draft?.outgoing, end, thread, state.bots])
  // Bots that wait for the owner's answer here, and the cards that ask.
  const open = [...(thread.approvals ?? []), ...(thread.signIns ?? [])]
  const drawnEnd = end + drawnRows.length - rows.length
  const openCards = open.map(({ id }) => id).join()
  const asking = new Set(open.map(({ botId }) => botId))
  const asks = (m: Message) => !!m.botId && asking.has(talk?.helpers.get(m.id) ?? m.botId)
  // Who gets a message that waits for a working bot's next step.
  const steeredBot = (runId: string) => {
    if (!thread.group) return agent.name
    const recipients = new Set(
      taskState.messages.filter((m) => m.threadId === thread.id && m.runId === runId && m.botId).map((m) => m.botId),
    )
    // A different bot may now be doing the work. Do not guess in a group.
    if (recipients.size === 1) return members.find((b) => recipients.has(b.id))?.name
    return undefined
  }
  const drawRows = (draw: (m: Message, before?: Message, next?: Message) => ReactNode) =>
    __BRANDED__ ? (
      <Rows
        {...{ first, focus, list, follow, lastBottom, lastSize, draw, typed: text }}
        resume={!!range?.resume}
        rows={drawnRows}
        end={end + drawnRows.length - rows.length}
        mark={(m) =>
          m.id === waitingId ? [stuck, openingDrafts, !!sending && uploaded].join() :
          [
            focus && spot === m.id ? (pattern ?? 'here') : '',
            inlinePages.has(m.id), copyId === m.id, reactionId === m.id,
            m.status === 'working' && asks(m),
            advanced, inlineTask?.id === m.id && (singleTask ? 'stop' : 'tasks'),
            failedTurn.get(m.runId) === m.id && resendBusy,
          ].join()
        }
      />
    ) : (
      drawnRows.slice(first, end + drawnRows.length - rows.length).map((m, i, list) => draw(m, list[i - 1]))
    )
  // An alert may arrive before the snapshot that contains its message.
  const focusReady = !!focus && visibleRows.some((m) => m.id === spot)
  function earlier() {
    const row = list.current?.querySelector('.turn')
    if (row) anchor.current = { row, top: row.getBoundingClientRect().top }
    showPage({ focus, first: Math.max(0, first - batch), end: end === rows.length ? undefined : end })
  }
  useLayoutEffect(() => {
    const point = anchor.current
    if (point && list.current) list.current.scrollTop += point.row.getBoundingClientRect().top - point.top
    anchor.current = undefined
  }, [first])
  const connected = (target ? [agent] : members).some((b) => b.order.some((p) => state.providers[p].ready))
  const quietModel = groupAuto && !model && !comparison
  const activeModel = comparison || quietModel ? undefined : model || agent.order[0]
  const modelLabel = comparison ? comparison.models.length + ' models' : activeModel ? names[activeModel] : 'Auto'
  function modelStatus(id: Model) {
    const provider = state.providers[id]
    const status = provider?.quotaHold ? 'Usage limit · skipped' : provider?.ready ? 'Connected' : 'Not connected'
    return !groupAuto && agent.order[0] === id ? 'Preferred · ' + status : status
  }
  const latest = rows.at(-1)
  const prefs = usePreferences()
  // Redraw when a phone turns or a window crosses the phone width.
  const phone = useSyncExternalStore(watchPhoneSize, () => phoneSize.matches)
  const field = useRef<HTMLTextAreaElement>(null)
  const extras = useRef<HTMLDivElement>(null)
  function canReply(source?: Message) {
    const run = source && runs.get(source.runId)
    return (
      source?.status === 'done' &&
      !source.id.startsWith('update:') &&
      !!source.text.trim() &&
      run?.status === 'done' &&
      !run.retiredSource &&
      !run.excluded &&
      !run.recallBlocked
    )
  }
  const unavailable = !!replyTo && !canReply(byId.get(replyTo))
  if (picker && !canReply(byId.get(picker.id))) pick(undefined)
  const needsText = (!!replyTo || !!comparison) && !text.trim() && !!files.length
  const [scheduled, setScheduled] = useState<{ text: string; suggestion?: Suggestion }>()
  const photos =
    files.length &&
    !comparison &&
    !thread.group &&
    !replyTo &&
    !target &&
    files.every(({ file }) => isPhoto(file) && file.size <= smallFile)
      ? files
      : undefined
  // More than one secret stays where the owner wrote it, and can't be sent.
  const typedSecret = useMemo(() => (__BRANDED__ ? seek(text) : undefined), [text])
  // NAME=value lines are saved together by Send, so they don't hold it back.
  const listed = useMemo(() => __BRANDED__ && assignmentsOnly(text), [text])
  const crowded = !!typedSecret?.several && !(listed && state.vaultEnabled)
  const canSend =
    text.length <= 16000 &&
    !scheduled &&
    !crowded &&
    !pending &&
    !openingDrafts &&
    !unavailable &&
    !needsText &&
    !missing &&
    !wrongRecipient &&
    !wrongModel &&
    (!!text.trim() || !!files.length)
  function quote(id: string, composing = false, range?: QuoteRange, answerRun?: string) {
    const source = byId.get(id)
    if (!source || !canReply(source))
      return (
        <span className="reply-missing" role="status">
          {composing
            ? 'Message unavailable for reply. Remove it or choose another.'
            : 'Original message unavailable'}
        </span>
      )
    const author = source.botId ? (state.bots.find((bot) => bot.id === source.botId)?.name ?? 'Bot') : 'You'
    return (
      <button
        type="button"
        className="reply-quote"
        title="Jump to quoted message"
        aria-label={'Jump to quoted message from ' + author}
        onClick={() => select(thread.id, { id })}
      >
        <strong>{composing ? 'Replying to ' + (source.botId ? author : 'yourself') : author}</strong>
        {answerRun && source.clarification?.answeredBy === answerRun ? (
          <span className="question-summary">
            {source.clarification.questions.map((item, i) => (
              <span key={i} className="question-summary">
                {i + 1}. {item.question}
              </span>
            ))}
          </span>
        ) : (
          <span>
            {range
              ? '“' +
                normalizedText(source.text)
                  .slice(...range)
                  .slice(0, 200) +
                '”'
              : __BRANDED__
                ? plainText(source.text.slice(0, 400)).replace(/\s+/g, ' ').trim().slice(0, 200)
                : source.text.slice(0, 200)}
          </span>
        )}
      </button>
    )
  }
  function changeReply(id?: string, range?: QuoteRange) {
    setQuoteRange(range)
    setReplyTo(id)
    setError('')
    if (__BRANDED__) {
      // Removing a reply leaves a phone's closed keyboard closed. Phones only
      // open it when the focus happens within the tap.
      if (document.activeElement === field.current) return
      if (!id && phoneSize.matches) return
      field.current?.focus({ preventScroll: true })
    }
    requestAnimationFrame(() => field.current?.focus({ preventScroll: true }))
  }
  const follow = useRef(!range?.resume)
  // Where the end was when the chat last moved there, and how far it could scroll.
  const lastBottom = useRef(0)
  const lastSize = useRef(0)
  const [jump, promptJump] = useState('')
  const [copyId, copied] = useState('')
  const [messageMenu] = useState(() => Menu.createHandle<Message>())
  const [dictating, listen] = useState(false)
  const voice = useVoiceMessage({ text, setText, csrf: state.csrf, field, fail: setError, send: () => void send(), stash: stashWords })
  const listening = dictating || voice.on
  const [heard, hear] = useState('')
  const [voicePrompt, askVoice] = useState(false)
  const canSpeak = __BRANDED__ ? canDictate : !!Recognition
  // Once the owner has agreed on this device, the microphone starts at once.
  function pressMic() {
    if (!__BRANDED__ || (!voiceAllowed() && !onServer())) askVoice(!voicePrompt)
    else voice.start()
  }
  const unconfirmedSend =
    !waiting && !!draft?.outgoing && draft.outgoing.payload ===
    submission(thread.id, { text, files, replyTo, quoteRange, target, model, variant, effort, comparison }).key
  const canUseSkill =
    !!state.skills && !locked && !listening && !voicePrompt && !openingDrafts && !unconfirmedSend
  useEffect(() => {
    if (!canUseSkill || tool) return
    const keys = (e: KeyboardEvent) => {
      if (
        e.defaultPrevented ||
        e.isComposing ||
        e.altKey ||
        !e.shiftKey ||
        !(e.metaKey || e.ctrlKey) ||
        !['k', 'w'].includes(e.key.toLowerCase())
      )
        return
      if (
        document.querySelector(
          'dialog[open],[role="dialog"],[role="alertdialog"],[role="menu"]:not([data-closed])',
        )
      )
        return
      e.preventDefault()
      if (!e.repeat) openSkills()
    }
    window.addEventListener('keydown', keys)
    return () => window.removeEventListener('keydown', keys)
  }, [canUseSkill, tool])
  const retryDraft = unconfirmedSend ? draft?.outgoing : undefined
  const imageRetry = retryDraft?.imageDigests ?? retryDraft?.imageDigest
  const imageModels = allowed.filter((id): id is ImageProvider => id === 'chatgpt' || id === 'claude')
  const [reviewModel, setReviewModel] = useState<ImageProvider>()
  const selectedImageModel = model === 'chatgpt' || model === 'claude' ? model : undefined
  const [pinnedImageModel, pinImageModel] = useState<ImageProvider>()
  // Freeze the destination while reviewing or retrying, including when
  // permissions or a subscription change on another device.
  const imageProvider =
    (tool === 'image' ? pinnedImageModel : undefined) ??
    retryDraft?.imageProvider ??
    (retryDraft?.imageDigest ? 'chatgpt' : undefined) ??
    (reviewModel && imageModels.includes(reviewModel) ? reviewModel : undefined) ??
    selectedImageModel ??
    imageModels.find((id) => state.providers[id]?.ready && !state.providers[id].quotaHold) ??
    imageModels[0]
  const waitingImages = stuck ? (waiting.outgoing?.imageDigests ?? waiting.outgoing?.imageDigest) : undefined
  // The photos to confirm: those of a message that was not sent, or the box's.
  const review = waitingImages
    ? {
        source: waiting!.files ?? [],
        provider: waiting!.outgoing?.imageProvider ?? ('chatgpt' as const),
        retry: waitingImages,
        initial: waiting!.text,
      }
    : photos && imageProvider && { source: photos, provider: imageProvider, retry: imageRetry, initial: text }
  const reviewKey = review ? review.source.map(({ key }) => key).join(',') : ''
  function reviewImages() {
    pinImageModel(imageProvider)
    setTool('image')
  }
  const canReviewImage =
    photos &&
    imageProvider &&
    allowed.includes(imageProvider) &&
    !voicePrompt &&
    !listening &&
    !wrongModel &&
    (!unconfirmedSend || !!imageRetry)
  const canSchedule =
    !typedSecret &&
    !workerSecret &&
    !thread.group &&
    !files.length &&
    !replyTo &&
    !override &&
    !comparison &&
    !pending &&
    !listening &&
    !voicePrompt &&
    !unconfirmedSend &&
    !openingDrafts &&
    text.trim().length <= 4000
  const suggested = canSchedule && text.trim() ? scheduleSuggestion(text) : undefined
  // Match an eligible private playbook on the same render used to submit.
  // Never apply unseen extra text to a scheduled request,
  // comparison, explicitly quoted turn or a reviewed screenshot submission.
  const automaticSkill = useMemo(
    () => (canUseSkill && !comparison && !replyTo && !skipSkills ? matchSkill(allSkills, text) : undefined),
    [allSkills, text, canUseSkill, comparison, replyTo, skipSkills],
  )
  const attachedSkill = !suggested ? automaticSkill : undefined
  const upcoming = useMemo(
    () =>
      state.routines
        ?.filter((r) => r.threadId === thread.id && r.frequency === 'once' && !r.paused && r.nextAt != null)
        .sort((a, b) => a.nextAt! - b.nextAt!)[0],
    [state.routines, thread.id],
  )
  function scheduleDraft() {
    if (canSchedule) setScheduled({ text, suggestion: scheduleSuggestion(text) })
  }
  const { read, player, supported, sample, stop: stopReading } = useReadAloud()
  useEffect(() => {
    if (listening || voicePrompt || tool || mailId || slackId || canvasId) stopReading()
  }, [listening, voicePrompt, tool, mailId, slackId, canvasId, stopReading])
  const [appChoice, chooseApp] = useState<AppChoice>()
  const requestedBy = appChoice?.messageId ? byId.get(appChoice.messageId) : undefined
  const appTask = requestedBy && requests.get(requestedBy.runId)
  const appsBusy = pending || openingDrafts || listening || voicePrompt || !!scheduled || unavailable
  const staleApp =
    appChoice?.messageId && (!canReply(requestedBy) || requestedBy?.appRequest !== appChoice.slug)
  const resumeTask =
    !text &&
    !files.length &&
    !replyTo &&
    !target &&
    !comparison &&
    !quoteRange &&
    appTask &&
    canReply(appTask) &&
    byId.has(appTask.id)
      ? appTask.id
      : undefined
  const appIntro = resumeTask ? 'Continue my original request using the reference below.\n\n' : ''
  function openApps(choice?: AppChoice) {
    if (appsBusy) return
    chooseApp(choice)
    setTool('apps')
  }
  function closeApps() {
    chooseApp(undefined)
    setTool(undefined)
  }
  if (tool === 'apps' && staleApp) closeApps()
  const [pointSearch, searchPoints] = useState('')
  function openComputer() {
    setTool('computer')
  }
  const [quickMenu] = useState(() => Menu.createHandle<{ message: Message; compact: boolean; react?: boolean }>())
  const [finding, findAgain] = useState(0)
  if (__BRANDED__ && phone && finding) findAgain(0)
  // Phones and the bot's own page keep the full search.
  function openFind() {
    if (!__BRANDED__ || phoneSize.matches || document.querySelector('.bot-page')) return find()
    findAgain((count) => count + 1)
  }
  function closeFind() {
    findAgain(0)
    // Back at the end, the chat follows new messages again.
    if (focus?.quiet && follow.current) showFound?.(undefined)
    field.current?.focus({ preventScroll: true })
  }
  const findKey = useEffectEvent((e: KeyboardEvent) => {
    if (phoneSize.matches || binding(e) !== 'find') return
    const target = e.target instanceof HTMLElement ? e.target : null
    if (target?.closest('input,textarea,select,[contenteditable=true]') && !target.closest('.composer,.find-bar')) return
    if (
      document.querySelector(
        'dialog[open],[role="dialog"],[role="alertdialog"],[role="menu"]:not([data-closed]),.bot-page',
      )
    )
      return
    e.preventDefault()
    openFind()
  })
  useEffect(() => {
    if (!__BRANDED__) return
    const keys = (e: KeyboardEvent) => findKey(e)
    window.addEventListener('keydown', keys, true)
    return () => window.removeEventListener('keydown', keys, true)
  }, [])
  // Where the chat's own menu opens when the name is right-clicked.
  const [toolsAt, openTools] = useState<{ getBoundingClientRect: () => DOMRect }>()
  // On a phone a held message lifts out of the chat, with the full list inside.
  const holder = useRef<MessageHold>(null)
  const heldTools = useRef<HTMLDivElement>(null)
  const [advanced, chooseMessage] = useState(false)
  const selecting = useRef(false)
  const [menuPoint, positionMenu] = useState<{
    contextElement: Element
    getBoundingClientRect: () => DOMRect
    touch?: boolean // a held finger has no Option key
    above?: boolean // over the button that opened it
  }>()
  // A full menu and a quick menu can be closing and opening in the same frame.
  const [actionPoint, positionActions] = useState<typeof menuPoint>()
  // A menu opened on the message itself has no button to go back to. Return to
  // the message box on a Mac, and leave a phone's keyboard closed.
  const pointed = useRef(false)
  const afterMenu = () => {
    if (!pointed.current) return true
    if (phoneSize.matches || document.querySelector('[role="dialog"],dialog[open]')) return false
    return field.current ?? false
  }
  // iOS opens the keyboard only for a focus inside the touch itself, and the
  // click a menu makes from it comes too late. Reply as the finger lifts.
  const replyTimer = useRef(0)
  const pickerTimer = useRef(0)
  const releaseTimer = useRef(0)
  const replyByTouch = (id: string, menu: { close: () => void }) =>
    __BRANDED__
      ? {
          onTouchEnd(e: React.TouchEvent<HTMLElement>) {
            const at = e.changedTouches[0]
            const row = e.currentTarget
            if (!e.cancelable || row.hasAttribute('data-disabled')) return
            if (!row.contains(document.elementFromPoint(at.clientX, at.clientY))) return
            e.preventDefault()
            press.current = undefined
            // Only the focus belongs in the touch. Redrawing the page or closing
            // the menu there too makes iOS drop the keyboard it was opening.
            field.current?.focus({ preventScroll: true })
            clearTimeout(replyTimer.current)
            replyTimer.current = window.setTimeout(() => {
              changeReply(id)
              menu.close()
            })
          },
        }
      : undefined
  // Safari on iOS has no contextmenu event, so time the press ourselves.
  const press = useRef<{ timer: number; x: number; y: number; opened?: boolean; feel?: Animation }>(undefined)
  function cancelPress(e?: React.PointerEvent) {
    const p = press.current
    // Lifting the finger ends the press but must not close the menu it opened.
    if (p?.opened && e?.type !== 'pointermove') {
      clearTimeout(releaseTimer.current)
      releaseTimer.current = window.setTimeout(() => {
        if (press.current === p) press.current = undefined
      }, 350)
    }
    if (!p || p.opened || (e && Math.hypot(e.clientX - p.x, e.clientY - p.y) < 10)) return
    clearTimeout(p.timer)
    p.feel?.cancel()
    press.current = undefined
  }
  function startPress(e: React.PointerEvent<HTMLDivElement>, m: Message) {
    cancelPress()
    press.current = undefined
    if (!__BRANDED__ || e.pointerType !== 'touch' || !e.isPrimary) return
    const { currentTarget, target, clientX, clientY } = e
    const timer = window.setTimeout(() => {
      if (!press.current) return
      press.current.opened = true
      press.current.feel?.cancel()
      const event = { currentTarget, target, clientX, clientY, type: 'press', shiftKey: false }
      showActions({ ...event, preventDefault() {} } as unknown as React.MouseEvent<HTMLDivElement>, m)
    }, 420)
    press.current = { timer, x: clientX, y: clientY, feel: __BRANDED__ ? pressed(currentTarget) : undefined }
  }
  useLayoutEffect(() => () => {
    clearTimeout(press.current?.timer)
    press.current?.feel?.cancel()
    clearTimeout(releaseTimer.current)
    clearTimeout(replyTimer.current)
    clearTimeout(pickerTimer.current)
  }, [])
  function showActions(event: React.MouseEvent<HTMLDivElement>, m: Message) {
    // The click or contextmenu that ends a long press belongs to that press.
    if (press.current?.opened && event.type !== 'press') {
      event.preventDefault()
      event.stopPropagation()
      return
    }
    if (
      m.status === 'working' ||
      m.id === waitingId ||
      (!m.text && !m.attachments?.length) ||
      (event.target as Element).closest(
        'a:not(.rl-card),button,input,textarea,select,summary,video,audio,[role="button"],[contenteditable]',
      )
    )
      return
    // Holding Option shows everything that can be done with a message.
    const extra = event.shiftKey || advanced || (__BRANDED__ && event.type === 'contextmenu' && event.altKey)
    // Right-click or a long press opens the menu. A plain click leaves the text alone.
    if (__BRANDED__ && !extra && event.type === 'click') return
    // WebKit selects the word under the pointer before dispatching contextmenu.
    if (!extra && (event.type === 'contextmenu' ? selecting.current : !window.getSelection()?.isCollapsed))
      return
    event.preventDefault()
    pointed.current = __BRANDED__
    if (__BRANDED__ && event.type === 'press' && !extra && phoneSize.matches) return holder.current?.open(m.id, event.currentTarget)
    // Anchor at the click even when the bottom of a long reply is offscreen.
    const bubble = event.currentTarget
    const rect = bubble.getBoundingClientRect()
    const x = event.clientX - rect.left,
      y = event.clientY - rect.top
    const point = {
      contextElement: bubble,
      getBoundingClientRect: () => {
        const current = bubble.getBoundingClientRect()
        return new DOMRect(current.left + x, current.top + y, 0, 0)
      },
      touch: event.type === 'press',
    }
    if (extra) {
      chooseMessage(false)
      if (selectedText.current?.id !== m.id) selectedText.current = undefined
      if (__BRANDED__) positionActions(point)
      messageMenu.open('tools-' + m.id)
    } else {
      positionMenu(point)
      quickMenu.open('quick-' + m.id)
    }
  }
  // All message actions, over the button or message that has the keyboard.
  function showAll(over: Element, m: Message) {
    if (m.status === 'working' || m.id === waitingId || (!m.text && !m.attachments?.length)) return
    pointed.current = false
    selectedText.current = undefined
    positionActions({ contextElement: over, getBoundingClientRect: () => over.getBoundingClientRect(), above: true })
    messageMenu.open('tools-' + m.id)
  }
  async function quickReact(m: Message, emoji: string) {
    try {
      const active = !m.reactions?.some((r) => !r.botId && r.emoji === emoji)
      await action({ type: 'react', messageId: m.id, emoji, active })
    } catch (e) {
      setError(failure(e))
    }
  }
  const [reactionId, reactTo] = useState('')
  const [questionId, setQuestionId] = useState('')
  const [responses, setResponses] = useState<Responses>({})
  const question = byId.get(questionId)
  const asker = members.find((member) => member.id === question?.botId)
  const openQuestion = question?.clarification && !question.clarification.answeredBy && canReply(question)
  const reminder =
    !thread.group &&
    rows.findLast((m) => m.clarification?.remind && !m.clarification.answeredBy && canReply(m))
  const noticed = useRef(new Set<string>())
  const offerQuestions = useEffectEvent(() => {
    if (
      !latest?.clarification ||
      latest.clarification.answeredBy ||
      !canReply(latest) ||
      noticed.current.has(latest.id)
    )
      return
    // Never steal focus from a call, a draft, another modal or a search result.
    noticed.current.add(latest.id)
    if (
      tool ||
      listening ||
      voicePrompt ||
      openQuestion ||
      !follow.current ||
      focus ||
      text ||
      files.length ||
      replyTo ||
      document.querySelector(
        '[role="dialog"],[role="alertdialog"],dialog[open],[role="menu"]:not([data-closed])',
      )
    )
      return
    setQuestionId(latest.id)
  })
  const candidate =
    !pending && latest?.clarification && !latest.clarification.answeredBy && canReply(latest)
      ? latest.id
      : undefined
  useEffect(() => {
    if (!candidate) return
    const frame = requestAnimationFrame(offerQuestions)
    return () => cancelAnimationFrame(frame)
  }, [candidate])
  const viewed = detail && runs.get(detail.id)
  const slack = byId.get(slackId)
  const mail = byId.get(mailId)
  const canvasMessage = byId.get(canvasId)
  const pageMessage = focus?.page && !detailsOpen ? byId.get(focus.id) : undefined
  function openPage(id: string) {
    changeDetails(false)
    select(thread.id, { id, page: true })
  }
  function mailEligible(m: Message) {
    return (
      !thread.group &&
      !!m.botId &&
      lastInRun.get(m.runId) === m.id &&
      runs.get(m.runId)?.threadId === thread.id &&
      canReply(m)
    )
  }
  if (mailId && (!mail || !mailEligible(mail))) reviewMail('')
  const chooseBot = () => (thread.group ? openGroup() : edit(agent))
  // On short screens the draft tools can scroll independently of the input.
  // Show a new blocker or the latest selection without moving the transcript.
  useLayoutEffect(() => {
    const box = extras.current
    if (!box || box.scrollHeight <= box.clientHeight) return
    const target = box.querySelector(
      error
        ? '.compose-error[role="alert"]'
        : wrongRecipient || wrongModel || unavailable || needsText
          ? '.reply-missing'
          : voicePrompt
            ? '.voice-notice'
            : comparison
              ? '.cmp-draft'
              : '.reply-draft',
    )
    if (target) target.scrollIntoView({ block: 'nearest' })
  }, [
    error,
    wrongRecipient,
    wrongModel,
    unavailable,
    needsText,
    voicePrompt,
    comparison,
    replyTo,
    quoteRange,
  ])
  const lastFirst = useRef(first)
  const bottom = () => {
    if (list.current) {
      if (__BRANDED__) evenOut(list.current)
      list.current.scrollTop = list.current.scrollHeight
      lastBottom.current = list.current.scrollTop
      lastSize.current = list.current.scrollHeight - list.current.clientHeight
    }
    follow.current = true
    promptJump('')
  }
  const atLatest = useEffectEvent(() => end === rows.length)
  // Answers that came since the reader was last at the end.
  const seen = useRef<{ id?: string; working?: boolean }>({ id: latest?.id, working: latest?.status === 'working' })
  function sawAll() {
    seen.current = { id: latest?.id, working: latest?.status === 'working' }
  }
  const from = __BRANDED__ && jump ? all.findIndex((m) => m.id === seen.current.id) : -1
  const fresh =
    from >= 0 ? all.slice(from + (seen.current.working ? 0 : 1)).filter((m) => m.botId && m.status !== 'working').length : 0
  useLayoutEffect(() => {
    if (follow.current) sawAll()
  })
  // While the owner fills in a card in the conversation, it stays in view and
  // nothing else moves the transcript.
  const filling = () =>
    __BRANDED__ ? list.current?.querySelector<HTMLElement>('.vb input:focus') : undefined
  const showFilling = () => {
    const input = filling()
    const card = input?.closest('.vb')
    if (!input || !card || !list.current) return false
    const fits = card.getBoundingClientRect().height < list.current.clientHeight - 130
    ;(fits ? card : input).scrollIntoView({ block: 'nearest' })
    return true
  }
  const followSizeChange = useEffectEvent(() => {
    if (showFilling()) return
    // Decoding media, loading fonts and resizing the composer can all move
    // the last line. Keep following only if the reader was already there.
    if (!focus && follow.current && end === rows.length) bottom()
  })
  const growth = useRef<Animation>(undefined)
  const fitDraft = useEffectEvent((atOnce = false) => {
    const el = field.current
    if (el) {
      const box = __BRANDED__ ? el.form : null
      const before = box?.getBoundingClientRect().height ?? 0
      const offset = el.scrollTop
      growth.current?.cancel()
      if (box && !el.value) box.removeAttribute('data-card')
      el.style.height = 'auto'
      // Once the text wraps, the pill becomes a card until it is cleared.
      if (box && el.value && el.scrollHeight > el.clientHeight + 8 && !box.hasAttribute('data-card')) {
        box.setAttribute('data-card', '')
      }
      el.style.height = el.scrollHeight + 'px'
      if (box) {
        el.scrollTop = offset
        const after = box.getBoundingClientRect().height
        // Clipped, not hidden: iOS scrolls a hidden box to the caret, which cuts
        // off the buttons and lifts the text out of it.
        if (!atOnce && before && Math.abs(after - before) > 1 && !matchMedia('(prefers-reduced-motion: reduce)').matches)
          growth.current = box.animate(
            [
              { height: before + 'px', overflow: 'clip' },
              { height: after + 'px', overflow: 'clip' },
            ],
            { duration: 130, easing: 'ease-out' },
          )
      }
      // WebKit may clamp scrollTop while the field temporarily shrinks
      // to one line. Correct it before that scroll event reaches the stream.
      followSizeChange()
    }
  })
  useLayoutEffect(() => {
    fitDraft()
  }, [text])
  // A reply row opens and closes with its whole layout in one frame.
  const replying = __BRANDED__ && !!replyTo
  useLayoutEffect(() => {
    if (__BRANDED__) fitDraft(true)
  }, [replying])
  useLayoutEffect(() => {
    const el = field.current
    if (!el || typeof ResizeObserver === 'undefined') return
    // The rail, details pane and composer controls can all rewrap a draft
    // without a window resize. Ignore changes caused by fitting its height.
    let width = el.getBoundingClientRect().width
    let frame = 0
    const observer = new ResizeObserver(() => {
      const next = el.getBoundingClientRect().width
      if (width === next) return
      width = next
      // Resizing the composer also resizes the observed transcript. Write
      // its new height after the current observer delivery has finished.
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => fitDraft())
    })
    observer.observe(el, { box: 'border-box' })
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
    }
  }, [])
  // iOS either shrinks the page above the keyboard or lays the keyboard over
  // it. Shorten the chat by any covered part and undo the page shift, so the
  // composer sits directly above the keys.
  useEffect(() => {
    const view = window.visualViewport
    if (!__BRANDED__ || !view) return
    const page = document.documentElement
    const workspace = list.current?.closest<HTMLElement>('.workspace')
    let width = page.clientWidth
    let full = page.clientHeight
    const fit = () => {
      const chat = list.current?.closest<HTMLElement>('.chat')
      const covered = page.clientHeight - view.height
      if (page.clientWidth !== width) full = 0
      width = page.clientWidth
      full = Math.max(full, page.clientHeight)
      const shrunk = document.activeElement?.matches('input, textarea') && matchMedia('(pointer: coarse)').matches
      const open = view.scale < 1.01 && covered + (shrunk ? full - page.clientHeight : 0) > 80
      workspace?.style.setProperty('--keyboard', open ? Math.max(0, covered) + 'px' : '0px')
      chat?.toggleAttribute('data-keyboard', open)
      if (open && view.offsetTop) window.scrollTo(0, 0)
    }
    // Left to itself, iOS also scrolls the page to the field while the page is
    // already shrinking, which throws the whole chat down for a moment.
    const box = field.current
    let from: Touch | undefined
    let pressed = 0
    const press = (event: TouchEvent) => {
      pressed = event.timeStamp
      from = event.touches.length === 1 ? event.touches[0] : undefined
    }
    const settle = (event: TouchEvent) => {
      const to = event.changedTouches[0]
      // Larger screens may have a real keyboard, and a long press is for Paste.
      if (!phoneSize.matches || event.timeStamp - pressed > 400) return
      if (!box || !from || !event.cancelable || box.closest('[data-keyboard]')) return
      if (Math.hypot(to.clientX - from.clientX, to.clientY - from.clientY) > 10) return
      event.preventDefault()
      // Focused from a menu, the box has no keyboard yet. Start it over.
      if (document.activeElement === box) box.blur()
      box.focus({ preventScroll: true })
    }
    box?.addEventListener('touchstart', press, { passive: true })
    box?.addEventListener('touchend', settle)
    view.addEventListener('resize', fit)
    view.addEventListener('scroll', fit)
    return () => {
      box?.removeEventListener('touchstart', press)
      box?.removeEventListener('touchend', settle)
      view.removeEventListener('resize', fit)
      view.removeEventListener('scroll', fit)
      workspace?.style.removeProperty('--keyboard')
    }
  }, [])
  const hasMessages = !!rows.length || !!openCards
  useLayoutEffect(() => {
    if (__BRANDED__) placePictures(list.current)
  }, [hasMessages])
  useLayoutEffect(() => {
    const stream = list.current
    const transcript = stream?.querySelector('.transcript')
    if (!stream || !transcript || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => followSizeChange())
    // Its own space at the top may change without a size anyone can see.
    observer.observe(stream, { box: 'border-box' })
    observer.observe(transcript)
    return () => observer.disconnect()
  }, [hasMessages])
  useLayoutEffect(() => {
    // Dropping the oldest rows moves the offset too. That is not the reader.
    const slid = __BRANDED__ && lastFirst.current !== first
    lastFirst.current = first
    if (!slid && list.current && list.current.scrollTop < lastBottom.current - 1) follow.current = false
    if (atLatest() && follow.current && !filling()) bottom()
    else promptJump('New messages')
  }, [latest?.id, latest?.text, latest?.botId, rows.length])
  // A new card is as good as a new message to someone reading further up.
  useLayoutEffect(() => {
    if (!openCards) return
    if (atLatest() && follow.current && !filling()) bottom()
    else promptJump('New messages')
  }, [openCards])
  // Navigate once per selection, including repeated hits in this chat. A fresh
  // server snapshot must not move someone who's reading an earlier exchange.
  useLayoutEffect(() => {
    currentFocus.current = focus
    const row = focusedMessage.current
    const stream = list.current
    if (!focus && stream && range?.resume && restoreChatPlace(stream, drawnRows, drawnEnd, range.resume)) {
      follow.current = atLatest() && stream.scrollHeight - stream.clientHeight - stream.scrollTop <= 1
      promptJump(follow.current ? '' : 'Jump to latest')
      return
    }
    if (!row || !stream) return bottom()
    const mark = row.querySelector('mark')
    const tall = row.offsetHeight > stream.clientHeight - 110
    const anchor = mark ?? row
    if (!focus?.quiet) row.focus({ preventScroll: true })
    anchor.scrollIntoView({ block: tall && !mark ? 'start' : 'center' })
    follow.current = atLatest() && stream.scrollHeight - stream.clientHeight - stream.scrollTop <= 1
    promptJump(follow.current ? '' : 'Jump to latest')
    // Closing the dialog can restore the old trigger after this layout pass.
    // Finish navigation with focus on the message that is now in view.
    if (focus?.fromPanel) {
      const frame = requestAnimationFrame(() => {
        if (focusedMessage.current === row) row.focus({ preventScroll: true })
      })
      return () => cancelAnimationFrame(frame)
    }
  }, [focus, focusReady])
  const savePlace = useEffectEvent((stream: HTMLElement) => {
    rememberChatPlace(thread.id, stream, drawnRows, drawnEnd, follow.current)
  })
  useLayoutEffect(() => {
    const stream = list.current
    if (!__BRANDED__ || !stream) return
    // Keep storage writes off the scroll path. Flush before switching chats or
    // when iOS hides the app, since it may terminate without another event.
    let timer = 0
    const save = () => {
      clearTimeout(timer)
      savePlace(stream)
    }
    const later = () => {
      clearTimeout(timer)
      timer = window.setTimeout(save, 180)
    }
    const hide = () => { if (document.hidden) save() }
    stream.addEventListener('scroll', later, { passive: true })
    document.addEventListener('visibilitychange', hide)
    window.addEventListener('pagehide', save)
    return () => {
      save()
      stream.removeEventListener('scroll', later)
      document.removeEventListener('visibilitychange', hide)
      window.removeEventListener('pagehide', save)
    }
  }, [])
  function dictate() {
    askVoice(false)
    if (!Recognition || document.hidden) return
    const failure = 'Dictation unavailable. Check your microphone permission.'
    if (recognizer.current) {
      const current = recognizer.current
      try {
        current.stop()
      } catch {
        current.onerror()
      }
      return
    }
    const speech = createDictation()
    if (!speech) return setError(failure)
    recognizer.current = speech
    speech.lang = navigator.language
    speech.continuous = true
    speech.interimResults = true
    let committed = 0
    let interim = ''
    const append = (words: string) => {
      if (!words) return
      if (__BRANDED__ && !matchMedia('(prefers-reduced-motion: reduce)').matches)
        field.current?.animate([{ opacity: 0.3 }, { opacity: 1 }], { duration: 350, easing: 'ease-out' })
      setText((current) => current + (current && !/\s$/.test(current) ? ' ' : '') + words)
    }
    speech.onend = () => {
      if (recognizer.current !== speech) return
      // Some speech services stop with a provisional last phrase. Keep it
      // editable and never submit it on stop, cancellation or an error.
      if (interim && !document.hidden) {
        append(interim)
        setError('Check the last words before sending. Dictation ended before they were confirmed.')
      }
      hear('')
      listen(false)
      recognizer.current = null
    }
    speech.onerror = () => {
      if (recognizer.current !== speech) return
      speech.onend()
      setError(failure)
      try {
        speech.abort()
      } catch {
        /* Already closed. */
      }
    }
    speech.onresult = (e) => {
      if (recognizer.current !== speech || document.hidden) return
      // Web Speech repeats the final prefix on every update. Consume each
      // new final once, and replace the still-changing suffix in the preview.
      const results = Array.from(e.results)
      const phrase = (part: (typeof results)[number]) => part[0]?.transcript.trim() ?? ''
      const start = committed
      while (committed < results.length && results[committed].isFinal !== false) committed++
      append(results.slice(start, committed).map(phrase).filter(Boolean).join(' '))
      interim = results.slice(committed).map(phrase).filter(Boolean).join(' ')
      hear(interim)
    }
    try {
      setError('')
      hear('')
      listen(true)
      speech.start()
    } catch {
      speech.onerror()
    }
  }
  // Revoke the take before aborting it. Some engines deliver a late result
  // or call onend synchronously, including after another take has started.
  useEffect(() => {
    function release() {
      const speech = recognizer.current
      if (!speech) return
      recognizer.current = null
      try {
        speech.abort()
      } catch {
        // A browser may already have closed the input.
      }
    }
    function leave() {
      if (!recognizer.current) return
      release()
      hear('')
      listen(false)
    }
    const hidden = () => {
      if (document.hidden) leave()
    }
    const dialog = (event: FocusEvent) => {
      if (
        event.target instanceof Element &&
        event.target.closest('dialog[open],[role="dialog"],[role="alertdialog"]')
      )
        leave()
    }
    window.addEventListener('pagehide', leave)
    window.addEventListener('rgos:window-hidden', leave)
    document.addEventListener('visibilitychange', hidden)
    document.addEventListener('focusin', dialog, true)
    return () => {
      window.removeEventListener('pagehide', leave)
      window.removeEventListener('rgos:window-hidden', leave)
      document.removeEventListener('visibilitychange', hidden)
      document.removeEventListener('focusin', dialog, true)
      release()
    }
  }, [])
  function closeDocument() {
    readDocuments(undefined)
    setTool(undefined)
  }
  function insertExcerpt(excerpt: string) {
    const draft = (text ? text + '\n\n' : '') + excerpt
    if (draft.length > 16000 || draft.includes('\0')) return false
    setText(draft)
    setError('')
    closeDocument()
    requestAnimationFrame(() => field.current?.focus())
    return true
  }
  async function copy(value: string, id: string) {
    try {
      await navigator.clipboard.writeText(value)
      copied(id)
      setTimeout(() => copied((old) => (old === id ? '' : old)), 2000)
    } catch {
      setError('Clipboard unavailable. Select and copy the text instead.')
    }
  }
  function acceptsFile(file: File, replacing?: string) {
    const issue = fileIssue([
      ...files.filter((item) => item.key !== replacing).map((item) => item.file),
      file,
    ])
    if (issue) setError(issue)
    return !issue
  }
  function addFiles(items: File[]) {
    if (pending || !items.length) return
    const issue = fileIssue([...files.map(({ file }) => file), ...items])
    if (issue) return setError(issue)
    setFiles([...files, ...items.map((file) => ({ key: crypto.randomUUID(), file }))])
    // A file chosen again is no longer missing.
    const still = missing?.filter((gone) => !items.some((f) => f.name === gone.name && f.size === gone.size))
    setMissing(still?.length ? still : undefined)
    setError('')
    setTool(undefined)
  }
  const [tasksOpen, showTasks] = useState(false)
  const currentTasks = useMemo(
    () => taskIndex(taskState.runs, taskState.messages).get(thread.id),
    [taskState.runs, taskState.messages, thread.id],
  )
  const singleTask =
    currentTasks &&
    !currentTasks.paused.length &&
    currentTasks.working.length === 1 &&
    !currentTasks.working[0].run.queued &&
    quickStop(currentTasks.working[0], thread.id)
      ? currentTasks.working[0]
      : undefined
  const inlineTask =
    !jump &&
    currentTasks?.working.length === 1 &&
    !currentTasks.paused.length &&
    !currentTasks.working[0].run.queued &&
    visibleRows.at(-1)?.runId === currentTasks.working[0].run.id &&
    visibleRows.at(-1)?.status === 'working' &&
    !isBackgroundRun(currentTasks.working[0].run) &&
    visibleRows.at(-1)?.progress?.phase !== 'computer'
      ? visibleRows.at(-1)
      : undefined
  // Treat an unqualified Stop as a local command only while work is running
  // here. Never redirect a reply, attachment, choice, targeted send or retry.
  const stopCommand =
    /^(?:stop|cancel)[.!]?$/i.test(text.trim()) &&
    !!currentTasks?.working.length &&
    !files.length &&
    !replyTo &&
    !target &&
    !comparison &&
    !unconfirmedSend &&
    !openQuestion &&
    !reminder &&
    (thread.group || !rows.some((m) => m.clarification && !m.clarification.answeredBy && canReply(m)))
  const plusButton = () => field.current?.form?.querySelector<HTMLElement>('[aria-label="More actions"]') ?? null
  function openPicker(name: 'recipient' | 'select-model') {
    const trigger = field.current?.form?.querySelector<HTMLElement>('.' + name)
    clearTimeout(pickerTimer.current)
    pickerTimer.current = window.setTimeout(() => {
      if (trigger?.isConnected) trigger.click()
    }, 60)
  }
  const canAttach = !pending && files.length < maxFiles && !listening && !voicePrompt
  function pickFiles(accept = '', camera = false) {
    const input = uploader.current
    if (!input) return
    input.accept = accept
    if (camera) input.setAttribute('capture', 'environment')
    else input.removeAttribute('capture')
    input.click()
  }
  // This chat is closing while its recording screen still holds the words.
  function stashWords(words: string) {
    if (!words || (asked.length && hasSecret(words, asked))) return
    const now = drafts.get(thread.id)
    const add = (text = '') => storable(addWords(text, words), held.current)
    drafts.update(
      thread.id,
      now?.next !== undefined
        ? { ...now, next: add(now.next) }
        : { target: '', model: '', ...now, text: add(now?.text), outgoing: undefined },
    )
  }
  async function send(image?: ImageQuestion) {
    if (voice.on && !image) return voice.send()
    if (listening || recognizer.current) return
    if (stuck && !image) {
      if (text.trim()) setError('Your last message was not sent. Send it again or delete it first.')
      return
    }
    if (stuck ? openingDrafts : !canSend) return
    if (!image && listed && state.vaultEnabled) return saveKeyLines(text)
    const found = __BRANDED__ ? seek(image ? image.question : text) : undefined
    if (found) {
      if (image) {
        setTool(undefined)
        // The box holds something else, so nothing can be moved from there.
        if (stuck) return setError('Take the password or key out of the question first.')
        setText(image.question)
      }
      if (!found.several) takeSecret(found, 'typed')
      return
    }
    const secret = __BRANDED__ ? undefined : chatSecret(text)
    if (secret) {
      await captureSecret(secret, secret.remainder ?? '')
      return
    }
    if (!image && stopCommand) {
      setError('')
      setText('')
      skipAutomaticSkills(false)
      if (singleTask) await act('stop', singleTask.run.id)
      else showTasks(true)
      return
    }
    if (
      image &&
      ((stuck ? !allowed.includes(image.provider) : !canReviewImage || image.provider !== imageProvider) ||
        !state.providers[image.provider]?.ready ||
        state.providers[image.provider]?.quotaHold)
    )
      return
    // Retrying a lost visual send always reopens the image confirmation step.
    // A normal Send (including Enter) must never silently switch its recipients.
    if (!image && imageRetry) {
      if (canReviewImage) reviewImages()
      else setError('Check the previous image request before continuing.')
      return
    }
    // The RGOS worker recognizes additional service-specific key formats.
    // Keep those out of outgoing drafts and never silently alter a reviewed
    // image question. The secure box above handles ordinary Vault entries.
    let message = text
    if (image && hasSecret(image.question, asked)) return setError('Take the password or key out of the question first.')
    if (!image && workerSecret) {
      if (!state.vaultEnabled) return setError('Enable Vault before sending a key.')
      saving(true)
      receipt('')
      try {
        const result = await request<{ text: string; saved: { variable: string }[] }>(
          '/api/vault',
          { action: 'absorb', text, asked },
          state.csrf,
        )
        if (!result.saved.length || hasSecret(result.text, asked)) return setError('Check the key in Vault before sending.')
        receipt(result.saved.map((item) => item.variable).join(', ') + ' saved in Vault for all bots.')
        message = result.text
        setText(message)
      } catch (error) {
        return setError(failure(error))
      } finally {
        saving(false)
      }
    }
    const current: Draft = image
      ? { files: image.items, text: image.question, model: image.provider, variant: stuck ? waiting?.variant : image.provider === model ? variant : undefined,
          effort: stuck ? waiting?.effort : image.provider === model ? effort : undefined, target: '' }
      : { files, text: message, replyTo, quoteRange, target, model, variant, effort, comparison, skipSkills }
    if (!image && attachedSkill) {
      current.text = message.trimEnd() + '\n\n[Skill · ' + attachedSkill.name + ']\n' + attachedSkill.body
      if (current.text.length > 16000) {
        setError(
          'The skill and your message exceed 16,000 characters. Shorten the message or remove the skill.',
        )
        return
      }
      // Freeze the exact instructions in the outgoing draft, including
      // lost-response retries and edited or archived skills on other tabs.
      setText(current.text)
    }
    const { payload, key } = submission(thread.id, current)
    const legacy = image?.provider === 'chatgpt' && image.items.length === 1
    const approval = image
      ? legacy
        ? { imageDigest: image.digest }
        : { imageDigests: image.digests, imageProvider: image.provider }
      : {}
    if (stuck) outgoing.current = waiting.outgoing
    if (
      outgoing.current?.payload !== key ||
      outgoing.current.imageDigest !== approval.imageDigest ||
      outgoing.current.imageProvider !== approval.imageProvider ||
      JSON.stringify(outgoing.current.imageDigests) !== JSON.stringify(approval.imageDigests)
    )
      outgoing.current = {
        payload: key,
        id: crypto.randomUUID(),
        ...approval,
        ...(__BRANDED__ && { after: lastOwn?.id, at: Date.now() }),
      }
    const vision = image && {
      vision: legacy
        ? { confirmed: true, digest: image.digest }
        : { confirmed: true, provider: image.provider, digests: image.digests },
    }
    if (__BRANDED__) {
      // What the box holds goes to the chat. Typed after a failed one, it stays.
      if (!stuck) {
        setText('')
        setFiles([])
        setReplyTo(undefined)
        setQuoteRange(undefined)
        setModel('')
        setComparison(undefined)
        skipAutomaticSkills(false)
      }
      setReviewModel(undefined)
      if (image) {
        rememberQuestion(undefined)
        setTool(undefined)
      }
      deliver(current, outgoing.current, payload, vision, stuck ? draftText() : '')
      outgoing.current = undefined
      return
    }
    if (image) {
      rememberQuestion(undefined)
      setText(image.question)
      setFiles(image.items)
      setModel(image.provider)
      setTool(undefined)
    }
    deliver(current, outgoing.current, payload, vision)
  }
  function deliver(
    current: Draft,
    outgoingMessage: NonNullable<Draft['outgoing']>,
    payload: ReturnType<typeof submission>['payload'],
    vision?: object,
    next?: string,
  ) {
    // The request belongs to the draft, even when this chat unmounts for a
    // navigation. A returning composer must observe the same eventual result.
    const message: Draft = { ...current, outgoing: outgoingMessage, next }
    setUploaded(0)
    const attempt = Promise.resolve().then(async () => {
      // The upload can outlive this workspace during a reconnect. Hold only
      // the updater's safety check, through the send and all sibling uploads.
      const hold = (event: Event) => {
        if (!event.isTrusted) event.preventDefault()
      }
      if (__BRANDED__) window.addEventListener('beforeunload', hold)
      try {
        await drafts.beforeSend(thread.id, message)
        const attachmentIds = current.files?.length
          ? await uploadFiles(current.files, state.csrf, outgoingMessage.id, (done) => setUploaded(done))
          : undefined
        const result = await action({ ...payload, attachmentIds, requestId: outgoingMessage.id, ...vision })
        // A tap during upload waits for this specific receipt, never another run.
        if (inspectSend.current === outgoingMessage.id && result?.runId) inspect({ id: result.runId })
        for (const { file } of current.files ?? []) forgetUpload(file)
        const saved = drafts.get(thread.id)
        if (saved?.outgoing === outgoingMessage) drafts.update(thread.id, saved.next ? inBox(saved) : undefined)
        return ''
      } catch (e) {
        const message = failure(e) || 'Unable to send. Please retry.'
        const saved = drafts.get(thread.id)
        if (saved?.outgoing === outgoingMessage)
          drafts.update(thread.id, { ...saved, sending: undefined, error: message })
        return message
      } finally {
        if (__BRANDED__) window.removeEventListener('beforeunload', hold)
      }
    })
    // A message just sent is always shown, wherever the chat was being read.
    const followed = __BRANDED__ && !!list.current
    drafts.set(thread.id, { ...message, sending: attempt, ...(__BRANDED__ && !followed && { sentFrom: focus }) })
    setSending(attempt)
    setError('')
    if (followed) {
      if (focus) select(thread.id)
      showPage(undefined)
      bottom()
    }
  }
  const clearFocus = useEffectEvent(() => {
    if (focus) select(thread.id)
  })
  const lastOwn = __BRANDED__ ? all.findLast((m) => !m.botId) : undefined
  // The sent message is in view in the same frame that empties the box.
  useLayoutEffect(() => {
    if (shownWaiting && !focus && follow.current && !filling()) bottom()
  }, [shownWaiting, focus])
  function place(saved: Draft) {
    skipAutomaticSkills(!!saved.skipSkills)
    setText(saved.text)
    setFiles(saved.files || [])
    setMissing(saved.missing)
    setReplyTo(saved.replyTo)
    setQuoteRange(saved.quoteRange)
    choose(saved.target)
    setModel(saved.model, saved.variant, saved.effort)
    setComparison(saved.comparison)
    outgoing.current = saved.outgoing
  }
  // The waiting message is gone. What was typed after it is now the draft.
  function release() {
    const saved = drafts.get(thread.id)
    drafts.update(thread.id, saved?.next ? inBox(saved) : undefined)
    setError('')
    redraw()
  }
  function sendWaiting() {
    if (!waiting?.outgoing || !stuck || openingDrafts) return
    // Pictures go out again only through their confirmation step.
    if (waitingImages) return setTool('image')
    const { sending: _, error: __, sentFrom: ___, next: ____, ...message } = waiting
    deliver(message, waiting.outgoing, submission(thread.id, message).payload, undefined, draftText())
  }
  // He threw the message or the file away, so its upload lets go of the space.
  const discard = (items: PendingFile[] = []) => items.forEach(({ file }) => discardUpload(file, state.csrf))
  // It says it was not sent, but its row is here. The server knows by its ID.
  useEffect(() => {
    const id = waiting?.outgoing?.id
    if (!stuck || !arrived || !id) return
    let current = true
    request<{ accepted: boolean }>(
      '/api/draft-recovery',
      { action: 'check', threadId: thread.id, requestId: id },
      state.csrf,
    )
      .then(({ accepted }) => {
        if (!current || drafts.get(thread.id)?.outgoing?.id !== id) return
        if (accepted) release()
        else markUnconfirmed(id)
      })
      .catch(() => {
        if (current) markUnconfirmed(id)
      })
    return () => {
      current = false
    }
  }, [stuck, arrived, waiting?.outgoing, state.csrf])
  const landed = useEffectEvent((message: string) => {
    if (!message) return
    const saved = drafts.get(thread.id)
    // With nothing typed since, the message goes back in the box, ready to
    // send again. Otherwise it stays in the chat, and the box as it is.
    if (saved?.next !== undefined && !text && !box) {
      const back = { ...saved, next: undefined }
      drafts.update(thread.id, back)
      place(back)
    }
    setError(message)
  })
  useEffect(() => {
    if (!sending) return
    let current = true
    void sending.then((message) => {
      if (!current) return
      setSending(undefined)
      if (__BRANDED__) landed(message ?? '')
      if (message === undefined) {
        outgoing.current = undefined
        return
      }
      if (message) {
        // A matching row is only a hint. Keep the original request ID for retry.
        if (!__BRANDED__) setError(message)
        return
      }
      if (!__BRANDED__) {
        outgoing.current = undefined
        setFiles([])
        setReviewModel(undefined)
        setText('')
        skipAutomaticSkills(false)
        setReplyTo(undefined)
        setQuoteRange(undefined)
        setModel('')
        setComparison(undefined)
      }
      if (list.current && followSend(draft?.sentFrom, currentFocus.current, follow.current)) {
        clearFocus()
        showPage(undefined)
        bottom()
      }
    })
    return () => {
      current = false
    }
  }, [sending])
  async function act(type: string, runId: string, excluded?: boolean) {
    try {
      setError('')
      await action({ type, runId, excluded })
    } catch (e) {
      setError(failure(e))
    }
  }
  // A failed or stopped request can start again as a new task. Its text is
  // already in this chat, so it skips the composer and leaves any draft alone.
  const [resending, setResending] = useState('')
  async function confirmRemoval(message: Message) {
    const target = message.botRemoval
    if (!target) return
    try {
      setError('')
      await action({
        type: 'confirmBotRemoval',
        messageId: message.id,
        botId: target.id,
        name: target.name,
        confirmed: true,
      })
    } catch (e) {
      setError(failure(e))
    }
  }
  const again = useRef<{ payload: string; id: string } | undefined>(undefined)
  const resendBusy = pending || !!resending || listening || voicePrompt || openingDrafts
  function canSendAgain(runId: string) {
    const run = runs.get(runId)
    return (
      (run?.status === 'error' || run?.status === 'stopped') &&
      run.threadId === thread.id &&
      !run.importedNote &&
      requests.get(runId)?.threadId === thread.id
    )
  }
  async function sendAgain(runId: string) {
    const run = runs.get(runId)
    const owner = requests.get(runId)
    if (resendBusy || !run || !owner || !canSendAgain(runId)) return
    // Never repeat part of a request. Hand the text back for the owner to
    // complete when it cannot go out exactly as before.
    function handBack(note: string) {
      if (text || files.length || replyTo || (__BRANDED__ && drafts.has(thread.id)))
        return setError('Send or clear your current message, then choose Send again.')
      setText((now) => now || owner!.text)
      skipAutomaticSkills(true)
      setError(note)
      requestAnimationFrame(() => field.current?.focus())
    }
    const changed = 'This request cannot be repeated as it was. Review the message, then send.'
    if (owner.attachments?.length) return handBack('Files are not sent again. Attach them, then send.')
    // A reply whose source left recall no longer shows its link here.
    // A specialist review needs its bots chosen and approved again.
    const special = run.comparison || run.visual || run.boardTask || run.specialistReview
    if (special || run.revisionOf || run.recallBlocked) return handBack(changed)
    setError('')
    setResending(runId)
    try {
      const sent = await request<SentRequest>('/api/activity/' + encodeURIComponent(runId))
      const bots = [...new Set(sent.stages.filter((stage) => !stage.parent).map((stage) => stage.botId))]
      const [bot] = bots
      const quoted = owner.context?.[0]
      const model = sent.requested || undefined
      // A group message to one bot names it outright. Several bots are
      // reached through the same @names, which must still mean the same bots.
      const sameBots = !thread.group
        ? bots.length === 1 && bot === thread.botIds[0]
        : bots.length === 1
          ? thread.botIds.includes(bot)
          : bots.length > 1 && mentioned(owner.text, members).sort().join() === bots.sort().join()
      if (
        !sameBots ||
        (model && !bots.every((id) => members.find((b) => b.id === id)?.order.includes(model))) ||
        (sent.replyTo ?? undefined) !== quoted ||
        (quoted && !canReply(byId.get(quoted)))
      )
        return handBack(changed)
      const payload = {
        type: 'send',
        threadId: thread.id,
        text: owner.text,
        botId: thread.group && bots.length === 1 ? bot : undefined,
        model,
        variants: run.variants,
        efforts: run.efforts,
        replyTo: quoted,
        quoteRange: quoted ? owner.quoteRange : undefined,
      }
      // Each press gets a new ID. Only a press with an unknown result keeps
      // its ID, so trying once more can never start the same task twice.
      const key = JSON.stringify(payload)
      if (again.current?.payload !== key) again.current = { payload: key, id: crypto.randomUUID() }
      await action({ ...payload, requestId: again.current.id })
      again.current = undefined
      if (list.current && followSend(focus, currentFocus.current, follow.current)) {
        showPage(undefined)
        if (focus) select(thread.id)
        bottom()
      }
    } catch (e) {
      setError(failure(e) || 'Unable to send. Please retry.')
    } finally {
      setResending('')
    }
  }

  // On a computer these open from the details panel and from the chat's name.
  const tools = (
    <ToolItems>
      {__BRANDED__ && (
        <Menu.Item key="bot" onClick={chooseBot}>
          <Users />
          {thread.group ? 'Members' : 'Bot settings'}
        </Menu.Item>
      )}
      {__BRANDED__ && !thread.group && (
        <Menu.Item key="computer" onClick={() => openComputer()}>
          <Monitor />
          Bot computer
        </Menu.Item>
      )}
      <Menu.Item onClick={() => copy(location.origin + chatPath(thread.id), 'url')}>
        <Link2 />
        Copy private link
      </Menu.Item>
      <Menu.Item key="find" onClick={openFind}>
        <Search />
        Find in chat
      </Menu.Item>
      <Menu.Item key="pages" disabled={listening || voicePrompt} onClick={() => setTool('pages')}>
        <BookOpenText /> Private pages
      </Menu.Item>
      <Menu.Item key="files" disabled={listening || voicePrompt} onClick={() => openFiles()}>
        <Files /> Chat files
      </Menu.Item>
      <Menu.Item disabled={!rows.length} onClick={() => download(thread, all, state.bots)}>
        <Download />
        Export conversation
      </Menu.Item>
      <Menu.Item disabled={!rows.length} onClick={() => chooseMessage(true)}>
        <MoreHorizontal />
        Message tools
      </Menu.Item>
      <Menu.Separator />
      <Menu.Item
        disabled={pending || files.length >= maxFiles || listening || voicePrompt}
        onClick={() => draw()}
      >
        <PencilLine />
        Draw
      </Menu.Item>
      <Menu.Item
        disabled={pending || files.length >= maxFiles || listening || voicePrompt}
        onClick={() => setTool('record')}
      >
        <Mic />
        Record voice note
      </Menu.Item>
      {!thread.group && (
        <Menu.Item key="voice" disabled={pending || listening || voicePrompt} onClick={() => setTool('voice')}>
          <Headphones />
          Voice mode
        </Menu.Item>
      )}
      <Menu.Item disabled={pending || listening} onClick={() => setTool('documents')}>
        <FilePenLine /> Documents
      </Menu.Item>
      <Menu.Item disabled={pending || listening} onClick={() => setTool('document')}>
        <BookOpenText />
        Read a document
      </Menu.Item>
      {state.browserEnabled && !thread.group && (
        <Menu.Item
          disabled={
            pending ||
            listening ||
            voicePrompt ||
            !!comparison ||
            !!files.length ||
            !!replyTo ||
            !!text.trim()
          }
          onClick={() => {
            setText('/browse ')
            requestAnimationFrame(() => field.current?.focus({ preventScroll: true }))
          }}
        >
          <Globe /> Read a public page
        </Menu.Item>
      )}
      {state.vaultEnabled && (
        <Menu.Item disabled={pending || listening} onClick={() => setVault({})}>
          <Key /> Shared vault
        </Menu.Item>
      )}
      {state.skills && (
        <Menu.Item disabled={!canUseSkill} onClick={() => openSkills()}>
          <BookOpenCheck />
          Skills
        </Menu.Item>
      )}
      {!thread.group && (
        <Menu.Item
          disabled={pending || listening || voicePrompt}
          onClick={() => setTool('specialists')}
        >
          <UsersRound /> Ask specialists
        </Menu.Item>
      )}
      {currentTasks && (
        <Menu.Item key="current" onClick={() => showTasks(true)}>
          <ListChecks /> Current tasks
        </Menu.Item>
      )}
      <Menu.Item
        key={thread.group ? 'tasks' : 'team'}
        disabled={pending || listening || voicePrompt}
        onClick={() => setTool('tasks')}
      >
        <ListChecks />
        Team tasks
      </Menu.Item>
      <Menu.Item
        disabled={pending || listening || voicePrompt}
        onClick={() => {
          chooseTrace(undefined)
          setTool('memory')
        }}
      >
        <History /> Chat memory
      </Menu.Item>
      {!thread.group && (
        <Menu.Item
          disabled={pending || listening || voicePrompt}
          onClick={() => {
            callFrom(undefined)
            setTool('calls')
          }}
        >
          <PhoneOutgoing /> Calls and meetings
        </Menu.Item>
      )}
      <Menu.Item disabled={appsBusy} onClick={() => openApps()}>
        <FolderInput />
        Add from apps
      </Menu.Item>
      <Menu.Item onClick={() => connect()}>
        <Blocks />
        Connect apps
      </Menu.Item>
      {state.ownComputer?.linked && (
        <Menu.Item
          disabled={pending || listening || voicePrompt || !!comparison || !!text.trim()}
          onClick={() => {
            setText('Use Noka to ')
            requestAnimationFrame(() => field.current?.focus({ preventScroll: true }))
          }}
        >
          <MousePointer2 /> Use my computer
        </Menu.Item>
      )}
      <Menu.Item key={thread.group ? 'computer' : 'shared'} onClick={() => connect('computer')}>
        <Monitor />
        Shared computer
      </Menu.Item>
      <Menu.Separator />
      {!thread.group && (
        <Menu.Item disabled={!canSchedule} onClick={scheduleDraft} aria-label="Schedule message">
          <CalendarClock />
          {canSchedule
            ? 'Schedule message'
            : unconfirmedSend
              ? 'Check previous send'
              : text.trim().length > 4000
                ? 'Schedule · 4,000 characters max'
                : comparison || override
                  ? 'Schedule · Use default model'
                  : 'Schedule · Plain text only'}
        </Menu.Item>
      )}
      {!thread.group && (
        <Menu.Item key="routines" onClick={() => routines()}>
          <CalendarClock />
          Routines
        </Menu.Item>
      )}
      <Menu.Item key="settings" onClick={() => settings()}>
        <Settings2 />
        Settings
      </Menu.Item>
    </ToolItems>
  )
  return (
    <MentionLinks
      bots={state.bots}
      threads={state.threads}
      select={select}
      vault={{
        enabled: !!state.vaultEnabled,
        csrf: state.csrf,
        messages: state.messages,
        open: () => settings('Vault'),
      }}
    >
      <main
        className={
          __BRANDED__ && thread.group && !Object.hasOwn(prefs.groupColors, thread.id) ? 'chat neutral' : 'chat'
        }
        onDragOver={(e) => {
          if (!e.dataTransfer.types.includes('Files') || !e.currentTarget.contains(e.target as Node)) return
          e.preventDefault()
          const enabled = !pending && !tool && !listening && !voicePrompt && !openQuestion
          e.dataTransfer.dropEffect = enabled ? 'copy' : 'none'
          setDragging(enabled)
        }}
        onDragLeave={(e) => {
          if (!(e.relatedTarget instanceof Node) || !e.currentTarget.contains(e.relatedTarget))
            setDragging(false)
        }}
        onDrop={(e) => {
          setDragging(false)
          if (!e.dataTransfer.files.length && !e.dataTransfer.types.includes('Files')) return
          e.preventDefault()
          if (
            pending ||
            tool ||
            listening ||
            voicePrompt ||
            openQuestion ||
            !e.currentTarget.contains(e.target as Node)
          )
            return
          addFiles(Array.from(e.dataTransfer.files))
          field.current?.focus({ preventScroll: true })
        }}
      >
        {tool === 'specialists' && !thread.group && (
          <Suspense fallback={<div role="status">Opening specialist review…</div>}>
            <SpecialistReview
              state={state}
              thread={thread}
              bot={agent}
              initial={text}
              close={() => setTool(undefined)}
              action={action}
            />
          </Suspense>
        )}
        {tool === 'memory' && (
          <Suspense fallback={<div role="status">Loading chat memory…</div>}>
            <ChatMemory
              importMemory={() => {
                setTool(undefined)
                importMemory()
              }}
              state={state}
              thread={thread}
              trace={trace}
              close={() => setTool(undefined)}
              action={action}
              open={(id) => {
                setTool(undefined)
                select(thread.id, { id })
              }}
              draft={
                !thread.group &&
                !pending &&
                !listening &&
                !voicePrompt &&
                !text &&
                !files.length &&
                !replyTo &&
                !comparison &&
                !unconfirmedSend &&
                !override &&
                !openingDrafts
                  ? (value) => {
                      skipAutomaticSkills(true)
                      insertExcerpt(value)
                    }
                  : undefined
              }
            />
          </Suspense>
        )}
        {tool === 'calls' && !thread.group && (
          <Suspense fallback={<div role="status">Opening calls and meetings…</div>}>
            <CallPanel
              key={thread.id}
              state={state}
              threadId={thread.id}
              bot={agent}
              first={callKind}
              close={() => setTool(undefined)}
              connect={(slug: string) => {
                setTool(undefined)
                connect(slug === 'bland_ai' || slug === 'recallai' ? slug : 'integrations')
              }}
              insert={
                !appsBusy &&
                !text &&
                !files.length &&
                !replyTo &&
                !target &&
                !comparison &&
                !quoteRange &&
                !unconfirmedSend
                  ? (value: string) => {
                      insertExcerpt(value)
                    }
                  : undefined
              }
            />
          </Suspense>
        )}
        {tool === 'computer' && !thread.group && (
          <Suspense fallback={<div role="status">Opening computer…</div>}>
            <BotComputer
              bot={agent}
              count={state.bots.length}
              close={() => setTool(undefined)}
              browse={
                state.browserEnabled &&
                !pending &&
                !listening &&
                !voicePrompt &&
                !comparison &&
                !files.length &&
                !replyTo &&
                !text &&
                !openingDrafts &&
                !unconfirmedSend
                  ? () => {
                      setTool(undefined)
                      setText('/browse ')
                      requestAnimationFrame(() => field.current?.focus({ preventScroll: true }))
                    }
                  : undefined
              }
            />
          </Suspense>
        )}
        {tool === 'point' && (
          <Panel title="Point in chat" close={() => setTool(undefined)}>
            <input
              className="point-search"
              type="search"
              placeholder="Search messages"
              aria-label="Search messages"
              value={pointSearch}
              onChange={(e) => searchPoints(e.target.value)}
            />
            {rows
              .filter((m) => canReply(m) && m.text.toLowerCase().includes(pointSearch.toLowerCase()))
              .slice(-80)
              .reverse()
              .map((m) => (
                <div className="point-row" key={m.id}>
                  <button
                    onClick={() => {
                      setTool(undefined)
                      changeReply(m.id)
                    }}
                  >
                    <strong>
                      {m.botId ? (state.bots.find((b) => b.id === m.botId)?.name ?? 'Bot') : 'You'} ·{' '}
                      {clock(m.createdAt)}
                    </strong>
                    <span>
                      {__BRANDED__
                        ? plainText(m.text.slice(0, 768)).replace(/\s+/g, ' ').trim().slice(0, 240)
                        : m.text.slice(0, 240)}
                    </span>
                  </button>
                  <button
                    className="icon"
                    title="Quote a passage"
                    aria-label="Quote a passage"
                    onClick={() => {
                      setTool(undefined)
                      pick({ id: m.id })
                    }}
                  >
                    <TextQuote size={16} />
                  </button>
                </div>
              ))}
            <p className="point-empty">No matching messages</p>
          </Panel>
        )}
        {openQuestion && question && asker && (
          <Questions
            key={question.id}
            draft={text}
            message={question}
            bot={asker}
            action={action}
            answers={responses[question.id] ?? []}
            update={(next) => setResponses((prev) => ({ ...prev, [question.id]: next }))}
            close={() => setQuestionId('')}
          />
        )}
        {scheduled && (
          <Suspense fallback={<div role="status">Opening schedule…</div>}>
            <ScheduleMessage
              from={{
                ...scheduled,
                saved: () => {
                  const live = drafts.get(thread.id)
                  if (
                    live?.text === scheduled.text &&
                    !live.sending &&
                    !live.outgoing &&
                    !live.files?.length &&
                    !live.replyTo &&
                    !live.comparison &&
                    !live.model
                  ) {
                    drafts.update(thread.id)
                    setText('')
                  }
                },
              }}
              bot={agent}
              thread={thread}
              action={action}
              close={() => setScheduled(undefined)}
            />
          </Suspense>
        )}
        {picker && canReply(byId.get(picker.id)) && (
          <PassagePicker
            message={byId.get(picker.id)!}
            initial={picker.initial}
            close={() => pick(undefined)}
            apply={(range) => {
              changeReply(picker.id, range)
              pick(undefined)
            }}
          />
        )}
        {setup && (
          <CompareSetup
            name={agent.name}
            allowed={available}
            selected={comparison}
            initial={model && variant ? { [model]: variant } : undefined}
            providers={state.providers}
            close={() => configure(false)}
            discard={() => {
              setComparison(undefined)
              configure(false)
              requestAnimationFrame(() => field.current?.focus())
            }}
            apply={(next) => {
              setModel('')
              // Keep the chosen effort only if Compare kept that exact model.
              const efforts = Object.fromEntries(next.models.flatMap((id) => {
                const level = comparison?.efforts?.[id] ?? (model === id ? effort : undefined)
                const value = comparison?.variants?.[id] ?? (model === id ? variant : undefined)
                return value && value === next.variants?.[id] && level && state.providers[id].efforts?.[value]?.includes(level)
                  ? [[id, level]] : []
              }))
              setComparison(Object.keys(efforts).length ? { ...next, efforts } : next)
              configure(false)
              requestAnimationFrame(() => field.current?.focus())
            }}
          />
        )}
        {runs.get(gallery)?.comparison && (
          <CompareAnswers
            run={runs.get(gallery)!}
            messages={byId}
            question={requests.get(gallery)?.text || ''}
            close={() => reviewAnswers('')}
            canvas={
              pending || listening || voicePrompt
                ? undefined
                : (id) => {
                    reviewAnswers('')
                    editAnswer(id)
                  }
            }
            jump={(id) => {
              reviewAnswers('')
              select(thread.id, { id })
            }}
          />
        )}
        {canvasMessage && (
          <Suspense
            fallback={
              <div role="status" className="pill">
                Opening canvas…
              </div>
            }
          >
            <WritingCanvas
              csrf={state.csrf}
              key={canvasMessage.id}
              message={canvasMessage}
              recovery={canvases}
              close={() => editAnswer('')}
              canAttach={!pending && files.length < maxFiles}
              attach={(file: File) => {
                if (pending || !acceptsFile(file)) return false
                addFiles([file])
                return true
              }}
              insert={(value: string) => !pending && insertExcerpt(value)}
            />
          </Suspense>
        )}
        {slack && slack.botId && canReply(slack) && (
          <Suspense fallback={<div role="status">Opening Slack draft…</div>}>
            <SlackDraft source={slack.text} close={() => reviewSlack('')} />
          </Suspense>
        )}
        {mail && mailEligible(mail) && (
          <Suspense
            fallback={
              <div role="status" className="pill">
                Opening draft…
              </div>
            }
          >
            <GmailDraft
              key={mail.id}
              csrf={state.csrf}
              message={mail}
              close={() => reviewMail('')}
              connect={() => {
                reviewMail('')
                connect('integrations')
              }}
            />
          </Suspense>
        )}
        {viewed && (
          <Suspense
            fallback={
              <div role="status" className="rp-note">
                Loading task…
              </div>
            }
          >
            <TaskActivity
              key={viewed.id}
              state={state}
              taskMessages={taskState.messages}
              run={viewed}
              action={action}
              edit={detail?.edit}
              select={(id, msg) => {
                inspect(undefined)
                select(id, msg ? { id: msg, fromPanel: true } : undefined)
                if (!msg) {
                  showPage(undefined)
                  requestAnimationFrame(() => bottom())
                }
              }}
              close={() => inspect(undefined)}
            />
          </Suspense>
        )}
        {tool === 'skills' && (
          <Suspense fallback={<div role="status">Opening skills…</div>}>
            <Skills
              skills={allSkills}
              action={action}
              {...skillChoice}
              close={() => setTool(undefined)}
              available={canUseSkill ? Math.max(0, 16000 - text.length - (text ? 2 : 0) - 92) : 0}
              apply={(selected) => {
                const skill = allSkills.find(
                  (s) => s.id === selected.id && s.revision === selected.revision && !s.archived,
                )
                if (!skill || !canUseSkill) return
                insertExcerpt('[Skill · ' + skill.name + ']\n' + skill.body)
              }}
            />
          </Suspense>
        )}
        {tool === 'tasks' && (
          <Suspense fallback={<div role="status">Opening team tasks…</div>}>
            <WorkBoard
              watch={watch}
              changeWatch={(next) => {
                setWatch(next)
                writeWatch(next)
              }}
              suggestion={suggestedTask}
              insert={
                !thread.group &&
                !pending &&
                !unconfirmedSend &&
                !files.length &&
                !text &&
                !replyTo &&
                !comparison &&
                !listening &&
                !voicePrompt
                  ? insertExcerpt
                  : undefined
              }
              csrf={state.csrf}
              thread={thread}
              agent={agent}
              action={action}
              ready={
                !thread.group &&
                agent.order.some((id) => state.providers[id]?.ready && !state.providers[id].quotaHold)
              }
              close={() => {
                suggestTask(undefined)
                setTool(undefined)
              }}
            />
          </Suspense>
        )}
        {(tool === 'voice' || tool === 'call') && !thread.group && (
          <Suspense
            fallback={
              <div role="status" className="pill">
                Opening voice mode…
              </div>
            }
          >
            <VoiceMode
              call={tool === 'call'}
              answerQuestions={setQuestionId}
              state={state}
              thread={thread}
              bot={agent}
              action={action}
              model={model || undefined}
              close={() => setTool(undefined)}
            />
          </Suspense>
        )}
        {tool === 'pages' && (
          <Suspense fallback={<div role="status">Opening pages…</div>}>
            <PrivatePages messages={state.messages} threadId={thread.id} close={() => setTool(undefined)} />
          </Suspense>
        )}
        {tool === 'files' && (
          <Suspense
            fallback={
              <div role="status" className="pill">
                Opening files…
              </div>
            }
          >
            <ChatFiles
              initial={previewFile}
              state={state}
              thread={thread}
              close={() => setTool(undefined)}
              jump={(id) => {
                setTool(undefined)
                select(thread.id, { id, fromPanel: true })
              }}
            />
          </Suspense>
        )}
        {tool === 'documents' && (
          <Suspense fallback={<div role="status">Opening documents…</div>}>
            <Documents
              threadId={thread.id}
              csrf={state.csrf}
              recovery={canvases}
              close={() => setTool(undefined)}
              canAttach={!pending && files.length < maxFiles}
              attach={(file: File) => {
                if (pending || !acceptsFile(file)) return false
                addFiles([file])
                return true
              }}
              insert={(value: string) => !pending && insertExcerpt(value)}
            />
          </Suspense>
        )}
        {tool === 'document' && (
          <Suspense
            fallback={
              <div className="pill" role="status">
                Opening document…
              </div>
            }
          >
            <DocumentReader
              csrf={state.csrf}
              close={closeDocument}
              insert={insertExcerpt}
              remaining={Math.max(0, 16000 - text.length - (text ? 2 : 0))}
              files={documentFiles}
            />
          </Suspense>
        )}
        {tool === 'apps' && (
          <Suspense
            fallback={
              <div className="pill" role="status">
                Opening apps…
              </div>
            }
          >
            <FromApps
              csrf={state.csrf}
              initialSlug={appChoice?.slug}
              initialQuery={appChoice?.query}
              remaining={16000 - text.length - (text ? 2 : 0) - appIntro.length}
              close={closeApps}
              connect={() => {
                closeApps()
                connect('integrations')
              }}
              insert={(value: string) => {
                if (appsBusy || staleApp || !insertExcerpt(appIntro + value)) return false
                if (resumeTask) changeReply(resumeTask)
                chooseApp(undefined)
                return true
              }}
            />
          </Suspense>
        )}
        {tool === 'image' && review && !connectionsOpen && (
          <Suspense fallback={<div role="status">Opening image review…</div>}>
            <ImageReview
              key={reviewKey + review.provider}
              {...review}
              resume={reviewDraft?.key === reviewKey ? reviewDraft.question : undefined}
              allowed={allowed.includes(review.provider)}
              state={state}
              close={() => {
                rememberQuestion(undefined)
                setTool(undefined)
              }}
              connect={(question) => {
                rememberQuestion({ key: reviewKey, question })
                connect(review.provider)
              }}
              send={(image) => void send(image)}
            />
          </Suspense>
        )}
        {tool === 'draw' && (
          <Sketch
            source={markupSource?.file}
            close={closeSketch}
            attach={(file) => {
              if (pending || !acceptsFile(file, markupSource?.key)) return false
              if (markupSource) {
                if (!files.some((item) => item.key === markupSource.key)) return false
                discard([markupSource])
                const replacement = { key: crypto.randomUUID(), file }
                setFiles((previous) =>
                  previous.map((item) => (item.key === markupSource.key ? replacement : item)),
                )
                setError('')
              } else addFiles([file])
              closeSketch()
              return true
            }}
          />
        )}
        {tool === 'record' && (
          <Recorder
            close={() => setTool(undefined)}
            attach={(file, transcript) => {
              if (pending || !acceptsFile(file) || (transcript && !insertExcerpt(transcript))) return false
              addFiles([file])
              return true
            }}
          />
        )}
        <header className="chat-head">
          <button
            className="icon mobile-only frost chat-back"
            aria-label="Conversations"
            aria-description={hasUnread ? 'Unread activity in another chat' : undefined}
            onClick={() => select('')}
          >
            {__BRANDED__ ? (
              <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
                <path d="M4 7h12M4 13h12" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
              </svg>
            ) : (
              <ArrowLeft size={18} />
            )}
            {hasUnread && <i className="dot" aria-hidden="true" />}
          </button>
          {!connected && (
            <button className="apps-link frost" onClick={() => connect()}>
              <span className="small-logos">
                {agent.order.map((id) => (
                  <i key={id}>
                    <ProviderLogo id={id} size={14} />
                  </i>
                ))}
              </span>
              Connect apps
            </button>
          )}
          {all.some((row) => row.attachments?.length) && (
            <button
              className="icon frost quick-files"
              aria-label="Chat files"
              title="Chat files"
              disabled={listening || voicePrompt}
              onClick={() => openFiles()}
            >
              <Files size={17} />
            </button>
          )}
          <div
            className="who frost"
            onContextMenu={
              !__BRANDED__ || phoneSize.matches
                ? undefined
                : (e) => {
                    e.preventDefault()
                    const { clientX, clientY } = e
                    openTools({ getBoundingClientRect: () => new DOMRect(clientX, clientY, 0, 0) })
                  }
            }
          >
            {!__BRANDED__ && (
              <button
                className="who-avatar"
                aria-label={thread.group ? 'Members' : 'Bot settings'}
                onClick={chooseBot}
                title={thread.group ? 'Members' : 'Bot settings'}
              >
                <Portrait thread={thread} bots={members} size={22} />
              </button>
            )}
            <button
              className="who-toggle"
              id="details-toggle"
              aria-controls={detailsOpen ? 'chat-details' : undefined}
              aria-expanded={detailsOpen}
              aria-label={thread.group ? 'Group details' : 'Bot details'}
              title={thread.title}
              onClick={() => {
                // The panel's own close button slides it away first.
                const leave =
                  __BRANDED__ && detailsOpen
                    ? document.querySelector<HTMLElement>('#chat-details button[aria-label="Close"]')
                    : null
                if (leave) leave.click()
                else changeDetails(!detailsOpen)
              }}
            >
              {__BRANDED__ && (
                <>
                  <span className="who-small">
                    <Portrait thread={thread} bots={members} size={24} />
                  </span>
                  <span className="who-large">
                    <Portrait thread={thread} bots={members} size={52} />
                  </span>
                </>
              )}
              <strong>{thread.title}</strong>
              {__BRANDED__ ? <ChevronRight size={14} strokeWidth={1.6} /> : <ChevronDown size={14} />}
            </button>
          </div>
          <div className="head-end">
            {!__BRANDED__ && (
              <button
                className="icon frost"
                aria-label={thread.group ? 'Shared computer' : 'Bot computer'}
                title={thread.group ? 'Shared computer' : agent.name + ' · Bot computer'}
                onClick={() => (thread.group ? connect('computer') : openComputer())}
              >
                <Monitor size={17} />
              </button>
            )}
            {(!__BRANDED__ || phoneSize.matches) && (
              <Popup
                label="Chat tools"
                side="bottom"
                className="icon frost"
                button={copyId === 'url' ? <Check size={18} /> : <MoreHorizontal size={17} />}
              >
                {tools}
              </Popup>
            )}
          </div>
        </header>
        {__BRANDED__ && (
          <Menu.Root open={!!toolsAt} onOpenChange={(open) => !open && openTools(undefined)} modal={false}>
            <Menu.Portal>
              <Menu.Positioner anchor={toolsAt} side="bottom" align="start" collisionPadding={10} className="menu-pos">
                <Menu.Popup className="menu" aria-label="Chat tools">
                  {tools}
                </Menu.Popup>
              </Menu.Positioner>
            </Menu.Portal>
          </Menu.Root>
        )}
        {finding > 0 && (
          <FindBar
            messages={all}
            asked={finding}
            show={(hit) => showFound?.(hit)}
            light={light}
            close={closeFind}
          />
        )}
        <div
          className="stream"
          data-resumed={range?.resume ? '' : undefined}
          ref={list}
          onScroll={(e) => {
            const el = e.currentTarget
            // A scroll event queued by bottom() can arrive after a decoded
            // attachment has enlarged the transcript, before the resize observer.
            // A reader scrolling up moves away from the previous offset.
            const distance = el.scrollHeight - el.clientHeight - el.scrollTop
            if (
              !focus &&
              follow.current &&
              end === rows.length &&
              distance > 1 &&
              (el.scrollTop >= lastBottom.current - 1 ||
                // A font, image or row above changed height before this event.
                (__BRANDED__ && el.scrollHeight - el.clientHeight !== lastSize.current))
            ) {
              bottom()
              return
            }
            if (!follow.current && resizing(el)) return
            follow.current = end === rows.length && distance <= 1
            if (follow.current) lastBottom.current = el.scrollTop
            // Hold the start of the visible batch while new turns arrive.
            else if (!__BRANDED__ && !range && !focus) gently(() => showPage({ first, focus }))
            gently(() => promptJump((old) => (follow.current ? '' : old || 'Jump to latest')))
          }}
        >
          {!drawnRows.length && !openCards ? (
            <div className="intro">
              <Portrait thread={thread} bots={members} size={60} />
              <h1>{thread.title}</h1>
              <p>
                {thread.group
                  ? 'Mention a bot or use @everyone.'
                  : connected
                    ? 'Send a message to start the conversation.'
                    : 'Connect a subscription to start chatting.'}
              </p>
              {!connected ? (
                <button className="pill primary" onClick={() => connect()}>
                  <Blocks size={16} />
                  Connect apps
                </button>
              ) : (
                <button className="pill" onClick={chooseBot}>
                  {thread.group ? 'View members' : 'Bot settings'}
                </button>
              )}
            </div>
          ) : (
            <div className="transcript" role="log" aria-label="Messages">
              {!__BRANDED__ && first > 0 && (
                <button className="pill history-page" onClick={earlier}>
                  Earlier messages
                </button>
              )}
              {drawRows((m, before, next) => {
                const own = !m.botId
                const sent = m.id !== waitingId
                const bot = state.bots.find((b) => b.id === m.botId)
                const separate =
                  !before ||
                  labelDate(before.createdAt) !== labelDate(m.createdAt) ||
                  m.createdAt - before.createdAt > 60 * 60 * 1000
                const run = runs.get(m.runId)
                const excludedSource = run?.blockedBy ? requests.get(run.blockedBy) : undefined
                const plan = run?.comparison
                const summary = plan?.final === m.id
                const recipient = run?.imageProvider ?? 'chatgpt'
                const available = run?.visual ? state.providers[recipient].ready : connected
                const provider = run?.visual
                  ? recipient
                  : (m.provider ?? (summary ? plan?.writer : plan?.answers.find((a) => a.id === m.id)?.model))
                const fresh = __BRANDED__ && m.id === unseen
                const dated = __BRANDED__ ? opensBlock(m, before) : separate
                // A routine receipt separates this reply from the next one.
                const near = (a: Message, b: Message) =>
                  !a.routineResult && !a.routineChanges?.length && !b.routineResult &&
                  (b.createdAt - a.createdAt < 180000 || (__BRANDED__ && a.runId === b.runId && !opensBlock(b, a)))
                const cont = before?.botId === m.botId && !separate && !fresh && near(before, m)
                const leads =
                  !!next &&
                  next.botId === m.botId &&
                  !(__BRANDED__ && next.id === unseen) &&
                  near(m, next) &&
                  !(own && next.context?.length === 1) &&
                  labelDate(next.createdAt) === labelDate(m.createdAt)
                if (__BRANDED__ && talk?.lines.has(m.id))
                  return (
                    <BotLine
                      {...{ id: m.id, talk, door, bots: state.bots }}
                      key={m.id}
                      day={dated && labelDate(m.createdAt) + ' ' + clock(m.createdAt)}
                      place={m.id === spot ? focusedMessage : undefined}
                    />
                  )
                // Progress is a real bubble, but has no separate worker ID to
                // quote, react to or edit. Mention links remain interactive.
                if (m.id.startsWith('update:'))
                  return (
                    <div className={'turn' + (cont ? ' continuation' : '') + (leads ? ' leads' : '') + (dated ? ' dated' : '')} key={m.id}>
                      {dated && <div className="day">{labelDate(m.createdAt)} {clock(m.createdAt)}</div>}
                      {thread.group && !cont && bot && (
                        <div className="message-route turn-name" style={{ '--bot': botColor(bot) } as CSSProperties}>
                          <OpenBot bot={bot} threads={state.threads} open={select}><bdi>{bot.name}</bdi></OpenBot>
                        </div>
                      )}
                      <article className="theirs work-update">
                        {thread.group && bot && (
                          <span className="turn-bot">
                            {!leads && <OpenBot avatar bot={bot} threads={state.threads} open={select}><Avatar bot={bot} size={20} /></OpenBot>}
                          </span>
                        )}
                        <div className="bubble"><div className="msg">
                          <Answer text={m.text} sender={m.botId ?? undefined} />
                        </div></div>
                      </article>
                    </div>
                  )
                const swapped = m.selectedVariant && m.variant && m.selectedVariant !== m.variant
                const answerName = !provider ? '' : (m.variant
                  ? modelName(provider, m.variant, state.providers[provider])
                  : names[provider] + ' · Model not reported') + (swapped || m.fallbackFrom ? ' · Fallback' : '')
                const answerEffort = m.effort ? ' · ' + effortName(m.effort) : ''
                const detail = m.fallbackFrom || m.selectedVariant || m.modelSource || m.effort || m.variant || (run?.variants && provider) || plan || (m.route && m.route.length > 1)
                const typing = m.status === 'working'
                const peer = state.bots.find((b) => b.id === (m.handoffTo ?? m.handoffFrom))
                const routed = !!(
                  peer ||
                  (bot && (thread.group || !thread.botIds.includes(bot.id))) ||
                  m.formerBotName ||
                  (bot && before?.handoffFrom)
                )
                const showRoute = !typing && !own && routed && (!cont || !!peer || !!before?.handoffTo)
                const original = own && run?.revisionOf ? requests.get(run.revisionOf) : undefined
                const pause = m.status === 'paused' && run?.status === 'paused'
                const selected = focus?.id === m.id
                const document = showsAsPage(m, requests.get(m.runId))
                const inline = inlinePages.has(m.id) || !!(selected && pattern)
                const compact = document && !inline
                const link =
                  __BRANDED__ && own && sent && !m.attachments?.length && !(selected && pattern)
                    ? cardLink(m.text)
                    : undefined
                const quoted = own && m.context?.length === 1 ? m.context[0] : undefined
                const evidence = m.context?.map((id) => byId.get(id)).filter((row) => !!row)
                return (
                  <div
                    className={
                      'turn' +
                      (cont && !showRoute && !(__BRANDED__ && quoted) ? ' continuation' : '') +
                      (leads ? ' leads' : '') +
                      (__BRANDED__ && m.reactions?.length ? ' reacted' : '') +
                      (__BRANDED__ && dated ? ' dated' : '') +
                      (__BRANDED__ && showRoute && thread.group ? ' named' : '') +
                      (fresh ? ' fresh' : '')
                    }
                    key={__BRANDED__ && typing && m.progress?.phase !== 'computer'
                      ? 'working:' + m.botId : talk?.turns.get(m.id) ?? m.id}
                    // Read out once, when its own row takes over.
                    aria-live={sent ? undefined : 'off'}
                  >
                    {dated && (
                      <div className="day">
                        {labelDate(m.createdAt)}
                        {__BRANDED__ ? ' ' + clock(m.createdAt) : <span>{clock(m.createdAt)}</span>}
                      </div>
                    )}
                    {fresh && <UnreadLine />}
                    {showRoute && (
                      <div
                        className={
                          __BRANDED__ && thread.group ? 'message-route turn-name' : 'message-route'
                        }
                        style={bot && ({ '--bot': botColor(bot) } as CSSProperties)}
                      >
                        {!(__BRANDED__ && thread.group) && 'Message from'}
                        {bot && !(__BRANDED__ && thread.group) && <Avatar bot={bot} size={16} />}
                        {__BRANDED__ && thread.group ? (
                          <OpenBot bot={bot} threads={state.threads} open={select}>
                            <bdi>{bot?.name ?? m.formerBotName ?? 'Bot'}</bdi>
                          </OpenBot>
                        ) : (
                          <bdi>{bot?.name ?? m.formerBotName ?? 'Bot'}</bdi>
                        )}
                        {peer && (
                          <>
                            to
                            <Avatar bot={peer} size={16} />
                            <bdi>{peer.name}</bdi>
                          </>
                        )}
                      </div>
                    )}
                    {__BRANDED__ && !thread.group && !own && m.connectRequest && (canReply(m) || m.connected) && (
                      <ConnectCard
                        slug={m.connectRequest}
                        messageId={m.id}
                        botName={bot?.name ?? 'Your bot'}
                        connected={m.connected}
                        onNeedsKey={() => {
                          showBoxed('')
                          openBox({ ...composioSeed, key: Date.now() })
                        }}
                        onManage={(slug) => connect({ app: slug })}
                      />
                    )}
                    {__BRANDED__ &&
                      !thread.group &&
                      !own &&
                      m.vaultRequest &&
                      (canReply(m) || m.vaultRequest.saved) && (
                        <VaultAsk
                          asked={m.vaultRequest}
                          messageId={m.id}
                          botName={bot?.name ?? 'Your bot'}
                          csrf={state.csrf}
                          enabled={!!state.vaultEnabled}
                          action={action}
                        />
                      )}
                    {__BRANDED__ && quoted && (
                      <div className="sent-quote">{quote(quoted, false, m.quoteRange, m.runId)}</div>
                    )}
                    <article
                      className={
                        own ? 'mine' : typing ? 'theirs is-typing' : compact ? 'theirs is-page' : 'theirs'
                      }
                      title={__BRANDED__ ? undefined : clock(m.createdAt)}
                      ref={selected ? focusedMessage : undefined}
                      aria-current={selected && !focus.quiet ? 'location' : undefined}
                      tabIndex={selected ? -1 : undefined}
                      onKeyDown={
                        __BRANDED__
                          ? (e) => {
                              if (e.key !== 'ContextMenu' && !(e.shiftKey && e.key === 'F10')) return
                              e.preventDefault()
                              const over = e.target as Element
                              showAll(over === e.currentTarget ? (over.querySelector('.bubble') ?? over) : over, m)
                            }
                          : undefined
                      }
                    >
                      {__BRANDED__ && thread.group && bot && !typing && (
                        <span className="turn-bot">
                          {!leads && (
                            <OpenBot avatar bot={bot} threads={state.threads} open={select}>
                              <Avatar bot={bot} size={20} />
                            </OpenBot>
                          )}
                        </span>
                      )}
                      <div
                        className={link ? 'bubble rl-holder' : 'bubble'}
                        onPointerMove={cancelPress}
                        onPointerUp={() => cancelPress()}
                        onPointerCancel={() => cancelPress()}
                        onPointerDown={(e) => {
                          startPress(e, m)
                          selecting.current = window.getSelection()?.isCollapsed === false
                          selectedText.current = { id: m.id, initial: selectedPassage(e.currentTarget, m) }
                        }}
                        onClick={(e) => showActions(e, m)}
                        onContextMenu={(e) => showActions(e, m)}
                      >
                        {m.botRemoval && (
                          <button type="button" className="pill" onClick={() => void confirmRemoval(m)}>
                            Delete {m.botRemoval.name}
                          </button>
                        )}
                        {original && (
                          <button
                            className="receipt original-request"
                            onClick={() => select(original.threadId, { id: original.id })}
                          >
                            <History size={13} />
                            View previous request
                          </button>
                        )}
                        {own && plan && (
                          <button
                            className="receipt original-request compare-open"
                            aria-label="Compare answers"
                            onClick={() => reviewAnswers(m.runId)}
                          >
                            <Columns2 size={14} /> Compare {plan.models.length} answers{' '}
                            <ChevronRight size={13} />
                          </button>
                        )}
                        {provider && !typing && detail && (
                          <button
                            className="receipt"
                            onClick={() => inspect({ id: m.runId })}
                            title={answerName + answerEffort + ' · Task activity'}
                            aria-label={
                              m.route && m.route.length > 1
                                ? 'Models used'
                                : 'Task activity · ' + answerName + answerEffort
                            }
                          >
                            {m.route && m.route.length > 1 ? (
                              m.route.map((id, index, route) => index === route.length - 1 ? answerName : names[id]).join(' → ') + answerEffort
                            ) : (
                              <>
                                <ProviderLogo id={provider} size={13} />
                                {summary && 'Synthesis · '}
                                {answerName + answerEffort}
                              </>
                            )}
                            <ChevronRight size={12} />
                          </button>
                        )}
                        {!__BRANDED__ && quoted && quote(quoted, false, m.quoteRange, m.runId)}
                        {run?.visual && m.attachments?.length ? (
                          <div className="recall-status">
                            <ScanEye size={14} />
                            Image request · {names[recipient]} only
                          </div>
                        ) : null}
                        {!!m.attachments?.length &&
                          (__BRANDED__ && !own ? (
                            <BotFiles
                              items={m.attachments}
                              csrf={state.csrf}
                              open={listening || voicePrompt ? undefined : openFiles}
                            />
                          ) : (
                            <SharedFiles
                              items={m.attachments}
                              preview={listening || voicePrompt ? undefined : openFiles}
                            />
                          ))}
                        {!sent && !!waiting?.files?.length && (
                          <WaitingFiles files={waiting.files} uploaded={sending ? uploaded : undefined} />
                        )}
                        {document && (
                          <div className="page-tile">
                            <button
                              type="button"
                              className="chat-page-card"
                              aria-label={'Open page · ' + pageTitle(m.text)}
                              title={pageTitle(m.text)}
                              onClick={() => openPage(m.id)}
                            >
                              <span className="page-glyph" aria-hidden="true" />
                              <span>
                                <strong dir="auto">{pageTitle(m.text)}</strong>
                                <small>Page · {fileSize(new Blob([m.text]).size)}</small>
                              </span>
                            </button>
                            <button
                              type="button"
                              className="icon"
                              aria-label={inline ? 'Collapse page in chat' : 'Read page in chat'}
                              title={inline ? 'Collapse page in chat' : 'Read page in chat'}
                              aria-expanded={inline}
                              disabled={!!(selected && pattern)}
                              onClick={() =>
                                setInlinePages((old) => {
                                  const next = new Set(old)
                                  if (inline) next.delete(m.id)
                                  else next.add(m.id)
                                  return next
                                })
                              }
                            >
                              <ChevronDown size={15} />
                            </button>
                          </div>
                        )}
                        {typing ? (
                          <>
                            <Working
                              message={m}
                              bot={bot}
                              asks={asks(m)}
                              inspect={() => {
                                if (m.runId) inspect({ id: m.runId })
                                else inspectSend.current = draft?.outgoing?.id
                              }}
                            />
                            {m.progress?.phase === 'computer' && (
                              <UsingComputer
                                message={m}
                                name={bot?.name ?? 'A bot'}
                                stop={() => void act('stop', m.runId)}
                                resume={() => action({ type: 'continueComputer', runId: m.runId })}
                              />
                            )}
                          </>
                        ) : compact ? null : (
                          <div className="msg">
                            {pause && run.retiredSource ? (
                              'This task used an older copy. Stop it and ask again.'
                            ) : pause &&
                              m.text === 'No subscription available. Check your accounts or resume later.' ? (
                              (plan || run?.visual) && provider ? (
                                state.providers[provider].ready ? (
                                  'Choose Resume to try ' + names[provider] + ' again.'
                                ) : (
                                  'Connect ' + names[provider] + ', then choose Resume.'
                                )
                              ) : connected ? (
                                'You’re connected. Choose Resume to get a reply.'
                              ) : (
                                'Connect a subscription so ' + (bot?.name || 'your bot') + ' can reply.'
                              )
                            ) : !own && m.status === 'done' ? (
                              <Answer
                                sender={m.botId ?? undefined}
                                text={
                                  m.handoffTo && peer && m.text.startsWith('@' + peer.name + ' ') && !selected
                                    ? m.text.slice(peer.name.length + 2)
                                    : m.text
                                }
                                pattern={selected ? pattern : undefined}
                              />
                            ) : link ? (
                              <LinkCard url={link} messageId={m.id} csrf={state.csrf} />
                            ) : selected ? (
                              highlight(m.text, pattern)
                            ) : own ? (
                              <Mentions text={m.text} />
                            ) : (
                              m.text
                            )}
                          </div>
                        )}
                        {m.avatarReview && (
                          <ChatAvatar plan={m.avatarReview} id={m.id} action={action} bots={state.bots} />
                        )}
                        {m.status === 'done' && (
                          <MessageReactions
                            message={m}
                            bots={state.bots}
                            action={action}
                            open={reactionId === m.id}
                            close={() => reactTo('')}
                          />
                        )}
                        {!thread.group && !own && m.appRequest && canReply(m) && (
                          <AppRequest
                            slug={m.appRequest}
                            messageId={m.id}
                            disabled={appsBusy}
                            open={openApps}
                          />
                        )}
                        {m.clarification && canReply(m) && (
                          <QuestionButton
                            answer={
                              m.clarification.answeredBy
                                ? requests.get(m.clarification.answeredBy)?.text
                                : undefined
                            }
                            message={m}
                            open={() => {
                              const answered = m.clarification?.answeredBy
                              if (answered) {
                                const request = requests.get(answered)
                                if (request) select(thread.id, { id: request.id })
                              } else setQuestionId(m.id)
                            }}
                          />
                        )}
                        {m.draftState && mailEligible(m) && (
                          <button className="recall-link" onClick={() => reviewMail(m.id)}>
                            <Mail size={14} />
                            {m.draftState === 'saved'
                              ? 'Gmail draft saved'
                              : m.draftState === 'saving'
                                ? 'Saving draft…'
                                : 'Check Gmail draft'}
                            <ChevronRight size={13} />
                          </button>
                        )}
                        {!__BRANDED__ && !quoted && m.status === 'done' && !!evidence?.length && (
                          <Popup
                            className="recall-link"
                            variant="recall-sources"
                            label="Earlier messages in context"
                            align="start"
                            button={
                              <>
                                <History size={14} />
                                {evidence.length} earlier {evidence.length === 1 ? 'message' : 'messages'}
                                <ChevronDown size={13} />
                              </>
                            }
                          >
                            <div className="recall-title">Earlier messages shared with the bot</div>
                            {evidence.map((source) => (
                              <Menu.Item key={source.id} onClick={() => select(thread.id, { id: source.id })}>
                                <span>
                                  <small>
                                    {labelDate(source.createdAt)} · {clock(source.createdAt)}
                                  </small>
                                  <span>{source.text}</span>
                                </span>
                                <ChevronRight size={14} />
                              </Menu.Item>
                            ))}
                          </Popup>
                        )}
                        {pause && (
                          <div className="ops">
                            {!run.retiredSource && !available && (
                              <button
                                className="pill primary"
                                onClick={() => connect(run.visual ? recipient : undefined)}
                              >
                                {run.visual ? 'Connect ' + names[recipient] : 'Connect subscription'}
                              </button>
                            )}
                            {!run.retiredSource && (
                              <button
                                className={'pill' + (available ? ' primary' : '')}
                                disabled={run.visual && !available}
                                onClick={() => act('resume', run.id)}
                              >
                                {run.visual ? 'Resume image with ' + names[recipient] : 'Resume'}
                              </button>
                            )}
                            <button className="pill" onClick={() => act('stop', run.id)}>
                              Stop
                            </button>
                          </div>
                        )}
                        {!own && failedTurn.get(m.runId) === m.id && canSendAgain(m.runId) && (
                          <div className="ops">
                            <button
                              className="pill"
                              disabled={resendBusy}
                              onClick={() => void sendAgain(m.runId)}
                            >
                              <RotateCw size={15} />
                              Send again
                            </button>
                          </div>
                        )}
                      </div>
                      {inlineTask?.id === m.id && (
                        <div className="typing-tools">
                          {singleTask && (
                            <button
                              type="button"
                              className="icon"
                              aria-label="Stop task"
                              title="Stop task"
                              onClick={() => act('stop', singleTask.run.id)}
                            >
                              <Square size={11} fill="currentColor" />
                            </button>
                          )}
                          <button
                            type="button"
                            className="icon"
                            aria-label="Current tasks"
                            title="Current tasks"
                            aria-haspopup="dialog"
                            onClick={() => showTasks(true)}
                          >
                            <ListChecks size={15} />
                          </button>
                        </div>
                      )}
                      {sent && !typing && (m.text || m.attachments?.length) && (
                        <>
                          <div className="message-controls">
                            <Menu.Trigger
                              handle={quickMenu}
                              payload={{ message: m, compact: false, react: __BRANDED__ && !phoneSize.matches }}
                              id={'quick-' + m.id}
                              onClick={(e) => {
                                if (__BRANDED__ && e.altKey) showAll(e.currentTarget, m)
                              }}
                              className="icon"
                              title="React"
                              aria-label="React"
                            >
                              {__BRANDED__ ? <SmileMark size={15} /> : <SmilePlus size={15} />}
                            </Menu.Trigger>
                            <button
                              className="icon"
                              disabled={!canReply(m) || pending}
                              title="Reply"
                              aria-label="Reply"
                              data-tip={
                                __BRANDED__ ? 'Reply to ' + (bot?.name ?? 'your') + ' message' : undefined
                              }
                              onClick={() => changeReply(m.id)}
                            >
                              {__BRANDED__ ? <ReplyArrow size={15} own={own} /> : <Reply size={15} />}
                            </button>
                            <Menu.Trigger
                              handle={quickMenu}
                              payload={{ message: m, compact: true }}
                              onClick={(e) => {
                                if (__BRANDED__ && e.altKey) showAll(e.currentTarget, m)
                              }}
                              className="icon"
                              title="More"
                              aria-label="More message options"
                              data-tip={__BRANDED__ ? 'More' : undefined}
                            >
                              {copyId === m.id ? <Check size={15} /> : <MoreHorizontal size={15} />}
                            </Menu.Trigger>
                          </div>
                          <Menu.Trigger
                            handle={messageMenu}
                            payload={m}
                            onPointerDownCapture={(e) => {
                              selectedText.current = {
                                id: m.id,
                                initial: selectedPassage(e.currentTarget, m),
                              }
                            }}
                            className="icon message-tools"
                            id={'tools-' + m.id}
                            title="Message actions"
                            aria-label={copyId === m.id ? 'Copied' : 'Message actions'}
                          >
                            {copyId === m.id ? <Check size={16} /> : <Settings2 size={16} />}
                          </Menu.Trigger>
                        </>
                      )}
                    </article>
                    {!own && m.postiz && <PostizCard message={m} action={action} />}
                    {!own && m.approval && <ApprovalCard message={m} action={action} />}
                    {!own && !typing && !!m.steps?.length && <ToolSteps steps={m.steps} />}
                    {!own && !typing && m.routineChanges?.map((change, i) => (
                      <RoutineLabel
                        key={i}
                        label={change.kind === 'created' ? 'Created routine' : 'Updated routine'}
                        title={change.title}
                      />
                    ))}
                    {m.routineResult && (
                      <RoutineLabel
                        label="Ran routine"
                        title={state.routines?.find((r) => r.id === run?.routineId)?.title}
                      />
                    )}
                    {!own && run?.boardTask && run.threadId === thread.id &&
                      run.status !== 'working' && lastInRun.get(m.runId) === m.id && (
                        <div className="recall-status project-receipt">
                          <ListChecks size={14} />
                          <button onClick={() => setTool('tasks')}>Team tasks</button>
                          <span>
                            {run.boardTask.sync === 'synced'
                              ? run.status === 'done'
                                ? 'Sent for review'
                                : 'Marked blocked'
                              : run.status === 'paused' && run.boardTask.sync !== 'check'
                                ? 'Paused'
                                : 'Check task status'}
                          </span>
                        </div>
                      )}
                    {!sent && stuck && <Unsent again={sendWaiting} remove={() => {
                      discard(waiting?.files)
                      release()
                    }} busy={openingDrafts} />}
                    {own && m.steer && (m.steer === 'seen' || run?.status === 'working') && (
                      <div className="recall-status steer-status">
                        {m.steer === 'seen' ? <Check size={14} /> : <Clock3 size={14} />}
                        <span role="status">
                          {m.steer === 'seen'
                            ? 'Seen while working'
                            : (steeredBot(m.runId) ?? 'The team') + ' will see this at its next step'}
                        </span>
                        {m.steer === 'waiting' && (
                          <button
                            type="button"
                            aria-label="Cancel this message"
                            onClick={() => void action({ type: 'stop', runId: m.runId, waitingOnly: true }).catch((e) => setError(failure(e)))}
                          >
                            Cancel
                          </button>
                        )}
                      </div>
                    )}
                    {lastInRun.get(m.runId) === m.id && run?.recallBlocked && (
                      <div className="recall-status">
                        <EyeOff size={13} />
                        {run.retiredSource
                          ? 'Earlier shared content stays out of recall'
                          : 'A source exchange is excluded from recall'}
                        {excludedSource && excludedSource.threadId === thread.id && (
                          <button onClick={() => select(thread.id, { id: excludedSource.id })}>
                            Show source
                          </button>
                        )}
                      </div>
                    )}
                    {lastInRun.get(m.runId) === m.id && run?.excluded && (
                      <div className="recall-status" role="status">
                        <EyeOff size={13} /> Exchange excluded from recall
                        {!run.retiredSource && ['done', 'stopped', 'error'].includes(run.status) && (
                          <button onClick={() => act('setRecall', m.runId, false)}>Restore</button>
                        )}
                      </div>
                    )}
                    {lastInRun.get(m.runId) === m.id &&
                      [...(related.get(m.runId) ?? [])].map((id) => (
                        <button className="handoff" key={id} onClick={() => select(id)}>
                          <Users size={14} />
                          Open {state.threads.find((t) => t.id === id)?.title}
                          <ChevronRight size={14} />
                        </button>
                      ))}
                  </div>
                )
              })}
              {end < rows.length && (
                <button
                  className="pill history-page"
                  onClick={() =>
                    showPage({ focus, first, resume: range?.resume, end: end + batch >= rows.length ? undefined : end + batch })
                  }
                >
                  Later messages
                </button>
              )}
              {end === rows.length && (
                <NeedsYou
                  approvals={thread.approvals}
                  signIns={thread.signIns}
                  bots={state.bots}
                  thread={thread}
                  csrf={state.csrf}
                  latest={latest && [latest.id, latest.status, latest.text.length].join()}
                  action={action}
                />
              )}
            </div>
          )}
        </div>
        {advanced && (
          <button className="pill choose-message" onClick={() => chooseMessage(false)}>
            Select a message for more tools · Cancel
          </button>
        )}
        <Menu.Root
          handle={quickMenu}
          modal={false}
          onOpenChange={(open, details) => {
            // Lifting the finger keeps the menu. Escape or a choice still closes it.
            if (!open && press.current?.opened && !['escape-key', 'item-press'].includes(details.reason))
              return details.cancel()
            if (open && details.reason === 'trigger-press') {
              // With Option held, the click that follows shows all actions.
              if (__BRANDED__ && 'altKey' in details.event && details.event.altKey) return details.cancel()
              pointed.current = false
            }
            if (!open) positionMenu(undefined)
          }}
        >
          {({ payload }) => {
            const m = payload && byId.get(payload.message.id)
            if (!m || !payload) return null
            const value = m.text || m.attachments?.map((a) => a.name).join('\n') || ''
            // Beside the last bubble: the smiley opens only the reactions, below it.
            const pill = payload.react && !menuPoint
            const beside = __BRANDED__ && !menuPoint
            return (
              <Menu.Portal>
                <Menu.Positioner
                  anchor={menuPoint}
                  side={menuPoint || pill ? 'bottom' : 'top'}
                  align={menuPoint || beside ? 'start' : 'center'}
                  sideOffset={beside ? 3 : __BRANDED__ ? 0 : 5}
                  collisionPadding={10}
                  // At the edge of the window these slide over and keep their side.
                  collisionAvoidance={beside ? { side: 'flip', align: 'shift' } : undefined}
                  className="menu-pos"
                >
                  <Menu.Popup
                    className={
                      'menu quick-actions' +
                      (pill ? ' reaction-pill' : beside && payload.compact ? ' beside' : '')
                    }
                    finalFocus={afterMenu}
                  >
                    {!payload.compact && (
                      <>
                        {m.status === 'done' && (
                          <>
                            <div className="quick-reactions">
                              {(__BRANDED__ ? ['👍', '❤️', '🎉', '👎', '😂'] : ['👍', '👎', '❤️', '😂', '🎉']).map((emoji) => (
                                <Menu.Item
                                  key={emoji}
                                  aria-label={'React ' + emoji}
                                  data-selected={m.reactions?.some((r) => !r.botId && r.emoji === emoji) || undefined}
                                  disabled={pending}
                                  onClick={() => void quickReact(m, emoji)}
                                >
                                  {emoji}
                                </Menu.Item>
                              ))}
                              <Menu.Item
                                aria-label="More reactions"
                                disabled={pending}
                                onClick={() => reactTo(m.id)}
                              >
                                {__BRANDED__ ? <SmileAddMark /> : <SmilePlus />}
                              </Menu.Item>
                            </div>
                            {!pill && <Menu.Separator />}
                          </>
                        )}
                        {!(pill && m.status === 'done') && (
                          <Menu.Item
                            disabled={!canReply(m) || pending}
                            onClick={() => changeReply(m.id)}
                            {...replyByTouch(m.id, quickMenu)}
                          >
                            {__BRANDED__ ? <ReplyArrow own={!m.botId} /> : <Reply />}
                            Reply
                          </Menu.Item>
                        )}
                      </>
                    )}
                    {!pill && (
                      <Menu.Item disabled={!value} onClick={() => copy(value, m.id)}>
                        {__BRANDED__ ? <CopyMark /> : <Copy />}
                        Copy
                      </Menu.Item>
                    )}
                    {__BRANDED__ && !pill && (
                      <Menu.Item onClick={() => copy(m.runId, m.id)}>
                        <HashMark />
                        Copy request ID
                      </Menu.Item>
                    )}
                    {!pill && (!__BRANDED__ || !!m.botId || phoneSize.matches) && (
                      <Menu.Item
                        disabled={!supported || !m.text || listening || voicePrompt}
                        onClick={() => read(m.text, undefined, m.botId ?? undefined)}
                      >
                        {__BRANDED__ ? <SpeakerMark /> : <Volume2 />}
                        {__BRANDED__ ? 'Read aloud' : 'Read Aloud'}
                      </Menu.Item>
                    )}
                    {/* With a mouse or keyboard, Option or Shift+F10 opens the rest. */}
                    {__BRANDED__ && (phoneSize.matches || menuPoint?.touch) && (
                      <>
                        <Menu.Item onClick={() => requestAnimationFrame(() => messageMenu.open('tools-' + m.id))}>
                          <MoreHorizontal />
                          More actions
                        </Menu.Item>
                        <div className="quick-time">
                          {labelDate(m.createdAt)} {clock(m.createdAt)}
                        </div>
                      </>
                    )}
                  </Menu.Popup>
                </Menu.Positioner>
              </Menu.Portal>
            )
          }}
        </Menu.Root>
        <Menu.Root
          handle={messageMenu}
          modal={false}
          onOpenChange={(open, { reason }) => {
            if (open && reason === 'trigger-press') pointed.current = false
            if (__BRANDED__ && (!open || reason === 'trigger-press')) positionActions(undefined)
            holder.current?.tools(open, reason)
          }}
        >
          {({ payload: m }) =>
            m && (
              <Menu.Portal container={heldTools.current ?? undefined}>
                <Menu.Positioner
                  anchor={__BRANDED__ ? actionPoint : undefined}
                  side={__BRANDED__ && actionPoint && !actionPoint.above ? 'bottom' : 'top'}
                  align={__BRANDED__ && actionPoint ? 'start' : 'center'}
                  sideOffset={!__BRANDED__ || !actionPoint ? 6 : actionPoint.above ? 4 : 0}
                  collisionPadding={10}
                  className="menu-pos"
                >
                  <Menu.Popup className="menu rg-message-actions" finalFocus={afterMenu}>
                    {!heldTools.current && canReply(byId.get(m.id)) && (
                      <Menu.Item
                        disabled={pending}
                        onClick={() => changeReply(m.id)}
                        {...replyByTouch(m.id, messageMenu)}
                      >
                        <Reply />
                        Reply
                      </Menu.Item>
                    )}
                    {canReply(byId.get(m.id)) && (
                      <Menu.Item
                        disabled={pending || listening || voicePrompt}
                        onClick={() => {
                          pick({
                            id: m.id,
                            initial:
                              selectedText.current?.id === m.id ? selectedText.current.initial : undefined,
                          })
                          selectedText.current = undefined
                        }}
                      >
                        <TextQuote />
                        Quote a passage
                      </Menu.Item>
                    )}
                    {!heldTools.current && m.status === 'done' && (
                      <Menu.Item disabled={pending || listening || voicePrompt} onClick={() => reactTo(m.id)}>
                        <SmilePlus /> React
                      </Menu.Item>
                    )}
                    {!heldTools.current && m.text && (
                      <Menu.Item onClick={() => copy(m.text, m.id)}>
                        <Copy />
                        Copy message
                      </Menu.Item>
                    )}
                    <Menu.Item onClick={() => copy(location.origin + chatPath(thread.id, m.id), m.id)}>
                      <Link2 />
                      Copy private message link
                    </Menu.Item>
                    {!heldTools.current && m.botId && m.status === 'done' && m.text && supported && (
                      <Menu.Item
                        disabled={listening || voicePrompt}
                        onClick={() => read(m.text, undefined, m.botId ?? undefined)}
                      >
                        <Volume2 />
                        Read aloud
                      </Menu.Item>
                    )}
                    {m.status === 'done' && m.text.trim() && (
                      <Menu.Item
                        disabled={pending || listening || voicePrompt}
                        onClick={() => editAnswer(m.id)}
                      >
                        <FilePenLine />
                        Open in canvas
                      </Menu.Item>
                    )}
                    {canOpenPage(m) && (
                      <Menu.Item onClick={() => openPage(m.id)}>
                        <BookOpenText /> Open as page
                      </Menu.Item>
                    )}
                    {m.status === 'done' && m.text.trim() && state.skills && (
                      <Menu.Item
                        disabled={!canUseSkill || m.text.length > 12000}
                        onClick={() => openSkills({ source: m.text })}
                      >
                        <BookOpenCheck />
                        {m.text.length > 12000 ? 'Skill · 12,000 characters max' : 'Save as skill'}
                      </Menu.Item>
                    )}
                    {m.botId && canReply(m) && (
                      <Menu.Item disabled={listening || voicePrompt} onClick={() => reviewSlack(m.id)}>
                        <FilePenLine /> Draft for Slack
                      </Menu.Item>
                    )}
                    {mailEligible(m) && (
                      <Menu.Item disabled={listening || voicePrompt} onClick={() => reviewMail(m.id)}>
                        <Mail />
                        {m.draftState ? 'Gmail draft receipt' : 'Create Gmail draft'}
                      </Menu.Item>
                    )}
                    {m.botId &&
                      m.status === 'done' &&
                      !runs.get(m.runId)?.boardTask &&
                      !runs.get(m.runId)?.visual && (
                        <Menu.Item
                          onClick={() => {
                            chooseTrace(m.id)
                            setTool('memory')
                          }}
                        >
                          <History /> Chat memory sources
                        </Menu.Item>
                      )}
                    {(requests.has(m.runId) || isBackgroundRun(runs.get(m.runId))) && !runs.get(m.runId)?.importedNote && (
                      <Menu.Item onClick={() => inspect({ id: m.runId })}>
                        <Activity />
                        Task activity
                      </Menu.Item>
                    )}
                    {__BRANDED__ && m.status === 'done' && (m.botId || m.context?.length !== 1) && (
                      <EarlierMessages
                        sources={(m.context ?? []).map((id) => byId.get(id)).filter((row) => !!row)}
                        when={(at) => labelDate(at) + ' · ' + clock(at)}
                        open={(id) => select(thread.id, { id, fromPanel: true })}
                      />
                    )}
                    {requests.has(m.runId) &&
                      !runs.get(m.runId)?.importedNote &&
                      runs.get(m.runId)?.status === 'done' &&
                      !runs.get(m.runId)?.boardTask &&
                      !runs.get(m.runId)?.excluded &&
                      !runs.get(m.runId)?.recallBlocked &&
                      !runs.get(m.runId)?.retiredSource &&
                      runs.get(m.runId)?.threadId === thread.id && (
                        <Menu.Item
                          disabled={pending}
                          onClick={() => inspect({ id: m.runId, edit: m.botId || 'owner' })}
                        >
                          {m.botId ? (
                            <>
                              <RefreshCw />
                              Try another answer
                            </>
                          ) : (
                            <>
                              <PencilLine />
                              Edit and resend
                            </>
                          )}
                        </Menu.Item>
                      )}
                    {!m.botId && canSendAgain(m.runId) && (
                      <Menu.Item disabled={resendBusy} onClick={() => void sendAgain(m.runId)}>
                        <RotateCw />
                        Send again
                      </Menu.Item>
                    )}
                    {!runs.get(m.runId)?.retiredSource &&
                      ['done', 'stopped', 'error'].includes(runs.get(m.runId)?.status ?? '') && (
                        <Menu.Item onClick={() => act('setRecall', m.runId, !runs.get(m.runId)?.excluded)}>
                          {runs.get(m.runId)?.excluded ? <History /> : <EyeOff />}
                          {runs.get(m.runId)?.excluded
                            ? 'Restore exchange to recall'
                            : 'Exclude exchange from recall'}
                        </Menu.Item>
                      )}
                    {__BRANDED__ && !phoneSize.matches && (
                      <div className="quick-time">
                        {labelDate(m.createdAt)} {clock(m.createdAt)}
                      </div>
                    )}
                  </Menu.Popup>
                </Menu.Positioner>
              </Menu.Portal>
            )
          }
        </Menu.Root>
        {__BRANDED__ && (
          <HoldMessage
            {...{ canReply, copy, slot: heldTools }}
            ref={holder}
            find={(id) => byId.get(id)}
            busy={pending}
            speaks={supported && !listening && !voicePrompt}
            focus={() => field.current?.focus({ preventScroll: true })}
            reply={changeReply}
            unread={() => markThreadUnread(thread.id)}
            read={(m) => read(m.text, undefined, m.botId ?? undefined)}
            react={(m, emoji) => void quickReact(m, emoji)}
            pick={reactTo}
            more={(id) => messageMenu.open('tools-' + id)}
            less={() => messageMenu.close()}
          />
        )}
        <footer className="send-area">
          {jump && fresh > 0 && (!focus || byId.has(focus.id)) ? (
            <div className="jump-new">
              <button
                type="button"
                onClick={() => {
                  showPage(undefined)
                  if (focus) select(thread.id)
                  bottom()
                }}
              >
                <ArrowDown size={14} />
                {fresh === 1 ? '1 new message' : fresh + ' new messages'}
              </button>
              <button
                type="button"
                aria-label="Dismiss"
                onClick={() => {
                  sawAll()
                  promptJump('Jump to latest')
                }}
              >
                <X size={14} />
              </button>
            </div>
          ) : jump && (!focus || byId.has(focus.id)) && (
            <button
              className={jump === 'New messages' ? 'jump unread' : 'jump'}
              aria-label={jump}
              onClick={() => {
                showPage(undefined)
                if (focus) select(thread.id)
                bottom()
              }}
            >
              <ArrowDown size={15} />
              {jump}
            </button>
          )}
          <div className="send-extras" ref={extras}>
            {!appsBusy && !box && !boxed && !thread.group && !tool && !comparison && !files.length && text.trim() && (
              <AppHint draft={text} open={openApps} />
            )}
            {watch &&
              !tool &&
              !pending &&
              !voicePrompt &&
              !listening &&
              !thread.group &&
              text.trim().length >= 5 && (
                <TaskHints
                  watch={watch}
                  csrf={state.csrf}
                  draft={previewText}
                  open={(item) => {
                    suggestTask(item)
                    setTool('tasks')
                  }}
                />
              )}
            {reminder && !openQuestion && (
              <button
                className="rg-reminder"
                type="button"
                disabled={pending || listening || voicePrompt}
                onClick={() => setQuestionId(reminder.id)}
              >
                <span>Still needs an answer</span>
                <bdi>{reminder.clarification?.questions[0]?.question}</bdi>
                <ChevronRight size={14} />
              </button>
            )}
            {prefs.previewMarkdown &&
              text.trim() &&
              previewText.trim() &&
              !listening &&
              !typedSecret &&
              !workerSecret &&
              !(__BRANDED__ && (chatSecret(previewText) || findHeld(previewText, held.current))) && (
              <div className="rg-draft-preview" role="region" aria-label="Markdown preview">
                <strong>Preview</strong>
                <Answer text={previewText} />
              </div>
            )}
            {focus && !byId.has(focus.id) && (
              <p className="compose-error" role="status">
                This message is no longer available.
                <button aria-label="Dismiss" onClick={() => select(thread.id)}>
                  <X size={14} />
                </button>
              </p>
            )}
            {state.storage?.state === 'low' && (
              <div className="storage" role="status">
                Low storage on the chat server. Less than 5 GiB free.
              </div>
            )}
            {state.storage?.state === 'critical' && (
              <div className="storage" role="alert">
                Free up space on the chat server to start more work.
              </div>
            )}
            <CurrentTasks
              single={singleTask}
              inline={!!inlineTask}
              stop={(id) => act('stop', id)}
              open={tasksOpen}
              show={showTasks}
              group={currentTasks}
              state={state}
              thread={thread}
              inspect={(id) => inspect({ id })}
              jump={(id) => select(thread.id, { id, fromPanel: true })}
            />
            {error && (
              <p className="compose-error" role="alert">
                {error}
                <button aria-label="Dismiss error" onClick={() => setError('')}>
                  <X size={14} />
                </button>
              </p>
            )}
            {openingDrafts && (!!text || !!files.length) && (
              <div className="dr-strip" role="status">
                <span className="dr-saved">
                  <LoaderCircle size={13} className="spin" /> Opening drafts…
                </span>
              </div>
            )}
            {(savingSecret || vaultNotice) && (
              <div className="vault-receipt" role="status">
                <Key size={14} />
                <span>{savingSecret ? 'Saving privately to Vault…' : vaultNotice}</span>
                {!savingSecret && (
                  <button
                    type="button"
                    className="icon"
                    aria-label="Dismiss vault receipt"
                    onClick={() => receipt('')}
                  >
                    <X size={14} />
                  </button>
                )}
              </div>
            )}
            <DraftNotice
              book={drafts}
              thread={thread}
              occupied={!!text || !!files.length || !!missing || !!replyTo || pending || listening || voicePrompt}
              apply={(saved, quiet) => {
                // A message short of a file can't go as it is. It goes back in the box.
                if (saved.missing && saved.next !== undefined) {
                  const text = [saved.text, saved.next].filter(Boolean).join('\n')
                  const back = { ...saved, text, next: undefined, outgoing: undefined }
                  drafts.update(thread.id, back)
                  place(back)
                } else place(inBox(saved))
                redraw()
                setError('')
                // A draft put back on arrival must not pull focus or a keyboard.
                if (!quiet) requestAnimationFrame(() => field.current?.focus())
              }}
            />
            {player}
            {text.length > 16000 && (
              <p className="compose-error" role="alert">
                Shorten this message to 16,000 characters before sending or saving the draft.
              </p>
            )}
            {__BRANDED__ && (!listening || (voice.writing && !voice.bar)) && <VoiceNote voice={voice} record={() => setTool('record')} />}
            {dictating && (
              <div className="voice-notice listening-now" role="status">
                <Mic size={16} />
                <span>{heard ? '“' + heard.slice(-120) + '”' : 'Listening… speak now'}</span>
              </div>
            )}
            {voicePrompt && (
              <div className="voice-notice">
                <Mic size={17} />
                <span>Use browser dictation? Audio may be processed by your browser’s speech service.</span>
                <button
                  className="pill primary"
                  onMouseDown={__BRANDED__ ? keepKeyboard : undefined}
                  onClick={
                    __BRANDED__
                      ? () => {
                          askVoice(false)
                          voice.start()
                        }
                      : dictate
                  }
                >
                  Start
                </button>
                <button className="icon" aria-label="Cancel" onClick={() => askVoice(false)}>
                  <X size={16} />
                </button>
              </div>
            )}
            <input
              hidden
              type="file"
              aria-label="Choose attachments"
              multiple
              ref={uploader}
              onChange={(e) => {
                addFiles(Array.from(e.target.files ?? []))
                e.target.value = ''
              }}
            />
            {missing && (
              <div className="missing-files" role="status">
                {missing.map((gone, i) => (
                  <span key={i}>
                    Choose <b>{gone.name}</b> ({fileSize(gone.size)}) again. It was too big to save in the draft.
                  </span>
                ))}
                <button type="button" className="pill" onClick={() => pickFiles()}>
                  Choose file
                </button>
                <button type="button" className="pill" onClick={() => setMissing(undefined)}>
                  Send without {missing.length > 1 ? 'them' : 'it'}
                </button>
              </div>
            )}
            {!!files.length && (
              <PendingFiles
                files={files}
                pending={pending}
                markup={listening ? undefined : draw}
                read={
                  listening
                    ? undefined
                    : (file) => {
                        readDocuments([file])
                        setTool('document')
                      }
                }
                reviewBatch={
                  listening || voicePrompt || openingDrafts || unconfirmedSend
                    ? undefined
                    : () => {
                        readDocuments(files.map(({ file }) => file).filter((f) => f.size <= smallFile))
                        setTool('document')
                      }
                }
                progress={pending ? uploaded : undefined}
                clear={() => {
                  discard(files)
                  setFiles([])
                  setError('')
                }}
                remove={(key) => {
                  discard(files.filter((f) => f.key === key))
                  setFiles(files.filter((f) => f.key !== key))
                  setError('')
                }}
              />
            )}
            {canReviewImage && !pending && (
              <div className="image-actions">
                <button
                  type="button"
                  className="schedule-hint iq-action"
                  disabled={openingDrafts}
                  onClick={reviewImages}
                  aria-label={files.length > 1 ? 'Ask about images' : 'Ask about image'}
                >
                  <ScanEye size={16} />
                  <span>
                    {imageRetry
                      ? 'Review image retry'
                      : files.length > 1
                        ? imageModels.length > 1
                          ? 'Ask about ' + files.length + ' images'
                          : 'Ask ' + names[imageProvider] + ' about ' + files.length + ' images'
                        : 'Ask ' + names[imageProvider] + ' about this image'}
                  </span>
                  <ChevronRight size={14} />
                </button>
                {imageModels.length > 1 && !imageRetry && (
                  <select
                    aria-label="Image model"
                    value={imageProvider}
                    onChange={(e) => setReviewModel(e.target.value as ImageProvider)}
                  >
                    {imageModels.map((id) => (
                      <option key={id} value={id}>
                        {names[id]}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            )}
            {!__BRANDED__ && replyTo && (
              <div className="reply-draft" role="group" aria-label="Reply reference">
                <Reply size={16} />
                {quote(replyTo, true, quoteRange)}
                {quoteRange && !unavailable && (
                  <button
                    type="button"
                    className="icon"
                    aria-label="Edit quoted passage"
                    disabled={pending}
                    onClick={() => pick({ id: replyTo, initial: quoteRange })}
                  >
                    <TextQuote size={16} />
                  </button>
                )}
                <button
                  type="button"
                  className="icon"
                  aria-label="Remove reply"
                  disabled={pending}
                  onClick={() => changeReply()}
                >
                  <X size={16} />
                </button>
              </div>
            )}
            {comparison && (
              <CompareDraft
                value={comparison}
                disabled={pending}
                edit={() => configure(true)}
                clear={() => setComparison(undefined)}
              />
            )}
            {(wrongRecipient || wrongModel) && (
              <p className="reply-missing" role="alert">
                {wrongRecipient
                  ? 'This recipient is no longer in the group. Choose a recipient before sending.'
                  : 'This model is no longer allowed. Choose another model before sending.'}
              </p>
            )}
            {quietModel && members.map(member => {
              const id = thread.models?.[member.id]
              const value = thread.variants?.[member.id]
              if (!id || !value || !member.order.includes(id)) return null
              const plan = state.providers[id]
              if (!plan.ready || plan.modelListPending || savedModel(plan, value)) return null
              return <p key={member.id} className="reply-missing" role="status">
                {modelName(id, value)} is unavailable for {member.name}. {plan.defaultVariant
                  ? 'Using ' + defaultName(id, plan) + '.' : 'Choose another model for this bot.'}
              </p>
            })}
            {model && !variant && state.providers[model].defaultBlocked ? (
              <p className="reply-missing" role="status">
                {savedVariant ? modelName(model, savedVariant) : names[model] + ' default'} is unavailable. Choose another model or use Auto.
              </p>
            ) : model && savedVariant && (!variant || state.providers[model].modelListPending) && (
              <p className="reply-missing" role="status">
                {variant
                  ? 'Can’t verify ' + modelName(model, savedVariant) + ' yet. Choose another model or wait for the next check.'
                  : modelName(model, savedVariant) + ' is unavailable. Using ' + defaultName(model, state.providers[model]) + '.'}
              </p>
            )}
            {kept && !keptAnswers && !comparison && (
              <p className="reply-missing" role="status">
                {allowed.includes(kept)
                  ? names[kept] + ' is not connected now, so ' + agent.name + ' is on Auto.'
                  : names[kept] + ' is turned off for ' + agent.name + ', so this chat is on Auto.'}
              </p>
            )}
            {attachedSkill && (
              <div className="rg-skill-hint">
                <button
                  type="button"
                  className="schedule-hint"
                  onClick={() => openSkills({ initial: attachedSkill.id })}
                >
                  <BookOpenCheck size={16} />
                  <span>Using skill · {attachedSkill.name}</span>
                  <ChevronRight size={14} />
                </button>
                <button
                  type="button"
                  className="icon"
                  aria-label="Remove skill for this message"
                  onClick={() => skipAutomaticSkills(true)}
                >
                  <X size={14} />
                </button>
              </div>
            )}
            {suggested ? (
              <button
                type="button"
                className="schedule-hint"
                onClick={scheduleDraft}
                aria-label="Review suggested schedule"
              >
                <CalendarClock size={16} />
                <span>
                  Schedule{' '}
                  {suggested.frequency === 'once'
                    ? suggested.date
                    : suggested.frequency === 'weekly'
                      ? 'weekly'
                      : suggested.frequency}{' '}
                  at {suggested.time}
                </span>
                <ChevronRight size={14} />
              </button>
            ) : upcoming &&
              !text &&
              !files.length &&
              !replyTo &&
              !comparison &&
              !listening &&
              !voicePrompt ? (
              <button
                type="button"
                className="schedule-hint"
                onClick={() => routines()}
                aria-label="View scheduled messages"
              >
                <CalendarClock size={16} />
                <span>
                  Scheduled ·{' '}
                  {new Date(upcoming.nextAt!).toLocaleString(undefined, {
                    month: 'short',
                    day: 'numeric',
                    hour: 'numeric',
                    minute: '2-digit',
                  })}{' '}
                  · {upcoming.title}
                </span>
                <ChevronRight size={14} />
              </button>
            ) : null}
            {state.browserEnabled && /^\/browse\s/i.test(text) && (
              <p className="reply-missing">
                Add a public HTTPS link and your question. Skip sign-in links, private data and query strings.
              </p>
            )}
            {crowded && (
              <p className="reply-missing" role="status">
                There may be more than one key or password here. Take them out before you send. Save each one with +
                and Add to Vault.
              </p>
            )}
            {needsText && (
              <p className="reply-missing" role="status">
                {comparison
                  ? 'Add a question to compare answers.'
                  : 'Add text or remove the reply to send files.'}
              </p>
            )}
          </div>
          {vault !== undefined && (
            <SharedVault
              bots={state.bots}
              approvals={!!state.autonomy}
              initial={vault}
              clearPaste={() => setVault({})}
              enabled={!!state.vaultEnabled}
              csrf={state.csrf}
              close={() => setVault(undefined)}
            />
          )}
          {__BRANDED__ && box && (
            <VaultBox
              key={box.key}
              seed={box}
              take={handOver}
              csrf={state.csrf}
              enabled={!!state.vaultEnabled}
              saved={boxSaved}
              close={(value) => {
                if (value) putBack(value, gap.current.around, !!box.loose)
                closeBox()
              }}
            />
          )}
          {__BRANDED__ && boxed && !box && <VaultReceipt label={boxed} close={() => closeBox()} />}
          {voice.bar && (
            <VoiceBar voice={voice} color={thread.group && !target ? 'var(--sender)' : botColor(agent)} />
          )}
          <form
            className="composer"
            data-voice={voice.on ? '' : undefined}
            data-replying={replying ? '' : undefined}
            onSubmit={(e) => {
              e.preventDefault()
              void send()
            }}
          >
            {__BRANDED__ && replyTo && (
              <ReplyRow
                source={unavailable ? undefined : byId.get(replyTo)}
                author={
                  byId.get(replyTo)?.botId
                    ? (state.bots.find((bot) => bot.id === byId.get(replyTo)?.botId)?.name ?? 'Bot')
                    : 'You'
                }
                range={quoteRange}
                disabled={pending}
                jump={() => select(thread.id, { id: replyTo })}
                edit={() => pick({ id: replyTo, initial: quoteRange })}
                remove={() => changeReply()}
              />
            )}
            {dragging && (
              <div role="status" className="file-drop">
                <Paperclip size={20} />
                <span>Drop files for {thread.title}</span>
              </div>
            )}
            <Popup
              label="More actions"
              button={<Plus size={20} />}
              className="compose-circle"
              align="start"
              variant="plus-menu"
            >
              {__BRANDED__ && phoneSize.matches && (
                <>
                  <Menu.Item disabled={!canAttach} onClick={() => pickFiles('image/*,video/*')}>
                    <PlusIcon name="photo">
                      <Image />
                    </PlusIcon>
                    Photo or video
                  </Menu.Item>
                  <Menu.Item disabled={!canAttach} onClick={() => pickFiles('image/*', true)}>
                    <PlusIcon name="camera">
                      <Camera />
                    </PlusIcon>
                    Take photo
                  </Menu.Item>
                </>
              )}
              <Menu.Item disabled={!canAttach} onClick={() => pickFiles()}>
                <PlusIcon name="file">
                  <Paperclip />
                </PlusIcon>
                {__BRANDED__ && phoneSize.matches ? 'Choose file' : 'Attach files'}
              </Menu.Item>
              {__BRANDED__ && phoneSize.matches && <Menu.Separator />}
              <Menu.Item
                disabled={pending || listening || voicePrompt || !!comparison || !rows.some(canReply)}
                onClick={() => {
                  searchPoints('')
                  setTool('point')
                }}
              >
                <PlusIcon name="point">
                  <TextQuote />
                </PlusIcon>
                Point in chat
              </Menu.Item>
              <Menu.Item
                disabled={!canUseSkill || text.length > 12000 || !!typedSecret || workerSecret}
                onClick={() => openSkills({ source: text, teaching: true })}
              >
                <PlusIcon name="teach">
                  <BookOpenCheck />
                </PlusIcon>
                Teach a task
              </Menu.Item>
              {__BRANDED__ && !phoneSize.matches && <Menu.Separator />}
              {__BRANDED__ && state.vaultEnabled && (
                <Menu.Item
                  disabled={pending || listening || voicePrompt}
                  onClick={() => {
                    showBoxed('')
                    openBox({ key: Date.now() })
                  }}
                >
                  <PlusIcon name="vault">
                    <Key />
                  </PlusIcon>
                  Add to Vault
                </Menu.Item>
              )}
              {__BRANDED__ && (
                <>
                  {thread.group && (
                    <Menu.Item onClick={() => openPicker('recipient')}>
                      <PlusIcon name="people">
                        <Users />
                      </PlusIcon>
                      Reply to · {wrongRecipient ? 'Choose' : target ? agent.name : 'Group'}
                    </Menu.Item>
                  )}
                  <Menu.Item onClick={() => openPicker('select-model')}>
                    <PlusIcon name="model">
                      <Cpu />
                    </PlusIcon>
                    Model ·{' '}
                    {comparison
                      ? comparison.models.length + ' models'
                      : !model
                        ? groupAuto ? 'Auto' : autoName(allowed, state.providers)
                        : variant ? modelName(model, variant, state.providers[model]) : defaultName(model, state.providers[model])}
                  </Menu.Item>
                </>
              )}
            </Popup>
            <textarea
              ref={field}
              spellCheck={prefs.spellcheck}
              rows={1}
              value={text}
              // iOS closes the keyboard when a field turns read-only.
              readOnly={locked && !__BRANDED__}
              aria-readonly={locked}
              onBeforeInput={(e) => {
                if (locked || voice.bar) e.preventDefault()
              }}
              maxLength={16000}
              placeholder={
                listening
                  ? voice.writing ? 'Writing it out…' : 'Listening…'
                  : replying
                  ? 'Reply…'
                  : (__BRANDED__ && phoneSize.matches ? 'Ask ' : 'Message ') + thread.title
              }
              aria-label="Message"
              onPaste={(e) => {
                if (voice.bar) return e.preventDefault()
                const pasted = e.clipboardData.getData('text/plain')
                if (__BRANDED__) {
                  const { selectionStart, selectionEnd } = e.currentTarget
                  if (takeArrival(text.slice(0, selectionStart), pasted, text.slice(selectionEnd)))
                    return e.preventDefault()
                }
                const secret = __BRANDED__ ? undefined : chatSecret(pasted)
                if (secret) {
                  e.preventDefault()
                  const field = e.currentTarget
                  const safe = secret.remainder
                    ? text.slice(0, field.selectionStart) + secret.remainder + text.slice(field.selectionEnd)
                    : text
                  void captureSecret(secret, safe)
                  return
                }
                const value = vaultPaste(
                  e.clipboardData.getData('text/plain'),
                  text.slice(0, e.currentTarget.selectionStart),
                )
                if (!__BRANDED__ && value !== undefined) {
                  e.preventDefault()
                  setVault(value)
                  return
                }
                if (e.clipboardData.files.length) {
                  e.preventDefault()
                  addFiles(Array.from(e.clipboardData.files))
                }
              }}
              onChange={(e) => {
                // Dictation and Backspace get past onBeforeInput while it sends.
                if (__BRANDED__ && (locked || voice.bar)) return
                receipt('')
                if (__BRANDED__) {
                  showBoxed('')
                  // A phone keyboard can paste, and a drag can drop, without a paste event.
                  const inserted =
                    (e.nativeEvent as InputEvent).inputType?.startsWith('insertFrom') ||
                    e.target.value.length - text.length >= 12
                  const next = e.target.value
                  if (inserted && !chatSecret(text) && findSecret(next)) {
                    // Whole words only, or a part of the secret could stay.
                    const most = Math.min(text.length, next.length)
                    let from = 0
                    while (from < most && text[from] === next[from]) from++
                    let to = next.length
                    while (to > from && next.length - to < most - from && text[text.length - 1 - (next.length - to)] === next[to - 1]) to--
                    while (from > 0 && /\S/.test(next[from - 1])) from--
                    while (to < next.length && /\S/.test(next[to])) to++
                    if (takeArrival(next.slice(0, from), next.slice(from, to), next.slice(to))) return
                  }
                }
                setText(e.target.value)
                if (!e.target.value) skipAutomaticSkills(false)
              }}
              onKeyDown={(e) => {
                if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing || dictating) return
                if (e.metaKey || e.ctrlKey || (!prefs.cmdEnter && matchMedia('(pointer:fine)').matches)) {
                  e.preventDefault()
                  void send()
                }
              }}
            />
            {thread.group && (
              <Popup
                label="Reply to"
                align={__BRANDED__ && !target ? 'start' : 'end'}
                from={__BRANDED__ && !target ? plusButton : undefined}
                className={'chip recipient' + (__BRANDED__ && !target ? ' resting' : '')}
                button={
                  <>
                    {target ? <Avatar bot={agent} size={19} /> : <Users size={16} />}
                    <span>{wrongRecipient ? 'Choose' : target ? agent.name : 'Group'}</span>
                    <ChevronDown size={13} />
                  </>
                }
              >
                <div className="caption">Reply to</div>
                <Menu.Item
                  disabled={pending}
                  onClick={() => {
                    choose('')
                    setComparison(undefined)
                    setModel('')
                  }}
                >
                  <Users />
                  Group{!target && <Check className="trailing" />}
                </Menu.Item>
                {members.map((m) => (
                  <Menu.Item
                    key={m.id}
                    aria-label={m.name}
                    disabled={pending}
                    onClick={() => {
                      choose(m.id)
                      setComparison(undefined)
                      setModel('')
                    }}
                  >
                    <Avatar bot={m} size={23} />
                    {m.name}
                    {target === m.id && <Check className="trailing" />}
                  </Menu.Item>
                ))}
              </Popup>
            )}
            {__BRANDED__ ? (
              <ModelChoices
                {...{ providers: state.providers, allowed, agent: groupAuto ? undefined : agent, model, variant, effort, pending: pending || wrongRecipient }}
                from={quietModel ? plusButton : undefined}
                comparison={comparison?.models}
                choose={keepModel}
                connect={() => connect()}
                edit={() => edit(agent)}
                compare={!groupAuto && !wrongRecipient && available.length > 1 ? () => configure(true) : undefined}
              />
            ) : (
              <Popup
                label="Model for this message"
                description={activeModel ? modelLabel + ' · ' + modelStatus(activeModel) : modelLabel}
                variant="model-menu"
                className={'chip select-model' + (comparison || model ? ' override' : '')}
                button={
                  <>
                    {comparison ? (
                      <Columns2 size={17} />
                    ) : activeModel ? (
                      <ProviderLogo id={activeModel} size={17} />
                    ) : null}
                    <span className={groupAuto && !model ? 'auto-mark' : undefined}>{modelLabel}</span>
                    <ChevronDown size={13} />
                  </>
                }
              >
                <div className="caption">For this message</div>
                {groupAuto && (
                  <Menu.Item
                    disabled={pending}
                    aria-label="Auto"
                    aria-current={!model || undefined}
                    onClick={() => {
                      setComparison(undefined)
                      setModel('')
                      setReviewModel(undefined)
                      field.current?.focus()
                    }}
                  >
                    <Users />
                    Bot defaults{!model && <Check className="trailing" />}
                  </Menu.Item>
                )}
                {allowed.map((id) => (
                  <Menu.Item
                    key={id}
                    aria-label={names[id]}
                    aria-description={modelStatus(id)}
                    aria-current={activeModel === id || undefined}
                    disabled={pending || wrongRecipient}
                    onClick={() => {
                      setComparison(undefined)
                      setModel(!groupAuto && id === agent.order[0] ? '' : id)
                      setReviewModel(id === 'chatgpt' || id === 'claude' ? id : undefined)
                      field.current?.focus()
                    }}
                  >
                    <ProviderLogo id={id} size={21} />
                    <div>
                      <b>{names[id]}</b>
                      <small>{modelStatus(id)}</small>
                    </div>
                    {activeModel === id && <Check size={16} className="trailing" />}
                  </Menu.Item>
                ))}
                {!groupAuto && allowed.length > 1 && (
                  <Menu.Item
                    disabled={pending || wrongRecipient}
                    aria-label="Compare models"
                    aria-current={comparison ? true : undefined}
                    onClick={() => configure(true)}
                  >
                    <Columns2 size={21} />
                    <div>
                      <b>Compare models</b>
                      <small>Up to four independent answers</small>
                    </div>
                    {comparison && <Check size={16} className="trailing" />}
                  </Menu.Item>
                )}
                {!allowed.length && <div className="menu-note">Choose a group member to select a model.</div>}
                <Menu.Separator />
                {!groupAuto && (
                  <Menu.Item disabled={wrongRecipient} onClick={() => edit(agent)}>
                    <Settings2 />
                    Default and fallback order
                  </Menu.Item>
                )}
                <Menu.Item onClick={() => connect()}>
                  <Blocks />
                  Connect subscriptions
                </Menu.Item>
              </Popup>
            )}
            {__BRANDED__ && canSpeak && !pending && !listening && (!thread.group || !!text.trim() || !!files.length) && (
              <button
                type="button"
                className="compose-circle note-button"
                aria-label="Dictate message"
                title="Dictate message"
                onMouseDown={keepKeyboard}
                onClick={pressMic}
              >
                <Mic size={16} />
              </button>
            )}
            {voice.on && !voice.bar && !phone && <VoicePill voice={voice} />}
            {!(__BRANDED__ && canSpeak) && !pending && !listening && !voicePrompt && files.length < maxFiles && (
              <button
                type="button"
                className="compose-circle note-button"
                aria-label="Record voice message"
                title="Record voice message"
                onClick={() => setTool('record')}
              >
                <Mic size={19} />
              </button>
            )}
            {!__BRANDED__ && !thread.group && !listening && !voicePrompt && !pending && (
              <button
                type="button"
                className="compose-circle call-button"
                aria-label={'Call ' + agent.name}
                title={'Call ' + agent.name}
                onClick={() => setTool('call')}
              >
                <Phone size={17} />
              </button>
            )}
            {__BRANDED__ && !text.trim() && !files.length && !pending && !listening ? (
              <button
                key="talk"
                className={'compose-circle voice' + (thread.group ? ' group-mic' : '')}
                type="button"
                disabled={voicePrompt && !thread.group}
                aria-label={
                  !thread.group ? 'Call ' + agent.name : canSpeak ? 'Dictate message' : 'Record voice message'
                }
                title={
                  !thread.group ? 'Call ' + agent.name : canSpeak ? 'Dictate message' : 'Record voice message'
                }
                onClick={() =>
                  !thread.group ? setTool('call') : canSpeak ? pressMic() : setTool('record')
                }
              >
                {thread.group ? (
                  <Mic size={16} />
                ) : (
                  <>
                    <AudioLines className="talk-wave" size={16} strokeWidth={2.4} />
                    <Phone className="talk-phone" size={20} fill="currentColor" strokeWidth={0} />
                  </>
                )}
              </button>
            ) : !voice.on && ((canSpeak && !text.trim() && !files.length && !pending) || listening) ? (
              <button
                key="dictate"
                className={'compose-circle voice' + (listening ? ' recording' : '')}
                type="button"
                aria-label={listening ? 'Stop dictation' : 'Dictate message'}
                title="Dictate message"
                onClick={() => (listening ? dictate() : askVoice(!voicePrompt))}
              >
                {listening ? (
                  <Square size={13} fill="currentColor" />
                ) : (
                  <AudioLines size={19} strokeWidth={2.6} />
                )}
              </button>
            ) : (
              <button
                type="submit"
                key="send"
                className="compose-circle send"
                // Pressing Send must not take the keyboard away.
                onMouseDown={(e) => {
                  if (__BRANDED__) e.preventDefault()
                }}
                disabled={voice.sending || (!voice.on && !canSend && !(stuck && !!text.trim()))}
                aria-label={stopCommand ? (singleTask ? 'Stop current task' : 'Choose task to stop') : 'Send'}
                title={stopCommand ? (singleTask ? 'Stop current task' : 'Choose task to stop') : undefined}
              >
                {sending || savingSecret || voice.sending ? (
                  <LoaderCircle size={18} className="spin" />
                ) : stopCommand ? (
                  <Square size={15} fill="currentColor" />
                ) : (
                  <ArrowUp size={20} strokeWidth={2.3} />
                )}
              </button>
            )}
          </form>
        </footer>
        {__BRANDED__ && (
          <BotExchange
            {...{ talk, door, state, thread, runs, focus, select, act }}
            inspect={(id) => inspect({ id })}
            when={(time) => [labelDate(time), <span key="hour">{clock(time)}</span>]}
          />
        )}
      </main>
      {pageMessage && canOpenPage(pageMessage) && (
        <Suspense
          fallback={
            <span className="connection" role="status">
              Opening page…
            </span>
          }
        >
          <ChatPage
            key={pageMessage.id}
            message={pageMessage}
            messages={byId}
            sessions={pageSessions}
            runs={runs}
            canReply={canReply}
            bot={members.find((b) => b.id === pageMessage.botId)}
            state={state}
            action={action}
            link={location.origin + chatPath(thread.id, pageMessage.id, true)}
            close={() => select(thread.id, { id: pageMessage.id, fromPanel: true })}
          />
        </Suspense>
      )}
      {detailsOpen && (
        <Suspense
          fallback={
            <span className="connection" role="status">
              Opening details…
            </span>
          }
        >
          <Details
            sample={{
              ...sample,
              disabled:
                sample.disabled || listening || voicePrompt || !!tool || !!mailId || !!slackId || !!canvasId,
            }}
            key={thread.id}
            thread={thread}
            state={state}
            action={action}
            editGroup={editGroup}
            initialTab={detailsTab}
            openPage={openPage}
            pageSessions={pageSessions}
            close={() => changeDetails(false)}
            edit={edit}
            page={thread.group ? undefined : botPage}
            select={select}
            activity={(id) => inspect({ id })}
            routines={routines}
            files={listening || voicePrompt ? undefined : openFiles}
            canvas={pending || listening || voicePrompt ? undefined : editAnswer}
            canvases={canvases}
            tools={__BRANDED__ ? tools : undefined}
            meeting={
              thread.group || pending || listening || voicePrompt
                ? undefined
                : () => {
                    callFrom('meeting')
                    setTool('calls')
                  }
            }
            botComputer={thread.group ? undefined : () => openComputer()}
            skills={state.skills && canUseSkill ? () => openSkills() : undefined}
            settings={settings}
            computer={() => connect('computer')}
            find={find}
            hide={hide}
            deleteBot={deleteBot}
          />
        </Suspense>
      )}
    </MentionLinks>
  )
}

// Menus, dialogs and the phone list change state above the chat. Draw the
// conversation again only when something it shows is different.
type ChatProps = Parameters<typeof ChatView>[0]
type Call = (...args: unknown[]) => unknown
const StillChat = memo(ChatView)
function SteadyChat(props: ChatProps) {
  const latest = useRef(props)
  useLayoutEffect(() => {
    latest.current = props
  })
  const [calls] = useState(() => new Map<string, Call>())
  // The message the find bar shows. Going anywhere else takes over from it.
  const [found, showFound] = useState<MessageFocus>()
  const [linked, link] = useState(props.focus)
  if (linked !== props.focus) {
    link(props.focus)
    showFound(undefined)
  }
  const [leave] = useState(() => (id: string, focus?: MessageFocus) => {
    showFound(undefined)
    latest.current.select(id, focus)
  })
  const steady: Record<string, unknown> = { ...props }
  for (const [name, value] of Object.entries(props)) {
    if (typeof value !== 'function') continue
    if (!calls.has(name))
      calls.set(name, (...args) => (latest.current as unknown as Record<string, Call>)[name]?.(...args))
    steady[name] = calls.get(name)
  }
  Object.assign(steady, { select: leave, showFound, focus: found ?? props.focus })
  return <StillChat {...(steady as unknown as ChatProps)} />
}
export const Chat = __BRANDED__ ? SteadyChat : ChatView
