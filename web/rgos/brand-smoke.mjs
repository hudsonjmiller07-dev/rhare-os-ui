// Walk the branded app the way its owner does, on a Mac window and on a phone.
// Every check gets its own temporary server with made-up chats. No model runs.
//   TOUR_DIST=/path/to/dist node web/rgos/brand-smoke.mjs
// RGOS_TEST_ONLY='drawer|settings' picks checks, RGOS_TEST_SIZE=mac|phone picks
// one size and RGOS_TEST_OUTPUT=/folder keeps a picture of each failure.
import { chromium, expect as strict } from '@playwright/test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { cpSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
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

const dist =
  process.env.TOUR_DIST ??
  process.env.RGOS_TEST_DIST ??
  fileURLToPath(new URL('../../rgos/dist', import.meta.url))
// Builds and other tests often share the computer, so waits are generous.
const expect = strict.configure({ timeout: 12000 })
const only = process.env.RGOS_TEST_ONLY && new RegExp(process.env.RGOS_TEST_ONLY, 'i')
const output = process.env.RGOS_TEST_OUTPUT
if (output) mkdirSync(output, { recursive: true })
const sizes = {
  mac: { viewport: { width: 1200, height: 800 } },
  phone: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
}
process.umask(0o077) // The server insists on private folders, including copied ones.
const root = mkdtempSync(join(tmpdir(), 'rgos-brand-'))
const key = randomBytes(32)

// ---- Made-up data ----
const table =
  'Here is the plan.\n\n## Priorities\n\n1. **Finish the pages** first.\n2. Post one short video a day.\n\n' +
  '| Day | Task | Owner |\n| --- | --- | --- |\n| Monday | Script and film the opening scene | Nova |\n| Friday | Call back every lead from last week | Juniper |\n\n' +
  '```js\nconst goal = leads.filter((lead) => lead.replied && lead.score > 10).map((lead) => lead.name)\n```\n\n> Keep it simple.'
function open(directory) {
  const used = []
  let answers = 0
  const listeners = new Set()
  const storage = openStorage({ directory })
  const attachments = createAttachments({ directory, storage })
  const work = createWorkService({ path: join(directory, 'tasks.sqlite') })
  const vault = createVault({ directory, key })
  const integrations = workspaceApps({ vault })
  const runtime = createRuntime({
    path: join(directory, 'chat.sqlite'),
    work,
    attachments,
    memoryOptions: { env: {} },
    vaultContext: integrations.context,
    containsSecret: vault.containsSecret,
    availability: async () =>
      Object.fromEntries(
        PROVIDERS.map((id) => [id, { ready: ['chatgpt', 'claude'].includes(id), reason: 'Sign in first.' }]),
      ),
    runWithFallback: async ([provider]) => {
      used.push(provider)
      answers++
      const seeded = directory.endsWith('seed')
      const text = seeded ? (answers % 4 ? 'Seed answer ' + answers + '. ' + 'Short and calm. '.repeat(answers) : table) : 'Fresh answer ' + answers + '.'
      return { provider, attempts: [], text: JSON.stringify({ text }) }
    },
    onChange: () => listeners.forEach((listener) => listener()),
  })
  const services = {
    runtime,
    vault,
    integrations,
    work,
    attachments,
    browserEnabled: true,
    push: { publicKey: null },
    computer: hostComputer({ directory }),
    subscriptions: {
      status: async () => ({
        canLaunch: false,
        providers: PROVIDERS.map((id, i) => ({
          id,
          client: id,
          installed: i < 3,
          enabled: ['chatgpt', 'claude'].includes(id),
          managed: true,
          model: '',
          needsModel: false,
          installUrl: 'https://example.invalid/',
        })),
      }),
    },
    dist,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
  const close = () => {
    for (const part of [runtime, work, vault, attachments, storage]) part.close?.()
  }
  return { runtime, services, used, close }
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
  const make = (name, instructions) =>
    app.runtime.action({ type: 'createBot', name, instructions, order: ['chatgpt', 'claude', 'gemini', 'grok'] })
  const juniper = await make('Juniper', 'Follow up with leads.')
  const nova = await make('Nova', 'Write scripts.')
  const atlas = await make('Atlas', 'Set priorities.')
  const ask = async (bot, text) => {
    await app.runtime.action({ type: 'send', threadId: bot.threadId, text, requestId: crypto.randomUUID() })
    await settle(app.runtime)
  }
  for (let i = 1; i <= 7; i++) await ask(nova, 'Nova question ' + i + (i === 3 ? ' about the marmalade launch' : ''))
  for (let i = 1; i <= 7; i++) await ask(atlas, 'Atlas question ' + i)
  // The baseline represents conversations the owner already read. A
  // genuine unread divider has its own spacing and changes the row menu.
  const { messages } = await app.runtime.snapshot()
  for (const { threadId } of [nova, atlas]) {
    const receipts = messages.filter(m => m.threadId === threadId && m.unreadReceipt).map(m => m.unreadReceipt)
    assert.equal(receipts.length, 7)
    await app.runtime.action({ type: 'readReplies', threadId, receipts })
  }
  app.close()
  return { atlas, nova, juniper }
}

// ---- One browser window on one fresh workspace ----
const browser = await chromium.launch({ channel: 'chrome' })
const exact = (name) => ({ name, exact: true })
const mod = 'ControlOrMeta+'
let serial = 0
async function visit(size, run, { workers = false, prepare } = {}) {
  const number = ++serial
  const directory = join(root, 'visit-' + number)
  cpSync(seed, directory, { recursive: true })
  prepare?.(directory)
  const app = open(directory)
  let server
  async function serve(port = 0) {
    server = createApp(app.services)
    server.listen(port, '127.0.0.1')
    await once(server, 'listening')
    return server.address().port
  }
  async function halt() {
    const gone = once(server, 'close')
    server.close()
    server.closeAllConnections()
    await gone
  }
  const port = await serve()
  const origin = 'http://127.0.0.1:' + port
  const context = await browser.newContext({
    ...sizes[size],
    serviceWorkers: workers ? 'allow' : 'block',
    permissions: ['clipboard-read', 'clipboard-write', ...(workers ? ['notifications'] : [])],
  })
  // Nothing in this test may leave the computer.
  await context.route(
    (url) => url.hostname !== '127.0.0.1' && /^https?:$/.test(url.protocol),
    (route) => route.abort(),
  )
  await context.addInitScript(record)
  const page = await context.newPage()
  page.setDefaultTimeout(12000)
  const errors = []
  page.on('pageerror', (error) => errors.push('page error: ' + error.message))
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push('console error: ' + message.text().slice(0, 200))
  })
  const t = tools({ page, size, origin, app })
  // The same address, with a new server and new tokens. Failed requests are expected.
  t.restart = async (down = 1200, meanwhile) => {
    await halt()
    await meanwhile?.()
    await page.waitForTimeout(down)
    await serve(port)
  }
  t.expectFailures = () => (t.failing = /Failed to load resource/)
  try {
    await run(t)
    await t.steady('the end')
    if (t.failing) errors.splice(0, errors.length, ...errors.filter((text) => !t.failing.test(text)))
    assert.deepEqual(errors, [])
  } catch (error) {
    if (errors.length) error.message += '\n' + errors.join('\n')
    if (output) await page.screenshot({ path: join(output, size + '-' + number + '.png') }).catch(() => {})
    error.picture = output && size + '-' + number + '.png'
    throw error
  } finally {
    await context.close()
    server.closeAllConnections()
    server.close()
    app.close()
  }
}
// Watch every painted frame while a chat opens. The last message must appear in
// its final place: no flash of older messages and no jump down afterwards.
function record() {
  window.watchChat = (path) => {
    const frames = []
    const look = () => {
      const log = document.querySelector('[role="log"]')
      const last = log?.querySelectorAll('article')
      const row = last?.[last.length - 1]
      if (location.pathname === path && row)
        frames.push({ at: performance.now(), bottom: Math.round(row.getBoundingClientRect().bottom), text: row.textContent.slice(0, 40) })
      window.watching = requestAnimationFrame(look)
    }
    look()
    return () => frames
  }
}
function tools({ page, size, origin, app }) {
  const phone = size === 'phone'
  const button = (name, scope = page) => scope.getByRole('button', exact(name)).first()
  const log = page.getByRole('log', exact('Messages'))
  const field = page.getByRole('textbox', exact('Message'))
  const list = page.getByRole('navigation', exact('Chat list'))
  const aside = page.getByRole('complementary', exact('Conversations'))
  const main = page.getByRole('main')
  const row = (title) => list.getByRole('button', exact(title)).or(list.getByRole('button', exact(title + ', main bot')))
  const dialog = (name) => page.getByRole('dialog', exact(name))
  const item = (name) => page.getByRole('menu').getByRole('menuitem', { name })
  const press = (target) => (phone ? target.tap() : target.click())
  const box = async (target) => {
    const area = await target.boundingBox()
    assert(area, 'Expected something on screen')
    return area
  }
  // Wait out opening animations before measuring.
  const still = () =>
    page.evaluate(async () => {
      const running = () => document.getAnimations().filter((a) => a.playState === 'running' && a.effect?.getTiming().iterations !== Infinity)
      for (let i = 0; i < 40 && running().length; i++) await new Promise((done) => setTimeout(done, 25))
    })
  async function steady(where) {
    await still()
    const wide = await page.evaluate(() => {
      const found = []
      const check = (el, name) => {
        if (el && el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflowX !== 'hidden')
          found.push(name + ' is ' + el.scrollWidth + ' wide in ' + el.clientWidth)
      }
      if (document.documentElement.scrollWidth > innerWidth + 1) found.push('page is ' + document.documentElement.scrollWidth + ' wide in ' + innerWidth)
      if (scrollX) found.push('page is scrolled sideways by ' + scrollX)
      check(document.querySelector('[role="log"]')?.parentElement, 'chat')
      for (const el of document.querySelectorAll('dialog[open],[role="dialog"]')) check(el, 'dialog')
      return found
    })
    assert.deepEqual(wide, [], 'Sideways scroll at ' + where)
  }
  async function inside(target, name) {
    await still()
    const area = await box(target)
    const { width, height } = page.viewportSize()
    assert(
      area.x >= -1 && area.y >= -1 && area.x + area.width <= width + 1 && area.y + area.height <= height + 1,
      name + ' leaves the screen: ' + JSON.stringify(area),
    )
    return area
  }
  // Real touches, so the drawer follows them the way it follows a finger.
  async function swipe(from, to, { steps = 8, hold = 0, pace = 12 } = {}) {
    const cdp = await page.context().newCDPSession(page)
    const send = (type, points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points })
    await send('touchStart', [{ x: from[0], y: from[1] }])
    for (let i = 1; i <= steps; i++) {
      await page.waitForTimeout(pace)
      await send('touchMove', [{ x: from[0] + ((to[0] - from[0]) * i) / steps, y: from[1] + ((to[1] - from[1]) * i) / steps }])
    }
    if (hold) await page.waitForTimeout(hold)
    await send('touchEnd', [])
    await cdp.detach()
  }
  const drawerShown = async () => phone && (await main.evaluate((el) => el.inert))
  async function backToList(title, goBack = () => page.goBack()) {
    const url = page.url()
    await goBack()
    await expect.poll(drawerShown, { message: 'Back should show the chat list' }).toBe(true)
    await still()
    await expect(row(title)).toHaveAttribute('aria-current', 'page')
    await expect(page).toHaveURL(url)
  }
  async function openList() {
    if (!phone || (await drawerShown())) return
    await button('Conversations', main).tap()
    await expect(aside).not.toHaveAttribute('inert')
    await still()
  }
  async function closed() {
    await expect.poll(drawerShown, { message: 'The chat list should close' }).toBe(false)
    await still()
    assert(Math.abs((await box(main)).x) <= 1, 'The chat should slide back into place')
  }
  async function openChat(title) {
    await openList()
    await press(row(title))
    if (phone) await closed()
    await inChat(title)
  }
  const inChat = (title) => expect(field).toHaveAttribute('placeholder', (phone ? 'Ask ' : 'Message ') + title)
  async function start(path = '/') {
    await page.goto(origin + path)
    await expect(field).toBeVisible()
    await still()
  }
  async function menu(name) {
    await press(button(name))
    await expect(page.getByRole('menu')).toBeVisible()
    await inside(page.getByRole('menu'), name + ' menu')
  }
  // The chat's own tools: a button on the phone, a right click on the name on the Mac.
  async function tools() {
    if (phone) return menu('Chat tools')
    await button('Bot details', main).click({ button: 'right' })
    await inside(page.getByRole('menu', { name: 'Chat tools', exact: true }), 'Chat tools menu')
  }
  // Choosing a model starts at its own button, or in the plus menu when the whole group answers.
  async function models() {
    const chip = page.getByRole('button', { name: /^Model: / })
    if (await chip.count()) await press(chip)
    else {
      await menu('More actions')
      await press(page.getByRole('menuitem', { name: /^Model · / }))
    }
    const picker = page.locator('.mc-popup')
    await expect(picker).toBeVisible()
    await inside(picker, 'Model picker')
    await still()
  }
  async function rowMenu(title) {
    await openList()
    if (phone) {
      const area = await box(row(title))
      await swipe([area.x + 80, area.y + area.height / 2], [area.x + 80, area.y + area.height / 2], { steps: 1, hold: 650 })
    } else await row(title).click({ button: 'right' })
    await expect(item(/^(Pin|Unpin)( chat)?$/)).toBeVisible()
    await inside(page.getByRole('menu'), 'Chat actions menu')
  }
  async function profile(name) {
    await openList()
    await expect(page.getByRole('menu')).toHaveCount(0)
    await press(button('You, profile menu', aside))
    await expect(page.getByRole('menu')).toBeVisible()
    await inside(page.getByRole('menu'), 'Profile menu')
    if (!name) return
    // The Mac menu keeps the less common places under More.
    const more = item(/^More$/)
    if (!(await item(name).count()) && (await more.count())) {
      await press(more)
      await expect(item(name)).toBeVisible()
      await inside(page.getByRole('menu').last(), 'More menu')
    }
    await press(item(name))
  }
  // On a phone the owner's row opens Settings straight away.
  async function settings() {
    if (!phone) return profile(/^Settings/)
    await openList()
    await button('You, settings', aside).tap()
    await expect(page.getByRole('dialog').first()).toBeVisible()
    await expect(page.getByRole('menu')).toHaveCount(0)
  }
  // Every place that is not in a menu can be found from Search.
  async function find(name) {
    await openList()
    await press(button('Search', aside))
    await page.getByRole('combobox', exact('Search chats')).fill(name)
    await press(page.getByRole('option', exact(name)))
  }
  async function escape(target) {
    await page.keyboard.press('Escape')
    await expect(target).toHaveCount(0)
    await still()
  }
  const lastBottom = () => log.getByRole('article').last().evaluate((el) => el.getBoundingClientRect().bottom)
  async function atLatest() {
    await still()
    const end = await lastBottom()
    const top = (await box(field)).y
    assert(end <= top + 2 && end > top - 140, 'The latest message should sit just above the message box: ' + end + ' against ' + top)
  }
  const sendButton = () => button('Send', main)
  async function say(text) {
    await field.fill(text)
    if (phone) await sendButton().tap()
    else await field.press('Enter')
    await expect(field).toHaveValue('')
    await expect(log.getByRole('article').filter({ hasText: text })).toBeVisible()
  }
  return {
    page, phone, origin, app, button, log, field, list, aside, main, row, dialog, item, press, box, still, steady, inside, swipe,
    drawerShown, backToList, openList, closed, openChat, inChat, start, menu, tools, models, rowMenu, profile, settings, find, escape, atLatest, say, sendButton,
  }
}

// ---- The checks ----
const checks = []
const check = (name, run, options = {}) => checks.push({ name, run, ...options })

check('open the app and land in a chat', async (t) => {
  await t.page.goto(t.origin)
  if (t.phone) {
    // The first visit shows the list over the newest chat. Later visits skip it.
    await expect.poll(t.drawerShown).toBe(true)
    await t.press(t.row('Atlas'))
    await t.closed()
  } else await expect(t.aside).toBeVisible()
  await t.inChat('Atlas')
  await expect(t.page).toHaveURL(/\/n\//)
  await expect(t.log.getByRole('article').last()).toBeInViewport()
  await t.atLatest()
  await t.openChat('Nova')
  await t.page.goto(t.origin)
  await t.inChat('Nova')
  assert.equal(await t.drawerShown(), false)
  await t.atLatest()
  await t.page.reload()
  await expect(t.field).toBeVisible()
  await t.atLatest()
})

check(
  'open, swipe and close the chat list',
  async (t) => {
    const width = t.page.viewportSize().width
    await t.start('/n/' + bots.atlas.threadId)
    assert.equal(await t.drawerShown(), false)
    await expect(t.aside).toHaveCount(0)
    const shift = async () => (await t.box(t.main)).x / width
    await t.openList()
    await expect(t.row('Atlas')).toHaveAttribute('aria-current', 'page')
    assert(Math.abs((await shift()) - 0.8) < 0.06, 'The chat should slide about 80% aside')
    await t.steady('the open chat list')
    // Tap the peeking chat.
    await t.page.touchscreen.tap(width - 20, 400)
    await t.closed()
    // Swipe it open and closed from the middle of the chat, over plain messages.
    await t.swipe([60, 640], [300, 645])
    await expect.poll(t.drawerShown, { message: 'A swipe right should open the chat list' }).toBe(true)
    await t.still()
    assert(Math.abs((await shift()) - 0.8) < 0.06)
    await t.swipe([300, 500], [40, 505])
    await t.closed()
    // It follows a slow finger, and goes back when let go early.
    await t.swipe([60, 640], [130, 640], { hold: 200, pace: 30 })
    await t.closed()
    // Moving up and down scrolls the chat and leaves the list alone.
    for (const x of [6, 200]) {
      const before = await t.log.evaluate((el) => el.getBoundingClientRect().top)
      await t.swipe([x, 400], [x + 10, 640], { steps: 12 })
      await expect.poll(() => t.log.evaluate((el) => el.getBoundingClientRect().top)).toBeGreaterThan(before + 50)
      assert.equal(await t.drawerShown(), false)
      await t.still()
    }
    // Escape, Back and the button inside the list.
    await t.openList()
    await t.page.keyboard.press('Escape')
    await t.closed()
    await t.backToList('Atlas')
    await t.page.goForward()
    await t.closed()
    await t.inChat('Atlas')
    await t.openList()
    await t.press(t.row('Atlas'))
    await t.closed()
    await t.inChat('Atlas')
    // Many fast swipes never leave it stuck halfway.
    for (let i = 0; i < 3; i++) {
      await t.swipe([60, 640], [320, 640], { steps: 4, pace: 8 })
      await t.swipe([320, 500], [30, 500], { steps: 4, pace: 8 })
    }
    await t.closed()
  },
  { size: 'phone' },
)

check(
  'collapse and expand the sidebar',
  async (t) => {
    await t.start()
    const width = async () => Math.round((await t.box(t.aside)).width)
    assert.equal(await width(), 240)
    const toggle = t.button('Toggle compact sidebar', t.aside)
    // It shows with the pointer or the keyboard and never moves anything.
    const seen = () => toggle.evaluate((el) => getComputedStyle(el).opacity)
    const places = () => t.aside.getByRole('button').evaluateAll((all) => all.map((el) => JSON.stringify(el.getBoundingClientRect())))
    await t.page.mouse.move(700, 400)
    await expect.poll(seen).toBe('0')
    const before = await places()
    await toggle.focus()
    await t.page.keyboard.press('Shift')
    await expect.poll(seen).toBe('1')
    await toggle.blur()
    await t.aside.hover()
    await expect.poll(seen).toBe('1')
    assert.deepEqual(await places(), before)
    await expect(toggle).toHaveAttribute('aria-pressed', 'false')
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-pressed', 'true')
    await expect(toggle).toBeFocused()
    await t.still()
    assert.equal(await width(), 88)
    const column = []
    for (const name of ['Toggle compact sidebar', 'New bot', 'Search', 'You, profile menu', 'Connect apps'])
      column.push(await t.box(t.button(name, t.aside)))
    assert(column.every((place, i) => !i || place.y > column[i - 1].y), 'The bottom icons are out of order')
    assert(new Set(column.map((place) => Math.round(place.x + place.width / 2))).size === 1, 'The bottom icons are not in one column')
    await t.steady('the narrow sidebar')
    await t.page.reload()
    await expect(toggle).toHaveAttribute('aria-pressed', 'true')
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-pressed', 'false')
    await t.still()
    assert.equal(await width(), 240)
  },
  { size: 'mac' },
)

check('switch chats and arrive at the latest message without a jump', async (t) => {
  async function judge(title) {
    const frames = await t.page.evaluate(() => {
      cancelAnimationFrame(window.watching)
      return window.frames_()
    })
    assert(frames.length > 5, 'Too few frames to judge')
    const places = frames.map((frame) => frame.bottom).filter((place, i, all) => place !== all[i - 1])
    assert(Math.max(...places) - Math.min(...places) <= 1, title + ' moved while opening. Last message bottom went ' + places.join(' > '))
    await t.atLatest()
  }
  await t.start('/n/' + bots.atlas.threadId)
  for (const [title, bot] of [['Nova', bots.nova], ['Atlas', bots.atlas], ['Nova', bots.nova]]) {
    await t.openList()
    await t.page.evaluate((path) => {
      window.frames_ = window.watchChat(path)
    }, '/n/' + bot.threadId)
    await t.press(t.row(title))
    await t.inChat(title)
    await t.page.waitForTimeout(700)
    await judge(title)
  }
  // The same goes for a fresh start of the app.
  await t.page.addInitScript(() => {
    window.frames_ = window.watchChat(location.pathname)
  })
  for (let i = 0; i < 2; i++) {
    await t.page.reload()
    await expect(t.field).toBeVisible()
    await t.page.waitForTimeout(900)
    await judge('A fresh start')
  }
  // Scrolling up holds still, and coming back still lands on the latest message.
  const top = () => t.log.evaluate((el) => Math.round(el.getBoundingClientRect().top))
  const start = await top()
  const area = await t.box(t.field)
  if (t.phone) await t.swipe([200, 300], [200, 700], { steps: 12, hold: 120 })
  else {
    await t.page.mouse.move(area.x + 100, 400)
    await t.page.mouse.wheel(0, -600)
  }
  await expect.poll(top).toBeGreaterThan(start + 100)
  await t.page.waitForTimeout(300)
  const held = await top()
  await t.page.waitForTimeout(400)
  assert.equal(await top(), held, 'The chat should stay where it was scrolled')
  await t.press(t.button('Jump to latest'))
  await expect(t.button('Jump to latest')).toHaveCount(0)
  await t.atLatest()
})

// Minutes between each message and the one before it. The rest are close together.
const gaps = { 3: 15, 5: 19, 8: 16, 10: 24 * 60, 12: 2 }
check(
  'a new day or a pause gets a time label',
  async (t) => {
    // Read together: what a label says, and the message right below it.
    const labels = () =>
      t.log.evaluate((log) =>
        [...log.querySelectorAll('.day')].map((day) => [
          day.textContent.trim(),
          [...log.querySelectorAll('article')].indexOf(day.closest('.turn').querySelector('article')),
        ]),
      )
    await t.start('/n/' + bots.nova.threadId)
    await t.inChat('Nova')
    await t.atLatest()
    await expect(t.log.getByRole('article')).toHaveCount(15)
    const first = await labels()
    assert.deepEqual(first.map(([, row]) => row), [0, 5, 8, 10])
    for (const [words] of first) assert.match(words, /^\S.* \d{1,2}:\d\d [AP]M$/)
    // Nothing between two messages a moment apart, and the same air as always.
    const space = await t.log.evaluate((log) =>
      [...log.querySelectorAll('.turn')].slice(1).map((turn) => ({
        dated: !!turn.querySelector('.day'),
        gap: turn.getBoundingClientRect().top - turn.previousElementSibling.getBoundingClientRect().bottom,
      })),
    )
    // The last answer had a quick note before it, five minutes earlier.
    assert.deepEqual(space.pop(), { dated: false, gap: 4 })
    for (const { dated, gap } of space) assert.equal(gap, dated && !t.phone ? 20 : 16)
    // A new message brings its own label. The others stay as they were, and a
    // quick answer joins without one.
    await t.say('Back after a while')
    await expect(t.log.getByText('Fresh answer 1.', { exact: true })).toBeVisible()
    const later = await labels()
    assert.deepEqual(later.slice(0, -1), first)
    assert.equal(later.at(-1)[1], 15)
    assert.match(later.at(-1)[0], /^Today /)
    await t.atLatest()
    await t.page.reload()
    await expect(t.log.getByText('Fresh answer 1.', { exact: true })).toBeVisible()
    await expect.poll(labels).toEqual(later)
  },
  {
    prepare(directory) {
      const db = new DatabaseSync(join(directory, 'chat.sqlite'))
      const all = db.prepare('SELECT id,botId FROM messages WHERE threadId=? ORDER BY rowid').all(bots.nova.threadId)
      let time = new Date(2026, 0, 5, 9, 0).getTime()
      all.forEach(({ id, botId }, i) => {
        time += (gaps[i] ?? 0.1) * 60_000
        // A bot's placeholder is created before the answer. The chat orders
        // finished answers by the time their worker attempt ended.
        const start = botId ? time - 1000 : time
        db.prepare('UPDATE messages SET createdAt=? WHERE id=?').run(start, id)
        if (botId) db.prepare('UPDATE task_attempts SET started=?, ended=? WHERE messageId=?').run(start, time, id)
      })
      db.prepare(
        "INSERT INTO messages SELECT 'second-words',threadId,runId,botId,'And the whole answer.',provider,status,? FROM messages WHERE id=?",
      ).run(time + 300000, all.at(-1).id)
      db.close()
    },
  },
)

check('send a message and get a reply', async (t) => {
  await t.start('/n/' + bots.juniper.threadId)
  await t.inChat('Juniper')
  await t.say('Hello from a made-up owner')
  await expect(t.log.getByText('Fresh answer 1.', { exact: true })).toBeVisible()
  await t.atLatest()
  await t.say('And a second one')
  await expect(t.log.getByText('Fresh answer 2.', { exact: true })).toBeVisible()
  await t.atLatest()
  await t.openChat('Atlas')
  await t.say('Into a long chat')
  await expect(t.log.getByText('Fresh answer 3.', { exact: true })).toBeVisible()
  await t.atLatest()
  // The empty message box offers a call, and Send appears with text.
  await expect(t.button('Call Atlas')).toBeVisible()
  await expect(t.sendButton()).toHaveCount(0)
  await t.field.fill('x')
  await expect(t.sendButton()).toBeEnabled()
  await expect(t.button('Call Atlas')).toHaveCount(0)
  await t.page.reload()
  await expect(t.log.getByText('Fresh answer 3.', { exact: true })).toBeVisible()
})

check('long text grows the message box and then scrolls', async (t) => {
  await t.start('/n/' + bots.atlas.threadId)
  const measure = async () => {
    await t.still()
    return t.field.evaluate((el) => ({
      height: el.getBoundingClientRect().height,
      top: el.getBoundingClientRect().top,
      bottom: el.getBoundingClientRect().bottom,
      over: el.scrollHeight - el.clientHeight,
      rest: el.scrollHeight - el.clientHeight - el.scrollTop,
    }))
  }
  const one = await measure()
  await t.field.click()
  const base = (await t.box(t.button('Call Atlas'))).y
  const heights = [one.height]
  for (let line = 1; line <= 4; line++) {
    await t.page.keyboard.type('Line ' + line)
    await t.page.keyboard.press('Shift+Enter')
    heights.push((await measure()).height)
    await t.atLatest()
  }
  for (let i = 1; i < heights.length; i++)
    assert(heights[i] > heights[i - 1] + 10, 'Each line should make the box taller: ' + heights.join(', '))
  assert(Math.abs((await t.box(t.sendButton())).y - base) <= 4, 'The box should grow upward')
  assert((await measure()).bottom <= t.page.viewportSize().height - 10, 'The text should stay on screen')
  // The words must really be painted, not just present in the box.
  const area = await t.box(t.field)
  const words = await t.page.screenshot({ clip: area })
  await t.field.evaluate((el) => (el.style.color = 'transparent'))
  const blank = await t.page.screenshot({ clip: area })
  await t.field.evaluate((el) => (el.style.color = ''))
  assert(!words.equals(blank), 'Several lines of text should be visible in the message box')
  await t.field.fill(Array.from({ length: 60 }, (_, i) => 'Long line ' + i).join('\n'))
  const full = await measure()
  const { height } = t.page.viewportSize()
  assert(full.over > 100, 'A very long message should scroll inside the box')
  assert(full.height < height * 0.6 && full.top > 40, 'The box should leave room for the chat: ' + full.height)
  await t.field.press('End')
  await t.page.keyboard.press(mod + 'ArrowDown')
  await t.page.keyboard.type(' the end')
  assert((await measure()).rest < 30, 'The box should keep the typed line in view')
  await expect(t.sendButton()).toBeInViewport()
  await t.steady('a long message')
  await t.press(t.sendButton())
  await expect(t.field).toHaveValue('')
  assert(Math.abs((await measure()).height - one.height) <= 1, 'The box should shrink after sending')
  await expect(t.log.getByText(/^Fresh answer/)).toBeVisible()
  await t.atLatest()
  await t.field.fill('unbroken'.repeat(80))
  await t.steady('one very long word')
})

check('plus menu', async (t) => {
  await t.start('/n/' + bots.atlas.threadId)
  await t.menu('More actions')
  const files = t.phone ? 'Choose file' : 'Attach files'
  for (const name of [files, 'Point in chat', 'Teach a task', ...(t.phone ? ['Photo or video', 'Take photo'] : [])])
    await expect(t.item(name)).toBeEnabled()
  await t.escape(t.page.getByRole('menu'))
  await t.menu('More actions')
  const chooser = t.page.waitForEvent('filechooser')
  await t.press(t.item(files))
  await (await chooser).setFiles({ name: 'made-up-notes.txt', mimeType: 'text/plain', buffer: Buffer.from('Made-up notes.') })
  await expect(t.button('Remove made-up-notes.txt')).toBeVisible()
  await t.steady('an attached file')
  await t.field.fill('Read these notes')
  await expect(t.sendButton()).toBeEnabled()
  await t.press(t.sendButton())
  await expect(t.log.getByRole('article').filter({ hasText: 'made-up-notes.txt' })).toBeVisible()
  await expect(t.log.getByText('Fresh answer 1.', { exact: true })).toBeVisible()
  await t.menu('More actions')
  await t.press(t.item('Point in chat'))
  await expect(t.dialog('Point in chat')).toBeVisible()
  await t.steady('Point in chat')
  await t.escape(t.dialog('Point in chat'))
  await t.menu('More actions')
  await t.press(t.item('Teach a task'))
  const skills = t.page.getByRole('dialog')
  await expect(skills).toBeVisible()
  await t.steady('Teach a task')
  await t.escape(skills)
  await t.inChat('Atlas')
})

check('model picker', async (t) => {
  await t.start('/n/' + bots.atlas.threadId)
  await t.models()
  const picker = t.page.locator('.mc-popup')
  await expect(picker.locator('.mc-tabs button')).toHaveCount(2)
  for (const name of ['Claude', 'ChatGPT']) await expect(t.button(name, picker.locator('.mc-tabs'))).toBeVisible()
  await t.press(t.button('Claude', picker.locator('.mc-tabs')))
  await t.press(t.button('Claude default', picker.locator('.mc-list')))
  await expect(picker).toHaveCount(0)
  await expect(t.button('Model: Claude')).toBeVisible()
  await t.say('Answer with the picked model')
  await expect(t.log.getByText('Fresh answer 1.', { exact: true })).toBeVisible()
  assert.deepEqual(t.app.used, ['claude'])
  await t.models()
  await t.press(t.button('Compare models', picker))
  await expect(t.dialog('Compare models')).toBeVisible()
  await t.steady('Compare models')
  await t.escape(t.dialog('Compare models'))
})

// The short menus hold only what is listed here. Everything else about a
// message opens with Option, or with the keyboard's menu key.
check(
  'message menus and where the rest of them went',
  async (t) => {
    const { page } = t
    await t.start('/n/' + bots.atlas.threadId)
    const open = page.getByRole('menu')
    // The menu is there one frame after the press.
    const rows = async () => {
      await expect(open).toBeVisible()
      return open.getByRole('menuitem').evaluateAll((all) => all.map((el) => el.ariaLabel ?? el.textContent.trim()))
    }
    const reactions = ['React 👍', 'React ❤️', 'React 🎉', 'React 👎', 'React 😂', 'Add reaction']
    const last = t.log.getByRole('article').last()
    const own = t.log.getByRole('article').filter({ hasText: 'Atlas question 7' }).first()
    await last.locator('.bubble').click({ button: 'right' })
    const all = await rows()
    assert.deepEqual(all.slice(-4), ['Reply', 'Copy', 'Copy request ID', 'Read aloud'])
    assert.equal(all.length, reactions.length + 4, all.join(', '))
    await expect(open.locator('.quick-time')).toHaveCount(0)
    await expect.poll(async () => Math.abs((await t.box(open)).width - 215) <= 2).toBe(true)
    await t.escape(open)
    await own.locator('.bubble').click({ button: 'right' })
    assert.deepEqual((await rows()).slice(-3), ['Reply', 'Copy', 'Copy request ID'])
    await t.escape(open)
    // Beside the bubble: three rows above the dots, six reactions below the smiley.
    const dots = last.getByRole('button', exact('More message options'))
    await last.locator('.bubble').hover()
    await dots.click()
    assert.deepEqual(await rows(), ['Copy', 'Copy request ID', 'Read aloud'])
    let menu = await t.box(open)
    assert(menu.y + menu.height <= (await t.box(dots)).y, 'The menu should open above its button')
    await t.escape(open)
    await last.locator('.bubble').hover()
    const smiley = last.getByRole('button', exact('React'))
    await smiley.click()
    assert.equal((await rows()).length, 6)
    menu = await t.box(open)
    assert(menu.y >= (await t.box(smiley)).y + 20, 'The reactions should open below the smiley')
    await t.escape(open)
    // All actions, four ways.
    const rest = async (at) => {
      for (const name of ['Quote a passage', 'Copy private message link', 'Open in canvas', 'Open as page', 'Save as skill', 'Task activity', 'Try another answer'])
        await expect(t.item(name), at).toBeVisible()
      await expect(open.locator('.quick-time')).toBeVisible()
      await t.inside(open, at)
      await t.escape(open)
    }
    await last.locator('.bubble').click({ button: 'right', modifiers: ['Alt'] })
    await rest('Option and a right click')
    await last.locator('.bubble').hover()
    await dots.click({ modifiers: ['Alt'] })
    await rest('Option and the dots')
    await expect(dots).toBeFocused()
    await page.keyboard.press('Shift+F10')
    await rest('Shift+F10')
    await expect(dots).toBeFocused()
    await page.keyboard.press('ContextMenu')
    await rest('the menu key')
    // The owner's own message keeps editing and sending again there.
    await own.locator('.bubble').click({ button: 'right', modifiers: ['Alt'] })
    await expect(t.item('Edit and resend')).toBeVisible()
    await t.press(t.item('Quote a passage'))
    await expect(t.dialog('Quote a passage')).toBeVisible()
    await t.escape(t.dialog('Quote a passage'))
  },
  { size: 'mac' },
)

check(
  'the chat tools open from the name and from details',
  async (t) => {
    const { page } = t
    await t.start('/n/' + bots.atlas.threadId)
    const names = async () => {
      const seen = await page.getByRole('menu').getByRole('menuitem').allTextContents()
      await t.press(t.item('More tools'))
      await expect(t.item('Export conversation')).toBeVisible()
      return [...seen, ...(await page.getByRole('menu').getByRole('menuitem').allTextContents())].map((name) => name.trim())
    }
    await expect(t.button('Chat tools')).toHaveCount(0)
    await t.tools()
    const first = await names()
    for (const name of ['Bot settings', 'Bot computer', 'Find in chat', 'Private pages', 'Chat files', 'Voice mode', 'Routines', 'Settings', 'Shared computer', 'Calls and meetings'])
      assert(first.includes(name), name + ' is missing: ' + first.join(', '))
    await t.escape(page.getByRole('menu'))
    await t.press(t.button('Bot details', t.main))
    await t.menu('Chat tools')
    assert.deepEqual(await names(), first)
    await t.escape(page.getByRole('menu'))
    await expect(t.button('Chat tools')).toBeFocused()
    await t.press(t.button('Chat tools'))
    await t.press(t.item('Find in chat'))
    await expect(page.getByRole('textbox', exact('Find in chat'))).toBeFocused()
    // Escape closes the bar first, then details.
    const panel = page.getByRole('complementary', exact('Bot details'))
    await page.keyboard.press('Escape')
    await expect(page.getByRole('search', exact('Find in chat'))).toHaveCount(0)
    await expect(panel).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(panel).toHaveCount(0)
    // In a narrow window details is a dialog, and the menu opens on top of it.
    await page.setViewportSize({ width: 800, height: 800 })
    await t.press(t.button('Bot details', t.main))
    const narrow = t.dialog('Bot details')
    await t.press(t.button('Chat tools', narrow))
    await t.press(t.item('More tools'))
    await expect(t.item('Export conversation')).toBeVisible()
    await t.press(t.item('Back'))
    await t.press(t.item('Routines'))
    await expect(t.dialog('Routines')).toBeVisible()
    await expect(narrow).toHaveCount(0)
    await t.escape(t.dialog('Routines'))
  },
  { size: 'mac' },
)

check(
  'details remembers its page and keeps the chat in place',
  async (t) => {
    const { page } = t
    await t.start('/n/' + bots.atlas.threadId)
    const panel = page.getByRole('complementary', exact('Bot details'))
    const toggle = t.button('Bot details', t.main)
    await t.press(toggle)
    await expect(panel.getByRole('heading', exact('Recent activity'))).toBeVisible()
    const heads = await panel.getByRole('heading', { level: 3 }).allTextContents()
    const order = ['About', 'Routines', 'Suggested', 'Computer', 'Voice chat', 'Recent activity'].filter((name) => heads.includes(name))
    assert.deepEqual(heads.filter((name) => order.includes(name)), order)
    assert.equal(heads.at(-1), 'Recent activity')
    await t.press(panel.getByRole('button', exact('Add to meeting')))
    await expect(t.dialog('Calls and meetings')).toBeVisible()
    await t.escape(t.dialog('Calls and meetings'))
    await t.press(panel.getByRole('button', exact('Hide')))
    await expect(panel.getByRole('button', exact('Add to meeting'))).toHaveCount(0)
    await t.press(panel.getByRole('tab', exact('Library')))
    await page.keyboard.press('Escape')
    await expect(panel).toHaveCount(0)
    await page.reload()
    await t.press(toggle)
    await expect(panel.getByRole('tab', exact('Library'))).toHaveAttribute('aria-selected', 'true')
    await t.press(panel.getByRole('tab', exact('Activity')))
    await expect(panel.getByRole('button', exact('Add to meeting'))).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(panel).toHaveCount(0)
    // Halfway up the chat, the same message stays on top.
    const log = await t.box(t.log)
    await page.mouse.move(log.x + log.width / 2, 400)
    await page.mouse.wheel(0, -500)
    await t.still()
    const place = () =>
      t.log.evaluate((el) => {
        const row = [...el.querySelectorAll('article')].find((row) => row.getBoundingClientRect().bottom > 120)
        return [row.textContent.slice(0, 40), Math.round(row.getBoundingClientRect().top)]
      })
    const before = await place()
    for (let i = 0; i < 2; i++) {
      await toggle.click()
      await t.still()
      const now = await place()
      assert.equal(now[0], before[0])
      assert(Math.abs(now[1] - before[1]) <= 2, 'The chat moved from ' + before + ' to ' + now)
    }
  },
  { size: 'mac' },
)

check(
  'find in chat steps through the matches',
  async (t) => {
    const { page } = t
    await t.start('/n/' + bots.atlas.threadId)
    await page.keyboard.press(mod + 'f')
    const bar = page.getByRole('search', exact('Find in chat'))
    const input = bar.getByRole('textbox')
    await expect(input).toBeFocused()
    const size = await t.box(bar)
    assert(Math.abs(size.width - 314) <= 1 && Math.abs(size.height - 36) <= 1, JSON.stringify(size))
    const marked = t.log.locator('mark')
    await page.keyboard.type('atlas question')
    await expect(bar.getByRole('status')).toHaveText('7 of 7')
    await expect(t.log.getByRole('article').filter({ has: page.locator('mark') })).toContainText('question 7')
    await page.keyboard.press('Enter')
    await expect(bar.getByRole('status')).toHaveText('6 of 7')
    await expect(t.log.getByRole('article').filter({ has: page.locator('mark') })).toContainText('question 6')
    await expect(input).toBeFocused()
    await t.press(bar.getByRole('button', exact('Previous match')))
    await expect(bar.getByRole('status')).toHaveText('5 of 7')
    await t.press(bar.getByRole('button', exact('Next match')))
    for (let i = 0; i < 5; i++) await t.press(bar.getByRole('button', exact('Previous match')))
    await expect(bar.getByRole('status')).toHaveText('1 of 7')
    await expect(marked).toBeInViewport()
    await t.still()
    const top = () => t.log.evaluate((el) => Math.round(el.getBoundingClientRect().top))
    const held = await top()
    await t.press(bar.getByRole('button', exact('Close find')))
    await expect(bar).toHaveCount(0)
    await expect(marked).toHaveCount(0)
    await expect(t.field).toBeFocused()
    await t.still()
    assert(Math.abs((await top()) - held) <= 1, 'Closing find should leave the chat where it is')
    await page.keyboard.press(mod + 'f')
    await page.keyboard.type('no such words')
    await expect(bar.getByRole('status')).toHaveText('No matches')
    await page.keyboard.press('Escape')
    await expect(bar).toHaveCount(0)
    // Sending goes to the end again.
    await t.say('After looking back')
    await expect(t.log.getByText('Fresh answer 1.', { exact: true })).toBeVisible()
    await t.atLatest()
  },
  { size: 'mac' },
)

check('answers that come while reading back are counted', async (t) => {
  const { page } = t
  await t.start('/n/' + bots.atlas.threadId)
  const up = async () => {
    if (t.phone) return t.swipe([200, 300], [200, 700], { steps: 12, hold: 120 })
    await page.mouse.move((await t.box(t.field)).x + 100, 400)
    await page.mouse.wheel(0, -600)
  }
  await up()
  await expect(t.button('Jump to latest')).toBeVisible()
  const later = async (text) => {
    await t.app.runtime.action({ type: 'send', threadId: bots.atlas.threadId, text, requestId: crypto.randomUUID() })
    await settle(t.app.runtime)
  }
  await later('From another window')
  await expect(t.button('1 new message')).toBeVisible()
  await later('And again')
  await expect(t.button('2 new messages')).toBeVisible()
  await expect(t.button('Jump to latest')).toHaveCount(0)
  await t.press(t.button('Dismiss'))
  await expect(t.button('2 new messages')).toHaveCount(0)
  await expect(t.button('Jump to latest')).toBeVisible()
  await later('Once more')
  await t.press(t.button('1 new message'))
  await expect(t.button('1 new message')).toHaveCount(0)
  await t.atLatest()
})

check('details panel or bot page', async (t) => {
  await t.start('/n/' + bots.atlas.threadId)
  const panel = t.phone ? t.dialog('Bot details') : t.page.getByRole('complementary', exact('Bot details'))
  const before = await t.box(t.field)
  await t.press(t.button('Bot details', t.main))
  await expect(panel).toBeVisible()
  await t.steady('details')
  await t.inside(panel, 'Details')
  if (!t.phone) {
    assert((await t.box(t.field)).width < before.width - 200, 'The chat should make room for details')
    await t.atLatest()
  }
  await expect(panel.getByRole('heading', exact('Atlas'))).toBeVisible()
  for (const tab of await panel.getByRole('tab').all()) {
    await t.press(tab)
    await expect(tab).toHaveAttribute('aria-selected', 'true')
    await expect(panel.getByRole('tabpanel')).not.toBeEmpty()
    await t.steady('a details tab')
  }
  await t.press(panel.getByRole('button', exact('Close')))
  await expect(panel).toHaveCount(0)
  await t.still()
  assert(Math.abs((await t.box(t.field)).width - before.width) <= 1)
  await t.atLatest()
  await t.press(t.button('Bot details', t.main))
  await expect(panel).toBeVisible()
  if (t.phone) await t.escape(panel)
  else {
    // The same button closes it, and another chat starts without it.
    await t.press(t.button('Bot details', t.main))
    await expect(panel).toHaveCount(0)
    await t.press(t.button('Bot details', t.main))
    await expect(panel).toBeVisible()
    await t.openChat('Nova')
    await expect(panel).toHaveCount(0)
  }
})

check('every part of the bot page', async (t) => {
  await t.start('/n/' + bots.atlas.threadId)
  const panel = t.phone ? t.dialog('Bot details') : t.page.getByRole('complementary', exact('Bot details'))
  const show = async () => {
    if (!(await panel.count())) await t.press(t.button('Bot details', t.main))
    await expect(panel).toBeVisible()
    await t.still()
  }
  await show()
  if (t.phone) {
    for (const name of ['Library', 'Activity']) {
      await t.press(panel.getByRole('button', { name: new RegExp('^' + name) }))
      await expect(panel.getByRole('heading', exact(name))).toBeVisible()
      await t.steady('the ' + name + ' page')
      await t.press(panel.getByRole('button', exact('Back')))
      await expect(panel.getByRole('heading', exact('Atlas'))).toBeVisible()
    }
  }
  // Each row opens its own panel, and Escape leads back to the chat.
  for (const [name, title] of [
    [t.phone ? /^Routines/ : /^Set up/, 'Routines'],
    [t.phone ? /^Computer/ : /^Bot computer/, 'Bot computer'],
    ['Edit bot avatar', t.phone ? 'Avatar' : 'Bot settings'],
    ...(t.phone ? [[/^Skills/, /skill/i], ['Edit profile', 'Edit Bot'], ['Share Bot', 'Share Bot']] : []),
  ]) {
    await show()
    await t.press(panel.getByRole('button', typeof name === 'string' ? exact(name) : { name }).first())
    const opened = t.page.getByRole('dialog', typeof title === 'string' ? exact(title) : { name: title })
    await expect(opened).toBeVisible()
    await t.steady(String(title))
    await t.escape(opened)
    // The avatar has a page of its own on a phone, on top of the bot's.
    if (title === 'Avatar') await t.escape(t.dialog('Edit Bot'))
  }
  await show()
  await t.press(panel.getByRole('button', t.phone ? { name: /^All settings/ } : exact('Bot settings page')))
  const full = t.page.getByRole(t.phone ? 'dialog' : 'region', exact('Bot settings'))
  await expect(full.getByRole('heading', exact('Atlas'))).toBeVisible()
  for (const tab of await full.getByRole('tab').all()) {
    await t.press(tab)
    await expect(tab).toHaveAttribute('aria-selected', 'true')
    await expect(full.getByRole('tabpanel')).not.toBeEmpty()
    await t.steady('the full bot page')
  }
  await t.escape(full)
  if (await panel.count()) await t.press(panel.getByRole('button', exact('Close')))
  await expect(panel).toHaveCount(0)
  await t.inChat('Atlas')
  await t.atLatest()
})

check(
  'the menu of the phone bot page',
  async (t) => {
    const { page } = t
    await t.start('/n/' + bots.atlas.threadId)
    const panel = t.dialog('Bot details')
    const menu = page.getByRole('menu')
    const open = async () => {
      if (!(await panel.count())) await t.press(t.button('Bot details', t.main))
      await expect(panel).toBeVisible()
      await t.still()
      await t.press(panel.getByRole('button', exact('More')))
      await expect(menu).toBeVisible()
      await t.still()
    }
    await open()
    assert.deepEqual(await menu.getByRole('menuitem').allInnerTexts(), [
      'Rename', 'Find in chat', 'Library', 'Copy ID', 'Hide', 'Delete Bot',
    ])
    await t.steady('the bot menu')
    await t.inside(menu, 'the bot menu')
    // One layer at a time: the menu, then the page.
    await page.keyboard.press('Escape')
    await expect(menu).toHaveCount(0)
    await expect(panel).toBeVisible()
    await open()
    await page.goBack()
    await expect(menu).toHaveCount(0)
    await expect(panel).toBeVisible()
    // Rename, with a voice and an avatar on the same page.
    await open()
    await t.press(menu.getByRole('menuitem', exact('Rename')))
    const form = t.dialog('Edit Bot')
    await expect(form).toBeVisible()
    await t.press(form.getByRole('button', exact('Avatar')))
    const looks = t.dialog('Avatar')
    const shape = looks.getByRole('group', { name: /character/i }).getByRole('button').nth(4)
    await t.press(shape)
    await expect(shape).toHaveAttribute('aria-pressed', 'true')
    await page.goBack()
    await expect(looks).toHaveCount(0)
    await expect(form).toBeVisible()
    await t.press(form.getByRole('button', exact('Avatar')))
    await expect(shape).toHaveAttribute('aria-pressed', 'true')
    await t.press(looks.getByRole('button', exact('Back')))
    await expect(looks).toHaveCount(0)
    await form.getByRole('textbox', exact('Bot name')).fill('Atlas Two')
    await t.press(form.getByRole('button', exact('Done')))
    await expect(form).toHaveCount(0)
    const saved = (await t.app.runtime.snapshot()).bots.find((one) => one.name === 'Atlas Two')
    assert(saved?.appearance?.icon, 'The new character was not saved')
    await open()
    await t.press(menu.getByRole('menuitem', exact('Library')))
    await expect(panel.getByRole('heading', exact('Library'))).toBeVisible()
    await t.press(panel.getByRole('button', exact('Back')))
    await open()
    await t.press(menu.getByRole('menuitem', exact('Copy ID')))
    await expect(panel.getByRole('status').filter({ hasText: /ID/ })).toBeVisible()
    await expect(panel).toBeVisible()
    await open()
    await t.press(menu.getByRole('menuitem', exact('Find in chat')))
    await expect(panel).toHaveCount(0)
    await expect(t.dialog('Search').getByRole('combobox', exact('Find in chat'))).toBeVisible()
    await t.escape(t.dialog('Search'))
    // Delete asks first.
    await open()
    await t.press(menu.getByRole('menuitem', exact('Delete Bot')))
    const ask = t.dialog('Delete Atlas Two?')
    await expect(ask).toBeVisible()
    await t.press(ask.getByRole('button', exact('Cancel')))
    await expect(ask).toHaveCount(0)
    await expect(panel).toBeVisible()
    // Hide leads back to the list.
    await open()
    await t.press(menu.getByRole('menuitem', exact('Hide')))
    await expect(panel).toHaveCount(0)
    await expect.poll(t.drawerShown).toBe(true)
    await expect(t.row('Atlas Two')).toHaveCount(0)
  },
  { size: 'phone' },
)

check('create a bot', async (t) => {
  await t.start('/n/' + bots.atlas.threadId)
  await t.openList()
  await t.press(t.button('New bot', t.aside))
  const form = t.dialog('Create new Bot')
  const create = form.getByRole('button', exact('Create'))
  await expect(create).toBeDisabled()
  await t.steady('New bot')
  await t.inside(form, 'New bot')
  await form.getByRole('textbox', exact('Bot name')).fill('Marigold')
  await t.press(form.getByText('More options', { exact: true }))
  if (t.phone) {
    // A keyboard shortens the page. The pressed field must stay in sight above
    // the Create bar, and nothing may throw while the page changes size.
    const role = form.getByRole('textbox', exact('Role title'))
    await role.scrollIntoViewIfNeeded()
    await t.press(role)
    await expect(role).toBeFocused()
    await t.page.setViewportSize({ width: 390, height: 450 })
    await expect
      .poll(() =>
        role.evaluate((field) => {
          const { left, width, top, bottom } = field.getBoundingClientRect()
          return [top + 6, bottom - 6].every((y) => document.elementFromPoint(left + width / 2, y) === field)
        }),
      )
      .toBe(true)
    await t.page.setViewportSize({ width: 390, height: 844 })
  }
  await form.getByRole('textbox', { name: /^Instructions/ }).fill('Water the made-up plants.')
  for (const name of ['Disable Grok', 'Enable Grok', 'Disable Grok']) await t.press(form.getByRole('switch', exact(name)))
  await t.steady('New bot options')
  await t.press(create)
  await expect(form).toHaveCount(0)
  await t.inChat('Marigold')
  if (t.phone) assert.equal(await t.drawerShown(), false)
  const bot = (await t.app.runtime.snapshot()).bots.find((one) => one.name === 'Marigold')
  assert.equal(bot.instructions, 'Water the made-up plants.')
  assert.deepEqual([...bot.order].sort(), ['chatgpt', 'claude', 'gemini'])
  await t.say('Hello Marigold')
  await expect(t.log.getByText('Fresh answer 1.', { exact: true })).toBeVisible()
  await t.openList()
  await expect(t.row('Marigold')).toHaveAttribute('aria-current', 'page')
  // Cancel leaves nothing behind.
  await t.press(t.button('New bot', t.aside))
  await form.getByRole('textbox', exact('Bot name')).fill('Never made')
  // Phones have a close button in place of Cancel.
  await t.press(form.getByRole('button', exact(t.phone ? 'Close' : 'Cancel')))
  await expect(form).toHaveCount(0)
  await expect(t.page.getByRole('button', exact('Never made'))).toHaveCount(0)
})

check('pick a character and a color', async (t) => {
  await t.start('/n/' + bots.atlas.threadId)
  await t.openList()
  await t.press(t.button('New bot', t.aside))
  const form = t.dialog('Create new Bot')
  await form.getByRole('textbox', exact('Bot name')).fill('Pebble')
  for (const group of [/character/i, /color/i]) {
    const options = form.getByRole('group', { name: group }).getByRole('button')
    assert((await options.count()) > 5, 'Expected a choice of ' + group)
    await t.press(options.nth(3))
    await expect(options.nth(3)).toHaveAttribute('aria-pressed', 'true')
  }
  await t.press(form.getByRole('button', exact('Create')))
  await t.inChat('Pebble')
})

check('create a group', async (t) => {
  await t.start('/n/' + bots.atlas.threadId)
  await t.find('New group chat')
  const form = t.dialog('New group')
  await expect(form).toBeVisible()
  await t.steady('New group')
  await form.getByRole('textbox', exact('Group name')).fill('Launch crew')
  const create = form.getByRole('button', exact('Create group'))
  await expect(create).toBeDisabled()
  for (const name of ['Atlas', 'Nova']) {
    await t.press(form.getByRole('button', exact(name)))
    await expect(form.getByRole('button', exact(name))).toHaveAttribute('aria-pressed', 'true')
  }
  await t.press(create)
  await expect(form).toHaveCount(0)
  await t.inChat('Launch crew')
  await t.say('Hello crew')
  await expect(t.log.getByText(/^Fresh answer/).first()).toBeVisible()
  await t.press(t.button('Group details', t.main))
  const panel = t.phone ? t.dialog('Group details') : t.page.getByRole('complementary', exact('Group details'))
  await expect(panel).toBeVisible()
  await t.steady('group details')
  await t.press(panel.getByRole('button', exact('Close')))
  await expect(panel).toHaveCount(0)
})

check(
  'filter the phone chat list',
  async (t) => {
    await t.start('/n/' + bots.atlas.threadId)
    const choose = async (name) => {
      await t.press(t.button('Filter bots', t.aside))
      await t.inside(t.page.getByRole('menu'), 'Filter menu')
      await t.press(t.page.getByRole('menuitemradio', { name }))
      await expect(t.page.getByRole('menu')).toHaveCount(0)
    }
    await t.rowMenu('Nova')
    await t.press(t.item('Mark unread'))
    await expect(t.page.getByRole('menu')).toHaveCount(0)
    await choose(/^Unreads/)
    await expect(t.row('Nova')).toBeVisible()
    await expect(t.row('Juniper')).toHaveCount(0)
    await choose(/^All bots/)
    await expect(t.row('Juniper')).toBeVisible()
  },
  { size: 'phone' },
)

check('edit a bot', async (t) => {
  await t.start('/n/' + bots.nova.threadId)
  const form = t.dialog(t.phone ? 'Edit Bot' : 'Bot settings')
  const instructions = form.getByRole('textbox', { name: /^Instructions/ })
  const show = async () => {
    await t.tools()
    await t.press(t.item(/^Bot settings$/))
    await expect(form).toBeVisible()
    if (!(await instructions.isVisible())) await t.press(form.getByText('Role, instructions and models', { exact: true }))
  }
  await show()
  await t.steady('Bot settings')
  await form.getByRole('textbox', exact('Bot name')).fill('Nova Prime')
  await instructions.fill('Write shorter made-up scripts.')
  await t.press(form.getByRole('button', exact(t.phone ? 'Done' : 'Save changes')))
  await t.inChat('Nova Prime')
  await expect(form).toHaveCount(0)
  await t.openList()
  await expect(t.row('Nova Prime')).toBeVisible()
  await expect(t.row('Nova')).toHaveCount(0)
  if (t.phone) {
    await t.page.keyboard.press('Escape')
    await t.closed()
  }
  await show()
  await expect(instructions).toHaveValue('Write shorter made-up scripts.')
  await t.escape(form)
  // A phone asks only for the name from the row menu. A Mac has no Rename there.
  await t.rowMenu('Nova Prime')
  if (t.phone) {
    await t.press(t.item('Rename'))
    const rename = t.dialog('Rename')
    await expect(rename).toBeVisible()
    await expect(rename.getByRole('textbox', exact('Name'))).toHaveValue('Nova Prime')
    await t.escape(rename)
  } else {
    await expect(t.item('Rename')).toHaveCount(0)
    await t.escape(t.page.getByRole('menu'))
  }
})

check('pin, hide and restore a chat', async (t) => {
  await t.start('/n/' + bots.atlas.threadId)
  const pins = t.list.getByRole('group', exact('Pinned chats'))
  await t.rowMenu('Juniper')
  await t.press(t.item(/^Pin/))
  await expect(pins.getByRole('button', exact('Juniper, main bot'))).toBeVisible()
  await expect(t.page.getByRole('menu')).toHaveCount(0)
  await t.steady('a pinned chat')
  await t.page.reload()
  await t.openList()
  await expect(pins.getByRole('button', exact('Juniper, main bot'))).toBeVisible()
  await t.rowMenu('Juniper')
  await t.press(t.item(/^Unpin/))
  await expect(pins).toHaveCount(0)
  await expect(t.row('Juniper')).toBeVisible()
  await t.rowMenu('Juniper')
  await t.press(t.item(t.phone ? /^Hide$/ : 'Hide from sidebar'))
  await expect(t.row('Juniper')).toHaveCount(0)
  // Hidden chats wait in a closed section at the very end of the list.
  const title = t.phone ? 'Hidden chats' : 'Hidden Bots'
  const hidden = t.list.getByRole('group', exact(title))
  const unhide = async (name) => {
    await t.press(hidden.getByRole('button', exact('Expand ' + title)))
    await expect(hidden.getByRole('button', exact(name))).toBeVisible()
    if (t.phone) return t.press(hidden.getByRole('button', exact('Unhide ' + name)))
    await hidden.getByRole('button', exact(name)).click({ button: 'right' })
    await t.press(t.item('Unhide'))
  }
  assert(await hidden.evaluate((el) => el === [...el.parentElement.children].findLast((one) => one.querySelector('button'))), 'Hidden chats should come last')
  await unhide('Juniper')
  await expect(hidden).toHaveCount(0)
  await expect(t.row('Juniper')).toBeVisible()
  // Hiding the open chat moves on to another one.
  await t.rowMenu('Atlas')
  await t.press(t.item(t.phone ? /^Hide$/ : 'Hide from sidebar'))
  await expect(t.row('Atlas')).toHaveCount(0)
  await unhide('Atlas')
  await expect(t.row('Atlas')).toBeVisible()
  await t.openChat('Atlas')
  await t.atLatest()
})

check('search and open a result', async (t) => {
  await t.start('/n/' + bots.atlas.threadId)
  const search = t.dialog('Search')
  const box = search.getByRole('combobox')
  const show = async () => {
    await t.openList()
    await t.press(t.button('Search', t.aside))
    await expect(box).toBeFocused()
  }
  await show()
  await t.inside(search, 'Search')
  await t.steady('Search')
  await expect(search.getByRole('option').first()).toHaveAttribute('aria-selected', 'true')
  await box.fill('marmalade')
  const hit = search.getByRole('option', { name: /marmalade launch/ })
  await expect(hit).toBeVisible()
  await t.steady('search results')
  await t.press(hit)
  await expect(search).toHaveCount(0)
  await t.inChat('Nova')
  await expect(t.log.getByRole('article').filter({ hasText: 'marmalade launch' })).toBeInViewport()
  if (t.phone) await t.closed()
  await show()
  await box.fill('junip')
  await box.press('Enter')
  await expect(search).toHaveCount(0)
  await t.inChat('Juniper')
  await show()
  await box.fill('zzz nothing')
  await expect(search.getByText(/^No results/)).toBeVisible()
  if (t.phone) await t.press(search.getByRole('button', exact('Close search')))
  else await t.page.mouse.click(600, 20) // Outside the box.
  await expect(search).toHaveCount(0)
})

// A Mac shows the Settings pages at the side. A phone opens on one long list,
// where each row leads to a page of its own.
const settingsTabs = (t) => [
  ...(t.phone ? ['Notifications', 'Appearance', 'Input', 'Drafts', 'Bots and groups'] : ['General', 'Bot']),
  'Account', 'Usage', 'Permissions', 'Vault', 'Connections',
]
async function settingsPage(t, name) {
  if (!name) return // The list itself has that row.
  const settings = t.page.getByRole('dialog').first()
  const nav = settings.getByRole('navigation', exact('Settings'))
  const back = settings.getByRole('button', exact('All settings'))
  if (t.phone && (await back.isVisible())) await t.press(back)
  const tab = t.phone ? nav.locator('[data-tab="' + name + '"]') : nav.getByRole('button', exact(name))
  await t.press(tab)
  await expect(settings.getByRole('heading', exact(name)).first()).toBeVisible()
  if (!t.phone) await expect(tab).toHaveAttribute('aria-current', 'page')
}
check(
  'every Settings tab and toggle',
  async (t) => {
    await t.start('/n/' + bots.atlas.threadId)
    await t.settings()
    const settings = t.page.getByRole('dialog')
    await expect(settings).toBeVisible()
    await t.inside(settings, 'Settings')
    await t.steady('Settings')
    const go = (name) => settingsPage(t, name)
    const flip = async (label) => {
      const toggle = settings.getByRole('switch', exact(label))
      const was = await toggle.getAttribute('aria-checked')
      for (const next of [was === 'true' ? 'false' : 'true', was]) {
        await toggle.scrollIntoViewIfNeeded()
        await t.press(toggle)
        // Turning off saved drafts erases them, so it asks first.
        const sure = settings.getByRole('button', exact('Turn off and erase'))
        if (label === 'Keep drafts on this device' && next === 'false') await t.press(sure)
        await expect(toggle).toHaveAttribute('aria-checked', next)
        await expect(toggle).toBeEnabled()
      }
    }
    const flipped = new Set()
    for (const name of settingsTabs(t)) {
      await go(name)
      await t.steady(name + ' settings')
      const alerts = settings.getByRole('switch', exact('Task alerts'))
      if (await alerts.count()) {
        // Turning alerts on reveals the rest of the alert choices.
        await expect(alerts).toBeEnabled()
        if ((await alerts.getAttribute('aria-checked')) === 'false') await t.press(alerts)
        await expect(alerts).toHaveAttribute('aria-checked', 'true')
        const mute = settings.getByRole('button', exact('Mute chats'))
        await t.press(mute)
        await expect(settings.getByRole('switch', exact('Mute Atlas'))).toBeVisible()
        await t.steady(name + ' alert choices')
      }
      const labels = []
      for (const one of await settings.getByRole('switch').all()) labels.push(await one.getAttribute('aria-label'))
      for (const label of labels.sort((a, b) => (a === 'Task alerts') - (b === 'Task alerts'))) {
        await flip(label)
        flipped.add(label)
      }
    }
    for (const label of ['Render Markdown in composer', 'Keep drafts on this device', 'Check spelling while typing', 'Send message with Command and Enter', 'Task alerts', 'Show chat names', 'Mute Atlas'])
      assert(flipped.has(label), 'Settings never offered ' + label)
    // Choices apply at once and survive a reload.
    await go(t.phone ? 'Appearance' : 'General')
    const page = t.page.locator('html')
    const pick = async (label, name) => {
      await t.press(settings.getByRole('combobox', exact(label)))
      const options = t.page.getByRole('listbox')
      await t.inside(options, label + ' choices')
      await t.press(options.getByRole('option', exact(name)))
      await expect(options).toHaveCount(0)
      await expect(settings.getByRole('combobox', exact(label))).toContainText(name)
    }
    await pick('Theme', 'Light')
    await expect(page).toHaveAttribute('data-theme', 'light')
    await t.steady('light settings')
    await pick('Text size', 'Large')
    await pick('Accent', 'Bot color')
    if (t.phone) await go('Input')
    await t.press(settings.getByRole('switch', exact('Check spelling while typing')))
    const spelling = await settings.getByRole('switch', exact('Check spelling while typing')).getAttribute('aria-checked')
    // A page on a phone has only its way back. The list has the way out.
    if (t.phone) await t.press(settings.getByRole('button', exact('All settings')))
    await t.press(settings.getByRole('button', exact('Close')))
    await expect(settings).toHaveCount(0)
    await expect(t.field).toHaveAttribute('spellcheck', spelling)
    await t.page.reload()
    await expect(t.field).toHaveAttribute('spellcheck', spelling)
    await expect(page).toHaveAttribute('data-theme', 'light')
    await t.steady('light theme with large text')
  },
  { workers: true },
)

check('find a setting and move between Settings pages', async (t) => {
  await t.start('/n/' + bots.atlas.threadId)
  await t.settings()
  const settings = t.page.getByRole('dialog')
  if (t.phone) {
    // The list is short enough to have no search button. The keys still open it.
    await expect(settings.getByRole('button', exact('Find settings'))).toHaveCount(0)
    // Wait until the sheet has received focus before sending its shortcut.
    await expect.poll(() => settings.evaluate(el => el.contains(document.activeElement))).toBe(true)
    await t.page.keyboard.press(mod + 'f')
  } else await t.press(settings.getByRole('button', exact('Find settings')).first())
  const find = settings.getByRole('searchbox').or(settings.getByRole('textbox')).or(settings.getByRole('combobox')).first()
  await expect(find).toBeVisible()
  await t.steady('Find settings')
  await find.fill('spelling')
  await t.press(settings.getByRole('button', { name: /^Typing and sending/ }))
  await expect(settings.getByRole('switch', exact('Check spelling while typing'))).toBeInViewport()
  await t.escape(settings)
  // Panels opened from Settings lead somewhere and close again.
  for (const [tab, name, title] of [
    [!t.phone && 'General', 'Launch checks', 'Launch checks'],
    [t.phone ? 'Input' : 'General', 'Keyboard shortcuts', 'Keyboard shortcuts'],
    [!t.phone && 'Bot', 'Import memory', 'Import memory'],
  ]) {
    await t.settings()
    await settingsPage(t, tab)
    await t.press(settings.getByRole('button', exact(name)))
    await expect(t.dialog(title)).toBeVisible()
    await t.steady(title)
    for (let i = 0; i < 3 && (await settings.count()); i++) {
      await t.page.keyboard.press('Escape')
      await t.page.waitForTimeout(250)
    }
    await expect(settings).toHaveCount(0)
  }
})

const names = async (menu) => (await menu.getByRole('menuitem').allTextContents()).map((text) => text.replace(/\d+% used$/, '').trim())
check('profile menu', async (t) => {
  await t.start('/n/' + bots.atlas.threadId)
  const dialogs = t.page.getByRole('dialog')
  const shows = async (title, where) => {
    await expect(t.page.getByRole('dialog', { name: title }).first()).toBeVisible()
    await t.steady(where)
    await t.inside(dialogs.first(), where)
    await t.escape(dialogs)
  }
  if (t.phone) {
    await t.settings()
    await shows(/^(Settings|General)$/, 'Settings')
  } else {
    // Exactly these, in this order, and Sign out only where someone signed in.
    await t.profile()
    assert.deepEqual(await names(t.page.getByRole('menu')), ['Usage', 'Settings', 'More'])
    await t.item(/^More$/).hover()
    const more = t.page.getByRole('menu').last()
    await expect(more.getByRole('menuitem')).toHaveCount(4)
    assert.deepEqual(await names(more), ['Changelog', 'Help center', 'Keyboard shortcuts', 'About'])
    // The arrow keys and Escape work through both.
    await t.escape(t.item(/^About$/))
    if (await t.page.getByRole('menu').count()) await t.escape(t.page.getByRole('menu'))
    await expect(t.button('You, profile menu', t.aside)).toBeFocused()
    // The pointer rests where More was, so take it away before using the keys.
    await t.page.mouse.move(700, 300)
    await t.page.keyboard.press('Enter')
    await expect(t.item(/^Usage/)).toBeFocused()
    await t.page.keyboard.press('ArrowUp')
    await expect(t.item(/^More$/)).toBeFocused()
    await t.page.keyboard.press('ArrowRight')
    await expect(t.item(/^Changelog$/)).toBeFocused()
    await t.page.keyboard.press('ArrowLeft')
    await expect(t.item(/^Changelog$/)).toHaveCount(0)
    await t.escape(t.page.getByRole('menu'))
    for (const [name, title] of [
      [/^Usage/, /./],
      [/^Settings$/, /^(Settings|General)$/],
      [/^Changelog$/, /new|changelog/i],
      [/^Help center$/, /help/i],
      [/^Keyboard shortcuts$/, 'Keyboard shortcuts'],
      [/^About$/, /about/i],
    ]) {
      await t.profile(name)
      await shows(title, String(name))
    }
  }
  // What the menu used to hold has another home.
  for (const [name, title] of [['Vault', /vault/i], ['Shared computer', /computer|connect/i], ['New group chat', 'New group'], ['Keyboard shortcuts', 'Keyboard shortcuts']]) {
    await t.find(name)
    await shows(title, name)
  }
  await t.openList()
  await t.press(t.button('New bot', t.aside))
  const form = t.dialog('Create new Bot')
  if (!t.phone) await t.press(form.locator('summary', { hasText: 'More options' }))
  await t.press(form.getByRole('button', exact('New group chat')))
  await shows('New group', 'New group from New bot')
  await t.openList()
  await t.press(t.button('Connect apps', t.aside))
  await shows('Connect apps', 'Connect apps')
  if (t.phone) return
  // Escape closes only the menu and gives the keyboard back.
  await t.profile()
  await t.escape(t.page.getByRole('menu'))
  await expect(t.button('You, profile menu', t.aside)).toBeFocused()
})

check('chat menu and sections', async (t) => {
  await t.start('/n/' + bots.atlas.threadId)
  const menu = t.page.getByRole('menu')
  await t.rowMenu('Nova')
  if (!t.phone)
    assert.deepEqual(await names(menu), ['Pin', 'Make main bot', 'Move to new section', 'Mark as unread', 'New window', 'Copy conversation ID', 'Hide from sidebar', 'Delete'])
  // The phone's held chat says the same in fewer words.
  await t.press(t.item(/^Mark (as )?unread$/))
  await expect(t.row('Nova')).toHaveAccessibleDescription(/Unread/)
  await t.rowMenu('Nova')
  await t.press(t.item(/^Mark (as )?read$/))
  await expect(t.row('Nova')).not.toHaveAccessibleDescription(/Unread/)
  if (!t.phone) {
    await t.rowMenu('Nova')
    await t.press(t.item('Pin'))
    await t.rowMenu('Nova')
    assert.deepEqual(await names(menu), ['Unpin', 'Mark as unread', 'New window', 'Copy conversation ID', 'Hide from sidebar', 'Delete'])
    await t.press(t.item('Unpin'))
  }
  for (const [title, name] of [['Nova', 'First'], ['Juniper', 'Second']]) {
    await t.rowMenu(title)
    if (name === 'Second') await expect(t.item(/^Move to( section)?$/)).toBeVisible()
    if (t.phone && name === 'Second') await t.press(t.item('Move to'))
    await t.press(t.item(t.phone ? 'New section' : 'Move to new section'))
    const form = t.dialog('New section')
    await form.getByRole('textbox', exact('Section name')).fill(name)
    await t.press(form.getByRole('button', exact('Create section')))
    await expect(form).toHaveCount(0)
  }
  const order = () => t.list.getByRole('group', { name: /^(First|Second|Third)$/ }).evaluateAll((all) => all.map((el) => el.getAttribute('aria-label')))
  const heading = async (name, item) => {
    const target = t.list.getByRole('button', exact('Collapse ' + name))
    if (t.phone) {
      const area = await t.box(target)
      await t.swipe([area.x + 60, area.y + area.height / 2], [area.x + 60, area.y + area.height / 2], { steps: 1, hold: 650 })
    } else await target.click({ button: 'right' })
    await expect(menu).toBeVisible()
    assert.deepEqual(await names(menu), t.phone ? ['Move up', 'Move down', 'Rename', 'Delete'] : ['Rename', 'Move up', 'Move down', 'Delete'])
    await t.inside(menu, 'Section menu')
    await t.press(t.item(item))
    await expect(menu).toHaveCount(0)
  }
  assert.deepEqual(await order(), ['First', 'Second'])
  await heading('Second', 'Move up')
  await expect.poll(order).toEqual(['Second', 'First'])
  await heading('Second', 'Move down')
  await expect.poll(order).toEqual(['First', 'Second'])
  // The button beside the heading opens the same menu from the keyboard.
  await t.list.getByRole('button', exact('Section actions for First')).focus()
  await t.page.keyboard.press('Enter')
  await t.press(t.item('Rename'))
  const form = t.dialog('Edit section')
  await form.getByRole('textbox', exact('Section name')).fill('Third')
  await t.press(form.getByRole('button', exact('Save changes')))
  await expect.poll(order).toEqual(['Third', 'Second'])
  await heading('Third', 'Delete')
  await t.press(t.dialog('Remove section?').getByRole('button', exact('Remove section')))
  await expect.poll(order).toEqual(['Second'])
  await expect(t.row('Nova')).toBeVisible()
  await t.steady('the sections')
})

check(
  'keyboard shortcuts',
  async (t) => {
    const { page, dialog } = t
    await t.start('/n/' + bots.atlas.threadId)
    const chats = ['Atlas', 'Nova', 'Juniper']
    await t.openList()
    assert.deepEqual(await t.list.getByRole('button', { name: /^(Atlas|Nova|Juniper)$/ }).evaluateAll((rows) => rows.map((el) => el.getAttribute('aria-label'))), chats)
    if (t.phone) {
      await page.keyboard.press('Escape')
      await t.closed()
    }
    const press = (keys) => page.keyboard.press(keys)
    const opens = async (keys, target) => {
      await press(keys)
      await expect(target).toBeVisible()
      await t.escape(page.getByRole('dialog'))
    }
    const apple = process.platform === 'darwin'
    const details = t.phone ? dialog('Bot details') : page.getByRole('complementary', exact('Bot details'))
    const toggles = async (keys) => {
      await press(keys)
      await expect(details).toBeVisible()
      await press(keys)
      await expect(details).toHaveCount(0)
    }
    const tried = {
      Search: async () => {
        for (const keys of ['k', 'Shift+f']) await opens(mod + keys, dialog('Search').getByRole('combobox', exact('Search chats')))
      },
      'All message actions': async () => {
        const last = t.log.getByRole('article').last()
        await last.locator('.bubble').click({ button: 'right', modifiers: ['Alt'] })
        await expect(t.item('Quote a passage')).toBeVisible()
        await t.escape(page.getByRole('menu'))
      },
      'Find in chat': async () => {
        if (t.phone) return opens(mod + 'f', dialog('Search').getByRole('combobox', exact('Find in chat')))
        await press(mod + 'f')
        await expect(page.getByRole('textbox', exact('Find in chat'))).toBeFocused()
        await press('Escape')
        await expect(page.getByRole('search', exact('Find in chat'))).toHaveCount(0)
        await expect(t.field).toBeFocused()
      },
      'Previous / next Bot': async () => {
        await press('Alt+ArrowDown')
        await t.inChat('Nova')
        await press('Alt+ArrowUp')
        await t.inChat('Atlas')
      },
      'Back / forward': async () => {
        await t.openChat('Juniper')
        if (t.phone) {
          // On a phone the only step behind the current chat is the list.
          await t.backToList('Juniper', () => press(mod + '['))
          await press(mod + ']')
          await t.closed()
          await t.inChat('Juniper')
          return t.openChat('Atlas')
        }
        await press(mod + '[')
        await t.inChat('Atlas')
        await press(mod + ']')
        await t.inChat('Juniper')
        await press(mod + '[')
        await t.inChat('Atlas')
      },
      'Go to Bot': async () => {
        for (const n of [2, 3, 1]) {
          await press(mod + n)
          await t.inChat(chats[n - 1])
        }
      },
      ...(apple && {
        'Left / right pinned Bot': async () => {
          for (const name of ['Nova', 'Juniper']) {
            await t.rowMenu(name)
            await t.press(t.item(/^Pin/))
            await expect(page.getByRole('menu')).toHaveCount(0)
          }
          if (t.phone) {
            await page.keyboard.press('Escape')
            await t.closed()
          }
          await press('Alt+ArrowRight')
          await t.inChat('Nova')
          await press('Alt+ArrowRight')
          await t.inChat('Juniper')
          await press('Alt+ArrowLeft')
          await t.inChat('Nova')
          // Words in the box keep these keys for the cursor.
          await t.field.fill('half a thought')
          await press('Alt+ArrowRight')
          await t.inChat('Nova')
          await t.field.fill('')
          for (const name of ['Nova', 'Juniper']) {
            await t.rowMenu(name)
            await t.press(t.item(/^Unpin/))
            await expect(page.getByRole('menu')).toHaveCount(0)
          }
          await t.openChat('Atlas')
        },
      }),
      'Mark as unread / read': async () => {
        await press(mod + 'Shift+u')
        await t.openList()
        await expect(t.row('Atlas')).toHaveAccessibleDescription(/Unread/)
        await t.openChat('Atlas')
        await t.openList()
        await expect(t.row('Atlas')).not.toHaveAccessibleDescription(/Unread/)
        await t.openChat('Atlas')
        await press(mod + 'Shift+u')
        await press(mod + 'Shift+u')
        await t.openList()
        await expect(t.row('Atlas')).not.toHaveAccessibleDescription(/Unread/)
        await t.openChat('Atlas')
      },
      Dictate: async () => {
        const question = page.getByText('Use browser dictation?')
        await press(mod + 'd')
        await expect(question).toBeVisible()
        await t.press(t.button('Cancel', t.main))
        await expect(question).toHaveCount(0)
      },
      'New Bot': () => opens(mod + 'n', dialog('Create new Bot')),
      'Compact sidebar': async () => {
        if (t.phone) {
          // On a phone the sidebar is the chat list.
          await press(mod + 'b')
          await expect.poll(t.drawerShown).toBe(true)
          await t.still()
          await press(mod + 'b')
          return t.closed()
        }
        await press(mod + 'b')
        await expect(t.button('Toggle compact sidebar')).toHaveAttribute('aria-pressed', 'true')
        await press(mod + 'b')
        await expect(t.button('Toggle compact sidebar')).toHaveAttribute('aria-pressed', 'false')
      },
      Details: async () => {
        await toggles(mod + 'Alt+b')
        if (apple) await toggles('Meta+Shift+i')
      },
      'Connect apps': () => opens(mod + 'Shift+m', dialog('Connect apps')),
      Settings: () => opens(mod + ',', page.getByRole('dialog').getByRole('navigation', exact('Settings'))),
      'Keyboard shortcuts': () => opens(mod + '/', dialog('Keyboard shortcuts')),
      'Focus chat': async () => {
        await t.field.blur()
        await press(mod + 'l')
        await expect(t.field).toBeFocused()
      },
      Send: async () => {
        await t.field.fill('one')
        await t.field.press('Shift+Enter')
        await page.keyboard.type('two')
        await expect(t.field).toHaveValue('one\ntwo')
        await t.field.press(mod + 'Enter')
        await expect(t.field).toHaveValue('')
        await expect(t.log.getByText('Fresh answer 1.', { exact: true })).toBeVisible()
      },
      Skills: () => opens(mod + 'Shift+k', page.getByRole('dialog')),
    }
    // Every shortcut in the app's own list must be tried here.
    await press(mod + '/')
    const listed = await dialog('Keyboard shortcuts').evaluate((el) =>
      [...el.querySelectorAll('dt')].map((name) => name.firstChild.textContent),
    )
    await t.steady('Keyboard shortcuts')
    await t.escape(page.getByRole('dialog'))
    // The browser or the Mac window answers these two.
    const elsewhere = ['Zoom', 'Full screen']
    assert.deepEqual(listed.sort(), [...Object.keys(tried), ...elsewhere].sort())
    const failed = []
    for (const [name, run] of Object.entries(tried)) {
      try {
        await run()
      } catch (error) {
        failed.push(name + ': ' + clean(error.message).split('\n').slice(0, 4).join(' '))
        await page.goto(t.origin + '/n/' + bots.atlas.threadId)
        await expect(t.field).toBeVisible()
      }
    }
    assert.deepEqual(failed, [])
  },
)

check('Escape closes one layer at a time', async (t) => {
  await t.start('/n/' + bots.atlas.threadId)
  // Each menu leads back to its own button.
  for (const [open, back] of [
    [() => t.menu('More actions'), 'More actions'],
    [t.models, 'Model: Auto'],
    ...(t.phone ? [[t.tools, 'Chat tools']] : []),
  ]) {
    await open()
    await t.escape(open === t.models ? t.page.locator('.mc-popup') : t.page.getByRole('menu'))
    await expect(t.button(back)).toBeFocused()
  }
  await t.models()
  await t.press(t.button('Default and fallback order', t.page.locator('.mc-popup')))
  const form = t.dialog(t.phone ? 'Edit Bot' : 'Bot settings')
  await expect(form).toBeVisible()
  if (!(await form.getByRole('button', exact('Choose a role')).isVisible()))
    await t.press(form.getByText('Role, instructions and models', { exact: true }))
  await t.press(form.getByRole('button', exact('Choose a role')))
  await expect(t.dialog('Role presets')).toBeVisible()
  await t.steady('Role presets')
  await t.page.keyboard.press('Escape')
  await expect(t.dialog('Role presets')).toHaveCount(0)
  await expect(form).toBeVisible()
  await t.escape(form)
  await t.field.fill('Still here')
  await t.page.keyboard.press('Escape')
  await expect(t.field).toHaveValue('Still here')
  await t.inChat('Atlas')
})

check('the browser back button', async (t) => {
  await t.start('/n/' + bots.atlas.threadId)
  await t.openChat('Nova')
  await t.openChat('Juniper')
  if (t.phone) await t.backToList('Juniper')
  else {
    await t.page.goBack()
    await t.inChat('Nova')
    await t.atLatest()
    await t.page.goBack()
    await t.inChat('Atlas')
    await t.atLatest()
    await t.page.goForward()
    await t.inChat('Nova')
  }
  await t.page.goForward()
  if (t.phone) await t.closed()
  await t.inChat('Juniper')
  // Back never leaves a dialog floating over the wrong chat.
  await t.settings()
  await expect(t.page.getByRole('dialog')).toBeVisible()
  await t.page.goBack()
  await expect(t.page.getByRole('dialog')).toHaveCount(0)
  await expect(t.field).toBeVisible()
})

const openLayers = 'dialog[open], [role="dialog"], [role="menu"]:not([data-closed])'
check('Back closes only the top layer', async (t) => {
  const { page, field } = t
  const layers = page.locator(openLayers)
  await t.start('/n/' + bots.nova.threadId)
  await t.openChat('Atlas')
  const url = page.url()
  await field.fill('Half a thought')
  // The chat scrolls inside the parent of its message log.
  const scroller = t.log.locator('xpath=ancestor-or-self::*[contains(concat(" ", @class, " "), " stream ")][1]')
  await scroller.evaluate((el) => (el.scrollTop = Math.round((el.scrollHeight - el.clientHeight) / 2)))
  await page.waitForTimeout(200)
  const place = await scroller.evaluate((el) => el.scrollTop)
  assert(place > 100, 'The chat should be long enough to scroll')
  const kept = async () => {
    await expect(layers).toHaveCount(0)
    await expect.poll(() => page.url()).toBe(url)
    await t.inChat('Atlas')
    await expect(field).toHaveValue('Half a thought')
    await t.still()
    const now = await scroller.evaluate((el) => el.scrollTop)
    assert(Math.abs(now - place) <= 2, 'The chat moved from ' + place + ' to ' + now)
  }
  // A menu, then a sheet.
  await t.menu('More actions')
  await page.goBack()
  await kept()
  await page.keyboard.press('ControlOrMeta+k')
  await expect(t.dialog('Search')).toBeVisible()
  await page.goBack()
  await kept()
  // Nested layers close one at a time.
  await t.models()
  await t.press(t.button('Default and fallback order', t.page.locator('.mc-popup')))
  const form = t.dialog(t.phone ? 'Edit Bot' : 'Bot settings')
  await expect(form).toBeVisible()
  if (!(await form.getByRole('button', exact('Choose a role')).isVisible()))
    await t.press(form.getByText('Role, instructions and models', { exact: true }))
  await t.press(form.getByRole('button', exact('Choose a role')))
  await expect(t.dialog('Role presets')).toBeVisible()
  await page.goBack()
  await expect(t.dialog('Role presets')).toHaveCount(0)
  await expect(form).toBeVisible()
  await page.goBack()
  await kept()
  // Back reaches the list on the phone and the previous chat on the Mac.
  if (t.phone) await t.backToList('Atlas')
  else {
    await page.goBack()
    await t.inChat('Nova')
  }
  await expect(layers).toHaveCount(0)
  await page.goForward()
  if (t.phone) await t.closed()
  await t.inChat('Atlas')
  await page.waitForTimeout(300)
  await expect(layers).toHaveCount(0)
  await expect(field).toHaveValue('Half a thought')
})

check('closing a layer yourself leaves no extra Back step', async (t) => {
  const { page } = t
  const leaveAtlas = async () => {
    if (t.phone) return t.backToList('Atlas')
    await page.goBack()
    await t.inChat('Nova')
  }
  const none = () => expect(page.locator(openLayers)).toHaveCount(0)
  const search = async () => {
    await page.keyboard.press('ControlOrMeta+k')
    await expect(t.dialog('Search')).toBeVisible()
    await t.still()
  }
  await t.start('/n/' + bots.nova.threadId)
  for (const close of [
    // The Mac shows this button to keyboard users only.
    () => (t.phone ? t.press(t.button('Close search', t.dialog('Search'))) : t.button('Close search', t.dialog('Search')).press('Enter')),
    () => page.keyboard.press('Escape'),
    () => t.dialog('Search').evaluate((el) => el.click()), // A press on the shade outside.
  ]) {
    await t.openChat('Atlas')
    await search()
    await close()
    await none()
    await leaveAtlas()
  }
  // Two nested layers, both closed by hand.
  await t.openChat('Atlas')
  await t.models()
  await t.press(t.button('Default and fallback order', t.page.locator('.mc-popup')))
  const form = t.dialog(t.phone ? 'Edit Bot' : 'Bot settings')
  await expect(form).toBeVisible()
  if (!(await form.getByRole('button', exact('Choose a role')).isVisible()))
    await t.press(form.getByText('Role, instructions and models', { exact: true }))
  await t.press(form.getByRole('button', exact('Choose a role')))
  await expect(t.dialog('Role presets')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(t.dialog('Role presets')).toHaveCount(0)
  await t.escape(form)
  await leaveAtlas()
  // A chat chosen in Search takes the place of Search's own step.
  await t.openChat('Atlas')
  await search()
  await t.dialog('Search').getByRole('combobox').fill('Juniper')
  await page.keyboard.press('Enter')
  await t.inChat('Juniper')
  if (t.phone) await t.backToList('Juniper')
  else {
    await page.goBack()
    await t.inChat('Atlas')
    await page.goBack()
    await t.inChat('Nova')
    await page.goForward()
    await t.inChat('Atlas')
  }
  await page.goForward()
  if (t.phone) await t.closed()
  await t.inChat('Juniper')
  await none()
})

check('Back steps out of Settings and the bot page', async (t) => {
  const { page } = t
  await t.start('/n/' + bots.nova.threadId)
  await t.openChat('Atlas')
  await t.settings()
  const settings = page.locator('.rp-settings:not(.sheet-exit *)')
  await expect(settings).toBeVisible()
  if (t.phone) {
    // Settings has sections here, each with its own way back.
    const up = settings.locator('.rg-settings-back')
    await t.press(settings.getByRole('button', { name: /^Permissions/ }).first())
    await expect(up).toBeVisible()
    await page.goBack()
    await expect(up).toBeHidden()
    await expect(settings).toBeVisible()
  }
  await page.goBack()
  await expect(settings).toHaveCount(0)
  if (t.phone) {
    // Settings opened from the list. The current chat is still behind it.
    assert.equal(await t.drawerShown(), true)
    await t.press(t.row('Atlas'))
    await t.closed()
  }
  await t.inChat('Atlas')
  await t.press(t.button('Bot details', t.main))
  const panel = t.phone ? t.dialog('Bot details') : t.page.getByRole('complementary', exact('Bot details'))
  await t.press(panel.getByRole('button', t.phone ? { name: /^All settings/ } : exact('Bot settings page')))
  const full = page.locator('.bot-page')
  await expect(full).toBeVisible()
  await t.still()
  await t.press(full.getByRole('button', exact('Edit avatar')))
  const editor = page.locator('.rp-editor:not(.sheet-exit *)')
  // A phone puts the avatar on a page of its own, on top of the bot's.
  for (let left = t.phone ? 2 : 1; left; left--) {
    await expect(editor).toHaveCount(left)
    await t.still()
    await page.goBack()
    await expect(editor).toHaveCount(left - 1)
  }
  await expect(full).toBeVisible()
  await page.goBack()
  await expect(full).toHaveCount(0)
  await t.inChat('Atlas')
  if (t.phone && (await panel.count())) {
    await page.goBack()
    await expect(panel).toHaveCount(0)
    await t.inChat('Atlas')
  }
  if (t.phone) await t.backToList('Atlas')
  else {
    await page.goBack()
    await t.inChat('Nova')
  }
})

check(
  'the Back shortcut closes a layer and keeps Forward',
  async (t) => {
    const { page } = t
    await t.start('/n/' + bots.nova.threadId)
    await t.openChat('Atlas')
    await t.openChat('Juniper')
    await page.keyboard.press('ControlOrMeta+[')
    await t.inChat('Atlas')
    const url = page.url()
    for (const key of ['ControlOrMeta+k', 'ControlOrMeta+,']) {
      await page.keyboard.press(key)
      await expect(page.locator(openLayers)).toHaveCount(1)
      await page.keyboard.press('ControlOrMeta+[')
      await expect(page.locator(openLayers)).toHaveCount(0)
      await expect.poll(() => page.url()).toBe(url)
      await t.inChat('Atlas')
    }
    await page.keyboard.press('ControlOrMeta+]')
    await t.inChat('Juniper')
  },
  { size: 'mac' },
)

// Everything on screen is still the very same element, and nothing moved or
// flashed in any painted frame.
async function hold(t, typed) {
  await t.still()
  await t.page.evaluate(() => {
    const field = document.activeElement
    const log = document.querySelector('[role="log"]')
    let scroller = log
    while (scroller && !(scroller.scrollTop > 0)) scroller = scroller.parentElement
    const kept = [field, log, log.querySelector('article'), document.querySelector('main'), ...document.querySelectorAll('[role="dialog"],dialog[open]')]
    const top = scroller?.scrollTop
    const spot = [field.selectionStart, field.selectionEnd]
    const wrong = new Set()
    const look = () => {
      if (kept.some((el) => !el.isConnected)) wrong.add('rebuilt')
      if (document.activeElement !== field) wrong.add('lost focus')
      if (field.selectionStart !== spot[0] || field.selectionEnd !== spot[1]) wrong.add('lost the cursor')
      if (scroller && Math.abs(scroller.scrollTop - top) > 1) wrong.add('scrolled')
      if (document.querySelector('.connection')) wrong.add('showed a notice')
      if (document.querySelector('.welcome')) wrong.add('showed the start screen')
      window.holding = requestAnimationFrame(look)
    }
    look()
    window.held = () => (cancelAnimationFrame(window.holding), [...wrong])
  })
  return async () => {
    assert.deepEqual(await t.page.evaluate(() => window.held()), [], 'The screen should not notice a reconnect')
    if (typed !== undefined) assert.equal(await t.page.evaluate(() => document.activeElement.value), typed)
  }
}
const tokenOf = (t) => t.page.evaluate(async () => (await (await fetch('/api/state')).json()).csrf)

check('a server restart is invisible', async (t) => {
  t.expectFailures()
  const { page } = t
  await t.start('/n/' + bots.nova.threadId)
  await t.field.fill('Half a thought')
  await t.field.evaluate((el) => {
    el.focus()
    el.setSelectionRange(2, 6)
  })
  await t.log.getByRole('article').first().evaluate((el) => {
    let scroller = el
    while (scroller.scrollHeight <= scroller.clientHeight + 1 || !(scroller.scrollTop > 0)) scroller = scroller.parentElement
    scroller.scrollTop = Math.round(scroller.scrollTop / 2)
  })
  await page.waitForTimeout(400)
  const before = await tokenOf(t)
  let held = await hold(t, 'Half a thought')
  const text = 'Written while the phone was away'
  await t.restart(1200, () =>
    t.app.runtime.action({ type: 'send', threadId: bots.nova.threadId, text, requestId: crypto.randomUUID() }),
  )
  await expect(t.log.getByText(text)).toHaveCount(1)
  await page.waitForTimeout(300)
  await held()
  assert.notEqual(await tokenOf(t), before)
  // Live news and sending work again without a tap.
  const later = 'Written after the restart'
  await t.app.runtime.action({ type: 'send', threadId: bots.nova.threadId, text: later, requestId: crypto.randomUUID() })
  await expect(t.log.getByText(later)).toHaveCount(1)
  await t.say('Sent after the restart')
  // An open layer stays open, with its typing.
  if (t.phone) return
  await page.keyboard.press('ControlOrMeta+k')
  const search = page.getByRole('dialog').getByRole('combobox').or(page.getByRole('dialog').getByRole('searchbox')).or(page.getByRole('dialog').getByRole('textbox')).first()
  await search.fill('marma')
  held = await hold(t, 'marma')
  await t.restart()
  await page.waitForTimeout(4500)
  await held()
})

check('a long outage says so and recovers by itself', async (t) => {
  t.expectFailures()
  await t.start('/n/' + bots.nova.threadId)
  await t.field.fill('Still here')
  await t.restart(5500, async () => {
    await expect(t.page.getByText(/^Offline/)).toHaveCount(0)
  })
  await expect(t.page.getByText(/^Offline/)).toHaveCount(0)
  await expect(t.field).toHaveValue('Still here')
  await t.say('Back again')
})

// A hosted login, made from the local one. Every other request stays real.
async function hosted(t, login) {
  let real
  const answer = async (route) => {
    const req = route.request()
    const { pathname } = new URL(req.url())
    if (pathname === '/api/state') login.count = (login.count ?? 0) + 1
    if (login.answer) return route.fulfill(login.answer)
    if (login.down) return route.abort('connectionrefused')
    if (login.silent) return // No answer and no error, ever.
    if (pathname === '/api/events') return route.continue()
    if (pathname === '/api/draft-recovery' && login.owner && req.method() === 'POST') {
      const response = await route.fetch({ headers: { ...req.headers(), 'x-csrf-token': real } })
      // Hosted draft storage is scoped to the owner. The test server has
      // just one local scope, so give each simulated owner a distinct one.
      const value = await response.json()
      return route.fulfill({ response, json: { ...value, ...(value.scope && { scope: login.owner }), owner: login.owner } })
    }
    const headers = { ...req.headers(), ...(req.headers()['x-csrf-token'] && { 'x-csrf-token': real }) }
    const response = await route.fetch({ headers })
    if (pathname !== '/api/state') return route.fulfill({ response })
    const json = await response.json()
    real = json.csrf
    return route.fulfill({ response, json: { ...json, remote: true, csrf: login.csrf, ...login.extra } })
  }
  // A request may outlive its page, at the end of a check or across a reload.
  await t.page.route('**/api/**', (route) => answer(route).catch(() => {}))
}
const look = (t) => t.page.evaluate(() => window.dispatchEvent(new Event('online')))
const mark = (t) => t.page.evaluate(() => void (window.first = document.querySelector('main')))
const same = (t) => t.page.evaluate(() => window.first.isConnected)

check('only the same owner keeps the screen after a new login', async (t) => {
  t.expectFailures()
  const login = { csrf: 'one', owner: 'a'.repeat(64) }
  await hosted(t, login)
  await t.start('/n/' + bots.nova.threadId)
  await t.field.fill('Hosted draft')
  await t.page.waitForTimeout(500)
  await mark(t)
  const held = await hold(t, 'Hosted draft')
  login.csrf = 'two'
  await look(t)
  await t.page.waitForTimeout(1200)
  await held()
  // A sign-out in another tab, even with the same owner back afterwards.
  await t.page.evaluate(() => localStorage.setItem('rgos.signed-out.v1', 'elsewhere'))
  login.csrf = 'three'
  await look(t)
  await expect.poll(() => same(t)).toBe(false)
  await expect(t.field).toBeVisible()
  // Nobody can say whose login this is.
  await mark(t)
  delete login.owner
  login.csrf = 'four'
  await look(t)
  await expect.poll(() => same(t)).toBe(false)
  // Signed out for good.
  login.answer = { status: 401, json: { error: 'Sign in again.' } }
  await look(t)
  await expect(t.page.getByLabel('Owner key')).toBeVisible()
  await expect(t.field).toHaveCount(0)
})

check('another owner never sees the earlier screen', async (t) => {
  t.expectFailures()
  const login = { csrf: 'one', owner: 'a'.repeat(64) }
  await hosted(t, login)
  await t.start('/n/' + bots.nova.threadId)
  await t.field.fill('Private to the first owner')
  await t.page.waitForTimeout(500)
  Object.assign(login, { csrf: 'two', owner: 'b'.repeat(64) })
  const loaded = t.page.waitForEvent('load')
  await look(t)
  await loaded
  await expect(t.field).toHaveValue('')
})

check(
  'a paired phone rides out a drop but not the end of its access',
  async (t) => {
    t.expectFailures()
    const login = { csrf: 'one', extra: { phoneAlerts: false } }
    await hosted(t, login)
    await t.start('/n/' + bots.nova.threadId)
    await t.field.fill('On the train')
    const held = await hold(t, 'On the train')
    login.down = true
    await look(t)
    await t.page.waitForTimeout(1500)
    login.down = false
    await t.page.waitForTimeout(1500)
    await held()
    login.answer = { status: 503, body: 'Unavailable' }
    await look(t)
    await expect(t.field).toHaveCount(0, { timeout: 1500 })
    // The phone does not ask again by itself after that answer. The owner can.
    delete login.answer
    login.count = 0
    await look(t)
    await t.page.waitForTimeout(6500)
    assert.equal(login.count, 0)
    await t.press(t.page.getByRole('button', { name: /Retry$/ }))
    await expect(t.field).toBeVisible()
    login.down = true
    await look(t)
    await expect(t.field).toHaveCount(0, { timeout: 8000 })
  },
  { size: 'phone' },
)

// The page cannot be hidden for real here, so it is told that it is.
const hide = (t, hidden) =>
  t.page.evaluate((hidden) => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden })
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (hidden ? 'hidden' : 'visible') })
    document.dispatchEvent(new Event('visibilitychange'))
  }, hidden)

check('opening while the server is down recovers by itself', async (t) => {
  t.expectFailures()
  const login = { csrf: 'one', owner: 'a'.repeat(64), down: true }
  await hosted(t, login)
  await t.page.goto(t.origin + '/n/' + bots.nova.threadId)
  const offline = t.page.getByText(/^Offline/)
  await expect(offline).toBeVisible()
  login.count = 0
  await t.page.waitForTimeout(11500)
  assert(login.count >= 1 && login.count <= 3, 'It asked ' + login.count + ' times in 11.5 seconds')
  await expect(offline).toBeVisible()
  // Nothing while hidden, and at once when back.
  await hide(t, true)
  await t.page.waitForTimeout(300)
  login.count = 0
  await t.page.waitForTimeout(7000)
  assert.equal(login.count, 0)
  await hide(t, false)
  await expect.poll(() => login.count, { timeout: 1500 }).toBeGreaterThan(0)
  login.down = false
  await expect(t.field).toBeVisible({ timeout: 8000 })
  await expect(offline).toHaveCount(0)
  // Quiet again once it is connected.
  await t.page.waitForTimeout(1000)
  login.count = 0
  await t.page.waitForTimeout(6500)
  assert.equal(login.count, 0)
})

check(
  'a phone whose access ended does not ask again',
  async (t) => {
    t.expectFailures()
    const login = { csrf: 'one', answer: { status: 401, json: { error: 'Sign in again.', pairing: true } } }
    await hosted(t, login)
    await t.page.goto(t.origin)
    await expect.poll(() => login.count ?? 0).toBeGreaterThan(0)
    await t.page.waitForTimeout(1000)
    login.count = 0
    await t.page.waitForTimeout(6500)
    assert.equal(login.count, 0)
    await expect(t.field).toHaveCount(0)
  },
  { size: 'phone' },
)

check('sending without a connection says so and keeps the message', async (t) => {
  t.expectFailures()
  await t.start('/n/' + bots.nova.threadId)
  const text = 'Kept when the server is away'
  await t.page.route('**/api/action', (route) => route.abort('connectionrefused'))
  await t.field.fill(text)
  await t.press(t.sendButton())
  await expect(t.main.getByRole('alert')).toContainText('Can’t reach the server. Try again.')
  await expect(t.main.getByText(/Load failed|Failed to fetch/)).toHaveCount(0)
  await expect(t.field).toHaveValue(text)
  // The server's own words stay as they are.
  await t.page.unroute('**/api/action')
  await t.page.route('**/api/action', (route) => route.fulfill({ status: 400, json: { error: 'A made-up refusal.' } }))
  await t.press(t.sendButton())
  await expect(t.main.getByRole('alert')).toContainText('A made-up refusal.')
  await t.page.unroute('**/api/action')
  await t.press(t.sendButton())
  await expect(t.field).toHaveValue('')
  await expect(t.log.getByText(text)).toHaveCount(1)
})

check(
  'an idle paired phone notices a silent network',
  async (t) => {
    t.expectFailures()
    const login = { csrf: 'one', extra: { phoneAlerts: false } }
    await hosted(t, login)
    await t.start('/n/' + bots.nova.threadId)
    await t.page.waitForTimeout(500)
    login.count = 0
    await hide(t, true)
    await t.page.waitForTimeout(31000)
    assert.equal(login.count, 0, 'Nothing is asked while hidden')
    await hide(t, false)
    await t.page.waitForTimeout(500)
    login.silent = true
    await expect(t.field).toHaveCount(0, { timeout: 36000 })
  },
  { size: 'phone' },
)

// How long the chat stayed, measured in the page from the first event on.
async function timeLeft(t, every = 0) {
  return t.page.evaluate(
    (every) =>
      new Promise((resolve) => {
        const from = performance.now()
        const nudge = () => {
          window.dispatchEvent(new Event('online'))
          document.dispatchEvent(new Event('visibilitychange'))
          window.dispatchEvent(new Event('pageshow'))
        }
        nudge()
        const timer = every && setInterval(nudge, every)
        const look = () => {
          const spent = performance.now() - from
          if (document.querySelector('[role="log"]') && spent < 12000) return requestAnimationFrame(look)
          clearInterval(timer)
          resolve(spent)
        }
        look()
      }),
    every,
  )
}
for (const [name, trouble, every] of [
  ['a silent network', { silent: true }, 0],
  ['a silent network and repeated events', { silent: true }, 300],
  ['a refused connection and repeated events', { down: true }, 300],
])
  check(
    'a paired phone clears after four seconds on ' + name,
    async (t) => {
      t.expectFailures()
      const login = { csrf: 'one', extra: { phoneAlerts: false } }
      await hosted(t, login)
      await t.start('/n/' + bots.nova.threadId)
      await t.page.waitForTimeout(500)
      Object.assign(login, trouble)
      const spent = await timeLeft(t, every)
      assert(spent > 3000 && spent < 5000, 'The chats stayed for ' + Math.round(spent) + ' ms')
      await t.page.waitForTimeout(1000)
      await expect(t.field).toHaveCount(0)
      // An answer brings them back, and starts a fresh limit.
      delete login.silent
      delete login.down
      await expect
        .poll(async () => (await look(t), t.field.count()), { timeout: 20000 })
        .toBe(1)
    },
    { size: 'phone' },
  )

check('Manage on a connect card opens that app', async (t) => {
  const asked = async (route) => {
    const response = await route.fetch()
    const json = await response.json()
    const last = json.messages?.filter((m) => m.threadId === bots.nova.threadId && m.botId).at(-1)
    if (last) Object.assign(last, { connectRequest: 'gmail', connected: true })
    return route.fulfill({ response, json })
  }
  await t.page.route('**/api/state*', (route) => asked(route).catch(() => {}))
  // Simulate an enabled project and a fresh confirmation of this card’s account.
  await t.page.route('**/api/integrations', (route) => {
    const gmail = { slug: 'gmail', name: 'Gmail', description: '', status: 'connected', account: 'verified' }
    if (route.request().method() === 'GET') return route.fulfill({ json: { configured: true } })
    const { action } = route.request().postDataJSON()
    if (action === 'status') return route.fulfill({ json: gmail })
    if (action === 'list') return route.fulfill({ json: { items: [gmail], nextCursor: null } })
    return route.continue()
  })
  await t.start('/n/' + bots.nova.threadId)
  await t.press(t.button('Manage Gmail', t.log))
  const apps = t.dialog('Connect apps')
  await expect(apps.getByRole('heading', exact('Gmail'))).toBeVisible()
  await expect(apps.getByText('Connected', { exact: true })).toBeVisible()
  await expect(apps.getByRole('button', exact('Test'))).toBeVisible()
  // Back leads to all apps, not to a search.
  await t.press(apps.getByRole('button', exact('Connect apps')))
  await expect(apps.getByRole('heading', exact('Gmail'))).toHaveCount(0)
  await t.escape(apps)
})

check('set your name and photo', async (t) => {
  await t.start('/n/' + bots.atlas.threadId)
  await (t.settings ? t.settings() : t.profile(/^Settings/))
  const settings = t.page.getByRole('dialog').first()
  await settingsPage(t, 'Account')
  const profile = settings.getByRole('button', exact('Edit profile'))
  await expect(profile).toContainText('You')
  const editor = t.dialog('Edit profile')
  const name = editor.getByRole('textbox', exact('Name'))
  const done = editor.getByRole('button', exact('Done'))
  const saved = async () => (await t.app.runtime.snapshot()).owner
  const show = async () => {
    await t.press(profile)
    await expect(editor).toBeVisible()
    await t.still()
  }
  // Leaving without Done changes nothing and returns to the same button.
  await show()
  await expect(done).toBeDisabled()
  await t.steady('Edit profile')
  await t.inside(editor, 'Edit profile')
  await name.fill('Sam Taylor')
  await t.page.keyboard.press('Escape')
  await expect(editor).toHaveCount(0)
  await expect(profile).toBeFocused()
  assert.equal(await saved(), undefined)
  await show()
  await editor.locator('input[type=file]').setInputFiles({ name: 'me.txt', mimeType: 'text/plain', buffer: Buffer.from('not a photo') })
  await expect(editor.getByRole('alert')).toBeVisible()
  const image = Buffer.from(
    await t.page.evaluate(() => {
      const canvas = Object.assign(document.createElement('canvas'), { width: 300, height: 200 })
      const pen = canvas.getContext('2d')
      pen.fillStyle = '#187188'
      pen.fillRect(0, 0, 300, 200)
      return canvas.toDataURL('image/png').split(',')[1]
    }),
    'base64',
  )
  await editor.locator('input[type=file]').setInputFiles({ name: 'private name.png', mimeType: 'image/png', buffer: image })
  await expect(editor.getByRole('button', exact('Choose another'))).toBeVisible()
  await name.fill('  Sam Taylor ')
  const sent = t.page.waitForRequest('**/api/owner')
  await t.press(done)
  // Only the drawn pixels and the name are sent, never the file.
  assert.deepEqual(Object.keys((await sent).postDataJSON()).sort(), ['name', 'pixels'])
  await expect(editor).toHaveCount(0)
  await expect(profile).toContainText('Sam Taylor')
  await expect.poll(() => profile.locator('img').evaluate((el) => el.naturalWidth)).toBe(256)
  await t.steady('the saved profile')
  const first = await saved()
  assert.equal(first.name, 'Sam Taylor')
  assert(first.photo)
  // A new name keeps the photo, and another device's change shows by itself.
  await show()
  await name.fill('Sam')
  await name.press('Enter')
  await expect(profile).not.toContainText('Taylor')
  assert.deepEqual(await saved(), { name: 'Sam', photo: first.photo })
  t.app.runtime.saveOwner({ name: 'Robin' })
  await expect(profile).toContainText('Robin')
  await show()
  await t.press(editor.getByRole('button', exact('Remove photo')))
  await t.press(done)
  await expect(profile.locator('img')).toHaveCount(0)
  assert.deepEqual(await saved(), { name: 'Robin' })
})

// ---- Run them ----
const clean = (text) => text.replace(/\u001b\[[0-9;]*m/g, '')
let bots
const failures = []
try {
  bots = await plant()
  const jobs = checks.flatMap((one) =>
    Object.keys(sizes)
      .filter((size) => (!one.size || one.size === size) && (!process.env.RGOS_TEST_SIZE || process.env.RGOS_TEST_SIZE === size))
      .filter(() => !only || only.test(one.name))
      .map((size) => ({ ...one, size })),
  )
  assert(jobs.length, 'No check matches')
  let next = 0
  await Promise.all(
    [0, 1, 2].map(async () => {
      while (next < jobs.length) {
        const { name, size, run, workers, prepare } = jobs[next++]
        try {
          await visit(size, run, { workers, prepare })
          console.log('ok    ' + size + ' · ' + name)
        } catch (error) {
          failures.push(size + ' · ' + name)
          const line = /brand-smoke\.mjs:(\d+)/g
          const lines = [...(error.stack ?? '').matchAll(line)].map((match) => match[1])
          console.log('FAIL  ' + size + ' · ' + name + ' (line ' + [...new Set(lines)].join(' < ') + ')' + (error.picture ? ' ' + error.picture : ''))
          console.log(clean(error.message).split('\n').filter((text) => text.trim()).slice(0, 7).map((text) => '        ' + text).join('\n'))
        }
      }
    }),
  )
  console.log(failures.length ? failures.length + ' of ' + jobs.length + ' failed' : 'PASS branded app: ' + jobs.length + ' checks at Mac and phone size')
} finally {
  await browser.close()
  rmSync(root, { recursive: true, force: true })
}
process.exit(failures.length ? 1 : 0)
