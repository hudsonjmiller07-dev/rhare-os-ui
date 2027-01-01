import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type PointerEvent } from 'react'
import {
  Undo2,
  Redo2,
  X,
  Check,
  Eraser,
  Trash2,
  PencilLine,
  MoveUpRight,
  Square,
  Circle,
  ImagePlus,
  LoaderCircle,
} from 'lucide-react'
import { Overlay } from './marks'
import { decodePhoto } from './sketch-image'
import './sketch.css'

const swatches = [
  ['Ink', '#141823'],
  ['White', '#ffffff'],
  ['Red', '#ef3c46'],
  ['Orange', '#f8a221'],
  ['Green', '#009878'],
  ['Blue', '#1c65ea'],
  ['Violet', '#8153ed'],
]
const tools = { Pen: PencilLine, Arrow: MoveUpRight, Circle, Box: Square, Eraser }
type Tool = keyof typeof tools
type Point = [number, number]
type Mark = { tool: Tool; color: string; width: number; points: Point[] }
type Change = Mark | 'clear'
type Photo = { file: File; image: HTMLCanvasElement; scaled: boolean }

async function background(file: File): Promise<Photo> {
  const bitmap = await decodePhoto(file)
  try {
    const scale = Math.min(1, 2048 / Math.max(bitmap.width, bitmap.height))
    const image = document.createElement('canvas')
    image.width = Math.max(1, Math.round(bitmap.width * scale))
    image.height = Math.max(1, Math.round(bitmap.height * scale))
    const ctx = image.getContext('2d')
    if (!ctx) throw Error('Couldn’t prepare this photo. Try a smaller image.')
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(bitmap, 0, 0, image.width, image.height)
    return { file, image, scaled: scale < 1 }
  } finally {
    bitmap.close()
  }
}

function outputName(file?: File) {
  if (!file) return 'Sketch.png'
  const stem = file.name
    .normalize('NFC')
    .replace(/(?:-marked)?\.[^.]*$/i, '')
    .replace(/[\p{Cc}\p{Cs}\p{Bidi_Control}/\\]/gu, '')
    .trim()
  return (Array.from(stem).slice(0, 56).join('') || 'Image') + '-marked.png'
}

function paint(ctx: CanvasRenderingContext2D, mark: Mark) {
  const { tool, color, width, points } = mark
  const [x, y] = points[0]
  const [endX, endY] = points.at(-1)!
  const dx = endX - x,
    dy = endY - y
  ctx.globalCompositeOperation = tool === 'Eraser' ? 'destination-out' : 'source-over'
  ctx.strokeStyle = color
  ctx.lineWidth = width
  ctx.lineCap = ctx.lineJoin = 'round'
  ctx.beginPath()
  if (tool === 'Circle') {
    ctx.ellipse(x + dx / 2, y + dy / 2, Math.abs(dx / 2), Math.abs(dy / 2), 0, 0, 2 * Math.PI)
  } else if (tool === 'Box') {
    ctx.rect(x, y, dx, dy)
  } else if (tool === 'Arrow') {
    const angle = Math.atan2(dy, dx)
    const head = Math.min(Math.hypot(dx, dy) * 0.46, width * 4)
    ctx.moveTo(x, y)
    ctx.lineTo(endX, endY)
    for (const side of [-0.55, 0.55]) {
      ctx.moveTo(endX, endY)
      ctx.lineTo(endX - head * Math.cos(angle + side), endY - head * Math.sin(angle + side))
    }
  } else {
    ctx.moveTo(x, y)
    if (points.length === 1) ctx.lineTo(x + 0.01, y)
    for (let i = 1; i < points.length; i++) ctx.lineTo(...points[i])
  }
  ctx.stroke()
}

// Erasing affects only the transparent ink. Draw the immutable original
// behind that layer last, so even a translucent photo keeps its exact alpha.
function render(canvas: HTMLCanvasElement, photo: Photo | undefined, marks: Change[], active?: Mark) {
  const ctx = canvas.getContext('2d')!
  ctx.clearRect(0, 0, canvas.width, canvas.height)
  for (let i = marks.lastIndexOf('clear') + 1; i < marks.length; i++) {
    const item = marks[i]
    if (item !== 'clear') paint(ctx, item)
  }
  if (active) paint(ctx, active)
  ctx.globalCompositeOperation = 'destination-over'
  if (photo) ctx.drawImage(photo.image, 0, 0)
  else {
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
  }
  ctx.globalCompositeOperation = 'source-over'
}

function point(e: PointerEvent<HTMLCanvasElement>): Point {
  const el = e.currentTarget
  const rect = el.getBoundingClientRect()
  return [
    Math.min(el.width, Math.max(0, ((e.clientX - rect.left) / rect.width) * el.width)),
    Math.min(el.height, Math.max(0, ((e.clientY - rect.top) / rect.height) * el.height)),
  ]
}

export function Sketch({
  source,
  attach,
  close,
}: {
  source?: File
  attach: (file: File) => void | boolean
  close: () => void
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const active = useRef<{ id: number; mark: Mark } | null>(null)
  const frame = useRef(0)
  const live = useRef(false)
  const [file, choose] = useState(source)
  const [photo, show] = useState<Photo>()
  const [marks, store] = useState<Change[]>([])
  const [redo, setRedo] = useState<Change[]>([])
  const [color, select] = useState(source ? swatches[2][1] : swatches[0][1])
  const [tool, setTool] = useState<Tool>('Pen')
  const [width, resize] = useState(8)
  const [error, report] = useState('')
  const [drawing, drag] = useState(false)
  const [saving, savePending] = useState(false)
  const loading = !!file && file !== photo?.file && !error
  const busy = loading || drawing || saving
  const hasInk = marks.length > 0 && marks.at(-1) !== 'clear'
  const w = photo?.image.width ?? 1440,
    h = photo?.image.height ?? 1080
  const unavailable = !!file && !photo

  useLayoutEffect(() => {
    live.current = true
    return () => {
      live.current = false
      cancelAnimationFrame(frame.current)
    }
  }, [])
  useEffect(() => {
    if (!file) return
    let current = true
    background(file).then(
      (image) => {
        if (current) show(image)
      },
      (error) => {
        if (!current) return
        if (!source) choose(undefined)
        report(error instanceof Error ? error.message : 'Couldn’t open that image.')
      },
    )
    return () => {
      current = false
    }
  }, [file, source])
  useLayoutEffect(() => {
    if (canvas.current) render(canvas.current, photo, marks)
  }, [marks, photo, file])

  function changeBackground(next?: File) {
    if (source || busy || hasInk) return
    report('')
    choose(next)
    show(undefined)
    store([])
    setRedo([])
    setTool('Pen')
    select(next ? swatches[2][1] : swatches[0][1])
  }
  function commit(item: Change) {
    store([...marks, item])
    setRedo([])
    report('')
  }
  function step(back: boolean) {
    if (busy) return
    if (back && marks.length) {
      store(marks.slice(0, -1))
      setRedo([...redo, marks.at(-1)!])
    } else if (!back && redo.length) {
      store([...marks, redo.at(-1)!])
      setRedo(redo.slice(0, -1))
    }
  }
  // Safari can send the next key to the dialog itself once the previous
  // button becomes disabled. Keep undo available while Draw owns the canvas.
  const shortcuts = useEffectEvent((e: KeyboardEvent) => {
    if (e.defaultPrevented || !canvas.current || (!e.metaKey && !e.ctrlKey)) return
    const key = e.key.toLowerCase()
    if (key !== 'z' && key !== 'y') return
    e.preventDefault()
    step(key === 'z' && !e.shiftKey)
  })
  useEffect(() => {
    window.addEventListener('keydown', shortcuts)
    return () => window.removeEventListener('keydown', shortcuts)
  }, [])
  function start(e: PointerEvent<HTMLCanvasElement>) {
    if (!e.isPrimary || e.button !== 0 || active.current || busy || (tool === 'Eraser' && !hasInk)) return
    if (marks.length - marks.lastIndexOf('clear') > 512)
      return report('Drawing limit reached. Undo a mark or attach your drawing.')
    e.currentTarget.setPointerCapture(e.pointerId)
    const thickness = Math.max(1, (width * Math.max(w, h)) / 1024)
    active.current = {
      id: e.pointerId,
      mark: { tool, color, width: tool === 'Eraser' ? thickness * 4 : thickness, points: [point(e)] },
    }
    drag(true)
    render(e.currentTarget, photo, marks, active.current.mark)
  }
  function move(e: PointerEvent<HTMLCanvasElement>) {
    if (!active.current || active.current.id !== e.pointerId) return
    const { points, tool } = active.current.mark
    const next = point(e)
    const last = points.at(-1)!
    if (next[0] === last[0] && next[1] === last[1]) return
    if (tool === 'Pen' || tool === 'Eraser') {
      if (points.length >= 4096) active.current.mark.points = points.filter((_, i) => i % 2 === 0)
      active.current.mark.points.push(next)
    } else points[1] = next
    if (!frame.current)
      frame.current = requestAnimationFrame(() => {
        frame.current = 0
        if (canvas.current && active.current) render(canvas.current, photo, marks, active.current.mark)
      })
  }
  function finish(e: PointerEvent<HTMLCanvasElement>, save = false) {
    if (active.current?.id !== e.pointerId) return
    if (save) move(e)
    const { mark } = active.current
    active.current = null
    cancelAnimationFrame(frame.current)
    frame.current = 0
    drag(false)
    if (save && (mark.points.length > 1 || mark.tool === 'Pen' || mark.tool === 'Eraser')) commit(mark)
    else render(e.currentTarget, photo, marks)
  }
  function save() {
    if (busy || !canvas.current || !hasInk) return
    savePending(true)
    report('')
    canvas.current.toBlob((blob) => {
      if (!live.current) return
      savePending(false)
      if (!blob || blob.size > 25 * 1024 ** 2) return report('Couldn’t save your image. Try a smaller photo.')
      if (attach(new File([blob], outputName(file), { type: 'image/png' })) === false)
        report('The draft changed. Close Draw and try again.')
    }, 'image/png')
  }

  return (
    <Overlay label="Draw" variant="media-panel markup" close={close}>
      <div
        className="mk-body"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault()
          if (!source && !busy && !hasInk && e.dataTransfer.files[0])
            changeBackground(e.dataTransfer.files[0])
        }}
      >
        <header>
          <strong>{source ? 'Mark up image' : 'Draw'}</strong>
          <button
            className="icon"
            aria-label="Undo stroke"
            title="Undo"
            disabled={busy || !marks.length}
            onClick={() => step(true)}
          >
            <Undo2 size={18} />
          </button>
          <button
            className="icon"
            aria-label="Redo stroke"
            title="Redo"
            disabled={busy || !redo.length}
            onClick={() => step(false)}
          >
            <Redo2 size={18} />
          </button>
          <button
            className="icon"
            aria-label="Clear drawing"
            title="Clear drawing"
            disabled={busy || !hasInk}
            onClick={() => commit('clear')}
          >
            <Trash2 size={17} />
          </button>
          <button className="icon" aria-label="Close drawing" onClick={close}>
            <X size={19} />
          </button>
        </header>
        <div className="mk-source">
          {!source && !file ? (
            <>
              <input
                ref={fileInput}
                hidden
                type="file"
                accept="image/png,image/jpeg,image/webp"
                aria-label="Drawing background"
                onChange={(e) => {
                  const photo = e.target.files?.[0]
                  e.target.value = ''
                  if (photo) changeBackground(photo)
                }}
              />
              <button className="pill" disabled={busy || hasInk} onClick={() => fileInput.current?.click()}>
                <ImagePlus size={16} />
                Choose image
              </button>
              <span>{hasInk ? 'Clear first to add a photo' : 'JPG, PNG or WebP'}</span>
            </>
          ) : (
            <>
              <bdi>{file?.name}</bdi>
              {photo && (
                <span>
                  {photo.scaled ? 'Resized · ' : ''}
                  {w} × {h}
                </span>
              )}
              {!source && (
                <button
                  className="icon"
                  aria-label="Remove background image"
                  disabled={busy || hasInk}
                  onClick={() => changeBackground()}
                >
                  <X size={16} />
                </button>
              )}
            </>
          )}
        </div>
        {unavailable ? (
          loading && (
            <div className="mk-loading" role="status">
              <LoaderCircle className="spin" size={20} />
              Opening image…
            </div>
          )
        ) : (
          <div className="mk-stage">
            <canvas
              ref={canvas}
              width={w}
              height={h}
              style={{ width: 'min(100%, calc(max(124px, 100dvh - var(--mk-controls)) * ' + w / h + '))' }}
              aria-label="Drawing canvas"
              onPointerDown={start}
              onPointerMove={move}
              onPointerUp={(e) => finish(e, true)}
              onLostPointerCapture={(e) => finish(e)}
              onPointerCancel={(e) => finish(e)}
            />
          </div>
        )}
        {error && <p role="alert">{error}</p>}
        {!unavailable && (
          <>
            <div className="mk-toolbar">
              <div role="group" aria-label="Drawing tools" className="mk-tools">
                {(Object.keys(tools) as Tool[]).map((name) => {
                  const Icon = tools[name]
                  return (
                    <button
                      key={name}
                      className="icon"
                      aria-label={name}
                      title={name}
                      aria-pressed={tool === name}
                      disabled={busy}
                      onClick={() => setTool(name)}
                    >
                      <Icon size={18} />
                    </button>
                  )
                })}
              </div>
              <div role="group" aria-label="Ink color" className="mk-swatches">
                {swatches.map(([name, ink]) => (
                  <button
                    key={name}
                    aria-label={name + ' pen'}
                    title={name}
                    disabled={busy}
                    aria-pressed={tool !== 'Eraser' && ink === color}
                    onClick={() => {
                      if (tool === 'Eraser') setTool('Pen')
                      select(ink)
                    }}
                  >
                    <span style={{ backgroundColor: ink }} />
                  </button>
                ))}
              </div>
            </div>
            <footer>
              <label title="Line width">
                <span>
                  <i
                    style={{
                      width: Math.max(3, width * 0.7),
                      backgroundColor: tool === 'Eraser' ? 'var(--muted)' : color,
                    }}
                  />
                </span>
                <input
                  type="range"
                  min={2}
                  max={32}
                  disabled={busy}
                  value={width}
                  aria-label="Line width"
                  onChange={(e) => resize(Number(e.target.value))}
                />
              </label>
              <button className="pill primary" disabled={busy || !hasInk} onClick={save}>
                {saving ? <LoaderCircle className="spin" size={16} /> : <Check size={16} />}
                {source ? 'Replace in draft' : file ? 'Attach image' : 'Attach drawing'}
              </button>
            </footer>
            {file && (
              <p className="mk-note">Saves a still PNG to your draft. The original file stays unchanged.</p>
            )}
          </>
        )}
      </div>
    </Overlay>
  )
}
