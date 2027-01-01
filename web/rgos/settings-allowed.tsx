// Settings → Permissions: what bots may do without asking, and the websites
// they are signed in to. Each list is there only when it has something in it.
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { failure, request, type Action, type Snapshot } from './client'
import './settings-allowed.css'

type Rule = { id: string; botId: string; tool: string; title: string; scope: string; ended?: boolean }
type Site = { host: string; label: string; used: number }
/** What the server adds for these two lists. */
export type AllowedState = Snapshot & { approvalRules?: Rule[]; signInsEnabled?: boolean }

const day = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' })

function List({ title, problem, items, tip }: {
  title: string
  problem: string
  items: { id: string; name: string; detail: ReactNode; button: string; label: string; press: () => Promise<boolean> }[]
  tip: string
}) {
  const section = useRef<HTMLElement>(null)
  const [busy, wait] = useState('')
  async function press(id: string, run: () => Promise<boolean>) {
    if (busy) return
    wait(id)
    const page = section.current?.closest<HTMLElement>('.rp-settings')
    const done = await run()
    wait('')
    // The pressed button is gone. Keep the keyboard and VoiceOver near it.
    if (done) requestAnimationFrame(() => {
      const near = section.current?.isConnected ? section.current.querySelector<HTMLElement>('h3') : undefined
      const next = near ?? page?.querySelector<HTMLElement>('.rp-title')
      next?.focus({ preventScroll: true })
    })
  }
  return (
    <section className="rp-section sa-section" data-setting={title} ref={section}>
      <h3 tabIndex={-1}>{title}</h3>
      <div className="rp-card">
        {items.map((item) => (
          <div className="rp-row" key={item.id}>
            <span className="rp-grow">
              <bdi>{item.name}</bdi>
              <span className="rp-detail">{item.detail}</span>
            </span>
            <button type="button" className="pill" aria-label={item.label} disabled={!!busy} onClick={() => void press(item.id, item.press)}>
              {busy === item.id ? 'One moment…' : item.button}
            </button>
          </div>
        ))}
      </div>
      {problem && <p className="rp-tip sa-problem" role="alert">{problem}</p>}
      <p className="rp-tip">{tip}</p>
    </section>
  )
}

function AlwaysAllowed({ rules, state, action }: { rules: Rule[]; state: Snapshot; action: Action }) {
  const [problem, warn] = useState('')
  const nameOf = (id: string) => state.bots.find((bot) => bot.id === id)?.name ?? 'A bot'
  return (
    <List
      title="Always allowed"
      problem={problem}
      tip="Your bots can do these without asking. Remove a permission to make them ask again."
      items={rules.map((rule) => ({
        id: rule.id,
        name: rule.title,
        detail: <><bdi>{nameOf(rule.botId)}</bdi> · <bdi>{rule.scope}</bdi>{rule.ended && ' · No longer used. The bot asks each time.'}</>,
        button: 'Remove',
        label: 'Remove ' + rule.title + ', ' + rule.scope + ', for ' + nameOf(rule.botId),
        async press() {
          warn('')
          try {
            await action({ type: 'forgetApproval', ruleId: rule.id })
            return true
          } catch (error) {
            warn(failure(error))
            return false
          }
        },
      }))}
    />
  )
}

/** The kept website sign-ins. Read when Settings opens and on Permissions. */
export function useWebsiteSignIns(state: AllowedState, open: boolean) {
  const [sites, show] = useState<Site[]>([])
  const enabled = !!state.signInsEnabled
  const { csrf } = state
  useEffect(() => {
    if (!enabled) return
    let current = true
    void request<{ sites: Site[] }>('/api/sign-ins', { action: 'list' }, csrf)
      .then((reply) => { if (current) show(reply.sites) })
      .catch(() => {}) // The list stays away. Nothing else depends on it.
    return () => { current = false }
  }, [enabled, csrf, open])
  return [enabled ? sites : [], show] as const
}

function WebsiteSignIns({ sites, show, csrf }: { sites: Site[]; show: (sites: Site[]) => void; csrf: string }) {
  const [problem, warn] = useState('')
  return (
    <List
      title="Website sign-ins"
      problem={problem}
      tip="Sign-ins expire after 30 days without use. Choose Forget to make your bot ask before signing in again."
      items={sites.map(({ host, label, used }) => ({
        id: host + ' ' + label,
        name: host,
        detail: <><bdi>{label}</bdi> from your Vault · Last used {day.format(used)}</>,
        button: 'Forget',
        label: 'Forget the sign-in on ' + host + ', ' + label,
        async press() {
          warn('')
          try {
            const reply = await request<{ sites: Site[] }>('/api/sign-ins', { action: 'forget', host }, csrf)
            show(reply.sites)
            return true
          } catch (error) {
            warn(failure(error))
            return false
          }
        },
      }))}
    />
  )
}

export function Allowed({ state, action, sites, showSites }: {
  state: AllowedState
  action: Action
  sites: Site[]
  showSites: (sites: Site[]) => void
}) {
  const rules = state.approvalRules ?? []
  return (
    <>
      {rules.length > 0 && <AlwaysAllowed rules={rules} state={state} action={action} />}
      {sites.length > 0 && <WebsiteSignIns sites={sites} show={showSites} csrf={state.csrf} />}
    </>
  )
}
