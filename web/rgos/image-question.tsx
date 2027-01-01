import { useEffect, useRef, useState } from 'react'
import { Check, ChevronLeft, ChevronRight, LoaderCircle, Maximize2, Minimize2, ScanEye } from 'lucide-react'
import { failure, names, type Snapshot } from './client'
import { type PendingFile, useBlobUrl, fileSize } from './media'
import { ProviderLogo } from './marks'
import { Panel } from './panels'
import { prepareImages, type ImageProvider, type PreparedImage } from './bulk-images'
import './image-question.css'

export type { ImageProvider } from './bulk-images'
export type ImageQuestion = {
  provider: ImageProvider
  items: PendingFile[]
  digests: string[]
  question: string
  // Keep the original single-image contract for existing drafts and retries.
  item: PendingFile
  digest: string
  width: number
  height: number
}

function array<T>(input: T | T[]) {
  return Array.isArray(input) ? Array.from(input) : [input]
}

function Gallery({
  images,
  index,
  choose,
}: {
  images: PreparedImage[]
  index: number
  choose: (index: number) => void
}) {
  const count = images.length
  const start = Math.max(0, Math.min(index - 2, count - 5))
  return (
    <div className="iq-gallery" role="group" aria-label="Review images">
      <div className="iq-strip">
        <button type="button" aria-label="Previous image" disabled={!index} onClick={() => choose(index - 1)}>
          <ChevronLeft size={19} />
        </button>
        <div className="iq-tiles">
          {images.slice(start, start + 5).map(({ item, thumbnail }, offset) => (
            <button
              type="button"
              key={item.key}
              aria-label={'View image ' + (start + offset + 1)}
              aria-current={index === start + offset ? 'true' : undefined}
              onClick={() => choose(start + offset)}
            >
              <img src={thumbnail} alt="" />
            </button>
          ))}
        </div>
        <button
          type="button"
          aria-label="Next image"
          disabled={index >= count - 1}
          onClick={() => choose(index + 1)}
        >
          <ChevronRight size={19} />
        </button>
      </div>
      {count > 5 && (
        <input
          className="iq-scrub"
          type="range"
          min={1}
          max={count}
          value={index + 1}
          aria-label="Image number"
          aria-valuetext={'Image ' + (index + 1) + ' of ' + count}
          onChange={(event) => choose(event.target.valueAsNumber - 1)}
        />
      )}
    </div>
  )
}

export default function ImageReview({
  source,
  provider = 'chatgpt',
  initial,
  resume,
  retry,
  state,
  allowed,
  close,
  connect,
  send,
}: {
  source: PendingFile | PendingFile[]
  provider?: ImageProvider
  initial: string
  resume?: string
  retry?: string | string[]
  state: Snapshot
  allowed: boolean
  close: () => void
  connect: (question: string) => void
  send: (value: ImageQuestion) => void
}) {
  // The caller can receive fresh server snapshots while preparing a large
  // batch. Bind this review to the exact ordered files, digests and recipient.
  const [batch] = useState(() => ({
    files: array(source),
    hashes: retry === undefined ? undefined : array(retry),
    provider,
  }))
  const [images, prepared] = useState<PreparedImage[]>([])
  const [question, write] = useState(resume ?? initial)
  const field = useRef<HTMLTextAreaElement>(null)
  const [error, report] = useState('')
  const [index, select] = useState(0)
  const [expanded, zoom] = useState(false)
  const [loaded, ready] = useState('')
  const current = images[index]
  const url = useBlobUrl(current?.item.file)
  const count = batch.files.length
  const multiple = count > 1
  const complete = count > 0 && images.length === count
  const bytes = images.reduce((n, image) => n + image.item.file.size, 0)
  const sources = array(source)
  const changed =
    batch.provider !== provider ||
    sources.length !== count ||
    sources.some((item, i) => item.key !== batch.files[i].key || item.file !== batch.files[i].file) ||
    JSON.stringify(batch.hashes) !== JSON.stringify(retry === undefined ? undefined : array(retry))
  const account = state.providers[provider]
  const name = names[provider]
  const another = !!batch.hashes && question.trim() !== initial.trim()
  const reason = changed
    ? 'The draft or provider changed. Close this review and check the images again.'
    : !allowed
      ? name + ' is no longer allowed for this bot.'
      : account?.quotaHold
        ? name + ' is on hold. Check your usage before sending an image.'
        : !account?.ready
          ? 'Connect a ' + name + ' subscription to ask about ' + (multiple ? 'these images.' : 'this image.')
          : state.storage?.state === 'critical'
            ? 'Free up space on the host before sending.'
            : ''
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    void prepareImages(batch.files, batch.provider, batch.hashes, signal, (image) => {
      prepared((previous) => [...previous, image])
    }).catch((e) => {
      if (!signal.aborted) report(failure(e))
    })
    return () => controller.abort()
  }, [batch])

  function choose(next: number) {
    if (next < 0 || next >= images.length) return
    zoom(false)
    select(next)
  }

  const blocked = !!(
    reason ||
    error ||
    !complete ||
    !url ||
    loaded !== url ||
    !question.trim() ||
    question.includes('\0')
  )
  function approve() {
    if (blocked) return
    const { item, digest, width, height } = images[0]
    send({
      item,
      digest,
      width,
      height,
      provider,
      items: images.map((image) => image.item),
      digests: images.map((image) => image.digest),
      question: question.trim(),
    })
  }

  return (
    <Panel
      title={multiple ? 'Ask about images' : 'Ask about image'}
      description={multiple ? 'Review the copies before sending.' : 'Review the copy for this chat.'}
      close={close}
    >
      <div className={'rp-form iq-review' + (multiple ? ' iq-batch' : '')}>
        {error ? (
          <div role="alert">{error}</div>
        ) : (
          <>
            {current && url && (
              <>
                <button
                  className={'iq-preview' + (expanded ? ' expanded' : '')}
                  type="button"
                  onClick={() => zoom(!expanded)}
                  aria-label={expanded ? 'Fit preview' : 'Enlarge preview'}
                  aria-pressed={expanded}
                >
                  <img
                    key={url}
                    src={url}
                    onLoad={() => ready(url)}
                    onError={() => report('Unable to display this copy. Close the review and try again.')}
                    alt={(multiple ? 'Image ' + (index + 1) : 'Image') + ' to send to ' + name}
                  />
                </button>
                <div className="iq-size">
                  <span aria-live="polite">
                    {multiple ? (
                      'Image ' + (index + 1) + ' of ' + count
                    ) : (
                      <>
                        <Check size={14} /> Metadata removed
                      </>
                    )}
                  </span>
                  <span>
                    {current.width} × {current.height} · {fileSize(current.item.file.size)}
                  </span>
                  {multiple && (
                    <button
                      type="button"
                      className="iq-zoom"
                      aria-label={expanded ? 'Zoom out' : 'Zoom in'}
                      onClick={() => zoom(!expanded)}
                    >
                      {expanded ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
                    </button>
                  )}
                </div>
              </>
            )}
            {!complete && (
              <div className="iq-progress" role="status">
                <LoaderCircle size={16} className="spin" />
                {multiple
                  ? 'Preparing private copies · ' + images.length + ' / ' + count
                  : 'Preparing a private preview…'}
              </div>
            )}
            {multiple && complete && <Gallery images={images} index={index} choose={choose} />}
          </>
        )}
        <label>
          <span className="rp-label">Question</span>
          <textarea
            ref={field}
            rows={2}
            className="rp-input"
            maxLength={16000}
            value={question}
            onChange={(e) => write(e.target.value)}
            placeholder={
              multiple ? 'What should I compare across these images?' : 'What should I change in this image?'
            }
          />
        </label>
        <div className="rp-card iq-scope">
          <b>
            <ProviderLogo id={provider} size={17} />
            {name} only
            {multiple && complete && <small>{fileSize(bytes)} total</small>}
          </b>
          {multiple ? (
            <>
              <p>
                All {count} copies and your question go to {name} on your subscription. Zoom to check small
                text and private details.
              </p>
              <p>
                No original files, filenames, metadata or chat history. This exchange starts excluded from
                recall.
              </p>
            </>
          ) : (
            <>
              <p>
                {provider === 'chatgpt' ? 'Codex' : 'Claude Code'} sends this image and question on your
                subscription. Check for private details.
              </p>
              <p>No chat history or original file. This exchange starts excluded from recall.</p>
            </>
          )}
          {batch.hashes && (
            <p role="status">
              {another
                ? 'Your previous request may have arrived. This change sends a new image request and can use more of your allowance.'
                : 'This retries the same request. Editing the question starts a new one.'}
            </p>
          )}
          {reason && <p role="status">{reason}</p>}
        </div>
        {allowed && !changed && (!account?.ready || account?.quotaHold) && (
          <button
            type="button"
            className="pill iq-manage"
            // This unmounts the review. Preserve even a last-moment replacement
            // or clear that hasn't reached the change handler yet.
            onClick={() => connect(field.current?.value ?? question)}
          >
            Manage {name}
          </button>
        )}
        <div className="rp-submit">
          <button type="button" disabled={blocked} onClick={approve}>
            <ScanEye size={17} />
            {another
              ? 'Send as new image request'
              : 'Send ' + (multiple ? count + ' images' : 'image') + ' to ' + name}
          </button>
        </div>
      </div>
    </Panel>
  )
}
