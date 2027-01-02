import { type ReactNode, useId, useLayoutEffect, useRef, useState } from 'react'
import { Check, Clock3, Key, ShieldQuestion, TriangleAlert, X } from 'lucide-react'
import './approval-card.css'

type Field = { name: string; value: string }
type Preview = Partial<Record<'account' | 'to' | 'summary' | 'body' | 'irreversible', string>>
export type ApprovalAnswer = 'once' | 'no' | 'always'
export type ApprovalStatus = 'sent' | 'no' | 'waiting' | 'unclear' | 'done' | 'approved' | 'closed'
export type Approval = {
  id: string
  botId: string
  threadId: string
  tool: string
  title: string
  reason: string
  expires: number
  always: string | null
  preview: readonly Field[] | Preview
  fields: readonly Field[]
  // Absent for an open question from approvals.waiting().
  status?: ApprovalStatus
}
type Props = {
  card: Approval
  busy: boolean
  onAnswer: (id: string, answer: ApprovalAnswer) => void | ApprovalStatus | Promise<ApprovalStatus | void>
}

const messages: Record<ApprovalStatus, string> = {
  sent: 'Sent',
  no: 'You said no',
  waiting: 'Waiting for you',
  unclear: 'This may have been sent. Check before trying again.',
  done: 'Done',
  approved: 'Approved',
  closed: 'This question is no longer open.',
}

export function Receipt({ status }: { status: ApprovalStatus }) {
  const Icon = status === 'unclear' ? TriangleAlert : status === 'waiting' || status === 'closed' ? Clock3 : status === 'no' ? X : Check
  return (
    <div className="approval-receipt" data-status={status} role="status">
      <Icon aria-hidden="true" size={17} /> {messages[status]}
    </div>
  )
}

function Fields({ fields }: { fields: readonly Field[] }) {
  return (
    <dl className="approval-fields">
      {fields.map(({ name, value }, i) => (
        <div key={i}>
          <dt>{name}</dt>
          <dd dir="auto">{value}</dd>
        </div>
      ))}
    </dl>
  )
}

// Announce overflow only when the full content does not fit, including after
// a font or viewport change. Never parse a message as HTML or Markdown.
function FullText({ children, label = 'Full text' }: { children: ReactNode; label?: string }) {
  const node = useRef<HTMLDivElement>(null)
  const [scroll, setScroll] = useState(false)
  const labelId = useId()
  useLayoutEffect(() => {
    const box = node.current!
    const measure = () => setScroll(box.scrollHeight > box.clientHeight + 1)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(box)
    observer.observe(box.firstElementChild!)
    return () => observer.disconnect()
  }, [])
  return (
    <div className="approval-full">
      <div id={labelId}>{label}{scroll && ' · Scroll to read all'}</div>
      <div ref={node} className="approval-body" role="region" aria-labelledby={labelId} tabIndex={scroll ? 0 : undefined}>
        <div dir="auto">{children}</div>
      </div>
    </div>
  )
}

// Use the tool and the exact action behind the preview. Text in a message
// or a recipient's name must never decide what the approval button says.
function actionLabel(card: Approval) {
  switch (card.tool) {
    case 'save_skill': return 'Save skill'
    case 'watch_app':
    case 'watch_page': return 'Start watching'
    case 'send_message': return 'Send message'
    case 'send_once':
    case 'send_mail': return 'Send email'
    case 'read_app': return 'Allow once'
    case 'use_app': {
      if (card.fields.some(f => f.name === 'chooseAccount' && f.value === 'true')) return 'Use account'
      switch (card.fields.find(f => f.name === 'slug')?.value) {
        case 'GMAIL_SEND_EMAIL': return 'Send email'
        case 'SLACK_SEND_MESSAGE': return 'Send message'
        case 'TWITTER_CREATION_OF_A_POST':
        case 'LINKEDIN_CREATE_LINKED_IN_POST': return 'Post'
      }
    }
  }
  return 'Approve once'
}

// A watch includes the exact source as one JSON line. Show all its
// values as text, keeping the original for any unfamiliar format.
function watchText(body: string) {
  const parts = body.split('\n\n')
  const source = parts[1]
  if (!source?.startsWith('{')) return body
  try {
    const data = JSON.parse(source)
    if (JSON.stringify(data) !== source || !Object.values(data).every(v => typeof v === 'string' && !/[\r\n]/.test(v)))
      return body
    const labels = new Map([['kind', 'Source'], ['url', 'Website'], ['slug', 'Action'], ['field', 'Watch for']])
    parts[1] = Object.entries(data).map(([key, value]) => (labels.get(key) ?? key[0].toUpperCase() + key.slice(1)) + ' · ' + value).join('\n')
    return parts.join('\n\n')
  } catch {
    return body
  }
}

function Question({ card, busy, onAnswer }: Props) {
  const heading = useId()
  const Icon = card.tool === 'browser_sign_in' ? Key : ShieldQuestion
  const locked = useRef(false)
  const [pending, setPending] = useState(false)
  const [retry, setRetry] = useState(false)
  const [result, setResult] = useState<ApprovalStatus>()
  const status = card.status ?? result
  const preview: Preview = Array.isArray(card.preview)
    ? Object.fromEntries(card.preview.map(({ name, value }) => [name, value]))
    : card.preview
  const { account, to, summary, body, irreversible } = preview
  const watch = ['watch_page', 'watch_app', 'manage_watch'].includes(card.tool)
  const label = watch ? 'Watch details' : card.tool === 'save_skill' ? 'Skill details' : 'Full text'

  async function answer(choice: ApprovalAnswer) {
    if (busy || locked.current || status) return
    locked.current = true
    setPending(true)
    setRetry(false)
    try {
      const confirmed = await onAnswer(card.id, choice)
      // A tap alone does not prove the app sent anything.
      setResult(confirmed || (choice === 'no' ? 'no' : 'approved'))
    } catch {
      // The server takes one answer to a question, so a second try is safe
      // even when the first one arrived and only its reply was lost.
      locked.current = false
      setPending(false)
      setRetry(true)
    }
  }

  if (status) return <Receipt status={status} />
  return (
    <section className="approval-card" aria-labelledby={heading}>
      <div className="approval-heading">
        <Icon aria-hidden="true" size={20} />
        <h3 id={heading}>{card.title}</h3>
      </div>
      {card.reason && <p className="approval-reason">{card.reason}</p>}
      {(account || to) && <dl className="approval-fields">
        {account && <div><dt>Account</dt><dd dir="auto">{account}</dd></div>}
        {to && <div><dt>To</dt><dd dir="auto">{to}</dd></div>}
      </dl>}
      {summary && summary !== card.title && <p dir="auto">{summary}</p>}
      {body && <FullText label={label}>{watch ? watchText(body) : body}</FullText>}
      {card.fields.length > 0 && (body ? (
        <details>
          <summary>All details ({card.fields.length})</summary>
          <FullText label="Details"><Fields fields={card.fields} /></FullText>
        </details>
      ) : <FullText label="Details"><Fields fields={card.fields} /></FullText>)}
      {irreversible && <p className="approval-warning">
        <TriangleAlert aria-hidden="true" size={17} /><span dir="auto">{irreversible}</span>
      </p>}
      {retry && <p role="alert">Couldn’t confirm your answer. Please try again.</p>}
      <div className="approval-actions" aria-busy={busy || pending}>
        <button disabled={busy || pending} type="button" onClick={() => answer('no')}>Decline</button>
        <button disabled={busy || pending} type="button" className="approval-yes" onClick={() => answer('once')}>
          {actionLabel(card)}
        </button>
        {card.always?.trim() && (
          <button disabled={busy || pending} type="button" className="approval-always" onClick={() => answer('always')}>
            Always for {card.always}
          </button>
        )}
      </div>
    </section>
  )
}

export function ApprovalCard(props: Props) {
  // A changed preview reopens the same server ID with a new expiry. Isolate
  // its lock and receipt so a slow answer cannot close the new question.
  return <Question key={props.card.id + '/' + props.card.expires} {...props} />
}

export default ApprovalCard
