import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { ArrowLeft, ArrowRight, Camera, ChevronLeft, ChevronRight, Images, ScanLine, Trash2, X } from 'lucide-react'
import { fileIssue, maxFileBytes, maxFiles } from './attachment-limits'
import { decodePhoto } from './sketch-image'
import {
  blackAndWhite, fullPage, movePage, scanPdf, straighten, validCorners,
  type Corners, type Point, type Raster, type ScanPage,
} from './scan-image'
import './scan.css'

// The host attaches the PDF to a draft or opens image review, then unmounts
// the scanner. Neither callback should send anything without further approval.
type ScanProps = {
  destination: string
  close: () => void
  attach: (pdf: File) => void | Promise<void>
  ask?: (images: File[]) => void | Promise<void>
}

const names = ['Top left', 'Top right', 'Bottom right', 'Bottom left']
const clamp = (n: number) => Math.min(1, Math.max(0, n))

// An iPhone "24 MP" photo is 5712 × 4284, slightly over 24 million pixels.
const maxPixels = 24_500_000

async function readPhoto(file: File) {
  const bitmap = await decodePhoto(file, maxPixels)
  const canvas = document.createElement('canvas')
  try {
    const scale = Math.min(1, 2048 / Math.max(bitmap.width, bitmap.height))
    const width = canvas.width = Math.round(bitmap.width * scale)
    const height = canvas.height = Math.round(bitmap.height * scale)
    if (Math.min(width, height) < 2) throw Error('Choose a wider or taller photo.')
    const ctx = canvas.getContext('2d', { alpha: false })
    if (!ctx) throw Error('Could not open the photo.')
    ctx.imageSmoothingQuality = 'high' // Keep small print legible.
    ctx.fillStyle = 'white'
    ctx.fillRect(0, 0, width, height)
    ctx.drawImage(bitmap, 0, 0, width, height)
    return ctx.getImageData(0, 0, width, height)
  } finally {
    bitmap.close()
    canvas.width = canvas.height = 0
  }
}

function draw(canvas: HTMLCanvasElement, { width, height, data }: Raster) {
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw Error('Could not draw the page.')
  ctx.putImageData(new ImageData(data, width, height), 0, 0)
}

async function save(canvas: HTMLCanvasElement, quality: number): Promise<ScanPage> {
  const { width, height } = canvas
  const jpeg = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', quality))
  if (!jpeg?.size || jpeg.type !== 'image/jpeg') throw Error('Could not save the page. Try a smaller photo.')
  return { width, height, jpeg }
}

async function encode(page: Raster) {
  const canvas = document.createElement('canvas')
  try {
    draw(canvas, page)
    return await save(canvas, 0.92)
  } finally {
    canvas.width = canvas.height = 0
  }
}

async function shrink(page: ScanPage, scale: number, quality: number) {
  const bitmap = await createImageBitmap(page.jpeg)
  const canvas = document.createElement('canvas')
  try {
    canvas.width = Math.max(1, Math.round(page.width * scale))
    canvas.height = Math.max(1, Math.round(page.height * scale))
    const ctx = canvas.getContext('2d', { alpha: false })
    if (!ctx) throw Error('Could not prepare the PDF.')
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    return await save(canvas, quality)
  } finally {
    bitmap.close()
    canvas.width = canvas.height = 0
  }
}

// A long scan would pass the upload limit at full quality. Reduce all pages
// evenly, one in memory at a time, and keep the originals for another try.
async function fitPdf(pages: ScanPage[]) {
  let pdf = scanPdf(pages)
  for (const [scale, quality] of [[1, 0.8], [0.85, 0.7], [0.7, 0.6], [0.55, 0.5]]) {
    if (pdf.size <= maxFileBytes) break
    const smaller: ScanPage[] = []
    for (const page of pages) smaller.push(await shrink(page, scale, quality))
    pdf = scanPdf(smaller)
  }
  if (pdf.size > maxFileBytes || fileIssue([pdf])) throw Error('This PDF exceeds 25 MB. Try fewer pages.')
  return pdf
}

function Editor({ photo, points, change }: {
  photo: Raster
  points?: Corners
  change: (points: Corners) => void
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const drag = useRef<{ id: number; x: number; y: number } | null>(null)
  useLayoutEffect(() => {
    const node = canvas.current!
    draw(node, photo)
    return () => { node.width = node.height = 0 }
  }, [photo])

  function move(index: number, { x, y }: Point) {
    if (!points) return
    const next: Corners = [...points]
    next[index] = { x: clamp(x), y: clamp(y) }
    if (validCorners(next)) change(next)
  }

  function nudge(event: KeyboardEvent, index: number, point: Point) {
    const step = event.shiftKey ? 0.05 : 0.005
    const dx = Number(event.key === 'ArrowRight') - Number(event.key === 'ArrowLeft')
    const dy = Number(event.key === 'ArrowDown') - Number(event.key === 'ArrowUp')
    if (!dx && !dy) return
    event.preventDefault()
    move(index, { x: point.x + step * dx, y: point.y + step * dy })
  }

  return (
    <div className="scan-stage">
      <div className="scan-frame" style={{ width: `min(100%, ${100 * photo.width / photo.height}cqh)` }}>
        <canvas ref={canvas} role="img" aria-label={points ? 'Original photo' : 'Straightened page'} />
        {points && <>
          <svg viewBox="0 0 1 1" preserveAspectRatio="none" aria-hidden="true">
            <path fillRule="evenodd" d={'M0 0H1V1H0Z M' + points.map(p => p.x + ' ' + p.y).join('L') + 'Z'} />
            <polygon points={points.map(p => p.x + ',' + p.y).join(' ')} vectorEffect="non-scaling-stroke" />
          </svg>
          {points.map(({ x, y }, i) => (
            <button type="button" className="scan-handle" key={names[i]}
              aria-label={`${names[i]} corner, ${Math.round(x * 1000) / 10}% across, ${Math.round(y * 1000) / 10}% down`}
              style={{ left: x * 100 + '%', top: y * 100 + '%' }}
              onKeyDown={event => nudge(event, i, { x, y })}
              onPointerDown={event => {
                if (!event.isPrimary || event.button !== 0) return
                const rect = canvas.current!.getBoundingClientRect()
                drag.current = { id: event.pointerId, x: event.clientX - rect.width * x, y: event.clientY - rect.height * y }
                event.currentTarget.setPointerCapture(event.pointerId)
              }}
              onPointerMove={event => {
                const start = drag.current
                if (!start || start.id !== event.pointerId || !event.currentTarget.hasPointerCapture(start.id)) return
                const rect = canvas.current!.getBoundingClientRect()
                move(i, { x: (event.clientX - start.x) / rect.width, y: (event.clientY - start.y) / rect.height })
              }}
              onLostPointerCapture={() => { drag.current = null }}
            />
          ))}
        </>}
      </div>
    </div>
  )
}

function SavedPage({ page, number }: { page: ScanPage; number: number }) {
  const ref = useRef<HTMLImageElement>(null)
  useLayoutEffect(() => {
    const url = URL.createObjectURL(page.jpeg)
    ref.current!.src = url
    return () => URL.revokeObjectURL(url)
  }, [page])
  return <img className="scan-preview" ref={ref} alt={'Scanned page ' + number} />
}

export default function ScanDocument({ destination, close, attach, ask }: ScanProps) {
  const dialog = useRef<HTMLDialogElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const camera = useRef<HTMLInputElement>(null)
  const library = useRef<HTMLInputElement>(null)
  const [pages, setPages] = useState<ScanPage[]>([])
  const [index, setIndex] = useState(0)
  const [photo, setPhoto] = useState<Raster>()
  const [points, setPoints] = useState<Corners>(fullPage)
  const [color, setColor] = useState<Raster>()
  const [mono, setMono] = useState<Raster>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [discard, setDiscard] = useState(false)
  const count = pages.length
  const title = discard ? 'Discard scan?' : color ? 'Check page' : photo ? 'Adjust corners' :
    count ? 'Review scan' : 'Scan document'

  useLayoutEffect(() => {
    const node = dialog.current!
    node.showModal()
    return () => node.close()
  }, [])
  useEffect(() => { heading.current?.focus() }, [title])
  const unsaved = !!photo || count > 0
  useEffect(() => {
    if (!unsaved) return
    const warn = (event: BeforeUnloadEvent) => event.preventDefault()
    addEventListener('beforeunload', warn)
    return () => removeEventListener('beforeunload', warn)
  }, [unsaved])

  function cancel() {
    if (busy) return
    setError('')
    if (discard) setDiscard(false)
    else if (unsaved) setDiscard(true)
    else close()
  }

  // Browsers let a second Escape or Back close a dialog without asking.
  // Bring it back so the pages aren't left behind in a hidden scanner.
  function reopen() {
    const node = dialog.current
    if (!node || node.open) return
    if (!busy && !unsaved) return close()
    node.showModal()
    heading.current?.focus()
    if (!busy) setDiscard(true)
  }

  async function run(action: () => Promise<void>) {
    setError('')
    setBusy(true)
    try {
      // Show the status and disable the buttons before the slow pixel work.
      await new Promise(resolve => setTimeout(resolve, 30))
      await action()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not prepare the scan. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  function load(input: HTMLInputElement) {
    const file = input.files?.[0]
    input.value = ''
    if (file) void run(async () => {
      setPhoto(await readPhoto(file))
      setPoints(fullPage)
    })
  }

  function reorder(to: number) {
    setPages(movePage(pages, index, to))
    setIndex(to)
  }

  function remove() {
    setPages(pages.filter((_, i) => i !== index))
    setIndex(Math.max(0, Math.min(index, count - 2)))
    setError('')
  }

  const preview = mono ?? color
  return (
    <dialog ref={dialog} className="scan" aria-label={title}
      onClose={reopen}
      onCancel={event => { event.preventDefault(); cancel() }}>
      <header>
        <h2 ref={heading} tabIndex={-1}>{title}</h2>
        {!discard && <button type="button" disabled={busy} aria-label="Close scanner" onClick={cancel}><X /></button>}
      </header>
      <fieldset disabled={busy}>
        {discard ? <>
          <p>All pages in this scan will be lost.</p>
          <div className="scan-row">
            <button type="button" onClick={cancel}>Keep editing</button>
            <button type="button" className="scan-danger" onClick={close}>Discard scan</button>
          </div>
        </> : photo ? <>
          <p>{preview ? 'Check that the text is clear.' : 'Drag each dot to a corner of the page or use the arrow keys.'}</p>
          <Editor photo={preview ?? photo} points={preview ? undefined : points} change={setPoints} />
          {preview && color ? <>
            <div className="scan-row" role="group" aria-label="Page color">
              <button type="button" aria-pressed={!mono} onClick={() => setMono(undefined)}>Color</button>
              <button type="button" aria-pressed={!!mono} onClick={() => run(async () => setMono(blackAndWhite(color)))}>Black & white</button>
            </div>
            <div className="scan-row">
              <button type="button" onClick={() => { setColor(undefined); setMono(undefined); setError('') }}>Adjust corners</button>
              <button type="button" className="scan-main" onClick={() => run(async () => {
                const page = await encode(preview)
                setPages([...pages, page])
                setIndex(count)
                setPhoto(undefined)
                setColor(undefined)
                setMono(undefined)
              })}>Add page</button>
            </div>
          </> : <div className="scan-row">
            <button type="button" onClick={() => { setPhoto(undefined); setError('') }}>Cancel page</button>
            <button type="button" onClick={() => setPoints(fullPage)}>Reset</button>
            <button type="button" className="scan-main" onClick={() => run(async () => setColor(straighten(photo, points)))}>Straighten</button>
          </div>}
        </> : <>
          {count ? <>
            <SavedPage page={pages[index]} number={index + 1} />
            <div className="scan-nav">
              <button type="button" aria-label="Previous page" disabled={!index} onClick={() => setIndex(index - 1)}><ChevronLeft /></button>
              <strong aria-live="polite">Page {index + 1} of {count}</strong>
              <button type="button" aria-label="Next page" disabled={index === count - 1} onClick={() => setIndex(index + 1)}><ChevronRight /></button>
            </div>
            <div className="scan-row">
              <button type="button" disabled={!index} onClick={() => reorder(index - 1)}><ArrowLeft />Earlier</button>
              <button type="button" disabled={index === count - 1} onClick={() => reorder(index + 1)}>Later<ArrowRight /></button>
              <button type="button" className="scan-danger" onClick={remove}><Trash2 />Delete</button>
            </div>
          </> : <div className="scan-start">
            <ScanLine size={52} aria-hidden="true" />
            <strong>Start with a photo</strong>
            <p>Fit the whole page in the photo. You can straighten the edges and add more pages.</p>
            <p>JPG, PNG or WebP · Up to 25 MB and 24 megapixels per photo</p>
          </div>}
          {count < maxFiles ? <>
            <input type="file" hidden ref={camera} accept="image/*" capture="environment" onChange={e => load(e.currentTarget)} />
            <input type="file" hidden ref={library} accept="image/jpeg,image/png,image/webp" onChange={e => load(e.currentTarget)} />
            {!!count && <p>Add another page</p>}
            <div className="scan-row">
              <button type="button" className={count ? '' : 'scan-main'} onClick={() => camera.current?.click()}><Camera />Take photo</button>
              <button type="button" onClick={() => library.current?.click()}><Images />Choose photo</button>
            </div>
          </> : <p>Each scan can hold up to {maxFiles} pages.</p>}
          {count ? <>
            <p>For <b>{destination}</b>. Attach one PDF to your draft{ask ? ' or review the images before asking a question' : ''}.</p>
            <div className="scan-row">
              <button type="button" className="scan-main" onClick={() => run(async () => {
                await attach(await fitPdf(pages))
              })}>Attach PDF</button>
              {ask && <button type="button" onClick={() => run(async () => {
                const images = pages.map(({ jpeg }, i) => new File([jpeg], 'Page-' + (i + 1) + '.jpg', { type: jpeg.type }))
                const issue = fileIssue(images)
                if (issue) throw Error(issue)
                await ask(images)
              })}>Ask about it</button>}
            </div>
          </> : <p>Photos stay on this device while you scan.</p>}
        </>}
      </fieldset>
      {busy && <p role="status">Preparing scan…</p>}
      {error && <p role="alert">{error}</p>}
    </dialog>
  )
}
