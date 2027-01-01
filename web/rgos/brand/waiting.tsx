import type { ReactNode } from 'react'
import { File, RotateCw, Trash2 } from 'lucide-react'
import type { Draft } from '../chat'
import { matchesPending, type Message } from '../client'
import { fileSize, useBlobUrl, VideoProgress, type PendingFile } from '../media'
import { largeVideo } from '../attachment-limits'
import './waiting.css'

// A sent message shows in the chat at once. Until the server has it, it waits
// here as part of the draft, and the box is free for the next one. A draft with
// `next` is such a message, and `next` is what the box holds meanwhile.
export function inBox(draft: Draft): Draft
export function inBox(draft?: Draft): Draft | undefined
export function inBox(draft?: Draft) {
  if (draft?.next === undefined) return draft
  return { text: draft.next, target: draft.target, model: '' } satisfies Draft
}

// A bot at work: its character, which turns into three dots and back while
// nothing more is known. Everything is sized from --mark, so it also fits a
// larger or smaller place (waiting.css).
export function WorkingMark({ color, children }: { color: string; children: ReactNode }) {
  return (
    <span className="at-work" aria-hidden="true" style={{ color }}>
      <span className="at-work-face">{children}</span>
      <span className="at-work-dots">
        <i />
        <i />
        <i />
      </span>
    </span>
  )
}

export const waitingId = 'waiting'
/** The waiting message, for the same drawing as every other message. */
export function asMessage(threadId: string, draft: Draft): Message {
  return {
    id: waitingId,
    threadId,
    createdAt: draft.outgoing?.at ?? 0,
    status: waitingId as Message['status'],
    runId: '',
    botId: null,
    provider: null,
    context: draft.replyTo ? [draft.replyTo] : undefined,
    quoteRange: draft.quoteRange,
    text: draft.text.trim(),
  }
}
/** Its row can be here before the answer to sending it. */
export function hasArrived(all: Message[], draft: Draft) {
  const from = all.findIndex((m) => m.id === draft.after) + 1
  return all.slice(from).some((m) => !m.botId && matchesPending(m, draft))
}

function WaitingFile({ file }: { file: globalThis.File }) {
  const photo = /^image\/(png|jpeg|webp|gif)$/.test(file.type)
  const url = useBlobUrl(photo ? file : undefined)
  if (url)
    return (
      <div className="shared-file">
        <span className="shared-photo">
          <img src={url} alt={file.name} />
        </span>
      </div>
    )
  return (
    <div className="waiting-file">
      <File size={16} />
      <b>{file.name}</b>
      <small>{fileSize(file.size)}</small>
    </div>
  )
}
export function WaitingFiles({ files, uploaded }: { files: PendingFile[]; uploaded?: number }) {
  // A large batch is a count, never dozens of full pictures.
  const few = files.length <= 4 ? files : []
  const videos = files.filter(item => largeVideo(item.file))
  return (
    <div className="waiting-files">
      {few.map(({ key, file }) => (
        <WaitingFile key={key} file={file} />
      ))}
      {videos.map(({ file, key }) => <VideoProgress key={key} file={file} />)}
      {!videos.length && (!few.length || uploaded !== undefined) && (
        <small role={uploaded === undefined ? undefined : 'status'}>
          {uploaded === undefined
            ? files.length + ' files'
            : files.length === 1
              ? 'Sending file…'
              : 'Sending files… ' + uploaded + ' of ' + files.length}
        </small>
      )}
    </div>
  )
}
export function Unsent({ again, remove, busy }: { again: () => void; remove: () => void; busy: boolean }) {
  return (
    <div className="unsent">
      <span>Not sent</span>
      <button type="button" disabled={busy} onClick={again}>
        <RotateCw size={13} />
        Send again
      </button>
      <button type="button" disabled={busy} onClick={remove}>
        <Trash2 size={13} />
        Delete
      </button>
    </div>
  )
}
