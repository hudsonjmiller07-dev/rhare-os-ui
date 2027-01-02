// Run the production chat against a disposable owner and bot. Clipboard and
// external navigation are intercepted. No Slack or Composio account is used.
import { chromium, webkit, expect } from '@playwright/test'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import { createApp } from '../../rgos/server/http.mjs'
import { createRuntime } from '../../rgos/server/runtime.mjs'
import { PROVIDERS } from '../../rgos/server/providers.mjs'

const faults = []
const answer = '## Launch\n- **Preview** ready\nContact mail@example.org'
const formatted = '*Launch*\n• *Preview* ready\nContact mail@example.org'
const runtime = createRuntime({
  path: ':memory:',
  memoryOptions: { env: {} },
  availability: async () => Object.fromEntries(PROVIDERS.map((id) => [id, { ready: true }])),
  runWithFallback: async ([provider]) => ({ provider, text: answer }),
})
const server = createApp({
  runtime,
  integrations: { configured: false, action: () => faults.push('Composio request') },
  subscribe: () => () => {},
  push: { publicKey: null },
  dist: process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url)),
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
let browser
try {
  const { threadId } = await runtime.action({ type: 'createBot', name: 'Aster', order: ['claude'] })
  const { runId } = await runtime.action({
    type: 'send',
    threadId,
    requestId: crypto.randomUUID(),
    text: 'Write a release note.',
  })
  await expect.poll(() => runtime.taskDetails(runId).status).toBe('done')
  const isWebKit = process.env.RGOS_WEBKIT === '1'
  browser = isWebKit
    ? await webkit.launch({ headless: true })
    : await chromium.launch({ headless: true })
  const page = await browser.newPage({
    viewport: { width: 1260, height: 820 },
    serviceWorkers: 'block',
    hasTouch: true,
  })
  page.setDefaultTimeout(6500)
  page.on('pageerror', (e) => faults.push(e.message))
  await page.context().route('**/*', (r) => {
    const url = new URL(r.request().url())
    // The phone's list asks its own server which apps are set up. Nothing more may follow.
    if (url.origin === origin && url.pathname === '/api/integrations' && r.request().method() === 'GET')
      return r.fulfill({ json: { configured: false } })
    if (url.origin !== origin || /\/api\/(?:integrations|gmail-draft)/.test(url.pathname)) {
      faults.push('Unexpected network request')
      return r.abort()
    }
    return r.continue()
  })
  await page.addInitScript(() => {
    window.copied = []
    window.navigation = []
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        async writeText(text) {
          if (window.blockCopy) throw Error('Blocked')
          window.copied.push(text)
        },
      },
    })
    document.addEventListener(
      'click',
      (event) => {
        const link = event.target.closest('a')
        if (!link) return
        event.preventDefault()
        window.navigation.push(link.href)
      },
      true,
    )
  })
  await page.goto(origin + '/n/' + threadId)
  const dialog = page.getByRole('dialog')
  const button = (name) => dialog.getByRole('button', { name, exact: true })
  const composer = page.getByRole('textbox', { name: 'Message', exact: true })
  const channel = dialog.getByLabel('Slack channel or message link')
  const body = dialog.getByLabel('Message text')
  const review = button('Review message')
  const copy = button('Copy message')
  const openSlack = dialog.getByRole('link', { name: 'Open Slack' })
  const open = async () => {
    await page.getByRole('article').last().getByRole('button', { name: 'Message actions' }).press('Enter')
    await page.getByRole('menuitem', { name: 'Draft for Slack', exact: true }).click()
    await expect(dialog).toHaveAccessibleName('Draft for Slack')
    await expect(body).toHaveValue(answer)
    await expect(channel).toHaveValue('')
  }
  const capture = async (name) => {
    assert(
      await dialog.evaluate((el) =>
        [el, ...el.querySelectorAll('.rp-body,.slack-draft,.slack-actions,.slack-paper')].every(
          (node) => node.scrollWidth <= node.clientWidth + 1,
        ),
      ),
    )
    if (process.env.RGOS_SCREENSHOTS)
      await page.screenshot({
        animations: 'disabled',
        path: process.env.RGOS_SCREENSHOTS + '/slack-' + name + '.png',
      })
  }
  await composer.fill('Private idea waiting in chat')
  await page.getByRole('article').first().getByRole('button', { name: 'Message actions' }).press('Enter')
  await expect(page.getByRole('menuitem', { name: 'Draft for Slack' })).toHaveCount(0)
  await page.keyboard.press('Escape')
  // The closing menu hands focus back to its own button. Opening the next menu
  // before that would press Enter on the first message again.
  await expect(page.getByRole('menu')).toHaveCount(0)
  await expect(page.getByRole('article').first().getByRole('button', { name: 'Message actions' })).toBeFocused()
  await open()
  await expect(review).toBeDisabled()
  for (const invalid of [
    'https://team.slack.com.invalid/archives/C0123456789',
    'https://name@team.slack.com/archives/C0123456789',
    'https://team.slack.com:404/archives/C0123456789',
    'https://xn--.slack.com/archives/C0123456789',
    'https://team.slack.com/archives/D0123456789',
    'https://team.slack.com/archives/C0123456789?cid=C0987654321',
    'https://team.slack.com/archives/C0123456789/../C0987654321',
    'https://app.slack.com/client/T12345678/C12345678/../../invalid',
  ]) {
    await channel.fill(invalid)
    await expect(dialog.getByRole('alert')).toBeVisible()
    await expect(review).toBeDisabled()
    await expect(openSlack).toHaveCount(0)
  }
  const target =
    'https://studio.slack.com/archives/C12345678/p1767185901004700?thread_ts=1767000000.000000&cid=C12345678'
  await channel.fill(target + '&secret=discard#untrusted')
  await button('Use Slack markup').click()
  await expect(body).toHaveValue(formatted)
  await button('Undo formatting').click()
  await expect(body).toHaveValue(answer)
  await button('Use Slack markup').click()
  await capture('desktop')
  await review.click()
  await expect(dialog).toHaveAccessibleName('Review Slack message')
  await expect(openSlack).toHaveAttribute('href', target)
  await expect(openSlack).toHaveAttribute('rel', 'noopener noreferrer')
  await expect(openSlack).toHaveAttribute('referrerpolicy', 'no-referrer')
  assert.deepEqual(await page.evaluate(() => window.copied), [])
  assert.deepEqual(await page.evaluate(() => window.navigation), [])
  await copy.click()
  await expect(dialog.getByRole('status')).toContainText('Nothing has been sent')
  assert.deepEqual(await page.evaluate(() => window.copied), [formatted])
  await openSlack.click()
  assert.deepEqual(await page.evaluate(() => window.navigation), [target])
  await button('Edit destination or text').click()
  await page.setViewportSize({ width: 320, height: 610 })
  await expect(body).toHaveValue(formatted)
  await channel.fill('https://app.slack.com/client/T12345678/C87654321')
  await body.fill('x'.repeat(4001))
  await expect(review).toBeDisabled()
  await body.fill('  ')
  await expect(review).toBeDisabled()
  await body.fill(
    '/invite @here <!channel> <@U12345> @everyone\nmail@example.org\n<img src="https://example.invalid/image">',
  )
  await expect(button('Undo formatting')).toHaveCount(0)
  await capture('edit')
  await review.click()
  await expect(openSlack).toHaveAttribute(
    'href',
    'https://slack.com/app_redirect?team=T12345678&channel=C87654321',
  )
  await expect(dialog.locator('img')).toHaveCount(0)
  await expect(dialog).toContainText('Add any intended mentions in Slack')
  const expected =
    '／invite ＠here ＠channel <＠U12345> ＠everyone\nmail@example.org\n<img src="https://example.invalid/image">'
  assert.equal(await dialog.locator('.slack-paper p').textContent(), expected)
  await capture('review')
  await page.evaluate(() => (window.blockCopy = true))
  await copy.click()
  await expect(dialog.getByRole('alert')).toContainText('Clipboard unavailable')
  await page.evaluate(() => (window.blockCopy = false))
  await copy.click()
  await expect(dialog.getByRole('status')).toContainText('Message copied')
  assert.deepEqual(await page.evaluate(() => window.copied), [formatted, expected])
  await button('Close').click()
  await expect(composer).toHaveValue('Private idea waiting in chat')
  await open()
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  const snapshot = await runtime.snapshot()
  assert.equal(snapshot.messages.length, 2)
  assert.equal(snapshot.messages.at(-1).text, answer)
  assert.deepEqual(faults, [])
  console.log(
    'PASS Slack local draft · editable markup, desktop and 320px, exact clipboard, no sends, links scoped to workspace and channel · ' +
      (isWebKit ? 'WebKit' : 'Chrome'),
  )
} finally {
  await browser?.close()
  server.closeAllConnections()
  server.close()
  runtime.close()
}
