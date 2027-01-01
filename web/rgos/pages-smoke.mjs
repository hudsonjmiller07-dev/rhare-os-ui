// Production app and private worker with deterministic, offline replies.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { chromium, expect, webkit } from '@playwright/test'
import { createApp } from '../../rgos/server/http.mjs'
import { createRuntime } from '../../rgos/server/runtime.mjs'
import { PROVIDERS } from '../../rgos/server/providers.mjs'

const opening = '## Opening\n\nFollow the ferry at sunrise.'
const revision = '## Opening\n\nStart with the lighthouse at dusk.'
const source = [
  '# Harbor launch\n\nOur film follows the overnight crew.',
  opening,
  '## Shooting schedule\n\n| Day | Location |\n| --- | --- |\n| Monday | East pier |\n| Tuesday | Old town |',
  '## Shot list\n\n~~~md\n## Example heading\n~~~',
].join('\n\n')
const edited = source.replace(opening, revision)
const wk = process.env.RGOS_WEBKIT === '1'
const listeners = new Set()
let response
const runtime = createRuntime({
  path: ':memory:',
  memoryOptions: { env: {} },
  availability: async () => Object.fromEntries(PROVIDERS.map((id) => [id, { ready: true }])),
  runWithFallback: async ([provider]) => ({ provider, text: await response }),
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
let browser
try {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  browser = wk ? await webkit.launch() : await chromium.launch({ headless: true })
  for (const mobile of [false, true]) {
    const { threadId } = await runtime.action({
      type: 'createBot',
      name: mobile ? 'Hana' : 'Faye',
      order: ['claude'],
    })
    response = source
    const task = await runtime.action({
      type: 'send',
      threadId,
      text: 'Draft a script for the harbor shoot.',
      requestId: crypto.randomUUID(),
    })
    await expect.poll(() => runtime.taskDetails(task.runId).status).toBe('done')
    const answer = (await runtime.snapshot()).messages.find((m) => m.botId && m.runId === task.runId)
    const viewport = mobile ? { width: 320, height: 680 } : { width: 1360, height: 900 }
    const page = await browser.newPage({
      viewport,
      hasTouch: mobile,
      isMobile: mobile,
      reducedMotion: 'reduce',
      serviceWorkers: 'block',
      colorScheme: mobile ? 'dark' : 'light',
    })
    page.setDefaultTimeout(8000)
    const errors = [],
      sends = []
    page.on('pageerror', (e) => errors.push(e.message))
    await page.route('**/*', (route) => {
      const req = route.request(),
        url = new URL(req.url())
      if (url.origin !== origin) {
        errors.push('External request')
        return route.abort()
      }
      if (url.pathname === '/api/action') sends.push(req.postDataJSON())
      return route.continue()
    })
    const draft = 'Secret unsent draft'
    const composer = page.getByRole('textbox', { name: 'Message', exact: true })
    const panel = page.locator('.pg-panel'),
      paper = panel.locator('.pg-paper')
    const btn = (name, root = panel) => root.getByRole('button', { name, exact: true })
    const press = (el) => (mobile ? el.tap() : el.click())
    const card = 'Open page · Harbor launch'
    const label = mobile ? 'phone' : 'desktop'
    const shot = async (id) => {
      assert.deepEqual(
        await panel.evaluate((el) =>
          [el, ...el.querySelectorAll('.pg-bar,.pg-footer,.pg-tools,.pg-reader,.pg-editor,.pg-options')]
            .filter((n) => n.scrollWidth > n.clientWidth + 1)
            .map((n) => n.className),
        ),
        [],
      )
      if (process.env.RGOS_SCREENSHOTS)
        await page.screenshot({
          animations: 'disabled',
          path: process.env.RGOS_SCREENSHOTS + '/page-' + id + '-' + label + '.png',
        })
    }
    const address = origin + '/n/' + threadId
    await page.addInitScript(() =>
      localStorage.setItem('rgos.preferences.v1', JSON.stringify({ theme: 'system' })),
    )
    // Do not modify system clipboard or launch a physical print session.
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          writeText: async (text) => {
            window.testCopy = text
          },
        },
      })
      window.print = () => {
        window.testPrint = true
      }
    })
    await page.goto(address)
    await composer.fill(draft)
    await expect(page.locator('.is-page .answer')).toHaveCount(0)
    if (process.env.RGOS_SCREENSHOTS)
      await page.screenshot({ path: process.env.RGOS_SCREENSHOTS + '/card-' + label + '.png' })
    await press(btn('Read page in chat', page))
    await expect(page.getByRole('log').getByRole('table')).toBeVisible()
    await press(btn('Collapse page in chat', page))
    await expect(page.getByRole('log').getByRole('table')).toHaveCount(0)
    await press(btn(card, page))
    await expect(panel).toBeVisible()
    await expect(page).toHaveURL(address + '#p-' + answer.id)
    await expect(paper.getByRole('table')).toBeVisible()
    await press(btn('Copy original page link'))
    assert.equal(await page.evaluate(() => window.testCopy), page.url())
    await press(btn('Copy Markdown'))
    assert.equal(await page.evaluate(() => window.testCopy), source)
    await shot('original')
    if (!mobile) {
      await expect(composer).toBeVisible()
      const grip = panel.getByRole('separator', { name: 'Resize page' })
      const start = await grip.boundingBox()
      const initial = (await panel.boundingBox()).width
      await page.mouse.move(start.x + 6, start.y + 200)
      await page.mouse.down()
      await page.mouse.move(start.x - 94, start.y + 200, { steps: 8 })
      await page.mouse.up()
      await expect.poll(async () => (await panel.boundingBox()).width).toBe(initial + 100)
      await grip.press('ArrowRight')
      await expect.poll(async () => (await panel.boundingBox()).width).toBe(initial + 76)
      await grip.press('End')
      await expect(composer).toBeInViewport()
      assert((await page.locator('.chat').boundingBox()).width >= 372)
      await shot('wide')
      await grip.press('ArrowRight')
      const savedWidth = (await panel.boundingBox()).width
      await press(btn('Expand page'))
      await expect(page.getByRole('dialog', { name: 'Page · Harbor launch' })).toBeVisible()
      await shot('full')
      await press(btn('Show beside chat'))
      await expect.poll(async () => (await panel.boundingBox()).width).toBe(savedWidth)
    }
    await press(btn('Ask for edits'))
    const selection = panel.getByLabel('Section to revise')
    await expect(selection.locator('option')).toHaveCount(5)
    await expect(selection).toHaveValue('-1')
    await selection.selectOption('1')
    await panel.getByLabel('Edit request', { exact: true }).fill('Move this to the lighthouse at dusk.')
    await shot('edit')
    const pending = Promise.withResolvers()
    response = pending.promise
    await press(btn('Send edit request'))
    await expect(btn('Stop')).toBeVisible()
    await press(btn('Back to chat'))
    await expect(composer).toHaveValue(draft)
    await press(btn(card, page))
    await expect(btn('Stop')).toBeVisible()
    pending.resolve(revision)
    await expect(btn('Keep edit')).toBeEnabled()
    assert.equal(sends.length, 1)
    assert.equal(sends[0].replyTo, answer.id)
    assert.equal(source.slice(...sends[0].quoteRange), opening)
    assert(!JSON.stringify(sends[0]).includes(draft))
    await expect(paper).toContainText('lighthouse')
    await expect(paper).toContainText('East pier')
    await expect(paper).toContainText('overnight crew')
    await press(btn('Show original'))
    await expect(paper).toContainText('ferry')
    await press(btn('Show edit'))
    await shot('review')
    if (mobile) {
      await page.setViewportSize({ width: 667, height: 320 })
      await shot('landscape')
      await page.setViewportSize(viewport)
    }
    await press(btn('Keep edit'))
    const download = page.waitForEvent('download')
    await press(btn('Download Markdown'))
    const file = await download
    assert.equal(readFileSync(await file.path(), 'utf8'), edited)
    await press(btn('Print or save PDF'))
    assert.equal(await page.evaluate(() => window.testPrint), true)
    await page.emulateMedia({ media: 'print' })
    await expect(paper).toBeVisible()
    await expect(page.locator('.chat')).toBeHidden()
    await expect(panel.locator('.pg-footer')).toBeHidden()
    if (!wk && !mobile && process.env.RGOS_SCREENSHOTS)
      await page.pdf({ path: process.env.RGOS_SCREENSHOTS + '/page-print.pdf', format: 'A4' })
    await page.emulateMedia({ media: 'screen' })
    await press(btn('Save'))
    const saveDialog = page.getByRole('dialog', { name: 'Save document', exact: true })
    if (!mobile) {
      const name = saveDialog.getByLabel('Name', { exact: true })
      await name.fill('Coastal brief')
      await page.setViewportSize({ width: 1060, height: 780 })
      await expect(name).toHaveValue('Coastal brief')
      await page.setViewportSize(viewport)
      await expect(name).toHaveValue('Coastal brief')
    }
    await press(btn('Save document', saveDialog))
    await expect(btn('Saved · v1')).toBeVisible()
    const [saved] = runtime.documents({ action: 'list', threadId }).documents
    if (!mobile) assert.equal(saved.name, 'Coastal brief')
    assert.equal(
      runtime.documents({ action: 'read', threadId, id: saved.id, revision: 1 }).document.text,
      edited,
    )
    await press(btn('Close page'))
    await expect(composer).toHaveValue(draft)
    await press(page.locator('#details-toggle'))
    const details = page.locator('#chat-details')
    await press(details.getByRole('tab', { name: 'Library' }))
    await press(btn(card, details))
    await expect(paper).toContainText('lighthouse')
    const editedMessage = (await runtime.snapshot()).messages.find(
      (m) => m.botId && m.text === revision && m.threadId === threadId,
    )
    await runtime.action({ type: 'setRecall', runId: editedMessage.runId, excluded: true })
    await expect(btn('Ask for edits')).toHaveCount(0)
    await press(btn('Undo page edit'))
    await expect(paper).toContainText('ferry')
    await expect(btn('Ask for edits')).toBeEnabled()
    await press(btn('Ask for edits'))
    await selection.selectOption('-1')
    const edit = panel.getByLabel('Edit request', { exact: true })
    await edit.fill('Shorten the entire brief.')
    await page.route('**/api/action', (r) => r.fulfill({ status: 503, json: { error: 'Offline' } }), {
      times: 1,
    })
    await press(btn('Send edit request'))
    await press(btn('Back to edit'))
    await expect(edit).toHaveValue('Shorten the entire brief.')
    response = '# Short brief\n\nOne sentence.'
    await press(btn('Send edit request'))
    await expect(btn('Keep edit')).toBeEnabled()
    assert.equal(sends[1].quoteRange, undefined)
    assert.equal(sends[1].replyTo, answer.id)
    await press(btn('Keep edit'))
    await expect(paper).toContainText('One sentence.')
    await expect(paper).not.toContainText('East pier')
    await press(btn('Undo page edit'))
    await expect(paper).toContainText('East pier')
    await runtime.action({ type: 'setRecall', runId: task.runId, excluded: true })
    await expect(btn('Ask for edits')).toHaveCount(0)
    await page.reload()
    await expect(paper).toContainText('ferry')
    assert.equal((await runtime.snapshot()).messages.find((m) => m.id === answer.id).text, source)
    await press(btn('Close page'))
    // A reference in a later section must remain attached to its safe link.
    response =
      '# ' + '🪴'.repeat(45) + '\n\n[Crew brief][file]\n\n## Opening\n\n[file]: https://example.org/private'
    const ref = await runtime.action({
      type: 'send',
      threadId,
      text: 'Reference card',
      requestId: crypto.randomUUID(),
    })
    await expect.poll(() => runtime.taskDetails(ref.runId).status).toBe('done')
    await page.goto(address)
    await btn('Message actions', page.getByRole('article').last()).press('Enter')
    await press(page.getByRole('menuitem', { name: 'Open as page', exact: true }))
    await expect(btn('Crew brief')).toBeVisible()
    await press(btn('Save'))
    await expect(btn('Save document', saveDialog)).toBeEnabled()
    await press(btn('Close', saveDialog))
    await press(btn('Ask for edits'))
    await expect(panel.getByLabel('Edit request', { exact: true })).toBeVisible()
    await expect(selection).toHaveCount(0)
    assert.deepEqual(errors, [])
    await page.close()
  }
  console.log(
    'PASS  Pages • private links, section quotes, background edits, review, save, print isolation, download, undo, Library and drafts in ' +
      (wk ? 'WebKit' : 'Chrome'),
  )
} finally {
  await browser?.close()
  server.closeAllConnections()
  server.close()
  runtime.close()
}
