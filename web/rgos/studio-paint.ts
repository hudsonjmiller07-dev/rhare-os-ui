import { wrap } from './studio-wrap.ts'
import type { Layer } from './studio-project'
const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v))
export type Bounds = {
  id: string
  x: number
  y: number
  width: number
  height: number
}
export function paint(ctx: CanvasRenderingContext2D, layer: Layer) {
  const { width: w, height: h } = ctx.canvas
  const x = (w * layer.x) / 100,
    y = (h * layer.y) / 100
  ctx.save()
  let rect: Bounds
  if (layer.image) {
    const scale = (Math.min(w / layer.image.width, h / layer.image.height) * layer.size) / 100
    const width = layer.image.width * scale,
      height = layer.image.height * scale
    rect = {
      id: layer.id,
      x: clamp(x - width / 2, 0, w - width),
      y: clamp(y - height / 2, 0, h - height),
      width,
      height,
    }
    ctx.globalAlpha = (layer.opacity ?? 100) / 100
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(layer.image, rect.x, rect.y, width, height)
  } else {
    let size = (Math.min(h, w) * layer.size) / 100
    ctx.textBaseline = 'middle'
    ctx.textAlign = 'center'
    // Wrap long titles in both previews and the raster sent to FFmpeg. Only
    // reduce the requested size when a fourth line or the frame won't fit.
    const text = layer.text.trim()
    let lines: string[]
    for (;;) {
      ctx.font = '700 ' + size + 'px Geist, sans-serif'
      lines = ctx.measureText(text).width <= w - size * 1.3 ? [text] : wrap(ctx, text, w - size * 1.3)
      if ((lines.length <= 3 && (lines.length * 1.18 + 0.72) * size <= h) || size <= 1) break
      size = Math.max(1, size * 0.9)
    }
    const width = Math.min(Math.max(...lines.map((line) => ctx.measureText(line).width)), w - size * 1.3)
    const spacing = 1.18 * size
    const height = (lines.length - 1) * spacing + size * 1.6
    const cx = clamp(x, width / 2 + size * 0.55, w - width / 2 - size * 0.55),
      cy = clamp(y, height / 2 + size * 0.15, h - height / 2 - size * 0.15)
    rect = {
      id: layer.id,
      x: cx - width / 2 - size * 0.42,
      y: cy - height / 2,
      width: width + size * 0.84,
      height,
    }
    if (layer.style !== 'title') {
      ctx.fillStyle = layer.style === 'accent' ? '#caff72' : 'rgba(11,12,15,.85)'
      ctx.beginPath()
      ctx.roundRect(rect.x, rect.y, rect.width, rect.height, size * 0.25)
      ctx.fill()
    } else {
      ctx.shadowColor = '#000b'
      ctx.shadowBlur = size * 0.18
      ctx.shadowOffsetY = size * 0.05
    }
    ctx.fillStyle = layer.style === 'accent' ? '#141519' : 'white'
    lines.forEach((line, i) =>
      ctx.fillText(line, cx, cy + size * 0.03 + (i - (lines.length - 1) / 2) * spacing, width),
    )
  }
  ctx.restore()
  return rect
}
