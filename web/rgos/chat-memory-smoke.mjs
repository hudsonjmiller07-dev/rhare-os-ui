import { chromium, webkit, expect } from '@playwright/test'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRuntime } from '../../rgos/server/runtime.mjs'
import { createApp } from '../../rgos/server/http.mjs'

const listeners = new Set()
const prompts = []
const runtime = createRuntime({
  path: ':memory:',
  memoryOptions: { env: {} },
  availability: async () =>
    Object.fromEntries(['chatgpt', 'claude', 'gemini', 'grok'].map((id) => [id, { ready: id === 'claude' }])),
  onChange: () => listeners.forEach((fn) => fn()),
  runWithFallback: async (order, prompt) => {
    prompts.push(prompt)
    return { provider: 'claude', text: 'Reply ' + prompts.length }
  },
})
const { threadId } = await runtime.action({ type: 'createBot', name: 'Dawn', order: ['claude'] })
const server = createApp({
  runtime,
  dist: process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url)),
  subscribe(fn) {
    listeners.add(fn)
    return () => listeners.delete(fn)
  },
  push: { publicKey: null },
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
const wk = process.env.RGOS_WEBKIT === '1'
let browser
try {
  browser = await (wk ? webkit.launch() : chromium.launch({ headless: true }))
  const page = await browser.newPage({
    viewport: { width: 320, height: 690 },
    hasTouch: true,
    serviceWorkers: 'block',
  })
  page.setDefaultTimeout(6500)
  const errors = []
  page.on('pageerror', (e) => errors.push(String(e)))
  const dialog = page.getByRole('dialog', { name: 'Chat memory' })
  const btn = (name) => page.getByRole('button', { name, exact: true })
  const open = async () => {
    await btn('Chat tools').click()
    await page.getByRole('menuitem', { name: 'Chat memory', exact: true }).click()
    await expect(dialog).toContainText('Chat history only')
  }
  const field = page.getByRole('textbox', { name: 'Message', exact: true })
  const send = async (n) => {
    await btn('Send').click()
    await page
      .getByRole('log')
      .getByText('Reply ' + n, { exact: true })
      .waitFor()
  }
  await page.goto(origin + '/n/' + threadId)
  await open()
  await dialog.getByLabel('Show', { exact: true }).selectOption('new')
  await dialog.getByLabel('Type', { exact: true }).selectOption('preference')
  await dialog.getByLabel('Note', { exact: true }).fill('Sign off with Harbor')
  await btn('Add to draft').click()
  await expect(field).toHaveValue('Remember: Preference — Sign off with Harbor')
  assert.equal(prompts.length, 0)
  await send(1)
  await field.fill('What did we decide?')
  await send(2)
  const recent = page.locator('article.theirs').last()
  await recent.getByRole('button', { name: 'Message actions' }).press('Enter')
  await page.getByRole('menuitem', { name: 'Chat memory sources' }).click()
  await expect(dialog).toContainText('Sign off with Harbor')
  assert.match(prompts[1], /Sign off with Harbor/)
  assert(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 2))
  if (process.env.RGOS_SCREENSHOTS)
    await page.screenshot({
      path: join(process.env.RGOS_SCREENSHOTS, 'chat-memory.png'),
      animations: 'disabled',
    })
  await dialog.getByLabel('Show', { exact: true }).selectOption('notes')
  await btn('Exclude exchange').click()
  await btn('Confirm exclusion').click()
  await btn('Restore recall').waitFor()
  await btn('Close').click()
  await page.setViewportSize({ width: 1280, height: 840 })
  await field.fill('Review our history.')
  await send(3)
  assert.doesNotMatch(prompts[2], /Sign off with Harbor/)
  await open()
  await dialog.getByLabel('Show', { exact: true }).selectOption('excluded')
  await btn('Restore recall').click()
  await btn('Confirm restore').click()
  await expect(dialog).toContainText('No matching messages')
  await btn('Close').click()
  await field.fill('Any preferences?')
  await send(4)
  assert.match(prompts[3], /Sign off with Harbor/)
  assert.deepEqual(errors, [])
  console.log('Passed memory drafts, last-step receipts, exclusion and restoration on phone and desktop.')
} finally {
  await browser?.close()
  server.closeAllConnections()
  server.close()
  runtime.close()
}
