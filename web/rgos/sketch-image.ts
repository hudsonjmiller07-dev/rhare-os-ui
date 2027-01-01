// Never decode a URL, an SVG, or an image based only on its extension.
// Check the declared pixel count before allocating the decoded bitmap.
export function isPhoto(file: File) {
  return /^image\/(jpeg|png|webp)$/.test(file.type)
}

function dimensions(file: File, bytes: DataView) {
  if (bytes.byteLength < 30) return
  if (
    file.type === 'image/png' &&
    bytes.getUint32(0) === 0x89504e47 &&
    bytes.getUint32(4) === 0x0d0a1a0a &&
    bytes.getUint32(8) === 13 &&
    bytes.getUint32(12) === 0x49484452
  )
    return [bytes.getUint32(16), bytes.getUint32(20)]
  if (file.type === 'image/webp' && bytes.getUint32(0) === 0x52494646 && bytes.getUint32(8) === 0x57454250) {
    const format = bytes.getUint32(12)
    // VP8X canvas, VP8L packed dimensions, or a VP8 key frame.
    if (format === 0x56503858) {
      const size = (offset: number) => bytes.getUint16(offset, true) + (bytes.getUint8(offset + 2) << 16) + 1
      return [size(24), size(27)]
    }
    if (format === 0x5650384c && bytes.getUint8(20) === 0x2f) {
      const packed = bytes.getUint32(21, true)
      return [(packed & 0x3fff) + 1, ((packed >>> 14) & 0x3fff) + 1]
    }
    if (format === 0x56503820 && (bytes.getUint32(22) & 0xffffff) === 0x9d012a)
      return [bytes.getUint16(26, true) & 0x3fff, bytes.getUint16(28, true) & 0x3fff]
  }
  if (file.type === 'image/jpeg' && bytes.getUint16(0) === 0xffd8) {
    let i = 2
    while (i + 9 <= bytes.byteLength && bytes.getUint8(i++) === 0xff) {
      const tag = bytes.getUint8(i++)
      if (tag === 0xff) {
        i--
        continue
      }
      const length = bytes.getUint16(i)
      if (tag === 0xda || tag === 0xd9 || length < 2) return
      if (tag >= 0xc0 && tag <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(tag) && length >= 7)
        return [bytes.getUint16(i + 5), bytes.getUint16(i + 3)]
      i += length
    }
  }
}

export async function decodePhoto(file: File, maxPixels = 24_000_000): Promise<ImageBitmap> {
  if (!isPhoto(file) || !file.size || file.size > 25 * 1024 ** 2)
    throw Error('Choose a JPG, PNG or WebP up to 25 MB.')
  const bytes = new DataView(await file.slice(0, file.type === 'image/jpeg' ? 1024 ** 2 : 32).arrayBuffer())
  const [width, height] = dimensions(file, bytes) ?? []
  if (!width || !height) throw Error('Couldn’t read this image. Try a standard JPG, PNG or WebP.')
  if (width * height > maxPixels || Math.max(width, height) > 32768)
    throw Error('Choose an image up to 24 megapixels and 32,768 pixels per side.')
  const image = await createImageBitmap(file).catch(() => {
    throw Error('Couldn’t open that image. Try another file.')
  })
  // A camera orientation can legitimately interchange width and height.
  if (!(
    (image.width === width && image.height === height) ||
    (image.width === height && image.height === width)
  )) {
    image.close()
    throw Error('Couldn’t verify the image size.')
  }
  return image
}
