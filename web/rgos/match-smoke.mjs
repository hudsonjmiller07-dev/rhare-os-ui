// Every menu, item by item: names, order, lines, red items, places and speed.
// The lists below come from the owner's written wishes, not from the app's code.
// Made-up chats only, no model runs and nothing leaves the computer.
//   RGOS_TEST_DIST=/path/to/dist node web/rgos/match-smoke.mjs
// RGOS_TEST_ONLY='chat menu|about' picks checks, RGOS_TEST_SIZE=mac|phone picks one
// size and RGOS_TEST_OUTPUT=/folder keeps a picture of every menu and report.json.
// RGOS_TEST_SCALE=3 makes those pictures sharp enough to compare the icons.
// One difference never hides the next: all of them are listed at the end.
import { chromium, expect as strict } from '@playwright/test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { createAttachments } from '../../rgos/server/attachments.mjs'
import { workspaceApps } from '../../rgos/server/composio-project.mjs'
import { hostComputer } from '../../rgos/server/computer.mjs'
import { createApp } from '../../rgos/server/http.mjs'
import { PROVIDERS } from '../../rgos/server/providers.mjs'
import { createRuntime } from '../../rgos/server/runtime.mjs'
import { openStorage } from '../../rgos/server/storage.mjs'
import { createVault } from '../../rgos/server/vault.mjs'
import { createWorkService } from '../../rgos/server/work-service.mjs'

process.umask(0o077)
const dist = process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url))
assert(existsSync(join(dist, 'index.html')), 'There is no built app in ' + dist)
const only = process.env.RGOS_TEST_ONLY && new RegExp(process.env.RGOS_TEST_ONLY, 'i')
const output = process.env.RGOS_TEST_OUTPUT
if (output) mkdirSync(output, { recursive: true })
const wait = 4000
const expect = strict.configure({ timeout: wait })
const sizes = {
  mac: { viewport: { width: 940, height: 949 } },
  phone: { viewport: { width: 402, height: 874 }, isMobile: true, hasTouch: true },
}

// ---- What the owner asked for ----
// '|' is a line between groups, '!' a red item, '?' an item that may be missing.
const reactions = ['👍', '❤️', '🎉', '👎', '😂', /add|more|react/i]
const wanted = {
  profile: ['Usage 69% 12%', '|', 'Settings', 'More', '|', 'Sign out'],
  profileLocal: ['Usage 69% 12%', '|', 'Settings', 'More'],
  profileMore: ['Changelog', '|', 'Help center', 'Keyboard shortcuts', 'About'],
  chat: ['Pin', 'Make main bot', 'Move to new section', 'Mark as unread', 'New window', '|', 'Copy conversation ID', '|', 'Hide from sidebar', '!Delete'],
  chatWithSections: ['Pin', 'Make main bot', 'Move to section', 'Move to new section', 'Mark as unread', 'New window', '|', 'Copy conversation ID', '|', 'Hide from sidebar', '!Delete'],
  chatPinned: ['Unpin', 'Mark as unread', 'New window', '|', 'Copy conversation ID', '|', 'Hide from sidebar', '!Delete'],
  // Delete belongs here once the server can delete a group.
  chatGroup: ['Pin', 'Move to new section', 'Mark as unread', 'New window', '|', 'Copy conversation ID', '|', 'Hide from sidebar', '?!Delete'],
  sectionMac: ['Rename', 'Move up', 'Move down', '?|', /^!?Delete$/],
  sectionPhone: ['Move up', 'Move down', 'Rename', '?|', /^!?Delete$/],
  messageBot: [...reactions, '|', 'Reply', 'Copy', 'Copy request ID', 'Read aloud'],
  messageYours: [...reactions, '|', 'Reply', 'Copy', 'Copy request ID'],
  messageDots: ['Copy', 'Copy request ID', 'Read aloud'],
  plus: ['Attach files', 'Point in chat', 'Teach a task', '|', '?Add to Vault', '?|', 'Model · Auto'],
  plusPhone: ['Photo or video', 'Take photo', 'Choose file', '|', 'Point in chat', 'Teach a task', '?Add to Vault', 'Model · Auto'],
  plusGroup: ['Attach files', 'Point in chat', 'Teach a task', '|', '?Add to Vault', '?|', '?Reply to · Group', 'Model · Auto'],
  holdChat: ['Mark unread', 'Pin', 'Make main bot', 'New section', 'Share as template...', 'Rename', '!Hide', 'More'],
  holdGroup: ['Mark unread', 'Pin', 'New section', 'Rename', '!Hide', 'More'],
  holdPinned: ['Mark unread', 'Unpin', '?New section', 'Share as template...', 'Rename', '!Hide', 'More'],
  holdUnread: ['Mark read', 'Pin', 'Make main bot', 'New section', 'Share as template...', 'Rename', '!Hide', 'More'],
  holdWithSections: ['Mark unread', 'Pin', 'Make main bot', 'Move to', 'Share as template...', 'Rename', '!Hide', 'More'],
  holdChatMore: ['More', '|', 'Copy ID', '!Delete'],
  holdGroupMore: ['More', '|', 'Copy ID', '?!Delete'],
  holdReactions: ['👍', '👎', '❤️', '😂', '🎉', '😮', /add|more|react/i],
  holdBot: ['Reply', 'Mark as unread', '|', 'Copy', 'Select text', 'Read aloud', 'Copy request ID', '|', 'More'],
  holdYours: ['Reply', 'Mark as unread', '|', 'Copy', 'Select text', 'Copy request ID', '|', 'More'],
  botPage: ['Rename', 'Find in chat', 'Library', 'Copy ID', '!Hide', '!Delete Bot', '?More'],
}
// Measured in the owner's pictures, pixel by pixel. They win over written estimates.
const measured = { moreGap: 2, moreBelow: 44, reactionRow: 47, findWidth: 315, findHeight: 36, keyRows: 34, aboutWidth: 321, aboutIcon: 63, holdCard: 320, holdPill: 58, logo: 55, accountName: 20 }
const shortcuts = {
  left: ['Essentials', 'Search', 'New Bot', 'Send', 'Go to Bot', 'Compact sidebar', 'Settings', 'Keyboard shortcuts', 'Chat', 'Focus chat', 'Find in chat', /^Mark as unread/, '?Dictate'],
  right: ['Navigation', 'Previous / next Bot', 'Back / forward', 'Panels', 'Details', 'Skills', 'Connect apps', 'Window'],
}
const phoneSettings = [
  'Sam Taylor', 'Signed in', 'Usage', '69%', '12%',
  'General', 'Notifications', 'Appearance', 'Input', 'Drafts',
  'Apps', 'Connect apps', 'Search plugins', 'Connections',
  'Bot', 'Permissions', '?Time zone', 'Manage devices', 'Import memory', 'Vault', /^Logins, cards and contact info your bots can use/, 'Bots and groups',
  'Computer', /^Bot[’']s computer$/,
  'Support', 'What’s new', 'Help Center', 'Launch checks',
  'Rhare OS',
]
// What the longer menus held before. None of it may get lost.
const messageTools = {
  bot: [/quote a passage/i, /link/i, /canvas/i, /slack/i, /another answer/i, /activity/i, /recall/i],
  yours: [/link/i, /edit and resend/i, /activity/i, /recall/i],
}
const chatTools = [
  /copy private link/i, /find in chat/i, /private pages/i, /chat files/i, /export conversation/i, /message tools/i, /^draw$/i,
  /record voice note/i, /voice mode/i, /^documents$/i, /read a document/i, /read a public page/i, /vault/i, /ask specialists/i,
  /team tasks/i, /chat memory/i, /calls and meetings/i, /add from apps/i, /connect apps/i, /shared computer/i, /schedule/i,
  /routines/i, /settings/i,
]

// ---- Made-up data ----
const root = mkdtempSync(join(tmpdir(), 'rgos-match-'))
const key = randomBytes(32)
const answer = 'The spring plan is ready. Monday is for filming and Friday is for calling people back.'
function open(directory) {
  const listeners = new Set()
  const storage = openStorage({ directory })
  const attachments = createAttachments({ directory, storage })
  const work = createWorkService({ path: join(directory, 'tasks.sqlite') })
  const vault = createVault({ directory, key })
  const integrations = workspaceApps({ vault, env: {}, fetcher: () => { throw Error('Unexpected remote call') } })
  const ready = ['chatgpt', 'claude']
  const runtime = createRuntime({
    path: join(directory, 'chat.sqlite'), work, attachments, memoryOptions: { env: {} },
    vaultContext: integrations.context, containsSecret: vault.containsSecret,
    availability: async () => Object.fromEntries(PROVIDERS.map((id) => [id, { ready: ready.includes(id), reason: 'Sign in first.' }])),
    runWithFallback: async ([provider]) => ({ provider, attempts: [], text: JSON.stringify({ text: answer }) }),
    onChange: () => listeners.forEach((listener) => listener()),
  })
  const services = {
    runtime, vault, integrations, work, attachments, dist,
    browserEnabled: true, push: { publicKey: null }, computer: hostComputer({ directory }),
    subscriptions: {
      status: async () => ({
        canLaunch: false,
        providers: PROVIDERS.map((id) => ({
          id, client: id, installed: true, enabled: ready.includes(id), managed: true, model: '', needsModel: false,
          installUrl: 'https://example.invalid/',
        })),
      }),
      usage: async (id) => ({ checkedAt: Date.now(), windows: [{ label: '5 hours', usedPercent: id === 'claude' ? 12 : 69, windowMinutes: 300 }] }),
    },
    subscribe: (listener) => (listeners.add(listener), () => listeners.delete(listener)),
  }
  return { runtime, services, close: () => [runtime, work, vault, attachments, storage].forEach((part) => part.close?.()) }
}
async function settle(runtime) {
  for (let i = 0; i < 400; i++) {
    if ((await runtime.snapshot()).runs.every((run) => ['done', 'error', 'paused'].includes(run.status))) return
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  assert.fail('The made-up chats never finished')
}
const seed = join(root, 'seed')
async function plant() {
  mkdirSync(seed)
  const app = open(seed)
  const ids = {}
  for (const name of ['Milo', 'Echo', 'Juniper', 'Nova', 'Atlas'])
    ids[name] = await app.runtime.action({ type: 'createBot', name, instructions: 'Help with the spring plan.', order: PROVIDERS })
  ids.Studio = await app.runtime.action({ type: 'createGroup', title: 'Studio', botIds: [ids.Nova.botId, ids.Juniper.botId] })
  for (const [name, count] of [['Milo', 1], ['Juniper', 1], ['Nova', 1], ['Atlas', 7]])
    for (let i = 1; i <= count; i++) {
      await app.runtime.action({ type: 'send', threadId: ids[name].threadId, text: 'Question ' + i + ' about the spring plan', requestId: crypto.randomUUID() })
      await settle(app.runtime)
    }
  // These menus are for conversations the owner already read. New replies now
  // start unread, and an unread chat offers Mark as read instead.
  const { messages } = await app.runtime.snapshot()
  for (const { threadId } of Object.values(ids)) {
    const receipts = messages.filter((m) => m.threadId === threadId && m.unreadReceipt).map((m) => m.unreadReceipt)
    if (receipts.length) await app.runtime.action({ type: 'readReplies', threadId, receipts })
  }
  await app.runtime.action({
    type: 'saveRoutine', threadId: ids.Atlas.threadId, title: 'Morning calendar', prompt: 'Check the calendar.', frequency: 'weekdays',
    time: '10:00', timezone: 'UTC', models: PROVIDERS, confirmed: true, requestId: crypto.randomUUID(),
  })
  app.close()
  return ids
}

// ---- Reading the screen, inside the page ----
function eyes() {
  const shown = (el) =>
    !!el?.isConnected && el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && !el.closest('[inert],[aria-hidden="true"]')
  const drawn = (el) => !!el?.isConnected && el.checkVisibility({ opacityProperty: true, visibilityProperty: true })
  const area = (el) => {
    const r = el.getBoundingClientRect()
    return { x: r.x, y: r.y, width: r.width, height: r.height, right: r.right, bottom: r.bottom }
  }
  const paint = document.createElement('canvas').getContext('2d', { willReadFrequently: true })
  const rgb = (color) => {
    paint.clearRect(0, 0, 1, 1)
    paint.fillStyle = color
    paint.fillRect(0, 0, 1, 1)
    return [...paint.getImageData(0, 0, 1, 1).data]
  }
  const red = (color) => {
    const [r, g, b, a] = rgb(color)
    return a > 60 && r > g + 55 && r > b + 55
  }
  const squash = (text) => text.replace(/\s+/g, ' ').trim()
  // Each piece of visible text with its place, in reading order.
  function texts(root) {
    const found = []
    const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    while (walk.nextNode()) {
      const first = walk.currentNode
      const parent = first.parentElement
      // "82" and "% used" beside each other in one element are one piece.
      let raw = first.data
      while (walk.currentNode.nextSibling?.nodeType === 3) raw += walk.nextNode().data
      const text = squash(raw)
      if (!text || !shown(parent)) continue
      const range = document.createRange()
      range.setStartBefore(first)
      range.setEndAfter(walk.currentNode)
      const r = range.getBoundingClientRect()
      if (r.width < 2 || r.height < 2) continue
      const style = getComputedStyle(parent)
      found.push({
        text, x: r.x, y: r.y + r.height / 2, width: r.width, right: r.right, size: parseFloat(style.fontSize), weight: Number(style.fontWeight),
        red: red(style.color), key: !!parent.closest('kbd'), node: walk.currentNode,
      })
    }
    return found.sort((a, b) => (Math.abs(a.y - b.y) > 5 ? a.y - b.y : a.x - b.x))
  }
  const controls = 'button,a[href],summary,[role="button"],[role="switch"],[role^="menuitem"],[role="option"],[role="tab"]'
  // One menu as the owner sees it: items and lines from top to bottom.
  function menu(el, panel) {
    let items = [...el.querySelectorAll('[role^="menuitem"],button,a[href]')].filter(
      (item) => shown(item) && !item.parentElement.closest('[role^="menuitem"],button,a[href]'),
    )
    if (panel) {
      const rows = items.filter((item) => item.textContent.trim() && !/^\p{Extended_Pictographic}/u.test(item.textContent.trim()))
      let around = rows[0]?.parentElement
      while (around && around !== el && !rows.every((row) => around.contains(row))) around = around.parentElement
      // Its background and corners may sit one box further out.
      while (around && around !== el && !parseFloat(getComputedStyle(around).borderRadius) && area(around.parentElement).width < innerWidth - 40) around = around.parentElement
      if (around && around !== el) el = around
      items = items.filter((item) => el.contains(item))
    }
    const box = area(el)
    const parts = items.map((item) => {
      const words = texts(item)
      const icon = [...item.querySelectorAll('svg,img')].find(drawn)
      const name = squash(words.map((word) => word.text).join(' ')) || item.getAttribute('aria-label') || ''
      return {
        name, red: words.some((word) => word.red), icon: icon && area(icon), text: words[0]?.x, size: words[0]?.size,
        redIcon: !!icon && [icon, ...icon.querySelectorAll('*')].some((part) => {
          const style = getComputedStyle(part)
          return red(style.color) || (style.fill !== 'none' && red(style.fill)) || (style.stroke !== 'none' && red(style.stroke))
        }),
        box: area(item),
      }
    })
    for (const line of el.querySelectorAll('*')) {
      const r = area(line)
      const role = line.matches('[role="separator"],hr')
      if (!role && (r.height > 2 || r.height < 0.5 || r.width < box.width / 2 || line.closest('svg'))) continue
      if (role && !line.checkVisibility()) continue
      if (!line.closest('[inert]')) parts.push({ line: true, box: r })
    }
    parts.sort((a, b) => (Math.abs(a.box.y + a.box.height / 2 - b.box.y - b.box.height / 2) > 5 ? a.box.y - b.box.y : a.box.x - b.box.x))
    const extra = texts(el).filter((word) => !items.some((item) => item.contains(word.node))).map((word) => word.text)
    return { box, parts, extra, radius: parseFloat(getComputedStyle(el).borderRadius) }
  }
  const menus = () => [...document.querySelectorAll('[role="menu"]')].filter((el) => shown(el) && el.getBoundingClientRect().width > 20)

  // Watch every painted frame. The count starts again with each key or press.
  let watch
  const presses = ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click', 'contextmenu', 'keydown', 'touchstart', 'touchend']
  function arm({ skip }) {
    const skipped = skip && document.elementFromPoint(skip.x, skip.y)
    const things = [
      ...document.querySelectorAll('nav[aria-label="Chat list"] button, [role="log"] article, main header, main textarea, aside button'),
    ].filter((el) => shown(el) && !(skipped && (el.contains(skipped) || skipped.contains(el) || el.parentElement.contains(skipped))))
    const places = things.map(area)
    const scrolls = [...document.querySelectorAll('nav[aria-label="Chat list"], [role="log"]')].flatMap((el) => {
      const all = []
      for (let up = el; up; up = up.parentElement) if (up.scrollHeight > up.clientHeight + 1) all.push([up, up.scrollTop])
      return all
    })
    const now = (watch = { frame: 0, at: 0, moved: 0, mover: '', scrolled: 0, drift: 0, on: true })
    let serial = 0
    const heard = (event) => {
      serial++
      if (event.type === 'touchstart') now.touch = event.timeStamp
      if (!now.shown) Object.assign(now, { frame: 0, at: event.timeStamp, by: event.type })
    }
    presses.forEach((type) => window.addEventListener(type, heard, { capture: true, passive: true }))
    now.stop = () => {
      now.on = false
      presses.forEach((type) => window.removeEventListener(type, heard, { capture: true }))
    }
    // A menu that fades in counts from its first frame, even when it is still pale.
    const there = () => [...document.querySelectorAll('[role="menu"]')].filter((el) => el.checkVisibility({ visibilityProperty: true }) && el.getBoundingClientRect().width > 20 && !el.hasAttribute('data-ending-style'))
    const channel = new MessageChannel()
    const had = there().length
    let seen
    // This message arrives after the frame is on screen.
    channel.port1.onmessage = () => {
      if (seen === serial && now.at) now.frame++
      const list = there()
      const top = list.at(-1)
      if (!now.shown && now.at && list.length > had) {
        now.shown = { frame: now.frame, ms: performance.now() - now.at, touch: now.touch && performance.now() - now.touch }
        now.first = { width: top.offsetWidth, height: top.offsetHeight, ...pick(top) }
      } else if (now.shown && top) {
        const size = { width: top.offsetWidth, height: top.offsetHeight, ...pick(top) }
        now.drift = Math.max(now.drift, ...Object.keys(size).map((name) => Math.abs(size[name] - now.first[name])))
        const live = JSON.stringify([area(top), getComputedStyle(top).opacity])
        if (live !== now.live) Object.assign(now, { live, calm: performance.now() - now.at - now.shown.ms })
      }
      if (now.shown && now.leaving && list.length <= had) now.left ??= performance.now() - now.leaving
      things.forEach((el, i) => {
        if (!el.isConnected) return
        const r = el.getBoundingClientRect()
        const far = Math.max(Math.abs(r.x - places[i].x), Math.abs(r.y - places[i].y), Math.abs(r.width - places[i].width))
        if (far > now.moved) Object.assign(now, { moved: far, mover: squash(el.getAttribute('aria-label') || el.textContent || el.tagName).slice(0, 40) })
      })
      for (const [el, top] of scrolls) now.scrolled = Math.max(now.scrolled, Math.abs(el.scrollTop - top))
      if (now.on) requestAnimationFrame(tick)
    }
    // The menu's holder does not take part in the opening animation.
    const pick = (el) => {
      const r = el.parentElement.getBoundingClientRect()
      return { left: r.x, top: r.y }
    }
    const tick = () => {
      seen = serial
      channel.port2.postMessage(0)
    }
    requestAnimationFrame(tick)
  }
  window.match = {
    shown, drawn, area, texts, menu, menus, arm, rgb,
    watched: () => watch,
    controls: (root = document) =>
      [...root.querySelectorAll(controls)].filter(shown).map((el) => {
        const r = area(el)
        const x = Math.min(Math.max(r.x + r.width / 2, 0), innerWidth - 1)
        const y = Math.min(Math.max(r.y + r.height / 2, 0), innerHeight - 1)
        const hit = document.elementFromPoint(x, y)
        return { name: el.getAttribute('aria-label') || squash(el.textContent), ...r, onTop: !!hit && (el.contains(hit) || hit.contains(el)), words: texts(el).map((word) => word.text) }
      }),
  }
}

// ---- One window on one fresh copy of the made-up chats ----
const exact = (name) => ({ name, exact: true })
const tidy = (value) => (value instanceof RegExp ? String(value) : value)
const same = (got, want) => (want instanceof RegExp ? want.test(got) : got.replaceAll('…', '...').replaceAll("'", '’') === want.replaceAll('…', '...').replaceAll("'", '’'))
const must = (want) => (typeof want === 'string' && want[0] === '?' ? want.slice(1) : want)
const maybe = (want) => typeof want === 'string' && want[0] === '?'
// Items that may be missing are the only freedom. Everything else is exact.
function fits(got, want) {
  if (!want.length) return !got.length
  if (maybe(want[0]) && fits(got, want.slice(1))) return true
  return !!got.length && same(got[0], must(want[0])) && fits(got.slice(1), want.slice(1))
}
const picture = '<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96"><rect width="96" height="96" fill="#5ab4aa"/></svg>'
const browser = await chromium.launch({ channel: 'chrome' })
const results = []
let serial = 0
let opened = false

async function visit(check, size) {
  const directory = join(root, 'visit-' + ++serial)
  cpSync(seed, directory, { recursive: true })
  const app = open(directory)
  const server = createApp(app.services)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  const context = await browser.newContext({ ...sizes[size], deviceScaleFactor: Number(process.env.RGOS_TEST_SCALE) || 1, serviceWorkers: 'block', permissions: ['clipboard-read', 'clipboard-write'] })
  await context.route((url) => url.hostname !== '127.0.0.1' && /^https?:$/.test(url.protocol), (route) => route.abort())
  // The app looks signed in from afar, with a made-up owner.
  await context.route((url) => url.pathname === '/api/state', async (route) => {
    try {
      const response = await route.fetch()
      if (!response.ok()) return await route.fulfill({ response })
      const state = await response.json()
      if (!check.local) Object.assign(state, { remote: true, sessionControls: true })
      state.approvalRules ??= []
      if (check.withoutUsage) delete state.planUsage
      if (!check.ownName) state.owner = { name: 'Sam Taylor', photo: '/made-up/owner.svg' }
      await route.fulfill({ response, json: state })
    } catch {
      // The window closed first.
    }
  })
  await context.route('**/made-up/owner.svg*', (route) => route.fulfill({ contentType: 'image/svg+xml', body: picture }))
  await context.route('**/api/sessions', (route) =>
    route.fulfill({ json: { sessions: [{ id: 'made-up', label: 'This Mac', createdAt: Date.now(), lastSeenAt: Date.now(), expiresAt: Date.now() + 1e8, current: true }] } }))
  const places = { [bots.Milo.threadId]: 'pinned', ...(check.hidden && { [bots.Echo.threadId]: 'hidden' }) }
  const sections = check.sections
    ? [['s-one', 'Work', [bots.Atlas.threadId]], ['s-two', 'Films', [bots.Nova.threadId]], ['s-three', 'Later', [bots.Juniper.threadId]]].map(
        ([id, name, members]) => ({ id, name, members, collapsed: false }),
      )
    : []
  await context.addInitScript(
    ({ places, sections, unread }) => {
      if (location.protocol === 'about:') return
      if (localStorage.getItem('match.ready')) return
      localStorage.setItem('match.ready', '1')
      localStorage.setItem('rgos.roster.v1', JSON.stringify(places))
      localStorage.setItem('rgos.sections.v1', JSON.stringify(sections))
      if (unread) localStorage.setItem('rgos.roster-unread.v1', JSON.stringify([unread]))
    },
    { places, sections, unread: check.unread && bots.Juniper.threadId },
  )
  await context.addInitScript(eyes)
  const page = await context.newPage()
  page.setDefaultTimeout(wait)
  const wrong = []
  page.on('pageerror', (error) => wrong.push('The page broke: ' + error.message))
  const t = tools({ page, size, origin, wrong, name: check.name })
  try {
    await page.goto(origin + '/n/' + bots.Atlas.threadId)
    await expect(t.field).toBeVisible({ timeout: 20000 })
    opened = true
    await t.still()
    await check.run(t)
  } catch (error) {
    wrong.push('Stopped: ' + error.message.replace(/\x1b\[\d+m/g, '').split('\n').filter((line) => line.trim()).slice(0, 3).join(' '))
    await t.shoot('stopped')
  } finally {
    await context.close()
    server.closeAllConnections()
    server.close()
    app.close()
  }
  return wrong
}
function tools({ page, size, origin, wrong, name: title }) {
  const phone = size === 'phone'
  const main = page.getByRole('main')
  const aside = page.getByRole('complementary', exact('Conversations'))
  const list = page.getByRole('navigation', exact('Chat list'))
  const log = page.getByRole('log', exact('Messages'))
  const field = page.getByRole('textbox', exact('Message'))
  const row = (name) => list.getByRole('button', exact(name === 'Milo' ? 'Milo, main bot' : name))
  const dialog = (name) => page.getByRole('dialog', { name }).first()
  const press = (target) => (phone ? target.tap() : target.click())
  const yes = (ok, text) => ok || wrong.push(text)
  const equal = (what, got, want) => yes(JSON.stringify(got) === JSON.stringify(want), what + ': ' + JSON.stringify(got) + ', wanted ' + JSON.stringify(want))
  // Two pixels where a number is given, five where the wish says "about".
  const near = (what, got, want, room = 2) =>
    yes(Number.isFinite(got) && Math.abs(got - want) <= room, what + ' is ' + (Number.isFinite(got) ? Math.round(got * 10) / 10 : 'missing') + ', wanted ' + want + (room > 2 ? ' or so' : ''))
  const about = (what, got, want) => near(what, got, want, 5)
  const shoot = async (label) => {
    if (output) await page.screenshot({ path: join(output, (size + ' ' + title + ' ' + label).replace(/[^\w]+/g, '-') + '.png') }).catch(() => {})
  }
  const still = () =>
    page.evaluate(async () => {
      const busy = () => document.getAnimations().some((a) => a.playState === 'running' && a.effect?.getTiming().iterations !== Infinity)
      for (let i = 0; i < 60 && busy(); i++) await new Promise((done) => setTimeout(done, 25))
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
    })
  const box = async (target) => {
    const area = await target.boundingBox()
    assert(area, 'Expected something on screen')
    return { ...area, right: area.x + area.width, bottom: area.y + area.height }
  }
  const controls = (target) => (target ? target.evaluate((el) => window.match.controls(el)) : page.evaluate(() => window.match.controls()))
  const words = (target) => target.evaluate((el) => window.match.texts(el).map(({ node: _, ...word }) => word))
  const read = async (panel) => {
    await still()
    return page.evaluate((panel) => {
      const all = window.match.menus()
      return all.length ? window.match.menu(all.at(-1), panel) : undefined
    }, panel)
  }
  // Compare a menu with its list. The message shows both in full.
  function matches(what, menu, want) {
    if (!menu) return yes(false, what + ': no menu')
    const got = menu.parts.map((part) => (part.line ? '|' : (part.red ? '!' : '') + part.name))
    yes(fits(got, want), what + ':\n      has    ' + got.join('  ') + '\n      wanted ' + want.map(tidy).join('  '))
    yes(!menu.extra.length, what + ' also says: ' + menu.extra.join(', '))
    for (const part of menu.parts)
      if (!part.line && part.text !== undefined && !/\p{Extended_Pictographic}/u.test(part.name)) yes(part.icon, what + ': ' + part.name + ' has no icon')
  }
  // Rows of one menu follow each other at the same distance.
  function rows(what, menu, want, room = 2) {
    if (!menu) return
    const items = menu.parts.filter((part) => !part.line && part.text !== undefined && part.box.width > menu.box.width / 2)
    const wrongRows = items.filter((part) => Math.abs(part.box.height - want) > room)
    yes(!wrongRows.length, what + ': rows ' + [...new Set(wrongRows.map((part) => Math.round(part.box.height * 10) / 10))].join(' and ') + ' high, wanted ' + want)
  }
  function inside(what, menu) {
    if (!menu) return
    const { width, height } = page.viewportSize()
    const { x, y, right, bottom } = menu.box
    yes(x >= -1 && y >= -1 && right <= width + 1 && bottom <= height + 1, what + ' leaves the screen')
  }
  const arm = (skip) => page.evaluate((skip) => window.match.arm({ skip }), skip)
  const watched = () =>
    page.evaluate(() => {
      const now = window.match.watched()
      now.stop()
      const { stop: _, ...rest } = now
      return rest
    })
  function calm(what, seen, { holder = true, room = 0.6 } = {}) {
    yes(seen.moved <= 0.6, what + ' pushed "' + seen.mover + '" by ' + Math.round(seen.moved * 10) / 10)
    yes(seen.scrolled <= 0.6, what + ' moved the scroll place by ' + Math.round(seen.scrolled))
    if (holder) yes(seen.drift <= room, what + ' jumped by ' + Math.round(seen.drift * 10) / 10 + ' after it appeared')
  }
  const count = () => page.evaluate(() => window.match.menus().length)
  // Open a menu and watch it. A busy computer gets three tries for the speed.
  async function menu(what, act, want, { at, close = escape, room } = {}) {
    let seen
    for (let i = 0; i < 3; i++) {
      const before = await count()
      await arm(at)
      await act()
      await expect.poll(count, { message: what + ' did not open' }).toBeGreaterThan(before)
      await page.waitForTimeout(350)
      const now = await watched()
      if (!seen || (now.shown?.frame ?? 99) < (seen.shown?.frame ?? 99)) seen = now
      if (seen.shown?.frame <= 1 || i === 2) break
      await close()
      await expect.poll(count, { message: what + ' did not close' }).toBe(before)
      await still()
    }
    yes(seen.shown?.frame <= 1, what + ' came in frame ' + seen.shown?.frame + ' after the press (' + Math.round(seen.shown?.ms) + ' ms), wanted the first')
    calm(what, seen, { room })
    const got = await read()
    await shoot(what)
    if (want) matches(what, got, want)
    inside(what, got)
    return got
  }
  async function closeMenus() {
    for (let i = 0; i < 3 && (await count()); i++) {
      await page.keyboard.press('Escape')
      await still()
    }
    await expect.poll(count, { message: 'Escape should close the menu' }).toBe(0)
  }
  // A real finger that stays down.
  async function hold(what, target, want) {
    const area = await box(target)
    const at = { x: Math.round(area.x + Math.min(area.width / 2, 70)), y: Math.round(area.y + Math.min(area.height / 2, 40)) }
    const cdp = await page.context().newCDPSession(page)
    await arm(at)
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at] })
    let shown = true
    try {
      await expect.poll(count, { message: what + ' did not open while holding', timeout: 1500 }).toBeGreaterThan(0)
    } catch {
      shown = false
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await cdp.detach()
    if (!shown) return void yes(false, what + ' did not open after 1.5 seconds')
    await page.waitForTimeout(500)
    const seen = await watched()
    yes((await count()) > 0, what + ' closed when the finger lifted')
    yes(seen.shown?.touch > 300 && seen.shown.touch < 560, what + ' came after ' + Math.round(seen.shown?.touch) + ' ms of holding, wanted about 400')
    yes((seen.calm ?? 0) <= 420, what + ' needed ' + Math.round(seen.calm) + ' ms to come to rest, wanted about 250')
    calm(what, seen, { holder: false })
    const got = await read(true)
    await shoot(what)
    if (want) matches(what, got, want)
    inside(what, got)
    return got
  }
  async function item(name) {
    await press(page.getByRole('menuitem', typeof name === 'string' ? exact(name) : { name }).last())
    await still()
  }
  async function openList() {
    if (!phone || !(await main.evaluate((el) => !el.inert))) return
    await main.getByRole('button', exact('Conversations')).tap()
    await expect(aside).not.toHaveAttribute('inert')
    await still()
  }
  async function openChat(name) {
    await openList()
    await press(row(name))
    await expect(field).toHaveAttribute('placeholder', new RegExp(name + '$'))
    await still()
  }
  // The profile sits at the very bottom, with the owner's name on or in it.
  const profile = () => aside.getByRole('button', { name: /profile|^You\b|^Sam\b|settings and account/i }).last()
  async function openProfileMenu() {
    await profile().click()
  }
  const bubble = (yours) => log.getByText(yours ? 'Question 7 about the spring plan' : answer).last()
  // Words in this order. Says which one is missing and which one is in the wrong place.
  function ordered(what, found, want) {
    let last = -1
    const gone = []
    for (const entry of want) {
      const name = must(entry)
      const next = found.findIndex((word, i) => i > last && same(word, name))
      if (next >= 0) last = next
      else if (found.some((word) => same(word, name))) yes(false, what + ': "' + tidy(name) + '" is in the wrong place')
      else if (!maybe(entry)) gone.push(tidy(name))
    }
    yes(!gone.length, what + ' misses: ' + gone.join(', '))
  }
  function keeps(what, found, want) {
    const lost = want.filter((name) => !found.some((text) => name.test(text)))
    yes(!lost.length, what + ' lost ' + lost.map(tidy).join(', ') + '. It has ' + found.join(', '))
  }
  // The profile opens Settings at once. An older list still shows a menu first.
  async function phoneSettingsPage() {
    await openList()
    await profile().tap()
    await page.waitForTimeout(150)
    const menus = await count()
    if (menus) await item('Settings')
    const sheet = page.getByRole('dialog').first()
    await expect(sheet).toBeVisible()
    await page.waitForTimeout(500)
    await still()
    return { sheet, menus }
  }
  async function tapWord(inside, name) {
    const wanted = name instanceof RegExp ? name.source : '^' + name + '$'
    const find = (el, source) => {
      const word = window.match.texts(el).find((word) => new RegExp(source).test(word.text))
      word?.node.parentElement.scrollIntoView({ block: 'center' })
      const again = word && window.match.texts(el).find(({ node }) => node === word.node)
      return again && { x: again.x + again.width / 2, y: again.y }
    }
    await inside.evaluate(find, wanted)
    await still()
    const at = await inside.evaluate(find, wanted)
    assert(at, 'There is no ' + tidy(name))
    await page.touchscreen.tap(at.x, at.y)
  }
  const escape = async () => {
    await page.keyboard.press('Escape')
    await still()
  }
  const mod = (keys) => page.keyboard.press('ControlOrMeta+' + keys)
  // Something the owner asked for opens. Then everything closes again.
  async function reaches(what, act, target) {
    try {
      await act()
      await expect(target).toBeVisible()
    } catch (error) {
      yes(false, what + ' cannot be reached: ' + error.message.replace(/\x1b\[\d+m/g, '').split('\n')[0])
      await shoot(what)
    }
    // A plain reload would reopen the page just left.
    await page.goto('about:blank')
    await page.goto(origin + '/n/' + bots.Atlas.threadId)
    await expect(field).toBeVisible()
    await still()
  }
  return {
    page, phone, origin, main, aside, list, log, field, row, dialog, press, yes, equal, near, about, shoot, still, box, controls, words, read, matches, rows,
    inside, menu, closeMenus, hold, item, openList, openChat, profile, openProfileMenu, bubble, ordered, keeps, phoneSettingsPage, tapWord, escape, mod, reaches, count, arm, watched, calm,
  }
}
const corner = ({ box }, { x, y }) =>
  Math.min(...[box.x, box.right].flatMap((left) => [box.y, box.bottom].map((top) => Math.max(Math.abs(left - x), Math.abs(top - y)))))
const lines = (menu) => menu.parts.filter((part) => part.line).length

// ---- The checks. The letter is the part of the work it belongs to. ----
const checks = []
const check = (part, name, size, run, options = {}) => checks.push({ part, name, size, run, ...options })

check('A', 'bottom of the sidebar', 'mac', async (t) => {
  const side = await t.box(t.aside)
  const { height } = t.page.viewportSize()
  const foot = (await t.controls(t.aside)).filter((button) => button.y > height - 80)
  const controls = foot.filter((button) => /apps|profile| plan: /i.test(button.name)).sort((a, b) => a.x - b.x)
  t.equal('Buttons at the bottom', controls.map((button) => (/apps/i.test(button.name) ? 'apps' : /profile/i.test(button.name) ? 'profile' : button.name.split(' ')[0])), ['profile', 'apps', 'ChatGPT', 'Claude'])
  const button = t.profile()
  const [name] = (await t.words(button)).filter((word) => /^\p{L}/u.test(word.text))
  t.equal('Name beside the photo', name?.text, 'Sam T')
  t.near('Name size', name?.size, 14, 0.5)
  const photo = button.locator('img').first()
  t.yes(await photo.count(), 'The profile shows no photo')
  if (await photo.count()) {
    const face = await t.box(photo)
    t.near('Photo width', face.width, 36)
    t.near('Photo left', face.x - side.x, 12)
    t.near('Space under the photo', height - face.bottom, 16)
  }
  const apps = foot.find((entry) => /apps/i.test(entry.name))
  t.near('Connect apps width', apps?.width, 36)
  t.near('Connect apps center', apps && apps.y + apps.height / 2, height - 34)
  t.yes(apps && name && apps.x >= name.right, 'Connect apps should stand to the right of the name')
})
check('A', 'collapse button at the top', 'mac', async (t) => {
  const button = t.page.getByRole('button', exact('Toggle compact sidebar'))
  if (!(await button.count())) return t.yes(false, 'There is no button named Toggle compact sidebar')
  const seen = () => button.evaluate((el) => {
    let see = 1
    for (let up = el; up; up = up.parentElement) see *= Number(getComputedStyle(up).opacity)
    return getComputedStyle(el).visibility === 'visible' ? see : 0
  })
  const places = () => t.page.evaluate(() => [...document.querySelectorAll('aside button')].map((el) => Math.round(el.getBoundingClientRect().x) + ',' + Math.round(el.getBoundingClientRect().y)).join(' '))
  await t.page.mouse.move(700, 500)
  await t.page.waitForTimeout(400)
  t.yes((await seen()) < 0.05, 'It shows while the pointer is somewhere else')
  const before = await places()
  await t.page.mouse.move(100, 500)
  await expect.poll(seen, { message: 'It should show with the pointer over the sidebar' }).toBeGreaterThan(0.6)
  t.equal('Places after it shows', await places(), before)
  const area = await t.box(button)
  const search = await t.box(t.aside.getByRole('button', { name: /^Search/ }).first())
  const fresh = await t.box(t.aside.getByRole('button', { name: /^New bot/i }).first())
  t.near('Width', area.width, 24)
  t.near('Height', area.height, 24)
  t.near('Left', area.x, 112)
  t.near('Top', area.y, 18)
  t.near('Gap to Search', search.x - area.right, 10)
  t.near('Search left', search.x, 146)
  t.near('New bot left', fresh.x, 192)
  const icon = await t.box(button.locator('svg').first())
  t.near('Icon', icon.width, 14)
  const plain = await button.evaluate((el) => window.match.rgb(getComputedStyle(el).backgroundColor)[3] === 0 && getComputedStyle(el).borderTopWidth === '0px')
  t.yes(plain, 'It has a circle or edge around it')
  await t.page.mouse.move(700, 500)
  await button.focus()
  await expect.poll(seen, { message: 'It should show with the keyboard on it' }).toBeGreaterThan(0.6)
})
check('A', 'profile menu', 'mac', async (t) => {
  const menu = await t.menu('Profile menu', t.openProfileMenu, wanted.profile)
  t.about('Width', menu.box.width, 230)
  // Follows the photo, which sits at 12 beside the usage rings.
  t.near('Left', menu.box.x, 8)
  t.rows('Profile menu', menu, 34)
  const face = await t.box(t.profile())
  t.yes(menu.box.bottom <= face.y + 2 && menu.box.bottom > face.y - 12, 'It should end just above the profile: ' + Math.round(menu.box.bottom) + ' against ' + Math.round(face.y))
  const more = await t.menu('More menu', async () => {
    await t.page.getByRole('menuitem', exact('More')).focus()
    await t.page.keyboard.press('Enter')
  }, wanted.profileMore, { close: () => t.page.keyboard.press('ArrowLeft') })
  t.about('More width', more.box.width, 180)
  t.near('Gap between the menus', more.box.x - menu.box.right, measured.moreGap)
  t.about('More below the menu', more.box.bottom - menu.box.bottom, measured.moreBelow)
  t.rows('More menu', more, 34)
  await t.closeMenus()
  for (const [name, title] of [['Changelog', /what.s new|changelog/i], ['Help center', /help/i], ['Keyboard shortcuts', /keyboard shortcuts/i], ['About', /about|rhare/i]])
    await t.reaches(name, async () => {
      await t.openProfileMenu()
      await t.item('More')
      await t.item(name)
    }, t.dialog(title))
  for (const [name, title] of [[/^Usage/, /usage|settings/i], ['Settings', /settings|general/i], ['Sign out', /./]])
    await t.reaches(String(name), async () => {
      await t.openProfileMenu()
      await t.item(name)
    }, t.dialog(title))
})
check('A', 'profile menu without a login', 'mac', async (t) => {
  await t.menu('Profile menu', t.openProfileMenu, wanted.profileLocal)
}, { local: true })
check('A', 'new homes', 'mac', async (t) => {
  const group = t.dialog(/new group/i)
  await t.reaches('New group with the keyboard', () => t.mod('Shift+n'), group)
  const find = (text, name) => async () => {
    await t.mod('k')
    await t.dialog('Search').getByRole('combobox').fill(text)
    const row = t.dialog('Search').getByRole('option', { name }).or(t.dialog('Search').getByRole('button', { name })).first()
    await row.click()
  }
  await t.reaches('New group from Search', find('new group', /new group chat/i), group)
  await t.reaches('Vault from Search', find('vault', /vault/i), t.dialog(/vault/i))
  await t.reaches('Computer from Search', find('computer', /computer/i), t.dialog(/computer|connect/i))
  await t.reaches('New group from New bot', async () => {
    await t.mod('n')
    const row = t.dialog(/new bot/i).getByRole('button', { name: /new group chat/i })
    await expect(t.dialog(/new bot/i)).toBeVisible()
    if (!(await row.filter({ visible: true }).count())) await t.dialog(/new bot/i).getByText('More options', { exact: true }).click()
    await row.filter({ visible: true }).first().click()
  }, group)
  const settings = t.page.getByRole('dialog').first()
  const open = async (name) => {
    await t.mod(',')
    await settings.getByRole('navigation', exact('Settings')).getByRole('button', exact(name)).click()
  }
  await t.reaches('Vault in Settings', () => open('Vault'), settings.getByText('Vault', { exact: true }).last())
  await t.reaches('Computer in Settings', () => open('Connections'), settings.getByRole('button', { name: /computer/i }).first())
  t.equal('Hidden Bots without hidden chats', await t.list.getByText(/^Hidden (Bots|chats)$/).count(), 0)
})
check('A', 'chat menu of a bot', 'mac', async (t) => {
  const area = await t.box(t.row('Nova'))
  const at = { x: Math.round(area.x + 90), y: Math.round(area.y + area.height / 2) }
  const right = () => t.page.mouse.click(at.x, at.y, { button: 'right' })
  const menu = await t.menu('Chat menu', right, wanted.chat, { at })
  t.about('Width', menu.box.width, 200)
  t.rows('Chat menu', menu, 34)
  t.yes(corner(menu, at) <= 4, 'A corner should open at the pointer, it is ' + Math.round(corner(menu, at)) + ' away')
  await t.closeMenus()
  // Rename left this menu. The bot's own page has it.
  await t.reaches('Rename a bot', async () => {
    await t.main.getByRole('button', { name: /details/i }).first().click()
    await t.still()
    await t.page.getByRole('complementary', { name: /details/i }).getByRole('button', { name: /settings/i }).first().click()
    // Without an Edit button on the page, the picture opens the same form.
    const edit = t.page.getByRole('button', { name: /^(edit|rename)( · profile)?$/i }).filter({ visible: true })
    await t.still()
    await ((await edit.count()) ? edit.first() : t.page.getByRole('button', { name: 'Edit avatar' }).last()).click()
  }, t.page.getByRole('dialog').getByRole('textbox', { name: /name/i }).first())
})
check('A', 'chat menu of a pinned bot', 'mac', async (t) => {
  const menu = await t.menu('Pinned chat menu', () => t.row('Milo').click({ button: 'right' }), wanted.chatPinned, { at: await middle(t, 'Milo') })
  t.about('Width', menu.box.width, 200)
})
check('A', 'chat menu of a group', 'mac', async (t) => {
  await t.menu('Group chat menu', () => t.row('Studio').click({ button: 'right' }), wanted.chatGroup, { at: await middle(t, 'Studio') })
  await t.closeMenus()
  await t.reaches('Rename a group', async () => {
    await t.row('Studio').click()
    await t.main.getByRole('button', { name: /group details/i }).first().click()
    await t.still()
    await t.page.getByRole('complementary', { name: /details/i }).getByRole('button', { name: /rename|name|edit|settings/i }).first().click()
  }, t.page.getByRole('textbox', { name: /name|title/i }).first())
})
check('A', 'chat menu with sections', 'mac', async (t) => {
  await t.menu('Chat menu', () => t.row('Nova').click({ button: 'right' }), wanted.chatWithSections, { at: await middle(t, 'Nova') })
}, { sections: true })
check('A', 'hidden chats', 'mac', async (t) => {
  const head = t.list.getByRole('button', { name: /hidden bots/i }).first()
  await expect(head).toBeVisible()
  t.equal('Echo while folded', await t.row('Echo').count(), 0)
  const bottom = (await t.box(head)).y
  const others = (await t.controls(t.list)).filter((button) => !/hidden/i.test(button.name))
  t.yes(others.every((button) => button.y < bottom), 'Hidden Bots should be the very last thing in the list')
  await head.click()
  await expect(t.row('Echo')).toBeVisible()
  await t.still()
  const menu = await t.menu('Hidden chat menu', () => t.row('Echo').click({ button: 'right' }), undefined, { at: await middle(t, 'Echo') })
  const names = menu.parts.filter((part) => !part.line).map((part) => (part.red ? '!' : '') + part.name)
  t.ordered('Hidden chat menu', names, ['Unhide', 'Mark as unread', 'New window', 'Copy conversation ID', '!Delete'])
  t.yes(!names.some((name) => /hide from sidebar|rename|manage/i.test(name)), 'Hidden chat menu has too much: ' + names.join(', '))
  await t.item('Unhide')
  await expect(head).toHaveCount(0)
  await expect(t.row('Echo')).toBeVisible()
}, { hidden: true })
check('A', 'section menu', 'mac', async (t) => {
  const head = t.list.getByRole('button', { name: /(expand|collapse) films/i }).first()
  const area = await t.box(head)
  const at = { x: area.x + 30, y: area.y + area.height / 2 }
  await t.menu('Section menu, right-click', () => head.click({ button: 'right' }), wanted.sectionMac, { at })
  await t.closeMenus()
  await head.hover()
  const dots = (await t.controls(t.list)).filter((button) => Math.abs(button.y + button.height / 2 - at.y) < 8 && button.x > area.x + 40 && button.width < 40).at(-1)
  t.yes(dots, 'The section has no "..." button')
  if (dots) await t.menu('Section menu, dots', () => t.page.mouse.click(dots.x + dots.width / 2, dots.y + dots.height / 2), wanted.sectionMac, { at: { x: dots.x + 2, y: at.y } })
  await t.item('Move down')
  await sectionOrder(t, ['Work', 'Later', 'Films'])
}, { sections: true })
check('A', 'compact sidebar', 'mac', async (t) => {
  await t.mod('b')
  await t.still()
  const side = await t.box(t.aside)
  t.about('Width', side.width, 88)
  const buttons = await t.controls(t.aside)
  const { height } = t.page.viewportSize()
  const chats = buttons.filter((button) => ['Milo, main bot', 'Atlas', 'Nova', 'Juniper', 'Studio', 'Echo'].includes(button.name)).sort((a, b) => a.y - b.y)
  t.equal('First chat', chats[0]?.name, 'Milo, main bot')
  const loose = chats.slice(1)
  for (const [i, chat] of loose.entries()) if (i) t.about('Distance to ' + chat.name, chat.y + chat.height / 2 - loose[i - 1].y - loose[i - 1].height / 2, 58)
  const kind = (name) => (/compact|sidebar/i.test(name) ? 'toggle' : /new/i.test(name) ? 'plus' : /search/i.test(name) ? 'search' : /apps/i.test(name) ? 'apps' : /profile|^You|Sam/i.test(name) ? 'photo' : name)
  const column = buttons.filter((button) => button.y > height - 300 && !chats.includes(button) && !/chat actions| plan: /i.test(button.name)).sort((a, b) => a.y - b.y)
  t.equal('Bottom column', column.map((button) => kind(button.name)), ['toggle', 'plus', 'search', 'photo', 'apps'])
  for (const [i, button] of column.slice(0, 3).entries()) if (i) t.about('Distance to ' + kind(button.name), button.y + button.height / 2 - column[i - 1].y - column[i - 1].height / 2, 40)
  const icons = await t.aside.evaluate((el, low) => [...el.querySelectorAll('button')].filter((button) => window.match.shown(button) && !button.matches('.ur-plan, .sb-profile, .up-icon') && button.getBoundingClientRect().y > low)
    .map((button) => ({
      name: button.getAttribute('aria-label'),
      // The drawing itself, without the empty edge around it.
      icon: (() => {
        const all = [...button.querySelectorAll('svg *')].map((part) => part.getBoundingClientRect())
        return Math.max(...all.map((r) => r.right)) - Math.min(...all.map((r) => r.x))
      })(), circle: window.match.rgb(getComputedStyle(button).backgroundColor)[3] > 0 })), height - 300)
  for (const { name, icon, circle } of icons.slice(0, 4)) {
    t.near('Drawing of ' + name, icon, 13, 3)
    t.yes(!circle, name + ' has a circle')
  }
  t.equal('Letter mark', await t.aside.getByRole('img', { name: 'Rhare OS' }).count(), 0)
})

check('C', 'message menu of a bot', 'mac', async (t) => {
  const area = await t.box(t.bubble())
  const at = { x: Math.round(area.x + 60), y: Math.round(area.y + 10) }
  const menu = await t.menu('Message menu', () => t.page.mouse.click(at.x, at.y, { button: 'right' }), wanted.messageBot, { at })
  t.near('Width', menu.box.width, 214)
  t.rows('Message menu', menu, 34)
  t.yes(corner(menu, at) <= 4, 'A corner should open at the pointer, it is ' + Math.round(corner(menu, at)) + ' away')
  const faces = menu.parts.slice(0, 6)
  for (const [i, face] of faces.entries()) if (i) t.near('Distance between reactions', face.box.x - faces[i - 1].box.x, 34)
  await t.item('Copy request ID')
  t.yes(/^[\w-]{8,}$/.test(await t.page.evaluate(() => navigator.clipboard.readText())), 'Copy request ID copied something else')
})
check('C', 'message menu of yours', 'mac', async (t) => {
  const menu = await t.menu('Your message menu', () => t.bubble(true).click({ button: 'right' }), wanted.messageYours)
  t.near('Width', menu.box.width, 214)
})
check('C', 'message dots and smiley', 'mac', async (t) => {
  await t.bubble().hover()
  const last = t.log.getByRole('article').last()
  const dots = last.getByRole('button', { name: /^More/ }).last()
  const button = await t.box(dots)
  const menu = await t.menu('Dots menu', () => dots.click(), wanted.messageDots)
  t.yes(menu.box.bottom <= button.y + 2, 'The dots menu should open above the button')
  t.rows('Dots menu', menu, 34)
  await t.closeMenus()
  await t.bubble().hover()
  const smile = last.getByRole('button', { name: /^React/ }).first()
  const face = await t.box(smile)
  const pill = await t.menu('Reaction row', () => smile.click(), reactions)
  t.near('Reaction row height', pill.box.height, measured.reactionRow)
  t.yes(pill.box.y >= face.bottom - 2, 'The reaction row should open below the smiley')
  t.yes(pill.box.right > face.right, 'The reaction row should reach to the right of the smiley')
})
check('C', 'all message actions', 'mac', async (t) => {
  const holds = async (what, act, want) => {
    const menu = await t.menu(what, act)
    const names = menu.parts.filter((part) => !part.line).map((part) => part.name)
    t.keeps(what, names, want)
    await t.closeMenus()
  }
  await holds('Option and right-click', () => t.bubble().click({ button: 'right', modifiers: ['Alt'] }), messageTools.bot)
  await holds('Option and right-click on yours', () => t.bubble(true).click({ button: 'right', modifiers: ['Alt'] }), messageTools.yours)
  await holds('Option and dots', async () => {
    await t.bubble().hover()
    await t.log.getByRole('article').last().getByRole('button', { name: /^More/ }).last().click({ modifiers: ['Alt'] })
  }, messageTools.bot)
  for (const key of ['Shift+F10', 'ContextMenu'])
    await holds(key, async () => {
      await t.log.getByRole('article').last().focus()
      await t.page.keyboard.press(key)
    }, messageTools.bot)
  await t.mod('/')
  await expect(t.dialog(/keyboard shortcuts/i)).toBeVisible()
  await t.still()
  t.yes((await t.words(t.dialog(/keyboard shortcuts/i))).some((word) => word.text === 'All message actions'), 'Keyboard shortcuts does not list All message actions')
})
async function composer(t) {
  const area = await t.box(t.field)
  return (await t.controls(t.main)).filter((button) => Math.abs(button.y + button.height / 2 - area.y - area.height / 2) < 30 && button.onTop)
}
check('C', 'message box and plus menu', 'mac', async (t) => {
  const kind = (name) => (/^(more actions|add)/i.test(name) ? 'plus' : /dictat|mic/i.test(name) ? 'mic' : /call|voice/i.test(name) ? 'voice' : /^send/i.test(name) ? 'send' : /^model/i.test(name) ? 'model' : name)
  // The model beside the microphone is the owner's own wish, not in the reference.
  t.equal('Buttons in the message box', (await composer(t)).map((button) => kind(button.name)), ['plus', 'model', 'mic', 'voice'])
  await t.field.fill('Hello')
  t.equal('Buttons with text', (await composer(t)).map((button) => kind(button.name)), ['plus', 'model', 'mic', 'send'])
  await t.field.fill('')
  const plus = t.main.getByRole('button', exact('More actions')).last()
  const button = await t.box(plus)
  const menu = await t.menu('Plus menu', () => plus.click(), wanted.plus)
  t.about('Width', menu.box.width, 202)
  t.rows('Plus menu', menu, 34)
  t.yes(menu.box.bottom <= button.y + 2, 'The plus menu should open above the message box')
  t.yes(menu.parts.find((part) => part.name === 'Teach a task')?.redIcon, 'Teach a task should have a red dot in a ring')
  await t.item(/^Model/)
  await expect(t.page.locator('.mc-tabs').getByRole('button', exact('ChatGPT'))).toBeVisible()
})
check('C', 'plus menu of a group', 'mac', async (t) => {
  await t.openChat('Studio')
  await t.menu('Plus menu', () => t.main.getByRole('button', exact('More actions')).last().click(), wanted.plusGroup)
})
check('F', 'message box and plus menu on the phone', 'phone', async (t) => {
  await t.shoot('rest')
  t.equal('Buttons in the message box', (await composer(t)).length, 4)
  const plus = t.main.getByRole('button', exact('More actions')).last()
  // The pressed button is a little smaller, so the place it gives is off by up to 1.
  await t.menu('Plus menu', () => plus.tap(), wanted.plusPhone, { room: 1 })
})
check('F', 'search and the bottom of the list on the phone', 'phone', async (t) => {
  let asked = 0
  await t.page.route('**/api/integrations', (route) => {
    const body = route.request().postDataJSON()
    if (body) asked++
    const items = ['googlecalendar', 'notion', 'gmail', 'slack'].map((slug) => ({ slug, name: slug, description: '', status: 'connected' }))
    return route.fulfill({ json: body ? { items, nextCursor: null } : { configured: true, csrf: '' } })
  })
  await t.page.reload()
  await t.openList()
  const pill = t.aside.getByRole('button', exact('Connect apps'))
  await expect(pill.locator('.ca-app-icon'), 'The pill should show three connected apps').toHaveCount(3)
  t.equal('Tiles in the pill, with the plus', await pill.locator('i').count(), 4)
  t.equal('Times it asked for the apps', asked, 1)
  await t.shoot('list')
  await t.aside.getByRole('button', exact('Search')).tap()
  await t.still()
  await t.shoot('search')
}, { withoutUsage: true })
check('C', 'details panel', 'mac', async (t) => {
  t.equal('Dots at the top right of the chat', await t.main.getByRole('button', { name: /^Chat tools$/ }).filter({ visible: true }).count(), 0)
  const pill = t.main.getByRole('button', { name: /details/i }).first()
  const arrows = () => pill.evaluate((el) => [...el.querySelectorAll('svg')].filter((icon) => window.match.drawn(icon) && icon.getBoundingClientRect().width <= 18).length)
  const quiet = await t.box(pill)
  t.equal('Arrows on the name at rest', await arrows(), 0)
  await pill.hover()
  await t.still()
  t.equal('Arrows on the name under the pointer', await arrows(), 1)
  await t.page.mouse.move(600, 600)
  await t.still()
  t.equal('Arrows after the pointer left', await arrows(), 0)
  t.near('Name width after the pointer left', (await t.box(pill)).width, quiet.width)
  const tools = async (what, menu) => {
    const names = menu.parts.filter((part) => !part.line).map((part) => part.name)
    // A long list may keep its second half behind "More tools".
    if (names.some((name) => /^more tools/i.test(name))) {
      await t.item(/^more tools/i)
      names.push(...((await t.read())?.parts ?? []).filter((part) => !part.line).map((part) => part.name))
    }
    t.keeps(what, names, chatTools)
    return names
  }
  let fromName
  try {
    fromName = await tools('Right-click on the name', await t.menu('Right-click on the name', () => pill.click({ button: 'right' })))
  } catch (error) {
    t.yes(false, error.message.split('\n')[0])
  }
  await t.closeMenus()
  const scroll = () => t.log.evaluate((el) => {
    for (let up = el; up; up = up.parentElement) if (up.scrollHeight > up.clientHeight + 1 && up.scrollTop) return up.scrollTop
    return 0
  })
  await t.log.hover()
  await t.page.mouse.wheel(0, -300)
  await t.page.waitForTimeout(400)
  const place = await scroll()
  await pill.click()
  const panel = t.page.getByRole('complementary', { name: /details/i })
  await expect(panel).toBeVisible()
  await t.still()
  t.equal('Arrows with details open', await arrows(), 0)
  const top = (await t.controls(panel)).filter((button) => button.y < 60 && button.width < 60).sort((a, b) => a.x - b.x)
  const side = await t.box(panel)
  t.equal('Buttons at the top of details', top.length, 3)
  t.yes(/settings/i.test(top[0]?.name ?? ''), 'The gear should come first')
  t.near('Gear left', top[0]?.x - side.x, 12)
  if (top.length === 3) {
    t.near('Dots width', top[1].width, 36)
    t.near('Dots right of the gear', top[1].x - top[0].right, 8)
    const menu = await t.menu('Details dots', () => t.page.mouse.click(top[1].x + 18, top[1].y + 18))
    const names = await tools('Details dots', menu)
    if (fromName) t.equal('Both ways to the same list', names, fromName)
    await t.closeMenus()
  }
  const found = (await t.words(panel)).map((word) => word.text)
  t.ordered('Details, Activity', found, ['Activity', 'Library', 'About', 'Routines', 'Morning calendar', '?Suggested', 'Computer', /^Bot[’']s computer$/, '?Voice chat', 'Recent activity'])
  t.yes(!found.includes('Shared computer'), 'Computer should be one row')
  await panel.getByRole('tab', { name: 'Library' }).click()
  await t.page.keyboard.press('Escape')
  await expect(panel).toHaveCount(0)
  await t.still()
  t.near('Scroll place after details', await scroll(), place)
  await pill.click()
  await expect(panel.getByRole('tab', { name: 'Library' })).toHaveAttribute('aria-selected', 'true')
})
check('C', 'find in chat', 'mac', async (t) => {
  await t.mod('f')
  const field = t.page.getByPlaceholder(/^Find in chat/).first()
  await expect(field).toBeVisible()
  await t.still()
  await t.shoot('bar')
  // The bar is the smallest thing around the field that holds its buttons.
  const bar = await field.evaluate((el) => {
    let up = el.parentElement
    while (up && window.match.controls(up).length < 3) up = up.parentElement
    const small = (box) => box && box.getBoundingClientRect().height < 70 && box.getBoundingClientRect().width < 500
    while (small(up?.parentElement)) up = up.parentElement
    return up && { ...window.match.area(up), radius: parseFloat(getComputedStyle(up).borderRadius), buttons: window.match.controls(up).map((button) => button.name) }
  })
  const { width } = t.page.viewportSize()
  if (!bar || bar.width > width - 100) return t.yes(false, 'There is no floating bar with up, down and close buttons')
  t.about('Width', bar.width, measured.findWidth)
  t.near('Height', bar.height, measured.findHeight)
  t.near('Right space', width - bar.right, 10)
  t.near('Corner', bar.radius, 14)
  t.equal('Buttons', bar.buttons.map((name) => (/prev|up|older/i.test(name) ? 'up' : /next|down|newer/i.test(name) ? 'down' : /close/i.test(name) ? 'close' : name)), ['up', 'down', 'close'])
  const name = await t.box(t.main.getByRole('button', { name: /details/i }).first())
  t.yes(bar.y >= name.bottom - 2, 'The bar should hang under the name')
})

check('D', 'keyboard shortcuts', 'mac', async (t) => {
  await t.mod('/')
  const dialog = t.dialog(/keyboard shortcuts/i)
  await expect(dialog).toBeVisible()
  await t.still()
  await t.shoot('open')
  const area = await t.box(dialog)
  t.near('Width', area.width, 905, 9)
  t.near('Centered', area.x + area.width / 2, 470)
  const found = (await t.words(dialog)).filter((word) => !word.key)
  const title = found.find((word) => word.text === 'Keyboard shortcuts')
  t.near('Title size', title?.size, 18, 0.5)
  const half = area.x + area.width / 2
  // Names start at the left edge of their column. Hints and keys come after them.
  const column = (inside) => {
    const all = found.filter((word) => word !== title && inside(word.x))
    const left = Math.min(...all.map((word) => word.x))
    return all.filter((word) => word.x < left + 4)
  }
  const left = column((x) => x < half)
  const right = column((x) => x >= half)
  t.ordered('Left column', left.map((word) => word.text), shortcuts.left)
  t.ordered('Right column', right.map((word) => word.text), shortcuts.right)
  const known = [...shortcuts.left, ...shortcuts.right].map(must)
  const extra = [...left, ...right].map((word) => word.text).filter((text) => !known.some((name) => same(text, name)))
  // Written down for a person to read. An extra row is fine when it truly works.
  if (extra.length) console.log('         more rows: ' + extra.join(', '))
  const at = (name) => left.find((word) => word.text === name)?.y
  t.near('Distance between rows', at('Settings') - at('Compact sidebar'), measured.keyRows)
  const letter = dialog.locator('kbd').filter({ hasText: /^[A-Z]$/ }).first()
  const cap = await t.box(letter)
  t.near('Key height', cap.height, 20)
  t.near('Key letters', (await letter.evaluate((el) => parseFloat(getComputedStyle(el).fontSize))), 11, 0.5)
  await t.escape()
  await expect(t.page.getByRole('dialog')).toHaveCount(0)
  const panel = t.page.getByRole('complementary', { name: /details/i })
  for (const [name, keys, target] of [
    ['Search', 'ControlOrMeta+k', t.dialog('Search')], ['New Bot', 'ControlOrMeta+n', t.dialog(/new bot/i)], ['Settings', 'ControlOrMeta+,', t.page.getByRole('dialog').first()],
    ['Details', 'Meta+Shift+i', panel], ['Connect apps', 'ControlOrMeta+Shift+m', t.dialog(/connect apps/i)],
  ]) await t.reaches(name + ' with the keyboard', () => t.page.keyboard.press(keys), target)
  await t.mod('l')
  await expect(t.field).toBeFocused()
  await t.mod('Shift+u')
  await expect(t.row('Atlas')).toHaveAccessibleDescription(/unread/i)
  await t.mod('Shift+u')
  await expect(t.row('Atlas'), 'The same keys should mark it as read again').not.toHaveAccessibleDescription(/unread/i)
})
check('D', 'keyboard shortcuts on the phone', 'phone', async (t) => {
  await t.mod('/')
  const dialog = t.dialog(/keyboard shortcuts/i)
  await expect(dialog).toBeVisible()
  await t.still()
  const found = (await t.words(dialog)).filter((word) => !word.key)
  t.ordered('One column', found.map((word) => word.text), ['Essentials', 'Chat', 'Navigation', 'Panels'])
  const heads = found.filter((word) => ['Essentials', 'Chat', 'Navigation', 'Panels'].includes(word.text))
  t.yes(heads.length > 1 && heads.every((word) => Math.abs(word.x - heads[0].x) < 2), 'The groups should stand under each other')
})
check('D', 'about', 'mac', async (t) => {
  await t.openProfileMenu()
  await t.item('More')
  await t.item('About')
  const dialog = t.page.getByRole('dialog').first()
  await expect(dialog).toBeVisible()
  await t.still()
  await t.shoot('open')
  const area = await t.box(dialog)
  t.about('Width', area.width, measured.aboutWidth)
  const found = await t.words(dialog)
  t.ordered('About', found.map((word) => word.text), ['Rhare OS', /^Version \S+( \(build \d+\))?$/, /^Built( .*\d{4})?$/, 'Copy version info'])
  t.near('Name size', found.find((word) => word.text === 'Rhare OS')?.size, 20, 0.5)
  const icon = await t.box(dialog.locator('img,svg').filter({ visible: true }).first())
  const pictures = await dialog.evaluate((el, size) => [...el.querySelectorAll('img,svg,div,span')].map((part) => part.getBoundingClientRect()).filter((r) => Math.abs(r.width - size) <= 3 && Math.abs(r.height - size) <= 3).length, measured.aboutIcon)
  t.yes(pictures, 'The app icon should be ' + measured.aboutIcon + ', it is ' + Math.round(icon.width))
  t.equal('Buttons', (await t.controls(dialog)).map((button) => (/close/i.test(button.name) ? 'Close' : button.name)).sort(), ['Close', 'Copy version info'])
  await dialog.getByRole('button', { name: 'Copy version info' }).click()
  t.yes(/version/i.test(await t.page.evaluate(() => navigator.clipboard.readText())), 'Copy version info copied something else')
})
check('D', 'what’s new and help', 'mac', async (t) => {
  for (const [name, least] of [['Changelog', 2], ['Help center', 6]]) {
    await t.openProfileMenu()
    await t.item('More')
    await t.item(name)
    const dialog = t.page.getByRole('dialog').first()
    await expect(dialog).toBeVisible()
    await t.still()
    await t.shoot(name)
    const found = (await t.words(dialog)).map((word) => word.text)
    t.yes(found.length > least, name + ' is almost empty')
    if (name === 'Changelog') t.yes(found.some((text) => /\b(20\d\d|\d{1,2}) ?/.test(text) && /jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec/i.test(text)), 'Changelog shows no dates')
    else for (const topic of [/bot/i, /group/i, /hid/i, /vault/i, /apps/i, /work back|recover|restore|backup/i]) t.yes(found.some((text) => topic.test(text)), 'Help center says nothing about ' + tidy(topic))
    await t.escape()
    await expect(t.page.getByRole('dialog')).toHaveCount(0)
  }
})
check('D', 'bot page dots', 'phone', async (t) => {
  await t.main.getByRole('button', { name: /details/i }).first().tap()
  const page = t.dialog(/details|settings/i)
  await expect(page).toBeVisible()
  await t.still()
  const top = (await t.controls(page)).filter((button) => button.y < 130 && button.width < 60 && button.onTop).sort((a, b) => b.x - a.x)[0]
  const at = { x: top.x + top.width / 2, y: top.y + top.height / 2 }
  const menu = await t.menu('Bot page dots', () => t.page.touchscreen.tap(at.x, at.y), wanted.botPage, { at })
  t.about('Width', menu.box.width, 250)
  t.near('Lines', lines(menu), 0, 0)
  t.yes(menu.box.right <= top.right + 4 && menu.box.right >= top.right - 12 && Math.abs(menu.box.y - top.y) < 60, 'It should grow from the button')
})

check('B', 'settings on the phone', 'phone', async (t) => {
  const { sheet, menus } = await t.phoneSettingsPage()
  t.equal('Menus after tapping the profile', menus, 0)
  await t.shoot('open')
  const found = await t.words(sheet)
  t.ordered('Settings', found.map((word) => word.text), phoneSettings)
  t.yes(found.some((word) => /rules?$/.test(word.text)), 'Permissions shows no true summary')
  const known = phoneSettings.map(must)
  const extra = (await t.controls(sheet)).filter((button) => !/^(close|done)/i.test(button.name) && !button.words.concat(button.name).some((word) => known.some((name) => same(word, name))))
  t.equal('Rows that are not on the list', extra.map((button) => button.name), [])
  t.equal('Magnifier at the top', await sheet.getByRole('button', { name: /find|search settings/i }).filter({ visible: true }).count(), 0)
  const switches = await sheet.getByRole('switch').evaluateAll((all) => all.map((el) => window.match.area(el)))
  const alerts = found.find((word) => word.text === 'Notifications')
  // A browser that cannot get alerts shows Off and explains it on the next page.
  t.yes(alerts && (switches.some((area) => Math.abs(area.y + area.height / 2 - alerts.y) < 20) || found.some((word) => word.text === 'Off' && Math.abs(word.y - alerts.y) < 20)), 'Notifications should be a switch')
  const close = sheet.getByRole('button', { name: /close/i }).first()
  const cross = await t.box(close)
  t.near('Close button', cross.width, 44)
  const photo = await sheet.locator('img').first().evaluate((el) => el.getBoundingClientRect().width).catch(() => undefined)
  t.near('Photo', photo, 40)
  const logo = await sheet.evaluate((el, size) => [...el.querySelectorAll('svg,img,div,span')].map((part) => part.getBoundingClientRect()).filter((r) => Math.abs(r.width - size) <= 3 && Math.abs(r.height - size) <= 3).length, measured.logo)
  t.yes(logo, 'There is no round logo of ' + measured.logo + ' at the end')
  await sheet.getByText('Support', { exact: true }).scrollIntoViewIfNeeded()
  await t.still()
  const later = await close.boundingBox()
  t.yes(later && Math.abs(later.y - cross.y) < 1, 'The close button should float while the page scrolls')
})
check('B', 'every settings row opens', 'phone', async (t) => {
  for (const name of ['Usage', 'Appearance', 'Input', 'Drafts', 'Connect apps', 'Connections', 'Permissions', 'Manage devices', 'Import memory', 'Vault', 'Bots and groups', /^Bot[’']s computer$/, /^What[’']s new$/, 'Help Center', 'Launch checks']) {
    await t.page.goto('about:blank')
    await t.page.goto(t.origin + '/n/' + bots.Atlas.threadId)
    await expect(t.field).toBeVisible()
    await t.still()
    const { sheet } = await t.phoneSettingsPage()
    try {
      const look = () => t.page.evaluate(() => [...document.querySelectorAll('dialog[open],[role="dialog"]')].map((el) => window.match.texts(el).map((word) => word.text).join(' ')).join(' / '))
      const before = await look()
      await t.tapWord(sheet, name)
      await expect.poll(look).not.toBe(before)
    } catch {
      t.yes(false, tidy(name) + ' opens nothing')
    }
  }
})
check('B', 'account page', 'phone', async (t) => {
  const { sheet } = await t.phoneSettingsPage()
  await t.tapWord(sheet, 'Sam Taylor')
  const page = t.page.getByRole('dialog').last()
  await expect(page.getByText('Sign out', { exact: true }).first()).toBeVisible()
  await t.still()
  await t.shoot('open')
  const found = await t.words(page)
  t.ordered('Account', found.map((word) => word.text), ['Account', 'Sam Taylor', 'Signed in', 'Sign out'])
  const name = found.find((word) => word.text === 'Sam Taylor')
  t.near('Name size', name?.size, measured.accountName, 1)
  t.near('Name weight', name?.weight, 600, 0)
  t.yes(found.find((word) => word.text === 'Sign out')?.red, 'Sign out should be red')
  const photo = await t.box(page.locator('img').filter({ visible: true }).first())
  t.about('Photo', photo.width, 88)
  t.near('Photo in the middle', photo.x + photo.width / 2, 201)
  t.yes(await page.getByRole('button', { name: /back|all settings/i }).filter({ visible: true }).count(), 'There is no back button')
})
check('B', 'your own name', 'mac', async (t) => {
  await t.mod(',')
  const settings = t.page.getByRole('dialog').first()
  await settings.getByRole('navigation', exact('Settings')).getByRole('button', { name: 'Account' }).click()
  await t.still()
  const field = t.page.getByRole('dialog').getByRole('textbox', { name: /name/i }).first()
  if (!(await field.count())) await settings.getByRole('button', { name: /^You\b|profile|name/i }).first().click()
  await field.fill('Robin Vale')
  const save = t.page.getByRole('dialog').getByRole('button', { name: /^(save|done)$/i }).first()
  if (await save.count()) await save.click()
  else await field.press('Enter')
  await t.page.waitForTimeout(800)
  // A plain reload would reopen Settings, the page just left.
  await t.page.goto('about:blank')
  await t.page.goto(t.origin + '/n/' + bots.Atlas.threadId)
  await expect(t.field).toBeVisible()
  await expect(t.aside.getByText('Robin V', { exact: true })).toBeVisible()
}, { ownName: true })
check('B', 'settings rail', 'mac', async (t) => {
  await t.mod(',')
  const settings = t.page.getByRole('dialog').first()
  const rail = settings.getByRole('navigation', exact('Settings'))
  await expect(rail).toBeVisible()
  await t.still()
  await t.shoot('open')
  const buttons = (await t.controls(rail)).sort((a, b) => a.y - b.y)
  t.equal('Rail', buttons.map((button) => button.name), ['General', 'Account', 'Usage', 'Bot', 'Permissions', 'Vault', 'Connections', 'Find settings'])
  await rail.getByRole('button', { name: 'Account' }).click()
  await t.still()
  const found = (await t.words(settings)).map((word) => word.text)
  t.ordered('Account', found, ['Signed in'])
  t.yes(found.includes('Sign out'), 'Account has no Sign out')
})

check('E', 'holding a bot', 'phone', async (t) => {
  await t.openList()
  const menu = await t.hold('Held chat', t.row('Juniper'), wanted.holdChat)
  if (!menu) return
  t.about('Menu width', menu.box.width, 250)
  t.rows('Held chat', menu, 44)
  t.near('Menu corner', menu.radius, 28)
  // The card above the menu: name, line and the last message.
  const card = await t.page.evaluate(({ top, name, text }) => {
    const all = [...document.querySelectorAll('body *')].filter((el) => {
      const r = el.getBoundingClientRect()
      return window.match.drawn(el) && r.width > 280 && r.width < 380 && r.bottom <= top + 2 && el.textContent.includes(name) && el.textContent.includes(text)
    })
    const el = all.find((part) => parseFloat(getComputedStyle(part).borderRadius) > 10)
    const title = el && [...el.querySelectorAll('*')].filter((part) => part.textContent.trim() === name).map((part) => getComputedStyle(part)).at(-1)
    return el && { ...window.match.area(el), radius: parseFloat(getComputedStyle(el).borderRadius), color: window.match.rgb(getComputedStyle(el).backgroundColor), size: parseFloat(title?.fontSize), weight: Number(title?.fontWeight) }
  }, { top: menu.box.y, name: 'Juniper', text: 'The spring plan' })
  t.yes(card, 'There is no card with the last message above the menu')
  if (card) {
    t.about('Card width', card.width, measured.holdCard)
    t.near('Card corner', card.radius, 28)
    t.near('Card name size', card.size, 17, 0.5)
    t.near('Card name weight', card.weight, 600, 0)
    t.yes(card.color.slice(0, 3).every((part) => Math.abs(part - 22) <= 3), 'The card should be #161616, it is ' + card.color.slice(0, 3))
  }
  await t.item('More')
  const more = await t.read(true)
  await t.shoot('more')
  t.matches('More of a held chat', more, wanted.holdChatMore)
  await t.page.touchscreen.tap(390, 60)
  await expect.poll(t.count, { message: 'A tap outside should close it' }).toBe(0)
  t.yes(await t.row('Juniper').isVisible(), 'The chat list should still be there')
})
check('E', 'holding a group', 'phone', async (t) => {
  await t.openList()
  if (!(await t.hold('Held group', t.row('Studio'), wanted.holdGroup))) return
  await t.item('More')
  t.matches('More of a held group', await t.read(true), wanted.holdGroupMore)
})
check('E', 'holding a pinned bot', 'phone', async (t) => {
  await t.openList()
  await t.hold('Held pinned chat', t.row('Milo'), wanted.holdPinned)
})
check('E', 'holding an unread bot', 'phone', async (t) => {
  await t.openList()
  await t.hold('Held unread chat', t.row('Juniper'), wanted.holdUnread)
}, { unread: true })
check('E', 'holding with sections', 'phone', async (t) => {
  await t.openList()
  await t.hold('Held chat', t.row('Nova'), wanted.holdWithSections)
}, { sections: true })
for (const yours of [false, true])
  check('E', yours ? 'holding your message' : 'holding a bot message', 'phone', async (t) => {
    const menu = await t.hold('Held message', t.bubble(yours), yours ? wanted.holdYours : wanted.holdBot)
    if (!menu) return
    t.about('Menu width', menu.box.width, 240)
    t.rows('Held message', menu, 44)
    // The pill may be a menu of its own or a row of buttons.
    const faces = (await t.controls()).filter((button) => button.onTop && button.y < menu.box.y && (/\p{Extended_Pictographic}/u.test(button.name) || /add|more reactions/i.test(button.name))).sort((a, b) => a.x - b.x)
    const names = faces.map((face) => face.name.match(/\p{Extended_Pictographic}\uFE0F?/u)?.[0] ?? face.name)
    t.yes(fits(names, wanted.holdReactions), 'Reactions: ' + names.join(' ') + ', wanted ' + wanted.holdReactions.map(tidy).join(' '))
    const pill = faces[0] && await t.page.evaluate(({ x, y }) => {
      let el = document.elementFromPoint(x, y)
      while (el && el.getBoundingClientRect().width < 200) el = el.parentElement
      return el && window.match.area(el)
    }, { x: faces[0].x + faces[0].width / 2, y: faces[0].y + faces[0].height / 2 })
    t.near('Reaction pill height', pill?.height, measured.holdPill, 3)
    await t.item('More')
    const more = await t.read(true)
    await t.shoot('more')
    const found = more?.parts.filter((part) => !part.line).map((part) => part.name) ?? []
    t.keeps('More', found, messageTools[yours ? 'yours' : 'bot'])
  })
check('E', 'closing a held menu', 'phone', async (t) => {
  await t.openList()
  if (!(await t.hold('Held chat', t.row('Juniper')))) return
  await t.page.evaluate(() => {
    const start = performance.now()
    window.gone = undefined
    const look = () => {
      if (!window.match.menus().length) window.gone = performance.now() - window.tapped
      else requestAnimationFrame(look)
    }
    window.tapped = start
    window.addEventListener('pointerup', (event) => (window.tapped = event.timeStamp), { capture: true, once: true })
    requestAnimationFrame(look)
  })
  await t.page.touchscreen.tap(390, 60)
  await expect.poll(() => t.page.evaluate(() => window.gone)).toBeTruthy()
  const gone = await t.page.evaluate(() => window.gone)
  t.yes(gone < 340, 'It took ' + Math.round(gone) + ' ms to close, wanted about 200')
  await t.still()
  await t.openList()
  await t.hold('Held chat', t.row('Juniper'))
  await t.escape()
  t.equal('Menus after Escape', await t.count(), 0)
})
check('E', 'swiping a chat', 'phone', async (t) => {
  await t.openList()
  const area = await t.box(t.row('Juniper'))
  const cdp = await t.page.context().newCDPSession(t.page)
  const y = area.y + area.height / 2
  const send = (type, points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points })
  const before = (await t.controls(t.list)).map((button) => button.name)
  await send('touchStart', [{ x: 60, y }])
  for (let x = 60; x <= 140; x += 10) await send('touchMove', [{ x, y }])
  t.equal('Buttons while swiping right on a chat', (await t.controls(t.list)).map((button) => button.name), before)
  await send('touchEnd', [])
  await cdp.detach()
})
check('A', 'hidden chats and sections on the phone', 'phone', async (t) => {
  await t.openList()
  const hidden = t.list.getByText('Hidden chats', { exact: true }).or(t.list.getByRole('button', { name: 'Hidden chats' })).first()
  t.yes(await hidden.isVisible().catch(() => false), 'There is no "Hidden chats" row at the end of the list')
  const head = t.list.getByRole('button', { name: /(expand|collapse) films/i }).first()
  const area = await t.box(head)
  const middleY = area.y + area.height / 2
  const dots = (await t.controls(t.list)).filter((button) => Math.abs(button.y + button.height / 2 - middleY) < 10 && button.x > area.x + 60 && button.width < 60).at(-1)
  if (dots) await t.menu('Section menu', () => t.page.touchscreen.tap(dots.x + dots.width / 2, dots.y + dots.height / 2), wanted.sectionPhone, { at: { x: dots.x + 2, y: middleY } })
  else await t.hold('Section menu', head, wanted.sectionPhone)
}, { hidden: true, sections: true })

async function middle(t, name) {
  const area = await t.box(t.row(name))
  return { x: area.x + area.width / 2, y: area.y + area.height / 2 }
}
async function sectionOrder(t, want) {
  const order = () => t.list.getByRole('button', { name: /^(expand|collapse) (work|films|later)$/i }).evaluateAll((all) => all.map((el) => el.getAttribute('aria-label').split(' ').at(-1)))
  await expect.poll(order, { message: 'Move down should change the order' }).toEqual(want)
}

// ---- Run them all, then say everything that is different ----
let bots
try {
  bots = await plant()
  for (const one of checks) {
    if ((process.env.RGOS_TEST_SIZE ?? one.size) !== one.size || (only && !only.test(one.part + ' ' + one.name))) continue
    const wrong = await visit(one, one.size)
    assert(opened, 'The app does not open: ' + wrong.join(' '))
    results.push({ part: one.part, name: one.name, size: one.size, wrong })
    console.log((wrong.length ? 'differs  ' : 'same     ') + one.part + '  ' + one.size.padEnd(6) + one.name)
    for (const text of wrong) console.log('    - ' + text)
  }
} finally {
  await browser.close()
  rmSync(root, { recursive: true, force: true })
}
assert(results.length, 'No check has that name')
if (output) writeFileSync(join(output, 'report.json'), JSON.stringify(results, null, 2))
const differ = results.filter(({ wrong }) => wrong.length)
console.log('')
for (const part of [...new Set(results.map((one) => one.part))].sort()) {
  const mine = results.filter((one) => one.part === part)
  console.log('Part ' + part + ': ' + mine.filter(({ wrong }) => !wrong.length).length + ' of ' + mine.length + ' the same, ' + mine.reduce((sum, { wrong }) => sum + wrong.length, 0) + ' differences')
}
if (differ.length) {
  console.log('FAIL ' + differ.length + ' of ' + results.length + ' menus and pages differ')
  process.exitCode = 1
} else console.log('PASS all ' + results.length + ' menus and pages match')
