import { useMemo } from 'react'
import { frequentPlans } from './ring-order'
import { Tooltip } from '@base-ui/react/tooltip'
import { names, type Model, type Snapshot } from '../client'
import { ProviderLogo } from '../marks'
import { amount, connectedPlans, nearlyFull, reset, title, usePlan, type Window } from '../plan-usage'
import './usage-rings.css'

// How full each connected plan is, at a glance: the maker's logo inside two
// thin rings. The inner one is the short window, the outer one the long one.
const day = 1440
const lengths: Record<string, number> = { Session: 300, Primary: 300, Daily: day, Secondary: 10080, Weekly: 10080, Monthly: 43200 }
const length = (row: Window) => row.windowMinutes ?? lengths[row.label] ?? (/^\d+ hours?$/.test(row.label) ? parseInt(row.label) * 60 : 0)

function rings(windows: Window[]) {
  // A window for a single model, such as "Weekly · Opus", is only on the card.
  const whole = windows.filter((row) => !row.label.includes('·') && length(row)).sort((a, b) => length(a) - length(b))
  return { short: whole.find((row) => length(row) <= day), long: whole.find((row) => length(row) > day) }
}
const span = (row: Window) => {
  const minutes = length(row)
  if (row.label === 'Daily') return 'the day'
  if (minutes === 10080) return 'the week'
  if (minutes === 43200 || row.label === 'Monthly') return 'the month'
  return minutes % 60 ? minutes + ' minutes' : minutes === 60 ? '1 hour' : minutes / 60 + ' hours'
}

function Ring({ r, row }: { r: number; row?: Window }) {
  const used = row?.usedPercent ?? 0
  return (
    <>
      <circle className="ur-track" cx="18" cy="18" r={r} />
      {used > 0 && (
        <circle
          className="ur-fill"
          data-full={used >= nearlyFull || undefined}
          cx="18"
          cy="18"
          r={r}
          pathLength={100}
          // The round end must still show at 1%, and never close the ring early.
          strokeDasharray={Math.max(1, used >= 100 ? 100 : Math.min(used, 96)) + ' 100'}
        />
      )}
    </>
  )
}

function PlanMark({ id, short, long, small }: { id: Model; short?: Window; long?: Window; small?: boolean }) {
  return (
    <>
      <svg className="ur-rings" viewBox="0 0 36 36" aria-hidden="true">
        {(long || !short) && <Ring r={16.75} row={long} />}
        {(short || !long) && <Ring r={13.25} row={short} />}
      </svg>
      <ProviderLogo id={id} size={small ? 11 : 15} />
    </>
  )
}

function SummaryEntry({ id, state, single }: { id: Model; state: Snapshot; single: boolean }) {
  const { windows = [] } = usePlan(id, state)
  const { short, long } = rings(windows)
  // Show whichever of THIS subscription's rings is closer to its limit.
  // A separate weekly limit for one model (e.g. Opus) stays in the details.
  const fullest = short && (!long || short.usedPercent >= long.usedPercent) ? short : long
  const used = fullest ? amount(fullest.usedPercent) + '%' : undefined
  const label = names[id] + (fullest ? ' ' + used + ' of ' + span(fullest) + ' used' : ' usage not available')
  return (
    <span className="ur-entry" title={label} aria-label={label} role="img">
      <span className="ur-mini"><PlanMark id={id} short={short} long={long} small /></span>
      <span>
        {single && names[id] + ' '}
        {used ? used + (single ? ' used' : '') : '— not available'}
      </span>
    </span>
  )
}

// A single tap target, shared by the Mac profile menu and phone Settings.
// Reuse the live readings from the sidebar, including their reset times.
export function UsageSummary({ state }: { state: Snapshot }) {
  const plans = connectedPlans(state)
  if (!plans.length) return null
  return (
    <span className="ur-summary">
      {plans.map((id) => <SummaryEntry key={id} id={id} state={state} single={plans.length === 1} />)}
    </span>
  )
}

function Plan({ id, state, open, extra }: { id: Model; state: Snapshot; open: () => void; extra: boolean }) {
  const { windows = [], now, busy, offline, data } = usePlan(id, state)
  const { short, long } = rings(windows)
  const said = [short, long].flatMap((row) => row ?? [])
  const none = !data && busy ? 'checking usage' : offline ? 'couldn’t check usage' : 'no usage reported'
  const label =
    names[id] + ' plan: ' +
    (said.length ? said.map((row, i) => amount(row.usedPercent) + '% of ' + span(row) + (i ? '' : ' used')).join(', ') : none)
  return (
    <Tooltip.Root>
      <Tooltip.Trigger
        className="ur-plan"
        data-extra={extra || undefined}
        aria-label={label}
        // The card takes the place of the plain hover label.
        data-tip=""
        onClick={open}
      >
        <PlanMark id={id} short={short} long={long} />
      </Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Positioner side="right" sideOffset={8} collisionPadding={8} className="ur-pos">
          <Tooltip.Popup className="ur-card" aria-hidden="true">
            <strong>{names[id]}</strong>
            {windows.length ? (
              windows.map((row, i) => (
                <div key={row.label + i}>
                  <p>
                    <span>{title(id, row)}</span>
                    <b data-full={row.usedPercent >= nearlyFull || undefined}>{amount(row.usedPercent)}% used</b>
                  </p>
                  {row.resetsAt && <small>{reset(row, now)}</small>}
                </div>
              ))
            ) : (
              <small>
                {!data && busy
                  ? 'Checking usage…'
                  : offline
                    ? 'Couldn’t check usage. Try again.'
                    : names[id] + ' didn’t report a usage limit.'}
              </small>
            )}
          </Tooltip.Popup>
        </Tooltip.Positioner>
      </Tooltip.Portal>
    </Tooltip.Root>
  )
}

export function UsageRings({ state, open }: { state: Snapshot; open: () => void }) {
  const { messages, runs, providers, planUsage } = state
  const plans = useMemo(() => connectedPlans({ providers, planUsage }), [providers, planUsage])
  const keep = useMemo(() => frequentPlans(plans, messages, runs), [plans, messages, runs])
  if (!plans.length) return null
  return (
    <Tooltip.Provider delay={200} timeout={300}>
      <div className="usage-rings" role="group" aria-label="Plan usage">
        {plans.map((id) => (
          <Plan key={id} id={id} state={state} open={open} extra={!keep.includes(id)} />
        ))}
        {plans.length > keep.length && (
          <button className="ur-more" aria-label={'Usage for ' + (plans.length - keep.length) + ' more plans'} onClick={open}>
            +{plans.length - keep.length}
          </button>
        )}
      </div>
    </Tooltip.Provider>
  )
}
