import { useState } from 'react'
import { Dialog } from '@base-ui/react/dialog'
import { Check, ChevronDown, Columns2, Copy, FilePenLine, MessageCircle, X } from 'lucide-react'
import { defaultName, modelName, names, type Comparison, type Snapshot, type Message, type Model, type Run } from './client'
import { ProviderLogo } from './marks'
import { Panel } from './panels'
import { Answer } from './answer'
import './compare.css'

declare const __BRANDED__: boolean

export function CompareSetup({
  name,
  allowed,
  selected,
  initial,
  providers,
  close,
  discard,
  apply,
}: {
  name: string
  allowed: Model[]
  selected?: Comparison
  initial?: Comparison['variants']
  providers: Snapshot['providers']
  close: () => void
  discard: () => void
  apply: (value: Comparison) => void
}) {
  const [ids, choose] = useState(
    () =>
      selected?.models ??
      [...allowed]
        .sort(
          (a, b) =>
            Number(!!initial?.[b]) - Number(!!initial?.[a]) ||
            Number(providers[b].ready && !providers[b].quotaHold) -
            Number(providers[a].ready && !providers[a].quotaHold),
        )
        .slice(0, 2),
  )
  const [variants, setVariants] = useState<NonNullable<Comparison['variants']>>(selected?.variants ?? initial ?? {})
  const [writer, setWriter] = useState(selected?.writer)
  const choices = ids.filter((id) => allowed.includes(id))
  const picked = Object.fromEntries(choices.filter((id) => variants[id]).map((id) => [id, variants[id]]))
  const stale = choices.some((id) => variants[id] ? !providers[id].variants?.includes(variants[id]!) : providers[id].defaultBlocked)
  const final = writer && choices.includes(writer) ? writer : undefined
  if (allowed.length < 2)
    return (
      <Panel
        title="Compare models"
        description="Comparison requires at least two allowed models. Review model permissions in bot settings."
        close={close}
      >
        <div className="rp-submit">
          <button type="button" onClick={selected ? discard : close}>
            {selected ? 'Remove comparison' : 'Back to chat'}
          </button>
        </div>
      </Panel>
    )
  return (
    <Panel
      title="Compare models"
      description={'Ask ' + name + ' for independent answers to the same question.'}
      close={close}
    >
      <div className="rp-form">
        <div className="cmp-models">
          {allowed.map((id) => (
            <label className="cmp-provider" key={id}>
              <ProviderLogo id={id} size={24} />
              <span>
                <strong>{names[id]}</strong>
                <small>
                  {providers[id].quotaHold
                    ? 'Usage limit · will pause'
                    : providers[id].ready
                      ? 'Connected'
                      : 'Not connected · will pause'}
                </small>
              </span>
              <input
                type="checkbox"
                aria-label={names[id]}
                checked={choices.includes(id)}
                onChange={(event) => {
                  choose(event.target.checked ? [...choices, id] : choices.filter((other) => other !== id))
                  if (id === writer) setWriter(undefined)
                }}
              />
            </label>
          ))}
        </div>
        {__BRANDED__ && choices.map((id) => (providers[id].variants?.length || variants[id]) ? (
          <label key={id} className="cmp-writer">
            {names[id]}
            <select value={variants[id] ?? ''} onChange={(event) => setVariants({ ...variants, [id]: event.target.value })}>
              <option value="" disabled={providers[id].defaultBlocked}>{defaultName(id, providers[id], 'Plan default')}</option>
              {variants[id] && !providers[id].variants?.includes(variants[id]!) && (
                <option disabled value={variants[id]}>Unavailable</option>
              )}
              {providers[id].variants?.map((v) => <option key={v} value={v}>{modelName(id, v, providers[id])}</option>)}
            </select>
          </label>
        ) : null)}
        <label className="cmp-writer">
          Combine the answers
          <select
            value={final || ''}
            disabled={choices.length < 2}
            onChange={(event) => setWriter((event.target.value || undefined) as Model | undefined)}
          >
            <option value="">Keep answers separate</option>
            {choices.map((id) => (
              <option key={id} value={id}>
                {modelName(id, variants[id] || providers[id].defaultVariant, providers[id])} writes a synthesis
              </option>
            ))}
          </select>
        </label>
        <p className="cmp-note">
          {choices.length < 2 ? (
            'Choose at least two models.'
          ) : (
            <>
              Each model receives your text and permitted chat context.{' '}
              {final && (
                <>
                  {names[final]} also receives all answers for one extra request. Long answers may be
                  shortened.{' '}
                </>
              )}
              Uses your subscription allowances. No automatic substitutions.
            </>
          )}
        </p>
        <div className="rp-submit">
          <button
            type="button"
            disabled={choices.length < 2 || stale}
            onClick={() => apply({ models: choices, writer: final, variants: Object.keys(picked).length ? picked : undefined })}
          >
            <Columns2 size={17} />{' '}
            {choices.length < 2
              ? 'Select models'
              : 'Use ' + choices.length + ' models' + (final ? ' + synthesis' : '')}
          </button>
        </div>
      </div>
    </Panel>
  )
}

export function CompareDraft({
  value,
  disabled,
  edit,
  clear,
}: {
  value: Comparison
  disabled: boolean
  edit: () => void
  clear: () => void
}) {
  return (
    <div className="cmp-draft">
      <button type="button" aria-label="Edit model comparison" disabled={disabled} onClick={edit}>
        {value.models.map((id) => (
          <ProviderLogo key={id} id={id} size={16} />
        ))}
        <span>
          Compare {value.models.length}
          {value.writer && ' · ' + modelName(value.writer, value.variants?.[value.writer]) + ' synthesizes'}
        </span>
        <ChevronDown size={14} />
      </button>
      <button type="button" aria-label="Remove model comparison" disabled={disabled} onClick={clear}>
        <X size={16} />
      </button>
    </div>
  )
}

const states = { working: 'Working…', paused: 'Paused', error: 'Failed', stopped: 'Stopped', done: 'Ready' }

export function CompareAnswers({
  run,
  messages,
  question,
  close,
  canvas,
  jump,
}: {
  run: Run
  messages: Map<string, Message>
  question: string
  close: () => void
  canvas?: (id: string) => void
  jump: (id: string) => void
}) {
  const [focus, select] = useState(0)
  const [summary, toggle] = useState(false)
  const [copied, setCopied] = useState('')
  const plan = run.comparison!
  const entries = [...plan.answers]
  const hasFinal = !!plan.writer && !!plan.final
  if (plan.writer && plan.final) entries.push({ id: plan.final, model: plan.writer })
  const label = (index: number) =>
    (index === plan.models.length ? 'Synthesis · ' : '') + modelName(entries[index].model, messages.get(entries[index].id)?.variant)
  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open) close()
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className="rp-backdrop" />
        <Dialog.Viewport className="rp-viewport">
          <Dialog.Popup className="rp-popup cmp-gallery" data-count={plan.models.length}>
            <div className="cmp-heading">
              <div className="cmp-heading-row">
                <Dialog.Title className="rp-title">Compare answers</Dialog.Title>
                <span className="cmp-state" role="status">
                  {states[run.status]}
                </span>
              </div>
              <Dialog.Description>{question}</Dialog.Description>
            </div>
            <div className="cmp-bar">
              <div className="cmp-views">
                {hasFinal ? (
                  <>
                    <button aria-pressed={!summary} onClick={() => toggle(false)}>
                      <Columns2 size={15} /> All answers
                    </button>
                    <button aria-pressed={summary} onClick={() => toggle(true)}>
                      <ProviderLogo id={plan.writer!} size={15} /> Synthesis
                    </button>
                  </>
                ) : (
                  <span>{plan.models.length} independent answers</span>
                )}
              </div>
              <select
                className="cmp-switch"
                aria-label="View answer"
                value={focus}
                onChange={(e) => select(Number(e.target.value))}
              >
                {entries.map(({ id }, i) => (
                  <option key={id} value={i}>
                    {label(i)} · {states[messages.get(id)?.status ?? 'working']}
                  </option>
                ))}
              </select>
              {plan.writer && !hasFinal && (
                <small>
                  {!run.retiredSource && (run.status === 'working' || run.status === 'paused')
                    ? 'Waiting for all answers'
                    : 'Synthesis skipped'}
                </small>
              )}
            </div>
            <div className="cmp-grid">
              {entries.map(({ id, model }, i) => {
                const item = messages.get(id)
                const ready = item?.status === 'done'
                return (
                  <section
                    key={id}
                    className="cmp-card"
                    aria-label={label(i)}
                    data-picked={i === focus}
                    data-visible={summary === (i === plan.models.length)}
                  >
                    <div className="cmp-header">
                      <ProviderLogo id={model} size={19} />
                      <strong>{modelName(model, item?.variant)}</strong>
                      <small>
                        {i === plan.models.length ? 'Synthesis' : states[item?.status ?? 'working']}
                      </small>
                    </div>
                    <div className="cmp-text" tabIndex={0} aria-label={label(i) + ' response'}>
                      {ready ? (
                        <Answer text={item.text} />
                      ) : (
                        <p>
                          {run.retiredSource && item?.status === 'paused'
                            ? 'An earlier shared source is unavailable. Stop this task in chat.'
                            : item?.text || 'Waiting for ' + names[model] + '…'}
                        </p>
                      )}
                    </div>
                    <div className="cmp-actions">
                      {ready && (
                        <>
                          <button
                            aria-label={'Copy ' + label(i)}
                            title="Copy answer"
                            onClick={async () => {
                              try {
                                await navigator.clipboard.writeText(item.text)
                                setCopied(id)
                              } catch {
                                setCopied('failed:' + id)
                              }
                            }}
                          >
                            {copied === id ? <Check size={16} /> : <Copy size={16} />}
                            <span role="status">
                              {copied === id ? 'Copied' : copied === 'failed:' + id ? 'Copy failed' : 'Copy'}
                            </span>
                          </button>
                          <button
                            aria-label={'Edit ' + label(i) + ' in canvas'}
                            title="Open in canvas"
                            disabled={!canvas}
                            onClick={() => canvas?.(id)}
                          >
                            <FilePenLine size={16} />
                          </button>
                        </>
                      )}
                      <button
                        className="cmp-jump"
                        aria-label={'Show ' + label(i) + ' in chat'}
                        title="Show in chat"
                        onClick={() => jump(id)}
                      >
                        <MessageCircle size={16} />
                      </button>
                    </div>
                  </section>
                )
              })}
            </div>
            <Dialog.Close className="rp-close" aria-label="Close">
              <X size={19} />
            </Dialog.Close>
          </Dialog.Popup>
        </Dialog.Viewport>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
