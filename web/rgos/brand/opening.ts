import { lastPlace } from './last-place'
import { beforeFirstDraw } from './release'
import { openingFace } from './portrait-data'
import { mergeSnapshot, failure, GatewayExpired, PairingRequired, request, type Snapshot } from '../client'

type Row = { id: string; title: string; group: boolean; botIds: string[] }
type Frame = {
  threads: Row[]
  bots: { id: string; name: string; color?: string; icon?: string }[]
  messages: { id: string; threadId: string; botId?: string; text: string }[]
}
function preference<T>(key: string, fallback: T): T {
  try { return JSON.parse(localStorage.getItem(key) ?? 'null') ?? fallback }
  catch { return fallback }
}

function element(tag: string, text = '', name = '') {
  const node = document.createElement(tag)
  node.className = name
  node.textContent = text
  return node
}

// An authenticated, read-only view of the saved chats. Only text nodes,
// never markup, cached responses, draft keys, account details or file URLs.
function draw(root: HTMLElement, frame: Frame, selected: string) {
  const placement = preference<Record<string, string>>('rgos.roster.v1', {})
  const visible = frame.threads.filter(t => !['hidden', 'hidden-pinned'].includes(placement[t.id]))
  if (!visible.length) return
  const page = document.createDocumentFragment()
  const room = !history.state?.drawer && visible.find(t => t.id === selected)
  const bots = new Map(frame.bots.map(bot => [bot.id, bot]))
  function badge(t: Row) {
    const bot = !t.group && bots.get(t.botIds[0])
    if (!bot) return element('span', Array.from(t.title.trim())[0]?.toUpperCase() || '·', 'open-face')
    const { outline, eyes, fill, stroke } = openingFace(bot.id, bot.name, bot.icon, bot.color)
    const ns = 'http://www.w3.org/2000/svg'
    const svg = document.createElementNS(ns, 'svg')
    svg.setAttribute('viewBox', '0 0 40 40')
    svg.setAttribute('aria-hidden', 'true')
    const body = document.createElementNS(ns, 'path')
    body.setAttribute('d', outline)
    body.setAttribute('fill', fill)
    const gaze = document.createElementNS(ns, 'path')
    gaze.setAttribute('d', eyes)
    gaze.setAttribute('fill', 'none')
    gaze.setAttribute('stroke', stroke)
    gaze.setAttribute('stroke-width', '3.6')
    gaze.setAttribute('stroke-linecap', 'round')
    svg.append(body, gaze)
    if (t === room) root.style.setProperty('--open-sender', fill)
    return svg
  }
  if (room) {
    const head = element('div', '', 'open-head')
    head.append(badge(room), element('strong', room.title))
    const chat = element('div', '', 'open-lines')
    for (const message of frame.messages.filter(m => m.threadId === room.id)) {
      const line = element('div', '', message.botId ? 'open-answer' : 'open-mine')
      line.dataset.fastChat = ''
      if (room.group && message.botId) {
        const bot = frame.bots.find(b => b.id === message.botId)
        if (bot) line.append(element('strong', bot.name))
      }
      // Keep this plain text. Loading the Markdown parser here would
      // put it back on the critical path for every phone launch.
      const text = message.botId ? message.text.replace(/\*\*([^*\n]+)\*\*/g, '$1') : message.text
      line.append(element('div', text))
      chat.append(line)
    }
    page.append(head, chat, element('div', '', 'open-compose'))
  } else {
    root.classList.add('open-drawer')
    const list = element('div', '', 'open-list')
    const byId = new Map(visible.map(row => [row.id, row]))
    function row(t: Row) {
      const line = element('div', '', 'open-row')
      line.dataset.fastSidebar = ''
      line.append(badge(t), element('strong', t.title))
      list.append(line)
    }
    for (const [id, place] of Object.entries(placement)) {
      const t = byId.get(id)
      if (t && place === 'pinned') {
        row(t)
        byId.delete(id)
      }
    }
    const sections = preference<{name: string; members: string[]; collapsed: boolean}[]>('rgos.sections.v1', [])
    for (const section of sections) {
      list.append(element('div', section.name, 'open-section'))
      for (const t of byId.values()) if (section.members.includes(t.id)) {
        if (!section.collapsed) row(t)
        byId.delete(t.id)
      }
    }
    for (const t of byId.values()) row(t)
    page.append(element('div', '', 'open-title'), list)
  }
  root.replaceChildren(page)
  root.classList.add('loaded')
}

let first: { state: Promise<Snapshot>; signal: AbortSignal; slept: () => boolean } | undefined
let finish: (() => void) | undefined
export function takeOpening() {
  const pending = first
  first = undefined
  return pending
}
export function finishOpening() {
  first = undefined
  finish?.()
  finish = undefined
}

export function beginOpening() {
  const phone = (navigator as Navigator & { standalone?: boolean }).standalone === true ||
    (matchMedia('(display-mode: standalone)').matches && matchMedia('(max-width: 699px)').matches)
  if (!phone || !AbortSignal.any || !AbortSignal.timeout) return
  const root = element('div')
  root.id = 'opening'
  root.setAttribute('role', 'status')
  root.setAttribute('aria-label', 'Opening conversations')
  const direct = /^\/n\/([\w-]+)$/.exec(location.pathname)?.[1]
  const saved = lastPlace(direct)
  const last = saved.drawer ? '' : direct ?? saved.id ?? preference('rhare.last-chat', '')
  const selected = typeof last === 'string' && /^[\w-]{1,80}$/.test(last) ? last : ''
  const stop = new AbortController()
  const signal = AbortSignal.any([stop.signal, AbortSignal.timeout(30000)])
  let attempt = 0
  const partial = new AbortController()
  const erase = () => {
    partial.abort()
    root.replaceChildren()
    root.remove()
  }
  const close = () => {
    stop.abort()
    erase()
  }
  const signedOut = (event: StorageEvent) => {
    if (event.key === 'rgos.signed-out.v1' || event.key === null) close()
  }
  let slept = false
  const hide = () => {
    if (!document.hidden) return
    // The full response may already have arrived while main is downloading.
    // Don't let it mount on wake without checking the login again.
    slept = true
    close()
  }
  window.addEventListener('storage', signedOut)
  window.addEventListener('pagehide', close)
  document.addEventListener('visibilitychange', hide)
  finish = () => {
    erase()
    window.removeEventListener('storage', signedOut)
    window.removeEventListener('pagehide', close)
    document.removeEventListener('visibilitychange', hide)
  }
  const preview = () => {
    if (document.hidden || partial.signal.aborted) return
    const current = ++attempt
    const headers: Record<string, string> = selected ? { 'X-RGOS-Thread': selected } : {}
    void request<Frame>('/api/start', undefined, undefined, partial.signal, headers).then(async frame => {
      await beforeFirstDraw()
      if (current === attempt && !document.hidden && !partial.signal.aborted && !signal.aborted) draw(root, frame, selected)
    }).catch(() => { /* Paired phones, old workers and unsigned requests get no preview. */ })
  }
  root.append(element('div', '', 'open-placeholder'))
  document.body.append(root)
  // No second sign-in flow. Resume only after the same verified owner login
  // as an ordinary refresh. Never retry an Access or paired-phone challenge.
  const read = async () => {
    if (!saved.modal && !saved.bot && !saved.details && !saved.pages?.tool) preview()
    const state = await request<Snapshot>('/api/state', undefined, undefined, signal, { 'X-RGOS-Start': '1' })
    if (!state.pendingProviders) return mergeSnapshot(undefined, state)
    // A cold AI account check can run alongside the history download. Never
    // mount an interactive composer with a temporarily unavailable saved model.
    const query = state.cursor ? '?since=' + encodeURIComponent(state.cursor) : ''
    const next = await request<Snapshot>('/api/state' + query, undefined, undefined, signal)
    return mergeSnapshot(mergeSnapshot(undefined, state), next)
  }
  const state = read().catch(async error => {
    if (failure(error) !== 'Sign in again.' || error instanceof GatewayExpired || error instanceof PairingRequired)
      throw error
    attempt++
    root.replaceChildren()
    const renewed = await request('/api/login/access', {}, undefined, signal).then(() => true, () => false)
    if (!renewed) throw error
    return read()
  })
  // Handle early failures even when the rest of the application is still downloading.
  first = { state, signal, slept: () => slept }
  void state.catch(erase)
  signal.addEventListener('abort', erase, { once: true })
  hide()
  return true
}
