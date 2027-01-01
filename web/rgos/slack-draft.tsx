import { useLayoutEffect, useRef, useState } from 'react'
import { ArrowRight, Check, Copy, ExternalLink, PencilLine, Undo2, Type } from 'lucide-react'
import { AppTile } from './app-icons'
import { Panel } from './panels'
import { formatMessage } from './message-format'
import './slack-draft.css'

// Build the destination entirely from an owner-supplied workspace and
// channel. Never send draft text or preserve arbitrary query parameters.
// https://docs.slack.dev/interactivity/deep-linking/
// https://docs.slack.dev/reference/methods/chat.getPermalink/
function destination(value: string) {
  if (!value || /[\s\\\p{Cc}\p{Cf}]/u.test(value)) return
  const client = value.match(
    /^https:\/\/app\.slack\.com\/client\/(T[A-Z0-9]{8,31})\/([CG][A-Z0-9]{8,31})\/?$/,
  )
  if (client) {
    const [, workspace, channel] = client
    return {
      workspace,
      channel,
      url: 'https://slack.com/app_redirect?team=' + workspace + '&channel=' + channel,
    }
  }
  const link = value.match(
    /^https:\/\/([a-z0-9][a-z0-9-]{0,62}\.slack\.com)\/archives\/([CG][A-Z0-9]{8,31})(\/p\d{15,16})?\/?(?:[?#].*)?$/,
  )
  if (!link) return
  const [, workspace, channel, post = ''] = link
  if (workspace.startsWith('xn--')) return
  const params = new URL(value).searchParams
  if (params.getAll('cid').some((id) => id !== channel)) return
  const threads = params.getAll('thread_ts')
  if (threads.length && (!post || threads.length > 1 || !/^\d{9,10}\.\d{6}$/.test(threads[0]))) return
  const thread = threads.length ? '?thread_ts=' + threads[0] + '&cid=' + channel : ''
  return { workspace, channel, url: 'https://' + workspace + '/archives/' + channel + post + thread }
}

// Never convert an answer to executable Slack instructions. Show the exact
// changed text in the review. The owner can add intended mentions in Slack.
function safeCopy(body: string) {
  return body
    .replace(/\r\n?/g, '\n')
    .replace(/[\p{Cc}\p{Cf}]/gu, (c) => (['\n', '\t', '\u200d'].includes(c) ? c : ''))
    .replace(/<!(channel|here|everyone|subteam\^[^>\s]+)(?:\|[^>\n]*)?>/gi, '＠$1')
    .replace(/(^|[^\w.+%-])@(?=[\w.-])/gu, '$1＠')
    .replace(/^([^\S\n]*)\/(?=\S)/gm, '$1／')
}

export default function SlackDraft({ source, close }: { source: string; close: () => void }) {
  const [body, edit] = useState(source)
  const [previous, remember] = useState<string>()
  const [link, paste] = useState('')
  const [review, show] = useState(false)
  const [copy, state] = useState<'ready' | 'copying' | 'copied' | 'manual'>('ready')
  const form = useRef<HTMLDivElement>(null)
  const message = useRef<HTMLParagraphElement>(null)
  const target = destination(link.trim())
  const text = safeCopy(body)
  const long = text.length > 4000
  useLayoutEffect(() => {
    if (form.current?.parentElement) form.current.parentElement.scrollTop = 0
    form.current?.focus({ preventScroll: true })
  }, [review])
  async function copyText() {
    state('copying')
    try {
      await navigator.clipboard.writeText(text)
      state('copied')
    } catch {
      state('manual')
      const selection = window.getSelection()
      if (message.current && selection) selection.selectAllChildren(message.current)
    }
  }
  return (
    <Panel title={review ? 'Review Slack message' : 'Draft for Slack'} close={close}>
      <div className="slack-draft" ref={form} tabIndex={-1}>
        {review && target ? (
          <>
            <button className="slack-edit" disabled={copy === 'copying'} onClick={() => show(false)}>
              <PencilLine size={14} /> Edit destination or text
            </button>
            <div className="slack-paper">
              <div className="slack-target">
                <AppTile slug="slack" />
                <div dir="ltr">
                  <strong>{target.workspace}</strong>
                  <span className="rp-detail">Channel {target.channel}</span>
                </div>
              </div>
              <p dir="auto" ref={message}>
                {text}
              </p>
            </div>
            {body !== text && (
              <p className="rp-detail">
                Mentions, command prefixes or hidden characters were changed for copying. Add any intended
                mentions in Slack.
              </p>
            )}
            <p className="rp-detail">
              Copy the text, open Slack and check the workspace, channel and audience before pasting. You send
              it yourself. Only the destination opens.
            </p>
            <div className="slack-actions">
              <button className="pill primary" disabled={copy === 'copying'} onClick={() => void copyText()}>
                {copy === 'copied' ? <Check size={15} /> : <Copy size={15} />}{' '}
                {copy === 'copied' ? 'Copied' : 'Copy message'}
              </button>
              <a
                className="pill"
                href={target.url}
                target="_blank"
                rel="noopener noreferrer"
                referrerPolicy="no-referrer"
              >
                Open Slack <ExternalLink size={14} />
              </a>
            </div>
            {copy === 'copied' && (
              <p className="rp-detail" role="status">
                Message copied. Nothing has been sent or saved in Slack.
              </p>
            )}
            {copy === 'manual' && (
              <p role="alert">Clipboard unavailable. Select and copy the reviewed text manually.</p>
            )}
          </>
        ) : (
          <>
            <div className="slack-target">
              <AppTile slug="slack" />
              <div>
                <strong>Prepare a channel message</strong>
                <span className="rp-detail">
                  Local preview only. Closing discards these edits. RGOS won’t save or send anything to Slack.
                </span>
              </div>
            </div>
            <label>
              <span className="rp-label">Slack channel or message link</span>
              <input
                className="rp-input"
                value={link}
                onChange={(e) => paste(e.target.value)}
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="off"
                spellCheck={false}
                dir="ltr"
                placeholder="https://team.slack.com/archives/…"
              />
            </label>
            {link.trim() && !target && (
              <p role="alert">
                Paste a Slack channel link or use Copy link on a channel message. Direct messages and invites
                are unsupported.
              </p>
            )}
            {target && (
              <span className="rp-detail" dir="ltr">
                {target.workspace} · {target.channel} · Check access in Slack
              </span>
            )}
            <label>
              <span className="rp-label">Message text</span>
              <textarea
                className="rp-input"
                rows={7}
                value={body}
                onChange={(e) => {
                  edit(e.target.value)
                  remember(undefined)
                }}
                autoComplete="off"
                spellCheck={false}
                autoCorrect="off"
                autoCapitalize="off"
              />
            </label>
            <div className="slack-bar">
              {previous !== undefined ? (
                <button
                  onClick={() => {
                    edit(previous)
                    remember(undefined)
                  }}
                >
                  <Undo2 size={14} />
                  Undo formatting
                </button>
              ) : (
                <button
                  disabled={body.length > 64000 || formatMessage(body, true) === body}
                  onClick={() => {
                    remember(body)
                    edit(formatMessage(body, true))
                  }}
                >
                  <Type size={14} />
                  Use Slack markup
                </button>
              )}
              <span className="rp-detail">{text.length.toLocaleString()} / 4,000</span>
            </div>
            {long && <p role="alert">Shorten the message to 4,000 characters for this editor.</p>}
            <p className="rp-detail">
              Markup adapts headings, lists and emphasis. How it appears depends on Slack preferences. Review
              the exact copy before leaving RGOS.
            </p>
            <button
              className="pill primary"
              disabled={!target || !text.trim() || long}
              onClick={() => {
                state('ready')
                show(true)
              }}
            >
              Review message <ArrowRight size={15} />
            </button>
          </>
        )}
      </div>
    </Panel>
  )
}
