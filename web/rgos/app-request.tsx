import { useState } from 'react'
import { ChevronRight, X } from 'lucide-react'
import { AppTile, sources } from './app-icons'
import './app-request.css'

export type AppChoice = { slug: string; query?: string; messageId?: string }

// Only a file ID from the owner's own draft can populate a field. No tracking
// parameters, access tokens, message text or bot-generated search terms.
function suggest(draft: string): AppChoice | undefined {
  if (/\[Reference from |\[Skill · /i.test(draft)) return
  const urls = draft.match(/https?:\/\/[^\s<>]+/gi)
  if (urls) {
    if (urls.length !== 1) return
    const file =
      /^https:\/\/docs\.google\.com\/(document|spreadsheets|presentation)\/d\/([A-Za-z0-9_-]{10,200})(?=[/?#)]|$)/.exec(
        urls[0],
      )
    if (!file) return
    const [, kind, id] = file
    const slug =
      kind === 'document' ? 'googledocs' : kind === 'spreadsheets' ? 'googlesheets' : 'googleslides'
    return { slug, query: 'https://docs.google.com/' + kind + '/d/' + id + '/edit' }
  }
  if (
    !/\b(read|check|find|pull|look|fetch|search|list|review|summari[sz]e|compare|show|latest|recent|my|our)\b/i.test(
      draft,
    )
  )
    return
  const names =
    draft
      .toLowerCase()
      .match(/[a-z]+/g)
      ?.join(' ') ?? ''
  const words = ' ' + names + ' '
  const matches = sources.filter(
    ({ name, slug }) =>
      words.includes(' ' + name.toLowerCase() + ' ') ||
      (slug === 'googlecalendar' && /\b(my|our) calendar\b/.test(names)),
  )
  if (matches.length === 1) return { slug: matches[0].slug }
}

type Open = { open: (choice: AppChoice) => void }
export function AppHint({ draft, open }: Open & { draft: string }) {
  const [hidden, hide] = useState('')
  const choice = suggest(draft)
  const app = sources.find(({ slug }) => slug === choice?.slug)
  if (!choice || !app || hidden === app.slug) return null
  return (
    <div className="app-hint">
      <button type="button" onClick={() => open(choice)}>
        <AppTile slug={app.slug} />
        <span>Add from {app.name}</span>
        <ChevronRight size={15} />
      </button>
      <button type="button" aria-label="Dismiss app suggestion" onClick={() => hide(app.slug)}>
        <X size={15} />
      </button>
    </div>
  )
}

export function AppRequest({
  slug,
  messageId,
  disabled,
  open,
}: Open & { slug: string; messageId: string; disabled: boolean }) {
  const app = sources.find((source) => source.slug === slug)
  if (!app) return null
  return (
    <button
      type="button"
      className="app-request"
      disabled={disabled}
      aria-label={'Review ' + app.name}
      onClick={() => open({ slug, messageId })}
    >
      <AppTile slug={slug} />
      <span>
        <strong>Review {app.name}</strong>
        <small>Read only · Choose what to share</small>
      </span>
      <ChevronRight size={17} />
    </button>
  )
}
