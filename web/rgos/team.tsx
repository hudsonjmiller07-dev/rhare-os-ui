import { useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { Menu } from '@base-ui/react/menu'
import { ArrowDown, ArrowUpRight, Bot as BotIcon, ChevronLeft, ChevronRight, Network, Plus, Search, Users, X } from 'lucide-react'
import { models, names, type Action, type Bot, type Snapshot } from './client'
import { Avatar, Popup } from './marks'
import { Reporting } from './team-reporting'
import './team.css'

declare const __BRANDED__: boolean

export function Team({
  action,
  state,
  select,
  group,
  edit,
}: {
  action: Action
  state: Snapshot
  select: (id: string) => void
  group: () => void
  edit: (bot?: Bot) => void
}) {
  const [reporting, setReporting] = useState(false)
  const [search, setSearch] = useState('')
  // The branded page keeps the chart and reporting lines one step behind the list.
  const [charting, setCharting] = useState(false)
  const top = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const chart = useRef<HTMLElement>(null)
  const query = search.trim().toLocaleLowerCase()
  const matches = (name: string) => name.toLocaleLowerCase().includes(query)
  const roster = state.bots.filter((b) => matches(b.name) || (b.roleTitle && matches(b.roleTitle)))
  const found = new Set(roster.map((b) => b.id))
  const allGroups = state.threads.filter((t) => t.group)
  const bots = new Map(state.bots.map((b) => [b.id, b]))
  // Only a review using everyone's results needs this full intersection.
  // A search changes the visible rows, never the membership being checked.
  function reviewLimit(ids: string[]) {
    const shared = models.filter((model) => ids.every((id) => bots.get(id)?.order.includes(model)))
    if (!shared.length) return 'No provider has permission to combine all members’ replies.'
    if (shared.some((model) => state.providers[model]?.ready && !state.providers[model].quotaHold)) return
    if (shared.some((model) => state.providers[model]?.quotaHold))
      return 'Shared providers are at their limit or signed out. Check subscriptions before requesting a review.'
    const options = new Intl.ListFormat('en', { type: 'disjunction' }).format(shared.map((id) => names[id]))
    return 'Sign in to ' + options + ' to combine all members’ replies.'
  }
  // A group name opens up its whole team. A bot name keeps the group context.
  const groups = allGroups
    .map((t) => ({ thread: t, ids: matches(t.title) ? t.botIds : t.botIds.filter((id) => found.has(id)) }))
    .filter(({ ids }) => ids.length)
    .map((group) => ({ ...group, limit: reviewLimit(group.thread.botIds) }))
  const direct = new Map(state.threads.filter((t) => !t.group).map((t) => [t.botIds[0], t.id]))
  const assigned = new Set(allGroups.flatMap((g) => g.botIds))
  const solo = roster.filter((bot) => !assigned.has(bot.id)).map((bot) => bot.id)
  const empty = !!query && !roster.length && !groups.length
  const routines = new Map<string, number>()
  for (const r of state.routines ?? []) {
    if (!r.paused && !r.ended) routines.set(r.threadId, (routines.get(r.threadId) ?? 0) + 1)
  }
  function clear() {
    setSearch('')
    input.current?.focus()
  }
  function members(ids: string[], section: string) {
    return (
      <ul>
        {ids.map((id) => {
          const bot = bots.get(id),
            chat = direct.get(id)
          if (!bot || !chat) return null
          const signedIn = bot.order.find(
            (model) => state.providers[model]?.ready && !state.providers[model].quotaHold,
          )
          const details = 'team-status-' + section + '-' + id
          const count = routines.get(chat) ?? 0
          return (
            <li key={id}>
              <button
                type="button"
                onClick={() => select(chat)}
                aria-label={'Open chat with ' + bot.name}
                aria-describedby={bot.roleTitle ? details + '-role ' + details : details}
              >
                <Avatar bot={bot} size={26} />
                <span>
                  {bot.name}
                  {bot.roleTitle && (
                    <bdi className="team-title" id={details + '-role'}>
                      {bot.roleTitle}
                    </bdi>
                  )}
                  <small id={details}>
                    {signedIn
                      ? names[signedIn] + ' signed in' + (signedIn !== bot.order[0] ? ' · fallback' : '')
                      : bot.order.some((id) => state.providers[id]?.quotaHold)
                        ? 'Usage limit · Check subscriptions'
                        : 'No allowed provider signed in'}
                    {count > 0 && ' · ' + count + ' active routine' + (count === 1 ? '' : 's')}
                  </small>
                </span>
                <ArrowUpRight size={14} />
              </button>
            </li>
          )
        })}
      </ul>
    )
  }
  function switchView(value: boolean) {
    if (reporting !== value) {
      setReporting(value)
      setSearch('')
    }
  }
  const finder = (
    <div className="team-search">
      <Search size={16} />
      <input
        ref={input}
        type="search"
        aria-label={reporting ? 'Search reporting lines' : 'Search bots and groups'}
        aria-description="Filter by name or role title."
        placeholder={reporting ? 'Bot or role' : 'Bot, role or group'}
        value={search}
        autoComplete="off"
        onChange={(e) => setSearch(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && search && !e.nativeEvent.isComposing) {
            e.preventDefault()
            e.stopPropagation()
            clear()
          }
        }}
      />
      {search && (
        <button type="button" aria-label="Clear team search" onClick={clear}>
          <X size={16} />
        </button>
      )}
    </div>
  )
  const controls = (
    <>
      <div className="team-views" role="group" aria-label="Team view">
        <button type="button" aria-pressed={!reporting} onClick={() => switchView(false)}>
          <Users size={16} /> Groups
        </button>
        <button type="button" aria-pressed={reporting} onClick={() => switchView(true)}>
          <Network size={16} /> Reporting lines
        </button>
      </div>
      <div className="team-tools" data-reporting={reporting}>
        {state.bots.length > 0 && finder}
        <div className="team-create">
          <button type="button" onClick={() => edit()}>
            <Plus size={16} />
            New bot
          </button>
          {!reporting && state.bots.length > 1 && (
            <button type="button" onClick={group}>
              <Plus size={16} />
              New group
            </button>
          )}
        </div>
      </div>
    </>
  )
  const map = (
    <section className="rp-section" ref={chart}>
      <h3>Team chart</h3>
      <div className="rp-card team-map">
        {state.bots.length > 0 && (
          <p className="rp-note">
            Each bot shows its first signed-in provider. See Connections for past attempts.
            {groups.some((group) => group.limit) && (
              <span id="team-direct"> Direct replies use each bot’s own permissions.</span>
            )}
          </p>
        )}
        {groups.map(({ thread: t, ids, limit }) => (
          <section key={t.id}>
            <button
              type="button"
              aria-label={'Open group ' + t.title}
              aria-describedby={limit ? 'team-review-' + t.id + ' team-direct' : undefined}
              onClick={() => select(t.id)}
            >
              <Users size={17} />
              <strong>{t.title}</strong>
              <ArrowUpRight size={14} />
            </button>
            {limit && (
              <small id={'team-review-' + t.id} className="team-review">
                {limit}
              </small>
            )}
            {ids.length < t.botIds.length && (
              <small>
                {ids.length} of {t.botIds.length} members match
              </small>
            )}
            {members(ids, t.id)}
          </section>
        ))}
        {!!solo.length && (
          <section>
            <strong>Independent bots</strong>
            {members(solo, 'independent')}
          </section>
        )}
        {state.bots.length < 2 && <p className="rp-note">Create two bots to start a group.</p>}
      </div>
    </section>
  )
  function open(view: 'list' | 'chart' | 'reporting') {
    const from = reporting ? 'reporting' : 'chart'
    flushSync(() => {
      setReporting(view === 'reporting')
      setCharting(view === 'chart')
      setSearch('')
    })
    const target = top.current?.querySelector<HTMLElement>(view === 'list' ? '[data-view=' + from + ']' : '.team-back')
    target?.focus({ preventScroll: view !== 'list' })
    if (view !== 'list') top.current?.closest('.rp-page')?.scrollTo(0, 0)
  }
  const noMatch = empty && (
    <p className="rp-tip" role="status">
      No matching bots or groups.
    </p>
  )
  if (__BRANDED__ && (reporting || charting))
    return (
      <div ref={top} className="team-calm">
        <button type="button" className="team-back" onClick={() => open('list')}>
          <ChevronLeft size={16} /> Bots
        </button>
        {state.bots.length > 0 && finder}
        {noMatch}
        {reporting ? (
          <Reporting
            action={action}
            bots={state.bots}
            direct={direct}
            select={select}
            found={found}
            filtered={!!query}
          />
        ) : (
          !empty && map
        )}
      </div>
    )
  if (__BRANDED__)
    return (
      <div ref={top} className="team-calm">
        <section className="rp-section">
          <div className="team-heading">
            <h3>Your bots</h3>
            <Popup label="Add a bot or group" variant="team-menu" side="bottom" button={<><Plus size={14} /> Add</>}>
              <Menu.Item onClick={() => edit()}>
                <BotIcon /> New bot
              </Menu.Item>
              <Menu.Item onClick={group} disabled={state.bots.length < 2}>
                <Users /> New group
                {state.bots.length < 2 && <span className="trailing">Needs 2 bots</span>}
              </Menu.Item>
            </Popup>
          </div>
          {state.bots.length > 8 && finder}
          {noMatch}
          {!!roster.length && (
            <div className="rp-card">
              {roster.map((bot) => (
                <button className="rp-row" type="button" key={bot.id} onClick={() => edit(bot)}>
                  <Avatar bot={bot} size={28} />
                  <span className="rp-grow">
                    {bot.name}
                    {bot.roleTitle && <bdi className="rp-detail">{bot.roleTitle}</bdi>}
                  </span>
                  <ChevronRight size={16} />
                </button>
              ))}
            </div>
          )}
          {!state.bots.length && <p className="rp-tip">No bots yet. Choose Add to make one.</p>}
        </section>
        {!!groups.length && (
          <section className="rp-section">
            <h3>Groups</h3>
            <div className="rp-card">
              {groups.map(({ thread: t, limit }) => (
                <button
                  className="rp-row"
                  type="button"
                  key={t.id}
                  aria-label={'Open group ' + t.title}
                  aria-describedby={'team-group-' + t.id}
                  onClick={() => select(t.id)}
                >
                  <Users size={18} />
                  <span className="rp-grow">
                    {t.title}
                    <span className="rp-detail" id={'team-group-' + t.id}>
                      {limit ?? t.botIds.length + ' members'}
                    </span>
                  </span>
                  <ChevronRight size={16} />
                </button>
              ))}
            </div>
          </section>
        )}
        {!!state.bots.length && (
          <section className="rp-section">
            <h3>Team</h3>
            <div className="rp-card">
              <button className="rp-row" type="button" data-view="chart" onClick={() => open('chart')}>
                <span className="rp-grow">Team chart</span>
                <ChevronRight size={16} />
              </button>
              <button className="rp-row" type="button" data-view="reporting" onClick={() => open('reporting')}>
                <span className="rp-grow">Reporting lines</span>
                <ChevronRight size={16} />
              </button>
            </div>
          </section>
        )}
      </div>
    )
  if (reporting)
    return (
      <>
        {controls}
        <Reporting
          action={action}
          bots={state.bots}
          direct={direct}
          select={select}
          found={found}
          filtered={!!query}
        />
      </>
    )
  return (
    <>
      {controls}
      {empty && (
        <p className="rp-tip" role="status">
          No matching bots or groups.
        </p>
      )}
      {!!roster.length && (
        <section className="rp-section">
          <div className="team-heading">
            <h3>Your bots</h3>
            {roster.length > 6 && (
              <button
                type="button"
                onClick={() => {
                  chart.current?.querySelector('button')?.focus({ preventScroll: true })
                  chart.current?.scrollIntoView({ block: 'start' })
                }}
              >
                Team chart <ArrowDown size={14} />
              </button>
            )}
          </div>
          <div className="rp-card">
            {roster.map((bot) => (
              <button className="rp-row" type="button" key={bot.id} onClick={() => edit(bot)}>
                <Avatar bot={bot} size={32} />
                <span className="rp-grow">
                  {bot.name}
                  {bot.roleTitle && <bdi className="team-title">{bot.roleTitle}</bdi>}
                  <span className="rp-detail">{bot.order.map((id) => names[id]).join(' → ')}</span>
                </span>
                <ChevronRight size={16} />
              </button>
            ))}
          </div>
        </section>
      )}
      {!empty && map}
    </>
  )
}
