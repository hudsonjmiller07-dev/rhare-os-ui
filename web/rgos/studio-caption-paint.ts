import { captionBox, maxSequenceBytes, visibleCues, type CaptionCut } from './studio-cues'

import { wrap } from './studio-wrap'

// Both preview and export use the same small transparent strip. Fit the type
// to the available area before drawing; never truncate a line at the edge.
function draw(ctx: CanvasRenderingContext2D, text: string, top: boolean) {
  const { width: w, height: h } = ctx.canvas
  ctx.clearRect(0, 0, w, h)
  if (!text.trim()) return
  const limit = w * 0.86
  let size = Math.max(1, Math.min(w * 0.058, h * 0.193))
  let lines: string[]
  while (true) {
    ctx.font = '700 ' + size + 'px Geist, sans-serif'
    lines = wrap(ctx, text, limit)
    if ((lines.length * 1.28 + 0.64) * size <= h || size <= 1) break
    size = Math.max(1, size * 0.94)
  }
  const boxWidth = Math.min(
    w * 0.94,
    Math.max(...lines.map((line) => ctx.measureText(line).width)) + size * 1.12,
  )
  const spacing = size * 1.28
  const height = spacing * lines.length + size * 0.64
  const y = top ? 0 : h - height
  ctx.fillStyle = 'rgba(8,10,15,.84)'
  ctx.beginPath()
  ctx.roundRect((w - boxWidth) / 2, y, boxWidth, height, size * 0.33)
  ctx.fill()
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = '#fff'
  lines.forEach((line, i) => ctx.fillText(line, w / 2, y + size * 0.36 + (i + 0.5) * spacing, limit))
}

export function paintCaption(
  ctx: CanvasRenderingContext2D,
  cut: CaptionCut,
  position: number,
  strip: HTMLCanvasElement,
) {
  const cue = cut.captions.find((item) => item.start <= position && position < item.end)
  if (!cue) return
  const box = captionBox(ctx.canvas.width, ctx.canvas.height, cut.placement)
  if (
    strip.width !== box.width ||
    strip.height !== box.height ||
    strip.dataset.text !== cue.text ||
    strip.dataset.direction !== cut.placement
  ) {
    strip.width = box.width
    strip.height = box.height
    draw(strip.getContext('2d')!, cue.text, cut.placement === 'top')
    strip.dataset.text = cue.text
    strip.dataset.direction = cut.placement
  }
  ctx.drawImage(strip, 0, box.top)
}

// One PNG per change, including transparent gaps. No text, markup, font names
// or filter fragments ever enter the render header or FFmpeg command line.
export async function captionStream(cut: CaptionCut, width: number, height: number, signal: AbortSignal) {
  const cues = visibleCues(cut)
  if (!cues.length) return
  const strip = document.createElement('canvas')
  const box = captionBox(width, height, cut.placement)
  strip.width = box.width
  strip.height = box.height
  const ctx = strip.getContext('2d')!
  const parts: Blob[] = []
  const frames: number[] = []
  let empty: Blob | undefined
  let bytes = 0
  const add = async (frame: number, text = '') => {
    signal.throwIfAborted()
    let png = !text ? empty : undefined
    if (!png) {
      draw(ctx, text, cut.placement === 'top')
      png = await new Promise<Blob>((resolve, reject) =>
        strip.toBlob(
          (blob) => (blob ? resolve(blob) : reject(Error('Could not prepare captions.'))),
          'image/png',
        ),
      )
      if (!text) empty = png
    }
    bytes += png.size
    if (bytes > maxSequenceBytes) throw Error('Caption images exceed 12 MB. Try a shorter selection.')
    frames.push(frame)
    parts.push(png)
  }
  let last = 0
  for (const cue of cues) {
    if (cue.start > last) await add(last)
    await add(cue.start, cue.text)
    last = cue.end
  }
  await add(last)
  return { frames, placement: cut.placement, blob: new Blob(parts, { type: 'image/png' }) }
}
