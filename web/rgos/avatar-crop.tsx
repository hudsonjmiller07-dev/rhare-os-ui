import { useRef, type PointerEvent } from 'react'
import { Minus, Plus, RotateCcw } from 'lucide-react'
import { avatarShape } from './marks'
import { photoLimit, type BotAvatar } from './preferences'

export const frame = 106
export type Crop = { zoom: number; x: number; y: number }
export const centered: Crop = { zoom: 1, x: 0, y: 0 }

// Keep the original in memory only while framing. A bounded, freshly encoded
// JPEG contains the selected pixels without the original file or EXIF metadata.
export function thumbnail(image: ImageBitmap, { zoom, x, y }: Crop) {
  const { width, height } = image
  const side = Math.min(width, height) / zoom
  const clamp = (offset: number, size: number) =>
    Math.min(size - side, Math.max(0, (size - side) / 2 - (offset * side) / frame))
  const sx = clamp(x, width),
    sy = clamp(y, height)
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 160
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#191919'
  ctx.fillRect(0, 0, 160, 160)
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(image, sx, sy, side, side, 0, 0, 160, 160)
  const photo = canvas.toDataURL('image/jpeg', 0.86)
  if (photo.length > photoLimit || !photo.startsWith('data:image/jpeg;base64,')) throw Error()
  return {
    photo,
    crop: {
      zoom,
      x: (((width - side) / 2 - sx) * frame) / side,
      y: (((height - side) / 2 - sy) * frame) / side,
    },
  }
}

export function PhotoCrop({
  shape,
  photo,
  crop,
  adjust,
  generated,
}: {
  shape: BotAvatar['shape']
  photo: string
  crop: Crop
  adjust: (next: Crop, continuous?: boolean) => void | boolean
  generated?: boolean
}) {
  const drag = useRef<{ x: number; y: number; scale: number; moved?: boolean } | null>(null)
  const slider = useRef<boolean | null>(null)
  function move(e: PointerEvent<HTMLDivElement>) {
    const start = drag.current
    if (!start || !e.currentTarget.hasPointerCapture(e.pointerId)) return
    if (
      adjust(
        { ...crop, x: e.clientX * start.scale - start.x, y: e.clientY * start.scale - start.y },
        start.moved,
      ) !== false
    )
      start.moved = true
  }
  return (
    <div className="av-crop">
      <div
        className="av-frame"
        style={avatarShape(shape)}
        role="group"
        aria-label="Position photo with arrow keys"
        tabIndex={0}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId)
          const scale = frame / e.currentTarget.getBoundingClientRect().width
          drag.current = { scale, x: e.clientX * scale - crop.x, y: e.clientY * scale - crop.y }
        }}
        onPointerMove={move}
        onLostPointerCapture={() => {
          drag.current = null
        }}
        onKeyDown={(e) => {
          if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return
          e.preventDefault()
          adjust({
            ...crop,
            x: crop.x + (e.key === 'ArrowLeft' ? -4 : e.key === 'ArrowRight' ? 4 : 0),
            y: crop.y + (e.key === 'ArrowUp' ? -4 : e.key === 'ArrowDown' ? 4 : 0),
          })
        }}
      >
        <img
          alt={generated ? 'Generated avatar preview' : ''}
          src={photo}
          draggable={false}
          width={frame}
          height={frame}
        />
      </div>
      <div className="av-tools">
        <span>Drag to position</span>
        <label>
          <Minus size={15} />
          <input
            type="range"
            min={1}
            max={3}
            step={0.05}
            aria-label="Photo zoom"
            value={crop.zoom}
            onPointerDown={() => {
              slider.current = false
            }}
            onPointerUp={() => {
              slider.current = null
            }}
            onPointerCancel={() => {
              slider.current = null
            }}
            onBlur={() => {
              slider.current = null
            }}
            onChange={(e) => {
              const zoom = Number(e.target.value)
              adjust(
                { zoom, x: (crop.x * zoom) / crop.zoom, y: (crop.y * zoom) / crop.zoom },
                slider.current === true,
              )
              if (slider.current !== null) slider.current = true
            }}
          />
          <Plus size={15} />
        </label>
        <button type="button" onClick={() => adjust(centered)}>
          <RotateCcw size={13} />
          Reset crop
        </button>
      </div>
    </div>
  )
}
