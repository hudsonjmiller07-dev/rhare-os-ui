// Replay a saved pre-upgrade conversation, then interleave two updates and
// follow-ups on the same request. No external accounts or agents are used.
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { chromium, expect, webkit } from '@playwright/test'
import { createApp } from '../../rgos/server/http.mjs'
import { PROVIDERS } from '../../rgos/server/providers.mjs'

const id = () => crypto.randomUUID()
const bot = { id: id(), name: 'Sam', appearance: { version: id(), shape: 'Circle', letters: 'S', color: '#096e66' }, instructions: '', order: PROVIDERS }
const now = Date.now() - 60000
const thread = { id: id(), title: bot.name, botIds: [bot.id], group: false, updatedAt: now }
const data = {
  threads: [thread], bots: [bot], runs: [], messages: [],
  providers: Object.fromEntries(PROVIDERS.map((key) => [key, { ready: true }])),
}
function send(text, offset, status) {
  const runId = id()
  const base = { runId, createdAt: now + offset, threadId: thread.id, provider: null }
  data.runs.push({ ...base, id: runId, status })
  const answer = { ...base, id: id(), botId: bot.id, status, text: '' }
  data.messages.push({ ...base, id: id(), text, botId: null, status: 'done' }, answer)
  return answer
}
const old = send('Earlier request', 0, 'done')
Object.assign(old, {
  text: 'Earlier answer', updates: ['Earlier update'], updateTimes: [null], answeredAt: now + 4,
  actions: [{ tool: 'read', kind: 'read', summary: 'Checked a file', ok: false }],
  actionTotals: { count: 13, failed: 1 },
})
const active = send('Check both', 10, 'working')
active.updates = ['Checking']
active.updateTimes = [now + 12]
const listeners = new Set()
const server = createApp({
  runtime: { snapshot: async () => structuredClone(data) },
  push: { publicKey: null },
  subscribe: (fn) => (listeners.add(fn), () => listeners.delete(fn)),
  dist: process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url)),
})
let browser
try {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  browser = await (process.env.RGOS_WEBKIT === '1' ? webkit : chromium).launch()
  const pages = []
  for (const width of [1100, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 844 }, serviceWorkers: 'block' })
    page.setDefaultTimeout(5000)
    await page.route('**/*', (route) =>
      new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
    await page.goto(origin + '/n/' + thread.id)
    pages.push(page)
  }
  const lines = ['Earlier request', 'Earlier update', 'Earlier answer', 'Check both', 'Checking']
  async function check(typing = true) {
    for (const fn of listeners) fn()
    for (const page of pages) {
      const chat = page.locator('.transcript')
      await expect.poll(() => chat.locator('article').evaluateAll((nodes) =>
        nodes.map((el) => el.matches('.is-typing') ? 'typing' : el.querySelector('.msg')?.textContent),
      )).toEqual(typing ? [...lines, 'typing'] : lines)
      // Rhare keeps one inline control only for a single foreground task.
      await expect(page.getByRole('button', { name: 'Current tasks', exact: true })).toHaveCount(data.runs.filter(r => r.status === 'working').length === 1 ? 1 : 0)
      if (typing) await expect(chat.locator('.at-work .avatar')).toHaveText('S')
      await expect(chat.locator('.action-trail')).toHaveCount(0)
      await expect(chat).not.toContainText('Did 13 things')
      await expect(chat.locator('.turn:last-child .task-words')).toHaveCount(typing ? 1 : 0)
      await expect(chat.locator('.at-work-dots')).toHaveCount(0)
    }
  }
  await check()
  const next = send('Include Monday', 15, 'working')
  next.queued = true
  lines.push('Include Monday')
  await check()
  active.updates.push('Found both')
  active.updateTimes.push(now + 16)
  lines.push('Found both')
  await check()
  const last = send('And Friday', 17, 'working')
  last.queued = true
  lines.push('And Friday')
  await check()
  for (const page of pages) {
    if (process.env.RGOS_SCREENSHOTS) await page.screenshot({
      path: process.env.RGOS_SCREENSHOTS + '/progress-' + page.viewportSize().width + '.png',
    })
  }
  for (const [i, message] of [active, next, last].entries()) {
    Object.assign(message, { status: 'done', text: 'Result ' + i, answeredAt: now + 20 + i })
    delete message.queued
    if (i < 2) delete [next, last][i].queued
    data.runs.find((run) => run.id === message.runId).status = 'done'
    lines.push(message.text)
    await check(i < 2)
  }
  for (const page of pages) await page.reload()
  await check(false)
  // RGOS stores both halves of the handoff in the recipient's direct
  // chat. Reveal them only when opening the exchange, from either bot.
  const peer = { ...bot, id: id(), name: 'Eva', appearance: { version: id(), shape: 'Circle', letters: 'E', color: '#5855ba' } }
  const other = { ...thread, id: id(), botIds: [peer.id], title: peer.name }
  data.bots.push(peer)
  data.threads.push(other)
  const answer = send('Ask Eva to check', 30, 'done')
  Object.assign(answer, { text: 'Confirmed by @Eva.', answeredAt: now + 35 })
  const shared = { runId: answer.runId, threadId: other.id, status: 'done', provider: null }
  data.messages.push(
    { ...shared, id: id(), botId: bot.id, handoffTo: peer.id, text: '@Eva Check the draft', createdAt: now + 31 },
    { ...shared, id: id(), botId: peer.id, handoffFrom: bot.id, text: 'Draft verified', createdAt: now + 32 },
  )
  for (const fn of listeners) fn()
  for (const page of pages) {
    const chat = page.locator('[role="log"][aria-label="Messages"]')
    const line = chat.locator('.bot-line')
    const exchange = page.getByRole('dialog', { name: 'Exchange between Sam and Eva' })
    async function verifyExchange(name, label) {
      await expect(line).toContainText(label)
      await expect(chat).not.toContainText('Check the draft')
      await expect(chat).not.toContainText('Draft verified')
      await line.getByRole('button', { name: 'Open exchange with ' + name }).click()
      await expect(exchange.locator('.msg')).toHaveText(['Check the draft', 'Draft verified'])
      if (process.env.RGOS_SCREENSHOTS) await page.screenshot({
        path: process.env.RGOS_SCREENSHOTS + '/exchange-' + name + '-' + page.viewportSize().width + '.png',
      })
      await exchange.getByRole('button', { name: 'Close chat' }).click()
      await expect(exchange).toHaveCount(0)
    }
    await verifyExchange('Eva', 'Messaged')
    await chat.getByRole('button', { name: 'Open chat with Eva', exact: true }).last().click()
    await expect(page).toHaveURL(origin + '/n/' + other.id)
    await verifyExchange('Sam', 'Message from')
    await page.reload()
    await expect(line).toContainText('Message from')
  }
  console.log('PASS old and new reply order, private exchanges in both chats, agent mentions and reload.')
} finally {
  await browser?.close()
  server.closeAllConnections()
  server.close()
}
