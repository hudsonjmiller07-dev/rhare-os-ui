import {
  useEffect,
  useState,
  useRef,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useSyncExternalStore,
} from 'react'
import {
  ChevronLeft,
  ChevronRight,
  Download,
  File,
  Files,
  Mic,
  Square,
  X,
  RotateCcw,
  ArrowUpRight,
  AudioLines,
  BookOpen,
  Pause,
  Play,
} from 'lucide-react'
import { canReview, documentFormat, images } from './document-format'
import { fileIssue, largeVideo } from './attachment-limits'
import { uploadVideo, videoTransfer } from './video-upload'
import { decodePhoto, isPhoto } from './sketch-image'
import { Overlay } from './marks'
import { lost, type Attachment } from './client'
import { Recognition, problems, type Recognizer } from './voice-input'
import { InputUnavailable, recordingInput, recordingStream } from './microphone'
import { Panel, Switch } from './panels'
import './media.css'

export type PendingFile = { file: globalThis.File; key: string; uploaded?: Attachment; uploadedFor?: string }
export function isStudioVideo(file: globalThis.File) {
  return !file.type.startsWith('audio/') && /\.(mov|mp4|webm|m4v)$/i.test(file.name)
}
export function fileSize(size: number) {
  return size >= 1048576 ? (size / 1048576).toFixed(1) + ' MB' : Math.ceil(size / 1024) + ' KB'
}

export function VideoProgress({ file }: { file: globalThis.File }) {
  const transfer = videoTransfer(file)
  const update = useSyncExternalStore(transfer.subscribe, transfer.snapshot)
  if (!update) return null
  return (
    <section className="video-upload">
      <span role="status">{update.text}</span>
      <button type="button" onClick={update.cancel}>Cancel</button>
    </section>
  )
}
export async function uploadFiles(
  files: PendingFile[],
  csrf: string,
  requestId: string,
  onProgress?: (done: number, total: number) => void,
) {
  const issue = fileIssue(files.map(({ file }) => file))
  if (issue) throw Error(issue)
  const ids: string[] = []
  let next = 0,
    done = 0,
    error: Error | undefined
  const stop = new AbortController()
  async function worker() {
    while (next < files.length && !stop.signal.aborted) {
      const index = next++
      const item = files[index]
      try {
        // A lost-response send may already own the upload. Only reuse a
        // completed file when replaying the exact same request ID.
        if (!item.uploaded || item.uploadedFor !== requestId) {
          if (largeVideo(item.file)) {
            item.uploaded = await uploadVideo(item.file, csrf, requestId, stop.signal)
          } else {
            const response = await fetch('/api/attachments', {
              method: 'POST',
              redirect: 'error',
              signal: stop.signal,
              headers: {
                'X-CSRF-Token': csrf,
                'Content-Type': item.file.type || 'application/octet-stream',
                'X-RGOS-Name': encodeURIComponent(item.file.name),
              },
              body: item.file,
            }).catch(lost)
            const result = await response.json()
            if (!response.ok || !result?.id) throw Error(result?.error || 'Could not upload the file.')
            item.uploaded = result as Attachment
          }
          item.uploadedFor = requestId
        }
        ids[index] = item.uploaded.id
        onProgress?.(++done, files.length)
      } catch (e) {
        if (stop.signal.aborted) return
        const reason = e instanceof Error ? e.message : 'Could not upload the file.'
        error = Error(
          files.length > 1 ? 'File ' + (index + 1) + ' of ' + files.length + ' · ' + reason : reason,
        )
        stop.abort()
      }
    }
  }
  // Wait for the aborted siblings to settle before offering a retry.
  const workers = files.some(item => largeVideo(item.file)) ? 1 : Math.min(3, files.length)
  await Promise.all(Array.from({ length: workers }, worker))
  if (error) throw error
  return ids
}
function createPreview(file?: Blob) {
  // Own the URL for exactly the mounted lifetime of this file. A different
  // file starts with no preview, never a stale or already revoked URL.
  let url = ''
  return {
    snapshot: () => url,
    subscribe: () => {
      if (!file) return () => undefined
      url = URL.createObjectURL(file)
      return () => {
        URL.revokeObjectURL(url)
        url = ''
      }
    },
  }
}
export function useBlobUrl(file?: Blob) {
  const preview = useMemo(() => createPreview(file), [file])
  return useSyncExternalStore(preview.subscribe, preview.snapshot)
}
function Thumb({ file }: { file: globalThis.File }) {
  const image = /image\/(png|jpeg|webp|gif)$/.test(file.type)
  const url = useBlobUrl(image ? file : undefined)
  if (url) return <img src={url} alt="" />
  if (file.type.startsWith('audio/')) return <AudioLines size={20} />
  return <File size={20} />
}
// Only decode visible thumbnails, one at a time. A fast swipe past a batch
// should never leave dozens of full-resolution bitmaps in memory or queued.
let thumbnailWork = Promise.resolve()
function BatchThumb({ file }: { file: globalThis.File }) {
  const target = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas = target.current
    if (!canvas || !isPhoto(file)) return
    let visible = false,
      queued = false
    // A reload can close WebKit's Blob loader before pagehide fires.
    // Stop queuing file reads as soon as the document starts to leave.
    const leave = () => {
      visible = false
    }
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting && canvas.isConnected
      if (!visible || queued) return
      queued = true
      window.addEventListener('beforeunload', leave)
      thumbnailWork = thumbnailWork
        .then(async () => {
          queued = false
          if (!visible || !canvas.isConnected) return
          observer.disconnect()
          const image = await decodePhoto(file)
          try {
            const ctx = canvas.getContext('2d')
            if (!ctx || !visible) return
            const scale = Math.min(canvas.width / image.width, canvas.height / image.height)
            const w = image.width * scale,
              h = image.height * scale
            ctx.drawImage(image, (canvas.width - w) / 2, (canvas.height - h) / 2, w, h)
            canvas.dataset.ready = 'true'
          } finally {
            image.close()
          }
        })
        .catch(() => {
          /* Keep the file icon for unsupported previews. */
        })
        .finally(() => window.removeEventListener('beforeunload', leave))
    })
    observer.observe(canvas)
    return () => {
      leave()
      observer.disconnect()
      window.removeEventListener('beforeunload', leave)
    }
  }, [file])
  return (
    <span className="batch-thumb" aria-hidden>
      {file.type.startsWith('audio/') ? <AudioLines size={21} /> : <File size={21} />}
      {isPhoto(file) && <canvas ref={target} width={132} height={152} />}
    </span>
  )
}
export function PendingFiles({
  files,
  remove,
  read,
  reviewBatch,
  markup,
  pending,
  clear,
  progress,
}: {
  files: PendingFile[]
  remove: (key: string) => void
  read?: (file: globalThis.File) => void
  reviewBatch?: () => void
  markup?: (item: PendingFile) => void
  pending: boolean
  clear?: () => void
  progress?: number
}) {
  const rail = useRef<HTMLDivElement>(null)
  const [confirm, requestClear] = useState<PendingFile[]>()
  const [edges, setEdges] = useState({ start: true, end: false })
  const batch = files.length > 1
  const videos = files.filter(item => largeVideo(item.file))
  useLayoutEffect(() => {
    const el = rail.current
    if (!batch || !el) return
    const measure = () => {
      const start = el.scrollLeft <= 1
      const end = el.scrollLeft + el.clientWidth >= el.scrollWidth - 1
      setEdges((old) => (old.start === start && old.end === end ? old : { start, end }))
    }
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    el.addEventListener('scroll', measure)
    measure()
    return () => {
      el.removeEventListener('scroll', measure)
      observer.disconnect()
    }
  }, [batch, files.length])
  function move(direction: number) {
    const el = rail.current
    if (el) el.scrollBy({ left: direction * (el.clientWidth - 25) })
  }
  return (
    <div className={batch ? 'file-queue batch-queue' : 'file-queue'}>
      {batch && (
        <header className="batch-tools">
          <strong>{files.length} files</strong>
          <small>{fileSize(files.reduce((n, { file }) => n + file.size, 0))}</small>
          {clear && (
            <button
              type="button"
              className="batch-clear"
              disabled={pending}
              onClick={() => requestClear(files)}
            >
              Remove all
            </button>
          )}
          {(!edges.start || !edges.end) && (
            <>
              <button
                type="button"
                className="icon"
                aria-label="Previous attachments"
                disabled={edges.start}
                onClick={() => move(-1)}
              >
                <ChevronLeft size={18} />
              </button>
              <button
                type="button"
                className="icon"
                aria-label="Next attachments"
                disabled={edges.end}
                onClick={() => move(1)}
              >
                <ChevronRight size={18} />
              </button>
            </>
          )}
        </header>
      )}
      <div
        ref={rail}
        role={batch ? 'region' : undefined}
        aria-label={batch ? 'Pending files' : undefined}
        tabIndex={batch ? 0 : undefined}
      >
        {files.map((item, index) => {
          const { key, file } = item
          const editor = isPhoto(file) ? markup : undefined
          return (
            <div
              key={key}
              className={!batch && editor ? 'file-chip mk-photo' : 'file-chip'}
              title={file.name}
            >
              {batch ? <BatchThumb file={file} /> : <Thumb file={file} />}
              <span className="chip-info">
                <b dir="auto">{file.name}</b>
                <small>
                  {batch ? index + 1 + ' · ' : ''}
                  {fileSize(file.size)}
                </small>
              </span>
              {editor && (
                <button
                  type="button"
                  className="read-pending"
                  disabled={pending}
                  aria-label={'Edit ' + file.name}
                  onClick={() => editor(item)}
                >
                  Edit
                </button>
              )}
              {read && canReview(file) && (
                <button
                  type="button"
                  disabled={pending}
                  className="read-pending"
                  aria-label={'Read ' + file.name}
                  onClick={() => read(file)}
                >
                  Read
                </button>
              )}
              <button
                type="button"
                className="icon"
                disabled={pending}
                aria-label={'Remove ' + file.name}
                onClick={() => remove(key)}
              >
                <X size={15} />
              </button>
            </div>
          )
        })}
      </div>
      {batch &&
        reviewBatch &&
        !pending &&
        files.some(({ file }) => canReview(file) && !images.includes(documentFormat(file))) && (
          <button type="button" className="batch-read" onClick={reviewBatch}>
            <BookOpen size={15} /> Review documents
          </button>
        )}
      {pending && videos.map(({ key, file }) => <VideoProgress key={key} file={file} />)}
      <p role="status">
        {videos.length
          ? 'Videos over 25 MB are reduced to 720p or less. Your chat, bots and backups keep only a smaller copy. We delete the uploaded original.'
          : pending
          ? batch && progress !== undefined && progress < files.length
            ? 'Uploading ' + progress + ' of ' + files.length + ' files…'
            : 'Saving to this chat…'
          : files.every(({ file }) => isPhoto(file))
            ? 'Standard Send keeps files in chat. Only your text goes to the bot.'
            : 'Files stay in this chat. Only your text goes to the bot.'}
      </p>
      {clear && confirm === files && !pending && (
        <Panel
          title={'Remove all ' + files.length + ' files?'}
          description="Only attachments from this draft will be removed. Your message and original files will stay intact."
          close={() => requestClear(undefined)}
        >
          <div className="batch-confirm">
            <button type="button" className="pill" onClick={() => requestClear(undefined)}>
              Keep files
            </button>
            <button
              type="button"
              className="pill"
              onClick={() => {
                requestClear(undefined)
                clear()
              }}
            >
              Remove files
            </button>
          </div>
        </Panel>
      )}
    </div>
  )
}
type SharedProps = { items: Attachment[]; preview?: (id: string) => void }
export function SharedFiles({ items, preview }: SharedProps) {
  const [page, setPage] = useState(0)
  // Keep posted batches compact. In particular, never load a hundred full
  // images or start a hundred video metadata requests on opening a chat.
  if (items.length <= 4)
    return items.map((item) => <SharedFile key={item.id} item={item} preview={preview} />)
  const last = Math.ceil(items.length / 4) - 1
  const current = Math.min(last, page)
  const first = current * 4
  const visible = items.slice(first, first + 4)
  const photos = items.every((item) => item.type.startsWith('image/'))
  return (
    <section className="shared-batch" aria-label={items.length + ' files'}>
      <header>
        <Files size={16} />
        <strong aria-live="polite">
          {first + 1}–{first + visible.length} of {items.length}
        </strong>
        <button
          type="button"
          className="icon"
          aria-label="Previous files"
          disabled={!current}
          onClick={() => setPage(current - 1)}
        >
          <ChevronLeft size={18} />
        </button>
        <button
          type="button"
          className="icon"
          aria-label="Next files"
          disabled={current === last}
          onClick={() => setPage(current + 1)}
        >
          <ChevronRight size={18} />
        </button>
      </header>
      <div className={photos ? 'batch-photos' : ''}>
        {visible.map((item) => (
          <SharedFile key={item.id} item={item} preview={preview} />
        ))}
      </div>
      {last > 3 && (
        <input
          type="range"
          min={1}
          max={last + 1}
          value={current + 1}
          aria-label="Attachment page"
          onChange={(e) => setPage(e.target.valueAsNumber - 1)}
        />
      )}
    </section>
  )
}
export function SharedFile({ item, preview }: { item: Attachment; preview?: (id: string) => void }) {
  const [open, set] = useState(false)
  const url = '/api/attachments/' + item.id
  const photo = item.type.startsWith('image/')
  const document = !/^(image|audio|video)\//.test(item.type)
  return (
    <div className={document ? 'shared-file shared-document' : 'shared-file'}>
      {photo && (
        <button
          className="shared-photo"
          aria-label={'View ' + item.name}
          onClick={() => (preview ? preview(item.id) : set(true))}
        >
          <img src={url} alt={item.name} loading="lazy" />
        </button>
      )}
      {item.type.startsWith('audio/') && (
        <audio aria-label={item.name} preload="metadata" src={url} controls />
      )}
      {item.type.startsWith('video/') && (
        <video aria-label={item.name} playsInline preload="metadata" src={url} controls />
      )}
      <div className="shared-actions">
        <button
          type="button"
          className="file-link"
          disabled={!preview}
          onClick={() => preview?.(item.id)}
          aria-label={'Open ' + item.name + ' in chat files'}
          title="Open in chat files"
        >
          {document ? <span className="page-glyph" aria-hidden="true" /> : <Files size={15} />}
          <b>{item.name}</b>
          <small>{fileSize(item.size)}</small>
        </button>
        <a
          className="icon"
          download={item.name}
          href={url + '?download=1'}
          aria-label={'Download ' + item.name}
          title="Download"
        >
          <Download size={16} />
        </a>
      </div>
      {open && (
        <Overlay close={() => set(false)} variant="lightbox" label={item.name}>
          <img src={url} alt={item.name} />
          <button className="icon" aria-label="Close preview" onClick={() => set(false)}>
            <X size={18} />
          </button>
        </Overlay>
      )}
    </div>
  )
}

type Take = {
  stream?: MediaStream
  recorder?: MediaRecorder
  speech?: Recognizer
  timeout?: number
  timer?: number
  started: number
  elapsed: number
  finishing?: boolean
  denied?: boolean
  transcript: string
  audio?: globalThis.File
}

function cancelSpeech(take: Take) {
  const speech = take.speech
  take.speech = undefined
  if (!speech) return
  speech.onend = speech.onerror = speech.onresult = null
  try {
    speech.abort()
  } catch {
    // Already closed by the browser.
  }
}

function releaseTake(take: Take) {
  window.clearTimeout(take.timeout)
  window.clearInterval(take.timer)
  cancelSpeech(take)
  const recorder = take.recorder
  if (recorder) {
    recorder.onstop = recorder.ondataavailable = recorder.onerror = null
    if (recorder.state !== 'inactive') {
      try {
        recorder.stop()
      } catch {
        // Still release every track even if an interrupted recording will not finalize.
      }
    }
  }
  take.stream?.getTracks().forEach((track) => track.stop())
}

const limit = 25 * 1024 ** 2
type RecorderProps = {
  attach: (file: globalThis.File, transcript?: string) => boolean | void
  close: () => void
}

export function Recorder({ attach, close }: RecorderProps) {
  const input = recordingInput()
  const [stage, show] = useState<'start' | 'asking' | 'recording' | 'paused' | 'finishing' | 'preview'>(
    'start',
  )
  const [clip, setClip] = useState<globalThis.File>()
  const [elapsed, setElapsed] = useState(0)
  const [transcribe, enable] = useState(false)
  const [text, edit] = useState('')
  const [error, setError] = useState('')
  const [notice, explain] = useState('')
  const capture = useRef<Take | null>(null)
  const player = useRef<HTMLAudioElement>(null)
  const liveText = useRef<HTMLParagraphElement>(null)
  const preview = useBlobUrl(clip)
  const active = stage === 'recording' || stage === 'paused'
  const clock = Math.floor(elapsed / 60) + ':' + String(elapsed % 60).padStart(2, '0')
  useLayoutEffect(() => {
    if (liveText.current) liveText.current.scrollTop = liveText.current.scrollHeight
  }, [text])
  useLayoutEffect(() => {
    const audio = player.current
    if (!preview || !audio) return
    return () => {
      // Release the native decoder before the object URL goes away, even
      // if the owner closes or retakes while WebKit is still loading it.
      audio.pause()
      audio.removeAttribute('src')
      audio.load()
    }
  }, [preview])

  function discard() {
    const take = capture.current
    capture.current = null
    if (take) releaseTake(take)
  }
  function dismiss() {
    discard()
    close()
  }
  function fail(take: Take, message: string) {
    if (capture.current !== take) return
    discard()
    setError(message)
    show('start')
  }
  function previewIfReady(take: Take) {
    if (capture.current !== take || !take.audio || take.speech) return
    discard()
    setClip(take.audio)
    edit(take.transcript)
    if (transcribe && !take.transcript) explain('No transcript available. You can type one below.')
    show('preview')
  }

  function beginSpeech(take: Take) {
    if (!transcribe || !Recognition || take.denied) return
    const earlier = take.transcript
    try {
      const speech = new Recognition()
      take.speech = speech
      const live = () => capture.current === take && take.speech === speech && !document.hidden
      speech.lang = navigator.language
      speech.continuous = true
      speech.interimResults = true
      speech.onresult = ({ results }) => {
        if (!live()) return
        // The browser can replace an interim hypothesis. Only append to
        // the transcript from previous, already paused recording segments.
        const fragments = Array.from(results, (part) => part[0]?.transcript ?? '')
        take.transcript = [earlier, ...fragments]
          .map((part) => part.trim())
          .filter(Boolean)
          .join(' ')
        edit(take.transcript)
      }
      speech.onerror = ({ error }) => {
        if (!live()) return
        take.denied = true
        cancelSpeech(take)
        explain((problems[error] || 'Transcription stopped.') + ' Check the transcript before attaching.')
        previewIfReady(take)
      }
      speech.onend = () => {
        if (!live()) return
        take.speech = undefined
        if (!take.finishing) explain('Transcription ended early. Your audio is still recording.')
        previewIfReady(take)
      }
      speech.start()
    } catch {
      take.denied = true
      cancelSpeech(take)
      explain('Transcription is unavailable. You can add text after recording.')
    }
  }

  function finish(take: Take, hidden = false) {
    if (capture.current !== take) return
    if (hidden) cancelSpeech(take)
    if (take.finishing) {
      previewIfReady(take)
      return
    }
    const recorder = take.recorder
    if (!recorder) return fail(take, 'Recording cancelled when you left the screen.')
    take.finishing = true
    show('finishing')
    window.clearInterval(take.timer)
    // Final recognition may arrive just after the last piece of audio.
    // Never let a stalled speech service hold the preview open indefinitely.
    take.timeout = window.setTimeout(() => {
      cancelSpeech(take)
      if (take.audio) previewIfReady(take)
      else fail(take, 'Couldn’t finish this recording. Try again.')
    }, 4000)
    try {
      take.speech?.stop()
    } catch {
      cancelSpeech(take)
    }
    try {
      if (recorder.state !== 'inactive') recorder.stop()
    } catch {
      fail(take, 'Recording interrupted. Check your microphone.')
    }
    recorder.stream.getTracks().forEach((track) => track.stop())
  }

  const finishAway = useEffectEvent(() => {
    const take = capture.current
    if (!take) return
    explain('Recording stopped when you left this screen.')
    finish(take, true)
  })
  useLayoutEffect(() => {
    const away = () => finishAway()
    const visibility = () => {
      if (document.hidden) away()
    }
    document.addEventListener('visibilitychange', visibility)
    window.addEventListener('pagehide', away)
    window.addEventListener('rgos:window-hidden', away)
    return () => {
      document.removeEventListener('visibilitychange', visibility)
      window.removeEventListener('pagehide', away)
      window.removeEventListener('rgos:window-hidden', away)
      discard()
    }
  }, [])

  function togglePause() {
    const take = capture.current
    const recorder = take?.recorder
    if (!take || !recorder || take.finishing || document.hidden) return
    try {
      if (recorder.state === 'recording') {
        cancelSpeech(take)
        recorder.pause()
        recorder.stream.getAudioTracks().forEach((track) => {
          track.enabled = false
        })
        take.elapsed += performance.now() - take.started
        show('paused')
      } else if (recorder.state === 'paused') {
        take.started = performance.now()
        recorder.stream.getAudioTracks().forEach((track) => {
          track.enabled = true
        })
        recorder.resume()
        beginSpeech(take)
        show('recording')
      }
    } catch {
      finish(take)
    }
  }

  async function start() {
    if (capture.current || document.hidden) return
    const take: Take = { started: 0, elapsed: 0, transcript: '' }
    capture.current = take
    setError('')
    explain('')
    edit('')
    setElapsed(0)
    setClip(undefined)
    show('asking')
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder)
      return fail(take, 'Recording needs a supported browser on localhost or HTTPS.')
    try {
      const stream = await recordingStream()
      if (capture.current !== take || document.hidden) {
        stream.getTracks().forEach((track) => track.stop())
        return fail(take, 'Recording cancelled when you left the screen.')
      }
      take.stream = stream
      const recorder = new MediaRecorder(stream)
      take.recorder = recorder
      const chunks: Blob[] = []
      let bytes = 0
      recorder.ondataavailable = (e) => {
        bytes += e.data.size
        if (bytes > limit) return fail(take, 'This recording exceeds 25 MB. Try a shorter take.')
        if (e.data.size) chunks.push(e.data)
      }
      recorder.onerror = () => fail(take, 'Recording interrupted. Check your microphone.')
      recorder.onstop = () => {
        if (capture.current !== take) return
        if (!take.finishing) finish(take, true)
        if (!chunks.length) return fail(take, 'No audio recorded. Try again.')
        const type = (recorder.mimeType || chunks[0].type).split(';')[0]
        const ext = type === 'audio/mp4' ? 'm4a' : type === 'audio/ogg' ? 'ogg' : 'webm'
        take.audio = new globalThis.File(chunks, 'Voice note.' + ext, { type })
        previewIfReady(take)
      }
      recorder.start(500)
      take.started = performance.now()
      take.timer = window.setInterval(() => {
        if (capture.current !== take || recorder.state !== 'recording') return
        const seconds = Math.floor((take.elapsed + performance.now() - take.started) / 1000)
        setElapsed(seconds)
        if (seconds >= 300) finish(take)
      }, 200)
      show('recording')
      beginSpeech(take)
    } catch (error) {
      fail(
        take,
        error instanceof InputUnavailable
          ? error.message
          : 'Couldn’t start recording. Check microphone access and try again.',
      )
    }
  }

  function add() {
    if (!clip) return
    const transcript = text.trim()
    if (attach(clip, transcript || undefined) === false)
      setError('Couldn’t attach this note. Shorten the text to fit your draft or free an attachment slot.')
  }

  return (
    <Overlay label="Voice note" variant="audio-note media-panel" close={dismiss}>
      <header>
        <strong>Voice note</strong>
        <button className="icon" aria-label="Close recorder" onClick={dismiss}>
          <X size={18} />
        </button>
      </header>
      <div className={'recorder-body ' + stage}>
        {stage === 'preview' && clip ? (
          <>
            <audio
              ref={player}
              controls
              preload="metadata"
              src={preview || undefined}
              aria-label="Listen to recording"
            />
            <label className="vn-text">
              Transcript <span>Optional</span>
              <textarea
                rows={3}
                aria-label="Transcript"
                dir="auto"
                autoComplete="off"
                value={text}
                placeholder="Add or edit words for the bot"
                onChange={(event) => {
                  edit(event.target.value)
                  setError('')
                }}
              />
            </label>
            <p>
              Review the words before attaching. Send shares your draft text with the bot. The audio stays in
              chat.
            </p>
          </>
        ) : (
          <>
            <div className="mic-disc" aria-hidden="true">
              {stage === 'paused' ? <Pause size={28} /> : <Mic size={28} />}
            </div>
            {active ? (
              <>
                <strong>{clock}</strong>
                <p role="status">{stage === 'paused' ? 'Recording paused' : 'Recording · 5-minute limit'}</p>
                {transcribe && (!!text || !notice) && (
                  <p className="vn-live" dir="auto" ref={liveText}>
                    {text || 'Waiting for speech…'}
                  </p>
                )}
              </>
            ) : (
              <strong role="status">
                {stage === 'asking'
                  ? 'Waiting for microphone permission…'
                  : stage === 'finishing'
                    ? 'Finishing recording…'
                    : 'Record up to 5 minutes'}
              </strong>
            )}
            {stage === 'start' && (
              <>
                <p>
                  {input && <bdi className="rg-mic-label">{input.name} · </bdi>}
                  Listen and review before adding the note to your draft.
                </p>
                {Recognition && (
                  <div className="vn-option">
                    <div>
                      <strong>Live transcript</strong>
                      <p>Uses the system input. Your browser may send audio to its speech service.</p>
                    </div>
                    <Switch label="Live transcript" value={transcribe} change={() => enable(!transcribe)} />
                  </div>
                )}
              </>
            )}
          </>
        )}
        {notice && <p className="vn-note">{notice}</p>}
        {error && <p role="alert">{error}</p>}
        {stage === 'preview' && text.trim().length > 16000 && (
          <p role="alert">Shorten the transcript to 16,000 characters.</p>
        )}
      </div>
      <footer>
        {stage === 'start' && (
          <button className="pill primary" onClick={start}>
            <Mic size={16} />
            Start recording
          </button>
        )}
        {active && (
          <>
            <button
              className="pill"
              onClick={togglePause}
              aria-label={stage === 'paused' ? 'Resume recording' : 'Pause recording'}
            >
              {stage === 'paused' ? <Play size={15} /> : <Pause size={15} />}
              {stage === 'paused' ? 'Resume' : 'Pause'}
            </button>
            <button
              className="pill primary"
              aria-label="Stop recording"
              onClick={() => {
                if (capture.current) finish(capture.current)
              }}
            >
              <Square size={14} fill="currentColor" />
              Stop
            </button>
          </>
        )}
        {stage === 'preview' && clip && (
          <>
            <button className="pill" onClick={start}>
              <RotateCcw size={15} />
              Retake
            </button>
            <button className="pill primary" disabled={text.trim().length > 16000} onClick={add}>
              Attach note
              <ArrowUpRight size={16} />
            </button>
          </>
        )}
      </footer>
    </Overlay>
  )
}
