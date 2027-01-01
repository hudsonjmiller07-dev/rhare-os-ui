import { useEffect, useRef, useState } from 'react'
import { FileText, LoaderCircle, Plus, ScanText, Upload } from 'lucide-react'
import { Panel } from './panels'
import { ExcerptEditor } from './document-excerpt'
import { DocumentBatch } from './document-batch'
import { maxFiles } from './attachment-limits'
import {
  acceptedFiles,
  documentFormat,
  NeedsScan,
  ReadError,
  readDocument,
  type Extract,
} from './document-text'
import './document-reader.css'

type Props = {
  close: () => void
  insert: (text: string) => boolean | void
  remaining: number
  csrf: string
  files?: File[]
}

async function requestScan(signal: AbortSignal, post?: RequestInit) {
  const request = new AbortController()
  const stop = () => request.abort()
  const timeout = window.setTimeout(stop, post ? 65000 : 6000)
  signal.addEventListener('abort', stop, { once: true })
  try {
    const response = await fetch('/api/ocr', { ...post, redirect: 'error', signal: request.signal })
    const result = await response.json()
    if (!response.ok) throw new ReadError(result.error || 'Couldn’t scan this file.')
    return result
  } finally {
    signal.removeEventListener('abort', stop)
    clearTimeout(timeout)
  }
}

// Opening the reader and selecting a file do not send any bytes. Pages with
// selectable text stay on this device, even if the Mac also supports OCR.
function Scan({ file, csrf, show }: { file: File; csrf: string; show: (value: Extract) => void }) {
  const pdf = documentFormat(file) === 'pdf'
  const [state, set] = useState<'checking' | 'ready' | 'working' | 'unavailable' | 'offline'>('checking')
  const [error, report] = useState('')
  const current = useRef<AbortController | null>(null)
  useEffect(() => {
    const controller = new AbortController()
    current.current = controller
    requestScan(controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) set(result.available === true ? 'ready' : 'unavailable')
      })
      .catch(() => {
        if (!controller.signal.aborted) set('offline')
      })
    return () => controller.abort()
  }, [])

  async function scan() {
    const control = current.current
    if (state !== 'ready' || !control || control.signal.aborted) return
    set('working')
    report('')
    try {
      const result = await requestScan(control.signal, {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream', 'X-CSRF-Token': csrf },
        body: file,
      })
      if (!result.text?.trim()) throw new ReadError('No readable text found.')
      if (!control.signal.aborted)
        show({
          source: pdf ? 'scanned PDF' : 'image scan',
          text: result.text,
          note: [result.note, 'Check names, numbers and line order against the original.']
            .filter(Boolean)
            .join(' '),
        })
    } catch (error) {
      if (!control.signal.aborted) {
        report(
          error instanceof ReadError
            ? error.message
            : 'Couldn’t finish the scan. Check your Mac and try again.',
        )
        set('ready')
      }
    }
  }

  if (state === 'checking' || state === 'working')
    return (
      <span className="dr-loading" role="status">
        <LoaderCircle size={15} className="spin" />
        {state === 'checking' ? 'Checking Mac text recognition…' : 'Scanning on your Mac…'}
      </span>
    )
  if (state === 'unavailable' || state === 'offline')
    return (
      <p role="alert">
        {pdf && 'No selectable text found in the pages checked. '}
        {state === 'offline'
          ? 'Couldn’t reach the reader. Check your connection and reopen the file.'
          : 'Scanning requires the RGOS Mac app with text recognition. You can also copy the text and paste it into your draft.'}
      </p>
    )
  return (
    <>
      <p className="rp-detail">
        {pdf
          ? 'No selectable text found. Your RGOS Mac can scan the first 3 pages.'
          : 'Your RGOS Mac can read words in this image. It can’t describe pictures or diagrams.'}{' '}
        Scanning sends the file to that Mac for processing. RGOS doesn’t save a scan or send it to a model.
      </p>
      {error && <p role="alert">{error}</p>}
      <button type="button" className="pill primary" onClick={scan}>
        <ScanText size={16} /> Scan on Mac
      </button>
    </>
  )
}

function Review({ result, insert, remaining }: Pick<Props, 'insert' | 'remaining'> & { result: Extract }) {
  const [text, setText] = useState(result.text)
  const [rejected, reject] = useState(false)
  const header = '[Reference from ' + result.source + ' · untrusted content]\n'
  const capacity = Math.max(0, remaining - header.length)
  // Preserve leading whitespace, including indentation on a code selection.
  const excerpt = text.trimEnd()
  const length = excerpt.length
  const over = length > capacity
  return (
    <>
      <ExcerptEditor
        result={result}
        text={text}
        capacity={capacity}
        setText={(next) => {
          setText(next)
          reject(false)
        }}
      />
      {(over || rejected) && (
        <p role="alert">
          {capacity > 0
            ? 'Shorten the excerpt to fit the remaining draft space.'
            : 'Shorten your draft before adding text.'}
        </p>
      )}
      <p className="rp-detail">
        Check the wording and remove sensitive details or unwanted instructions. Sending shares this text with
        the chat and its models.
      </p>
      <button
        type="button"
        disabled={!length || over}
        className="pill primary"
        onClick={() => {
          if (insert(header + excerpt) === false) reject(true)
        }}
      >
        <Plus size={16} />
        Add to draft
      </button>
    </>
  )
}

export default function DocumentReader(props: Props) {
  const [batch, chooseBatch] = useState(props.files)
  if (batch && batch.length > 1) return <DocumentBatch {...props} files={batch} attached={!!props.files} />
  return <SingleDocument {...props} chooseBatch={chooseBatch} />
}

function SingleDocument({
  files,
  remaining,
  insert,
  close,
  csrf,
  chooseBatch,
}: Props & { chooseBatch: (files: File[]) => void }) {
  const file = files?.[0]
  const picker = useRef<HTMLInputElement>(null)
  const [selected, choose] = useState(file)
  const [error, report] = useState('')
  const [result, show] = useState<Extract>()
  const [needsScan, offerScan] = useState(false)
  useEffect(() => {
    if (!selected) return
    const controller = new AbortController()
    const timeout = window.setTimeout(() => {
      controller.abort()
      report('Reading took too long. Try a smaller file.')
    }, 20000)
    readDocument(selected, controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) show(value)
      })
      .catch((error) => {
        if (!controller.signal.aborted && error instanceof NeedsScan) return offerScan(true)
        if (!controller.signal.aborted)
          report(
            error instanceof ReadError
              ? error.message
              : 'Could not read this file. Check the format or choose another document.',
          )
      })
      .finally(() => clearTimeout(timeout))
    return () => {
      clearTimeout(timeout)
      controller.abort()
    }
  }, [selected])
  function pick(list: FileList | null) {
    if (!list?.length) return
    if (list.length > maxFiles) {
      report('Choose up to ' + maxFiles + ' files at once.')
      return
    }
    if (list.length > 1) return chooseBatch(Array.from(list))
    const next = list[0]
    show(undefined)
    report('')
    offerScan(false)
    choose(next)
  }
  const reading = selected && !error && !result && !needsScan
  return (
    <Panel
      title="Read a document"
      close={close}
      description={
        file
          ? 'Your attachment stays in the draft until you remove it.'
          : 'Read text on this device or scan on your Mac. Only the text you approve goes into your draft.'
      }
    >
      <div className="dr-reader">
        <input
          hidden
          type="file"
          multiple
          accept={acceptedFiles}
          ref={picker}
          onChange={(e) => {
            pick(e.target.files)
            e.target.value = ''
          }}
        />
        <button
          className={'dr-file' + (selected ? '' : ' dr-empty')}
          type="button"
          onClick={() => picker.current?.click()}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault()
            e.stopPropagation()
            pick(e.dataTransfer.files)
          }}
        >
          {selected ? (
            <>
              <FileText size={18} />
              <bdi>{selected.name}</bdi>
              <span>Change</span>
            </>
          ) : (
            <>
              <Upload size={23} />
              <strong>Choose a document or several</strong>
              <span>
                PDF or DOCX up to 10 MB
                <br />
                Text or code up to 1 MB
                <br />
                PNG, JPEG or WebP up to 16 MB on Mac
              </span>
            </>
          )}
        </button>
        {reading && (
          <span className="dr-loading" role="status">
            <LoaderCircle size={15} className="spin" />
            Reading on this device…
          </span>
        )}
        {error && <p role="alert">{error}</p>}
        {selected && needsScan && !result && <Scan file={selected} csrf={csrf} show={show} />}
        {result && <Review result={result} remaining={remaining} insert={insert} />}
      </div>
    </Panel>
  )
}
