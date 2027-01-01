import {
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react'
import { Dialog } from '@base-ui/react/dialog'
import {
  ArrowDown,
  ArrowUp,
  Bold,
  Copy,
  Download,
  FilePenLine,
  Heading2,
  Italic,
  List,
  Paperclip,
  Redo2,
  Save,
  Search,
  Undo2,
  X,
} from 'lucide-react'
import { Answer } from './answer'
import { Panel } from './panels'
import { type Message, failure } from './client'
import { type DocumentMeta, type DocumentRecord, documentsAPI, documentKey } from './documents-client'
import { plainText, styleText, type Revision } from './writing-tools'
import './writing-canvas.css'

export type CanvasProps = {
  message: Pick<Message, 'id' | 'threadId' | 'text'>
  source?: DocumentRecord
  csrf: string
  close: () => void
  attach: (file: File) => boolean
  canAttach: boolean
  insert?: (text: string) => boolean
  recovery: Map<string, Draft>
}
type Draft = { name: string; text: string }
const limit = 64000
function cleanName(name: string) {
  const safe = name
    .normalize('NFC')
    .replace(/[^\p{L}\p{N} _-]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  return Array.from(safe).slice(0, 54).join('').trim() || 'Canvas'
}
function withSelection(text: string, field: HTMLTextAreaElement | null): Revision {
  return { text, start: field?.selectionStart || 0, end: field?.selectionEnd || 0 }
}

// Keep all document content literal. Control words, groups, fields, objects,
// hyperlinks and remote images can never be introduced by the source text.
function richText(text: string) {
  const content = plainText(text).replace(/[^ -~]|[{}\\]/g, (c) => {
    if (c === '\n') return '\\par\n'
    if (c === '\t') return '\\tab '
    const n = c.charCodeAt(0)
    return '\\u' + (n >= 32768 ? n - 65536 : n) + '?'
  })
  return '{\\rtf1\\ansi\\uc1{\\fonttbl{\\f0 Helvetica;}}\\f0\\fs24 ' + content + '}'
}

type Edition = Pick<DocumentMeta, 'id' | 'revision'> & { currentRevision: number }
export function SaveDocument({
  name,
  text,
  threadId,
  csrf,
  edition,
  close,
  done,
}: Draft & {
  threadId: string
  csrf: string
  edition?: Edition
  close: () => void
  done: (saved: DocumentMeta) => void
}) {
  const [title, rename] = useState(name)
  const [error, report] = useState('')
  const [busy, wait] = useState(false)
  const [conflict, stale] = useState(false)
  const pending = useRef<{ identity: string; id: string } | null>(null)
  const historical = edition && edition.revision !== edition.currentRevision
  const full = edition && edition.currentRevision >= 100
  const valid = title.trim().length > 0 && title.trim().length <= 80 && !busy && !!text.trim()
  async function save(copy: boolean) {
    if (!valid) return
    const id = copy ? null : (edition?.id ?? null)
    const expected = copy ? 0 : (edition?.currentRevision ?? 0)
    const identity = JSON.stringify([id, expected, title.trim()])
    if (pending.current?.identity !== identity) pending.current = { identity, id: crypto.randomUUID() }
    wait(true)
    report('')
    try {
      const result = await documentsAPI<{ document: DocumentMeta }>(csrf, threadId, {
        action: 'save',
        id,
        expected,
        name: title.trim(),
        text,
        requestId: pending.current.id,
      })
      done(result.document)
    } catch (e) {
      const reason = failure(e)
      if (reason.includes('Another version was saved')) stale(true)
      report(
        e instanceof TypeError ||
          (e instanceof Error && (e.name === 'TimeoutError' || e.name === 'SyntaxError'))
          ? 'No confirmation received. Retry with the same name here, or check Documents.'
          : reason,
      )
      wait(false)
    }
  }
  return (
    <Panel
      title="Save document"
      close={close}
      locked={busy}
      description="Save privately on the RGOS host. Reopen from Documents in this chat."
    >
      <div className="rp-form">
        <label>
          <span className="rp-label">Name</span>
          <input
            className="rp-input"
            value={title}
            maxLength={80}
            disabled={busy}
            placeholder="Untitled"
            onChange={(e) => rename(e.target.value)}
          />
        </label>
        <p className="rp-detail">
          {full
            ? 'This document has reached 100 versions. Save a new copy to continue.'
            : historical
              ? 'This draft started from version ' +
                edition.revision +
                '. Saving it as a new version keeps the full history.'
              : edition
                ? 'Keep version ' + edition.revision + ' and add this edit to its history.'
                : 'This creates a separate document. Your chat messages stay unchanged.'}
        </p>
        {error && <p role="alert">{error}</p>}
        <div className="wc-choices wc-save-options">
          {edition && (
            <button
              className={'pill' + (conflict || full ? ' primary' : '')}
              type="button"
              disabled={!valid}
              onClick={() => save(true)}
            >
              Save a copy
            </button>
          )}
          {!full && !conflict && (
            <button className="pill primary" type="button" disabled={!valid} onClick={() => save(false)}>
              {edition ? 'Save version ' + (edition.currentRevision + 1) : 'Save document'}
            </button>
          )}
        </div>
      </div>
    </Panel>
  )
}

export default function WritingCanvas({
  message,
  source,
  csrf,
  close,
  attach,
  canAttach,
  insert,
  recovery,
}: CanvasProps) {
  const scratch = message.id === documentKey(message.threadId)
  const [key, setEditorKey] = useState(source || scratch ? message.id : message.threadId + '.' + message.id)
  const [edition, bind] = useState<Edition | undefined>(
    () =>
      source && {
        id: source.document.id,
        revision: source.document.revision,
        currentRevision: source.currentRevision,
      },
  )
  const [saving, save] = useState(false)
  const [original, baseline] = useState<Draft>(() => ({
    name: source?.document.name ?? (scratch ? '' : cleanName(message.text.trim().split('\n')[0])),
    text: message.text.replace(/\r\n?/g, '\n'),
  }))
  const [saved, store] = useState(() => recovery.get(key))
  const base = saved || original
  const [text, write] = useState(base.text)
  const [name, rename] = useState(base.name)
  const [preview, show] = useState(false)
  const [finding, find] = useState(false)
  const [query, search] = useState('')
  const [replacement, fill] = useState('')
  const [index, pick] = useState(0)
  const [exiting, ask] = useState(false)
  const [notice, note] = useState('')
  const [error, warn] = useState('')
  const [selection, queueSelection] = useState<{ start: number; end: number }>()
  const [past, remember] = useState<Revision[]>([])
  const [future, restore] = useState<Revision[]>([])
  const prior = useRef<Revision | undefined>(undefined)
  const typing = useRef({ at: 0, end: -1 })
  const area = useRef<HTMLTextAreaElement>(null)
  const pane = useRef<HTMLDivElement>(null)
  const highlight = useRef<HTMLDivElement>(null)
  const popup = useRef<HTMLDivElement>(null)
  const findField = useRef<HTMLInputElement>(null)
  const formatted = useDeferredValue(text)
  const dirty = name !== base.name || text !== base.text
  const empty = !text.trim()
  const wordCount = useMemo(
    () => formatted.match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu)?.length || 0,
    [formatted],
  )
  const hits = useMemo(() => {
    if (!query || !finding) return []
    const positions: number[] = []
    const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    for (const match of text.matchAll(new RegExp(escaped, 'giu'))) positions.push(match.index)
    return positions
  }, [finding, query, text])
  const active = hits.length ? index % hits.length : 0
  function select(start: number, end = start) {
    show(false)
    queueSelection({ start, end })
  }
  useLayoutEffect(() => {
    if (!selection || !area.current) return
    area.current.focus({ preventScroll: true })
    area.current.setSelectionRange(selection.start, selection.end)
  }, [selection])
  function change(next: string, before = withSelection(text, area.current), consecutive = false) {
    if (next === text) return
    if (next.length > limit || next.includes('\0')) {
      warn('Keep the canvas within 64,000 characters of plain text.')
      return
    }
    if (!consecutive) remember([...past.slice(-59), before])
    typing.current.end = -1
    restore([])
    write(next)
    warn('')
    note('')
  }
  function type(next: string, kind: string) {
    const before = prior.current?.text === text ? prior.current : withSelection(text, area.current)
    prior.current = undefined
    const time = performance.now()
    const insert = kind === 'insertText' && next.length === text.length + 1
    const merge =
      insert &&
      before.start === before.end &&
      typing.current.end === before.start &&
      time - typing.current.at < 700
    change(next, before, merge)
    if (insert) typing.current = { at: time, end: area.current?.selectionEnd ?? -1 }
  }
  function undo(redo = false) {
    const next = (redo ? future : past).at(-1)
    if (!next) return
    const current = withSelection(text, area.current)
    remember(redo ? [...past, current] : past.slice(0, -1))
    restore(redo ? future.slice(0, -1) : [...future, current])
    typing.current.end = -1
    write(next.text)
    select(next.start, next.end)
    warn('')
    note('')
  }
  function format(left: string, right = '') {
    const next = styleText(withSelection(text, area.current), left, right)
    change(next.text)
    if (next.text.length <= limit) select(next.start, next.end)
  }
  function toggleFind() {
    if (finding) {
      find(false)
      if (hits[active] !== undefined) select(hits[active], hits[active] + query.length)
      else select(area.current?.selectionStart ?? 0)
    } else {
      const { start, end } = withSelection(text, area.current)
      const seed = text.slice(start, end)
      if (seed && seed.length <= 255 && !seed.includes('\n')) search(seed)
      show(false)
      pick(0)
      find(true)
    }
  }
  useLayoutEffect(() => {
    if (finding) {
      findField.current?.focus()
      findField.current?.select()
    }
  }, [finding])
  const match = hits[active]
  function follow(field: HTMLTextAreaElement) {
    if (highlight.current) highlight.current.scrollTop = field.scrollTop
    const paper = pane.current
    if (paper && !preview)
      paper.scrollTop =
        (field.scrollTop / Math.max(1, field.scrollHeight - field.clientHeight)) *
        (paper.scrollHeight - paper.clientHeight)
  }
  useLayoutEffect(() => {
    const field = area.current
    const mark = highlight.current?.querySelector('mark')
    if (field && mark) {
      field.scrollTop = Math.max(0, mark.offsetTop - field.clientHeight / 2)
      if (highlight.current) highlight.current.scrollTop = field.scrollTop
    }
  }, [match, query, text])
  function replace(all: boolean) {
    if (!hits.length) return
    const count = all ? hits.length : 1
    if (text.length + (replacement.length - query.length) * count > limit) {
      warn('This replacement would exceed 64,000 characters.')
      return
    }
    let next = '',
      last = 0
    for (const at of all ? hits : [hits[active]]) {
      next += text.slice(last, at) + replacement
      last = at + query.length
    }
    change(next + text.slice(last))
    const extra = replacement.toLowerCase().split(query.toLowerCase()).length - 1
    pick(all ? 0 : active + extra)
    note(count === 1 ? '1 replacement' : count.toLocaleString() + ' replacements')
  }
  function leave() {
    if (saving) return
    if (exiting) ask(false)
    else if (finding) toggleFind()
    else if (dirty) ask(true)
    else close()
  }
  // Workspace owns this map. Switching chats can unmount the editor, so keep
  // the latest buffer in memory only. Sign-out and refresh release all copies.
  useLayoutEffect(() => {
    if (name === original.name && text === original.text) recovery.delete(key)
    else recovery.set(key, { text, name })
  }, [recovery, key, text, name, original])
  function discard() {
    if (saved) recovery.set(key, saved)
    else recovery.delete(key)
    close()
  }
  function keep() {
    store(recovery.get(key))
    note('Kept until refresh or sign-out')
    warn('')
    if (exiting) close()
  }
  function stored(document: DocumentMeta) {
    recovery.delete(key)
    setEditorKey(documentKey(message.threadId, document.id, document.revision))
    bind({ id: document.id, revision: document.revision, currentRevision: document.revision })
    baseline({ name: document.name, text })
    store(undefined)
    rename(document.name)
    note('Saved · Version ' + document.revision)
    warn('')
    save(false)
    if (exiting) close()
  }
  useEffect(() => {
    if (!dirty) return
    const guard = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = true
    }
    window.addEventListener('beforeunload', guard)
    return () => window.removeEventListener('beforeunload', guard)
  }, [dirty])
  function hotkeys(event: KeyboardEvent<HTMLDivElement>) {
    if (
      !event.currentTarget.contains(event.target as Node) ||
      event.nativeEvent.isComposing ||
      event.altKey ||
      (!event.metaKey && !event.ctrlKey)
    )
      return
    const key = event.key.toLowerCase()
    if (key === 'f') {
      event.preventDefault()
      if (finding) {
        findField.current?.focus()
        findField.current?.select()
      } else toggleFind()
    } else if (key === 's') {
      event.preventDefault()
      if (event.shiftKey) keep()
      else if (!empty) save(true)
    } else if (event.target === area.current) {
      if (key === 'z' || key === 'y') {
        event.preventDefault()
        undo(key === 'y' || event.shiftKey)
      }
      if (key === 'b' || key === 'i') {
        event.preventDefault()
        const mark = key === 'b' ? '**' : '*'
        format(mark, mark)
      }
    }
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(text)
      note('Markdown copied')
      warn('')
    } catch {
      select(0, text.length)
      warn('Clipboard unavailable. Copy the selected text manually.')
    }
  }
  function file(md: boolean) {
    return new File([md ? text : plainText(text)], cleanName(name) + (md ? '.md' : '.txt'), {
      type: md ? 'text/markdown' : 'text/plain',
    })
  }
  function download(md: boolean | 'rtf') {
    const source =
      md === 'rtf'
        ? new File([richText(text)], cleanName(name) + '.rtf', { type: 'application/rtf' })
        : file(md)
    const anchor = document.createElement('a')
    anchor.href = URL.createObjectURL(source)
    anchor.download = source.name
    anchor.click()
    window.setTimeout(() => URL.revokeObjectURL(anchor.href), 10000)
  }
  function add(asText: boolean) {
    if (asText ? insert?.(text) : canAttach && attach(file(true))) close()
    else
      warn(
        asText
          ? 'There isn’t enough room in your draft. Attach a file instead.'
          : 'Finish sending or remove one attachment before adding another.',
      )
  }

  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open) leave()
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className="rp-backdrop" />
        <Dialog.Viewport className="rp-viewport wc-viewport">
          <Dialog.Popup
            ref={popup}
            initialFocus={() =>
              window.matchMedia('(pointer: coarse)').matches ? popup.current : area.current
            }
            className="rp-popup wc-dialog"
            onKeyDown={hotkeys}
            onDrop={(e) => {
              if (e.dataTransfer.files.length) {
                e.stopPropagation()
                e.preventDefault()
              }
            }}
          >
            <header className="wc-head">
              <FilePenLine size={20} />
              <Dialog.Title className="wc-title">Writing canvas</Dialog.Title>
              <input
                aria-label="Document name"
                value={name}
                maxLength={80}
                onChange={(e) => {
                  rename(e.target.value)
                  note('')
                }}
                placeholder="Untitled"
              />
              <button
                className="icon"
                title="Undo"
                aria-label="Undo"
                aria-keyshortcuts="Meta+Z Control+Z"
                disabled={!past.length}
                onClick={() => undo()}
              >
                <Undo2 size={17} />
              </button>
              <button
                className="icon"
                title="Redo"
                aria-label="Redo"
                aria-keyshortcuts="Meta+Shift+Z Control+Shift+Z Control+Y"
                disabled={!future.length}
                onClick={() => undo(true)}
              >
                <Redo2 size={17} />
              </button>
              <button
                className="pill wc-host-save"
                aria-label="Save document"
                aria-keyshortcuts="Meta+S Control+S"
                title="Save in Documents"
                disabled={empty}
                onClick={() => save(true)}
              >
                <Save size={15} /> Save
              </button>
              <button
                className="icon"
                aria-label="Close canvas"
                onClick={() => (dirty ? ask(true) : close())}
              >
                <X size={18} />
              </button>
            </header>
            <div className="wc-tools">
              <button
                className="icon"
                title="Find and replace"
                aria-label="Find and replace"
                aria-keyshortcuts="Meta+F Control+F"
                aria-pressed={finding}
                onClick={toggleFind}
              >
                <Search size={17} />
              </button>
              <span className="wc-rule" />
              <button className="icon" title="Bold" aria-label="Bold" onClick={() => format('**', '**')}>
                <Bold size={16} />
              </button>
              <button className="icon" title="Italic" aria-label="Italic" onClick={() => format('*', '*')}>
                <Italic size={16} />
              </button>
              <button className="icon" title="Heading" aria-label="Heading" onClick={() => format('## ')}>
                <Heading2 size={18} />
              </button>
              <button
                className="icon"
                title="Bullet list"
                aria-label="Bullet list"
                onClick={() => format('- ')}
              >
                <List size={17} />
              </button>
              <div className="wc-switch" role="group" aria-label="Canvas view">
                <button aria-pressed={!preview} onClick={() => show(false)}>
                  Write
                </button>
                <button
                  aria-pressed={preview}
                  onClick={() => {
                    find(false)
                    show(true)
                  }}
                >
                  Preview
                </button>
              </div>
            </div>
            {finding && (
              <div className="wc-find">
                <input
                  ref={findField}
                  aria-label="Find"
                  placeholder="Find"
                  maxLength={255}
                  value={query}
                  onChange={(e) => {
                    pick(0)
                    search(e.target.value)
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && hits.length && !e.nativeEvent.isComposing)
                      pick((active + (e.shiftKey ? -1 : 1) + hits.length) % hits.length)
                  }}
                />
                <span role="status">
                  {hits.length ? active + 1 : 0} / {hits.length}
                </span>
                <button
                  className="icon"
                  aria-label="Previous match"
                  disabled={!hits.length}
                  onClick={() => pick((active + hits.length - 1) % hits.length)}
                >
                  <ArrowUp size={16} />
                </button>
                <button
                  className="icon"
                  aria-label="Next match"
                  disabled={!hits.length}
                  onClick={() => pick((active + 1) % hits.length)}
                >
                  <ArrowDown size={16} />
                </button>
                <input
                  aria-label="Replace with"
                  placeholder="Replace with"
                  maxLength={500}
                  value={replacement}
                  onChange={(e) => fill(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.nativeEvent.isComposing) replace(false)
                  }}
                />
                <button className="pill" disabled={!hits.length} onClick={() => replace(false)}>
                  Replace
                </button>
                <button className="pill" disabled={!hits.length} onClick={() => replace(true)}>
                  Replace all
                </button>
                <button className="icon" aria-label="Close find" onClick={toggleFind}>
                  <X size={17} />
                </button>
              </div>
            )}
            <div className="wc-pages" data-preview={preview}>
              <div className="wc-source">
                <h3>Markdown</h3>
                <div className="wc-input">
                  {match !== undefined && (
                    <div ref={highlight} aria-hidden="true" className="wc-highlight">
                      {text.slice(0, match)}
                      <mark>{text.slice(match, match + query.length)}</mark>
                      {text.slice(match + query.length)}
                    </div>
                  )}
                  <textarea
                    ref={area}
                    aria-label="Markdown editor"
                    value={text}
                    spellCheck={false}
                    autoComplete="off"
                    placeholder="Write in Markdown…"
                    onBeforeInput={() => {
                      prior.current = withSelection(text, area.current)
                    }}
                    onChange={(e) => type(e.target.value, (e.nativeEvent as InputEvent).inputType)}
                    onScroll={(e) => follow(e.currentTarget)}
                  />
                </div>
              </div>
              <div className="wc-preview">
                <h3>Preview</h3>
                <div
                  ref={pane}
                  className="wc-paper"
                  tabIndex={0}
                  role="region"
                  aria-label="Formatted preview"
                >
                  <Answer text={formatted} />
                </div>
              </div>
            </div>
            {(error || !canAttach) && (
              <p className="wc-alert" role="alert">
                {error || 'Finish sending or remove a draft attachment to add a file.'}
              </p>
            )}
            <div className="wc-count">
              <span role="status">
                {notice ||
                  (dirty
                    ? 'Unsaved edits'
                    : saved
                      ? 'Kept until refresh or sign-out'
                      : edition
                        ? 'Version ' +
                          edition.revision +
                          (edition.revision !== edition.currentRevision ? ' · Earlier version' : '')
                        : scratch
                          ? 'New document'
                          : 'Original unchanged')}
              </span>
              <span>
                {wordCount.toLocaleString()} {wordCount === 1 ? 'word' : 'words'}
              </span>
            </div>
            <footer>
              <div className="wc-files">
                <button
                  className="pill"
                  aria-label="Copy Markdown"
                  title="Copy Markdown"
                  disabled={empty}
                  onClick={copy}
                >
                  <Copy size={15} />
                  Copy
                </button>
                <button
                  className="pill"
                  aria-label="Download Markdown"
                  disabled={empty}
                  onClick={() => download(true)}
                >
                  <Download size={15} />
                  Markdown
                </button>
                <button
                  className="pill"
                  aria-label="Download text"
                  disabled={empty}
                  onClick={() => download(false)}
                >
                  <Download size={15} />
                  Text
                </button>
                <button
                  className="pill"
                  aria-label="Download RTF"
                  disabled={empty}
                  onClick={() => download('rtf')}
                >
                  <Download size={15} /> RTF
                </button>
              </div>
              <div className="wc-draft">
                {insert && (
                  <button
                    className="pill wc-append"
                    title="Append Markdown to the unsent draft"
                    disabled={empty}
                    onClick={() => add(true)}
                  >
                    Append text
                  </button>
                )}
                <button className="pill primary" disabled={empty || !canAttach} onClick={() => add(false)}>
                  <Paperclip size={15} />
                  Attach to draft
                </button>
              </div>
            </footer>
            {saving && (
              <SaveDocument
                name={name}
                text={text}
                threadId={message.threadId}
                csrf={csrf}
                edition={edition}
                close={() => save(false)}
                done={stored}
              />
            )}
            {exiting && !saving && (
              <Panel title="Keep your edits?" close={() => ask(false)}>
                <p>Keep in tab lasts until you refresh or sign out. Save in Documents to reopen later.</p>
                <div className="wc-choices">
                  <button className="pill" onClick={() => ask(false)}>
                    Keep editing
                  </button>
                  <button className="pill danger" onClick={discard}>
                    {saved ? 'Discard latest edits' : 'Discard edits'}
                  </button>
                  <button className="pill" aria-keyshortcuts="Meta+Shift+S Control+Shift+S" onClick={keep}>
                    Keep in tab
                  </button>
                  <button type="button" className="pill primary" disabled={empty} onClick={() => save(true)}>
                    Save document
                  </button>
                </div>
              </Panel>
            )}
          </Dialog.Popup>
        </Dialog.Viewport>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
