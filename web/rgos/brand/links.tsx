// Links in messages, and the card for a message that is only a link.
//
// Showing a link never contacts its site. Icons ship with the app. Only the
// card asks our own server for details, by message, and only for the owner's.
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { ExternalLink, Globe } from 'lucide-react'
import { AppTile } from '../app-icons'
import { request } from '../client'
import { ProviderLogo } from '../marks'
import { Panel } from '../panels'
import { bare, readable, risky, trimEnd, vague } from './link-risk'

declare const __BRANDED__: boolean

// Never pass a model-supplied string to an HTML renderer, a resource
// attribute or a navigation API. Only a URL that passed here becomes a link.
export function externalURL(href: string) {
  if (!/^https?:\/\/[^/]/i.test(href) || /[\s\\\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(href)) return
  try {
    const url = new URL(href)
    if (url.hostname && !url.username && !url.password) return url
  } catch {
    // Incomplete destinations stay plain text.
  }
}
export function fileKind(url: URL) {
  if (url.protocol !== 'https:' || url.port) return
  if (url.hostname === 'drive.google.com') return ['drive', 'Google Drive']
  if (url.hostname !== 'docs.google.com') return
  const kind = url.pathname.split('/')[1]
  if (kind === 'document') return ['docs', 'Google Docs']
  if (kind === 'spreadsheets') return ['sheets', 'Google Sheets']
  if (kind === 'presentation') return ['slides', 'Google Slides']
  if (kind === 'forms') return ['docs', 'Google Forms']
}

export function ReviewLink({ url, close }: { url: URL; close: () => void }) {
  return (
    <Panel title="Open external link?" close={close}>
      <div className="answer-review">
        <p>Check the destination before leaving RGOS.</p>
        <div className="answer-address" dir="ltr">
          <strong>{url.host}</strong>
          <code>{url.href}</code>
        </div>
        {url.protocol === 'http:' && <p className="answer-insecure">This address uses unencrypted HTTP.</p>}
        <div className="answer-actions">
          <button className="pill" type="button" onClick={close}>
            Cancel
          </button>
          <a
            className="pill primary"
            href={url.href}
            target="_blank"
            rel="noopener noreferrer"
            referrerPolicy="no-referrer"
            onClick={close}
          >
            Open link <ExternalLink size={14} />
          </a>
        </div>
      </div>
    </Panel>
  )
}

// ---- Addresses in ordinary text ----
// Endings that are seldom anything but a website. The others also need a path,
// because "logo.ai", "user.info" and "config.dev" are files and code as often.
const plain = /^(?:com|org|net|edu|gov|co)$/
const country = /\.(?:co|com|org|ac|gov|net)\.(?:uk|au|nz|jp|br|mx|in|za|kr|sg|hk|il|tr)$/
const withPath =
  /^(?:ai|io|app|dev|me|tv|us|uk|ca|au|de|fr|es|nl|eu|jp|br|mx|ch|se|nz|ie|be|dk|fi|pt|gg|gl|ly|fm|to|so|sh|info|biz|store|shop|site|online|tech|xyz|blog|cloud|design|studio|agency|page|link|live|news)$/
const notSites = /^(?:asp|vb|ado)\.net$/
const address =
  /(?<![\p{L}\p{N}_@./\\:=~$`#&%+-])(?:https?:\/\/[^\s<>"'`{}|\\^]+|(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.){1,8}[a-z]{2,10}(?![\p{L}\p{N}_@(=\\-]|\.[\p{L}\p{N}]|:\d)(?:[/?#][^\s<>"'`{}|\\^]*)?)/giu

function site(value: string) {
  if (/^https?:/i.test(value)) return externalURL(value)
  const host = value.split(/[/?#]/, 1)[0]
  const ending = host.slice(host.lastIndexOf('.') + 1)
  const path = value.length > host.length + 1
  if (
    /^www\./i.test(host)
      ? host.split('.').length < 3
      : notSites.test(host) || !(plain.test(ending) || country.test(host) || (path && withPath.test(ending)))
  )
    return
  return externalURL('https://' + value)
}
export type Piece = string | { text: string; url: URL }
/** Splits text around the addresses that are clearly meant as links. */
export function addresses(text: string): Piece[] {
  if (!text.includes('.') || text.includes('```')) return [text]
  const pieces: Piece[] = []
  let last = 0
  for (const hit of text.matchAll(address)) {
    if (pieces.length >= 200) break
    const value = trimEnd(hit[0])
    const url = site(value)
    if (!url) continue
    if (hit.index > last) pieces.push(text.slice(last, hit.index))
    pieces.push({ text: value, url })
    last = hit.index + value.length
  }
  if (last < text.length || !pieces.length) pieces.push(text.slice(last))
  return pieces
}

// ---- Icons, all from the app itself ----
const known: [RegExp, string, string][] = [
  [/^(?:.+\.)?github\.com$/, 'github', 'GitHub'],
  [/^(?:(?:.+\.)?youtube\.com|youtu\.be)$/, 'youtube', 'YouTube'],
  [/^(?:.+\.)?instagram\.com$/, 'instagram', 'Instagram'],
  [/^(?:.+\.)?tiktok\.com$/, 'tiktok', 'TikTok'],
  [/^(?:.+\.)?canva\.com$/, 'canva', 'Canva'],
  [/^(?:(?:.+\.)?pinterest\.com|pin\.it)$/, 'pinterest', 'Pinterest'],
  [/^(?:.+\.)?threads\.(?:net|com)$/, 'threads', 'Threads'],
  [/^(?:.+\.)?linear\.app$/, 'linear', 'Linear'],
  [/^(?:.+\.)?asana\.com$/, 'asana', 'Asana'],
  [/^(?:.+\.)?trello\.com$/, 'trello', 'Trello'],
  [/^(?:.+\.)?slack\.com$/, 'slack', 'Slack'],
  [/^(?:(?:.+\.)?discord\.com|discord\.gg)$/, 'discord', 'Discord'],
  [/^teams\.microsoft\.com$/, 'teams', 'Microsoft Teams'],
  [/^(?:.+\.)?zoom\.us$/, 'zoom', 'Zoom'],
  [/^meet\.google\.com$/, 'googlemeet', 'Google Meet'],
  [/^calendar\.google\.com$/, 'calendar', 'Google Calendar'],
  [/^mail\.google\.com$/, 'gmail', 'Gmail'],
  [/^outlook\.(?:live|office)\.com$/, 'outlook', 'Outlook'],
  [/^(?:.+\.)?dropbox\.com$/, 'dropbox', 'Dropbox'],
  [/^(?:(?:.+\.)?notion\.(?:so|com)|.+\.notion\.site)$/, 'notion', 'Notion'],
  [/^(?:.+\.)?fathom\.video$/, 'fathom', 'Fathom'],
]
const makers = {
  'chatgpt.com': ['chatgpt', 'ChatGPT'],
  'claude.ai': ['claude', 'Claude'],
  'gemini.google.com': ['gemini', 'Gemini'],
  'grok.com': ['grok', 'Grok'],
} as const
function identify(url: URL): { slug?: string; maker?: 'chatgpt' | 'claude' | 'gemini' | 'grok'; name?: string } {
  const host = bare(url.hostname)
  const maker = Object.hasOwn(makers, host) ? makers[host as keyof typeof makers] : undefined
  if (maker) return { maker: maker[0], name: maker[1] }
  const kind = fileKind(url)
  if (kind) return { slug: kind[0], name: kind[1] }
  const hit = known.find(([match]) => match.test(host))
  return hit ? { slug: hit[1], name: hit[2] } : {}
}
function SiteIcon({ url }: { url: URL }) {
  const { slug, maker } = identify(url)
  return (
    <span className={'rl-icon' + (slug || maker ? '' : ' rl-globe')} aria-hidden="true">
      {slug ? <AppTile slug={slug} /> : maker ? <ProviderLogo id={maker} /> : <Globe strokeWidth={1.75} />}
    </span>
  )
}

// ---- A link ----
function Opens({
  url,
  ask,
  className,
  full,
  children,
}: {
  url: URL
  ask: boolean
  className: string
  full: boolean // the words already show the whole address
  children: ReactNode
}) {
  const [asking, review] = useState(false)
  const shared = {
    className,
    title: url.href,
    'data-address': full ? undefined : url.href,
    draggable: false,
  }
  if (!ask)
    return (
      <a {...shared} href={url.href} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">
        {children}
      </a>
    )
  // Without a real destination, a middle click cannot skip the question.
  return (
    <>
      <a
        {...shared}
        role="link"
        tabIndex={0}
        data-tip={url.href}
        aria-haspopup="dialog"
        onClick={() => review(true)}
        onKeyDown={(event) => {
          if (event.key !== 'Enter' || event.repeat) return
          event.preventDefault()
          review(true)
        }}
      >
        {children}
      </a>
      {asking && <ReviewLink url={url} close={() => review(false)} />}
    </>
  )
}
// A long run without spaces may break anywhere. Other words stay whole.
export const unbroken = (text: string) => (/\S{25}/.test(text) ? ' rl-long' : '')
export function TextLink({ url, label, children }: { url: URL; label: string; children?: ReactNode }) {
  const ask = useMemo(() => risky(url, label), [url.href, label])
  return (
    <Opens url={url} ask={ask} className={'rl-link' + unbroken(label)} full={bare(label) === bare(url.href)}>
      <SiteIcon url={url} />
      <bdi>{children ?? label}</bdi>
      {vague(label) && (
        <>
          {' '}
          <span className="rl-site">{bare(url.host)}</span>
        </>
      )}
    </Opens>
  )
}

// ---- The card for a message that is only a link ----
export function cardLink(text: string) {
  const value = text.trim()
  if (!value || value.length > 2048 || /\s/.test(value)) return
  const [piece, more] = addresses(value)
  return !more && typeof piece === 'object' ? piece.url : undefined
}
function siteName(url: URL) {
  const host = bare(url.hostname)
  const name = identify(url).name
  if (name || !host.includes('.') || /^[\d.]+$/.test(host) || host.includes('xn--')) return name ?? host
  const parts = host.replace(country, '').split('.')
  const word = (country.test('.' + host) ? parts.at(-1) : parts.at(-2)) || host
  return word.charAt(0).toUpperCase() + word.slice(1)
}
type Details = { title?: string; image?: string }
// Kept while the app is open, so a chat shows its cards complete at once.
const details = new Map<string, Details>()
const asked = new Map<string, Promise<Details>>()
function look(messageId: string, csrf: string) {
  let answer = asked.get(messageId)
  if (!answer) {
    answer = request<Details>('/api/link-preview', { messageId }, csrf)
      .then(async ({ title, image }) => {
        const found: Details = {}
        if (typeof title === 'string') found.title = title
        if (typeof image === 'string' && /^data:image\/(?:jpeg|png|webp);base64,/.test(image)) {
          // Ready to paint before it is shown. A broken picture never appears.
          const picture = new Image()
          picture.src = image
          await picture.decode().then(
            () => (found.image = image),
            () => {},
          )
        }
        details.set(messageId, found)
        if (details.size > 120) details.delete(details.keys().next().value!)
        return found
      })
      .finally(() => asked.delete(messageId))
    asked.set(messageId, answer)
  }
  return answer
}
export function LinkCard({ url, messageId, csrf }: { url: URL; messageId: string; csrf: string }) {
  const [found, show] = useState(() => details.get(messageId))
  const [ready] = useState(!!found) // seen before: nothing fades in again
  const secure = url.protocol === 'https:'
  useEffect(() => {
    if (found || !secure) return
    let live = true
    // Offline or restarting: the site name stays, and the next visit asks again.
    look(messageId, csrf).then(
      (value) => live && show(value),
      () => {},
    )
    return () => {
      live = false
    }
  }, [found, secure, messageId, csrf])
  const path = readable(url.pathname).replace(/\/$/, '').replace(/[\p{Cc}\p{Cf}]/gu, '')
  return (
    <Opens url={url} ask={risky(url)} className="rl-card" full={false}>
      <SiteIcon url={url} />
      <span className="rl-words">
        <strong dir="auto">{found?.title ?? siteName(url)}</strong>{' '}
        <span dir="ltr">{bare(url.host) + path}</span>
      </span>
      {found?.image && <img className={ready ? 'rl-picture' : 'rl-picture rl-new'} src={found.image} alt="" draggable={false} />}
    </Opens>
  )
}

// ---- Copying ----
// Selected text keeps the real address beside any words that stand for it.
if (__BRANDED__)
  document.addEventListener('copy', (event) => {
    const selection = getSelection()
    if (!selection || selection.isCollapsed || !event.clipboardData || event.defaultPrevented) return
    const links = [...document.querySelectorAll<HTMLElement>('.rl-link[data-address],.rl-card')].filter((link) =>
      selection.containsNode(link),
    )
    if (!links.length) return
    const holder = document.createElement('div')
    for (let i = 0; i < selection.rangeCount; i++) holder.append(selection.getRangeAt(i).cloneContents())
    holder.querySelectorAll('.rl-icon,.rl-site,img').forEach((el) => el.remove())
    // Added and taken away within this event, so nothing is ever painted.
    const notes = links.map((link) => {
      const note = document.createElement('span')
      note.textContent = ' (' + link.dataset.address + ')'
      link.append(note)
      return note
    })
    const text = selection.toString()
    notes.forEach((note) => note.remove())
    event.clipboardData.setData('text/plain', text)
    event.clipboardData.setData('text/html', holder.innerHTML)
    event.preventDefault()
  })
