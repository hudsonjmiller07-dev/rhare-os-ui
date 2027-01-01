// Coordinates are fractions of the oriented photo, clockwise from the top left.
export type Point = { x: number; y: number }
export type Corners = [Point, Point, Point, Point]
export type Raster = { width: number; height: number; data: Uint8ClampedArray<ArrayBuffer> }
export type ScanPage = { width: number; height: number; jpeg: Blob }

export const fullPage: Corners = [
  { x: 0, y: 0 },
  { x: 1, y: 0 },
  { x: 1, y: 1 },
  { x: 0, y: 1 },
]

export function validCorners(points: Corners) {
  return points.every(({ x, y }, i) => {
    const b = points[(i + 1) % 4]
    const c = points[(i + 2) % 4]
    // Reject crossed edges, reversed winding and nearly flat triangles.
    return x >= 0 && x <= 1 && y >= 0 && y <= 1 &&
      (b.x - x) * (c.y - y) - (b.y - y) * (c.x - x) > 0.0001
  })
}

export function straighten(source: Raster, points: Corners): Raster {
  if (!validCorners(points)) throw Error('Move the corners apart and keep the edges from crossing.')
  const { width: w, height: h, data } = source
  const [a, b, c, d] = points.map(({ x, y }) => ({ x: x * (w - 1), y: y * (h - 1) }))
  const distance = (p: Point, q: Point) => Math.hypot(p.x - q.x, p.y - q.y)
  const width = 1 + Math.round(Math.max(distance(a, b), distance(d, c)))
  const height = 1 + Math.round(Math.max(distance(a, d), distance(b, c)))
  if (Math.min(width, height) < 2 || Math.min(w, h) < 2) throw Error('Choose a larger area.')

  // Map the unit square back into the photo with a projective transform.
  // The denominator corrects perspective. For a parallelogram it is 1.
  const bx = b.x - c.x, by = b.y - c.y
  const dx = d.x - c.x, dy = d.y - c.y
  const sx = a.x - b.x + c.x - d.x, sy = a.y - b.y + c.y - d.y
  const det = bx * dy - by * dx
  const g = (sx * dy - sy * dx) / det
  const k = (bx * sy - by * sx) / det
  const ux = b.x * (1 + g) - a.x, uy = b.y * (1 + g) - a.y
  const vx = d.x * (1 + k) - a.x, vy = d.y * (1 + k) - a.y
  const out = new Uint8ClampedArray(width * height * 4)
  let offset = 0
  for (let row = 0; row < height; row++) {
    const v = row / (height - 1)
    for (let col = 0; col < width; col++) {
      const u = col / (width - 1)
      const z = 1 + g * u + k * v
      const x = Math.max(0, Math.min(w - 1, (a.x + ux * u + vx * v) / z))
      const y = Math.max(0, Math.min(h - 1, (a.y + uy * u + vy * v) / z))
      // Bilinear sampling, including the last row and column.
      const left = Math.min(w - 2, Math.floor(x)), top = Math.min(h - 2, Math.floor(y))
      const fx = x - left, fy = y - top
      const i = 4 * (top * w + left), j = i + 4 * w
      for (let channel = 0; channel < 3; channel++) {
        const upper = data[i + channel] * (1 - fx) + data[i + 4 + channel] * fx
        const lower = data[j + channel] * (1 - fx) + data[j + 4 + channel] * fx
        out[offset++] = upper * (1 - fy) + lower * fy
      }
      out[offset++] = 255
    }
  }
  return { width, height, data: out }
}

// Local contrast keeps text legible when one side of the paper is in shadow.
// Rolling column sums keep the extra storage small on phones.
export function blackAndWhite({ width, height, data }: Raster): Raster {
  const gray = new Uint8ClampedArray(width * height)
  for (let i = 0; i < gray.length; i++) {
    gray[i] = 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2]
  }
  const out = new Uint8ClampedArray(data.length)
  const radius = Math.max(2, Math.round(Math.min(width, height) / 40))
  const sums = new Int32Array(width)
  function addRow(y: number, sign: number) {
    if (y < 0 || y >= height) return
    for (let x = 0; x < width; x++) sums[x] += sign * gray[y * width + x]
  }
  for (let y = 0; y < radius; y++) addRow(y, 1)
  for (let y = 0; y < height; y++) {
    addRow(y + radius, 1)
    addRow(y - radius - 1, -1)
    const rows = Math.min(height, y + radius + 1) - Math.max(0, y - radius)
    let sum = 0
    for (let x = 0; x < Math.min(width, radius); x++) sum += sums[x]
    for (let x = 0; x < width; x++) {
      if (x + radius < width) sum += sums[x + radius]
      if (x > radius) sum -= sums[x - radius - 1]
      const cols = Math.min(width, x + radius + 1) - Math.max(0, x - radius)
      const i = y * width + x
      const ink = gray[i] < Math.max(65, sum / (rows * cols) - 12)
      out[i * 4] = out[i * 4 + 1] = out[i * 4 + 2] = ink ? 0 : 255
      out[i * 4 + 3] = 255
    }
  }
  return { width, height, data: out }
}

export function movePage<T>(pages: readonly T[], from: number, to: number) {
  if (![from, to].every(i => Number.isInteger(i) && i >= 0 && i < pages.length))
    throw Error('Choose a page in this scan.')
  const result = pages.slice()
  result.splice(to, 0, ...result.splice(from, 1))
  return result
}

// Only use freshly drawn JPEGs. Keep the binary streams as blobs so combining
// many pages doesn't require another full copy in JavaScript memory.
export function scanPdf(pages: readonly ScanPage[]) {
  if (!pages.length) throw Error('Add a page first.')
  const parts: BlobPart[] = []
  const offsets: number[] = []
  let size = 0
  function write(part: string | Blob) {
    parts.push(part)
    size += typeof part === 'string' ? part.length : part.size // PDF syntax below is ASCII.
  }
  function object(body: string, stream?: Blob | string) {
    offsets.push(size)
    write(offsets.length + ' 0 obj\n<< ' + body + ' >>\n')
    if (stream) {
      write('stream\n')
      write(stream)
      write('\nendstream\n')
    }
    write('endobj\n')
  }
  write('%PDF-1.4\n')
  // Bytes above 127 tell mail and file tools that this isn't plain text.
  write(new Blob([Uint8Array.of(37, 226, 227, 207, 211, 10)]))
  object('/Type /Catalog /Pages 2 0 R')
  const kids = pages.map((_, i) => (3 + i * 3) + ' 0 R').join(' ')
  object(`/Type /Pages /Count ${pages.length} /Kids [${kids}]`)
  for (const { width, height, jpeg } of pages) {
    if (![width, height].every(n => Number.isSafeInteger(n) && n > 0) || !jpeg.size || jpeg.type !== 'image/jpeg')
      throw Error('Could not read a scanned page.')
    const scale = 792 / Math.max(width, height)
    const w = (width * scale).toFixed(3), h = (height * scale).toFixed(3)
    const image = offsets.length + 2
    object(`/Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /XObject << /Photo ${image} 0 R >> >> /Contents ${image + 1} 0 R`)
    object(`/Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.size}`, jpeg)
    const draw = `q ${w} 0 0 ${h} 0 0 cm /Photo Do Q`
    object('/Length ' + draw.length, draw)
  }
  const xref = size
  write(`xref\n0 ${offsets.length + 1}\n0000000000 65535 f \n`)
  for (const offset of offsets) write(String(offset).padStart(10, '0') + ' 00000 n \n')
  write(`trailer\n<< /Size ${offsets.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`)
  return new File(parts, 'Scan.pdf', { type: 'application/pdf' })
}
