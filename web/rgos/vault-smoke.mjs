import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { chromium, webkit, expect } from '@playwright/test'
import { createApp } from '../../rgos/server/http.mjs'
import { createRuntime } from '../../rgos/server/runtime.mjs'
import { createVault } from '../../rgos/server/vault.mjs'

const directory = mkdtempSync(join(tmpdir(), 'rgos-vault-ui-'))
const vault = createVault({ directory, key: randomBytes(32) })
const runtime = createRuntime({
  path: ':memory:',
  availability: async () => ({}),
  runWithFallback: async () => {
    throw Error('no model')
  },
})
const server = createApp({
  runtime,
  vault,
  push: { publicKey: null },
  subscribe: () => () => {},
  dist: process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url)),
})
let browser
try {
  const { threadId } = await runtime.action({ type: 'createBot', name: 'Test', order: ['claude'] })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  browser = await (process.env.RGOS_WEBKIT === '1' ? webkit : chromium).launch({ headless: true })
  const page = await browser.newPage({ colorScheme: 'dark', serviceWorkers: 'block' })
  page.setDefaultTimeout(5000)
  const posts = []
  await page.route('**/*', (route) => {
    const r = route.request()
    if (r.method() === 'POST') posts.push([new URL(r.url()).pathname, r.postData()])
    return new URL(r.url()).origin === origin ? route.continue() : route.abort()
  })
  await page.goto(origin + '/n/' + threadId)
  const field = page.getByRole('textbox', { name: 'Message', exact: true })
  const btn = (name) => page.getByRole('button', { name, exact: true })
  const input = (name) => page.getByLabel(name, { exact: true })
  const screenshot = async (name) => {
    if (process.env.RGOS_VAULT_PREVIEWS)
      await page
        .getByRole('dialog')
        .screenshot({ path: process.env.RGOS_VAULT_PREVIEWS + '/' + name + '.png', animations: 'disabled' })
  }
  async function add(name, values) {
    await btn('Add item').click()
    await page.getByRole('menuitem', { name, exact: true }).click()
    for (const [key, value] of Object.entries(values)) await input(key).fill(value)
    await btn('Save to vault').click()
    await expect(page.getByText('Saved for all agents.', { exact: false })).toBeVisible()
  }
  await field.fill('Keep this draft')
  const sample = 'simulated-credential-123'
  const intercepted = await field.evaluate((el, s) => {
    const clipboardData = new DataTransfer()
    clipboardData.setData('text/plain', 'SERVICE_ACCESS_KEY=' + s)
    return !el.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData }))
  }, sample)
  expect(intercepted).toBe(true)
  const secret = page.getByLabel('API key or password')
  await expect(secret).toHaveValue(sample)
  await expect(input('Variable')).toHaveValue('SERVICE_ACCESS_KEY')
  await input('Entry name').fill('Demo')
  await page.getByRole('button', { name: 'Save to vault' }).click()
  await expect(page.getByText('Saved for all agents.', { exact: false })).toBeVisible()
  await expect(secret).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(field).toHaveValue('Keep this draft')
  await page.reload()
  await expect(field).toHaveValue('Keep this draft')
  await page.getByRole('button', { name: 'Chat tools' }).click()
  await page.getByText('Shared vault', { exact: true }).click()
  await page.getByText('Demo', { exact: true }).click()
  await expect(page.getByText('SERVICE_ACCESS_KEY')).toBeVisible()
  await screenshot('detail')
  await btn('Edit').click()
  await expect(secret).toHaveValue('')
  await input('Entry name').fill('Example hosting')
  await btn('Save changes').click()
  await expect(page.getByText('Example hosting')).toBeVisible()
  await add('Login', { Website: 'example.org', Username: 'user@example.org', Password: sample })
  await add('Contact info', {
    'Entry name': 'Shipping address',
    'Full name': 'Example Customer',
    Email: 'customer@example.org',
  })
  await add('Payment method', { 'Entry name': 'Company card', Provider: 'Visa', 'Last four': '1234' })
  await input('Default payment method').selectOption({ index: 1 })
  await expect(page.getByText('Payment preference saved.')).toBeVisible()
  await screenshot('payment')
  await btn('All 4').click()
  await screenshot('all')
  await btn('Search vault').click()
  await page.getByRole('searchbox').fill('customer')
  await expect(page.locator('.vt-items button')).toHaveCount(1)
  await expect(page.getByText('Shipping address')).toBeVisible()
  await btn('Close search').click()
  await page.setViewportSize({ width: 375, height: 667 })
  await screenshot('narrow')
  await btn('Env secrets 1').click()
  await page.getByText('Example hosting').click()
  await btn('Remove').click()
  await btn('Confirm removal').click()
  await expect(page.getByText('Entry removed.')).toBeVisible()
  await page.keyboard.press('Escape')
  await page.setViewportSize({ width: 1100, height: 800 })
  await page.reload()
  await btn('Vault').click()
  await btn('Payments 1').click()
  await expect(input('Default payment method')).not.toHaveValue('')
  expect(posts.filter(([, body]) => body?.includes(sample)).map(([path]) => path)).toEqual([
    '/api/vault',
    '/api/vault',
  ])
  await page.keyboard.press('Escape')
  await field.fill('')
  const paste = async (text) =>
    field.evaluate((el, s) => {
      const clipboardData = new DataTransfer()
      clipboardData.setData('text/plain', s)
      return !el.dispatchEvent(
        new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData }),
      )
    }, text)
  const key = 'ak_' + 'testProjectOnly123456'
  const task = "Here's my Composio API key. Please list my connections."
  expect(await paste(key + '\n\n' + task)).toBe(true)
  await expect(page.getByRole('status').filter({ hasText: 'COMPOSIO_API_KEY saved' })).toBeVisible()
  await expect(field).toHaveValue(task)
  await expect(page.locator('body')).not.toContainText(key)
  await expect(field).toBeEditable()
  expect(await paste(key)).toBe(true)
  await expect(page.getByText(/Already saved/)).toBeVisible()
  await expect(secret).toHaveValue(key)
  await btn('Cancel').click()
  await expect(field).toHaveValue(task)
  await field.fill('ak_mockedSecondToken123')
  await btn('Send').click()
  await expect(page.getByText(/Already saved/)).toBeVisible()
  await btn('Cancel').click()
  expect(posts.filter(([, body]) => body?.includes(key)).every(([path]) => path === '/api/vault')).toBe(true)
  expect(JSON.stringify(await runtime.snapshot())).not.toContain(sample)
  expect((await runtime.snapshot()).messages).toHaveLength(0)
  console.log(
    'PASS vault paste, draft isolation, categories, masked edit, search, mobile, default payment, reload and removal',
  )
} finally {
  await browser?.close()
  server.closeAllConnections()
  server.close()
  runtime.close()
  rmSync(directory, { recursive: true, force: true })
}
