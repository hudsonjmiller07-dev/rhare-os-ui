import {
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type Ref,
} from 'react'
import { ImageOff, Maximize2, Minimize2, Minus, Plus } from 'lucide-react'
import './gallery-image.css'

type Point = { x: number; y: number }
type View = Point & { scale: number }
const fit: View = { x: 0, y: 0, scale: 1 }
const maxScale = 8
const bound = (value: number, limit: number) => Math.max(-limit, Math.min(value, limit))
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)

// Keep the same piece of the image under the cursor or the midpoint of
// two fingers. Coordinates are measured from the centre of the viewport.
function zoom(view: View, scale: number, from: Point, to = from) {
  scale = Math.min(maxScale, Math.max(1, scale))
  const ratio = scale / view.scale
  return {
    scale,
    x: to.x - (from.x - view.x) * ratio,
    y: to.y - (from.y - view.y) * ratio,
  }
}

export type ImageControls = {
  key: (event: KeyboardEvent) => boolean
}
type Props = {
  controls: Ref<ImageControls>
  source: string
  name: string
  expanded: boolean
  expand: () => void
  move: (direction: number) => void
  multiple: boolean
}

export function GalleryImage({ controls, source, name, expanded, expand, move, multiple }: Props) {
  const frame = useRef<HTMLDivElement>(null)
  const image = useRef<HTMLImageElement>(null)
  const [ready, show] = useState<'loading' | 'loaded' | 'failed'>('loading')
  const [view, set] = useState(fit)
  const current = useRef(fit)
  const fingers = useRef(new Map<number, Point>())
  const gesture = useRef<{
    from: Point
    start: View
    span: number
    moved: boolean
    pinched?: boolean
  } | null>(null)
  const lastTap = useRef<{ point: Point; time: number } | null>(null)
  function update(next: View) {
    const img = image.current
    const box = frame.current
    if (!img?.naturalWidth || !box) return
    const w = box.clientWidth
    const h = box.clientHeight
    const factor = Math.min(w / img.naturalWidth, h / img.naturalHeight) * next.scale
    const pose = {
      scale: next.scale,
      x: bound(next.x, Math.max(0, (img.naturalWidth * factor - w) / 2)),
      y: bound(next.y, Math.max(0, (img.naturalHeight * factor - h) / 2)),
    }
    current.current = pose
    set(pose)
  }
  useLayoutEffect(() => {
    const el = frame.current!
    const observer = new ResizeObserver(() => update(current.current))
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  function scaleBy(factor: number) {
    update(zoom(current.current, current.current.scale * factor, fit))
  }
  useImperativeHandle(controls, () => ({
    key(event) {
      if (event.key === 'f' || event.key === 'F') {
        if (!event.repeat) expand()
      } else if (ready !== 'loaded') return false
      else if (event.key === '+' || event.key === '=') scaleBy(1.5)
      else if (event.key === '-') scaleBy(1 / 1.5)
      else if (event.key === '0') update(fit)
      else if (view.scale > 1 && event.target === frame.current && event.key.startsWith('Arrow')) {
        const delta = event.shiftKey ? 160 : 48
        const x = event.key === 'ArrowLeft' ? delta : event.key === 'ArrowRight' ? -delta : 0
        const y = event.key === 'ArrowUp' ? delta : event.key === 'ArrowDown' ? -delta : 0
        update({ ...view, x: view.x + x, y: view.y + y })
      } else return false
      return true
    },
  }))
  function point(e: PointerEvent<HTMLDivElement>) {
    const box = e.currentTarget.getBoundingClientRect()
    return { x: e.clientX - box.left - box.width / 2, y: e.clientY - box.top - box.height / 2 }
  }
  function sample() {
    const [a, b] = fingers.current.values()
    return b
      ? { from: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, span: Math.max(1, distance(a, b)) }
      : { from: a, span: 0 }
  }
  function start(e: PointerEvent<HTMLDivElement>) {
    if (e.button !== 0 || fingers.current.size >= 2) return
    if (e.isTrusted) e.currentTarget.setPointerCapture(e.pointerId)
    fingers.current.set(e.pointerId, point(e))
    gesture.current = { ...sample(), start: current.current, moved: fingers.current.size > 1 }
  }
  function drag(e: PointerEvent<HTMLDivElement>) {
    const g = gesture.current
    if (!g || !fingers.current.has(e.pointerId)) return
    fingers.current.set(e.pointerId, point(e))
    const { from, span } = sample()
    if (distance(g.from, from) > 6) g.moved = true
    if (span && g.span) update(zoom(g.start, (g.start.scale * span) / g.span, g.from, from))
    else if (g.moved && g.start.scale > 1)
      update({ scale: g.start.scale, x: g.start.x + from.x - g.from.x, y: g.start.y + from.y - g.from.y })
  }
  function finish(e: PointerEvent<HTMLDivElement>) {
    const g = gesture.current
    if (!g || !fingers.current.delete(e.pointerId)) return
    gesture.current = null
    if (fingers.current.size) {
      // Lifting one finger after pinching may continue as a pan, never a swipe.
      gesture.current = { ...sample(), start: current.current, moved: true, pinched: true }
      lastTap.current = null
      return
    }
    if (e.type !== 'pointerup' || g.pinched) return
    const end = point(e)
    const dx = end.x - g.from.x
    const dy = end.y - g.from.y
    if (g.moved || distance(g.from, end) > 6) {
      lastTap.current = null
      if (g.start.scale === 1 && Math.abs(dx) > Math.max(42, Math.abs(dy) * 1.5)) move(dx < 0 ? 1 : -1)
      return
    }
    const previous = lastTap.current
    if (
      e.pointerType === 'mouse' ||
      (previous && e.timeStamp - previous.time < 340 && distance(previous.point, end) < 34)
    ) {
      lastTap.current = null
      update(current.current.scale === 1 ? zoom(fit, 2.5, end) : fit)
    } else lastTap.current = { point: end, time: e.timeStamp }
  }
  const loaded = ready === 'loaded'
  return (
    <div className="gallery-canvas">
      <div
        className="cf-stage gallery-image"
        ref={frame}
        role="group"
        tabIndex={0}
        aria-label="Image viewer"
        aria-description="Click or double-tap to zoom. Use plus and minus to zoom, zero to fit, and arrow keys to pan when zoomed. F toggles full window."
        data-zoomed={view.scale > 1}
        onPointerDown={start}
        onPointerMove={drag}
        onPointerUp={finish}
        onPointerCancel={finish}
        onLostPointerCapture={finish}
      >
        {ready === 'failed' ? (
          <>
            <ImageOff size={28} />
            <p role="status">Preview unavailable. Try downloading the original.</p>
          </>
        ) : (
          <img
            ref={image}
            src={source}
            alt={name}
            draggable={false}
            decoding="async"
            onLoad={() => show('loaded')}
            onError={() => show('failed')}
            style={{
              transform: 'translate3d(' + view.x + 'px,' + view.y + 'px,0) scale(' + view.scale + ')',
            }}
          />
        )}
        {ready === 'loading' && <p role="status">Loading image…</p>}
      </div>
      <div className="gallery-tools">
        <span className="gallery-hint gallery-touch">
          {view.scale > 1 ? 'Drag to pan' : multiple ? 'Swipe ↔' : 'Pinch'}
        </span>
        <span className="gallery-hint gallery-pointer">
          {view.scale > 1
            ? 'Drag to pan · Click to fit'
            : multiple
              ? 'Click to zoom · ← → to browse'
              : 'Click to zoom'}
        </span>
        <div className="gallery-zoom" role="group" aria-label="Image zoom">
          <button
            className="icon"
            aria-label="Zoom out"
            title="Zoom out (−)"
            disabled={!loaded || view.scale <= 1}
            onClick={() => scaleBy(1 / 1.5)}
          >
            <Minus size={16} />
          </button>
          <button
            aria-label="Fit image"
            title="Fit image (0)"
            disabled={!loaded}
            onClick={() => update(fit)}
          >
            <span aria-live="polite">{view.scale === 1 ? 'Fit' : Math.round(view.scale * 100) + '%'}</span>
          </button>
          <button
            className="icon"
            aria-label="Zoom in"
            title="Zoom in (+)"
            disabled={!loaded || view.scale >= maxScale}
            onClick={() => scaleBy(1.5)}
          >
            <Plus size={16} />
          </button>
        </div>
        <button
          className="icon"
          aria-label={expanded ? 'Restore image' : 'Expand image'}
          title={expanded ? 'Restore (F)' : 'Full window (F)'}
          onClick={expand}
        >
          {expanded ? <Minimize2 size={17} /> : <Maximize2 size={17} />}
        </button>
      </div>
    </div>
  )
}
