// Disposable worker and simulated providers. Requests are held, refused or cut
// off on purpose, so every claim here is about what shows before a reply.
import { chromium, expect, webkit } from '@playwright/test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createApp } from '../../rgos/server/http.mjs'
import { pickChatTool } from './check-ui.mjs'
import { PROVIDERS } from '../../rgos/server/providers.mjs'
import { createRuntime } from '../../rgos/server/runtime.mjs'

const directory = mkdtempSync(join(tmpdir(), 'rgos-instant-'))
const listeners = new Set()
let slow = false
const runtime = createRuntime({
  path: join(directory, 'chat.sqlite'),
  memoryOptions: { env: {} },
  availability: async () => Object.fromEntries(PROVIDERS.map((id) => [id, { ready: true, reason: 'x' }])),
  runWithFallback: ([provider]) =>
    slow ? new Promise(() => {}) : Promise.resolve({ provider, text: 'Fixture answer.', attempts: [] }),
  onChange: () => listeners.forEach((fn) => fn()),
})
// Pause inside the HTTP handler, after the request has left the browser.
// A refusal uses the worker's real missing-conversation or missing-run path.
let pending
const calls = []
function hold(type = 'send') {
  assert(!pending)
  const gate = Promise.withResolvers()
  const before = calls.length
  pending = { type, gate }
  return {
    async reached() {
      await expect.poll(() => calls.length).toBeGreaterThan(before)
      assert.equal(calls[before].type, type)
    },
    accept: () => gate.resolve(true),
    refuse: () => gate.resolve(false),
  }
}
const server = createApp({
  runtime: {
    ...runtime,
    async action(payload) {
      calls.push(payload)
      if (pending?.type === payload.type) {
        const { gate } = pending
        pending = undefined
        if (!(await gate.promise)) {
          const missing = payload.type === 'stop' ? { runId: 'missing' } : { threadId: 'missing' }
          return runtime.action({ ...payload, ...missing })
        }
      }
      return runtime.action(payload)
    },
  },
  push: { publicKey: null },
  subscribe(fn) {
    listeners.add(fn)
    return () => listeners.delete(fn)
  },
  dist: process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url)),
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
const wk = process.env.RGOS_WEBKIT === '1'
let browser
try {
  const ada = await runtime.action({ type: 'createBot', name: 'Ada', order: PROVIDERS })
  const bo = await runtime.action({ type: 'createBot', name: 'Bo', order: PROVIDERS })
  browser = await (wk ? webkit : chromium).launch()
  const context = await browser.newContext({ viewport: { width: 1100, height: 760 }, serviceWorkers: 'block' })
  await context.route('**/*', (route) =>
    new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
  )
  context.setDefaultTimeout(6000)
  const errors = [],
    sends = []
  context.on('weberror', (e) => errors.push(e.error().message))
  context.on('request', (r) => {
    if (r.url() === origin + '/api/action' && r.postDataJSON().type === 'send') sends.push(r.postDataJSON())
  })
  const page = await context.newPage()
  await page.goto(origin + '/n/' + ada.threadId)
  const button = (name, root = page) => root.getByRole('button', { name, exact: true })
  const field = page.getByRole('textbox', { name: 'Message', exact: true })
  const mine = page.locator('.transcript article.mine .msg')
  const waiting = page.locator('.transcript .turn[aria-live="off"] article.mine')
  const failed = page.locator('.unsent')
  const error = page.locator('.compose-error')
  const row = (id) => page.locator('#roster-chat-' + id)
  const send = async (text) => {
    await field.fill(text)
    await expect(button('Send')).toBeEnabled()
    await field.press('Enter')
  }
  const shot = async (label) => {
    if (process.env.RGOS_SCREENSHOTS)
      await page.screenshot({ path: join(process.env.RGOS_SCREENSHOTS, 'instant-' + label + '.png') })
  }
  const saved = () =>
    expect(page.locator('.dr-saved[aria-busy="false"]')).toHaveText('Draft saved on this device')
  const stored = async (text) => (await runtime.snapshot()).messages.filter((m) => m.text === text).length
  // Watch every frame. A message and its stand-in must never show together.
  await page.evaluate(() => {
    window.doubled = []
    const look = () => {
      const texts = [...document.querySelectorAll('article.mine .msg')].map((el) => el.textContent)
      for (const [i, text] of texts.entries()) if (texts.indexOf(text) !== i) window.doubled.push(text)
      requestAnimationFrame(look)
    }
    look()
  })

  // While the first POST is unacknowledged, another line can be written
  // but not delivered out of order. Model execution is a separate wait.
  let gate = hold()
  await send('First of two')
  await expect(mine).toHaveText(['First of two'], { timeout: 500 })
  await gate.reached()
  await expect(waiting).toHaveCount(1)
  await expect(field).toHaveValue('')
  await expect(field).toBeEditable()
  await expect(field).toBeFocused()
  await field.fill('Second of two')
  await field.press('Enter')
  await expect(field).toHaveValue('Second of two')
  await expect(button('Send')).toBeDisabled()
  await expect(mine).toHaveText(['First of two'])
  assert.equal(sends.length, 1)
  assert.equal(await stored('First of two'), 0)
  await shot('pending')
  gate.accept()
  await expect(button('Send')).toBeEnabled()
  await expect(waiting).toHaveCount(0)
  assert.equal(await stored('First of two'), 1)
  await field.press('Enter')
  await expect(mine).toHaveText(['First of two', 'Second of two'], { timeout: 500 })
  await expect.poll(() => stored('Second of two')).toBe(1)
  await expect(waiting).toHaveCount(0)
  assert.deepEqual(sends.map((p) => p.text), ['First of two', 'Second of two'])
  await expect(page.locator('.dr-strip')).toHaveCount(0)

  // A real 400 leaves later typing alone and offers the original request again.
  sends.length = 0
  gate = hold()
  await send('Lost on the way')
  await gate.reached()
  await field.fill('Typed afterwards')
  await saved()
  gate.refuse()
  await expect(error).toContainText('Unknown conversation.')
  await expect(failed).toContainText('Not sent')
  assert.equal(await stored('Lost on the way'), 0)
  await shot('refused')
  await button('Send').click()
  await expect(error).toContainText('Your last message was not sent')
  assert.equal(sends.length, 1)
  await expect(field).toHaveValue('Typed afterwards')
  await button('Send again', failed).click()
  await expect(failed).toHaveCount(0)
  await expect.poll(() => stored('Lost on the way')).toBe(1)
  await expect(waiting).toHaveCount(0)
  await expect(field).toHaveValue('Typed afterwards')
  assert.equal(sends.length, 2)
  assert.deepEqual(sends[0], sends[1])
  await field.fill('')

  // With an empty box, the refused draft goes straight back to editing.
  sends.length = 0
  gate = hold()
  await send('Take this back')
  await gate.reached()
  gate.refuse()
  await expect(error).toContainText('Unknown conversation.')
  await expect(field).toHaveValue('Take this back')
  await expect(mine.filter({ hasText: 'Take this back' })).toHaveCount(0)
  await saved()
  await field.press('Enter')
  await expect.poll(() => stored('Take this back')).toBe(1)
  await expect(waiting).toHaveCount(0)
  assert.deepEqual(sends[0], sends[1])

  // The worker accepted the message, but the connection dropped before
  // its reply. A receipt check resolves this without sending it twice.
  gate = hold()
  await page.route('**/api/action', async (route) => {
    const response = await route.fetch()
    assert.equal(response.status(), 200)
    await route.abort()
  }, { times: 1 })
  await send('Reply cut off')
  await gate.reached()
  await field.fill('Next line')
  await saved()
  gate.accept()
  await expect.poll(() => stored('Reply cut off')).toBe(1)
  await expect(waiting).toHaveCount(0)
  await expect(failed).toHaveCount(0)
  await expect(mine.filter({ hasText: 'Reply cut off' })).toHaveCount(1)
  await expect(field).toHaveValue('Next line')
  await expect(button('Send')).toBeEnabled()
  assert.equal(calls.filter((p) => p.text === 'Reply cut off').length, 1)
  await field.fill('')
  await expect(page.locator('.dr-strip')).toHaveCount(0)

  // The failure still belongs to Ada after a visit to another chat.
  gate = hold()
  await send('Sent, then left')
  await gate.reached()
  await row(bo.threadId).click()
  await expect(field).toHaveAttribute('placeholder', 'Message Bo')
  const refusal = page.waitForResponse((r) => r.url() === origin + '/api/action' && r.status() === 400)
  gate.refuse()
  await refusal
  await expect(field).toHaveValue('')
  await expect(error).toHaveCount(0)
  await row(ada.threadId).click()
  await expect(field).toHaveValue('Sent, then left')
  await expect(error).toContainText('Unknown conversation.')
  await saved()
  assert.deepEqual(await page.evaluate(() => window.doubled), [])
  await page.reload()
  await expect(field).toHaveValue('Sent, then left')
  assert.equal(await stored('Sent, then left'), 0)
  await field.press('Enter')
  await expect.poll(() => stored('Sent, then left')).toBe(1)
  await expect(waiting).toHaveCount(0)

  // Reload while a request is held. Reject the abandoned delivery and
  // verify that reopening never submits a recovered draft automatically.
  gate = hold()
  await send('Window closed early')
  await gate.reached()
  await page.reload()
  await expect(field).toHaveValue('Window closed early')
  gate.refuse()
  assert.equal(await stored('Window closed early'), 0)
  assert.equal(calls.filter((p) => p.text === 'Window closed early').length, 1)
  await field.fill('')
  await expect(page.locator('.dr-strip')).toHaveCount(0)

  // Stop is a request. Never say work stopped until the server agrees.
  await expect.poll(async () => (await runtime.snapshot()).runs.some((r) => r.status === 'working')).toBe(false)
  slow = true
  await send('Long task')
  const working = page.locator('article.is-typing')
  await expect(working).toHaveCount(1)
  const state = async () => (await runtime.snapshot()).runs.at(-1).status
  // The working line now appears before the request has arrived.
  await expect.poll(async () => await stored('Long task')).toBe(1)
  gate = hold('stop')
  await field.fill('stop')
  await expect(button('Stop current task')).toBeEnabled()
  await field.press('Enter')
  await gate.reached()
  await expect(working).toHaveCount(1)
  assert.equal(await state(), 'working')
  gate.refuse()
  await expect(error).toContainText('Run is not available.')
  await expect(working).toHaveCount(1)
  await button('Stop task', working).click()
  await expect(working).toHaveCount(0)
  await expect.poll(state).toBe('stopped')

  // The branded Mac opens the editor from Chat tools on the bot name.
  await row(bo.threadId).click()
  await expect(field).toHaveAttribute('placeholder', 'Message Bo')
  await pickChatTool(page, 'Bot settings')
  const editor = page.getByRole('dialog', { name: 'Bot settings', exact: true })
  await editor.getByRole('textbox', { name: 'Bot name' }).fill('Bonnie')
  gate = hold('updateBot')
  await button('Save changes', editor).click()
  await gate.reached()
  assert(!(await runtime.snapshot()).bots.some((bot) => bot.name === 'Bonnie'))
  await expect(row(bo.threadId)).toHaveAttribute('aria-label', /^Bo(, main bot)?$/)
  gate.accept()
  await expect(editor).toHaveCount(0)
  await expect(row(bo.threadId)).toHaveAccessibleName(/^Bonnie(, main bot)?$/)
  assert((await runtime.snapshot()).bots.some((b) => b.name === 'Bonnie'))

  // Press feedback must appear on the first frame in the branded build.
  for (const target of [row(ada.threadId), button('More actions')]) {
    await target.hover()
    await page.mouse.down()
    try {
      const delays = await target.evaluate((el) => getComputedStyle(el).transitionDuration.split(',').map(parseFloat))
      assert(delays.every((seconds) => seconds === 0))
    } finally {
      await page.mouse.move(1, 1)
      await page.mouse.up()
    }
  }
  assert.deepEqual(errors, [])
  console.log('PASS branded instant send, guarded second delivery, refusals, retries, lost reply, chat switch, reload, Stop and rename.')
} finally {
  await browser?.close()
  server.closeAllConnections()
  server.close()
  runtime.close()
  rmSync(directory, { recursive: true, force: true })
}
