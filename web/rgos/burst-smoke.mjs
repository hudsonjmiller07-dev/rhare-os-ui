// Exercise rapid follow-ups through the real chat, HTTP actions, turn store
// and event stream. Only the model and its next tool step are held here.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { chromium, expect, webkit } from '@playwright/test'
import { createApp } from '../../rgos/server/http.mjs'
import { createRuntime } from '../../rgos/server/runtime.mjs'
import { createAgents } from '../../rgos/server/agents.mjs'

const listeners = new Set()
const calls = []
// Two bots can begin before either calls its model.
const turns = new WeakMap()
const runtime = createRuntime({
  path: ':memory:',
  memoryOptions: { env: {} },
  availability: async () => ({ claude: { ready: true } }),
  agentTurns: true,
  makeAgents(deps) {
    const real = createAgents(deps)
    return {
      ...real,
      begin(args) {
        turns.set(args.controller.signal, { job: args.job, steer: deps.steer })
        return real.begin(args)
      },
    }
  },
  onChange: () => listeners.forEach((fn) => fn({ type: 'run' })),
  runWithFallback: (order, _, hooks) => {
    hooks.onStart?.(order[0])
    const gate = Promise.withResolvers()
    hooks.signal.addEventListener('abort', () => gate.reject(Error('stopped')))
    const turn = turns.get(hooks.signal)
    assert.ok(turn, 'A provider call must belong to its own agent turn')
    calls.push({ ...turn, finish: (text) => gate.resolve({ text, provider: order[0], attempts: [] }) })
    return gate.promise
  },
})
const server = createApp({
  runtime,
  subscribe(fn) {
    listeners.add(fn)
    return () => listeners.delete(fn)
  },
  push: { publicKey: null },
  dist: process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url)),
})
let browser
try {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  browser = await (process.env.RGOS_WEBKIT === '1' ? webkit : chromium).launch()
  const make = (name) => runtime.action({ type: 'createBot', name, order: ['claude'] })
  for (const [count, phone, group, everyone] of [
    [2, false, false], [3, true, false], [5, false, true], [5, true, true], [4, true, true, true],
  ]) {
    const name = 'Mira' + count + (phone ? 'P' : 'M')
    const bot = await make(name)
    const botIds = group ? [bot.botId, (await make('Theo' + name)).botId] : [bot.botId]
    const recipients = everyone ? botIds : [bot.botId]
    const { threadId } = group
      ? await runtime.action({ type: 'createGroup', title: 'Studio ' + name, botIds })
      : bot
    const page = await browser.newPage({
      viewport: { width: phone ? 390 : 1100, height: 844 }, isMobile: phone, hasTouch: phone, serviceWorkers: 'block',
    })
    page.setDefaultTimeout(9000)
    await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
    await page.goto(origin + '/n/' + threadId)
    const field = page.locator('.composer textarea')
    const log = page.getByRole('log')
    const mine = log.locator('article.mine')
    await field.waitFor()
    await page.locator('.chat').evaluate((el) => {
      window.queueSeen = false
      const check = () => { if (/\bqueued\b/i.test(el.innerText)) window.queueSeen = true }
      new MutationObserver(check).observe(el, { childList: true, subtree: true, characterData: true })
    })
    const send = async (text, n) => {
      await field.fill(text)
      const button = page.getByRole('button', { name: 'Send', exact: true })
      if (phone) await button.tap()
      else await button.click()
      await expect(mine).toHaveCount(n)
      await expect(mine.last()).toContainText(text.replace(/^@/, ''))
    }
    const first = (everyone ? '@everyone ' : group ? '@' + name + ' ' : '') + 'Draft an itinerary for Friday'
    const before = calls.length
    await send(first, 1)
    await expect.poll(() => calls.length).toBe(before + recipients.length)
    const active = calls.slice(before)
    assert.deepEqual(new Set(active.map(({ job }) => job.botId)), new Set(recipients))
    const changes = ['Use Monday instead', 'Also include Tuesday', 'Stop the Friday part', 'Add a lunch break', 'Make it brief'].slice(0, count)
      .map(text => everyone ? '@everyone ' + text : text)
    const start = Date.now()
    for (const [i, text] of changes.entries()) await send(text, i + 2)
    const status = log.locator('.steer-status [role=status]')
    await expect(status).toHaveText(changes.map(() => /will see this at its next step/))
    await expect(log.locator('.is-typing')).toHaveCount(recipients.length)
    for (const [index, { job, steer }] of active.entries()) {
      const waiting = steer.waiting(job)
      assert.deepEqual(waiting.map(m => m.text), changes)
      for (const m of waiting) assert.ok(steer.take(job, m.id))
      assert.deepEqual(steer.waiting(job), [])
      if (index + 1 < active.length) {
        // A shared message is only seen when both bots have picked it up.
        const { messages } = await runtime.snapshot()
        assert.deepEqual(messages.filter(m => m.threadId === threadId && m.steer === 'waiting').map(m => m.text), changes)
      }
    }
    await expect(status).toHaveText(changes.map(() => 'Seen while working'))
    const elapsed = Date.now() - start
    const answers = ['Revised schedule ' + name, 'Lunch is set for noon.'].slice(0, active.length)
    for (const [index, { finish }] of active.entries()) {
      finish(answers[index])
      await expect(log).toContainText(answers[index])
    }
    await expect(log.locator('.is-typing')).toHaveCount(0)
    await expect(mine).toHaveCount(count + 1)
    assert.equal(await page.evaluate(() => window.queueSeen), false)
    const rows = (await runtime.snapshot()).messages.filter(m => m.threadId === threadId)
    assert.deepEqual(rows.filter(m => !m.botId).map(m => m.text), [first, ...changes])
    assert.deepEqual(rows.filter(m => m.botId).map(m => m.text).sort(), [...answers].sort())
    assert.equal(calls.length, before + recipients.length)
    await page.close()
    console.log('pass', count, phone ? 'phone' : 'Mac', everyone ? '@everyone' : group ? 'group' : 'direct', elapsed, 'ms through acknowledgement')
  }
} finally {
  await browser?.close()
  server.closeAllConnections()
  server.close()
  runtime.close()
}
