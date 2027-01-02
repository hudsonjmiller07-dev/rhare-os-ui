// What a bot made: pictures large in the chat, documents as a card. One tap
// opens a picture or downloads a document. Save and Share are right there.
import { Suspense, useMemo, useRef, useState } from 'react'
import { Download, LoaderCircle, Share } from 'lucide-react'
import type { Attachment } from '../client'
import { DeleteFile, fileSize, notBackedUp, SharedFiles, useDeleted } from '../media'
import { lazyPanel } from '../panels'
import { original, supportsShare } from '../share-file'
import './bot-files.css'

const ShareDialog = lazyPanel('Share file', async () => {
  const { ShareFile } = await import('../chat-files')
  return { default: ({ file, close }: { file: Attachment; close: () => void }) => <ShareFile file={file} finish={close} /> }
})
const url = (file: Attachment) => '/api/attachments/' + file.id
const picture = ({ type }: Attachment) => /^image\/(png|jpeg|webp|gif)$/.test(type)

const kinds: [RegExp, string, string][] = [
  [/^pdf$/, 'PDF', 'pdf'],
  [/^docx?$/, 'Word', 'word'],
  [/^(xlsx?|csv)$/, 'Excel', 'sheet'],
  [/^pptx?$/, 'PowerPoint', 'slides'],
]
function kindOf({ name }: Attachment): [string, string] {
  const ending = /\.([a-z0-9]{1,7})$/i.exec(name)?.[1].toLowerCase() ?? ''
  const known = kinds.find(([pattern]) => pattern.test(ending))
  return known ? [ending === 'csv' ? 'CSV' : known[1], known[2]] : [ending.toUpperCase() || 'File', 'other']
}

function FileActions({ file }: { file: Attachment }) {
  const [busy, wait] = useState(false)
  const [ask, review] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const canShare = useMemo(() => supportsShare(file), [file])
  async function share() {
    if (busy) return
    wait(true)
    try {
      const files = [await original(file, AbortSignal.timeout(20000))]
      await navigator.share({ files })
    } catch (error) {
      // Closed by the owner. Anything else, such as a file that took too long
      // for the browser to still count the tap, goes on in a small dialog.
      if (!(error instanceof Error && error.name === 'AbortError')) review(true)
    } finally {
      wait(false)
    }
  }
  return (
    <span className="bf-actions">
      <a className="icon" download={file.name} href={url(file) + '?download=1'} aria-label={'Save ' + file.name} title="Save">
        <Download size={16} />
      </a>
      {canShare && (
        <button
          ref={button}
          type="button"
          className="icon"
          aria-label={'Share ' + file.name}
          title="Share"
          aria-busy={busy}
          onClick={() => void share()}
        >
          {busy ? <LoaderCircle size={16} className="spin" /> : <Share size={16} />}
        </button>
      )}
      {ask && (
        <Suspense fallback={null}>
          <ShareDialog
            file={file}
            close={() => {
              review(false)
              requestAnimationFrame(() => button.current?.focus({ preventScroll: true }))
            }}
          />
        </Suspense>
      )}
    </span>
  )
}

function Picture({ file, open }: { file: Attachment; open?: (id: string) => void }) {
  return (
    <figure className="bf-picture">
      <button
        type="button"
        className="shared-photo"
        aria-label={'View ' + file.name}
        disabled={!open}
        onClick={() => open?.(file.id)}
      >
        <img
          src={url(file)}
          alt={file.name}
          loading="lazy"
          // A tall picture gets narrower, so all of it fits on the screen.
          onLoad={({ currentTarget: image }) =>
            image.closest<HTMLElement>('.bf-picture')?.style.setProperty(
              '--shape', String(image.naturalWidth / image.naturalHeight || 1))
          }
        />
      </button>
      <FileActions file={file} />
    </figure>
  )
}

function Document({ file, csrf }: { file: Attachment; csrf?: string }) {
  const gone = useDeleted(file)
  const [label, kind] = kindOf(file)
  const mark = { PowerPoint: 'PPT', Word: 'W', Excel: 'X' }[label] ?? label.slice(0, 4)
  if (gone)
    return (
      <div className="file-gone">
        <b dir="auto">{file.name}</b>
        <small>Deleted</small>
      </div>
    )
  const card = (
    <div className="bf-card" data-kind={kind}>
      <a className="bf-open" download={file.name} href={url(file) + '?download=1'} aria-label={'Download ' + file.name}>
        <span className="bf-sheet" aria-hidden="true">
          <b data-one={mark.length === 1 || undefined}>{mark}</b>
        </span>
        <span className="bf-name">
          <strong dir="auto">{file.name.replace(/(.)\.[a-z0-9]{1,7}$/i, '$1')}</strong>
          <small>
            {label} · {fileSize(file.size)}
          </small>
        </span>
      </a>
      <FileActions file={file} />
    </div>
  )
  if (!notBackedUp(file)) return card
  return (
    <div className="bf-big">
      {card}
      <small>Not in backups</small>
      {csrf && <DeleteFile file={file} csrf={csrf} />}
    </div>
  )
}

type Props = { items: Attachment[]; open?: (id: string) => void; csrf?: string }
export function BotFiles({ items, open, csrf }: Props) {
  // A big batch keeps its pages, and sound and film keep their players.
  if (items.length > 8) return <SharedFiles items={items} preview={open} />
  const pictures = items.filter((file) => picture(file) && !(file as { deleted?: boolean }).deleted)
  const media = items.filter(
    (file) => /^(image|audio|video)\//.test(file.type) && !pictures.includes(file),
  )
  const documents = items.filter((file) => !/^(image|audio|video)\//.test(file.type))
  return (
    <div className="bot-files">
      {!!pictures.length && (
        <div className={pictures.length > 1 ? 'bf-pictures many' : 'bf-pictures'}>
          {pictures.map((file) => (
            <Picture key={file.id} file={file} open={open} />
          ))}
        </div>
      )}
      {!!media.length && <SharedFiles items={media} preview={open} />}
      {documents.map((file) => (
        <Document key={file.id} file={file} csrf={csrf} />
      ))}
    </div>
  )
}
