import { useLayoutEffect, useRef, useState } from 'react'
import { ArrowLeft, Check, ChevronRight, Pencil } from 'lucide-react'
import { Avatar } from './marks'
import { swatches, type BotAvatar } from './preferences'
import './specialized-roles.css'

export type Preset = {
  title: string
  focus: string
  brief: string
  icon: NonNullable<BotAvatar['icon']>
  shape: BotAvatar['shape']
  color: number
}

const leadership: Preset[] = [
  {
    title: 'CEO',
    focus: 'Strategy and priorities',
    icon: 'Compass',
    shape: 'Hexagon',
    color: 0,
    brief:
      'Help the owner make company decisions. Name the decision, the customer problem, the constraint and the outcome that matters. Compare two credible options and the cost of doing nothing. Recommend one, explain what to stop doing, then propose the next owner, deadline and measure of success. Flag assumptions and what evidence would change the recommendation. Leave commitments and spending to the owner.',
  },
  {
    title: 'CMO',
    focus: 'Audience and campaigns',
    icon: 'Signal',
    shape: 'Circle',
    color: 3,
    brief:
      'Plan marketing around a specific customer, problem and offer. Separate actual customer evidence from hypotheses. Draft the main promise, supporting proof and call to action. Pick a channel, propose two creative variations and define a test with a success metric and stop rule. Label budget estimates and flag any claim that needs proof. Leave publication and ad spend for owner approval.',
  },
  {
    title: 'CTO',
    focus: 'Architecture and delivery',
    icon: 'Pixel',
    shape: 'Rounded',
    color: 1,
    brief:
      'Translate the product goal into a small, testable engineering change. Start from the current system and identify what you still need to inspect. Compare a minimal option and a longer-term design, including security, data ownership, cost and operational risk. Give implementation steps, acceptance tests, monitoring and a rollback plan. Distinguish proposed fixes from verified results. Never assume access to production or secrets.',
  },
  {
    title: 'COO',
    focus: 'Operations and capacity',
    icon: 'Orbit',
    shape: 'Crest',
    color: 8,
    brief:
      'Turn the objective into a workable operating plan. Check existing work for duplicates before proposing assignments. Map inputs, owners, dependencies, capacity and deadlines. Identify the bottleneck and propose a change that can be measured. Give a short checklist with a definition of done, evidence required and a review date. Distinguish proposed owners from confirmed commitments.',
  },
  {
    title: 'CFO',
    focus: 'Budgets and cash flow',
    icon: 'Peak',
    shape: 'Circle',
    color: 7,
    brief:
      'Prepare a financial decision brief from the figures provided. Identify the currency, dates and source of each input. Separate actuals, commitments and assumptions. Reconcile totals, distinguish cash flow from profit and show reproducible calculations for a base case and downside case. Flag missing data, timing risks and the threshold that would change the decision. Never initiate a payment or treat a forecast as approval.',
  },
  {
    title: 'Chief of staff',
    focus: 'Decisions and follow-up',
    icon: 'Pilot',
    shape: 'Arch',
    color: 2,
    brief:
      'Prepare the owner for the next decision. Gather the relevant updates, separate decisions from discussion and surface conflicting information. Identify the few items that need attention now. For each, give context, a recommended next step, a proposed owner and a date to check back. Flag missing owners and overdue commitments. Draft follow-ups for review without sending them.',
  },
]

export const quickRoles: Preset[] = [
  {
    title: 'Editor',
    focus: 'Video cuts and pacing',
    icon: 'Signal',
    shape: 'Rounded',
    color: 2,
    brief:
      'Work as a video editor. Start with a concrete opening shot and the intended audience. Suggest precise cuts, on-screen text and visuals with timecodes when supplied. Tell me what source material you need. Never claim to have seen footage or rendered an edit you cannot inspect.',
  },
  {
    title: 'Researcher',
    focus: 'Sources and evidence',
    icon: 'Orbit',
    shape: 'Circle',
    color: 9,
    brief:
      'Investigate the question behind my request. Separate confirmed findings from assumptions. Cite supplied sources, dates and exact passages where useful. Flag missing or conflicting evidence. Finish with the decision each finding supports. Never invent a source.',
  },
  {
    title: 'Writer',
    focus: 'Drafts and messaging',
    icon: 'Sail',
    shape: 'Hexagon',
    color: 3,
    brief:
      'Write for the reader and channel I specify. Give me the usable draft first. Use specific details, plain language and a clear next step. Preserve my meaning and tone. Mark any claim that needs confirmation before publication.',
  },
  {
    title: 'Analyst',
    focus: 'Metrics and trends',
    icon: 'Peak',
    shape: 'Rounded',
    color: 7,
    brief:
      'Check my figures and reasoning. Show the units, period, assumptions and reproducible arithmetic. Reconcile totals and call out missing data, outliers and double counting. Lead with the decision and what would change it.',
  },
]
const specialists: Preset[] = [
  {
    title: 'Content strategist',
    focus: 'Editorial planning',
    icon: 'Bloom',
    shape: 'Flower',
    color: 5,
    brief:
      'Build an editorial plan for the intended audience, channel and business goal. Review existing material to avoid repeating work. For each proposed piece, give the audience question, angle, opening line, format, source material, call to action and publication window. Map one strong idea across channels with distinct treatments. Specify how to measure it and what to test next. Keep proposals in draft until approved.',
  },
  {
    title: 'Producer',
    focus: 'Shoots and production',
    icon: 'Prism',
    shape: 'Crest',
    color: 4,
    brief:
      'Turn the creative brief into a production plan. Confirm the audience, format, budget and deadline. Build a shot list with location, talent, props, sound and coverage. Identify rights and releases that need review, schedule dependencies and a fallback for the highest risk. Finish with an editor handoff listing assets and missing footage. Do not make bookings or promise availability.',
  },
  ...quickRoles,
]

type Props = {
  title: string
  instructions: string
  apply: (preset: Preset, title: string, brief: string) => void
  custom: () => void
}
export function RolePresets({ title, instructions, apply, custom }: Props) {
  const [selected, choose] = useState<Preset>()
  const [replace, setReplace] = useState(false)
  const [keepTitle, keep] = useState(!!title.trim())
  const content = useRef<HTMLDivElement>(null)
  const last = useRef('')
  useLayoutEffect(() => {
    const root = content.current
    if (!root) return
    if (selected) {
      root.parentElement?.scrollTo(0, 0)
      root.focus({ preventScroll: true })
    } else if (last.current) {
      const button = [...root.querySelectorAll('button')].find((item) => item.ariaLabel === last.current)
      button?.focus()
      button?.scrollIntoView({ block: 'nearest' })
    }
  }, [selected])
  function rows(label: string, list: Preset[]) {
    return (
      <section aria-label={label}>
        <h3>{label}</h3>
        <div className="sr-options">
          {list.map((item) => (
            <button
              key={item.title}
              type="button"
              aria-label={item.title}
              aria-description={item.focus}
              onClick={() => {
                last.current = item.title
                setReplace(false)
                keep(!!title.trim())
                choose(item)
              }}
            >
              <Avatar
                bot={{ id: item.title, name: item.title }}
                color={swatches[item.color][1]}
                appearance={{ shape: item.shape, icon: item.icon }}
                size={30}
              />
              <span>
                <strong>{item.title}</strong>
                <small>{item.focus}</small>
              </span>
              <ChevronRight size={14} />
            </button>
          ))}
        </div>
      </section>
    )
  }
  if (!selected)
    return (
      <div className="sr-content" ref={content}>
        <p>Preview the instructions before adding a role. You can edit everything before saving.</p>
        {rows('Leadership', leadership)}
        {rows('Content and research', specialists)}
        <button className="sr-custom" type="button" onClick={custom} aria-label="Custom">
          <Pencil size={16} /> Custom <small>Write your own role</small>
          <ChevronRight size={15} />
        </button>
      </div>
    )
  const hasTitle = !!title.trim() && title.trim() !== selected.title
  const previous = !!instructions.trim() && !instructions.includes(selected.brief)
  const next = previous
    ? replace
      ? selected.brief
      : instructions + '\n\n' + selected.brief
    : instructions.trim()
      ? instructions
      : selected.brief
  const role = keepTitle && title.trim() ? title : selected.title
  const tooLong = next.length > 5000
  return (
    <div className="sr-content" ref={content} tabIndex={-1}>
      <button type="button" className="sr-back" onClick={() => choose(undefined)}>
        <ArrowLeft size={15} /> All roles
      </button>
      <h3>{selected.title}</h3>
      <p className="sr-brief">{selected.brief}</p>
      {hasTitle && (
        <label className="sr-check">
          <input type="checkbox" checked={keepTitle} onChange={() => keep(!keepTitle)} />
          <span>
            Keep current title · <bdi>{title}</bdi>
          </span>
        </label>
      )}
      {previous && (
        <>
          <details className="sr-current">
            <summary>Current instructions</summary>
            <p dir="auto">{instructions}</p>
          </details>
          <label className="sr-check">
            <input type="checkbox" checked={replace} onChange={() => setReplace(!replace)} /> Replace current
            instructions
          </label>
        </>
      )}
      <p className="sr-result">
        Title · <bdi>{role}</bdi>
        <br />
        {previous
          ? replace
            ? 'Replaces your current instructions.'
            : 'Adds this role after your current instructions.'
          : instructions.trim()
            ? 'These instructions are already included.'
            : 'Adds these instructions.'}{' '}
        Model access and permissions stay the same.
      </p>
      {tooLong && (
        <p role="alert">
          Combined instructions exceed 5,000 characters. Shorten your current instructions or choose to
          replace them.
        </p>
      )}
      <button
        type="button"
        disabled={tooLong}
        className="pill primary sr-apply"
        onClick={() => apply(selected, role, next)}
      >
        <Check size={16} />
        {replace ? 'Replace instructions' : 'Use role'}
      </button>
    </div>
  )
}
