import type { Message, QuoteRange } from './client'
import type { DocumentMeta } from './documents-client'

declare const __BRANDED__: boolean

export function pageTitle(text: string) {
  return (
    Array.from(
      text
        .trim()
        .split('\n', 1)[0]
        .replace(/^#{1,6}\s+/, '')
        .replace(/[*_`~]/g, '')
        .replace(/[\p{Cc}\p{Zl}\p{Zp}\u202a-\u202e\u2066-\u2069]/gu, ' ')
        .trim(),
    )
      .slice(0, 64)
      .join('')
      .slice(0, 80)
      .replace(/[\uD800-\uDBFF]$/, '')
      .trimEnd() || 'Untitled page'
  )
}

export function canOpenPage(m: Message) {
  return !!m.botId && m.status === 'done' && !m.clarification && !!m.text.trim()
}

// Formatting alone (especially headings and lists) says little about intent.
// Only a request from this exchange can turn a shorter answer into a document.
const deliverable =
  /\b(?:scripts?|screenplays?|(?:email|ad|sales|landing page|website|marketing|social(?: media)?) copy|emails?|newsletters?|articles?|blog posts?|proposals?|reports?|briefs?|memos?|documents?|pages?|checklists?|templates?|contracts?|spreadsheets?|decks?|presentations?|press releases?|captions?|outlines?|deliverables?|files?|pdfs?|docx|csv)\b/i
const create =
  /\b(?:write|compose|draft|prepare|create|generate|build|produce|rewrite|design|make|give me|send me|return|put together|turn .{1,60} into|i (?:need|want))\b/i
const explicitPage = /\b(?:as|in) (?:a|one) (?:page|document|doc)\b/i
export function isPage(m: Message, request?: Message) {
  if (!canOpenPage(m) || m.handoffTo || m.appRequest || m.avatarReview || m.botRemoval) return false
  const prompt = request?.runId === m.runId && !request.botId ? request.text.trim() : ''
  if (
    /\b(?:in (?:the )?chat|no pages?|don['’]t (?:make|create|use) (?:a )?page|reply inline)\b/i.test(prompt)
  )
    return false
  if (m.text.length >= 4000) return true
  if (!prompt) return false
  const start = prompt.slice(0, 500).split(/\n\s*\n/, 1)[0]
  if (/\b(?:as a page|in a document|as a document)\b/i.test(start)) return true
  if (/\b(?:don't|do not|without|never) (?:write|create|make|draft|produce|send|generate)\b/i.test(start))
    return false
  if (__BRANDED__ && explicitPage.test(start)) return true
  const item = deliverable.exec(start)
  if (!item) return false
  const before = start.slice(0, item.index)
  return (
    /^(?:please )?(?:an? |the |new |content |video |short |reel |youtube |instagram ){0,4}$/i.test(before) ||
    create.test(before.slice(-120))
  )
}

/** In the branded app the words themselves are the message. Only something very
 * long, or a page the owner asked for, folds into a card. */
export function showsAsPage(m: Message, request?: Message) {
  if (!isPage(m, request)) return false
  if (!__BRANDED__ || m.text.length >= 6000) return true
  const asked = request?.runId === m.runId && !request.botId ? request.text.trim().slice(0, 500) : ''
  return explicitPage.test(asked)
}

export type PagePart = { title: string; range?: QuoteRange; id: string; gap: string }
const normalized = (text: string) => text.replace(/\r\n?/g, '\n')

// Preserve offsets into an immutable reply. An edit can quote the exact body
// of one section without copying it into the owner's request.
export function sections(message: Message): PagePart[] {
  const text = normalized(message.text)
  // A definition may resolve a link in a different section. Keep this
  // Markdown in one parser context so cross-references remain usable.
  if (/^ {0,3}\[[^\]\n]+\]:/m.test(text)) return [{ id: message.id, title: 'Full page', gap: '' }]
  const starts = [0]
  const firstContent = text.search(/\S/)
  let code = ''
  for (const match of text.matchAll(/^ {0,3}(`{3,}|~{3,}|#{1,3}[ \t]+)(.*)$/gm)) {
    const marker = match[1]
    if (marker.startsWith('#')) {
      if (!code && match.index > firstContent) starts.push(match.index)
      if (starts.length > 100) return [{ id: message.id, title: 'Full page', gap: '' }]
    } else if (!code) code = marker
    else if (marker.startsWith(code) && !match[2].trim()) code = ''
  }
  if (starts.length === 1) return [{ id: message.id, title: 'Full page', gap: '' }]
  return starts.map((start, i) => {
    const content = text.slice(start, starts[i + 1])
    const body = content.trimEnd()
    return {
      id: message.id,
      title: pageTitle(body),
      range: [start, start + body.length],
      gap: content.slice(body.length),
    }
  })
}

export function partText(part: PagePart, messages: Map<string, Message>) {
  const text = normalized(messages.get(part.id)?.text ?? '')
  return part.range ? text.slice(...part.range) : text
}

export function combine(parts: PagePart[], messages: Map<string, Message>) {
  return parts.map((part) => partText(part, messages) + part.gap).join('')
}

type Request = { key: string; runId?: string; error?: string }
type PageState = {
  history: PagePart[][]
  selected: number
  edit: string
  request?: Request
  saved?: DocumentMeta
  savedParts?: PagePart[]
}
// Tab-scoped like canvas drafts. Keep only version references, not another
// transcript. A late request settles on its own page even if the owner left.
export class PageSession {
  width?: number
  private state: PageState
  private listeners = new Set<() => void>()
  constructor(message: Message) {
    const parts = sections(message)
    this.state = { history: [parts], selected: parts.length > 1 ? -1 : 0, edit: '' }
  }
  read = () => this.state
  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }
  update(patch: Partial<PageState>) {
    this.state = { ...this.state, ...patch }
    for (const listener of this.listeners) listener()
  }
}
