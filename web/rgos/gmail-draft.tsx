import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { CheckCircle2, TriangleAlert, LoaderCircle, PencilLine, ArrowRight } from 'lucide-react'
import { failure, request, type Message } from './client'
import { Panel } from './panels'
import { AppTile } from './app-icons'
import { formatMessage } from './message-format'
import { AccountPicker, type AccountChoice } from './integrations'
import './gmail-draft.css'

type Review = { status: 'review'; to: string; subject: string; body: string; token: string; mailbox: string }
type Receipt = {
  choices?: AccountChoice[]
  status: 'ready' | 'setup' | 'saving' | 'unknown' | 'saved'
  accepted?: boolean
}
type Result = Review | Receipt

export default function GmailDraft({
  message,
  csrf,
  close,
  connect,
}: {
  message: Message
  csrf: string
  close: () => void
  connect: () => void
}) {
  const [to, typeTo] = useState('')
  const [subject, title] = useState('')
  const [body, edit] = useState(message.text)
  const [before, remember] = useState<{ subject: string; body: string }>()
  const [choices, setChoices] = useState<AccountChoice[]>()
  const [connection, pick] = useState('')
  const [result, show] = useState<Result>()
  const [busy, wait] = useState(false)
  const [error, warn] = useState('')
  const [checking, refresh] = useState(false)
  const loading = useRef(false)
  const form = useRef<HTMLDivElement>(null)
  const approval = result?.status === 'review' ? result : undefined
  const status =
    result?.status === 'saved' || result?.status === 'unknown'
      ? result.status
      : message.draftState || result?.status
  const id = message.id
  const accepted = result && 'accepted' in result && result.accepted
  const keepCopy = !accepted && (to || subject || body !== message.text)

  // Entering the screen reads only local state. No Composio operation runs
  // until the owner explicitly asks to check the connected mailbox.
  useEffect(() => {
    if (!checking && status && status !== 'saving') return
    const controller = new AbortController()
    let timer: number | undefined
    async function poll() {
      try {
        const data = await request<Receipt>(
          '/api/gmail-draft',
          { messageId: id, action: 'status' },
          csrf,
          controller.signal,
        )
        if (controller.signal.aborted) return
        show(data)
        refresh(false)
        warn('')
        if (data.status === 'saving') timer = window.setTimeout(poll, 1500)
      } catch (e) {
        if (!controller.signal.aborted) {
          warn(failure(e))
          refresh(false)
        }
      }
    }
    void poll()
    return () => {
      controller.abort()
      window.clearTimeout(timer)
    }
  }, [status, checking, id, csrf])
  useEffect(() => {
    if (!approval) return
    const token = approval.token
    return () => {
      // Cancel, Back or moving away invalidates a review. Confirm itself
      // consumes it, so this is deliberately idempotent.
      void request('/api/gmail-draft', { messageId: id, action: 'discard', token }, csrf).catch(() => {})
    }
  }, [approval, id, csrf])
  useLayoutEffect(() => {
    const node = form.current
    if (node?.parentElement) node.parentElement.scrollTop = 0
    if (status) node?.focus({ preventScroll: true })
  }, [status])
  useLayoutEffect(() => {
    if (!error) return
    const alert = form.current?.querySelector<HTMLElement>('[role="alert"]')
    alert?.focus({ preventScroll: true })
    alert?.scrollIntoView({ block: 'start' })
  }, [error])
  useEffect(() => {
    if (!approval || status !== 'review') return
    const expire = window.setTimeout(() => {
      // The host separately checks the exact deadline at the point of save.
      if (loading.current) return
      show({ status: 'ready' })
      warn('Review expired. Check the account and contents again.')
    }, 180000)
    return () => window.clearTimeout(expire)
  }, [approval, status])
  async function submit() {
    if (loading.current) return
    loading.current = true
    wait(true)
    warn('')
    try {
      const data = await request<Result>(
        '/api/gmail-draft',
        approval
          ? {
              action: 'approve',
              messageId: id,
              token: approval.token,
              approved: true,
            }
          : {
              action: 'prepare',
              ...(connection && { connection }),
              messageId: id,
              to: to.trim(),
              subject: subject.trim(),
              body,
            },
        csrf,
      )
      if (data.status === 'ready' && data.choices) {
        setChoices(data.choices)
        pick('')
      }
      show(data)
    } catch (e) {
      if (approval) {
        // Don't let a lost response become a second write. Reconcile the
        // durable receipt before allowing a new review.
        try {
          const check = await request<Receipt>('/api/gmail-draft', { action: 'status', messageId: id }, csrf)
          show(check)
          if (check.status === 'ready') warn(failure(e))
        } catch {
          show({ status: 'unknown' })
        }
      } else warn(failure(e))
    } finally {
      wait(false)
      loading.current = false
    }
  }
  const ready = (!choices || !!connection) && body.trim() && subject.trim() && body.length <= 12000
  const labeled =
    !subject &&
    body.match(/^(?:Subject:|\*\*Subject:\*\*|\*\*Subject\*\*:)[ \t]+([^\r\n]{1,180})\r?\n(?:[ \t]*\r?\n)?/i)
  const simplified = body.length <= 64000 ? formatMessage(body) : body
  const check = () => {
    warn('')
    refresh(true)
  }
  return (
    <Panel
      title={status === 'review' ? 'Review Gmail draft' : 'Gmail draft'}
      close={() => {
        if (!loading.current) close()
      }}
    >
      <div className="gmail-draft" ref={form} tabIndex={-1}>
        {error && (
          <div role="alert" tabIndex={-1}>
            {error}
          </div>
        )}
        {error && (!status || status === 'saving') && (
          <button className="pill" onClick={check}>
            Check status
          </button>
        )}
        {error && status === 'ready' && /connect|mailbox|Gmail account/i.test(error) && (
          <button className="pill" onClick={connect}>
            Manage connections
          </button>
        )}
        {status === 'setup' && (
          <>
            <div className="gmail-person">
              <AppTile slug="gmail" />
              <strong>Connect Gmail through Composio</strong>
            </div>
            <p className="rp-detail">
              Check the Google permissions for saving drafts. Your reply will stay in this chat until you
              review and approve a draft.
            </p>
            <button className="pill primary" onClick={connect}>
              Connect apps
            </button>
          </>
        )}
        {!error && (!status || status === 'saving') && (
          <div className="gmail-person" role="status">
            <LoaderCircle className="spin" size={18} />
            {status === 'saving' ? 'Saving your draft…' : 'Checking draft status…'}
          </div>
        )}
        {status === 'ready' && (
          <form
            className="rp-form"
            onSubmit={(e) => {
              e.preventDefault()
              if (ready && !busy) void submit()
            }}
          >
            <div className="gmail-person">
              <AppTile slug="gmail" />
              <div>
                <strong>Save a copy in Gmail</strong>
                <span className="rp-detail">Plain text only. No email will be sent.</span>
              </div>
            </div>
            {choices && (
              <AccountPicker choices={choices} connection={connection} select={pick} disabled={busy} />
            )}
            <label>
              <span className="rp-label">To (optional)</span>
              <input
                type="email"
                className="rp-input"
                placeholder="One email address"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                disabled={busy}
                value={to}
                onChange={(e) => typeTo(e.target.value)}
                maxLength={254}
              />
            </label>
            <label>
              <span className="rp-label">Subject</span>
              <input
                className="rp-input"
                required
                disabled={busy}
                placeholder="Add a subject"
                maxLength={180}
                value={subject}
                onChange={(e) => {
                  remember(undefined)
                  title(e.target.value)
                }}
              />
            </label>
            <label>
              <span className="rp-label">Draft text</span>
              <textarea
                className="rp-input"
                rows={7}
                disabled={busy}
                value={body}
                onChange={(e) => {
                  remember(undefined)
                  edit(e.target.value)
                }}
                required
              />
            </label>
            {(before || labeled || simplified !== body) && (
              <div className="gmail-actions">
                {labeled && labeled[1].trim() && (
                  <button
                    type="button"
                    className="pill"
                    disabled={busy}
                    onClick={() => {
                      remember({ subject, body })
                      title(labeled[1].trim())
                      edit(body.slice(labeled[0].length))
                    }}
                  >
                    Use subject line
                  </button>
                )}
                {simplified !== body && (
                  <button
                    type="button"
                    className="pill"
                    disabled={busy}
                    onClick={() => {
                      remember({ subject, body })
                      edit(simplified)
                    }}
                  >
                    Simplify formatting
                  </button>
                )}
                {before && (
                  <button
                    type="button"
                    className="pill"
                    disabled={busy}
                    onClick={() => {
                      title(before.subject)
                      edit(before.body)
                      remember(undefined)
                    }}
                  >
                    Undo last change
                  </button>
                )}
              </div>
            )}
            {body.length > 12000 && <p role="alert">Shorten the text by {body.length - 12000} characters.</p>}
            <p className="rp-detail">
              Review checks the connected Gmail address via Composio. Your text stays on your private host
              until you approve the save.
            </p>
            <button className="pill primary" disabled={!ready || busy}>
              {busy ? 'Checking mailbox…' : 'Review draft'}
              <ArrowRight size={15} />
            </button>
          </form>
        )}
        {status === 'review' && approval && (
          <>
            <div className="gmail-person">
              <AppTile slug="gmail" />
              <div>
                <span className="rp-detail">Gmail account · Review expires in 3 minutes</span>
                <strong dir="ltr">{approval.mailbox}</strong>
              </div>
            </div>
            <div className="gmail-paper">
              <div>
                <span>To</span>
                <bdi>{approval.to || 'No recipient'}</bdi>
              </div>
              <div>
                <span>Subject</span>
                <strong dir="auto">{approval.subject}</strong>
              </div>
              <p dir="auto">{approval.body}</p>
            </div>
            <p className="rp-detail">
              Composio will save one unsent draft in <bdi>{approval.mailbox}</bdi>. Any edits require a new
              review.
            </p>
            <div className="gmail-actions">
              <button className="pill" disabled={busy} onClick={() => show({ status: 'ready' })}>
                <PencilLine size={14} />
                Edit
              </button>
              <button className="pill primary" disabled={busy} onClick={() => void submit()}>
                {busy ? 'Saving…' : 'Save Gmail draft'}
              </button>
            </div>
          </>
        )}
        {status === 'saved' && (
          <>
            <div className="gmail-person" role="status">
              <CheckCircle2 size={20} />
              <strong>Draft saved to Gmail</strong>
            </div>
            <p className="rp-detail">
              {accepted
                ? 'Check Drafts in the reviewed mailbox. No email was sent.'
                : 'A draft was saved from this answer. The receipt covers the original save, which may have been approved on another device. No email was sent.'}
            </p>
            <button className="pill primary" onClick={close}>
              Done
            </button>
          </>
        )}
        {status === 'unknown' && (
          <>
            <div className="gmail-person" role="status">
              <TriangleAlert size={20} />
              <strong>Check Gmail before continuing</strong>
            </div>
            <p className="rp-detail">
              We couldn’t confirm the save. Check Drafts in the reviewed account. RGOS won’t repeat this
              request.
            </p>
            <button className="pill" disabled={checking} onClick={check}>
              {checking ? 'Checking…' : 'Check local receipt'}
            </button>
          </>
        )}
        {keepCopy && (status === 'saved' || status === 'unknown') && (
          <details className="gmail-copy">
            <summary>Keep a copy of your edits</summary>
            <p className="rp-detail">The saved version may differ. Copy your edits before closing.</p>
            <textarea
              className="rp-input"
              readOnly
              rows={6}
              aria-label="Your local edits"
              value={[to, subject, '', body].join('\n')}
              onFocus={(e) => e.currentTarget.select()}
            />
          </details>
        )}
      </div>
    </Panel>
  )
}
