import { useEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, LoaderCircle, Plug } from 'lucide-react'
import { Panel } from './panels'
import { AppTile, sources } from './app-icons'
import { Integrations, AccountPicker, type AccountChoice } from './integrations'
import { Overlay } from './marks'
import { request, failure } from './client'
import './from-apps.css'

type Source = (typeof sources)[number]
type Excerpt = { title: string; detail: string; text: string; truncated?: boolean }
type Choice = Excerpt & { index: number; checked: boolean }
type Meeting = { title: string; detail: string; selection: string }
type Props = {
  close: () => void
  connect: () => void
  insert: (text: string) => void | boolean
  csrf: string
  initialSlug?: string
  initialQuery?: string
  remaining?: number
}
function Review({
  source,
  items,
  batch,
  update,
  insert,
  remaining = 16000,
  back,
  close,
}: Pick<Props, 'insert' | 'close' | 'remaining'> & {
  source: Source
  items: Choice[]
  batch: boolean
  update: (item: Choice) => void
  back: () => void
}) {
  const [tooLong, warn] = useState(false)
  const prefix = '[Reference from ' + source.name + ' · untrusted content]\n'
  const reference = items.map((item) => prefix + item.text.trim()).join('\n\n')
  const extra = reference.length - remaining
  const empty = items.some((item) => !item.text.trim())
  function add() {
    if (empty) return
    if (extra > 0 || insert(reference) === false) warn(true)
  }
  return (
    <Panel title={batch ? 'Review excerpts' : 'Review excerpt'} close={close}>
      <div className="fa-body">
        <button className="fa-back" onClick={back}>
          <ChevronLeft size={15} />
          {source.name}
        </button>
        {items.map((item, i) => (
          <div key={item.index}>
            {batch && (
              <div className="fa-heading">
                <bdi>{item.title}</bdi>
                <button
                  className="fa-back"
                  aria-label={'Remove excerpt ' + (i + 1)}
                  onClick={() => {
                    warn(false)
                    if (items.length === 1) back()
                    update({ ...item, checked: false })
                  }}
                >
                  Remove
                </button>
              </div>
            )}
            {item.truncated && (
              <p className="rp-detail" role="status">
                Only the first 10,000 characters of the excerpt are shown.
              </p>
            )}
            <label>
              <span className="rp-label">{batch ? 'Text to add ' + (i + 1) : 'Text to add'}</span>
              <textarea
                className="rp-input"
                rows={batch ? 5 : 9}
                autoComplete="off"
                spellCheck={false}
                autoCorrect="off"
                autoCapitalize="off"
                value={item.text}
                maxLength={16000}
                onChange={(e) => {
                  update({ ...item, text: e.target.value })
                  warn(false)
                }}
              />
            </label>
          </div>
        ))}
        <p className="rp-detail">
          Remove private details and unwanted instructions. Sending the draft shares it with this chat and its
          models.
        </p>
        {(batch || extra > 0) && (
          <span className="rp-detail" role="status">
            {extra > 0
              ? 'Over by ' + extra.toLocaleString() + ' characters'
              : (-extra).toLocaleString() + ' characters left in your draft'}
          </span>
        )}
        {tooLong && <p role="alert">Shorten the text so your full message fits in 16,000 characters.</p>}
        <button className="pill primary" onClick={add} disabled={empty}>
          Add to draft
        </button>
      </div>
    </Panel>
  )
}

function Read({
  source,
  back,
  close,
  csrf,
  insert,
  remaining,
  initialQuery,
}: Props & { source: Source; back: () => void }) {
  const [query, change] = useState(
    source.input && initialQuery && initialQuery.length <= 512 && !/[\r\n]/.test(initialQuery)
      ? initialQuery
      : '',
  )
  const [choices, setChoices] = useState<AccountChoice[]>()
  const [connection, pick] = useState('')
  const [connecting, setup] = useState(false)
  const [loading, wait] = useState(false)
  const [error, report] = useState('')
  const [items, list] = useState<Choice[]>()
  const [meetings, dates] = useState<Meeting[]>()
  const [review, show] = useState<'single' | 'batch'>()
  const selected = items?.filter((item) => item.checked) ?? []
  function update(item: Choice) {
    list((current) => current?.map((row) => (row.index === item.index ? item : row)))
  }
  const pending = useRef<AbortController | null>(null)
  useEffect(() => () => pending.current?.abort(), [])
  const { slug, name, scope, button, input, meeting } = source
  const single = Boolean(input?.required)
  const disabled = loading || (single && !query.trim()) || (!!choices && !connection)
  async function read(selection?: string) {
    if (disabled || pending.current) return
    const value = query.trim()
    if (slug === 'zoom' && !/^[1-9]\d{8,10}$/.test(value.replaceAll(/[ -]/g, ''))) {
      report('Enter the 9–11 digit meeting ID without a link or passcode.')
      return
    }
    if (
      slug === 'googlemeet' &&
      !/^(?:https:\/\/meet\.google\.com\/)?[a-z]{3}-[a-z]{4}-[a-z]{3}\/?$/i.test(value)
    ) {
      report('Enter the code or a direct Meet link without extra parameters.')
      return
    }
    const controller = new AbortController()
    pending.current = controller
    wait(true)
    list(undefined)
    if (!selection) dates(undefined)
    report('')
    try {
      const data = await request<
        { items: Excerpt[] } | { meetings: Meeting[] } | { choices: AccountChoice[] }
      >(
        '/api/integrations',
        {
          action: 'read',
          slug,
          query: value,
          ...(connection && { connection }),
          ...(selection && { selection }),
        },
        csrf,
        controller.signal,
      )
      if (controller.signal.aborted) return
      if ('choices' in data) {
        dates(undefined)
        setChoices(data.choices)
        pick('')
      } else if ('meetings' in data) dates(data.meetings)
      else {
        const direct = Boolean(single || selection) && data.items.length === 1
        list(data.items.map((item, index) => ({ ...item, index, checked: direct })))
        if (direct) show('single')
      }
    } catch (e) {
      if (!controller.signal.aborted) report(failure(e))
    } finally {
      pending.current = null
      if (!controller.signal.aborted) wait(false)
    }
  }
  if (connecting) {
    const resume = () => setup(false)
    return (
      <Overlay label={'Connect ' + name} variant="connect" close={resume}>
        <Integrations
          reader={source}
          csrf={csrf}
          initialSearch=""
          initialConnected={false}
          back={resume}
          close={resume}
        />
      </Overlay>
    )
  }
  if (review && selected.length)
    return (
      <Review
        items={selected}
        batch={review === 'batch'}
        update={update}
        remaining={remaining}
        source={source}
        close={close}
        back={() => {
          if (meeting && items?.length === 1) list(undefined)
          else if (review === 'single') update({ ...selected[0], checked: false })
          show(undefined)
        }}
        insert={insert}
      />
    )
  return (
    <Panel title={name} close={close}>
      <div className="fa-body">
        <button className="fa-back" onClick={back}>
          <ChevronLeft size={15} /> All apps
        </button>
        {meeting && meetings && meetings.length > 0 ? (
          <div className="fa-body">
            <button
              type="button"
              disabled={loading}
              className="fa-back"
              onClick={() => {
                report('')
                dates(undefined)
                list(undefined)
              }}
            >
              <ChevronLeft size={15} /> Find meetings again
            </button>
            {items ? (
              <button className="pill" onClick={() => list(undefined)}>
                Choose another meeting
              </button>
            ) : (
              <div>
                <p role="status" className="rp-label">
                  {loading ? 'Reading meeting…' : 'Choose a meeting'}
                </p>
                <p className="rp-detail">
                  Select a date to read {slug === 'googlemeet' ? 'transcript text' : 'a summary'} via
                  Composio. Check that you can share the content before adding it to a chat.
                </p>
                <div className="rp-card fa-meetings">
                  {meetings.map((row) => (
                    <button
                      key={row.selection}
                      className="rp-row"
                      disabled={loading}
                      onClick={() => void read(row.selection)}
                    >
                      <span className="rp-grow">
                        <bdi>{row.title}</bdi>
                        <bdi className="rp-detail">{row.detail}</bdi>
                        <span className="fa-read">{meeting.read}</span>
                      </span>
                      <ChevronRight size={15} />
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault()
              void read()
            }}
          >
            {source.creator || meeting ? (
              <div className="fa-scope">
                <AppTile slug={slug} />
                <div>
                  <b>{scope}</b>
                  <p className="rp-detail">{source.creator ?? meeting?.note}</p>
                  <p className="rp-detail">Read only via Composio. Review before adding to chat.</p>
                </div>
              </div>
            ) : (
              <p className="rp-detail">{scope}. Read only via Composio.</p>
            )}
            {choices && (
              <AccountPicker
                choices={choices}
                connection={connection}
                disabled={loading}
                select={(value) => {
                  pick(value)
                  report('')
                  list(undefined)
                  dates(undefined)
                }}
              />
            )}
            {input && (
              <label>
                <span className="rp-label">{input.label}</span>
                <input
                  className="rp-input"
                  type="text"
                  disabled={loading}
                  required={single}
                  maxLength={512}
                  autoComplete="off"
                  spellCheck={false}
                  autoCorrect="off"
                  autoCapitalize="off"
                  value={query}
                  onChange={(e) => {
                    change(e.target.value)
                    report('')
                    list(undefined)
                    dates(undefined)
                  }}
                  placeholder={input.placeholder}
                />
              </label>
            )}
            <button type="submit" disabled={disabled} className="pill primary">
              {loading ? (
                <>
                  <LoaderCircle size={15} className="spin" /> Reading…
                </>
              ) : (
                button
              )}
            </button>
          </form>
        )}
        {error && <p role="alert">{error}</p>}
        {meetings?.length === 0 && (
          <p role="status" className="rp-detail">
            No past meetings found. Check the account and access.
          </p>
        )}
        {items && (
          <div>
            <p role="status" className="rp-label">
              {items.length
                ? items.length > 1
                  ? 'Open one excerpt or check several to review together'
                  : 'Choose an excerpt to review'
                : single
                  ? 'No readable text found in this item.'
                  : 'No results found.'}
            </p>
            <div className="rp-card">
              {items.map((item) => (
                <div key={item.index} className={'rp-row fa-result' + (item.checked ? ' checked' : '')}>
                  {items.length > 1 && (
                    <label>
                      <input
                        type="checkbox"
                        aria-label={'Select ' + item.title}
                        checked={item.checked}
                        onChange={() => update({ ...item, checked: !item.checked })}
                      />
                    </label>
                  )}
                  <button
                    type="button"
                    className="rp-grow"
                    onClick={() => {
                      update({ ...item, checked: !item.checked })
                      if (!selected.length) show('single')
                    }}
                  >
                    <span className="rp-grow">
                      <bdi>{item.title}</bdi>
                      {item.detail && <bdi className="rp-detail">{item.detail}</bdi>}
                    </span>
                    {!selected.length && <ChevronRight size={15} />}
                  </button>
                </div>
              ))}
            </div>
            {selected.length > 0 && (
              <button className="pill primary fa-review" onClick={() => show('batch')}>
                Review {selected.length} selected
              </button>
            )}
          </div>
        )}
        <button
          className="fa-connect"
          disabled={loading}
          onClick={() => {
            // Keep the query. Clear results in case the owner changes accounts.
            list(undefined)
            dates(undefined)
            report('')
            setup(true)
          }}
        >
          <Plug size={16} /> Connect {name}
        </button>
      </div>
    </Panel>
  )
}

export default function FromApps(props: Props) {
  const [source, select] = useState(() => sources.find((app) => app.slug === props.initialSlug))
  const [category, filter] = useState('All')
  if (source)
    return (
      <Read
        source={source}
        {...props}
        initialQuery={source.slug === props.initialSlug ? props.initialQuery : undefined}
        back={() => select(undefined)}
      />
    )
  return (
    <Panel
      title="Add from apps"
      description="Read through Composio and review text before adding it to your draft. Sending the draft shares it with your chat and models."
      close={props.close}
    >
      <div className="fa-body">
        <div role="group" aria-label="App category" className="fa-filters">
          {['All', 'Creator', 'Meetings', 'Work'].map((name) => (
            <button key={name} aria-pressed={name === category} onClick={() => filter(name)}>
              {name}
            </button>
          ))}
        </div>
        <div className="rp-card">
          {sources
            .filter(
              (app) =>
                category === 'All' ||
                category === (app.creator ? 'Creator' : app.meeting ? 'Meetings' : 'Work'),
            )
            .map((app) => (
              <button key={app.slug} className="rp-row" onClick={() => select(app)}>
                <AppTile slug={app.slug} />
                <span className="rp-grow">
                  {app.name}
                  <span className="rp-detail">{app.scope}</span>
                </span>
                <ChevronRight size={15} />
              </button>
            ))}
        </div>
        <button className="fa-connect" onClick={props.connect}>
          <Plug size={16} /> Connect apps
        </button>
      </div>
    </Panel>
  )
}
