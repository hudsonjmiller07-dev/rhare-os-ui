import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { Check, ChevronDown, ChevronRight, MessageCircle, Pencil } from 'lucide-react'
import { failure, type Action, type Bot } from './client'
import { Avatar } from './marks'
import './team-reporting.css'

type Props = {
  action: Action
  bots: Bot[]
  direct: Map<string, string>
  found: Set<string>
  filtered: boolean
  select: (thread: string) => void
}
type Line = { botId: string; expected: string; manager: string }
type Row = { bot: Bot; level: number; guides: number[] }

// Walk the whole team before filtering. The manager picker and direct report
// counts always use the complete chart, even when search hides a branch.
function hierarchy(bots: Bot[]) {
  const people = new Map(bots.map((bot) => [bot.id, bot]))
  const children = new Map<string, Bot[]>()
  for (const bot of bots) {
    const key = bot.reportsTo && people.has(bot.reportsTo) ? bot.reportsTo : ''
    if (!children.has(key)) children.set(key, [])
    children.get(key)!.push(bot)
  }
  function ancestors(ids: Set<string>) {
    const path = new Set<string>()
    for (const id of ids) {
      let bot = people.get(id)
      while (bot && !path.has(bot.id)) {
        path.add(bot.id)
        bot = bot.reportsTo ? people.get(bot.reportsTo) : undefined
      }
    }
    return path
  }
  function choices(id: string) {
    const excluded = new Set<string>()
    const pending = [id]
    while (pending.length) {
      const current = pending.pop()!
      if (excluded.has(current)) continue
      excluded.add(current)
      for (const child of children.get(current) ?? []) pending.push(child.id)
    }
    return bots.filter((bot) => !excluded.has(bot.id)).sort((a, b) => a.name.localeCompare(b.name))
  }
  // Keep each row a keyed sibling so an open editor and its expected value
  // survive another device moving that bot. Deep trees need no nested layout.
  function flatten(hidden: Set<string>, visible?: Set<string>) {
    const rows: Row[] = []
    const stack: Row[] = []
    function enqueue(id: string, level: number, guides: number[]) {
      let more = false
      const members = children.get(id) ?? []
      for (let i = members.length - 1; i >= 0; i--) {
        const bot = members[i]
        if (visible && !visible.has(bot.id)) continue
        const extend = more && level > 0 && level <= 5
        stack.push({ bot, level, guides: extend ? [...guides, level] : guides })
        more = true
      }
    }
    enqueue('', 0, [])
    while (stack.length) {
      const row = stack.pop()!
      rows.push(row)
      if (visible || !hidden.has(row.bot.id)) enqueue(row.bot.id, row.level + 1, row.guides)
    }
    return rows
  }
  return { people, children, ancestors, choices, flatten }
}

export function Reporting({ action, bots, direct, found, filtered, select }: Props) {
  const [collapsed, setCollapsed] = useState(new Set<string>())
  const [draft, setDraft] = useState<Line>()
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState('')
  const tree = hierarchy(bots)
  const rows = tree.flatten(collapsed, filtered ? tree.ancestors(found) : undefined)
  const options = draft ? tree.choices(draft.botId) : []
  const current = draft && tree.people.get(draft.botId)
  const changed =
    draft &&
    ((current?.reportsTo ?? '') !== draft.expected ||
      (!!draft.manager && !options.some((b) => b.id === draft.manager)))
  const form = useRef<HTMLFormElement>(null)
  useLayoutEffect(() => {
    form.current?.scrollIntoView({ block: 'nearest' })
  }, [draft?.botId, changed, error])
  function finish(id: string) {
    const target = 'team-manager-' + id
    // Focus the trigger before removing the form. Base UI can still
    // restore the popup on the next paint after a touch or a save.
    if (!saving) document.getElementById(target)?.focus({ preventScroll: true })
    setDraft(undefined)
    setError('')
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        // A move into a folded branch may have remounted this control.
        const trigger = document.getElementById(target)
        if (!trigger || trigger.getAttribute('aria-expanded') === 'true') return
        const active = document.activeElement
        if (active !== trigger && active !== trigger.closest('.rp-popup') && active !== document.body) return
        trigger.focus({ preventScroll: true })
        trigger.scrollIntoView({ block: 'nearest' })
      }),
    )
  }
  async function save() {
    if (!draft || saving || changed || draft.expected === draft.manager) return
    const { botId, expected, manager } = draft
    setSaving(true)
    setError('')
    try {
      await action({
        type: 'setReportingLine',
        botId,
        reportsTo: manager || null,
        expected: expected || null,
      })
      if (manager) {
        const path = tree.ancestors(new Set([manager]))
        setCollapsed((old) => new Set([...old].filter((id) => !path.has(id))))
      }
      setSaved(botId)
      finish(botId)
    } catch (e) {
      setError(failure(e))
    } finally {
      setSaving(false)
    }
  }
  const managers = bots.filter((b) => tree.children.has(b.id)).length
  return (
    <section className="team-reporting" aria-label="Reporting lines">
      <header>
        <h3>Team chart</h3>
        <span>
          {filtered
            ? found.size + ' match' + (found.size === 1 ? '' : 'es')
            : bots.length +
              ' bot' +
              (bots.length === 1 ? '' : 's') +
              (managers ? ' · ' + managers + ' manager' + (managers === 1 ? '' : 's') : '')}
        </span>
      </header>
      {bots.length < 2 ? (
        <p className="rp-note">Create two bots to set a reporting line.</p>
      ) : (
        <p className="rp-note">Pick a manager. Reporting lines don’t change permissions or assign work.</p>
      )}
      {filtered && !found.size && (
        <p role="status" className="rp-tip">
          No matching bots.
        </p>
      )}
      <ol role="list" aria-label="Reporting hierarchy">
        {rows.map(({ bot, level, guides }) => {
          const { id, name, roleTitle, reportsTo } = bot
          const manager = reportsTo && tree.people.get(reportsTo)
          const chat = direct.get(id)
          const count = tree.children.get(id)?.length ?? 0
          const folded = collapsed.has(id)
          const open = draft?.botId === id
          const description = 'report-detail-' + id
          const boss = 'report-boss-' + id
          const title = manager ? 'Reports to ' + manager.name : 'No manager'
          return (
            <li
              key={id}
              className="team-report-row"
              aria-level={level + 1}
              data-match={filtered && found.has(id)}
              style={{ '--depth': level } as CSSProperties}
            >
              {guides.map((column) => (
                <i
                  aria-hidden
                  key={column}
                  data-column={column}
                  style={{ '--column': column } as CSSProperties}
                />
              ))}
              {level > 0 && <i aria-hidden className="team-elbow" />}
              <div className="team-node" data-editing={open}>
                <button
                  type="button"
                  className="team-contact"
                  disabled={!chat}
                  onClick={() => chat && select(chat)}
                  aria-label={'Open chat with ' + name}
                  aria-describedby={(roleTitle ? description + ' ' : '') + boss}
                >
                  <Avatar bot={bot} size={34} />
                  <span>
                    <bdi>{name}</bdi>
                    {roleTitle && (
                      <bdi className="team-title" id={description}>
                        {roleTitle}
                      </bdi>
                    )}
                  </span>
                  <MessageCircle size={17} aria-hidden />
                </button>
                <div className="team-relationships">
                  <button
                    type="button"
                    className="team-manager"
                    aria-label={'Edit manager for ' + name}
                    aria-describedby={boss}
                    aria-expanded={open}
                    id={'team-manager-' + id}
                    disabled={saving || bots.length < 2}
                    onClick={() => {
                      if (open) return finish(id)
                      setError('')
                      setSaved('')
                      setDraft({ botId: id, expected: reportsTo ?? '', manager: reportsTo ?? '' })
                    }}
                  >
                    <bdi id={boss}>{title}</bdi>
                    {saved === id ? <Check size={15} aria-hidden /> : <Pencil size={13} aria-hidden />}
                  </button>
                  {!!count && !filtered && (
                    <button
                      type="button"
                      className="team-collapse"
                      title={count + ' direct report' + (count === 1 ? '' : 's')}
                      aria-label={(folded ? 'Expand' : 'Collapse') + ' reports for ' + name}
                      aria-expanded={!folded}
                      onClick={() => {
                        const next = new Set(collapsed)
                        if (folded) next.delete(id)
                        else next.add(id)
                        setCollapsed(next)
                      }}
                    >
                      {count}
                      {folded ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
                    </button>
                  )}
                </div>
                {open && (
                  <form
                    className="team-manager-edit"
                    ref={form}
                    onSubmit={(e) => {
                      e.preventDefault()
                      void save()
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape' && !e.nativeEvent.isComposing) {
                        e.stopPropagation()
                        e.preventDefault()
                        if (!saving) finish(id)
                      }
                    }}
                  >
                    <label>
                      Manager for <bdi>{name}</bdi>
                      <select
                        aria-label={'Manager for ' + name}
                        autoFocus
                        value={draft.manager}
                        disabled={saving || !!changed}
                        onChange={(e) => {
                          setDraft({ ...draft, manager: e.target.value })
                          setError('')
                        }}
                      >
                        <option value="">No manager</option>
                        {options.map((person) => (
                          <option value={person.id} key={person.id}>
                            {person.name}
                          </option>
                        ))}
                      </select>
                    </label>
                    {!saving && (changed || error) && (
                      <p role="alert">
                        {changed ? 'The reporting line changed. Cancel and reopen to review it.' : error}
                      </p>
                    )}
                    <div>
                      <button type="button" disabled={saving} onClick={() => finish(id)}>
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={saving || !!changed || draft.manager === draft.expected}
                      >
                        {saving ? 'Saving…' : 'Save manager'}
                      </button>
                    </div>
                  </form>
                )}
              </div>
            </li>
          )
        })}
      </ol>
    </section>
  )
}
