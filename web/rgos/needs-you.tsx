// What a bot waits for, at the end of its chat: a yes or no, or a sign-in only
// the owner can finish. The server keeps each one open until it is answered,
// so it is here again after a reload and on every other device.
import { Suspense, useEffect, useState } from 'react'
import { ChevronRight, Clock3, KeyRound } from 'lucide-react'
import { ApprovalCard, Receipt, type Approval, type ApprovalAnswer, type ApprovalStatus } from './approval-card'
import type { BrowserTakeover, Turn } from './browser-takeover'
import { failure, request, type Action, type Bot, type Thread } from './client'
import { Avatar } from './marks'
import { lazyPanel } from './panels'
import './needs-you.css'

type Page = Omit<Parameters<typeof BrowserTakeover>[0], 'onClose'> & { close: () => void }
const Takeover = lazyPanel('Finish the sign-in', async () => {
  const { BrowserTakeover } = await import('./browser-takeover')
  return { default: ({ close, ...page }: Page) => <BrowserTakeover {...page} onClose={close} /> }
})

/** Turns true at that moment, also in a page nobody touches. */
function usePast(time: number) {
  const [past, pass] = useState(() => time <= Date.now())
  useEffect(() => {
    const left = time - Date.now()
    pass(left <= 0)
    if (left <= 0) return
    const id = setTimeout(() => pass(true), Math.min(left, 2 ** 31 - 1))
    return () => clearTimeout(id)
  }, [time])
  return past
}

// A bot of this chat speaks for itself. A bot it asked for help says so.
function Asker({ bot, thread }: { bot?: Bot; thread: Thread }) {
  const helps = bot && !thread.botIds.includes(bot.id)
  return bot && (thread.group || helps) ? (
    <div className="ny-bot">
      <Avatar bot={bot} size={20} />
      <span>
        <bdi>{bot.name}</bdi>
        {helps && ' is helping here and asks you'}
      </span>
    </div>
  ) : null
}

function Question({ card, answer }: { card: Approval; answer: (card: Approval, how: ApprovalAnswer) => Promise<ApprovalStatus> }) {
  if (usePast(card.expires))
    return (
      <p className="ny-over" role="status">
        <Clock3 size={16} aria-hidden="true" /> This question ran out: {card.title}. Ask again if you still want it.
      </p>
    )
  return <ApprovalCard card={card} busy={false} onAnswer={(_, how) => answer(card, how)} />
}

function SignIn({ turn, open }: { turn: Turn; open: () => void }) {
  if (usePast(turn.expires)) return null
  return (
    <button type="button" className="ny-sign-in" onClick={open}>
      <KeyRound size={20} aria-hidden="true" />
      <span>
        <strong>Finish the sign-in on {turn.host}</strong>
        <small>{turn.why}</small>
      </span>
      <ChevronRight size={16} aria-hidden="true" />
    </button>
  )
}

type Props = {
  approvals?: Approval[]
  signIns?: Turn[]
  bots: Bot[]
  thread: Thread
  csrf: string
  /** Changes with the last message. An answer's receipt stays until then. */
  latest?: string
  action: Action
}
export function NeedsYou({ approvals = [], signIns = [], bots, thread, csrf, latest, action }: Props) {
  const [told, tell] = useState<{ id: string; status: ApprovalStatus; latest?: string }[]>([])
  const [opened, open] = useState<Turn>()
  async function answer({ id }: Approval, how: ApprovalAnswer): Promise<ApprovalStatus> {
    let status: ApprovalStatus = how === 'no' ? 'no' : 'approved'
    try {
      await action({ type: 'answerApproval', approvalId: id, answer: how })
    } catch (error) {
      // Answered on another device, or it ran out.
      if (!/no longer open/.test(failure(error))) throw error
      status = 'closed'
    }
    tell((old) => [...old.filter((one) => one.id !== id), { id, status, latest }])
    return status
  }
  const shown = new Set(approvals.map(({ id }) => id))
  const receipts = told.filter((one) => !shown.has(one.id) && one.latest === latest)
  const bot = (id: string) => bots.find((one) => one.id === id)
  return (
    <>
      {(!!approvals.length || !!signIns.length || !!receipts.length) && (
        <div className="needs-you">
          {receipts.map(({ id, status }) => (
            <Receipt key={id} status={status} />
          ))}
          {approvals.map((card) => (
            <div key={card.id}>
              <Asker bot={bot(card.botId)} thread={thread} />
              <Question card={card} answer={answer} />
            </div>
          ))}
          {signIns.map((turn) => (
            <div key={turn.id}>
              <Asker bot={bot(turn.botId)} thread={thread} />
              <SignIn turn={turn} open={() => open(turn)} />
            </div>
          ))}
        </div>
      )}
      {opened && (
        <Suspense fallback={null}>
          <Takeover
            turn={opened}
            call={(step) => request('/api/sign-ins', step, csrf)}
            close={() => open(undefined)}
          />
        </Suspense>
      )}
    </>
  )
}
