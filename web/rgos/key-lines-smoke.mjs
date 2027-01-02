// Pasting keys into a chat: a list of NAME=value lines is saved in one go, and
// a lone key takes the name the bot just asked for.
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

const directory = mkdtempSync(join(tmpdir(), 'rgos-key-lines-'))
const vault = createVault({ directory, key: randomBytes(32) })
const runtime = createRuntime({
  absorb: vault.absorb,
  containsSecret: vault.containsSecret,
  path: ':memory:',
  availability: async () => ({ claude: { ready: true } }),
  runWithFallback: async () => ({ text: 'Send it here as TWENTY_API_KEY=the key', provider: 'claude' }),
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
  const page = await browser.newPage({ serviceWorkers: 'block' })
  page.setDefaultTimeout(8000)
  const posts = []
  await page.route('**/*', (route) => {
    const r = route.request()
    if (r.method() === 'POST') posts.push([new URL(r.url()).pathname, r.postData()])
    return new URL(r.url()).origin === origin ? route.continue() : route.abort()
  })
  await page.goto(origin + '/n/' + threadId)
  const field = page.getByRole('textbox', { name: 'Message', exact: true })
  const send = page.getByRole('button', { name: 'Send', exact: true })
  await expect(field).toBeVisible()
  const paste = (text) =>
    field.evaluate((el, s) => {
      const clipboardData = new DataTransfer()
      clipboardData.setData('text/plain', s)
      return !el.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData }))
    }, text)
  const saved = async () => (await vault.action({ action: 'list' }, () => true)).map((row) => row.fields.variable).sort()
  const shown = () => page.evaluate(() => document.body.innerText + [...document.querySelectorAll('input, textarea')].map((el) => el.value).join())

  // Three lines at once.
  const values = ['k7Q2', 'm3N4', 'p5R6'].map((seed) => seed.repeat(10))
  const names = ['OPENAI_API_KEY', 'SHOP_TOKEN', 'DB_PASSWORD']
  expect(await paste(names.map((name, i) => name + '=' + values[i]).join('\n'))).toBe(true)
  const sentence = 'Saved to Vault: ' + names.join(', ')
  await expect(page.getByRole('status').filter({ hasText: sentence })).toBeVisible()
  await expect(field).toHaveValue(sentence)
  await expect(send).toBeEnabled()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(await saved()).toEqual([...names].sort())
  for (const value of values) expect(await shown()).not.toContain(value)

  // One Enter tells the bot, and the bot asks for a key by name.
  await field.press('Enter')
  await expect(page.getByRole('log')).toContainText('TWENTY_API_KEY=the key')
  await expect(field).toHaveValue('')

  // Lines already in the box are saved by Send. A setting is named as not saved.
  // Typed by hand, so nothing is taken before Send.
  const revision = async () => (await vault.action({ action: 'list' }, () => true))
    .find(row => row.fields.variable === 'SHOP_TOKEN').revision
  const original = await revision()
  for (const [i, line] of ['SHOP_TOKEN=' + 'z9Y8'.repeat(10), 'MAIL_API_KEY=' + 'c1D2'.repeat(10), 'NODE_ENV=production'].entries()) {
    if (i) await field.press('Shift+Enter')
    await field.pressSequentially(line)
  }
  await expect(send).toBeEnabled()
  await send.click()
  await expect(page.getByText(/Edit that entry in Vault before replacing its value/).first()).toBeVisible()
  expect(await revision()).toBe(original)
  expect(await saved()).toEqual([...names].sort())
  await field.fill(['STORE_TOKEN=' + 'z9Y8'.repeat(10), 'MAIL_API_KEY=' + 'c1D2'.repeat(10), 'NODE_ENV=production'].join('\n'))
  await send.click()
  await expect(page.getByRole('status').filter({ hasText: 'STORE_TOKEN, MAIL_API_KEY. Not saved: NODE_ENV' })).toBeVisible()
  await expect(field).toHaveValue('Saved to Vault: STORE_TOKEN, MAIL_API_KEY')
  await field.fill('')

  // A lone key after the bot asked for one: its name is filled in.
  const token = ['eyJ' + 'a1B2'.repeat(8), 'eyJ' + 'c3D4'.repeat(8), 'e5F6'.repeat(8)].join('.')
  expect(await paste(token)).toBe(true)
  const box = page.getByRole('dialog')
  await expect(box.getByLabel('Name', { exact: true })).toHaveValue('TWENTY_API_KEY')
  await box.getByLabel('Name', { exact: true }).press('Enter')
  await expect(box).toHaveCount(0)
  expect(await saved()).toContain('TWENTY_API_KEY')
  expect(await shown()).not.toContain(token)

  const secrets = [...values, token, 'z9Y8'.repeat(10), 'c1D2'.repeat(10)]
  for (const value of secrets) {
    expect(JSON.stringify(await runtime.snapshot())).not.toContain(value)
    expect(posts.filter(([, body]) => body?.includes(value)).every(([path]) => path === '/api/vault')).toBe(true)
  }
  console.log('PASS key lines saved at once, receipt, message box, Send, asked name filled in, no value in chat')
} finally {
  await browser?.close()
  server.closeAllConnections()
  server.close()
  runtime.close()
  rmSync(directory, { recursive: true, force: true })
}
