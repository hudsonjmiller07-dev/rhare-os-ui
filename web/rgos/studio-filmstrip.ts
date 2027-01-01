export function time(s: number, precision = 1) {
  const scale = 10 ** precision
  const ticks = Math.round(s * scale)
  const seconds = (ticks % (60 * scale)) / scale
  return (
    Math.floor(ticks / (60 * scale)) +
    ':' +
    seconds.toFixed(precision).padStart(precision ? precision + 3 : 2, '0')
  )
}

// Sample independently of the preview. Nothing is played, encoded or persisted.
// The source URL belongs to Studio. Release this decoder even after success.
export function captureFrames(host: HTMLElement, src: string, duration: number, count: number) {
  const video = document.createElement('video')
  const tiles = Array.from({ length: count }, () => document.createElement('canvas'))
  host.replaceChildren(...tiles)
  host.dataset.frames = 'loading'
  let active = true
  let frame = 0
  let timeout = 0
  let index = 0
  const deadline = performance.now() + 12_000
  function release() {
    if (!active) return
    active = false
    cancelAnimationFrame(frame)
    clearTimeout(timeout)
    video.onseeked = video.onloadeddata = video.onerror = null
    video.removeAttribute('src')
    video.load()
  }
  function unavailable() {
    if (!active) return
    release()
    host.replaceChildren()
    host.dataset.frames = 'unavailable'
  }
  function next() {
    if (!active) return
    if (performance.now() > deadline) return unavailable()
    clearTimeout(timeout)
    timeout = window.setTimeout(unavailable, 3000)
    // The midpoint represents the interval, and avoids the blank frame at EOF.
    const target = ((index + 0.5) / count) * duration
    try {
      video.currentTime = target
    } catch {
      unavailable()
    }
  }
  function paint() {
    if (!active || video.seeking || video.readyState < 2) return
    const tile = tiles[index]
    const scale = Math.min(1, 192 / Math.max(video.videoWidth, video.videoHeight))
    tile.width = Math.max(1, Math.round(video.videoWidth * scale))
    tile.height = Math.max(1, Math.round(video.videoHeight * scale))
    try {
      const context = tile.getContext('2d')
      if (!context) return unavailable()
      context.drawImage(video, 0, 0, tile.width, tile.height)
    } catch {
      return unavailable()
    }
    if (++index < count) frame = requestAnimationFrame(next)
    else {
      host.dataset.frames = 'ready'
      release()
    }
  }
  video.muted = true
  video.playsInline = true
  video.preload = 'auto'
  // Seeking while WebKit is still loading the very first frame can yield
  // a transparent tile, even if the seeked event has already fired.
  video.onloadeddata = next
  video.onseeked = () => {
    frame = requestAnimationFrame(paint)
  }
  video.onerror = unavailable
  timeout = window.setTimeout(unavailable, 4000)
  video.src = src
  return () => {
    release()
    host.replaceChildren()
    delete host.dataset.frames
  }
}
