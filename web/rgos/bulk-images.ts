import type { PendingFile } from './media'
import { decodePhoto } from './sketch-image'

const MiB = 1024 ** 2
const edge = 1536
const limits = {
  chatgpt: { perImage: 10 * MiB, total: 40 * MiB },
  claude: { perImage: 3.75 * MiB, total: 20 * MiB },
}
export type ImageProvider = keyof typeof limits
export type PreparedImage = {
  item: PendingFile
  digest: string
  width: number
  height: number
  thumbnail?: string
}

// Some canvas encoders add eXIf even to a new image. Strip that and all
// optional non-raster chunks. Never carry over the original filename.
function raster(bytes: ArrayBuffer, name: string) {
  const view = new DataView(bytes)
  const chunks = [bytes.slice(0, 8)]
  for (let i = 8; i + 12 <= bytes.byteLength;) {
    const kind = String.fromCharCode(...new Uint8Array(bytes, i + 4, 4))
    const end = i + 12 + view.getUint32(i)
    if (end > bytes.byteLength) break
    if (['IHDR', 'IDAT', 'IEND', 'sRGB'].includes(kind)) chunks.push(bytes.slice(i, end))
    if (kind === 'IEND') return new File(chunks, name, { type: 'image/png' })
    i = end
  }
  throw Error('Could not prepare a private PNG. Try a different image.')
}

async function digest(file: File) {
  const bytes = await crypto.subtle.digest('SHA-256', await file.arrayBuffer())
  return Array.from(new Uint8Array(bytes), (x) => x.toString(16).padStart(2, '0')).join('')
}

function paint(canvas: HTMLCanvasElement, source: ImageBitmap | HTMLCanvasElement, scale: number) {
  canvas.width = Math.max(1, Math.round(source.width * scale))
  canvas.height = Math.max(1, Math.round(source.height * scale))
  const context = canvas.getContext('2d', { alpha: false })
  if (!context) throw Error('Could not prepare an image preview.')
  context.fillStyle = '#ffffff'
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.imageSmoothingQuality = 'high'
  context.drawImage(source, 0, 0, canvas.width, canvas.height)
}

// Keep only small navigation thumbnails. The large preview comes from the
// exact approved File, so paging never decodes a gallery of full-size photos.
function thumbnail(source: ImageBitmap | HTMLCanvasElement) {
  const tile = document.createElement('canvas')
  try {
    paint(tile, source, Math.min(1, 96 / Math.max(source.width, source.height)))
    return tile.toDataURL('image/jpeg', 0.76)
  } finally {
    tile.width = tile.height = 0
  }
}

const changed = 'This image changed. Remove it and attach the original again.'
async function prepare(
  input: PendingFile,
  number: number,
  multiple: boolean,
  budget: number,
  retry: string | undefined,
  signal: AbortSignal,
): Promise<PreparedImage> {
  const name = multiple ? 'image-' + String(number).padStart(2, '0') + '.png' : 'Image review.png'
  if (retry !== undefined) {
    if (input.file.type !== 'image/png' || input.file.size > budget || (await digest(input.file)) !== retry)
      throw Error(changed)
    signal.throwIfAborted()
  }
  const image = await decodePhoto(input.file)
  const canvas = document.createElement('canvas')
  try {
    signal.throwIfAborted()
    if (retry !== undefined) {
      if (Math.max(image.width, image.height) > edge) throw Error(changed)
      return {
        item: input,
        digest: retry,
        width: image.width,
        height: image.height,
        thumbnail: multiple ? thumbnail(image) : undefined,
      }
    }
    // Start at full useful resolution for text-heavy screenshots. Measure the
    // actual PNG size before sacrificing resolution. Redraw from the source.
    let scale = Math.min(1, edge / Math.max(image.width, image.height))
    for (let attempt = 0; attempt < 8; attempt++) {
      paint(canvas, image, scale)
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
      signal.throwIfAborted()
      if (!blob?.size) break
      if (blob.size <= budget) {
        const file = raster(await blob.arrayBuffer(), name)
        return {
          item: { file, key: crypto.randomUUID() },
          digest: await digest(file),
          width: canvas.width,
          height: canvas.height,
          thumbnail: multiple ? thumbnail(canvas) : undefined,
        }
      }
      scale *= Math.min(0.85, 0.94 * Math.sqrt(budget / blob.size))
    }
    throw Error('Could not fit this image. Try a smaller screenshot or fewer images.')
  } finally {
    image.close()
    canvas.width = canvas.height = 0
  }
}

export async function prepareImages(
  files: PendingFile[],
  provider: ImageProvider,
  retry: string[] | undefined,
  signal: AbortSignal,
  progress: (result: PreparedImage) => void,
) {
  if (!files.length || files.length > 100 || files.reduce((n, { file }) => n + file.size, 0) > 250 * MiB)
    throw Error('Choose up to 100 images totaling at most 250 MB.')
  if (retry && (retry.length !== files.length || retry.some((d) => !/^[a-f0-9]{64}$/.test(d))))
    throw Error('The previous image request no longer matches this draft.')
  const { total, perImage } = limits[provider]
  let remaining = total
  for (let i = 0; i < files.length; i++) {
    signal.throwIfAborted()
    // Distribute spare capacity from small images to later images. A retry
    // always reuses the exact approved bytes, regardless of their distribution.
    const budget = Math.min(perImage, retry ? remaining : Math.floor(remaining / (files.length - i)))
    try {
      const result = await prepare(files[i], i + 1, files.length > 1, budget, retry?.[i], signal)
      signal.throwIfAborted()
      remaining -= result.item.file.size
      progress(result)
    } catch (error) {
      signal.throwIfAborted()
      if (files.length <= 1) throw error
      const reason = error instanceof Error ? error.message : 'Could not prepare the preview.'
      throw Error('Image ' + (i + 1) + ' of ' + files.length + '. ' + reason, { cause: error })
    }
  }
}
