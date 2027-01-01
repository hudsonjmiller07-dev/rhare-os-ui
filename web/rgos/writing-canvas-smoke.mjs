// Disposable real chat with a synthetic answer. Downloads are read only inside
// the browser's test context, clipboard writes stay in the test page.
import { chromium, expect, webkit } from '@playwright/test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createApp } from '../../rgos/server/http.mjs'
import { createRuntime } from '../../rgos/server/runtime.mjs'
import { PROVIDERS } from '../../rgos/server/providers.mjs'

const source = [
  '# Field notes',
  '',
  'The **first draft** needs a clearer ending.',
  '',
  '## Review list',
  '',
  '- Check the opening',
  '- Confirm the date',
  '- Read [the brief](https://example.org/brief)',
  '',
  '> Keep the intro short.',
  '',
  '![Omitted image](https://example.org/private.png)',
  '',
  '<img src=x onerror=alert(1)>',
].join('\n')
const revised = '# Private revision\n\nFirst **cut** for Lea.\n\n- Review sound\n- Approve color'
const runtime = createRuntime({
  path: ':memory:',
  memoryOptions: { env: {} },
  availability: async () => Object.fromEntries(PROVIDERS.map((id) => [id, { ready: true }])),
  runWithFallback: async ([provider]) => ({ provider, text: source }),
})
const server = createApp({
  runtime,
  push: { publicKey: null },
  dist: process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url)),
  subscribe: () => () => {},
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
const wk = process.env.RGOS_WEBKIT === '1'
let browser
try {
  const { threadId } = await runtime.action({ type: 'createBot', name: 'Editor', order: PROVIDERS })
  const task = await runtime.action({
    type: 'send',
    threadId,
    text: 'Give me a draft.',
    requestId: crypto.randomUUID(),
  })
  await expect.poll(() => runtime.taskDetails(task.runId).status).toBe('done')
  browser = wk
    ? await webkit.launch({ headless: true })
    : await chromium.launch({ headless: true })
  for (const width of [1280, 320]) {
    const mobile = width === 320
    const page = await browser.newPage({
      viewport: { width, height: mobile ? 680 : 860 },
      isMobile: mobile,
      hasTouch: mobile,
      serviceWorkers: 'block',
      reducedMotion: 'reduce',
    })
    const errors = []
    page.setDefaultTimeout(5000)
    page.on('pageerror', (e) => errors.push(e.message))
    await page.route('**/*', (route) => {
      const req = route.request(),
        url = new URL(req.url())
      // Drafts are kept by default. Their key request carries no text or files.
      if (req.url() === origin + '/api/draft-recovery' && req.postData() === '{"action":"unlock"}')
        return route.continue()
      if (url.origin === origin && req.method() === 'GET') return route.continue()
      errors.push('Unexpected external access or write')
      return route.abort()
    })
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          writeText: async (text) => {
            if (window.noClipboard) throw Error('denied')
            window.testCopy = text
          },
        },
      })
    })
    const dialog = page.getByRole('dialog', { name: 'Writing canvas', exact: true })
    const btn = (name, root = dialog) => root.getByRole('button', { name, exact: true })
    const input = (name) => dialog.getByRole('textbox', { name, exact: true })
    const click = (loc) => (mobile ? loc.tap() : loc.click())
    const article = page.getByRole('article').last()
    const actions = btn('Message actions', article)
    const editor = input('Markdown editor')
    const preview = dialog.getByRole('region', { name: 'Formatted preview' })
    const field = page.getByRole('textbox', { name: 'Message', exact: true })
    const confirm = page.getByRole('dialog', { name: 'Keep your edits?' })
    const key = (name) => page.keyboard.press(name)
    async function open(owner = false) {
      await expect(dialog).toHaveCount(0)
      await page.evaluate(
        () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
      )
      const source = owner ? btn('Message actions', page.getByRole('article').first()) : actions
      const opt = page.getByRole('menuitem', { name: 'Open in canvas', exact: true })
      if (mobile) {
        await source.press('Enter')
        await click(opt)
      } else {
        await source.press('Enter')
        await opt.press('Enter')
      }
      await expect(dialog).toBeVisible()
      await expect(editor).toBeVisible()
      await expect.poll(() => dialog.evaluate((el) => el.contains(document.activeElement))).toBe(true)
    }
    async function shot(name) {
      const overflow = await dialog.evaluate((d) =>
        [d, ...d.querySelectorAll('.wc-head,.wc-tools,.wc-find,.wc-pages,.wc-source,.wc-paper,footer')]
          .filter((el) => el.scrollWidth > el.clientWidth + 1)
          .map((el) => [el.className, el.scrollWidth, el.clientWidth]),
      )
      assert.deepEqual(overflow, [], name)
      if (process.env.RGOS_SCREENSHOTS)
        await page.screenshot({
          animations: 'disabled',
          path: join(
            process.env.RGOS_SCREENSHOTS,
            'canvas-' + (wk ? 'wk-' : '') + width + '-' + name + '.png',
          ),
        })
    }
    async function download(name, ext) {
      const next = page.waitForEvent('download')
      await click(btn(name))
      const result = await next
      assert.equal(result.suggestedFilename(), 'Review copy.' + ext)
      return readFileSync(await result.path(), 'utf8')
    }
    await page.goto(origin + '/n/' + threadId)
    const draft = 'Unsent thoughts'
    await field.fill(draft)
    await open()
    await expect(editor).toHaveValue(source)
    if (!mobile) await expect(editor).toBeFocused()
    await shot('edit')
    if (mobile) await click(btn('Preview'))
    await expect(preview.getByRole('heading', { name: 'Field notes' })).toBeVisible()
    await expect(preview.locator('img,iframe,object,embed,script,a')).toHaveCount(0)
    await shot('formatted')
    await click(preview.getByRole('button', { name: 'the brief' }))
    await expect(page.getByRole('dialog', { name: 'Open external link?' })).toBeVisible()
    await key('Escape')
    await expect(page.getByRole('dialog', { name: 'Open external link?' })).toHaveCount(0)
    await expect(dialog).toBeVisible()
    if (mobile) await click(btn('Write'))
    for (const shortcut of ['Control+,', 'Control+k', 'Control+2']) {
      await key(shortcut)
      await expect(dialog).toBeVisible()
      await expect(page.getByRole('dialog')).toHaveCount(1)
    }
    await editor.fill('One\nTwo')
    await editor.selectText()
    await click(btn('Bullet list'))
    await expect(editor).toHaveValue('- One\n- Two')
    await click(btn('Bullet list'))
    await expect(editor).toHaveValue('One\nTwo')
    await editor.fill('Draft text')
    await editor.selectText()
    await key('Control+b')
    await expect(editor).toHaveValue('**Draft text**')
    await key('Control+z')
    await expect(editor).toHaveValue('Draft text')
    await key('Control+Shift+z')
    await expect(editor).toHaveValue('**Draft text**')
    await click(btn('Undo'))
    await expect(editor).toHaveValue('Draft text')
    await click(btn('Redo'))
    await expect(editor).toHaveValue('**Draft text**')
    await editor.fill('A [x] then [X] and [x].')
    await key('Control+f')
    const find = input('Find')
    await expect(find).toBeFocused()
    await find.fill('[x]')
    await expect(dialog.locator('.wc-find')).toContainText('1 / 3')
    await find.press('Enter')
    await expect(dialog.locator('.wc-find')).toContainText('2 / 3')
    await input('Replace with').fill('$&')
    await shot('find')
    await click(btn('Replace'))
    await expect(editor).toHaveValue('A [x] then $& and [x].')
    await click(btn('Replace all'))
    await expect(editor).toHaveValue('A $& then $& and $&.')
    await key('Escape')
    await expect(find).toHaveCount(0)
    await expect(editor).toBeFocused()
    await editor.fill('A short line.\n'.repeat(1200) + 'Last match')
    await click(btn('Find and replace'))
    await input('Find').fill('Last match')
    await expect.poll(() => editor.evaluate((el) => el.scrollTop > 5000)).toBe(true)
    await click(btn('Close find'))
    await expect(editor).toBeFocused()
    await editor.fill(revised)
    await input('Document name').fill('Review / copy')
    await click(btn('Copy Markdown'))
    await expect.poll(() => page.evaluate(() => window.testCopy)).toBe(revised)
    await page.evaluate(() => {
      window.noClipboard = true
    })
    await click(btn('Copy Markdown'))
    await expect(dialog.getByRole('alert')).toContainText('Clipboard unavailable')
    await expect(editor).toBeFocused()
    await expect
      .poll(() => editor.evaluate((el) => el.value.slice(el.selectionStart, el.selectionEnd)))
      .toBe(revised)
    await page.evaluate(() => {
      window.noClipboard = false
    })
    assert.equal(await download('Download Markdown', 'md'), revised)
    const plain = await download('Download text', 'txt')
    assert.match(plain, /First cut for Lea/)
    assert.doesNotMatch(plain, /\*\*|# Private/)
    await key('Escape')
    await expect(confirm).toBeVisible()
    await key('Escape')
    await expect(confirm).toHaveCount(0)
    await expect(editor).toHaveValue(revised)
    await click(btn('Close canvas'))
    await click(btn('Keep in tab', confirm))
    await expect(dialog).toHaveCount(0)
    await expect(field).toHaveValue(draft)
    await expect(article).toContainText('first draft')
    if (!mobile) await expect(actions).toBeFocused()
    await open(true)
    await expect(editor).toHaveValue('Give me a draft.')
    await click(btn('Close canvas'))
    await open()
    await expect(editor).toHaveValue(revised)
    await editor.fill('Do not keep this')
    await key('Escape')
    await click(btn('Discard latest edits', confirm))
    await open()
    await expect(editor).toHaveValue(revised)
    await click(btn('Attach to draft'))
    await expect(dialog).toHaveCount(0)
    await expect(field).toHaveValue(draft)
    await expect(btn('Remove Review copy.md', page)).toBeVisible()
    await click(btn('Read Review copy.md', page))
    await expect(page.getByRole('textbox', { name: 'Text to add', exact: true })).toHaveValue(revised)
    await key('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await open()
    await click(btn('Append text'))
    await expect(field).toHaveValue(draft + '\n\n' + revised)
    await expect(page.locator('.file-chip')).toHaveCount(1)
    await page.getByLabel('Choose attachments').setInputFiles(
      Array.from({ length: 99 }, (_, i) => ({
        name: 'Extra ' + i + '.txt',
        mimeType: 'text/plain',
        buffer: Buffer.from('fixture'),
      })),
    )
    await expect(page.locator('.file-chip')).toHaveCount(100)
    await open()
    await expect(btn('Attach to draft')).toBeDisabled()
    await expect(dialog).toContainText('remove a draft attachment')
    await editor.fill('z'.repeat(16000))
    await click(btn('Append text'))
    await expect(dialog.getByRole('alert')).toContainText('enough room')
    await page.setViewportSize({ width: 667, height: 320 })
    await click(btn('Find and replace'))
    await expect(btn('Attach to draft')).toBeInViewport({ ratio: 1 })
    await shot('landscape')
    await click(btn('Close canvas'))
    await click(btn('Discard latest edits', confirm))
    await expect(field).toHaveValue(draft + '\n\n' + revised)
    const persisted = await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]))
    assert.doesNotMatch(persisted, /Private revision|Do not keep|Review copy/)
    await page.reload()
    await open()
    await expect(editor).toHaveValue(source)
    await click(btn('Close canvas'))
    assert.deepEqual(errors, [])
    await page.close()
  }
  assert.equal((await runtime.snapshot()).messages.length, 2)
  console.log(
    'PASS: ' +
      (wk ? 'WebKit' : 'Chrome') +
      ' writing canvas, safe preview, editing, undo, literal find, downloads, recovery and unsent draft.',
  )
} finally {
  await browser?.close()
  server.closeAllConnections()
  server.close()
  runtime.close()
}
