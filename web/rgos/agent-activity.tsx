import { useId, useState } from 'react'
import { ChevronDown, ChevronRight, PencilLine, Search, TriangleAlert } from 'lucide-react'
import type { Message } from './client'
import './agent-activity.css'

// Task activity is the only place that shows the tool log.
export function ActionTrail({
  actions,
  totals,
  working,
}: {
  actions: NonNullable<Message['actions']>
  totals?: Message['actionTotals']
  working?: boolean
}) {
  const [open, show] = useState(!!working)
  const list = useId()
  const count = totals?.count ?? actions.length
  const failed = totals?.failed ?? actions.filter((action) => !action.ok).length
  return (
    <div className="action-trail">
      <button type="button" aria-expanded={open} aria-controls={list} onClick={() => show(!open)}>
        <span>
          {count} {count === 1 ? 'step' : 'steps'}
          {failed > 0 && ' · ' + failed + ' failed'}
        </span>
        {open ? <ChevronDown size={13} aria-hidden="true" /> : <ChevronRight size={13} aria-hidden="true" />}
      </button>
      <ol id={list} hidden={!open}>
        {totals && <li>Earlier steps are not shown.</li>}
        {actions.map((action, i) => {
          const Icon = action.kind === 'read' ? Search : PencilLine
          return (
            <li key={i}>
              <Icon size={13} aria-hidden="true" />
              <span dir="auto">{action.summary}</span>
              {!action.ok && (
                <span className="action-failed" role="img" aria-label="Did not work" title="Did not work">
                  <TriangleAlert size={13} />
                </span>
              )}
            </li>
          )
        })}
      </ol>
    </div>
  )
}
