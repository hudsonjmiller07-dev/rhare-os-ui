import { steeringLabel } from './task-index'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { Dialog } from '@base-ui/react/dialog'
import {
  ArrowUp,
  Check,
  Copy,
  Download,
  Link2,
  Maximize2,
  Minimize2,
  MessageSquareText,
  Printer,
  Save,
  Undo2,
  X,
} from 'lucide-react'
import { Answer } from './answer'
import { SaveDocument } from './writing-canvas'
import { type Action, type Bot, type Message, type Run, type Snapshot, failure, names } from './client'
import { PageSession, combine, pageTitle, partText, sections } from './page-model'
import './chat-page.css'

type Props = {
  message: Message
  sessions: Map<string, PageSession>
  messages: Map<string, Message>
  runs: Map<string, Run>
  bot?: Bot
  state: Snapshot
  action: Action
  canReply: (m?: Message) => boolean
  link: string
  close: () => void
}

const minimum = 350
const chatMinimum = 372
function download(name: string, text: string) {
  const blob = new Blob([text], { type: 'text/markdown;charset=utf-8' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = (name.replace(/[^\p{L}\p{N} _-]/gu, '').trim() || 'Page') + '.md'
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 30000)
}

export default function ChatPage({
  message,
  sessions,
  messages,
  runs,
  bot,
  state,
  action,
  canReply,
  link,
  close,
}: Props) {
  const sessionKey = message.threadId + '.' + message.id
  const [session] = useState(() => sessions.get(sessionKey) ?? new PageSession(message))
  useLayoutEffect(() => {
    sessions.set(sessionKey, session)
  }, [sessions, sessionKey, session])
  const { history, selected, edit, request, saved, savedParts } = useSyncExternalStore(
    session.subscribe,
    session.read,
  )
  const parts = history[history.length - 1]
  // A composite has no immutable full-page quote. Only offer it while
  // every section still points to the same complete message.
  const singleSource = parts.every((p) => p.id === parts[0].id)
  const whole = selected === -1 || parts.length === 1
  const part = parts[whole ? 0 : selected]
  const source = messages.get(part.id)
  const measure = () => {
    const rail = document.querySelector('.workspace > .roster')
    return Math.floor(window.innerWidth - (rail?.getBoundingClientRect().width ?? 0) - chatMinimum)
  }
  const [maximum, layout] = useState(measure)
  const split = maximum >= minimum
  const [preferred, resize] = useState(session.width)
  const width = Math.max(minimum, Math.min(maximum, preferred ?? Math.round(window.innerWidth * 0.43)))
  const drag = useRef<{ pointer: number; start: number; width: number } | null>(null)
  const position = useRef(0)
  function setWidth(value: number) {
    session.width = Math.max(minimum, Math.min(maximum, Math.round(value)))
    resize(session.width)
  }
  const [large, expand] = useState(false)
  // Resizing must not remount an in-flight document save.
  const [saveLayout, save] = useState<{ modal: boolean }>()
  const saving = !!saveLayout
  const modal = saveLayout?.modal ?? (large || !split)
  const [notice, note] = useState('')
  const [before, showBefore] = useState(false)
  const [composer, ask] = useState(!!request || !!edit)
  const [error, report] = useState('')
  const area = useRef<HTMLTextAreaElement>(null)
  const reader = useRef<HTMLDivElement>(null)
  const run = request?.runId ? runs.get(request.runId) : undefined
  const result = useMemo(() => {
    if (!run || run.status !== 'done' || run.threadId !== message.threadId || !bot) return
    return Array.from(messages.values()).findLast(
      (m) =>
        m.runId === run.id &&
        m.botId === bot.id &&
        m.threadId === message.threadId &&
        m.status === 'done' &&
        m.text.trim() &&
        !m.clarification,
    )
  }, [run, bot, message.threadId, messages])
  // Never re-submit a revision if any of the messages behind the
  // current page has since been excluded from recall.
  const canRevise = canReply(message) && parts.every((p) => canReply(messages.get(p.id)))
  const proposal =
    result && canReply(result) && canRevise
      ? whole
        ? sections(result)
        : parts.map((p, i) =>
            i === selected ? { id: result.id, title: pageTitle(result.text), gap: p.gap } : p,
          )
      : undefined
  const original = combine(parts, messages)
  const preview = proposal ? combine(proposal, messages) : undefined
  const displayed = proposal && !before ? proposal : parts
  const title = pageTitle(original)
  const current = saved && parts === savedParts
  const tooLong = !whole && part.range && part.range[1] - part.range[0] > 4000
  const editable = !!bot && canRevise && (!whole || singleSource) && !tooLong
  const active = run?.status === 'working' || run?.status === 'paused'
  const pending = !!request && !request.error && !request.runId
  const unchanged = preview !== undefined && preview === original
  const tooLarge = preview !== undefined && preview.length > 64000
  const selectedEl = useRef<HTMLElement>(null)

  useLayoutEffect(() => {
    const observer = new ResizeObserver(() => layout(measure()))
    observer.observe(document.documentElement)
    const rail = document.querySelector('.workspace > .roster')
    if (rail) observer.observe(rail)
    return () => observer.disconnect()
  }, [])
  useLayoutEffect(() => {
    const el = reader.current
    if (!el) return
    if (!modal) el.focus({ preventScroll: true })
    el.scrollTop = position.current
    return () => {
      position.current = el.scrollTop
      drag.current = null
    }
  }, [modal])
  useLayoutEffect(() => {
    if (composer && !request) area.current?.focus({ preventScroll: true })
  }, [composer, request, modal])
  useLayoutEffect(() => {
    if (composer) selectedEl.current?.scrollIntoView({ block: 'start' })
  }, [composer, selected, result?.id, modal, before])
  useEffect(() => {
    if (!notice) return
    const id = setTimeout(() => note(''), 3500)
    return () => clearTimeout(id)
  }, [notice])
  async function copy(value: string, label: string) {
    try {
      await navigator.clipboard.writeText(value)
      note(label)
    } catch {
      note('Clipboard unavailable. Select the text to copy it.')
    }
  }
  async function send() {
    if (
      !bot ||
      !source ||
      !editable ||
      !edit.trim() ||
      session.read().request !== request ||
      (request && !request.error)
    )
      return
    const key = request?.key || crypto.randomUUID()
    session.update({ request: { key } })
    showBefore(false)
    report('')
    try {
      // Quote by immutable message ID. The worker rechecks both recall and
      // model permissions before every attempt. Never borrow the chat draft.
      const response = await action({
        type: 'editPage',
        threadId: message.threadId,
        botId: bot.id,
        replyTo: source.id,
        quoteRange: whole ? undefined : part.range,
        requestId: key,
        text: (whole ? 'Edit page · ' : 'Edit section · ') + edit.trim(),
      })
      if (!response.runId) throw Error()
      session.update({ request: { key, runId: response.runId } })
    } catch (e) {
      session.update({ request: { key, error: failure(e) } })
    }
  }
  function settle(keep: boolean) {
    if (keep && (!proposal || tooLarge || unchanged)) return
    session.update({
      history: keep && proposal ? [...history.slice(-19), proposal] : history,
      selected: keep && proposal && whole ? (proposal.length > 1 ? -1 : 0) : selected,
      request: undefined,
      edit: '',
    })
    showBefore(false)
    ask(false)
    note(keep ? 'Edit kept in this tab. Save to keep a document.' : 'Original kept.')
  }
  const bar = (
    <div className="pg-bar">
      <span className="page-glyph" aria-hidden="true" />
      <strong title={title} dir="auto">
        {title}
      </strong>
      <button
        className="icon"
        aria-label="Copy original page link"
        title="Copy original page link"
        onClick={() => copy(link, 'Private link to the original page copied.')}
      >
        <Link2 size={17} />
      </button>
      {split && (
        <button
          className="icon"
          aria-label={large ? 'Show beside chat' : 'Expand page'}
          title={large ? 'Show beside chat' : 'Expand page'}
          onClick={() => expand(!large)}
        >
          {large ? <Minimize2 size={17} /> : <Maximize2 size={17} />}
        </button>
      )}
      <button className="icon" aria-label="Close page" title="Close page" onClick={close}>
        <X size={18} />
      </button>
    </div>
  )

  const body = (
    <>
      {bar}
      <div className="pg-tools">
        <button
          type="button"
          className="pg-save"
          disabled={!!request || original.length > 64000 || !!current}
          onClick={() => save({ modal })}
          title={
            original.length > 64000 ? 'Download pages over 64,000 characters instead' : 'Save in Documents'
          }
        >
          {current ? <Check size={15} /> : <Save size={15} />}
          {current ? 'Saved · v' + saved.revision : saved ? 'Save version' : 'Save'}
        </button>
        {history.length > 1 && (
          <button
            type="button"
            aria-label="Undo page edit"
            title="Undo last edit"
            disabled={!!request}
            onClick={() => {
              session.update({ history: history.slice(0, -1), selected: 0 })
              note('Last edit undone.')
            }}
          >
            <Undo2 size={16} />
          </button>
        )}
        <span />
        <button
          type="button"
          title="Copy Markdown"
          aria-label="Copy Markdown"
          onClick={() => copy(combine(displayed, messages), 'Markdown copied.')}
        >
          <Copy size={16} />
        </button>
        <button
          type="button"
          title="Download Markdown"
          aria-label="Download Markdown"
          onClick={() => download(title, combine(displayed, messages))}
        >
          <Download size={16} />
        </button>
        <button
          type="button"
          title="Print or save PDF"
          aria-label="Print or save PDF"
          data-mac-action="print"
          onClick={(event) => {
            if (!event.defaultPrevented) window.print()
          }}
        >
          <Printer size={16} />
        </button>
      </div>
      <div className="pg-reader" ref={reader} tabIndex={0} aria-label="Page content">
        <div className="pg-paper">
          {displayed.map((p, i) => (
            <section
              key={i}
              data-here={(composer && !whole && i === selected) || undefined}
              ref={i === (whole ? 0 : selected) ? selectedEl : undefined}
            >
              <Answer text={partText(p, messages)} sender={message.botId ?? undefined} />
            </section>
          ))}
        </div>
      </div>
      {notice && (
        <div className="pg-note" role="status">
          {notice}
        </div>
      )}
      <div className="pg-footer">
        {!composer ? (
          <>
            <small>
              {current ? 'Saved in Documents' : history.length > 1 ? 'Draft in this tab' : 'Original reply'}
            </small>
            {bot && canRevise && (
              <button className="pill primary" onClick={() => ask(true)}>
                <MessageSquareText size={16} /> Ask for edits
              </button>
            )}
          </>
        ) : (
          <div className="pg-editor">
            <div className="pg-pick">
              {parts.length > 1 ? (
                <select
                  disabled={!!request}
                  aria-label="Section to revise"
                  value={selected}
                  onChange={(e) => session.update({ selected: Number(e.target.value) })}
                >
                  {singleSource && <option value={-1}>Full page</option>}
                  {parts.map((item, i) => (
                    <option key={i} value={i}>
                      {i + 1} · {item.title}
                    </option>
                  ))}
                </select>
              ) : (
                <strong>Full page</strong>
              )}
              {!request && (
                <button className="icon" aria-label="Close edit request" onClick={() => ask(false)}>
                  <X size={16} />
                </button>
              )}
            </div>
            {proposal ? (
              <>
                <div className="pg-options">
                  <button className="pill" aria-pressed={before} onClick={() => showBefore(!before)}>
                    {before ? 'Show edit' : 'Show original'}
                  </button>
                  <button className="pill" onClick={() => settle(false)}>
                    Discard
                  </button>
                  <button
                    className="pill primary"
                    disabled={unchanged || tooLarge}
                    onClick={() => settle(true)}
                  >
                    Keep edit
                  </button>
                </div>
                <small role="status">
                  {tooLarge
                    ? 'The edited page exceeds 64,000 characters. The reply is in chat.'
                    : unchanged
                      ? 'The bot returned the same text.'
                      : before
                        ? 'Showing the original.'
                        : 'Previewing the proposed edit.'}
                </small>
              </>
            ) : request ? (
              <>
                <small role="status">
                  {request.error ||
                    (pending
                      ? 'Opening the request…'
                      : active
                        ? run?.status === 'paused'
                          ? 'Paused. Return to chat to review this task.'
                          : steeringLabel(messages.values(), run) ??
                            (run?.queued ? 'Queued for ' : 'Revising with ') + bot?.name + '…'
                        : 'No usable edit. Check the reply in chat.')}
                </small>
                <div className="pg-options">
                  {request.error && editable && (
                    <button className="pill" onClick={send}>
                      Retry request
                    </button>
                  )}
                  {active && run && (
                    <button
                      className="pill"
                      onClick={async () => {
                        try {
                          await action({ type: 'stop', runId: run.id })
                        } catch (e) {
                          report(failure(e))
                        }
                      }}
                    >
                      Stop
                    </button>
                  )}
                  {active && (
                    <button className="pill" onClick={close}>
                      Back to chat
                    </button>
                  )}
                  {!active && !pending && (
                    <button
                      className="pill"
                      onClick={() => {
                        session.update({ request: undefined })
                        report('')
                      }}
                    >
                      Back to edit
                    </button>
                  )}
                </div>
                {error && <small role="alert">{error}</small>}
              </>
            ) : editable && bot ? (
              <>
                <div className="pg-compose">
                  <textarea
                    ref={area}
                    aria-label="Edit request"
                    rows={2}
                    maxLength={2400}
                    value={edit}
                    placeholder="What should change?"
                    onChange={(e) => session.update({ edit: e.target.value })}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing) {
                        e.preventDefault()
                        void send()
                      }
                    }}
                  />
                  <button
                    aria-label="Send edit request"
                    className="icon"
                    disabled={!edit.trim()}
                    onClick={send}
                  >
                    <ArrowUp size={18} />
                  </button>
                </div>
                <small>
                  {bot.name} receives your edit and the {whole ? 'full page' : 'selected section'}. Reply in
                  chat · {bot.order.map((id) => names[id]).join(' → ')}.
                </small>
              </>
            ) : (
              <small>
                {tooLong
                  ? singleSource
                    ? 'Choose Full page or a section of up to 4,000 characters.'
                    : 'Choose a shorter section. Save to Documents for manual edits.'
                  : 'This source is unavailable for a reply.'}
              </small>
            )}
          </div>
        )}
      </div>
      {saving && (
        <SaveDocument
          threadId={message.threadId}
          csrf={state.csrf}
          name={saved?.name ?? title}
          text={original}
          edition={saved ? { ...saved, currentRevision: saved.revision } : undefined}
          close={() => save(undefined)}
          done={(document) => {
            session.update({ saved: document, savedParts: parts })
            save(undefined)
            note('Saved to Documents · Version ' + document.revision)
          }}
        />
      )}
    </>
  )
  return modal ? (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open && !saving) close()
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className="rp-backdrop" />
        <Dialog.Viewport className="rp-viewport pg-viewport">
          <Dialog.Popup className="pg-panel pg-wide" initialFocus={reader}>
            <Dialog.Title className="pg-hidden">Page · {title}</Dialog.Title>
            {body}
          </Dialog.Popup>
        </Dialog.Viewport>
      </Dialog.Portal>
    </Dialog.Root>
  ) : (
    <aside
      aria-label={'Page · ' + title}
      className="pg-panel pg-side"
      style={{ width }}
      onKeyDown={(e) => {
        if (
          e.key === 'Escape' &&
          !saving &&
          !e.defaultPrevented &&
          e.currentTarget.contains(e.target as Node)
        )
          close()
      }}
    >
      <div
        role="separator"
        tabIndex={0}
        className="pg-resize"
        aria-label="Resize page"
        aria-orientation="vertical"
        aria-valuemin={minimum}
        aria-valuemax={Math.max(maximum, minimum)}
        aria-valuenow={width}
        aria-valuetext={width + ' pixels'}
        title="Drag to resize · Double-click to reset"
        onPointerDown={(e) => {
          if (e.button !== 0 || !e.isPrimary) return
          e.currentTarget.setPointerCapture(e.pointerId)
          drag.current = { pointer: e.pointerId, start: e.clientX, width }
        }}
        onPointerMove={(e) => {
          const d = drag.current
          if (d?.pointer === e.pointerId) setWidth(d.width + d.start - e.clientX)
        }}
        onLostPointerCapture={() => {
          drag.current = null
        }}
        onDoubleClick={() => {
          session.width = undefined
          resize(undefined)
        }}
        onKeyDown={(e) => {
          const step = e.shiftKey ? 80 : 24
          if (e.key === 'ArrowLeft') setWidth(width + step)
          else if (e.key === 'ArrowRight') setWidth(width - step)
          else if (e.key === 'Home') setWidth(minimum)
          else if (e.key === 'End') setWidth(maximum)
          else return
          e.preventDefault()
        }}
      />
      {body}
    </aside>
  )
}
