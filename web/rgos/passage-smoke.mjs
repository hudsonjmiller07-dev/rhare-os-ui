// Production client and real reply contract, with disposable models and database.
import { chromium, webkit, expect } from '@playwright/test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { createApp } from '../../rgos/server/http.mjs'
import { createRuntime } from '../../rgos/server/runtime.mjs'
import { PROVIDERS } from '../../rgos/server/providers.mjs'

const listeners = new Set()
const runtime = createRuntime({
  path: ':memory:',
  memoryOptions: { env: {} },
  availability: async () => Object.fromEntries(PROVIDERS.map((id) => [id, { ready: true }])),
  runWithFallback: async ([provider]) => ({
    provider,
    text: 'Start wide, then cut to a close-up. Keep the first edit under six seconds. Finish on the title.',
    attempts: [],
  }),
  onChange: () => listeners.forEach((fn) => fn()),
})
const server = createApp({
  runtime,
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
let browser
const wk = process.env.RGOS_WEBKIT === '1'
try {
  const bot = await runtime.action({ type: 'createBot', name: 'Niko', order: PROVIDERS })
  await runtime.action({
    type: 'send',
    threadId: bot.threadId,
    text: 'How should we open the trailer?',
    requestId: 'base',
  })
  await expect.poll(async () => (await runtime.snapshot()).runs[0]?.status).toBe('done')
  const [owner, answer] = (await runtime.snapshot()).messages
  browser = wk ? await webkit.launch() : await chromium.launch({ headless: true })
  const page = await browser.newPage({
    viewport: { width: 375, height: 730 },
    hasTouch: true,
    isMobile: true,
    serviceWorkers: 'block',
  })
  const errors = [],
    sends = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.context().route('**/*', (r) => {
    const req = r.request(),
      url = new URL(req.url())
    if (url.origin !== origin) return r.abort()
    if (url.pathname === '/api/action') sends.push(req.postDataJSON())
    return r.continue()
  })
  page.setDefaultTimeout(6000)
  const btn = (name, root = page) => root.getByRole('button', { name, exact: true })
  const menu = (name) => page.getByRole('menuitem', { name, exact: true })
  const field = page.getByRole('textbox', { name: 'Message', exact: true })
  const picker = page.getByRole('dialog', { name: 'Quote a passage' })
  const selection = picker.getByRole('textbox', { name: 'Original message' })
  const reply = page.getByRole('group', { name: 'Reply reference' })
  const article = page.getByRole('article')
  const url = origin + '/n/' + bot.threadId
  const capture = async (name) => {
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
    if (process.env.RGOS_SCREENSHOTS)
      await page.screenshot({
        animations: 'disabled',
        path: process.env.RGOS_SCREENSHOTS + '/passage-' + name + '.png',
      })
  }
  await page.goto(url)
  await btn('Chat tools').tap()
  await menu('Settings').tap()
  await expect(page.getByRole('switch', { name: 'Keep drafts on this device' })).toBeChecked()
  await expect(page.getByText('0 of 40 drafts')).toBeVisible()
  await page.keyboard.press('Escape')
  await field.fill('Make this the opening constraint.')
  await btn('Message actions', article.nth(1)).press('Enter')
  await menu('Quote a passage').tap()
  await expect(selection).toHaveValue(answer.text)
  await expect(btn('Quote selection')).toBeDisabled()
  await selection.focus()
  const part = 'Keep the first edit under six seconds.'
  const start = answer.text.indexOf(part)
  assert(start > 0)
  await selection.evaluate((el, [a, b]) => el.setSelectionRange(a, b), [start, start + part.length])
  await expect(btn('Quote selection')).toBeEnabled()
  await expect(picker.getByRole('status')).toContainText(part)
  await capture('picker')
  await btn('Quote selection').tap()
  await expect(reply).toContainText(part)
  await expect(reply).not.toContainText('Start wide')
  await expect(field).toHaveValue('Make this the opening constraint.')
  await btn('Edit quoted passage').tap()
  await expect(picker.getByRole('status')).toContainText(part)
  await selection.press('Home')
  await selection.evaluate((el, [a, b]) => el.setSelectionRange(a, b), [start + 5, start + part.length - 1])
  const excerpt = part.slice(5, -1)
  // The longer passage contains this one, so wait for the exact text.
  await expect(picker.getByRole('status').locator('span')).toHaveText(excerpt)
  await btn('Quote selection').tap()
  await expect(reply).toContainText('“' + excerpt + '”')
  await expect(page.locator('.dr-saved[aria-busy="false"]')).toHaveText('Draft saved on this device')
  await page.reload()
  await expect(reply).toContainText('“' + excerpt + '”')
  await capture('restored')
  await btn('Send').tap()
  await expect(article).toHaveCount(4)
  assert.equal(sends.length, 1)
  assert.deepEqual(sends[0].quoteRange, [start + 5, start + part.length - 1])
  assert.equal(sends[0].replyTo, answer.id)
  await page.reload()
  const ref = btn('Jump to quoted message from Niko', article.nth(2))
  await expect(ref).toContainText('“' + excerpt + '”')
  await ref.tap()
  await expect(page).toHaveURL(url + '#m-' + answer.id)
  await runtime.action({ type: 'setRecall', runId: answer.runId, excluded: true })
  await expect(ref).toHaveCount(0)
  await expect(btn('Show source')).toBeVisible()
  await capture('source')
  await btn('Show source').tap()
  await expect(page).toHaveURL(url + '#m-' + owner.id)
  await expect(btn('Restore')).toBeVisible()
  await runtime.action({ type: 'setRecall', runId: answer.runId, excluded: false })
  await expect(ref).toContainText(excerpt)
  await expect(btn('Show source')).toHaveCount(0)
  await page.setViewportSize({ width: 1280, height: 800 })
  await article
    .nth(1)
    .locator('.answer p')
    .first()
    .evaluate(
      (el, [a, b]) => {
        const range = document.createRange()
        range.setStart(el.firstChild, a)
        range.setEnd(el.firstChild, b)
        const sel = window.getSelection()
        sel.removeAllRanges()
        sel.addRange(range)
      },
      [start, start + part.length],
    )
  await article.nth(1).locator('.bubble').click({modifiers:['Shift']})
  await menu('Quote a passage').click()
  await expect(picker.getByRole('status')).toContainText(part)
  await btn('Close', picker).click()
  await expect(reply).toHaveCount(0)

  // A change on another client invalidates the open picker. Restoring the
  // source later must not reopen it over whatever the owner is doing now.
  await btn('Message actions', article.nth(1)).press('Enter')
  await menu('Quote a passage').click()
  await expect(picker).toBeVisible()
  await runtime.action({ type: 'setRecall', runId: answer.runId, excluded: true })
  await expect(picker).toHaveCount(0)
  await runtime.action({ type: 'setRecall', runId: answer.runId, excluded: false })
  await expect(ref).toContainText(excerpt)
  await expect(picker).toHaveCount(0)

  // Draft recovery, attachments, quoting and comparing can all be on at once.
  await page.setViewportSize({ width: 320, height: 568 })
  await btn('Message actions', article.nth(1)).press('Enter')
  await menu('Quote a passage').tap()
  await selection.focus()
  await selection.evaluate((el) => el.setSelectionRange(0, 10))
  await btn('Quote selection').tap()
  await btn('Model for this message').tap()
  await menu('Compare models').tap()
  await btn('Use 2 models').tap()
  await page.getByLabel('Choose attachments').setInputFiles({
    name: 'report.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('fixture'),
  })
  const prose = 'Test a multiline unsent message on a short screen. '.repeat(30)
  await field.fill(prose)
  await page.setViewportSize({ width: 640, height: 320 })
  const send = btn('Send')
  const extras = page.locator('.send-extras')
  await expect.poll(() => extras.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeGreaterThan(0)
  await expect(send).toBeInViewport({ ratio: 1 })
  await expect(send).toBeEnabled()
  await expect(btn('Chat tools')).toBeInViewport({ ratio: 1 })
  await btn('Edit model comparison').scrollIntoViewIfNeeded()
  await expect(send).toBeInViewport({ ratio: 1 })
  await capture('landscape')
  await runtime.action({ type: 'updateBot', botId: bot.botId, name: 'Niko', order: ['claude'] })
  await expect(send).toBeDisabled()
  await expect(page.getByRole('alert').filter({ hasText: 'no longer allowed' })).toBeInViewport()
  await btn('Edit model comparison').tap()
  await expect(page.getByRole('dialog')).toContainText('at least two allowed models')
  await btn('Remove comparison').tap()
  await expect(btn('Edit model comparison')).toHaveCount(0)
  await expect(send).toBeEnabled()
  await expect(send).toBeInViewport({ ratio: 1 })
  await btn('Remove report.pdf').tap()
  await btn('Remove reply').tap()
  await expect(field).toHaveValue(prose)
  assert.equal(sends.length, 1)
  assert.deepEqual(errors, [])
  console.log(
    'PASS ' +
      (wk ? 'WebKit' : 'Chrome') +
      ' passage selection, draft recovery, jump, exclusion, native selection, landscape controls and permission changes.',
  )
} finally {
  await browser?.close()
  server.closeAllConnections()
  server.close()
  runtime.close()
}
