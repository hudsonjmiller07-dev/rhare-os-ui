// Disposable event-stream host and isolated profiles. No notifications, native
// clients or private messages. IDs are random even in these fixtures.
import { chromium, expect, webkit } from '@playwright/test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createApp } from '../../rgos/server/http.mjs'
import { PROVIDERS } from '../../rgos/server/providers.mjs'
import { createRuntime } from '../../rgos/server/runtime.mjs'

const key = 'rgos.unread.v1'
const bots = ['Alpha', 'Beta', 'Gamma', 'Delta'].map((label) => ({
  id: crypto.randomUUID(),
  name: 'Private ' + label,
  instructions: '',
  order: PROVIDERS,
}))
const threads = bots.map((b) => ({
  id: crypto.randomUUID(),
  title: b.name,
  botIds: [b.id],
  group: false,
  updatedAt: Date.now(),
}))
const [a, b, c, d] = threads
const data = {
  threads,
  bots,
  runs: [],
  messages: [],
  providers: Object.fromEntries(PROVIDERS.map((id) => [id, { ready: false, reason: 'Offline' }])),
}
const listeners = new Set()
let real
const server = createApp({
  runtime: { snapshot: async (cursor) => (real ? real.snapshot(cursor) : data) },
  push: { publicKey: null },
  dist: process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url)),
  subscribe(listener) {
    listeners.add(listener)
    return () => listeners.delete(listener)
  },
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
const wk = process.env.RGOS_WEBKIT === '1'
const button = (page, name) => page.getByRole('button', { name, exact: true })
const chat = (page, thread) => button(page, thread.title)
const launcher = (page) => button(page, 'Current tasks')
const picker = (page) => page.getByRole('dialog', { name: 'Current tasks', exact: true })
async function jump(page, label, target) {
  await button(picker(page), label).click()
  await expect(picker(page)).toHaveCount(0)
  await expect(page).toHaveURL(origin + '/n/' + target.threadId + '#m-' + target.id)
  await expect(page.locator('article[aria-current="location"]')).toBeInViewport()
}
async function showRoster(page) {
  if (page.viewportSize().width === 320) await button(page, 'Conversations').click()
}
const dot = (page, thread) => chat(page, thread).locator('.dot')
const expectDots = async (page, threads) => {
  await expect(page.locator('.rail-list .chat-link .dot')).toHaveCount(threads.length)
  for (const thread of threads) {
    await expect(dot(page, thread)).toBeVisible()
    await expect(chat(page, thread)).toHaveAccessibleDescription(/Unread/)
  }
}
function task(thread, status, onlyFile = false) {
  const base = { threadId: thread.id, createdAt: Date.now() }
  const run = { ...base, id: crypto.randomUUID(), status }
  data.runs.push(run)
  data.messages.push({
    ...base,
    id: crypto.randomUUID(),
    botId: null,
    text: onlyFile ? '' : 'Private request',
    runId: run.id,
    status: 'done',
    ...(onlyFile
      ? {
          attachments: [
            {
              id: crypto.randomUUID(),
              name: 'Private attachment.txt',
              size: 4,
              type: 'application/octet-stream',
            },
          ],
        }
      : {}),
  })
  const result = {
    ...base,
    id: crypto.randomUUID(),
    botId: thread.botIds[0],
    runId: run.id,
    status,
    text: 'Private outcome',
  }
  if (!onlyFile) data.messages.push(result)
  return (next) => {
    run.status = next
    result.status = next
  }
}
const stored = async (page) => page.evaluate((key) => JSON.parse(localStorage.getItem(key)), key)
async function tick(...pages) {
  await expect.poll(() => listeners.size).toBe(pages.length)
  const pending = pages.map((page) => page.waitForResponse((r) => new URL(r.url()).pathname === '/api/state'))
  for (const update of listeners) update()
  await Promise.all(pending)
  await Promise.all(
    pages.map((p) =>
      p.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))),
    ),
  )
}
const open = async (page, thread) => {
  await page.goto(origin + (thread ? '/n/' + thread.id : '/'))
  if (thread) await expect(page.locator('.who strong')).toHaveText(thread.title)
  else await expect(chat(page, a)).toBeVisible()
}
const visible = (page, show) =>
  page.evaluate((show) => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: !show })
    document.dispatchEvent(new Event('visibilitychange'))
  }, show)
const shot = async (page, name) => {
  if (process.env.RGOS_SCREENSHOTS)
    await page.screenshot({
      animations: 'disabled',
      path: join(process.env.RGOS_SCREENSHOTS, 'unread-' + (wk ? 'wk-' : '') + name + '.png'),
    })
}
let browser
const errors = []
async function profile(mobile = false) {
  const context = await browser.newContext({
    viewport: mobile ? { width: 320, height: 670 } : { width: 1280, height: 820 },
    isMobile: mobile,
    hasTouch: mobile,
    serviceWorkers: 'block',
  })
  context.on('page', (page) => {
    page.setDefaultTimeout(7000)
    page.on('pageerror', (e) => errors.push(e.message))
  })
  await context.route('**/*', (route) => {
    const req = route.request()
    // Drafts are kept by default. Their key request carries no text or files.
    if (req.url() === origin + '/api/draft-recovery' && req.postData() === '{"action":"unlock"}')
      return route.continue()
    if (new URL(req.url()).origin !== origin || req.method() !== 'GET') {
      errors.push('Unexpected external request or write')
      return route.abort()
    }
    return route.continue()
  })
  await context.addInitScript(() => {
    if (window.Notification)
      window.Notification.requestPermission = () => {
        throw Error('Unexpected notification prompt')
      }
  })
  return context
}

// Exercise actual owner and delegate rows, including the extra pause marker
// removed from the originating chat when the run resumes.
async function delegatedPauses() {
  const helpers = []
  const resume = Promise.withResolvers()
  let blocked = true
  real = createRuntime({
    path: ':memory:',
    memoryOptions: { env: {} },
    availability: async () => data.providers,
    runWithFallback: async ([provider], prompt) => {
      if (prompt.endsWith('Current task: Delegate.') && !prompt.includes('Return the final answer now'))
        return {
          provider,
          text: JSON.stringify({
            text: 'Split work',
            groupTitle: 'Review group',
            handoffs: helpers.map((botId) => ({ botId, task: 'Check.' })),
          }),
        }
      if (prompt.endsWith('Current task: Check.')) {
        if (blocked) throw Object.assign(Error(), { code: 'quota' })
        await resume.promise
      }
      return { provider, text: 'Fresh answer' }
    },
  })
  const bot = (name) => real.action({ type: 'createBot', name, order: ['claude'] })
  const lead = await bot('Lead')
  helpers.push((await bot('First')).botId, (await bot('Second')).botId)
  const send = async (threadId, text, status = 'done') => {
    const { runId } = await real.action({ type: 'send', threadId, text, requestId: crypto.randomUUID() })
    await expect.poll(() => real.taskDetails(runId).status).toBe(status)
    return runId
  }
  const delegated = await send(lead.threadId, 'Delegate.', 'paused')
  const { threads, messages } = await real.snapshot()
  assert(!threads.some((t) => t.group))
  const markers = messages.filter((m) => m.threadId === lead.threadId && m.status === 'paused')
  const original = messages.find((m) => m.runId === delegated && !m.botId)
  assert.equal(markers.length, 2)
  assert.equal(original.text, 'Delegate.')
  const other = await send(lead.threadId, 'Check.', 'paused')
  assert.deepEqual(real.taskDetails(other).stages[0].attempts, [])
  // Reopening the route for new work must preserve both older pause markers.
  real.releaseAllowance('claude', (await real.snapshot()).providers.claude.quotaHold.since)
  await send(lead.threadId, 'New request.')
  const contexts = [await profile(), await profile(true)]
  const pages = await Promise.all(contexts.map((ctx) => ctx.newPage()))
  for (const p of pages) {
    await p.goto(origin)
    await expect(button(p, 'Lead')).toHaveAccessibleDescription('2 paused tasks')
    await expect(button(p, 'Lead').locator('.paused')).toBeVisible()
    await expect(button(p, 'First').locator('.paused')).toHaveCount(0)
    await button(p, 'Lead').click()
    await expect(launcher(p)).toHaveAccessibleDescription('2 paused')
    await launcher(p).click()
    const panel = picker(p)
    await expect(button(panel, 'Task activity for Delegate.')).toHaveAccessibleDescription(/^2 steps/)
    await jump(p, 'Show paused message for Delegate.', markers[0])
    await launcher(p).click()
    await expect(panel.getByRole('group', { name: 'Paused' }).locator('.ct-row')).toHaveCount(2)
    await expect(button(panel, 'Task activity for Delegate.')).toBeVisible()
    await expect(button(panel, 'Task activity for Check.')).toBeVisible()
  }
  blocked = false
  await real.action({ type: 'resume', runId: delegated })
  await tick(...pages)
  for (const p of pages) {
    // Resume reuses the original helper message without opening another chat.
    const panel = picker(p)
    const waiting = panel.getByRole('group', { name: 'Paused' })
    const active = panel.getByRole('group', { name: 'In progress' })
    await expect(panel.locator('.ct-row')).toHaveCount(2)
    await expect(button(waiting, 'Task activity for Check.')).toBeVisible()
    await expect(button(active, 'Task activity for Delegate.')).toBeVisible()
    await shot(p, p.viewportSize().width === 320 ? 'current-phone' : 'current-desktop')
    await jump(p, 'Show message for Delegate.', markers[0])
    await expect(button(p, 'Stop task')).toHaveCount(0)
    await showRoster(p)
    const lead = button(p, 'Lead')
    await expect(lead).toHaveAccessibleDescription('Working · 1 paused task')
    await expect(lead).toHaveAttribute('title', 'Lead · Working · 1 paused task')
    await expect(lead.locator('.paused')).toHaveCount(0)
    await expect(lead.locator('.busy-ring')).toBeVisible()
    await expect(button(p, 'First').locator('.busy-ring')).toHaveCount(0)
  }
  resume.resolve()
  await expect.poll(() => real.taskDetails(delegated).status).toBe('done')
  await tick(...pages)
  for (const p of pages) {
    await expect(button(p, 'Lead').locator('.paused')).toBeVisible()
    await expect(button(p, 'First').locator('.paused,.busy-ring')).toHaveCount(0)
  }
  await real.action({ type: 'stop', runId: other })
  await tick(...pages)
  for (const p of pages) await expect(button(p, 'Lead').locator('.paused,.busy-ring')).toHaveCount(0)
  for (const ctx of contexts) await ctx.close()
}

try {
  browser = wk ? await webkit.launch({ headless: true }) : await chromium.launch({ headless: true })
  const old = task(c, 'paused')
  const oldestPause = data.messages.at(-1)
  for (let i = 0; i < 600; i++) task(i % 2 ? c : b, 'done')
  task(d, 'error')
  const desktop = await profile()
  const page = await desktop.newPage()
  await open(page, a)
  await expectDots(page, [])
  await expect(chat(page, c).locator('.paused')).toBeVisible()
  await expect(chat(page, c)).toHaveAccessibleDescription('1 paused task')
  await expect.poll(async () => (await stored(page))?.through).toBe(data.runs.at(-1).id)
  // The pause is hundreds of messages outside the mounted chat window.
  await chat(page, c).click()
  await expect(launcher(page)).toHaveAccessibleDescription('1 paused')
  await launcher(page).click()
  await expect(picker(page).locator('.ct-row')).toHaveCount(1)
  await jump(page, 'Show paused message for Private request', oldestPause)
  await chat(page, a).click()
  const live = task(b, 'working')
  await tick(page)
  await expect(chat(page, b).locator('.busy-ring')).toBeVisible()
  await expectDots(page, [])
  live('paused')
  await tick(page)
  await expectDots(page, [b])
  await expect(chat(page, b).locator('.paused')).toBeVisible()
  await chat(page, b).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Pin chat', exact: true }).click()
  await expect(chat(page, b).locator('.pinned')).toBeVisible()
  await shot(page, 'collapsed')
  await button(page, 'Expand sidebar').click()
  await expect(chat(page, b).locator('.rail-text')).toBeVisible()
  const overlap = await chat(page, b).evaluate((el) => {
    const r = el.querySelector('.dot').getBoundingClientRect()
    return [...el.querySelectorAll('.paused,.pinned')].some((el) => {
      const s = el.getBoundingClientRect()
      return r.x < s.right && r.right > s.x && r.y < s.bottom && r.bottom > s.y
    })
  })
  assert(!overlap)
  await page.reload()
  await expectDots(page, [b])
  const other = await desktop.newPage()
  await open(other, a)
  await expectDots(other, [b])
  await visible(other, false)
  await chat(other, b).click()
  await expect(other.locator('.who strong')).toHaveText(b.title)
  await expectDots(other, [b])
  await expectDots(page, [b])
  await visible(other, true)
  await expectDots(page, [])
  await expectDots(other, [])
  await chat(other, a).click()
  await visible(page, true)
  live('working')
  await tick(page, other)
  await expect(chat(page, b).locator('.busy-ring')).toBeVisible()
  live('done')
  task(d, 'error')
  old('done') // resumed outside the most recent 600 runs
  await tick(page, other)
  await expectDots(page, [b, c, d])
  await expectDots(other, [b, c, d])
  await expect(chat(page, d).locator('.failed')).toBeVisible()
  await expect(chat(page, c).locator('.paused')).toHaveCount(0)
  await shot(page, 'expanded')
  await chat(page, b).click()
  await expectDots(other, [c, d])
  await chat(other, c).click()
  await expectDots(page, [d])
  await chat(page, d).click()
  await expectDots(other, [])
  await chat(page, a).click()
  await chat(other, a).click()
  await other.close()
  task(b, 'stopped')
  task(c, 'done', true)
  task(a, 'done')
  await tick(page)
  await expectDots(page, [])
  const end = task(b, 'paused')
  await tick(page)
  await expectDots(page, [b])
  end('stopped')
  await tick(page)
  await expectDots(page, [])
  const nod = task(b, 'paused')
  await tick(page)
  await expectDots(page, [b])
  nod('done') // Another device resumed and the bot only reacted.
  data.runs.at(-1).quiet = true
  data.messages.pop()
  await tick(page)
  await expectDots(page, [])
  const pending = task(c, 'working')
  await tick(page)
  await expect(chat(page, c).locator('.busy-ring')).toBeVisible()
  await page.close()
  pending('error')
  task(b, 'done')
  const returning = await desktop.newPage()
  await open(returning, a)
  await expectDots(returning, [b, c])
  await chat(returning, b).click()
  await chat(returning, c).click()
  await chat(returning, a).click()
  await expectDots(returning, [])
  await button(returning, 'Chat actions for ' + b.title).click()
  await returning.getByRole('menuitem', { name: 'Hide from sidebar' }).click()
  task(b, 'done')
  await tick(returning)
  await expectDots(returning, [])
  await button(returning, 'Hidden chats').click()
  const hidden = returning.getByRole('dialog')
  await expect(button(hidden, b.title)).toHaveAccessibleDescription('Unread')
  await button(hidden, b.title).click()
  await expect(returning.locator('.who strong')).toHaveText(b.title)
  await chat(returning, a).click()
  await button(returning, 'Hidden chats').click()
  await expect(button(hidden, b.title)).toHaveAccessibleDescription('')
  await button(hidden, 'Unhide ' + b.title).click()
  task(c, 'error')
  for (let i = 0; i < 400; i++) task(i % 2 ? b : d, 'done')
  await tick(returning)
  await expectDots(returning, [b, c, d])
  await expect(chat(returning, d).locator('.failed')).toHaveCount(0)
  const state = await stored(returning)
  const ids = new Set(data.runs.map((r) => r.id))
  assert.equal(state.unread.length, 256)
  assert(
    Object.values(state)
      .flat()
      .every((id) => ids.has(id)),
  )
  assert(JSON.stringify(state).length < 31000)
  await chat(returning, b).click()
  await chat(returning, d).click()
  await expectDots(returning, [c])
  await chat(returning, c).click()
  await returning.reload()
  await expect(returning.locator('.who strong')).toHaveText(c.title)
  await expectDots(returning, [])
  await desktop.close()

  const mobile = await profile(true)
  const phone = await mobile.newPage()
  await open(phone)
  await expectDots(phone, [])
  await chat(phone, a).tap()
  task(d, 'error')
  task(c, 'paused')
  task(b, 'done')
  await tick(phone)
  const back = button(phone, 'Conversations')
  await expect(back).toHaveAccessibleDescription('Unread activity in another chat')
  await expect(back.locator('.dot')).toBeVisible()
  await shot(phone, 'back')
  await back.tap()
  await expectDots(phone, [d, c, b])
  await shot(phone, 'mobile')
  for (const thread of [d, c, b]) {
    await chat(phone, thread).tap()
    await expect(phone.locator('.who strong')).toHaveText(thread.title)
    await back.tap()
  }
  await expectDots(phone, [])
  await chat(phone, a).tap()
  await expect(back.locator('.dot')).toHaveCount(0)
  await mobile.close()

  const ephemeral = await profile()
  await ephemeral.addInitScript((key) => {
    const get = Storage.prototype.getItem
    Storage.prototype.getItem = function (k) {
      if (k === key) throw new Error('Storage blocked')
      return get.call(this, k)
    }
  }, key)
  const blocked = await ephemeral.newPage()
  await open(blocked, a)
  await expectDots(blocked, [])
  task(b, 'done')
  await tick(blocked)
  await expectDots(blocked, [b])
  await chat(blocked, b).click()
  await expectDots(blocked, [])
  await ephemeral.close()
  await delegatedPauses()
  assert.deepEqual(errors, [])
  console.log(
    'PASS: ' +
      (wk ? 'WebKit' : 'Chrome') +
      ' unread task changes, visible reads, multiple tabs, offline return, bounded IDs, hidden chats, long-history jumps, private handoffs and phone navigation.',
  )
} finally {
  await browser?.close()
  server.closeAllConnections()
  server.close()
  real?.close()
}
