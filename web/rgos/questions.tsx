import { useEffect, useRef, useState } from 'react'
import { Dialog } from '@base-ui/react/dialog'
import {
  ArrowUp,
  Check,
  ChevronLeft,
  ChevronRight,
  ListChecks,
  LoaderCircle,
  PencilLine,
  TriangleAlert,
} from 'lucide-react'
import { names, failure, type Action, type Bot, type Message, type QuestionCard } from './client'
import { Avatar } from './marks'
import { Frame } from './panels'
import './questions.css'

export function QuestionButton({
  message,
  open,
  answer,
}: {
  message: Message
  open: () => void
  answer?: string
}) {
  const { questions, answeredBy } = message.clarification!
  const n = questions.length
  const lines = answer?.replace(/^My answers\n/, '').split('\n')
  const numbered = lines?.length === n && lines.every((line, i) => line.startsWith(i + 1 + '. '))
  return (
    <div className={answeredBy ? 'qa-answered' : undefined}>
      {answeredBy &&
        (numbered || !lines ? (
          <ol className="answered-prompts">
            {questions.map(({ question }, i) => (
              <li key={i}>
                <span>{question}</span>
                {numbered && <strong>{lines[i].slice(3)}</strong>}
              </li>
            ))}
          </ol>
        ) : (
          // A multiline custom response can contain its own numbering.
          // Preserve the actual message instead of guessing the boundaries.
          <div className="qa-excerpt">{lines.join('\n')}</div>
        ))}
      <button type="button" className="question-chip" onClick={open}>
        {answeredBy ? <Check size={16} /> : <ListChecks size={17} />}
        {answeredBy ? 'View answers' : 'Answer ' + n + (n === 1 ? ' question' : ' questions')}
        <ChevronRight size={15} />
      </button>
    </div>
  )
}

type Choice = { selected: number[]; custom: string; writing: boolean; skipped: boolean }
export type Responses = Record<string, Choice[]>
const empty: Choice = { selected: [], custom: '', writing: false, skipped: false }

function complete(choice?: Choice) {
  return choice && (choice.skipped || (choice.writing ? !!choice.custom.trim() : !!choice.selected.length))
}

function summary(item: QuestionCard, choice: Choice) {
  if (choice.skipped) return 'Skipped'
  const labels = choice.selected.map((index) => item.options[index])
  if (choice.writing) labels.push(choice.custom.trim())
  return labels.join(' · ')
}

function fieldValue(item: QuestionCard, choice: Choice) {
  if (choice.skipped) return { skip: true }
  const values: (number | { custom: string })[] = [...choice.selected]
  if (choice.writing) values.push({ custom: choice.custom.trim() })
  return item.multiSelect ? values : values[0]
}

function QuestionField({
  item,
  number,
  value,
  update,
  disabled,
  draft,
}: {
  item: QuestionCard
  number: number
  value: Choice
  update: (value: Choice) => void
  disabled: boolean
  draft: string
}) {
  const [name] = useState(() => crypto.randomUUID())
  const field = useRef<HTMLTextAreaElement>(null)
  const { question, options, multiSelect, allowFreeText, allowSkip, hints } = item
  const choices = allowFreeText === false ? options : [...options, 'Something else']
  function write(custom: string) {
    update({
      selected: multiSelect && !value.skipped ? value.selected : [],
      skipped: false,
      writing: true,
      custom,
    })
    requestAnimationFrame(() => field.current?.focus())
  }
  function choose(index: number, checked: boolean) {
    if (index === options.length) {
      if (checked) write(value.custom)
      else update({ ...value, writing: false })
    } else {
      const selected = multiSelect
        ? options.flatMap((_, i) =>
            (i === index ? checked : !value.skipped && value.selected.includes(i)) ? [i] : [],
          )
        : [index]
      update({
        ...value,
        selected,
        writing: !!multiSelect && !value.skipped && value.writing,
        skipped: false,
      })
    }
  }
  return (
    <fieldset disabled={disabled}>
      <legend>
        <span>{number}</span> {question}
      </legend>
      {multiSelect && <div className="qa-multiple">Select all that apply</div>}
      {choices.map((label, index) => {
        const other = index === options.length
        const chosen = !value.skipped && (other ? value.writing : value.selected.includes(index))
        const hint = hints?.[index]
        const kind = hint?.danger ? 'danger' : hint?.recommended ? 'recommended' : undefined
        const id = name + '-' + index
        return (
          <label className="qa-choice" key={index} data-kind={kind}>
            <input
              type={multiSelect ? 'checkbox' : 'radio'}
              name={name}
              aria-labelledby={id}
              aria-describedby={hint ? id + '-hint' : undefined}
              checked={chosen}
              onChange={(e) => choose(index, e.target.checked)}
            />
            <span className="qa-copy">
              <span id={id}>{label}</span>
              {hint && (
                <span id={id + '-hint'}>
                  {kind && (
                    <span className="qa-badge">
                      {hint.danger && <TriangleAlert size={12} />}
                      {hint.danger ? 'Caution' : 'Recommended'}
                    </span>
                  )}
                  {hint.description && <small>{hint.description}</small>}
                </span>
              )}
            </span>
            {chosen ? <Check size={16} /> : other ? <PencilLine size={14} /> : null}
          </label>
        )
      })}
      {value.writing && !value.skipped && (
        <textarea
          ref={field}
          aria-label={'Your answer to question ' + number}
          value={value.custom}
          onChange={(e) => update({ ...value, custom: e.target.value })}
          maxLength={1200}
          rows={2}
          placeholder="Type your own answer…"
        />
      )}
      <div className="qa-actions">
        {allowFreeText !== false && draft.trim() && draft.length <= 1200 && !value.custom.trim() && (
          <button type="button" onClick={() => write(draft)}>
            Use my draft
          </button>
        )}
        {allowSkip && (
          <button
            type="button"
            aria-pressed={value.skipped}
            onClick={() => update({ ...value, skipped: !value.skipped })}
          >
            {value.skipped && <Check size={14} />} Skip
          </button>
        )}
      </div>
    </fieldset>
  )
}

export function Questions({
  message,
  bot,
  action,
  close,
  answers,
  update,
  draft = '',
}: {
  message: Message
  bot: Bot
  action: Action
  close: () => void
  answers: Choice[]
  update: (next: Choice[]) => void
  draft?: string
}) {
  const items = message.clarification!.questions
  const [busy, lock] = useState(false)
  const [error, setError] = useState('')
  const key = useRef<{ id: string; body: string } | undefined>(undefined)
  const content = useRef<HTMLDivElement>(null)
  const count = items.filter((_, i) => complete(answers[i])).length
  const wizard = items.length > 2
  const [step, setStep] = useState(() => {
    const first = items.findIndex((_, i) => !complete(answers[i]))
    return wizard ? (first < 0 ? items.length - 1 : first) : 0
  })
  const last = !wizard || step === items.length - 1
  const valid = last ? count === items.length : complete(answers[step])
  const [id] = useState(() => crypto.randomUUID())
  function move(to: number) {
    setStep(to)
    setError('')
    requestAnimationFrame(() => {
      if (!content.current) return
      content.current.scrollTop = 0
      content.current.focus({ preventScroll: true })
    })
  }
  useEffect(() => {
    if (busy) return
    if (error) document.getElementById(id + '-error')?.scrollIntoView({ block: 'nearest' })
  }, [error, busy, id])
  async function submit() {
    if (!valid || busy) return
    if (!last) return move(step + 1)
    const values = items.map((item, i) => fieldValue(item, answers[i]))
    const body = JSON.stringify(values)
    if (key.current?.body !== body) key.current = { body, id: crypto.randomUUID() }
    lock(true)
    setError('')
    try {
      await action({
        type: 'answerQuestions',
        messageId: message.id,
        threadId: message.threadId,
        answers: values,
        requestId: key.current.id,
      })
      close()
    } catch (e) {
      setError(failure(e))
      lock(false)
    }
  }
  return (
    <Frame close={close} locked={busy}>
      <div className="qa-head">
        <Avatar bot={bot} size={34} />
        <div>
          <Dialog.Title className="rp-title">Questions from {bot.name}</Dialog.Title>
          <Dialog.Description aria-live="polite">
            {wizard
              ? 'Step ' + (step + 1) + ' of ' + items.length
              : count + ' of ' + items.length + ' answered'}
          </Dialog.Description>
        </div>
      </div>
      {wizard && (
        <div className="qa-track" aria-hidden>
          {items.map((_, i) => (
            <span key={i} data-current={i === step} data-done={!!complete(answers[i])} />
          ))}
        </div>
      )}
      <form
        className="qa-form"
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
      >
        <div className="qa-body" ref={content} tabIndex={-1}>
          {step === 0 && <p>{message.text}</p>}
          {items.map(
            (item, i) =>
              (!wizard || i === step) && (
                <QuestionField
                  key={i}
                  item={item}
                  number={i + 1}
                  value={answers[i] ?? empty}
                  update={(value) => {
                    const next = answers.slice()
                    next[i] = value
                    update(next)
                    setError('')
                  }}
                  disabled={busy}
                  draft={draft}
                />
              ),
          )}
          {wizard && last && (
            <div className="qa-review">
              <small>Earlier answers</small>
              {items.slice(0, step).map((item, i) => (
                <button key={i} type="button" disabled={busy} onClick={() => move(i)}>
                  <span>
                    {i + 1}. {summary(item, answers[i])}
                  </span>
                  <PencilLine size={14} />
                </button>
              ))}
            </div>
          )}
          <small>
            Your answers go to {bot.name}
            {message.provider ? ' via ' + names[message.provider] : ''}. Allowed fallback models may answer.
          </small>
          {items.some((item) => item.allowSkip || item.hints) && (
            <small>Choices guide the reply only. Skipped questions stay undecided.</small>
          )}
          {error && (
            <div id={id + '-error'} role="alert">
              {error}
            </div>
          )}
        </div>
        <div className="qa-footer">
          {step > 0 ? (
            <button className="pill" type="button" disabled={busy} onClick={() => move(step - 1)}>
              <ChevronLeft size={16} /> Back
            </button>
          ) : (
            <button className="pill" type="button" disabled={busy} onClick={close}>
              Later
            </button>
          )}
          <button className="pill primary" type="submit" disabled={busy || !valid}>
            {last ? (
              <>{busy ? <LoaderCircle className="spin" size={16} /> : <ArrowUp size={16} />} Send answers</>
            ) : (
              <>
                Next <ChevronRight size={16} />
              </>
            )}
          </button>
        </div>
      </form>
    </Frame>
  )
}
