import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeft,
  AudioLines,
  CalendarDays,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Download,
  FileText,
  FolderOpen,
  Image as ImageIcon,
  MessageSquare,
  Search,
  Share,
  Video,
  X,
} from 'lucide-react'
import { type Attachment, type Snapshot, type Thread } from './client'
import { Overlay, Portrait } from './marks'
import { DeleteFile, fileSize, notBackedUp, useDeleted } from './media'
import { GalleryImage, type ImageControls } from './gallery-image'
import { ShareFile, supportsShare } from './share-file'
import './chat-files.css'

export { ShareFile }

type Props = {
  state: Snapshot
  thread: Thread
  close: () => void
  jump: (id: string) => void
  initial?: string
}

const pageSize = 12
const filters = ['All', 'Images', 'Video', 'Audio', 'Other'] as const
type Kind = (typeof filters)[number]
type Entry = { file: Attachment; kind: Exclude<Kind, 'All'>; at: number; day: number; message: string }
const icons = { Images: ImageIcon, Video, Audio: AudioLines, Other: FileText }
const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' })
const stamp = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })
const midnight = (at: number, offset = 0) => {
  const date = new Date(at)
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + offset).getTime()
}
const url = (file: Attachment) => '/api/attachments/' + file.id
const fold = (text: string) => text.normalize('NFC').toLowerCase()

// Only the host's recognized media types may be embedded. The file name is
// useful for searching and display, never for deciding what to preview.
function category(type: string): Entry['kind'] {
  if (/^image\/(png|jpeg|webp|gif)$/.test(type)) return 'Images'
  if (/^video\/(mp4|quicktime|webm)$/.test(type)) return 'Video'
  if (/^audio\/(wav|flac|ogg|mpeg|webm|mp4)$/.test(type)) return 'Audio'
  return 'Other'
}

function Size({ file }: { file: Attachment }) {
  const gone = useDeleted(file)
  return (
    <small>
      {gone ? 'Deleted' : fileSize(file.size) + (notBackedUp(file) ? ' · Not in backups' : '')}
    </small>
  )
}

function Tile({ entry, thumbnail }: { entry: Entry; thumbnail?: boolean }) {
  const { file, kind } = entry
  const Icon = icons[kind]
  const gone = useDeleted(file)
  const [broken, fail] = useState(false)
  const ext = /\.([a-z0-9]{1,7})$/i.exec(file.name)?.[1].toUpperCase()
  return (
    <span className="cf-tile" data-kind={kind} aria-hidden="true">
      <Icon size={28} />
      {ext && <span>{ext}</span>}
      {thumbnail &&
        !gone &&
        !broken &&
        kind === 'Images' &&
        file.type !== 'image/gif' &&
        file.size <= 2 * 1024 ** 2 && (
          <img
            src={url(file)}
            loading="lazy"
            alt=""
            decoding="async"
            fetchPriority="low"
            onError={() => fail(true)}
          />
        )}
    </span>
  )
}

// Render only a sliding window. Keeping stable IDs across moves lets the
// browser reuse adjacent thumbnails even when the originals are no-store.
function Filmstrip({
  matches,
  index,
  view,
}: {
  matches: Entry[]
  index: number
  view: (id: string) => void
}) {
  const first = Math.max(0, Math.min(index - 3, matches.length - 7))
  if (matches.length < 2) return null
  return (
    <div className="gallery-strip" role="group" aria-label="Nearby files">
      {matches.slice(first, first + 7).map((entry, i) => (
        <button
          key={entry.file.id}
          aria-label={'File ' + (first + i + 1) + ' · ' + entry.file.name}
          title={entry.file.name}
          aria-current={first + i === index ? 'true' : undefined}
          onClick={() => view(entry.file.id)}
        >
          <Tile entry={entry} thumbnail />
        </button>
      ))}
    </div>
  )
}

function Position({ index, count, go }: { index: number; count: number; go: (index: number) => void }) {
  const [editing, edit] = useState(false)
  const [value, change] = useState('')
  const trigger = useRef<HTMLButtonElement>(null)
  const input = useRef<HTMLInputElement>(null)
  useLayoutEffect(() => {
    if (editing) {
      input.current?.focus()
      input.current?.select()
    }
  }, [editing])
  const text = index + 1 + ' / ' + count
  if (count < 2) return <span>{text}</span>
  function finish() {
    edit(false)
    requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }))
  }
  return editing ? (
    <form
      className="gallery-seek"
      onSubmit={(e) => {
        e.preventDefault()
        if (Number(value) >= 1 && Number(value) <= count) {
          go(Number(value) - 1)
          finish()
        }
      }}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return
        e.stopPropagation()
        e.preventDefault()
        finish()
      }}
      onBlur={(e) => {
        // Tapping a button in Safari can send focus to the enclosing
        // dialog before its click fires. Keep the submit target mounted.
        const next = e.relatedTarget
        if (next && !e.currentTarget.contains(next) && next !== e.currentTarget.closest('dialog'))
          edit(false)
      }}
    >
      <input
        aria-label="File number"
        inputMode="numeric"
        pattern="[0-9]+"
        required
        value={value}
        onChange={(e) => change(e.target.value.replace(/\D/g, '').slice(0, String(count).length))}
        ref={input}
      />
      <button disabled={Number(value) < 1 || Number(value) > count}>Go</button>
    </form>
  ) : (
    <button
      className="gallery-number"
      aria-label={'Go to file number, ' + (index + 1) + ' of ' + count}
      title="Go to file number"
      ref={trigger}
      onClick={() => {
        change(String(index + 1))
        edit(true)
      }}
    >
      {text} <ChevronDown size={13} />
    </button>
  )
}

function FilePreview({ entry, jump, csrf }: Pick<Props, 'jump'> & { entry: Entry; csrf: string }) {
  const { file, kind, at } = entry
  const gone = useDeleted(file)
  const [failed, fail] = useState(false)
  const [expanded, expand] = useState(false)
  const [review, show] = useState(false)
  const [notice, inform] = useState('')
  const trigger = useRef<HTMLButtonElement>(null)
  const canShare = useMemo(() => supportsShare(file), [file])
  function finish(message = '') {
    show(false)
    inform(message)
    requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }))
  }
  const source = url(file)
  return (
    <>
      {(kind !== 'Images' || gone) && (
        <div className="cf-stage">
          {gone ? (
            <>
              <Tile entry={entry} />
              <p role="status">This file was deleted.</p>
            </>
          ) : failed || kind === 'Other' ? (
            <>
              <Tile entry={entry} />
              <p role="status">
                {failed
                  ? 'Preview unavailable. Try downloading the original.'
                  : 'Download to open this file.'}
              </p>
            </>
          ) : kind === 'Video' ? (
            <video
              src={source}
              controls
              playsInline
              preload="metadata"
              aria-label={file.name}
              onError={() => fail(true)}
            />
          ) : (
            <>
              <Tile entry={entry} />
              <audio
                src={source}
                controls
                preload="metadata"
                aria-label={file.name}
                onError={() => fail(true)}
              />
            </>
          )}
        </div>
      )}
      <div className="cf-caption" aria-live="polite">
        {file.name.length > 42 ? (
          <button className="cf-name" aria-expanded={expanded} onClick={() => expand(!expanded)}>
            <span dir="auto">{file.name}</span>
            <ChevronDown size={18} />
          </button>
        ) : (
          <h3 dir="auto">{file.name}</h3>
        )}
        <p>
          {fileSize(file.size)} · <time dateTime={new Date(at).toISOString()}>{stamp.format(at)}</time>
        </p>
        {!gone && notBackedUp(file) && <p>Not in backups</p>}
      </div>
      <div className="cf-actions">
        <button className="pill" onClick={() => jump(entry.message)}>
          <MessageSquare size={15} />
          View message
        </button>
        {!gone && (
          <a className="pill" download={file.name} href={source + '?download=1'}>
            <Download size={15} />
            Download
          </a>
        )}
        {!gone && notBackedUp(file) && <DeleteFile file={file} csrf={csrf} />}
        {!gone && canShare && (
          <button
            ref={trigger}
            className="pill"
            onClick={() => {
              inform('')
              show(true)
            }}
          >
            <Share size={15} /> Share file
          </button>
        )}
      </div>
      {review && <ShareFile file={file} finish={finish} />}
      {notice && (
        <p className="cf-hint" role="status">
          {notice}
        </p>
      )}
    </>
  )
}

export default function ChatFiles({ state, thread, close, initial, jump }: Props) {
  const [query, search] = useState('')
  const [when, filter] = useState('')
  const [page, turn] = useState(0)
  const [current, view] = useState(initial || '')
  const [full, expand] = useState(false)
  const controls = useRef<ImageControls>(null)
  const preview = useRef<HTMLDivElement>(null)
  const back = useRef<HTMLButtonElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const restore = useRef('')
  const entries = useMemo(() => {
    const result: Entry[] = []
    for (let i = state.messages.length - 1; i >= 0; i--) {
      const message = state.messages[i]
      if (message.threadId !== thread.id || !message.attachments?.length) continue
      for (const file of message.attachments) {
        if (!/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/.test(file.id)) continue
        result.push({
          file,
          kind: category(file.type),
          message: message.id,
          at: message.createdAt,
          day: midnight(message.createdAt),
        })
      }
    }
    return result.sort((a, b) => b.at - a.at)
  }, [state.messages, thread.id])
  const [direct, inline] = useState(
    () => !!initial && entries.some((e) => e.file.id === initial && e.kind === 'Images'),
  )
  const [kind, choose] = useState<Kind>(direct ? 'Images' : 'All')
  const dates = useMemo(() => [...new Set(entries.map((e) => e.day))], [entries])
  const today = midnight(new Date().getTime())
  const first = when === 'week' ? midnight(today, -6) : when === 'month' ? midnight(today, -29) : undefined
  const term = fold(query.trim())
  const matches = entries.filter(
    (entry) =>
      (kind === 'All' || kind === entry.kind) &&
      (!when || (first != null ? entry.day >= first && entry.day <= today : entry.day === Number(when))) &&
      (!term || fold(entry.file.name).includes(term)),
  )
  const index = matches.findIndex((e) => e.file.id === current)
  const active = matches[index]
  const activeGone = useDeleted(active?.file ?? { id: '', name: '', type: '', size: 0 })
  const image = active?.kind === 'Images' && !activeGone
  const pages = Math.ceil(matches.length / pageSize)
  const position = Math.max(0, Math.min(pages - 1, page))
  const visible = matches.slice(position * pageSize, (position + 1) * pageSize)
  const total = matches.length.toLocaleString() + (matches.length === 1 ? ' file' : ' files')
  const dayTitle = (day: number) =>
    day === today ? 'Today' : day === midnight(today, -1) ? 'Yesterday' : dateFormat.format(day)
  function returnToList() {
    expand(false)
    inline(false)
    restore.current = current
    turn(Math.floor(index / pageSize))
    view('')
  }
  useLayoutEffect(() => {
    if (current) {
      if (preview.current) preview.current.scrollTop = 0
      if (back.current) {
        const shell = back.current.closest('.cf-shell')
        if (shell) shell.scrollTop = 0
        if (!shell?.contains(document.activeElement) || document.activeElement?.matches(':disabled'))
          back.current.focus({ preventScroll: true })
      }
    } else if (list.current) {
      const item =
        restore.current &&
        list.current.querySelector<HTMLButtonElement>('[data-file="' + restore.current + '"]')
      if (item) {
        item.focus({ preventScroll: true })
        item.scrollIntoView({ block: 'nearest' })
      } else {
        list.current.scrollTop = 0
        // In short landscape windows the whole dialog scrolls.
        if (list.current.parentElement) list.current.parentElement.scrollTop = 0
      }
      restore.current = ''
    }
  }, [current, position, query, when, kind])
  function reset() {
    search('')
    choose('All')
    filter('')
    turn(0)
  }
  function open(id: string) {
    if (matches.find((e) => e.file.id === id)?.kind !== 'Images') expand(false)
    view(id)
  }
  const go = (position: number) => {
    const next = matches[position]
    if (next) open(next.file.id)
  }
  const move = (offset: number) => go(index + offset)
  const dismiss = full ? () => expand(false) : !active || direct ? close : returnToList

  return (
    <Overlay label="Chat files" variant="chat-files" close={dismiss}>
      {active ? (
        <div
          className={'cf-shell' + (image ? ' gallery-shell' : '') + (full ? ' gallery-full' : '')}
          onKeyDown={(e) => {
            if (e.target instanceof Element && e.target.closest('.chat-file-share, .gallery-seek')) return
            if (e.altKey || e.ctrlKey || e.metaKey || e.target instanceof HTMLMediaElement) return
            if (controls.current?.key(e)) e.preventDefault()
            else if (e.key === 'Home' || e.key === 'End') {
              e.preventDefault()
              go(e.key === 'Home' ? 0 : matches.length - 1)
            } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
              e.preventDefault()
              move(e.key === 'ArrowLeft' ? -1 : 1)
            }
          }}
        >
          <header className="cf-top">
            <button className="icon" ref={back} aria-label="Back to files" onClick={returnToList}>
              <ArrowLeft size={19} />
            </button>
            <div className="cf-nav" aria-live="polite" aria-atomic="true">
              <button
                className="icon"
                aria-label="Previous file"
                disabled={!index}
                onClick={() => move(-1)}
              >
                <ChevronLeft size={18} />
              </button>
              <Position
                key={active.file.id + ':' + matches.length}
                index={index}
                count={matches.length}
                go={go}
              />
              <button
                className="icon"
                aria-label="Next file"
                disabled={index === matches.length - 1}
                onClick={() => move(1)}
              >
                <ChevronRight size={18} />
              </button>
            </div>
            <button className="icon" aria-label="Close chat files" onClick={close}>
              <X size={19} />
            </button>
          </header>
          <div className="cf-preview" ref={preview}>
            {image && (
              <GalleryImage
                key={active.file.id}
                controls={controls}
                name={active.file.name}
                source={url(active.file)}
                move={move}
                multiple={matches.length > 1}
                expanded={full}
                expand={() => expand(!full)}
              />
            )}
            {!full && (
              <>
                {image && <Filmstrip matches={matches} index={index} view={open} />}
                <FilePreview key={active.file.id} entry={active} jump={jump} csrf={state.csrf} />
              </>
            )}
          </div>
        </div>
      ) : (
        <div className="cf-shell">
          <header className="cf-top">
            <Portrait thread={thread} bots={state.bots} size={36} />
            <div className="cf-title">
              <h2>Chat files</h2>
              <p dir="auto">{thread.title}</p>
            </div>
            <button className="icon" aria-label="Close chat files" onClick={close}>
              <X size={19} />
            </button>
          </header>
          {entries.length > 0 && (
            <div className="cf-tools">
              <div className="cf-fields">
                <label>
                  <Search size={16} />
                  <input
                    type="search"
                    placeholder="Search"
                    aria-label="Search files"
                    autoComplete="off"
                    maxLength={255}
                    value={query}
                    onChange={(e) => {
                      search(e.target.value)
                      turn(0)
                    }}
                  />
                </label>
                <label className="cf-dates">
                  <CalendarDays size={16} />
                  <select
                    value={when}
                    aria-label="Filter by date"
                    onChange={(e) => {
                      filter(e.target.value)
                      turn(0)
                    }}
                  >
                    <option value="">All dates</option>
                    <option value="week">Past 7 days</option>
                    <option value="month">Past 30 days</option>
                    <optgroup label="Sent on">
                      {dates.map((day) => (
                        <option key={day} value={day}>
                          {dateFormat.format(day)}
                        </option>
                      ))}
                    </optgroup>
                  </select>
                  <ChevronDown size={14} />
                </label>
              </div>
              <div className="cf-kinds" role="group" aria-label="File type">
                {filters.map((tab) => (
                  <button
                    key={tab}
                    aria-pressed={kind === tab}
                    onClick={() => {
                      choose(tab)
                      turn(0)
                    }}
                  >
                    {tab}
                  </button>
                ))}
              </div>
            </div>
          )}
          <div className="cf-list" ref={list}>
            {visible.length ? (
              <div className="cf-grid">
                {visible.map((entry, i) => {
                  const { file, day } = entry
                  return (
                    <div className="cf-entry" key={file.id}>
                      {visible[i - 1]?.day !== day && <h3>{dayTitle(day)}</h3>}
                      <button data-file={file.id} title={file.name} onClick={() => view(file.id)}>
                        <Tile entry={entry} thumbnail />
                        <b dir="auto">{file.name}</b>
                        <Size file={file} />
                      </button>
                    </div>
                  )
                })}
              </div>
            ) : (
              <div className="cf-empty">
                <FolderOpen size={30} />
                {entries.length ? (
                  <>
                    <strong>No matching files</strong>
                    <button className="pill" onClick={reset}>
                      Clear filters
                    </button>
                  </>
                ) : (
                  <>
                    <strong>No files yet</strong>
                    <p>Files you send in this chat will appear here.</p>
                  </>
                )}
              </div>
            )}
          </div>
          {entries.length > 0 && (
            <footer className="cf-footer">
              <span role="status">{total}</span>
              {pages > 1 && (
                <div className="cf-nav">
                  <button
                    className="icon"
                    aria-label="Previous page"
                    disabled={!position}
                    onClick={() => turn(position - 1)}
                  >
                    <ChevronLeft size={18} />
                  </button>
                  <span>
                    {position + 1} / {pages}
                  </span>
                  <button
                    className="icon"
                    aria-label="Next page"
                    disabled={position + 1 === pages}
                    onClick={() => turn(position + 1)}
                  >
                    <ChevronRight size={18} />
                  </button>
                </div>
              )}
            </footer>
          )}
        </div>
      )}
    </Overlay>
  )
}
