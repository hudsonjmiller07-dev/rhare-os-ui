// The preview, project library and render worker share the same geometry.
// Decisions never include a filter, resolution or other free-form FFmpeg input.
export const shapes = ['original', '9:16', '1:1', '16:9'] as const
export type Framing = {
  shape: (typeof shapes)[number]
  mode: 'fit' | 'fill'
  position: number
}
export const original: Framing = { shape: 'original', mode: 'fit', position: 50 }

export function readFraming(value: unknown): Framing | null {
  if (value === undefined) return { ...original } // Earlier projects and clients.
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== 3)
    return null
  const { shape, mode, position } = value as Framing
  if (
    !shapes.includes(shape) ||
    (mode !== 'fit' && mode !== 'fill') ||
    !Number.isInteger(position) ||
    position < 0 ||
    position > 100
  )
    return null
  return shape === 'original' ? { ...original } : { shape, mode, position }
}

type Dimensions = {
  width: number
  height: number
  // FFmpeg crops coded pixels *after* rotation. A sample aspect ratio can
  // make the display dimensions different from these pixel dimensions.
  pixelWidth?: number
  pixelHeight?: number
}
const even = (n: number) => Math.max(2, Math.round(n / 2) * 2)

export function frameLayout(source: Dimensions, framing: Framing) {
  const { width: w, height: h, pixelWidth = w, pixelHeight = h } = source
  const long = Math.max(w, h)
  const factor = Math.min(1, 1920 / long)
  let width = even(w * factor)
  let height = even(h * factor)
  if (framing.shape === '1:1') {
    width = height = even(Math.min(1080, long))
  } else if (framing.shape !== 'original') {
    // An even multiple of 9:16 stays exact on H.264's 4:2:0 grid.
    const unit = even(Math.min(1920, long) / 16)
    width = unit * (framing.shape === '9:16' ? 9 : 16)
    height = unit * (framing.shape === '9:16' ? 16 : 9)
  }
  const horizontal = w / h > width / height
  const relative = w / h / (width / height)
  const overflow = horizontal ? relative - 1 : 1 / relative - 1
  const different = framing.shape !== 'original' && overflow > 1e-6
  const fill = different && framing.mode === 'fill'
  // Symmetric, chroma-aligned black bars. Keep at least two pixels of picture.
  const margin = (axis: number) =>
    Math.min(Math.floor((axis - 2) / 4), Math.round((axis - axis / (1 + overflow)) / 4)) * 2
  const left = different && !fill && !horizontal ? margin(width) : 0
  const top = different && !fill && horizontal ? margin(height) : 0
  // Crop *before* scaling. A tall panorama must never produce an enormous
  // intermediate image when filling a landscape frame (or vice versa).
  const cropW = fill && horizontal ? Math.max(1, Math.round(pixelWidth / relative)) : pixelWidth
  const cropH = fill && !horizontal ? Math.max(1, Math.round(pixelHeight * relative)) : pixelHeight
  const crop = fill
    ? {
        width: cropW,
        height: cropH,
        x: Math.round(((pixelWidth - cropW) * framing.position) / 100),
        y: Math.round(((pixelHeight - cropH) * framing.position) / 100),
      }
    : undefined
  return {
    width,
    height,
    horizontal,
    overflow,
    different,
    crop,
    left,
    top,
    pictureWidth: width - 2 * left,
    pictureHeight: height - 2 * top,
  }
}
