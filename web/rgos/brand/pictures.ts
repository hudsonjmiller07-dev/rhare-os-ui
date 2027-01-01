import type { Snapshot } from '../client'

// A picture in a chat has no height until it has loaded, and private files are
// never cached by the browser. Without help every visit to a chat would open
// without its pictures and then push the messages around. The pictures of the
// last messages stay in memory while the app is open, so they are there at once.
const kept = new Map<string, HTMLImageElement>()
const limit = 60e6 // Points in all, about 30 MB of photos.
const path = '/api/attachments/'
let screens = 0

function keep(image: HTMLImageElement) {
  const source = image.getAttribute('src')
  if (!source?.startsWith(path)) return
  kept.delete(source)
  kept.set(source, image)
  let size = 0
  for (const [name, { naturalWidth, naturalHeight }] of [...kept].reverse())
    if ((size += naturalWidth * naturalHeight) > limit && name !== source) kept.delete(name)
}

// Give new pictures their place before the first frame.
export function placePictures(root: ParentNode | null) {
  for (const image of root?.querySelectorAll<HTMLImageElement>('.shared-photo img:not([width])') ?? []) {
    const known = kept.get(image.getAttribute('src') ?? '')
    // Until it is known, the usual shape of a photo. The real one takes over by itself.
    image.width = known?.naturalWidth || 4
    image.height = known?.naturalHeight || 3
    image.style.height = 'auto'
    if (known) {
      image.loading = 'eager'
      image.decoding = 'sync'
    }
  }
}

// Signing out takes the chats off the screen, and these with them.
export function watchPictures(root: HTMLElement) {
  screens++
  const loaded = ({ target }: Event) => {
    if (target instanceof HTMLImageElement && target.matches('.shared-photo img')) keep(target)
  }
  root.addEventListener('load', loaded, true)
  return () => {
    root.removeEventListener('load', loaded, true)
    screens--
    setTimeout(() => {
      if (!screens) kept.clear()
    }, 1000)
  }
}

// Fetch what each chat shows when it opens, one picture at a time.
let ahead = false
export function fetchAhead({ messages, threads }: Pick<Snapshot, 'messages' | 'threads'>) {
  if (ahead || (navigator as { connection?: { saveData?: boolean } }).connection?.saveData) return
  ahead = true
  const wanted: string[] = []
  const seen = new Map(threads.map(({ id }) => [id, 0]))
  for (let i = messages.length - 1; i >= 0 && wanted.length < 24; i--) {
    const { threadId, attachments } = messages[i]
    const before = seen.get(threadId)
    if (before === undefined || before >= 10) continue
    seen.set(threadId, before + 1)
    for (const { id, type, size } of attachments?.slice(0, 4) ?? [])
      if (type.startsWith('image/') && size < 2_000_000) wanted.push(path + id)
  }
  const next = () => {
    const source = wanted.shift()
    if (!source || !screens) return
    if (kept.has(source)) return next()
    const image = new Image()
    image.onload = () => {
      if (screens) keep(image)
      next()
    }
    image.onerror = next
    image.src = source
  }
  setTimeout(next, 800)
}
