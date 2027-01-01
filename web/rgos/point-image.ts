export type Point = { x: number; y: number }
export type Area = Point & { width: number; height: number }
export type Tool = 'Circle' | 'Arrow' | 'Box' | 'Crop'
export type Stroke = { tool: Tool; start: Point; end: Point }
export type Edit = Stroke | 'clear'

// Keep all edits in source pixels. Resizing the display or undoing a crop
// never changes where a mark points.
export function fit(width: number, height: number): Area {
  if (![width, height].every(n => Number.isSafeInteger(n) && n > 0)) throw Error('No picture available.')
  const scale = Math.min(1, 2048 / Math.max(width, height))
  return { x: 0, y: 0, width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) }
}

export function position(area: Area, x: number, y: number): Point {
  return {
    x: area.x + Math.max(0, Math.min(area.width, Math.round(x * area.width))),
    y: area.y + Math.max(0, Math.min(area.height, Math.round(y * area.height))),
  }
}

export function bounds({ start, end }: Stroke): Area {
  return {
    x: Math.min(start.x, end.x), y: Math.min(start.y, end.y),
    width: Math.abs(end.x - start.x), height: Math.abs(end.y - start.y),
  }
}

export function usable(stroke: Stroke) {
  const { width, height } = bounds(stroke)
  if (stroke.tool === 'Arrow') return Math.hypot(width, height) >= 4
  return Math.min(width, height) >= (stroke.tool === 'Crop' ? 16 : 4)
}

export function picture(original: Area, edits: readonly Edit[]) {
  let area = original
  const marks: Stroke[] = []
  for (const edit of edits) {
    if (edit === 'clear') marks.length = 0
    else if (edit.tool === 'Crop') area = bounds(edit)
    else marks.push(edit)
  }
  return { area, marks }
}

export function paint(ctx: CanvasRenderingContext2D, stroke: Stroke, weight: number) {
  const { start, end, tool } = stroke
  const { x, y, width, height } = bounds(stroke)
  ctx.save()
  ctx.beginPath()
  if (tool === 'Arrow') {
    const dx = end.x - start.x, dy = end.y - start.y
    const angle = Math.atan2(dy, dx)
    const head = Math.min(Math.hypot(dx, dy) * 0.45, weight * 5)
    ctx.moveTo(start.x, start.y)
    ctx.lineTo(end.x, end.y)
    for (const side of [-0.55, 0.55]) {
      ctx.moveTo(end.x, end.y)
      ctx.lineTo(end.x - head * Math.cos(angle + side), end.y - head * Math.sin(angle + side))
    }
  } else if (tool === 'Circle') {
    ctx.ellipse(x + width / 2, y + height / 2, width / 2, height / 2, 0, 0, 2 * Math.PI)
  } else {
    if (tool === 'Crop') ctx.setLineDash([weight * 3, weight * 2])
    ctx.rect(x, y, width, height)
  }
  ctx.lineJoin = ctx.lineCap = 'round'
  ctx.strokeStyle = 'white'
  ctx.lineWidth = weight * 1.65
  ctx.stroke()
  ctx.strokeStyle = tool === 'Crop' ? '#143359' : '#e01842'
  ctx.lineWidth = weight
  ctx.stroke()
  ctx.restore()
}

// Capture a single frame directly into a clean canvas. No recorder, sound,
// or upload. A system chooser can return a stream even after cancellation.
export async function screenStill(signal: AbortSignal) {
  signal.throwIfAborted()
  const options = { video: { displaySurface: 'window' }, audio: false, selfBrowserSurface: 'exclude' }
  const stream = await navigator.mediaDevices.getDisplayMedia(options)
  try {
    signal.throwIfAborted()
    const track = stream.getVideoTracks()[0]
    if (track?.readyState !== 'live') throw Error('Screen sharing ended. Choose a screenshot instead.')
    const video = document.createElement('video')
    video.muted = true
    video.playsInline = true
    const events = new AbortController()
    let timeout: ReturnType<typeof setTimeout> | undefined
    try {
      return await new Promise<HTMLCanvasElement>((resolve, reject) => {
        const once = { signal: events.signal, once: true }
        const fail = () => reject(Error('Couldn’t take a still. Try choosing a screenshot.'))
        timeout = setTimeout(fail, 8000)
        track.addEventListener('ended', fail, once)
        signal.addEventListener('abort', fail, once)
        video.addEventListener('error', fail, once)
        video.addEventListener('loadeddata', () => {
          try {
            signal.throwIfAborted()
            resolve(redraw(video, video.videoWidth, video.videoHeight))
          } catch (error) {
            reject(error)
          }
        }, once)
        video.srcObject = stream
        video.play().catch(fail)
      })
    } finally {
      clearTimeout(timeout)
      events.abort()
      video.srcObject = null
    }
  } finally {
    for (const track of stream.getTracks()) track.stop()
  }
}

export function redraw(source: CanvasImageSource, width: number, height: number) {
  const size = fit(width, height)
  const canvas = document.createElement('canvas')
  canvas.width = size.width
  canvas.height = size.height
  const ctx = canvas.getContext('2d', { alpha: false })
  if (!ctx) throw Error('Couldn’t prepare this picture.')
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height)
  return canvas
}
