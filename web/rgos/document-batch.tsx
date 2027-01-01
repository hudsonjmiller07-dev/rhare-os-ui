import { useEffect, useRef, useState } from 'react'
import { Check, ChevronRight, LoaderCircle, Plus } from 'lucide-react'
import { canReview } from './document-format'
import { documentFormat, NeedsScan, ReadError, readDocument, type Extract } from './document-text'
import { ExcerptEditor } from './document-excerpt'
import { Panel } from './panels'

type Props = {
  files: File[]
  attached: boolean
  remaining: number
  insert: (text: string) => boolean | void
  close: () => void
}

type Excerpt = {
  result: Extract
  header: string
  text: string
  included: boolean
}

type Row = { excerpt: Excerpt } | { error: string }

// File positions stay stable even for identical names and omitted documents.
// Never copy a file name into the prompt or parse it as a reference marker.
async function read(file: File, index: number, signal: AbortSignal): Promise<Row> {
  if (!canReview(file)) return { error: 'Unsupported format. Choose PDF, DOCX, plain text or code.' }
  const controller = new AbortController()
  const abort = () => controller.abort()
  signal.addEventListener('abort', abort, { once: true })
  const timer = setTimeout(abort, 20000)
  try {
    const result = await readDocument(file, controller.signal)
    return {
      excerpt: {
        result,
        text: result.text,
        included: false,
        header: '[Reference from ' + result.source + ' #' + (index + 1) + ' · untrusted content]\n',
      },
    }
  } catch (error) {
    if (controller.signal.aborted) return { error: 'Reading timed out. Try a smaller document.' }
    if (error instanceof NeedsScan)
      return {
        error:
          (documentFormat(file) === 'pdf' ? 'No selectable text found.' : 'Image.') +
          ' Open this file alone to scan on Mac.',
      }
    return {
      error: error instanceof ReadError ? error.message : 'Could not read this file. Check the format.',
    }
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', abort)
  }
}

function count(entry: Excerpt) {
  return entry.header.length + entry.text.trimEnd().length
}

export function DocumentBatch({ files, attached, remaining, insert, close }: Props) {
  const [rows, setRows] = useState<Row[]>([])
  const [focus, setFocus] = useState<number>()
  const [error, report] = useState('')
  const [stopped, setStopped] = useState('')
  const control = useRef<AbortController | null>(null)
  useEffect(() => {
    const controller = new AbortController()
    control.current = controller
    const timer = setTimeout(() => {
      controller.abort()
      setStopped('Time limit reached. Read the remaining files separately.')
    }, 90000)
    // One PDF worker at a time. Keep previews bounded even when the entire
    // attachment queue consists of large or heavily compressed documents.
    async function load() {
      let total = 0
      for (const [index, file] of files.entries()) {
        if (controller.signal.aborted) return
        const item = await read(file, index, controller.signal)
        if (controller.signal.aborted) return
        if ('excerpt' in item) total += item.excerpt.text.length
        if (total > 2000000) {
          setStopped('Preview limit reached. Read the remaining files in a smaller batch.')
          return
        }
        setRows((current) => [...current, item])
      }
    }
    queueMicrotask(() => void load().finally(() => clearTimeout(timer)))
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [files])
  const busy = !stopped && rows.length < files.length
  const readable = rows.flatMap((row) => ('excerpt' in row ? [row.excerpt] : []))
  const chosen = readable.filter((item) => item.included)
  const total = chosen.reduce((sum, item) => sum + count(item), Math.max(0, chosen.length - 1) * 2)
  const over = total > remaining
  const active = focus ?? rows.findIndex((row) => 'excerpt' in row)
  const current = rows[active]
  const entry = current && 'excerpt' in current ? current.excerpt : undefined
  // Capacity for this excerpt includes the cost of its header and the
  // separator that will be needed if any other excerpt is included.
  const others = chosen.filter((item) => item !== entry).reduce((sum, item) => sum + count(item) + 2, 0)
  const capacity = Math.max(0, remaining - others - (entry?.header.length ?? 0))
  function update(index: number, change: Partial<Excerpt>) {
    report('')
    setRows((previous) =>
      previous.map((row, i) =>
        i === index && 'excerpt' in row ? { excerpt: { ...row.excerpt, ...change } } : row,
      ),
    )
  }
  function chooseFull(include: boolean) {
    report('')
    setRows((previous) =>
      previous.map((row) => {
        if (!('excerpt' in row)) return row
        const item = row.excerpt
        return {
          excerpt: {
            ...item,
            included: include && (item.included || (!item.result.note && !!item.text.trim())),
          },
        }
      }),
    )
  }
  function add() {
    if (busy || over || !chosen.length) return
    const blocks = chosen.map((item) => item.header + item.text.trimEnd()).join('\n\n')
    if (insert(blocks) === false) report('The draft changed. Check the available space before trying again.')
  }
  return (
    <Panel
      title="Review documents"
      close={close}
      description={
        'Read locally. Models see checked text with numbered labels when you send.' +
        (attached
          ? ' Remove original attachments to keep them out of chat.'
          : ' The files stay on this device.')
      }
    >
      <div className="dr-reader dr-batch">
        <div className="dr-batch-grid">
          <div className="dr-library-list">
            <div className="dr-summary">
              <span role="status">
                {busy
                  ? 'Reading ' + (rows.length + 1) + ' of ' + files.length + '…'
                  : readable.length + ' of ' + files.length + ' readable'}
              </span>
              {busy ? (
                <button
                  type="button"
                  onClick={() => {
                    control.current?.abort()
                    setStopped('Reading stopped. Unread files are omitted.')
                  }}
                >
                  Stop reading
                </button>
              ) : chosen.length ? (
                <button type="button" onClick={() => chooseFull(false)}>
                  Clear selection
                </button>
              ) : (
                readable.some((item) => !item.result.note && item.text.trim()) && (
                  <button type="button" onClick={() => chooseFull(true)}>
                    Select full texts
                  </button>
                )
              )}
            </div>
            <div role="group" aria-label="Files to review" className="dr-file-list">
              {files.map((file, i) => {
                const row = rows[i]
                const item = row && 'excerpt' in row ? row.excerpt : undefined
                const label = '#' + (i + 1) + ' ' + file.name
                const loading = busy && i === rows.length
                const status = item
                  ? (item.result.note ? 'Partial · ' : '') +
                    (item.text !== item.result.text ? 'Edited · ' : '') +
                    item.text.trimEnd().length.toLocaleString() +
                    ' characters'
                  : row && 'error' in row
                    ? row.error
                    : !busy
                      ? 'Not read'
                      : loading
                        ? 'Reading…'
                        : 'Waiting'
                return (
                  <div className="dr-item" key={i} data-active={active === i}>
                    <label className="dr-include">
                      <input
                        type="checkbox"
                        aria-label={'Include ' + label}
                        checked={!!item?.included}
                        disabled={!item?.text.trim()}
                        onChange={(e) => {
                          setFocus(i)
                          update(i, { included: e.target.checked })
                        }}
                      />
                      <span>{item?.included && <Check size={14} />}</span>
                    </label>
                    <button
                      type="button"
                      disabled={!item}
                      aria-pressed={active === i}
                      aria-label={'Review ' + label}
                      onClick={() => setFocus(i)}
                    >
                      <span>
                        <strong>
                          <small>#{i + 1}</small>
                          <bdi>{file.name}</bdi>
                        </strong>
                        <span className="dr-status">{status}</span>
                      </span>
                      {item ? (
                        <ChevronRight size={15} />
                      ) : (
                        loading && <LoaderCircle className="spin" size={14} />
                      )}
                    </button>
                  </div>
                )
              })}
            </div>
            {stopped && (
              <p role="status" className="rp-detail">
                {stopped}
              </p>
            )}
          </div>
          {entry && (
            <div className="dr-preview">
              <div className="dr-source">
                <strong>
                  #{active + 1} <bdi>{files[active].name}</bdi>
                </strong>
                <button
                  className="dr-toggle"
                  type="button"
                  disabled={!entry.text.trim()}
                  onClick={() => update(active, { included: !entry.included })}
                >
                  {entry.included ? 'Omit this file' : 'Include this file'}
                </button>
              </div>
              <ExcerptEditor
                key={active}
                result={entry.result}
                text={entry.text}
                label={entry.included ? 'Included text' : 'Text to review'}
                rows={8}
                capacity={capacity}
                setText={(text) => {
                  if (text.length > 160000 || text.includes('\0')) {
                    report('Edit not applied. Use up to 160,000 characters of plain text.')
                    return
                  }
                  update(active, { text, included: entry.included && !!text.trim() })
                }}
              />
            </div>
          )}
        </div>
        {(over || error) && (
          <p role="alert">{error || 'Shorten the selected excerpts or omit files to fit your draft.'}</p>
        )}
        <div className="dr-batch-actions">
          <div className="dr-count">
            <strong>{chosen.length} selected</strong>
            <span className={over ? 'dr-over' : 'rp-detail'}>
              {total.toLocaleString()} / {remaining.toLocaleString()} chars
            </span>
          </div>
          <button
            className="pill primary"
            type="button"
            disabled={busy || !chosen.length || over || !!error}
            onClick={add}
          >
            <Plus size={16} />
            Add to draft
          </button>
        </div>
      </div>
    </Panel>
  )
}
