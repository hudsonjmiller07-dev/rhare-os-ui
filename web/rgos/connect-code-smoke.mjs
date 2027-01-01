// Connect Grok and Gemini on a phone and a Mac, from the app list to bots that
// may use them. Pretend programs, a temporary folder, no network, no model.
//   RGOS_TEST_DIST=/path/to/branded/dist node web/rgos/connect-code-smoke.mjs
// RGOS_TEST_OUTPUT=/folder keeps pictures.
import { chromium, expect } from '@playwright/test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { fake, googlePage, grokPage } from '../../rgos/server/code-login-fixture.mjs'
import { createApp } from '../../rgos/server/http.mjs'
import { createRuntime } from '../../rgos/server/runtime.mjs'
import { createSubscriptions } from '../../rgos/server/subscriptions.mjs'

const dist = process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url))
const output = process.env.RGOS_TEST_OUTPUT
if (output) mkdirSync(output, { recursive: true })
const root = mkdtempSync(join(tmpdir(), 'rgos-connect-code-'))
const browser = await chromium.launch({ channel: 'chrome' })

async function visit(name, size) {
  const directory = join(root, name)
  mkdirSync(directory, { mode: 0o700 })
  const bin = join(directory, 'program')
  writeFileSync(bin, '#!' + process.execPath + '\n' + fake, { mode: 0o700 })
  const listeners = new Set()
  const changed = () => listeners.forEach((fn) => fn())
  const subscriptions = createSubscriptions({ directory, platform: 'linux', remote: true, onAccountChange: changed,
    host: { RGOS_GROK_BIN: bin, RGOS_GEMINI_BIN: bin, RGOS_CLAUDE_BIN: join(directory, 'none'), RGOS_CHATGPT_BIN: join(directory, 'none') } })
  const runtime = createRuntime({ path: join(directory, 'chat.sqlite'), memoryOptions: { env: {} }, onChange: changed,
    availability: subscriptions.availability, runWithFallback: assert.fail })
  const server = createApp({ runtime, subscriptions, push: { publicKey: null }, dist, subscribe: (fn) => (listeners.add(fn), () => listeners.delete(fn)) })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const context = await browser.newContext({ ...size, serviceWorkers: 'block' })
  try {
    await runtime.action({ type: 'createBot', name: 'River', instructions: 'Keep it short.', order: ['claude'] })
    await runtime.action({ type: 'createBot', name: 'Ada', order: ['grok', 'claude'] })
    // The provider's page is never really opened.
    const visited = []
    await context.route(/^https:/, (route) => (visited.push(route.request().url()), route.fulfill({ contentType: 'text/html', body: 'Their page' })))
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    const at = 'http://127.0.0.1:' + server.address().port + '/?connect='
    const dialog = page.getByRole('dialog')
    const btn = (label) => dialog.getByRole('button', { name: label, exact: true })
    const shot = async (step) => {
      if (output) await page.screenshot({ path: join(output, name + '-' + step + '.png') })
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
    }
    const visitPage = async (label, url) => {
      const link = dialog.getByRole('link', { name: label })
      assert.equal(await link.getAttribute('rel'), 'noopener noreferrer')
      const [popup] = await Promise.all([page.waitForEvent('popup'), link.click()])
      await popup.waitForLoadState()
      assert.equal(visited.at(-1), url)
      await popup.close()
    }

    await page.goto(at + 'grok')
    await expect(btn('Connect Grok')).toBeDisabled()
    await shot('grok-start')
    await dialog.getByRole('checkbox').check()
    await btn('Connect Grok').click()
    await expect(dialog.getByLabel('Code', { exact: true })).toHaveText('ABCD-EFGH')
    await shot('grok-code')
    await visitPage('Open the Grok page', grokPage)
    // Leaving the app and coming back finds the same page and code.
    await page.goto(at + 'grok')
    await expect(dialog.getByLabel('Code', { exact: true })).toHaveText('ABCD-EFGH')
    writeFileSync(join(directory, 'profiles', 'grok', 'allowed'), 'yes')
    await expect(dialog.getByRole('radio', { name: 'grok-4.7' })).toBeChecked({ timeout: 10_000 })
    await shot('grok-model')
    await btn('Connect Grok').click()
    await expect(dialog.getByText('River does not use it yet.')).toBeVisible({ timeout: 10_000 })
    await shot('grok-done')
    await btn('Let them use Grok').click()
    await expect(dialog.getByText('Your bots can use Grok now.')).toBeVisible()
    const { bots } = await runtime.snapshot()
    assert.deepEqual(bots.map((bot) => [bot.name, bot.order, bot.instructions]).sort(), [['Ada', ['grok', 'claude'], ''], ['River', ['claude', 'grok'], 'Keep it short.']])

    await page.goto(at + 'gemini')
    await dialog.getByRole('checkbox').check()
    await btn('Connect Gemini').click()
    await visitPage('Open the Google page', googlePage)
    const input = dialog.getByRole('textbox')
    await input.fill('wrong-code')
    await btn('Check code').click()
    await expect(dialog.getByRole('alert')).toContainText('That code did not work', { timeout: 10_000 })
    await dialog.getByRole('checkbox').check()
    await btn('Connect Gemini').click()
    await input.fill('4/right-code')
    await shot('gemini-code')
    await btn('Check code').click()
    await dialog.getByText('Gemini Helium').click({ timeout: 10_000 })
    await btn('Connect Gemini').click()
    await expect(btn('Let them use Gemini')).toBeVisible({ timeout: 10_000 })
    assert.equal((await subscriptions.status()).providers.find((one) => one.id === 'gemini').model, 'gemini-4-helium')
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
    server.closeAllConnections()
    server.close()
    runtime.close()
    subscriptions.close()
  }
}
try {
  await visit('mac', { viewport: { width: 1200, height: 860 }, colorScheme: 'dark' })
  console.log('ok mac')
  await visit('phone', { viewport: { width: 390, height: 780 }, isMobile: true, hasTouch: true, colorScheme: 'light' })
  console.log('ok phone')
} finally {
  await browser.close()
  rmSync(root, { recursive: true, force: true })
}
