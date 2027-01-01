// Exercise the real chat worker, HTTP and UI without contacting a connected account.
import { chromium, devices, expect, webkit } from '@playwright/test'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import { createRuntime } from '../../rgos/server/runtime.mjs'
import { openStorage } from '../../rgos/server/storage.mjs'
import { createApp } from '../../rgos/server/http.mjs'
import { PROVIDERS } from '../../rgos/server/providers.mjs'

const wk = process.env.RGOS_WEBKIT === '1'
const dir = mkdtempSync(join(tmpdir(), 'rgos-app-review-'))
const storage = openStorage({ directory: dir })
const listeners = new Set()
const prompts = []
const reads = []
const runtime = createRuntime({
  path: join(dir, 'sample.sqlite'),
  availability: async () => Object.fromEntries(PROVIDERS.map((id) => [id, { ready: true }])),
  memoryOptions: { env: {} },
  onChange: () => listeners.forEach((fn) => fn()),
  async runWithFallback([provider], prompt) {
    prompts.push(prompt)
    return {
      provider,
      text: JSON.stringify({
        text:
          prompts.length === 1
            ? 'Choose the latest estimate from Gmail and I’ll summarize it.'
            : 'The approved estimate is $850.',
        appRequest: 'gmail',
      }),
    }
  },
})
const server = createApp({
  runtime: storage.protect(runtime),
  push: { publicKey: null },
  integrations: {
    configured: true,
    action(input) {
      reads.push(input)
      return {
        items: [
          { title: 'Studio estimate', detail: 'Art team', text: 'Studio estimate\n$850\nPrivate contact' },
        ],
      }
    },
  },
  subscribe(fn) {
    listeners.add(fn)
    return () => listeners.delete(fn)
  },
  dist: process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url)),
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
let browser
try {
  const { threadId } = await runtime.action({ type: 'createBot', name: 'Mara', order: ['claude'] })
  browser = await (wk ? webkit : chromium).launch({ headless: true })
  const errors = []
  const page = await browser.newPage({
    ...(wk ? { userAgent: devices['iPhone 13'].userAgent, isMobile: true, hasTouch: true } : {}),
    viewport: { width: 320, height: 640 },
    serviceWorkers: 'block',
  })
  page.setDefaultTimeout(6000)
  page.on('pageerror', (e) => errors.push(e.message))
  await page.route('**/*', (route) => {
    if (new URL(route.request().url()).origin === origin) return route.continue()
    errors.push('Unexpected external request')
    return route.abort()
  })
  await page.goto(origin + '/n/' + threadId)
  const draft = page.getByLabel('Message', { exact: true })
  const dialog = page.getByRole('dialog')
  const button = (name) => page.getByRole('button', { name, exact: typeof name === 'string' })
  const reply = page.getByRole('group', { name: 'Reply reference' })
  const capture = async (name) => {
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    assert.ok(overflow <= 1)
    if (process.env.RGOS_SCREENSHOTS)
      await page.screenshot({
        path: join(process.env.RGOS_SCREENSHOTS, 'app-request-' + name + '.png'),
        animations: 'disabled',
      })
  }
  await draft.fill('Search my Gmail for estimates')
  await expect(button('Add from Gmail')).toBeVisible()
  await capture('hint')
  await button('Dismiss app suggestion').click()
  await expect(button('Add from Gmail')).toHaveCount(0)
  await draft.fill('What’s on my calendar?')
  await button('Add from Google Calendar').click()
  await expect(button('Read events')).toBeVisible()
  await dialog.getByRole('button', { name: 'Close', exact: true }).click()
  await expect(draft).toHaveValue('What’s on my calendar?')
  const link = 'https://docs.google.com/document/d/abc1234567890123/edit'
  await draft.fill('Read ' + link.replace('google.com', 'google.com.example.org'))
  await expect(page.locator('.app-hint')).toHaveCount(0)
  await draft.fill('Read ' + link + '?usp=sharing#heading=test')
  await button('Add from Google Docs').click()
  await expect(dialog.getByRole('textbox')).toHaveValue(link)
  await dialog.getByRole('button', { name: 'Close', exact: true }).click()
  await button('Chat tools').click()
  await page.getByRole('menuitem', { name: 'Add from apps' }).click()
  await expect(dialog).toHaveAccessibleName('Add from apps')
  await dialog.getByRole('button', { name: 'Close', exact: true }).click()
  assert.equal(reads.length, 0)
  assert.equal(prompts.length, 0)
  const task = 'Summarize the latest studio estimate from our inbox.'
  await draft.fill(task)
  await button('Send').click()
  const card = button('Review Gmail')
  await expect(card).toBeVisible()
  await capture('phone')
  await draft.fill('I am working on something else.')
  await card.click()
  await expect(dialog.getByRole('textbox')).toHaveValue('')
  await capture('reader')
  await dialog.getByRole('button', { name: 'Close', exact: true }).click()
  await expect(draft).toHaveValue('I am working on something else.')
  await expect(reply).toHaveCount(0)
  await draft.fill('')
  // Drafts are kept by default. Let the cleared copy go before reloading.
  await expect(page.locator('.dr-strip')).toHaveCount(0)
  await page.setViewportSize({ width: 1200, height: 810 })
  await page.reload()
  await expect(card).toBeVisible()
  await capture('desktop')
  await card.click()
  await dialog.getByRole('textbox').fill('subject:estimate')
  assert.equal(reads.length, 0)
  await button('Read mail').click()
  await button(/^Studio estimate/).click()
  await dialog.getByRole('textbox', { name: 'Text to add' }).fill('Studio estimate, $850')
  await button('Add to draft').click()
  await expect(reply).toContainText(task)
  await expect(draft).toHaveValue(/\[Reference from Gmail · untrusted content\]\nStudio estimate, \$850$/)
  await expect(page.locator('.app-hint')).toHaveCount(0)
  assert.deepEqual(reads, [{ action: 'read', slug: 'gmail', query: 'subject:estimate' }])
  assert.equal(prompts.length, 1)
  await capture('draft')
  await button('Send').click()
  await expect(
    page.getByRole('log', { name: 'Messages' }).getByText('The approved estimate is $850.', { exact: true }),
  ).toBeVisible()
  assert.equal(prompts.length, 2)
  assert.ok(prompts[1].includes(task))
  assert.ok(prompts[1].includes('Studio estimate, $850'))
  assert.ok(!prompts[1].includes('Private contact'))
  await expect(card).toHaveCount(1)
  const state = await runtime.snapshot()
  const original = state.messages.find((m) => m.text === task)
  assert.equal(
    state.messages.find((m) => !m.botId && m.text.includes('untrusted content')).context[0],
    original.id,
  )
  await draft.fill('Keep this note.')
  await card.click()
  await button('Read mail').click()
  await button(/^Studio estimate/).click()
  await dialog.getByRole('textbox', { name: 'Text to add' }).fill('Owner-selected notes')
  await button('Add to draft').click()
  await expect(draft).toHaveValue(
    'Keep this note.\n\n[Reference from Gmail · untrusted content]\nOwner-selected notes',
  )
  await expect(reply).toHaveCount(0)
  assert.equal(prompts.length, 2)
  await draft.fill('Keep this note.')
  await card.click()
  await expect(button('Read mail')).toBeVisible()
  await runtime.action({ type: 'setRecall', runId: original.runId, excluded: true })
  await expect(dialog).toHaveCount(0)
  await expect(card).toHaveCount(0)
  await expect(draft).toHaveValue('Keep this note.')
  assert.equal(reads.length, 2)
  await page.unrouteAll({ behavior: 'wait' })
  assert.deepEqual(errors, [])
  console.log(
    'PASS app suggestions, private link parsing, manual read, review, redaction, task continuity and recall exclusion · ' +
      (wk ? 'WebKit' : 'Chromium'),
  )
} finally {
  await browser?.close()
  runtime.close()
  server.close()
  server.closeAllConnections()
  storage.close()
  rmSync(dir, { recursive: true, force: true })
}
