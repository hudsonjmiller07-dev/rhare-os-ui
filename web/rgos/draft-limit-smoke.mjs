// Storage pressure in a real browser using only synthetic private chats.
import { fileURLToPath } from 'node:url'
import { chromium, expect, webkit } from '@playwright/test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createApp } from '../../rgos/server/http.mjs'
import { createRuntime } from '../../rgos/server/runtime.mjs'
import { PROVIDERS } from '../../rgos/server/providers.mjs'
const wk = process.env.RGOS_WEBKIT === '1'
const runtime = createRuntime({
  path: ':memory:',
  memoryOptions: { env: {} },
  availability: async () => Object.fromEntries(PROVIDERS.map((p) => [p, { ready: true }])),
  runWithFallback: async ([provider]) => ({ provider, text: 'Fixture answer.', attempts: [] }),
})
const server = createApp({
  runtime,
  push: { publicKey: null },
  subscribe: () => () => {},
  dist: process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url)),
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const host = 'http://127.0.0.1:' + server.address().port
let browser
try {
  const chats = []
  for (let i = 1; i <= 41; i++)
    chats.push((await runtime.action({ type: 'createBot', name: 'Team ' + i, order: PROVIDERS })).threadId)
  browser = await (wk ? webkit.launch() : chromium.launch({ headless: true }))
  const problems = [],
    payloads = []
  const launch = async (setup) => {
    const tab = await browser.newPage({ viewport: { width: 1280, height: 812 }, serviceWorkers: 'block' })
    tab.setDefaultTimeout(7000)
    tab.on('pageerror', (e) => problems.push(e.message))
    await tab.route('**/*', async (r) => {
      const req = r.request()
      if (req.method() === 'POST') payloads.push(new URL(req.url()).pathname)
      if (new URL(req.url()).origin !== host) return r.abort()
      return r.continue()
    })
    if (setup) await tab.addInitScript(setup)
    return tab
  }
  const page = await launch()
  const text = page.getByRole('textbox', { name: 'Message', exact: true })
  const button = (name, base = page) => base.getByRole('button', { name, exact: true })
  const runs = async () => (await runtime.snapshot()).runs.length
  const open = async (i, value = '') => {
    await page.goto(host + '/n/' + chats[i])
    await expect(text).toHaveValue(value)
  }
  // Drafts are kept from the first launch. Nobody has to switch them on.
  await open(0)
  await button('Settings').first().click()
  await expect(page.getByRole('switch', { name: 'Keep drafts on this device' })).toBeChecked()
  await expect(page.getByText('0 of 40 drafts')).toBeVisible()
  await page.keyboard.press('Escape')
  for (let i = 0; i < 40; i++) {
    if (i > 0) {
      await button('Team ' + (i + 1), page.locator('.roster')).click()
      await expect(text).toHaveAttribute('placeholder', 'Message Team ' + (i + 1))
    }
    await text.fill('Private note ' + i)
    await expect(text).toHaveValue('Private note ' + i)
    await expect(page.getByText('Draft saved on this device', { exact: true })).toBeVisible()
  }
  assert(payloads.every((p) => p === '/api/draft-recovery'))
  assert.equal(await runs(), 0)
  // Full storage is reported and evicts nothing. It never holds a message back.
  await open(40)
  await text.fill('Sent at capacity')
  await expect(page.locator('.dr-strip')).toContainText('storage is full')
  await button('Send').click()
  await expect(text).toHaveValue('')
  await expect(page.getByRole('article').filter({ hasText: 'Sent at capacity' })).toHaveCount(1)
  await expect(page.locator('.compose-error')).toHaveCount(0)
  await expect.poll(runs).toBe(1)
  await text.fill('At capacity')
  await expect(page.getByText(/storage is full/)).toHaveCount(1)
  await expect(text).toHaveValue('At capacity')
  await button('Settings').first().click()
  await expect(page.getByText('40 of 40 drafts')).toBeVisible()
  await page.keyboard.press('Escape')
  // After the reload above, an older chat opens with its text in place.
  await button('Team 1', page.locator('.roster')).click()
  await expect(text).toHaveValue('Private note 0')
  await expect(page.locator('.dr-open')).toHaveCount(0)
  await text.fill('')
  await expect(page.locator('.dr-strip')).toHaveCount(0, { timeout: 3500 })
  await button('Team 41', page.locator('.roster')).click()
  await expect(text).toHaveValue('At capacity')
  await expect(page.getByText('Draft saved on this device', { exact: true })).toBeVisible()
  await expect(page.locator('.compose-error')).toHaveCount(0)
  await open(40, 'At capacity')
  await page.close()
  // A browser that cannot store drafts keeps them in the tab. Typing, moving
  // between chats and sending all work, and nothing claims to be saved.
  const blocked = {
    'no IndexedDB': () => Object.defineProperty(window, 'indexedDB', { value: undefined }),
    'no Web Crypto': () => Object.defineProperty(crypto, 'subtle', { value: undefined }),
    'a private window': () => {
      IDBFactory.prototype.open = () => {
        const attempt = {}
        setTimeout(() => attempt.onerror?.(new Event('error')))
        return attempt
      }
    },
    // The slowest case. Send waits a few seconds at most, never for good.
    'a store that never answers': () => {
      IDBFactory.prototype.open = () => ({})
    },
  }
  let sent = 1
  for (const [name, setup] of Object.entries(blocked)) {
    const tab = await launch(setup)
    const field = tab.getByRole('textbox', { name: 'Message', exact: true })
    const note = 'Sent with ' + name
    await tab.goto(host + '/n/' + chats[40])
    await field.fill(note)
    if (name.includes('never')) {
      await expect(tab.getByText('Opening drafts…')).toBeVisible()
      await expect(button('Send', tab)).toBeDisabled()
    }
    await expect(tab.locator('.dr-strip')).toHaveText('Draft not saved. It stays while this tab is open.', {
      timeout: 15000,
    })
    await button('Team 2', tab.locator('.roster')).click()
    await expect(field).toHaveValue('')
    await button('Team 41', tab.locator('.roster')).click()
    await expect(field).toHaveValue(note)
    await button('Settings', tab).first().click()
    await expect(tab.getByText('Drafts stay in this tab only')).toBeVisible()
    await tab.keyboard.press('Escape')
    await expect(button('Send', tab)).toBeEnabled()
    await button('Send', tab).click()
    await expect(field).toHaveValue('')
    await expect(tab.getByRole('article').filter({ hasText: note })).toHaveCount(1)
    await expect(tab.locator('.compose-error')).toHaveCount(0)
    await expect.poll(runs).toBe(++sent)
    await tab.close()
  }
  assert.deepEqual(problems, [])
  console.log(
    'PASS',
    wk ? 'WebKit' : 'Chrome',
    'on by default, 40 private copies, 41st sent without eviction, older chat back in place and cleared, retry saved and back after reload, no IndexedDB, no Web Crypto, a private window and a stuck store all send.',
  )
} finally {
  await browser?.close()
  server.closeAllConnections()
  server.close()
  runtime.close()
}
