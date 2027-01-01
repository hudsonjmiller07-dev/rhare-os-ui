// The local library only accepts edit decisions and rasterized overlays. The
// source video, browser file handles, assistant requests and exports stay out.
import { readCuts, timeline, type Interval } from './studio-timing'
import { audioIssue, levelOK, storedAudio, type AudioTrack } from './studio-mix'
import { readFraming, type Framing } from './studio-framing'
import { cueIssue, maxCues, type Cue, type Placement } from './studio-cues'
import { decodePhoto } from './sketch-image'
export type Layer = {
  id: string
  start: number
  end: number
  text: string
  image?: HTMLImageElement
  png?: Blob
  opacity?: number
  x: number
  y: number
  size: number
  style: 'label' | 'title' | 'accent'
}
export type Cut = {
  start: number
  end: number
  muted: boolean
  originalLevel?: number
  audio?: AudioTrack
  layers: Layer[]
  cuts: Interval[]
  framing: Framing
  captions: Cue[]
  placement: Placement
}
type StoredLayer = Omit<Layer, 'image' | 'png'> & { png?: Blob | ArrayBuffer }
type StoredCut = Omit<Cut, 'layers'> & { layers: StoredLayer[] }
type Source = { name: string; bytes: number; duration: number; sample: string }
export type Project = {
  id: string
  bot: string
  revision: string
  name: string
  updated: number
  draft: boolean
  source: Source
  cut: StoredCut
}
const MiB = 1024 ** 2
export const storageCap = 48 * MiB
export const projectCap = 32
const large = 'This edit exceeds 8 MB. Remove a visual or use a smaller image.'
const full = 'Studio storage is full. Remove a project or recovery copy before saving.'
const unavailable = 'Local projects are unavailable. Check your browser storage settings.'
const invalid = 'This project contains unsupported or damaged edits.'
const mismatch = 'That video doesn’t match. Select the original clip for this project.'

// Check several small portions of the file without loading 250 MB into RAM.
// Recheck its byte count and playback duration separately when relinking.
const samples = new WeakMap<File, Promise<string>>()
function sample(file: File) {
  let value = samples.get(file)
  if (!value) {
    value = (async () => {
      const block = 65536
      const positions = [0, Math.max(0, Math.floor((file.size - block) / 2)), Math.max(0, file.size - block)]
      const data = await new Blob(positions.map((pos) => file.slice(pos, pos + block))).arrayBuffer()
      const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', data))
      return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
    })()
    samples.set(file, value)
  }
  return value
}

function test(valid: unknown, message = invalid): asserts valid {
  if (!valid) throw Error(message)
}

async function openPNG(png: Blob) {
  test(png instanceof Blob && !(png instanceof File) && png.type === 'image/png' && png.size <= 8 * MiB)
  const header = new DataView(await png.slice(0, 24).arrayBuffer())
  test(
    header.byteLength === 24 &&
      header.getUint32(0) === 0x89504e47 &&
      header.getUint32(4) === 0x0d0a1a0a &&
      header.getUint32(12) === 0x49484452,
  )
  const width = header.getUint32(16),
    height = header.getUint32(20)
  test(width > 0 && height > 0 && width <= 1440 && height <= 1440)
  const image = new Image()
  image.src = URL.createObjectURL(png)
  try {
    await image.decode()
    test(image.naturalWidth === width && image.naturalHeight === height)
    return image
  } finally {
    URL.revokeObjectURL(image.src)
  }
}

export async function prepareVisual(file: File) {
  test(file.size > 0 && file.size <= 10 * MiB, 'Use a JPG, PNG or WebP image up to 10 MB.')
  // Verify the raster header and pixel count before browser decoding.
  const image = await decodePhoto(file)
  try {
    const scale = Math.min(1, 1440 / Math.max(image.width, image.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(image.width * scale))
    canvas.height = Math.max(1, Math.round(image.height * scale))
    const ctx = canvas.getContext('2d')!
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
    const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data
    let visible = false
    for (let i = 3; !visible && i < pixels.length; i += 4) visible = pixels[i] > 0
    test(visible, 'This image is fully transparent. Choose a visible image.')
    const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
    test(png && png.size <= 8 * MiB, large)
    return { png, image: await openPNG(png) }
  } finally {
    image.close()
  }
}

function safeCut(cut: StoredCut, duration: number): StoredCut {
  const between = (n: number, a: number, b: number) => Number.isFinite(n) && n >= a && n <= b
  const interval = (item: { start: number; end: number }) =>
    item && between(item.start, 0, duration) && between(item.end, item.start + 1 / 30 - 1e-8, duration)
  test(
    between(duration, 1 / 30, 86400) &&
      interval(cut) &&
      cut.end - cut.start <= 600 &&
      typeof cut.muted === 'boolean',
  )
  test(Array.isArray(cut.layers) && cut.layers.length <= 12)
  const cuts = readCuts(cut.cuts, cut.start, cut.end)
  test(cuts)
  const framing = readFraming(cut.framing)
  test(framing)
  const { captions: values = [], placement = 'bottom' } = cut
  test(!cueIssue(values, duration) && (placement === 'bottom' || placement === 'top'))
  const captions = values.map(({ start, end, text }) => ({ start, end, text }))
  const ids = new Set()
  const layers = cut.layers.map((layer) => {
    test(
      interval(layer) && typeof layer.id === 'string' && /^[\w-]{1,64}$/.test(layer.id) && !ids.has(layer.id),
    )
    ids.add(layer.id)
    const { id, start, end, text, style, x, y, size, png, opacity } = layer
    test(
      typeof text === 'string' &&
        text.trim() &&
        text.length <= 120 &&
        Array.from(text).every((char) => char.charCodeAt(0) >= 32),
    )
    test(
      ['label', 'accent', 'title'].includes(style) &&
        between(x, 0, 100) &&
        between(y, 0, 100) &&
        between(size, 3, png ? 100 : 20),
    )
    test(
      png === undefined ||
        png instanceof ArrayBuffer ||
        (png instanceof Blob && !(png instanceof File) && png.type === 'image/png'),
    )
    test(opacity === undefined || (!!png && Number.isInteger(opacity) && between(opacity, 1, 100)))
    return { id, start, end, text, style, x, y, size, png, opacity }
  })
  const originalLevel = cut.originalLevel === undefined ? 100 : cut.originalLevel
  test(levelOK(originalLevel))
  const audio = cut.audio === undefined ? undefined : storedAudio(cut.audio)
  test(audio !== null && (!audio || !audioIssue(audio, timeline(cut.start, cut.end, cuts).duration)))
  return {
    start: cut.start,
    end: cut.end,
    muted: cut.muted,
    originalLevel,
    audio,
    layers,
    cuts,
    framing,
    captions,
    placement,
  }
}
// Include a conservative fixed allowance for structured fields and filenames.
// A corrupt entry must not make the rest of the library inaccessible.
function cost(project: Project) {
  const layers = project?.cut?.layers
  if (!Array.isArray(layers) || layers.length > 12) return 8 * MiB
  const captions = project.cut.captions ?? []
  if (!Array.isArray(captions) || captions.length > maxCues) return 8 * MiB
  return (
    16384 +
    captions.reduce(
      (total, c) => total + 128 + (typeof c?.text === 'string' ? c.text.length * 2 : 8 * MiB),
      0,
    ) +
    layers.reduce(
      (n, l) =>
        n + (l?.png instanceof Blob ? l.png.size : l?.png instanceof ArrayBuffer ? l.png.byteLength : 0),
      0,
    )
  )
}
function validHeader(p: Project) {
  return (
    p &&
    [p.id, p.revision].every((v) => typeof v === 'string' && /^[\w-]{36}$/.test(v)) &&
    typeof p.bot === 'string' &&
    typeof p.name === 'string' &&
    p.name.trim() &&
    p.name.length <= 60 &&
    Number.isSafeInteger(p.updated) &&
    typeof p.draft === 'boolean' &&
    typeof p.source?.name === 'string' &&
    p.source.name.length <= 256 &&
    Number.isInteger(p.source.bytes) &&
    p.source.bytes > 0 &&
    p.source.bytes <= 250 * MiB &&
    typeof p.source.sample === 'string' &&
    /^[a-f0-9]{64}$/.test(p.source.sample)
  )
}
export async function relink(project: Project, file: File): Promise<Cut> {
  test(validHeader(project))
  test(file.size === project.source.bytes && (await sample(file)) === project.source.sample, mismatch)
  const cut = safeCut(project.cut, project.source.duration)
  test(cost({ ...project, cut }) <= 8 * MiB, large)
  const layers: Layer[] = []
  for (const layer of cut.layers) {
    const png = layer.png instanceof ArrayBuffer ? new Blob([layer.png], { type: 'image/png' }) : layer.png
    layers.push({ ...layer, png, image: png ? await openPNG(png) : undefined })
  }
  return { ...cut, layers }
}

// All writers share one IndexedDB transaction for size checks, replacement
// and revision comparison. An older tab cannot silently replace a newer edit.
function library<T>(
  mode: IDBTransactionMode,
  action: (rows: Project[], store: IDBObjectStore) => T,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const db = indexedDB.open('rgos.studio.v1', 1)
    db.onupgradeneeded = () => db.result.createObjectStore('projects', { keyPath: 'id' })
    db.onerror = () => reject(Error(unavailable))
    db.onsuccess = () => {
      const tx = db.result.transaction('projects', mode)
      db.result.close()
      const store = tx.objectStore('projects')
      const query = store.getAll()
      let result: T
      tx.oncomplete = () => resolve(result)
      tx.onabort = () => reject(Error(tx.error?.name === 'QuotaExceededError' ? full : unavailable))
      query.onsuccess = () => {
        try {
          result = action(query.result, store)
        } catch (error) {
          reject(error)
          tx.abort()
        }
      }
    }
  })
}

export function listProjects(bot: string) {
  return library('readonly', (rows) => ({
    used: rows.reduce((n, p) => n + cost(p), 0),
    count: rows.length,
    items: rows.filter((p) => validHeader(p) && p.bot === bot).sort((a, b) => b.updated - a.updated),
  }))
}

// Preview the scope without exposing titles or media in Settings. Check
// revisions again inside the clearing transaction before touching any row.
function inventory(rows: Project[]) {
  return {
    count: rows.length,
    recoveries: rows.filter((p) => p?.draft === true).length,
    revisions: JSON.stringify(rows.map((p) => [p?.id, p?.revision])),
  }
}
export function reviewStudioStorage() {
  return library('readonly', inventory)
}
export function clearStudioStorage(confirmed: ReturnType<typeof inventory>) {
  return library('readwrite', (rows, store) => {
    test(
      confirmed.count > 0 && inventory(rows).revisions === confirmed.revisions,
      'Studio projects changed in another tab. Review the list again before clearing.',
    )
    store.clear()
  })
}
function requireCurrent(rows: Project[], project: Project) {
  const current = rows.find((p) => p.id === project.id)
  test(
    current?.revision === project.revision && current.bot === project.bot,
    'This project changed in another tab. Reopen it or save a duplicate.',
  )
}
export function forgetProject(project: Project, onlyIfUnchanged = false) {
  return library('readwrite', (rows, store) => {
    if (onlyIfUnchanged && !rows.some((p) => p.id === project.id && p.revision === project.revision)) return
    requireCurrent(rows, project)
    store.delete(project.id)
  })
}
export async function storeProject({
  bot,
  file,
  cut,
  name,
  duration,
  previous,
  base,
  draft,
  clear,
}: {
  bot: string
  file: File
  cut: Cut
  name: string
  duration: number
  previous?: Project
  base?: Project
  draft: boolean
  clear?: Project
}) {
  const project: Project = {
    id: previous?.id ?? crypto.randomUUID(),
    bot,
    name: name.trim(),
    updated: Date.now(),
    revision: crypto.randomUUID(),
    draft,
    cut: safeCut(cut, duration),
    source: { name: file.name.slice(-256), bytes: file.size, sample: await sample(file), duration },
  }
  test(validHeader(project), 'Choose a project name up to 60 characters.')
  const bytes = cost(project)
  test(bytes <= 8 * MiB, large)
  // WebKit can reject Blob values in private IndexedDB contexts. Keep PNG
  // bytes portable and read older Blob-based entries on both engines.
  for (const layer of project.cut.layers)
    if (layer.png instanceof Blob) layer.png = await layer.png.arrayBuffer()
  return library('readwrite', (rows, store) => {
    // A dormant editor must not recreate a removed project as a recovery.
    if (base) requireCurrent(rows, base)
    if (previous) {
      test(previous.bot === bot && previous.draft === draft)
      requireCurrent(rows, previous)
    }
    if (clear) {
      test(clear.bot === bot && clear.draft)
      requireCurrent(rows, clear)
    }
    const other = rows.filter((p) => p.id !== previous?.id && p.id !== clear?.id)
    test(other.length < projectCap && other.reduce((n, p) => n + cost(p), bytes) <= storageCap, full)
    if (clear) store.delete(clear.id)
    store.put(project)
    return project
  })
}
