import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, ChevronRight, CornerDownRight, Search, Send, ShieldCheck, UsersRound } from 'lucide-react'
import { failure, names, type Action, type Bot, type Model, type Snapshot, type Thread } from './client'
import { Panel } from './panels'
import { Avatar, ProviderLogo } from './marks'
import './specialist-review.css'

type Props = {
  bot: Bot
  state: Snapshot
  thread: Thread
  action: Action
  close: () => void
  initial: string
}
const max = 4000
const normalize = (term: string) => term.normalize('NFKC').trim().toLowerCase().replace(/\s+/gu, ' ')
function Identity({ bot, info }: { bot: Bot; info: string }) {
  return (
    <div className="sp-who">
      <Avatar bot={bot} size={33} />
      <div>
        <strong dir="auto">{bot.name}</strong>
        {bot.roleTitle && <span dir="auto">{bot.roleTitle}</span>}
        <small>{info}</small>
      </div>
    </div>
  )
}
function Models({ shared, providers }: { shared: Model[]; providers: Snapshot['providers'] }) {
  return (
    <div className="sp-shared">
      <strong>
        <ShieldCheck size={16} />
        Allowed for everyone
      </strong>
      {shared.length ? (
        <div className="sp-models">
          {shared.map((id) => (
            <span key={id}>
              <ProviderLogo id={id} size={14} />
              {names[id]}
              {providers[id]?.quotaHold ? ' · Usage hold' : providers[id]?.ready ? '' : ' · Not connected'}
            </span>
          ))}
        </div>
      ) : (
        <p>No model is permitted for everyone. Remove a selection or update model access first.</p>
      )}
    </div>
  )
}

export default function SpecialistReview({ bot, state, thread, action, close, initial }: Props) {
  const [draft, change] = useState(initial)
  const [search, find] = useState('')
  const [ids, select] = useState<string[]>([])
  const [review, approve] = useState<string>()
  const [error, report] = useState('')
  const [busy, wait] = useState(false)
  const content = useRef<HTMLDivElement>(null)
  const lock = useRef(false)
  // Retain the ticket on transport failure, including after an edit and undo.
  const ticket = useRef<{ key: string; id: string } | null>(null)
  const { providers, bots } = state
  const direct = !thread.group && thread.botIds.length === 1 && thread.botIds[0] === bot.id
  const others = bots.filter((item) => item.id !== bot.id)
  const selected = ids
    .map((id) => others.find((item) => item.id === id))
    .filter((item): item is Bot => !!item)
  const members = [bot, ...selected]
  const shared = bot.order.filter((id) => selected.every((item) => item.order.includes(id)))
  const available = (id: Model) => providers[id]?.ready && !providers[id]?.quotaHold
  const modelReady = shared.some(available)
  const text = draft.trim()
  const missing = ids.length !== selected.length
  const valid =
    direct && !!text && draft.length <= max && ids.length > 0 && ids.length <= 4 && !missing && modelReady
  const visible = others.filter(
    (item) =>
      ids.includes(item.id) ||
      normalize([item.name, item.roleTitle, ...item.order.map((id) => names[id])].join(' ')).includes(
        normalize(search),
      ),
  )
  const send = {
    type: 'askSpecialists',
    threadId: thread.id,
    text,
    confirmed: true,
    members: members.map(({ id, name, order }) => ({
      id,
      name,
      order,
      revision: state.profileRevisions?.[id] ?? null,
    })),
  }
  // Personal instructions and title visibility take part only in the local
  // comparison. The request itself carries just the brief and approved roster.
  const snapshot = JSON.stringify([
    send,
    members.map((item) => [item.roleTitle, item.roleShared, item.instructions]),
    shared.map((id) => [id, providers[id]?.ready, providers[id]?.quotaHold?.since]),
  ])
  const changed = !!review && (!valid || review !== snapshot)
  useEffect(() => {
    const el = content.current
    if (el?.parentElement) el.parentElement.scrollTop = 0
    el?.focus({ preventScroll: true })
  }, [review, changed])
  function edit() {
    approve(undefined)
    report('')
  }
  async function submit() {
    if (lock.current || !review || changed || !valid) return
    lock.current = true
    const key = JSON.stringify(send)
    if (ticket.current?.key !== key) ticket.current = { key, id: crypto.randomUUID() }
    wait(true)
    report('')
    try {
      await action({ ...send, requestId: ticket.current.id })
      close()
    } catch (e) {
      report(failure(e))
    } finally {
      lock.current = false
      wait(false)
    }
  }
  return (
    <Panel title="Ask specialists" close={close} locked={busy}>
      <div className="sp-review" ref={content} tabIndex={-1}>
        {!direct ? (
          <p>Open a direct chat to ask specialists.</p>
        ) : review ? (
          <>
            <button type="button" className="sp-back" disabled={busy} onClick={edit}>
              <ArrowLeft size={15} />
              Edit brief
            </button>
            {changed ? (
              <div role="alert">
                A profile or its model access changed. If you already sent this request, check task activity
                before retrying. Edit the brief to review the current team.
              </div>
            ) : (
              <>
                <h3>Review your brief</h3>
                <div className="sp-copy" dir="auto">
                  {text}
                </div>
                <section className="sp-final">
                  <h3>Independent reviews</h3>
                  <div className="sp-card">
                    {selected.map((item) => (
                      <Identity
                        key={item.id}
                        bot={item}
                        info={item.order
                          .filter((id) => shared.includes(id))
                          .map((id) => names[id])
                          .join(' → ')}
                      />
                    ))}
                  </div>
                  <h3>
                    <CornerDownRight size={15} />
                    Combines the results
                  </h3>
                  <div className="sp-card">
                    <Identity bot={bot} info={shared.map((id) => names[id]).join(' → ')} />
                  </div>
                </section>
                <Models shared={shared} providers={providers} />
                <p>
                  <bdi>{bot.name}</bdi> combines the reviews here. Each reply stays in this chat. Long
                  responses may be shortened.
                </p>
                <p>
                  Each bot can use only the models above, in its own order, with its own instructions. This
                  uses your subscriptions.
                </p>
                <p>
                  No private chat history, attachments or further handoffs. This leaves your original draft in
                  place.
                </p>
                {error && (
                  <div role="alert">
                    {error} Check activity if the confirmation was lost. Retrying this brief reuses the same
                    request.
                  </div>
                )}
                <button type="button" className="pill primary" disabled={busy} onClick={submit}>
                  <Send size={15} />
                  {busy ? 'Sending…' : error ? 'Retry request' : 'Send to specialists'}
                </button>
              </>
            )}
          </>
        ) : (
          <>
            <div className="sp-intro">
              <Avatar bot={bot} size={36} />
              <p>
                <bdi>{bot.name}</bdi> combines independent reviews from up to four other bots. Only this brief
                is shared from your chat. Reviews appear here.
              </p>
            </div>
            <label className="sp-field">
              <span className="sp-title">
                Brief <small>{draft.length.toLocaleString()} / 4,000</small>
              </span>
              <textarea
                className="rp-input"
                maxLength={max}
                aria-label="Brief"
                placeholder="What should the team review?"
                value={draft}
                onChange={(e) => change(e.target.value)}
              />
            </label>
            {draft.length > max && (
              <p role="alert">
                Shorten this copy to 4,000 characters or fewer. Your chat draft is unchanged.
              </p>
            )}
            <div className="sp-select">
              <h3>
                <UsersRound size={16} />
                Specialists <small>{ids.length} of 4</small>
              </h3>
              {others.length === 0 ? (
                <p>Create another bot in Settings to ask for an independent review.</p>
              ) : (
                <>
                  {others.length > 5 && (
                    <label className="sp-search">
                      <Search size={16} />
                      <input
                        type="search"
                        className="rp-input"
                        aria-label="Find a specialist"
                        placeholder="Search name, role or model"
                        value={search}
                        onChange={(e) => find(e.target.value)}
                      />
                    </label>
                  )}
                  {missing && (
                    <button className="sp-back" onClick={() => select(selected.map((item) => item.id))}>
                      Remove unavailable selections
                    </button>
                  )}
                  <div className="sp-choices sp-card" role="group" aria-label="Choose specialists">
                    {visible.map((item) => {
                      const checked = ids.includes(item.id)
                      const permitted = item.order.filter((id) => shared.includes(id))
                      const reason = checked
                        ? ''
                        : ids.length >= 4
                          ? 'Four specialists selected'
                          : !permitted.length
                            ? 'No shared model'
                            : !permitted.some(available)
                              ? 'No shared model available'
                              : ''
                      const info = item.order.map((id) => names[id]).join(' · ')
                      return (
                        <label key={item.id} className="sp-choice">
                          <Identity bot={item} info={info} />
                          {reason && <span>{reason}</span>}
                          <input
                            type="checkbox"
                            aria-label={item.name}
                            aria-description={[item.roleTitle, info, reason].filter(Boolean).join(' · ')}
                            disabled={!!reason}
                            checked={checked}
                            onChange={() =>
                              select(checked ? ids.filter((id) => id !== item.id) : [...ids, item.id])
                            }
                          />
                        </label>
                      )
                    })}
                    {visible.length === 0 && <p>No matching specialists.</p>}
                  </div>
                </>
              )}
            </div>
            <Models shared={shared} providers={providers} />
            {!modelReady && !!shared.length && (
              <p>At least one shared model must be signed in and free of usage holds.</p>
            )}
            <button
              type="button"
              className="pill primary"
              disabled={!valid}
              onClick={() => approve(snapshot)}
            >
              Review brief
              <ChevronRight size={16} />
            </button>
          </>
        )}
      </div>
    </Panel>
  )
}
