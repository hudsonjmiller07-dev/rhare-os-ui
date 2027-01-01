// Settings → Permissions → Watching, on a branded build with a real chat
// store. The watched page is a made-up answer. No browser of the bots, no model.
//   RGOS_TEST_DIST=/path/to/branded/dist node web/rgos/settings-watches-smoke.mjs
// RGOS_TEST_OUTPUT=/folder keeps pictures.
import { chromium, expect } from '@playwright/test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createBotTools } from '../../rgos/server/bot-tools.mjs'
import { createApp } from '../../rgos/server/http.mjs'
import { createRuntime } from '../../rgos/server/runtime.mjs'
import { loadTools } from '../../rgos/server/tools/core.mjs'

const dist = process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url))
const output = process.env.RGOS_TEST_OUTPUT
if (output) mkdirSync(output, { recursive: true })
const root = mkdtempSync(join(tmpdir(), 'rgos-watches-'))
const browser = await chromium.launch({ channel: 'chrome' })
const { tools } = await loadTools()

async function visit(name, size) {
  const directory = join(root, name)
  mkdirSync(directory)
  const listeners = new Set()
  const changed = () => listeners.forEach((fn) => fn())
  const page$ = async () => new Response('<title>Mugs</title><h1>Blue mug</h1><p>Price $12.00</p>', { headers: { 'Content-Type': 'text/html' } })
  const botTools = createBotTools({ directory, tools, fetch: page$, onChange: changed })
  const asks = [
    ['Mug price at a shop with a rather long name for one row', 60, 'https://shop.example.com/mug'],
    ['Stock of the green bowl', 1440, 'https://bowls.example.com/green'],
  ]
  const runtime = createRuntime({
    path: join(directory, 'chat.sqlite'), memoryOptions: { env: {} }, botTools, onChange: changed,
    availability: async () => ({ claude: { ready: true } }),
    async runWithFallback([provider], prompt, hooks) {
      hooks.onStart(provider)
      for (const [title, minutes, url] of asks) await hooks.tools.call('watch_page', { title, minutes, url, prompt: 'Tell me.', field: 'text' })
      return { provider, attempts: [], text: 'Waiting for your OK.' }
    },
  })
  const server = createApp({ runtime, push: { publicKey: null }, dist, subscribe: (fn) => (listeners.add(fn), () => listeners.delete(fn)) })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const context = await browser.newContext({ ...size, serviceWorkers: 'block' })
  try {
    const { threadId } = await runtime.action({ type: 'createBot', name: 'River', order: ['claude'] })
    await runtime.action({ type: 'send', threadId, requestId: crypto.randomUUID(), text: 'Watch these two pages' })
    const watches = async () => (await runtime.snapshot()).watches
    for (let left = asks.length; left; left--) {
      await expect.poll(() => botTools.waiting(threadId).length, { timeout: 30_000 }).toBeGreaterThan(0)
      const [{ id }] = botTools.waiting(threadId)
      await runtime.action({ type: 'answerApproval', approvalId: id, threadId, answer: 'once' })
      await expect.poll(async () => (await watches()).length, { timeout: 30_000 }).toBe(asks.length - left + 1)
    }
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.goto('http://127.0.0.1:' + server.address().port + '/n/' + threadId)
    const settings = page.getByRole('dialog').first()
    if (size.isMobile) {
      await page.locator('main').getByRole('button').first().tap()
      await page.getByRole('button', { name: 'You, settings' }).tap()
    } else {
      await page.getByRole('button', { name: 'You, profile menu' }).click()
      await page.getByRole('menuitem', { name: /^Settings/ }).click()
    }
    await settings.getByRole('navigation', { name: 'Settings', exact: true }).getByRole('button', { name: /^Permissions/ }).click()
    const list = settings.locator('[data-setting="Watching"]')
    await list.scrollIntoViewIfNeeded()
    await expect(list).toContainText('River · Every hour · Next')
    await expect(list).toContainText('Every day')
    await list.getByRole('button', { name: 'Pause ' + asks[0][0] }).click()
    await expect(list).toContainText('River · Paused')
    assert.deepEqual((await watches()).map((one) => one.paused), [true, false])
    if (output) await page.screenshot({ path: join(output, 'watches-' + name + '.png') })
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
    for (const row of await list.locator('.rp-row').all()) assert(await row.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
    await list.getByRole('button', { name: 'Resume ' + asks[0][0] }).click()
    await expect(list.getByRole('button', { name: 'Pause ' + asks[0][0] })).toBeEnabled()
    await list.getByRole('button', { name: 'Remove ' + asks[0][0] }).click()
    await expect(list.getByText(asks[0][0])).toHaveCount(0)
    await expect(list.getByRole('heading')).toBeFocused()
    await list.getByRole('button', { name: 'Remove ' + asks[1][0] }).click()
    await expect(list).toHaveCount(0)
    assert.deepEqual(await watches(), [])
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
    server.closeAllConnections()
    server.close()
    runtime.close()
    botTools.close()
  }
}
try {
  for (const [name, size] of Object.entries({
    mac: { viewport: { width: 1200, height: 860 }, colorScheme: 'dark' },
    phone: { viewport: { width: 390, height: 780 }, isMobile: true, hasTouch: true, colorScheme: 'light' },
  })) {
    await visit(name, size)
    console.log('ok ' + name)
  }
} finally {
  await browser.close()
  rmSync(root, { recursive: true, force: true })
}
