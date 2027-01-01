import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import process from 'node:process'
import { chromium, expect, webkit } from '@playwright/test'
import { createApp } from '../../rgos/server/http.mjs'
import { createRuntime } from '../../rgos/server/runtime.mjs'
import { PROVIDERS } from '../../rgos/server/providers.mjs'

// Private fixture only. Model output supplies the original message and all
// later saves pass through the same authenticated API as the installed UI.
const source = '# Storyboard\n\nA quiet morning over the bay.'
const title = 'Coastal film treatment'
const first =
  source +
  '\n\n## Opening sequence\n\n- Dawn over the harbour\n- Wide shot from the pier\n\n**Sound** · Waves and gulls.'
const nextText = first + '\n\n## Second act\n\nFollow the ferry.'
const conflict = 'Draft from another tab'
const copyTitle = 'Alternate ending'
const wk = process.env.RGOS_WEBKIT === '1'
let calls = 0
const runtime = createRuntime({
  path: ':memory:',
  memoryOptions: { env: {} },
  availability: async () => Object.fromEntries(PROVIDERS.map((id) => [id, { ready: true }])),
  runWithFallback: async ([provider]) => {
    calls++
    return { provider, text: source }
  },
})
const server = createApp({
  runtime,
  push: { publicKey: null },
  subscribe: () => () => {},
  dist: process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url)),
})
let browser
try {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  const create = (name) => runtime.action({ type: 'createBot', name, order: ['claude'] })
  const other = await create('Pilot')
  browser = wk
    ? await webkit.launch({ headless: true })
    : await chromium.launch({ headless: true })
  for (const mobile of [false, true]) {
    const { threadId } = await create(mobile ? 'Luna' : 'Studio')
    const task = await runtime.action({
      type: 'send',
      threadId,
      text: 'Draft a storyboard.',
      requestId: crypto.randomUUID(),
    })
    await expect.poll(() => runtime.taskDetails(task.runId).status).toBe('done')
    const start = calls
    const page = await browser.newPage({
      viewport: mobile ? { width: 320, height: 680 } : { width: 1340, height: 880 },
      isMobile: mobile,
      hasTouch: mobile,
      serviceWorkers: 'block',
      reducedMotion: 'reduce',
      colorScheme: mobile ? 'dark' : 'light',
    })
    page.setDefaultTimeout(8500)
    const errors = [],
      saves = []
    page.on('pageerror', (e) => errors.push(e.message))
    await page.route('**/*', async (route) => {
      const req = route.request()
      // Drafts are kept by default. Their key request carries no text or files.
      if (req.url() === origin + '/api/draft-recovery' && req.postData() === '{"action":"unlock"}')
        return route.continue()
      if (new URL(req.url()).origin !== origin) {
        errors.push('Off-origin network request')
        return route.abort()
      }
      if (req.method() === 'GET') return route.continue()
      if (req.url() !== origin + '/api/documents') {
        errors.push('Unexpected mutation')
        return route.abort()
      }
      if (req.postDataJSON().action === 'save') {
        saves.push(req.postDataJSON())
        if (saves.length === 1) {
          const acknowledged = await route.fetch()
          assert.equal(acknowledged.status(), 200)
          await acknowledged.dispose()
          return route.abort('failed')
        }
      }
      return route.continue()
    })
    const panel = (name) => page.getByRole('dialog', { name, exact: true })
    const canvas = panel('Writing canvas')
    const confirm = panel('Save document')
    const library = panel('Documents')
    const versions = panel('Version history')
    const btn = (name, root = canvas) => root.getByRole('button', { name, exact: true })
    const press = (loc) => (mobile ? loc.tap() : loc.click())
    const editor = canvas.getByLabel('Markdown editor')
    const composer = page.getByRole('textbox', { name: 'Message', exact: true })
    const draft = 'Private draft, still unsent'
    const shelf = async () => {
      await press(btn('Chat tools', page))
      await press(page.getByRole('menuitem', { name: 'Documents', exact: true }))
      await expect(library).toBeVisible()
    }
    const ask = async () => {
      await press(btn('Save document'))
      await expect(confirm).toBeVisible()
    }
    const snapshot = (id, revision) => runtime.documents({ action: 'read', threadId, id, revision }).document
    const shot = async (root, label) => {
      assert.deepEqual(
        await root.evaluate((el) =>
          [el, ...el.querySelectorAll('.rp-body,.wc-head,.wc-tools,.wc-files,footer,.doc-row')]
            .filter((n) => n.scrollWidth > n.clientWidth + 1)
            .map((n) => n.className),
        ),
        [],
      )
      if (process.env.RGOS_SCREENSHOTS)
        await page.screenshot({
          animations: 'disabled',
          path:
            process.env.RGOS_SCREENSHOTS +
            '/documents-' +
            label +
            '-' +
            (mobile ? 'phone' : 'desktop') +
            '.png',
        })
    }
    const address = origin + '/n/' + threadId
    await page.goto(address)
    await composer.fill(draft)
    await btn('Message actions', page.getByRole('article').last()).press('Enter')
    await press(page.getByRole('menuitem', { name: 'Open in canvas', exact: true }))
    await expect(editor).toHaveValue(source)
    await editor.fill(first)
    await canvas.getByLabel('Document name').fill(title)
    await ask()
    await press(btn('Close', confirm))
    assert.equal(saves.length, 0)
    if (mobile) await ask()
    else await editor.press('Control+s')
    await shot(confirm, 'save')
    await press(btn('Save document', confirm))
    await expect(confirm.getByRole('alert')).toContainText('No confirmation received')
    await press(btn('Save document', confirm))
    await expect(canvas.getByRole('status')).toContainText('Saved · Version 1')
    assert.equal(saves.length, 2)
    assert.deepEqual(saves[0], saves[1])
    const [record] = runtime.documents({ action: 'list', threadId }).documents
    assert.equal(snapshot(record.id, 1).text, first)
    await shot(canvas, 'canvas')
    await press(btn('Close canvas'))
    await expect(composer).toHaveValue(draft)
    await page.reload()
    await shelf()
    await press(btn('Open ' + title, library))
    await expect(editor).toHaveValue(first)
    await editor.fill(nextText)
    await ask()
    await press(btn('Save version 2', confirm))
    await expect(canvas.getByRole('status')).toContainText('Version 2')
    const recovery = panel('Draft in this tab')
    await editor.fill('Edits held only in this tab')
    await press(btn('Close canvas'))
    await press(btn('Keep in tab', panel('Keep your edits?')))
    await shelf()
    await press(btn('Open ' + title, library))
    await press(btn('Continue draft', recovery))
    await expect(editor).toHaveValue('Edits held only in this tab')
    await press(btn('Close canvas'))
    await shelf()
    await press(btn('History for ' + title, library))
    await press(btn('Open version 2', versions))
    await press(btn('Discard tab edits', recovery))
    await expect(editor).toHaveValue(nextText)
    assert.equal(snapshot(record.id, 2).text, nextText)
    await press(btn('Close canvas'))
    await shelf()
    await press(btn('History for ' + title, library))
    await expect(btn('Open version 2', versions)).toBeVisible()
    await shot(versions, 'history')
    await press(btn('Open version 1', versions))
    await expect(editor).toHaveValue(first)
    await ask()
    await expect(confirm).toContainText('started from version 1')
    await press(btn('Save version 3', confirm))
    await expect(canvas.getByRole('status')).toContainText('Version 3')
    assert.equal(snapshot(record.id, 2).text, nextText)
    assert.equal(snapshot(record.id, 3).text, first)
    // An independent owner tab replaces the head while this editor is open.
    runtime.documents({
      ...saves[0],
      id: record.id,
      expected: 3,
      text: conflict,
      requestId: crypto.randomUUID(),
    })
    const local = 'A different ending 🧭\n\n' + '{\\field\\object EMBEDDED}'
    await editor.fill(local)
    await ask()
    await press(btn('Save version 4', confirm))
    await expect(confirm.getByRole('alert')).toContainText('Another version')
    await expect(btn('Save version 4', confirm)).toHaveCount(0)
    await confirm.getByLabel('Name', { exact: true }).fill(copyTitle)
    await press(btn('Save a copy', confirm))
    await expect(canvas.getByRole('status')).toContainText('Version 1')
    assert.equal(snapshot(record.id, 4).text, conflict)
    const download = page.waitForEvent('download')
    await press(btn('Download RTF'))
    const file = await download
    assert.equal(file.suggestedFilename(), copyTitle + '.rtf')
    const rtf = readFileSync(await file.path(), 'utf8')
    assert.ok(rtf.startsWith('{\\rtf1') && rtf.includes('\\u-') && rtf.includes('EMBEDDED'))
    assert.ok(!rtf.includes('\\field') && !rtf.includes('\\object'))
    await press(btn('Close canvas'))
    await shelf()
    await expect(btn('Open ' + title, library)).toBeVisible()
    await shot(library, 'library')
    const search = library.getByRole('searchbox', { name: 'Find a document' })
    await search.fill('ALTER')
    await expect(btn('Open ' + title, library)).toHaveCount(0)
    await press(btn('Open ' + copyTitle, library))
    await expect(editor).toHaveValue(local)
    await press(btn('Attach to draft'))
    await expect(page.locator('.file-chip')).toHaveCount(1)
    await expect(page.locator('.file-chip')).toContainText(copyTitle + '.md')
    await shelf()
    await press(btn('New document', library))
    await expect(editor).toHaveValue('')
    await expect(btn('Save document')).toBeDisabled()
    await editor.fill('A private sketch')
    await press(btn('Close canvas'))
    await press(btn('Keep in tab', panel('Keep your edits?')))
    await shelf()
    await press(btn('Continue draft', library))
    await expect(editor).toHaveValue('A private sketch')
    await ask()
    await confirm.getByLabel('Name', { exact: true }).fill('Sketch')
    await press(btn('Save document', confirm))
    await expect(canvas.getByRole('status')).toContainText('Saved · Version 1')
    await press(btn('Close canvas'))
    await shelf()
    await expect(btn('New document', library)).toBeVisible()
    await press(btn('Close', library))
    const persisted = await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]))
    assert.ok(!persisted.includes(copyTitle) && !persisted.includes(title) && !persisted.includes('EMBEDDED'))
    await page.goto(origin + '/n/' + other.threadId)
    await shelf()
    await expect(library).toContainText('No saved documents')
    assert.equal(calls, start)
    const state = await runtime.snapshot()
    assert.equal(state.messages.filter((m) => m.threadId === threadId).length, 2)
    assert.equal(state.messages.find((m) => m.threadId === threadId && m.botId).text, source)
    assert.deepEqual(errors, [])
    await page.close()
  }
  console.log(
    'PASS  Private documents, explicit saves, replay, history, restore, conflict copy, RTF, drafts, chat isolation in ' +
      (wk ? 'WebKit' : 'Chrome'),
  )
} finally {
  await browser?.close()
  server.closeAllConnections()
  server.close()
  runtime.close()
}
