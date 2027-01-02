import { useLayoutEffect, useState } from 'react'
import { Popover } from '@base-ui/react/popover'
import { Blocks, Check, ChevronUp, Columns2, Cpu, Search, Settings2, X } from 'lucide-react'
import { autoName, autoProvider, defaultName, menuName, modelName, models, names, type Bot, type Model, type Snapshot } from '../client'
import { ProviderLogo } from '../marks'

export function effortName(level: string) {
  return level === 'xhigh' ? 'Extra high' : level.charAt(0).toUpperCase() + level.slice(1)
}

function Effort({ levels, value, disabled, change }: {
  levels: string[]
  value: string
  disabled: boolean
  change: (level: string) => void
}) {
  const index = Math.max(0, levels.indexOf(value))
  const percent = (index * 100) / Math.max(1, levels.length - 1) + '%'
  return (
    <label className="mc-effort">
      <span>Effort</span>
      <strong>{effortName(value)}</strong>
      <div className="mc-slider">
        <div aria-hidden="true" className="mc-track">
          <div style={{ width: percent }} />
          {levels.map((level) => <i key={level} title={effortName(level)} />)}
        </div>
        <input
          type="range"
          aria-label="Effort"
          aria-valuetext={effortName(value)}
          min={0}
          max={levels.length - 1}
          step={1}
          value={index}
          disabled={disabled || levels.length === 1}
          onChange={(event) => change(levels[event.currentTarget.valueAsNumber])}
        />
      </div>
    </label>
  )
}

export function ModelChoices({
  providers, allowed, agent, model, variant, effort, comparison, pending, choose, connect, edit, compare, from,
}: {
  providers: Snapshot['providers']
  allowed: Model[]
  agent?: Bot
  model: Model | ''
  variant?: string
  effort?: string
  comparison?: Model[]
  pending: boolean
  choose: (id: Model | '', variant?: string, effort?: string) => void
  connect: () => void
  edit: () => void
  compare?: () => void
  from?: () => HTMLElement | null
}) {
  const [open, setOpen] = useState(false)
  const [tab, setTab] = useState<Model>()
  const [query, search] = useState('')
  const connected = models.filter((id) => providers[id].ready || providers[id].quotaHold)
  const automatic = agent && autoProvider(allowed, providers)
  const first = automatic ?? allowed.find((id) => connected.includes(id))
  const id = tab && connected.includes(tab) ? tab : first ?? connected[0]
  const usable = id && allowed.includes(id)
  const plan = id && providers[id]
  const selected = !comparison && model === id
  const levels = selected && variant && plan?.efforts?.[variant]
  const auto = agent ? autoName(allowed, providers) : 'Auto'
  const active = model || automatic
  const chosen = active && (variant || providers[active].defaultVariant)
  const chip = comparison ? comparison.length + ' models'
    : active && chosen ? menuName(active, chosen, providers[active])
    : model ? names[model] : 'Auto'
  const label = 'Model: ' + (comparison ? chip : !model ? auto
    : variant ? modelName(model, variant, providers[model])
    : chosen || providers[model].modelListPending ? defaultName(model, providers[model]) : chip)
  function toggle(next: boolean) {
    if (next) {
      setTab(model || first)
      search('')
    }
    setOpen(next)
  }
  function leave(fn: () => void) {
    setOpen(false)
    fn()
  }

  // On iOS the keyboard can cover part of a fixed sheet without resizing the page.
  useLayoutEffect(() => {
    const view = window.visualViewport
    if (!view || !open) return
    const style = document.documentElement.style
    function resize() {
      style.setProperty('--mc-bottom', Math.max(0, window.innerHeight - view!.height - view!.offsetTop) + 'px')
      style.setProperty('--mc-height', view!.height + 'px')
    }
    resize()
    view.addEventListener('resize', resize)
    view.addEventListener('scroll', resize)
    return () => {
      view.removeEventListener('resize', resize)
      view.removeEventListener('scroll', resize)
      style.removeProperty('--mc-height')
      style.removeProperty('--mc-bottom')
    }
  }, [open])

  const needle = query.trim().toLowerCase()
  const defaultLabel = plan && defaultName(id, plan)
  const options = plan && usable ? [...(plan.variants ?? []), undefined].filter((value) =>
    (value ? modelName(id, value, plan) + ' ' + value : defaultLabel + ' plan default').toLowerCase().includes(needle),
  ) : []
  return (
    <Popover.Root open={open} onOpenChange={toggle} modal>
      <Popover.Trigger
        type="button"
        title={label}
        aria-label={label}
        className={from ? 'chip select-model resting' : 'compose-circle select-model model-chip'}
        tabIndex={from ? -1 : undefined}
        aria-hidden={from ? true : undefined}
      >
        {comparison ? (
          <span className="model-mark two">
            {comparison.slice(0, 2).map((provider) => <ProviderLogo key={provider} id={provider} size={14} />)}
          </span>
        ) : model ? <ProviderLogo id={model} size={16} /> : <Cpu size={16} />}
        <b>{chip}</b>
        <ChevronUp size={13} />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Backdrop className="mc-shade" />
        <Popover.Positioner side="top" align={from ? 'start' : 'end'} sideOffset={8} collisionPadding={10} className="mc-position">
          <Popover.Popup className="mc-popup" aria-label={agent ? 'Model for this chat' : 'Model for this message'}
            finalFocus={from && (() => from() ?? true)}>
            <div className="mc-top">
              <div className="mc-tabs" role="group" aria-label="Connected providers">
                {connected.map((provider) => (
                  <button key={provider} type="button" aria-pressed={provider === id}
                    aria-label={names[provider]} title={names[provider]}
                    onClick={() => { setTab(provider); search('') }}>
                    <ProviderLogo id={provider} size={21} />
                  </button>
                ))}
              </div>
              <button type="button" className="mc-auto" aria-pressed={!model && !comparison} disabled={pending}
                title={auto + ' · Use the bot’s default order'} onClick={() => leave(() => choose(''))}>
                {!model && !comparison && <Check size={15} />}<span>{auto}</span>
              </button>
              <Popover.Close className="mc-close" aria-label="Close model picker"><X size={17} /></Popover.Close>
            </div>
            {usable && (
              <label className="mc-search">
                <Search size={17} />
                <input type="search" aria-label="Search models" placeholder="Search models" autoComplete="off"
                  value={query} onChange={(event) => search(event.target.value)} />
              </label>
            )}
            <div className="mc-list" key={id} role="group" aria-label={id ? names[id] + ' models' : 'Models'}>
              {!plan ? <p>Connect a subscription to choose a model.</p> : !usable ? (
                agent ? <button type="button" onClick={() => leave(edit)}>Turn on {names[id]} for {agent.name}</button>
                  : <p>Choose a group member to use {names[id]}.</p>
              ) : (
                <>
                  {plan.quotaHold && <p>Usage limit reached. This plan will be skipped.</p>}
                  {plan.ineligible === 'credits' && <p role="status">Paused so it can’t spend credits. Turn credits off for this account to use it here.</p>}
                  {plan.ineligible === 'limit' && !plan.quotaHold && <p role="status">Usage limit reached. This plan will be skipped until it resets.</p>}
                  {plan.modelListPending && <p role="status">Couldn’t verify this plan’s model list. We’ll check again automatically.</p>}
                  {!options.length && <p role="status">No matching models</p>}
                  {options.map((value) => {
                    const checked = selected && variant === value
                    const steps = value && plan.efforts?.[value]
                    return (
                      <button type="button" key={value ?? ''} disabled={pending || (!value && plan.defaultBlocked)} aria-pressed={checked}
                        aria-label={value ? modelName(id, value, plan) : defaultLabel}
                        title={value ?? plan.defaultVariant}
                        onClick={() => {
                          if (!steps?.length || checked) return leave(() => choose(id, value, checked ? effort : undefined))
                          choose(id, value, steps.includes('high') ? 'high' : steps[0])
                          search('')
                        }}>
                        {value ? menuName(id, value, plan) : defaultLabel}
                        {checked && <Check size={17} />}
                      </button>
                    )
                  })}
                </>
              )}
            </div>
            {levels && levels.length > 0 && variant && (
              <Effort levels={levels} disabled={pending}
                value={effort ?? (levels.includes('high') ? 'high' : levels[0])}
                change={(level) => choose(id, variant, level)} />
            )}
            <div className="mc-footer">
              {compare && <button type="button" className="mc-compare" disabled={pending} onClick={() => leave(compare)}>
                <Columns2 size={15} />Compare models
              </button>}
              {agent && <button type="button" aria-label="Default and fallback order" title="Default and fallback order"
                onClick={() => leave(edit)}><Settings2 size={17} /></button>}
              <button type="button" aria-label="Connect subscriptions" title="Connect subscriptions"
                onClick={() => leave(connect)}><Blocks size={17} />{!plan && 'Connect'}</button>
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}
