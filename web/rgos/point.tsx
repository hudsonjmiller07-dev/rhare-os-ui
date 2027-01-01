import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { Circle, Crop, ImagePlus, Monitor, MoveUpRight, Square, Trash2, Undo2, X } from 'lucide-react'
import { decodePhoto } from './sketch-image'
import {
  bounds, fit, paint, picture, position, redraw, screenStill, usable,
  type Area, type Edit, type Point, type Stroke, type Tool,
} from './point-image'
import './point.css'

const tools = { Circle, Arrow: MoveUpRight, Box: Square, Crop }
const choices = Object.keys(tools) as Tool[]

// The host opens its existing image review with this PNG and question.
// Only the flattened, visible pixels leave this component.
type Props = {
  destination: string
  ask: (image: File, question: string) => void | Promise<void>
  close: () => void
}

function render(canvas: HTMLCanvasElement, image: HTMLCanvasElement, area: Area, marks: Stroke[]) {
  const { x, y, width, height } = area
  if (canvas.width !== width) canvas.width = width
  if (canvas.height !== height) canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw Error('Couldn’t draw the screenshot.')
  ctx.drawImage(image, x, y, width, height, 0, 0, width, height)
  ctx.save()
  ctx.translate(-x, -y)
  const weight = Math.max(1, Math.max(width, height) / 220)
  for (const mark of marks) paint(ctx, mark, weight)
  ctx.restore()
}

function Editor({ image, submit, busy, destination }: {
  destination: string
  image: HTMLCanvasElement
  submit: (canvas: HTMLCanvasElement, question: string) => void
  busy: boolean
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const pointer = useRef<number | null>(null)
  const [tool, setTool] = useState<Tool>('Circle')
  const [history, setHistory] = useState<Edit[]>([])
  const [draft, setDraft] = useState<Stroke>()
  const [cursor, setCursor] = useState<Point>()
  const [question, setQuestion] = useState('')
  const [hint, setHint] = useState('')
  const { area, marks } = useMemo(() => picture(fit(image.width, image.height), history), [image, history])
  const center = position(area, 0.5, 0.5)

  useLayoutEffect(() => {
    render(canvas.current!, image, area, draft ? [...marks, draft] : marks)
  }, [image, area, marks, draft])

  function reset() {
    pointer.current = null
    setDraft(undefined)
    setCursor(undefined)
    setHint('')
  }

  function finish(stroke: Stroke) {
    reset()
    if (!usable(stroke)) {
      setHint('Drag a little farther to ' + (tool === 'Crop' ? 'crop the picture.' : 'make a mark.'))
      return
    }
    setHistory([...history, stroke])
    if (stroke.tool === 'Crop') {
      setTool('Circle')
      setHint('Cropped. Use Undo to restore the edges.')
    }
  }

  function point(event: PointerEvent<HTMLCanvasElement>) {
    const rect = event.currentTarget.getBoundingClientRect()
    return position(area, (event.clientX - rect.left) / rect.width, (event.clientY - rect.top) / rect.height)
  }

  function key(event: KeyboardEvent<HTMLCanvasElement>) {
    if (pointer.current !== null || busy) return
    const current = cursor ?? center
    const dx = Number(event.key === 'ArrowRight') - Number(event.key === 'ArrowLeft')
    const dy = Number(event.key === 'ArrowDown') - Number(event.key === 'ArrowUp')
    if (dx || dy) {
      event.preventDefault()
      const step = event.shiftKey ? 1 : Math.max(1, Math.round(Math.max(area.width, area.height) / 50))
      const next = position(area, (current.x - area.x + step * dx) / area.width,
        (current.y - area.y + step * dy) / area.height)
      setCursor(next)
      if (draft) setDraft({ ...draft, end: next })
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      if (event.repeat) return
      if (draft) {
        finish(draft)
        setCursor(tool === 'Crop' && usable(draft) ? position(bounds(draft), 0.5, 0.5) : current)
      } else {
        setCursor(current)
        setDraft({ tool, start: current, end: current })
      }
    } else if (event.key === 'Escape' && draft) {
      event.preventDefault()
      event.stopPropagation()
      reset()
    }
  }

  const x = 100 * ((cursor ?? center).x - area.x) / area.width
  const y = 100 * ((cursor ?? center).y - area.y) / area.height
  return <>
    <div className="point-tools" role="group" aria-label="Picture tools">
      {choices.map(name => {
        const Icon = tools[name]
        return <button type="button" key={name} aria-pressed={name === tool}
          onClick={() => { reset(); setTool(name) }}><Icon />{name}</button>
      })}
      <button type="button" disabled={!history.length && !draft} onClick={() => {
        if (!draft) setHistory(history.slice(0, -1))
        reset()
      }}><Undo2 />Undo</button>
      <button type="button" disabled={!marks.length} onClick={() => {
        reset()
        setHistory([...history, 'clear'])
      }}><Trash2 />Clear</button>
    </div>
    <div className="point-stage">
      <div className="point-frame" style={{ width: `min(100%, ${100 * area.width / area.height}cqh)` }}>
        <canvas ref={canvas} tabIndex={0} role="application"
          aria-label={tool + ' on screenshot. Move with arrows. Enter to start and finish. Escape to cancel.'}
          onKeyDown={key}
          onFocus={e => { if (e.currentTarget.matches(':focus-visible')) setCursor(center) }}
          onBlur={() => { if (pointer.current === null) reset() }}
          onPointerDown={e => {
            if (!e.isPrimary || e.button !== 0 || busy) return
            const start = point(e)
            e.currentTarget.setPointerCapture(e.pointerId)
            pointer.current = e.pointerId
            setCursor(undefined)
            setHint('')
            setDraft({ tool, start, end: start })
          }}
          onPointerMove={e => {
            if (pointer.current === e.pointerId && draft) setDraft({ ...draft, end: point(e) })
          }}
          onPointerUp={e => {
            if (pointer.current === e.pointerId && draft) finish({ ...draft, end: point(e) })
          }}
          onLostPointerCapture={e => { if (pointer.current === e.pointerId) reset() }}
          onPointerCancel={e => { if (pointer.current === e.pointerId) reset() }}
        />
        {cursor && <span className="point-cursor" style={{ left: x + '%', top: y + '%' }} />}
      </div>
    </div>
    <p role="status">{cursor
      ? `${Math.round(x)}% across, ${Math.round(y)}% down. Arrows move. Enter to ${draft ? 'finish' : 'start'}. Shift for fine steps.`
      : hint || (tool === 'Crop' ? 'Drag around the part you want to keep.' :
        'Drag to mark the picture. Crop out anything private.')}</p>
    <label className="point-question">Your question
      <textarea rows={2} maxLength={16000} value={question} onChange={e => setQuestion(e.target.value)}
        placeholder="What would you like to know?" />
    </label>
    <footer>
      <p>For <b>{destination}</b>. Review before sending.</p>
      <button type="button" className="point-main" disabled={!question.trim() || !!draft}
        onClick={() => submit(canvas.current!, question.trim())}>Ask</button>
    </footer>
  </>
}

export default function PointAtScreen({ destination, ask, close }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const operation = useRef<AbortController | null>(null)
  const [image, setImage] = useState<HTMLCanvasElement>()
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const canCapture = window.isSecureContext && typeof navigator.mediaDevices?.getDisplayMedia === 'function'

  useLayoutEffect(() => {
    const node = dialog.current!
    node.showModal()
    const stop = () => operation.current?.abort()
    window.addEventListener('pagehide', stop)
    return () => {
      stop()
      window.removeEventListener('pagehide', stop)
      node.close()
    }
  }, [])
  useEffect(() => () => { if (image) image.width = image.height = 0 }, [image])

  function cancel() {
    operation.current?.abort()
    close()
  }

  async function run(label: string, action: (signal: AbortSignal) => Promise<void>) {
    if (operation.current) return
    const controller = new AbortController()
    operation.current = controller
    setBusy(label)
    setError('')
    try {
      await action(controller.signal)
    } catch (err) {
      if (controller.signal.aborted) return
      if (err instanceof DOMException) setError('Couldn’t open the picture. Try choosing a screenshot.')
      else setError(err instanceof Error ? err.message : 'Please try again.')
    } finally {
      operation.current = null
      setBusy('')
    }
  }

  function choose(file: File) {
    void run('Opening screenshot…', async signal => {
      const bitmap = await decodePhoto(file)
      try {
        signal.throwIfAborted()
        setImage(redraw(bitmap, bitmap.width, bitmap.height))
      } finally {
        bitmap.close()
      }
    })
  }

  function submit(canvas: HTMLCanvasElement, question: string) {
    void run('Preparing picture…', async signal => {
      const png = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'))
      signal.throwIfAborted()
      if (!png?.size) throw Error('Couldn’t prepare the picture. Try a smaller screenshot.')
      await ask(new File([png], 'Screenshot.png', { type: 'image/png' }), question)
    })
  }

  return (
    <dialog ref={dialog} className="point" aria-label="Ask about my screen"
      onCancel={e => { e.preventDefault(); cancel() }}>
      <header>
        <h2>Ask about my screen</h2>
        <button type="button" aria-label="Close" onClick={cancel}><X /></button>
      </header>
      <fieldset disabled={!!busy}>
        {image ? <Editor destination={destination} image={image} submit={submit} busy={!!busy} /> : <>
          <div className="point-intro">
            <Monitor size={46} aria-hidden="true" />
            <strong>{canCapture ? 'Choose one window or a screenshot' : 'Choose a screenshot'}</strong>
            <p>{canCapture ? 'Sharing stops after one picture. ' : ''}You can crop and mark it here before asking.</p>
          </div>
          {canCapture && <button type="button" className="point-main" onClick={() =>
            run('Waiting for one picture…', async signal => {
              const still = await screenStill(signal)
              signal.throwIfAborted()
              setImage(still)
            })}><Monitor />Take one picture of my screen</button>}
          <input type="file" accept="image/png,image/jpeg,image/webp" hidden ref={input}
            onChange={event => {
              const file = event.currentTarget.files?.[0]
              event.currentTarget.value = ''
              if (file) choose(file)
            }} />
          <button type="button" className={canCapture ? '' : 'point-main'}
            onClick={() => input.current?.click()}><ImagePlus />Choose screenshot</button>
          <p>The picture stays on this device while you edit.</p>
        </>}
      </fieldset>
      {busy && <p role="status">{busy}</p>}
      {error && <p role="alert">{error}</p>}
    </dialog>
  )
}
