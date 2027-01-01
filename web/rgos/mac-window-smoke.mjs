import { chromium, webkit, expect } from '@playwright/test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { createRuntime } from '../../rgos/server/runtime.mjs'
import { createApp } from '../../rgos/server/http.mjs'

const wk = process.env.RGOS_WEBKIT === '1'
const runtime = createRuntime({
  path: ':memory:',
  memoryOptions: { env: {} },
  availability: async () => ({ claude: { ready: true } }),
  runWithFallback: async () => ({ provider: 'claude', text: 'Sample answer' }),
})
const server = createApp({
  runtime,
  macAlerts: true,
  subscribe: () => () => {},
  push: { publicKey: null },
  dist: process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url)),
})
let browser
try {
  const create = (name) => runtime.action({ type: 'createBot', name, order: ['claude'] })
  const { threadId: first } = await create('Atlas')
  const { threadId: second } = await create('Beryl')
  await runtime.action({ type: 'send', threadId: second, text: 'Test', requestId: 'fixture-1' })
  await expect.poll(async () => (await runtime.snapshot()).runs[0]?.status).toBe('done')
  const { id: reply } = (await runtime.snapshot()).messages.at(-1)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  const home = origin + '/n/' + first
  const destination = origin + '/n/' + second + '#m-' + reply
  browser = await (wk ? webkit : chromium).launch({ headless: true })
  const page = await browser.newPage({ reducedMotion: 'reduce', serviceWorkers: 'block' })
  page.setDefaultTimeout(6000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  let access = 'local'
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url())
    if (url.origin !== origin || url.pathname === '/api/action') {
      errors.push('Unexpected external request or action')
      return route.abort()
    }
    if (url.pathname === '/api/state') {
      if (access === 'expired') return route.fulfill({ status: 401, json: {} })
      if (access === 'remote') {
        const response = await route.fetch()
        return route.fulfill({ response, json: { ...(await response.json()), remote: true } })
      }
    }
    return route.continue()
  })
  const ready = () => page.evaluate(() => window.__rgosChatReady)
  const open = (detail) =>
    page.evaluate((detail) => window.dispatchEvent(new CustomEvent('rgos:open-chat', { detail })), detail)
  const draft = page.getByRole('textbox', { name: 'Message', exact: true })
  const button = (name) => page.getByRole('button', { name, exact: true })
  await page.goto(home)
  await expect.poll(ready).toBe(true)
  await draft.fill('Unsent in Atlas')
  await open(null)
  await open({ threadId: second + '/bad' })
  await open({ threadId: second, messageId: 9 })
  await open({ threadId: first, messageId: reply })
  const refreshed = page.waitForResponse((response) => response.url().startsWith(origin + '/api/state'))
  await open({ threadId: crypto.randomUUID() })
  await refreshed
  await expect(page).toHaveURL(home)
  await expect(draft).toHaveValue('Unsent in Atlas')
  await expect(page.locator('.alert-link')).toHaveCount(0)

  // An open editor must retain its changes. The owner chooses when to switch.
  await button('New conversation').click()
  await button('New bot').click()
  const name = page.getByLabel('Bot name')
  await name.fill('Still editing')
  await open({ threadId: second, messageId: reply })
  await expect(name).toHaveValue('Still editing')
  await expect(page).toHaveURL(home)
  await page.keyboard.press('Escape')
  await button('Open Beryl').click()
  await expect(page).toHaveURL(destination)
  await expect(page.locator('article[aria-current="location"]')).toContainText('Sample answer')
  await draft.fill('Unsent in Beryl')
  await open({ threadId: first.toUpperCase() })
  await expect(page).toHaveURL(home)
  await expect(draft).toHaveValue('Unsent in Atlas')
  await open({ threadId: second, messageId: reply })
  await expect(page).toHaveURL(destination)
  await expect(draft).toHaveValue('Unsent in Beryl')

  // Unmount the workspace without a page reload, then simulate a paired client.
  access = 'expired'
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await expect.poll(ready).toBeUndefined()
  await open({ threadId: first })
  await expect(page).toHaveURL(destination)
  access = 'remote'
  await page.goto(home)
  await expect(draft).toBeVisible()
  assert.equal(await ready(), undefined)
  await open({ threadId: second })
  await expect(page).toHaveURL(home)
  // WebKit may still be finishing a refresh. Settle requests before closing.
  await page.unrouteAll({ behavior: 'wait' })
  assert.deepEqual(errors, [])
  console.log(
    'PASS Mac window notification navigation, drafts, blocked and invalid destinations, session scope in ' +
      (wk ? 'WebKit' : 'Chromium'),
  )
} finally {
  await browser?.close()
  server.closeAllConnections()
  server.close()
  runtime.close()
}
