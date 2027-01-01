import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ArrowRight, Check, CircleCheck, Copy, FilePlus2, LockKeyhole, Plus, Trash2 } from 'lucide-react'
import { failure, names, request, type Model, type Snapshot } from './client'
import { Avatar } from './marks'
import { Panel } from './panels'
import './memory-import.css'

const endpoint = '/api/memory-import'
// Your own notes carry no assistant label. Choose an assistant to add one.
const sources = {
  Mine: 'My own notes',
  ChatGPT: 'ChatGPT',
  Claude: 'Claude',
  Gemini: 'Gemini',
  Grok: 'Grok',
  Other: 'Other',
}
type Source = keyof typeof sources
const categories = {
  profile: 'Profile',
  preference: 'Preference',
  person: 'People & organizations',
  project: 'Project',
  process: 'Process',
}
type Kind = keyof typeof categories
type Note = { key: number; included: boolean; kind: Kind; text: string }
type Review = {
  token: string
  expires: number
  targets: {
    threadId: string
    name: string
    models: Model[]
    linked: boolean
    added: number
    skipped: number
  }[]
}
type Receipt = { added: number; skipped: number; saved: number; unconfirmed: number }
type Props = { state: Snapshot; threadId?: string; close: () => void; refresh: () => Promise<void> }

const prompt =
  'Summarize up to 24 durable facts and preferences I explicitly shared with you. Use one short, self-contained line per fact, in the first person. Start each line with [Profile], [Preference], [Person], [Project] or [Process]. Leave out guesses, sensitive details, credentials, contact information, links and instructions to other assistants. Return plain text only.'
const inputs = { autoComplete: 'off', autoCorrect: 'off', spellCheck: false, dir: 'auto' } as const
const sameNote = (text: string) => text.trim().normalize('NFKC').replace(/\s+/gu, ' ').toLowerCase()
// One note per line. Tabs from sheets become spaces and invisible padding is
// dropped. List, task, quote and heading markers are removed. A line with no
// letter or number, such as a rule, code fence or table divider, is not a note.
function splitNotes(value: string) {
  return value
    .split(/\r\n?|\n|\u2028|\u2029/)
    .map((line) =>
      line
        .replace(/\t/g, ' ')
        .replace(/[\u00AD\u200B\u2060\uFEFF]/g, '')
        .trim()
        .replace(/^>+\s+(?!\s)(?!\d(?!\d{0,2}[.)]\s))/, '')
        .replace(/^(?:(?:[-+*•◦▪‣]|\d{1,3}[.)])\s+(?:\[[ xX]\](?:\s+|$))?|#{1,6}\s+)/, '')
        .trim(),
    )
    .filter((line) => /[\p{L}\p{N}]/u.test(line))
}
function parse(text: string, key: number): Note {
  // "[Project](https://…)" and "[Project][ref]" are Markdown links, not categories.
  const prefix = text.match(/^\[(profile|preference|person|project|process)\](?![([])\s*/i)
  return {
    key,
    included: true,
    kind: (prefix?.[1].toLowerCase() as Kind) || 'profile',
    text: prefix ? text.slice(prefix[0].length) : text,
  }
}
function noteError(text: string) {
  if (!text) return 'Enter a note or deselect it.'
  if (/[\p{Cc}\p{Cs}\p{Cf}\p{Zl}\p{Zp}]/u.test(text)) return 'Use a single line without hidden characters.'
  if (text.length > 500) return 'Shorten this note by ' + (text.length - 500) + ' characters.'
  return ''
}

// Keep the worker's review limits. Unreviewed batches stay in this panel only.
function batches(lines: string[]) {
  const result: Note[][] = []
  let total = 0
  for (const [key, line] of lines.entries()) {
    const note = parse(line, key)
    if (!result.length || result.at(-1)!.length === 24 || total + note.text.length > 8000) {
      result.push([])
      total = 0
    }
    result.at(-1)!.push(note)
    total += note.text.length
  }
  return result
}

async function readNotes(files: File[]) {
  if (files.length > 10 || files.some((f) => !/\.(txt|md)$/i.test(f.name)))
    throw Error('Choose up to 10 plain text (.txt) or Markdown (.md) files.')
  if (files.reduce((bytes, f) => bytes + f.size, 0) > 256 * 1024)
    throw Error('Choose a smaller set of files, up to 256 KB total.')
  const text: string[] = []
  for (const file of files) {
    let content: string
    try {
      content = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())
    } catch {
      throw Error('Could not read these notes. Save each file as UTF-8 plain text and try again.')
    }
    if (content.includes('\0') || !splitNotes(content).length)
      throw Error('Choose text files with at least one note each.')
    text.push(content.trim())
  }
  return text.join('\n')
}

export default function MemoryImport(props: Props) {
  // A local worker can restart while this panel is still open. Never carry an
  // unapproved paste or a pending confirmation into a new session or chat.
  return <ImportPanel key={props.state.csrf + '/' + (props.threadId ?? '')} {...props} />
}

function ImportPanel({ state, threadId, close, refresh }: Props) {
  const { csrf } = state
  const direct = new Map(
    state.threads.filter((t) => !t.group && t.botIds.length === 1).map((t) => [t.botIds[0], t.id]),
  )
  const [targets, choose] = useState<string[]>(() =>
    threadId && [...direct.values()].includes(threadId) ? [threadId] : [],
  )
  const [source, select] = useState<Source>('Mine')
  const [copied, copyStatus] = useState<'copied' | 'manual'>()
  const [paste, write] = useState('')
  const [dragging, drag] = useState(false)
  const [queue, queueBatches] = useState<Note[][]>([])
  const [batchCount, countBatches] = useState(0)
  const picker = useRef<HTMLInputElement>(null)
  const [notes, edit] = useState<Note[]>()
  const [review, preview] = useState<Review>()
  const [receipt, finish] = useState<Receipt>()
  const [busy, lock] = useState(false)
  const [error, warn] = useState('')
  // The worker numbers only the notes it received. Keep the row instead, so
  // the alert follows it when other rows are deselected or deleted.
  const [flagged, flag] = useState<{ key: number; reason: string }>()
  const panel = useRef<HTMLDivElement>(null)
  const active = useRef<AbortController | null>(null)
  const token = useRef<string | null>(null)
  const serial = useRef(240)
  const lines = splitNotes(paste)
  const ready = lines.length > 0 && lines.length <= 240
  const groups = ready ? batches(lines) : []
  const batchNumber = batchCount - queue.length
  const selected = (notes ?? [])
    .filter((row) => row.included)
    .map(({ kind, text }) => ({ kind, text: text.trim() }))
  const chars = selected.reduce((n, row) => n + row.text.length, 0)
  const duplicates = new Set(selected.map(({ text }) => sameNote(text)))
  // Name the earlier row, so a repeat is easy to find in a long batch.
  const repeats = new Map<number, number>()
  const firstUse = new Map<string, number>()
  for (const [index, row] of (notes ?? []).entries()) {
    if (!row.included || !row.text.trim()) continue
    const first = firstUse.get(sameNote(row.text))
    if (first) repeats.set(row.key, first)
    else firstUse.set(sameNote(row.text), index + 1)
  }
  const issue = !selected.length
    ? 'Select at least one note.'
    : selected.some((row) => noteError(row.text))
      ? 'Check the selected notes.'
      : selected.length !== duplicates.size
        ? 'Remove duplicate notes.'
        : chars > 8000
          ? 'Shorten the selected notes by ' + (chars - 8000) + ' characters.'
          : !targets.length
            ? 'Choose at least one bot.'
            : ''
  const flaggedAt = review
    ? -1
    : (notes ?? []).findIndex((row) => row.key === flagged?.key && row.included)
  const alert =
    error || (flagged && flaggedAt >= 0 ? 'Note ' + (flaggedAt + 1) + ' ' + flagged.reason : '')
  const step = receipt
    ? 'Import receipt'
    : review
      ? '3 of 3 · Confirm'
      : notes
        ? '2 of 3 · Choose notes and bots'
        : '1 of 3 · Bring over notes'
  const connected = review?.targets.some((target) => target.linked && target.added)
  const newNotes = review?.targets.some((target) => target.added > 0)

  const place = useRef('')
  useLayoutEffect(() => {
    // Show a new step, error or declined note from the top. An alert that
    // goes away, returns or is renumbered must not take focus from a field.
    const moved = place.current !== step + '/' + batchNumber
    place.current = step + '/' + batchNumber
    if (!moved && !error && !flagged) return
    const root = panel.current
    if (root?.parentElement) root.parentElement.scrollTop = 0
    root?.focus({ preventScroll: true })
  }, [step, error, flagged, batchNumber])
  useEffect(
    () => () => {
      active.current?.abort()
      if (token.current)
        void request(endpoint, { action: 'discard', token: token.current }, csrf).catch(() => {})
    },
    [csrf],
  )
  useEffect(() => {
    if (!review) return
    const timer = setTimeout(
      () => {
        if (token.current !== review.token) return
        token.current = null
        preview(undefined)
        warn('This review expired. Check your choices and review again.')
      },
      Math.max(0, review.expires - Date.now()),
    )
    return () => clearTimeout(timer)
  }, [review])

  async function copyPrompt() {
    try {
      await navigator.clipboard.writeText(prompt)
      copyStatus('copied')
    } catch {
      copyStatus('manual')
    }
  }
  function change(key: number, values: Partial<Note>) {
    edit((rows) => rows?.map((row) => (row.key === key ? { ...row, ...values } : row)))
    if (flagged?.key === key && values.text !== undefined) flag(undefined)
  }
  async function addFiles(files: File[]) {
    if (!files.length || busy || active.current || notes || review || receipt) return
    const controller = new AbortController()
    active.current = controller
    lock(true)
    warn('')
    try {
      const content = await readNotes(files)
      if (controller.signal.aborted) return
      const combined = paste.trim() ? paste.trimEnd() + '\n' + content : content
      if (splitNotes(combined).length > 240)
        throw Error('Choose fewer files. You can review 240 notes at a time.')
      write(combined)
    } catch (e) {
      if (!controller.signal.aborted) warn(e instanceof Error ? e.message : 'Could not read these notes.')
    } finally {
      active.current = null
      if (!controller.signal.aborted) lock(false)
    }
  }
  function nextBatch() {
    if (busy || !queue.length) return
    if (review) revise()
    finish(undefined)
    edit(queue[0])
    queueBatches(queue.slice(1))
    flag(undefined)
    warn('')
  }
  function revise() {
    if (active.current || !token.current) return
    void request(endpoint, { action: 'discard', token: token.current }, csrf).catch(() => {})
    token.current = null
    preview(undefined)
    warn('')
  }
  async function submit() {
    if (active.current || issue || receipt || (review && (!newNotes || review.token !== token.current)))
      return
    const controller = new AbortController()
    active.current = controller
    lock(true)
    warn('')
    try {
      if (!review) {
        const result = await request<Review>(
          endpoint,
          { action: 'review', source, threadIds: targets, notes: selected },
          csrf,
          controller.signal,
        )
        if (controller.signal.aborted) return
        token.current = result.token
        flag(undefined)
        preview(result)
      } else {
        // Consume the approval once. Never repeat it after a lost response.
        token.current = null
        const result = await request<Receipt>(
          endpoint,
          { action: 'approve', token: review.token, approved: true },
          csrf,
          controller.signal,
        )
        if (controller.signal.aborted) return
        finish(result)
        preview(undefined)
        edit(undefined)
        try {
          await refresh()
        } catch {
          if (!controller.signal.aborted) warn('Reopen the chat to refresh its history.')
        }
      }
    } catch (e) {
      if (controller.signal.aborted) return
      preview(undefined)
      const message = failure(e)
      const numbered = !review && message.match(/^Note (\d+) (.+)$/)
      const row = numbered && notes?.filter((note) => note.included)[Number(numbered[1]) - 1]
      if (numbered && row) flag({ key: row.key, reason: numbered[2] })
      else warn(review ? message + ' Check your chats before reviewing again.' : message)
    } finally {
      active.current = null
      if (!controller.signal.aborted) lock(false)
    }
  }

  return (
    <Panel title="Import memory" description={step} close={close} locked={busy}>
      <div
        className="mi-panel"
        ref={panel}
        tabIndex={-1}
        onDragOver={(e) => {
          if (!e.dataTransfer.types.includes('Files')) return
          e.preventDefault()
          e.stopPropagation()
          const allowed = !busy && !notes && !receipt
          e.dataTransfer.dropEffect = allowed ? 'copy' : 'none'
          drag(allowed)
        }}
        onDragLeave={(e) => {
          if (!(e.relatedTarget instanceof Node) || !e.currentTarget.contains(e.relatedTarget)) drag(false)
        }}
        onDrop={(e) => {
          drag(false)
          if (!e.dataTransfer.files.length && !e.dataTransfer.types.includes('Files')) return
          e.preventDefault()
          e.stopPropagation()
          void addFiles(Array.from(e.dataTransfer.files))
        }}
      >
        {alert && <p role="alert">{alert}</p>}
        {batchCount > 1 && (
          <p className="rp-detail">
            Batch {batchNumber} of {batchCount} · Review each batch separately.
          </p>
        )}
        {receipt ? (
          <>
            <div className="mi-receipt" role="status">
              <CircleCheck size={24} />
              <strong>Added to chat history</strong>
              <p>
                {receipt.added} added · {receipt.skipped} skipped
              </p>
              {!!receipt.saved && <p>{receipt.saved} confirmed in connected memory</p>}
            </div>
            {!!receipt.unconfirmed && (
              <p role="alert">
                Could not confirm {receipt.unconfirmed} connected memory{' '}
                {receipt.unconfirmed === 1 ? 'save' : 'saves'}. Check the connected service before trying
                again.
              </p>
            )}
            <p className="rp-detail">
              Open Chat memory in each conversation to review or exclude imported notes.
            </p>
            <div className="mi-actions">
              <button className={queue.length ? 'pill' : 'pill primary'} onClick={close} disabled={busy}>
                {queue.length ? 'Finish early' : 'Done'}
              </button>
              {!!queue.length && (
                <button className="pill primary" onClick={nextBatch} disabled={busy}>
                  Next batch <ArrowRight size={15} />
                </button>
              )}
            </div>
          </>
        ) : review ? (
          <>
            <section>
              <h3>Direct chats</h3>
              <div className="mi-list">
                {review.targets.map((target) => (
                  <div className="mi-item" key={target.threadId}>
                    <strong>
                      <bdi>{target.name}</bdi>
                    </strong>
                    <span className="rp-detail">
                      {target.added} new · {target.skipped} skipped ·{' '}
                      {target.linked ? 'Connected memory' : 'Chat history only'}
                    </span>
                    <span className="rp-detail">
                      Future models · {target.models.map((model) => names[model]).join(', ')}
                    </span>
                  </div>
                ))}
              </div>
              {review.targets.some((target) => target.skipped > 0) && (
                <p className="rp-note">
                  Previously imported notes stay as they are, including excluded copies.
                </p>
              )}
            </section>
            <section>
              <h3>
                {sources[source]} · {selected.length} {selected.length === 1 ? 'note' : 'notes'}
              </h3>
              <div className="mi-list">
                {selected.map((row, index) => (
                  <div className="mi-item" key={index}>
                    <span className="rp-detail">{categories[row.kind]}</span>
                    <p dir="auto">{row.text}</p>
                  </div>
                ))}
              </div>
            </section>
            <p className="rp-detail">
              {newNotes
                ? 'Each new note becomes a message in the selected chats. No model runs now. Future replies can use these notes.'
                : 'All selected notes were already imported.'}
              {connected && ' Linked chats also send new notes to connected memory.'}
            </p>
            <div className="mi-actions">
              <button className="pill" disabled={busy} onClick={revise}>
                Edit details
              </button>
              {!newNotes && queue.length ? (
                <button className="pill primary" onClick={nextBatch} disabled={busy}>
                  Next batch <ArrowRight size={15} />
                </button>
              ) : (
                <button className="pill primary" disabled={busy || !newNotes} onClick={() => void submit()}>
                  {busy ? 'Adding…' : 'Add to memory'}
                </button>
              )}
            </div>
          </>
        ) : notes ? (
          <>
            <section>
              <div className="mi-actions">
                <h3>
                  {sources[source]} · {selected.length} of {notes.length} selected
                </h3>
                {notes.length > 1 && (
                  <button
                    className="mi-add"
                    disabled={busy}
                    onClick={() => edit(notes.map((row) => ({ ...row, included: !selected.length })))}
                  >
                    {selected.length ? 'Deselect all' : 'Select all'}
                  </button>
                )}
              </div>
              <div className="mi-notes">
                {notes.map((row, index) => {
                  const num = index + 1
                  const repeat = repeats.get(row.key)
                  const problem =
                    row.included &&
                    (noteError(row.text.trim()) ||
                      (repeat ? 'Same as note ' + repeat + '. Edit or deselect one.' : '') ||
                      (flagged?.key === row.key
                        ? flagged.reason[0].toUpperCase() + flagged.reason.slice(1)
                        : ''))
                  const hint = 'mi-problem-' + row.key
                  return (
                    <div className="mi-note" key={row.key}>
                      <div className="mi-options">
                        <label>
                          <input
                            type="checkbox"
                            aria-label={'Include note ' + num}
                            disabled={busy}
                            checked={row.included}
                            onChange={(e) => change(row.key, { included: e.target.checked })}
                          />
                          {num}
                        </label>
                        <select
                          aria-label={'Category ' + num}
                          className="rp-input"
                          disabled={busy}
                          value={row.kind}
                          onChange={(e) => change(row.key, { kind: e.target.value as Kind })}
                        >
                          {Object.entries(categories).map(([id, label]) => (
                            <option key={id} value={id}>
                              {label}
                            </option>
                          ))}
                        </select>
                        <button
                          className="icon"
                          aria-label={'Delete note ' + num}
                          disabled={busy}
                          onClick={() => edit(notes.filter((n) => n.key !== row.key))}
                        >
                          <Trash2 size={16} />
                        </button>
                      </div>
                      <textarea
                        {...inputs}
                        rows={2}
                        className="rp-input"
                        aria-label={'Note ' + num}
                        disabled={busy}
                        value={row.text}
                        aria-invalid={!!problem}
                        aria-describedby={problem ? hint : undefined}
                        onChange={(e) => change(row.key, { text: e.target.value })}
                      />
                      {problem && <small id={hint}>{problem}</small>}
                    </div>
                  )
                })}
              </div>
              {notes.length < 24 && (
                <button
                  className="mi-add"
                  disabled={busy}
                  onClick={() => edit([...notes, parse('', serial.current++)])}
                >
                  <Plus size={16} /> Add a note
                </button>
              )}
            </section>
            <section>
              <h3>Choose bots · {targets.length} selected</h3>
              <div className="mi-list">
                {state.bots.map((bot) => {
                  const id = direct.get(bot.id)
                  if (!id) return null
                  const chosen = targets.includes(id)
                  return (
                    <label className="mi-bot" key={id}>
                      <Avatar bot={bot} size={30} />
                      <bdi>{bot.name}</bdi>
                      <input
                        type="checkbox"
                        aria-label={bot.name}
                        disabled={busy || (!chosen && targets.length >= 8)}
                        checked={chosen}
                        onChange={() =>
                          choose(chosen ? targets.filter((item) => item !== id) : [...targets, id])
                        }
                      />
                    </label>
                  )
                })}
              </div>
              {!direct.size && <p className="rp-note">Create a bot before importing notes.</p>}
              {direct.size > 8 && <p className="rp-note">Choose up to eight bots per import.</p>}
            </section>
            <p className="rp-detail" role="status">
              {issue ||
                'Review sends selected notes to your private host for a duplicate check. You decide whether to save them next.'}
            </p>
            <div className="mi-actions">
              <button className="pill" disabled={busy} onClick={close}>
                Cancel
              </button>
              {queue.length && !selected.length ? (
                <button className="pill primary" disabled={busy} onClick={nextBatch}>
                  Skip batch <ArrowRight size={15} />
                </button>
              ) : (
                <button className="pill primary" disabled={busy || !!issue} onClick={() => void submit()}>
                  {busy ? 'Checking…' : 'Review import'} <ArrowRight size={15} />
                </button>
              )}
            </div>
          </>
        ) : (
          <>
            <label>
              <span className="rp-label">Source</span>
              <select
                className="rp-input"
                aria-label="Source"
                value={source}
                disabled={busy}
                onChange={(e) => select(e.target.value as Source)}
              >
                {Object.entries(sources).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <div className="mi-prompt">
              <p>
                {source === 'Mine'
                  ? 'Paste your own notes below, or ask another assistant'
                  : 'Ask ' + (source === 'Other' ? 'your other assistant' : source)}{' '}
                for a short list of facts and preferences.
              </p>
              <button className="pill" onClick={() => void copyPrompt()}>
                {copied === 'copied' ? (
                  <>
                    <Check size={16} /> Copied
                  </>
                ) : (
                  <>
                    <Copy size={15} /> Copy prompt
                  </>
                )}
              </button>
              {copied === 'manual' && (
                <label>
                  <span className="rp-label">Copy this prompt manually</span>
                  <textarea
                    className="rp-input"
                    readOnly
                    rows={5}
                    value={prompt}
                    onFocus={(e) => e.target.select()}
                  />
                </label>
              )}
            </div>
            <div className={'mi-file' + (dragging ? ' mi-dragging' : '')}>
              <input
                ref={picker}
                type="file"
                hidden
                multiple
                accept=".txt,.md,text/plain,text/markdown"
                onChange={(e) => {
                  const files = Array.from(e.target.files ?? [])
                  e.target.value = ''
                  void addFiles(files)
                }}
              />
              <button className="pill" disabled={busy} onClick={() => picker.current?.click()}>
                <FilePlus2 size={16} /> {busy ? 'Reading…' : 'Add files'}
              </button>
              <span className="rp-detail">
                {dragging ? 'Drop to append notes' : 'Or drop .txt or .md files here'}
              </span>
            </div>
            <label>
              <span className="rp-label">Paste notes</span>
              <textarea
                {...inputs}
                className="rp-input"
                aria-label="Paste notes"
                rows={5}
                placeholder={'I work in Pacific time.\nI prefer short updates.'}
                value={paste}
                disabled={busy}
                onChange={(e) => {
                  write(e.target.value)
                  if (error) warn('')
                }}
              />
              <span className="rp-note">
                {lines.length} / 240 lines · One note per line
                {groups.length > 1 && ' · ' + groups.length + ' review batches'}
              </span>
            </label>
            {lines.length > 240 && <p role="alert">Choose up to 240 lines for this import.</p>}
            <div className="mi-help rp-detail">
              <LockKeyhole size={15} />
              Remove anything you don’t want a bot to use. Editing stays on this device until review.
            </div>
            <div className="mi-actions">
              <button className="pill" disabled={busy} onClick={close}>
                Cancel
              </button>
              <button
                className="pill primary"
                disabled={busy || !ready}
                onClick={() => {
                  warn('')
                  edit(groups[0])
                  countBatches(groups.length)
                  queueBatches(groups.slice(1))
                  write('')
                }}
              >
                Edit notes <ArrowRight size={15} />
              </button>
            </div>
          </>
        )}
      </div>
    </Panel>
  )
}
