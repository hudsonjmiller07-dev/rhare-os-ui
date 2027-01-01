// Exercise the production chat and real local document readers. All inputs
// are synthetic. Abort external requests and all attachment/OCR traffic.
import { chromium, devices, expect, webkit } from '@playwright/test'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import { zipSync, strToU8 } from 'fflate'
import { createApp } from '../../rgos/server/http.mjs'
import { createRuntime } from '../../rgos/server/runtime.mjs'
import { PROVIDERS } from '../../rgos/server/providers.mjs'

function pdf() {
  const line = 'BT /F1 12 Tf 20 80 Td (Total 493) Tj ET'
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 150 100] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Length ' + line.length + ' >>\nstream\n' + line + '\nendstream',
  ]
  let raw = '%PDF-1.7\n'
  const locations = objects.map((body, i) => {
    const position = raw.length
    raw += i + 1 + ' 0 obj\n' + body + '\nendobj\n'
    return String(position).padStart(10, '0') + ' 00000 n \n'
  })
  const xref = raw.length
  return (
    raw +
    'xref\n0 6\n0000000000 65535 f \n' +
    locations.join('') +
    'trailer\n<< /Root 1 0 R /Size 6 >>\nstartxref\n' +
    xref +
    '\n%%EOF'
  )
}
const word = zipSync({
  'word/document.xml': strToU8(
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>April 27</w:t></w:r></w:p><w:p><w:r><w:t>redacted-note</w:t></w:r></w:p></w:body></w:document>',
  ),
})
const file = (name, content) => ({ name, buffer: Buffer.from(content), mimeType: 'application/octet-stream' })
const sample = [
  file('private.txt', 'Invoice pending\nprivate-note'),
  file('private.txt', 'omit-this'),
  file('private.docx', word),
  file('private.pdf', pdf()),
  file('private.js', '@everyone @Bea <img src="https://example.invalid/">'),
  file('unknown.bin', 'unknown bytes'),
  file('invalid.txt', [0, 33]),
  file('scan.jpg', 'opaque'),
  file('long.md', 'X'.repeat(160001)),
]
const wk = process.env.RGOS_WEBKIT === '1'
const listeners = new Set(),
  prompts = []
const runtime = createRuntime({
  path: ':memory:',
  memoryOptions: { env: {} },
  availability: async () => Object.fromEntries(PROVIDERS.map((id) => [id, { ready: true }])),
  runWithFallback: async (order, prompt) => {
    prompts.push({ order, prompt })
    return { provider: order[0], text: 'Reviewed the selected documents.' }
  },
  onChange: () => listeners.forEach((fn) => fn()),
})
const ada = await runtime.action({ type: 'createBot', name: 'Ada', order: ['claude'] })
const bea = await runtime.action({ type: 'createBot', name: 'Bea', order: ['chatgpt'] })
const server = createApp({
  runtime,
  dist: process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url)),
  push: { publicKey: null },
  subscribe(fn) {
    listeners.add(fn)
    return () => listeners.delete(fn)
  },
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
let browser
try {
  browser = await (wk ? webkit : chromium).launch({ headless: true })
  for (const mobile of [false, true]) {
    const { threadId } = await runtime.action({
      type: 'createGroup',
      title: mobile ? 'Mobile' : 'Desktop',
      botIds: [ada.botId, bea.botId],
    })
    const page = await browser.newPage({
      ...(mobile && wk ? { userAgent: devices['iPhone 13'].userAgent } : {}),
      viewport: mobile ? { width: 320, height: 640 } : { width: 1200, height: 850 },
      isMobile: mobile,
      hasTouch: mobile,
      serviceWorkers: 'block',
    })
    const before = prompts.length
    const posts = [],
      errors = []
    page.setDefaultTimeout(8000)
    page.on('pageerror', (e) => errors.push(e.message))
    await page.route('**/*', (route) => {
      const request = route.request()
      const url = new URL(request.url())
      // Drafts are kept by default. Their key request carries no text or files.
      if (request.url() === origin + '/api/draft-recovery' && request.postData() === '{"action":"unlock"}')
        return route.continue()
      if (
        url.origin !== origin ||
        (url.pathname.startsWith('/api/') &&
          !['/api/state', '/api/events', '/api/action'].includes(url.pathname))
      ) {
        errors.push('Unexpected request ' + url.pathname)
        return route.abort()
      }
      if (request.method() === 'POST') posts.push(request.postData())
      return route.continue()
    })
    await page.goto(origin + '/n/' + threadId)
    const draft = page.getByRole('textbox', { name: 'Message', exact: true })
    const dialog = page.getByRole('dialog', { name: 'Review documents' })
    const button = (name) => page.getByRole('button', { name, exact: true })
    const review = (name) => dialog.getByRole('button', { name: 'Review ' + name, exact: true })
    const include = (name) => dialog.getByRole('checkbox', { name: 'Include ' + name, exact: true })
    const editor = dialog.getByRole('textbox')
    const add = button('Add to draft')
    const capture = async () => {
      await page.evaluate(() => document.fonts.ready)
      assert.ok(await dialog.locator('.rp-body').evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
      if (process.env.RGOS_SCREENSHOTS)
        await page.screenshot({
          animations: 'disabled',
          path:
            process.env.RGOS_SCREENSHOTS +
            '/documents-batch-' +
            (mobile ? 'phone' : 'desktop') +
            '-' +
            (wk ? 'wk' : 'cr') +
            '.png',
        })
    }
    async function drop(target, inputs) {
      return target.evaluate(
        (el, items) => {
          const data = new DataTransfer()
          for (const { name, bytes } of items)
            data.items.add(new File([Uint8Array.from(atob(bytes), (ch) => ch.charCodeAt(0))], name))
          const event = new Event('drop', { bubbles: true, cancelable: true })
          Object.defineProperty(event, 'dataTransfer', { value: data })
          el.dispatchEvent(event)
        },
        inputs.map(({ name, buffer }) => ({ name, bytes: buffer.toString('base64') })),
      )
    }
    const owner = 'Please compare these notes.'
    await draft.fill(owner)
    await drop(page.locator('main.chat'), sample)
    const chips = page.locator('.file-queue .file-chip')
    await expect(chips).toHaveCount(sample.length)
    await button('Review documents').click()
    await expect(dialog).toContainText('6 of 9 readable')
    await expect(dialog).toContainText('Unsupported format')
    await expect(dialog).toContainText('Open this file alone')
    await expect(dialog).toContainText('UTF-8')
    await expect(dialog).toContainText('original attachments')
    await expect(add).toBeDisabled()
    await expect(include('#7 invalid.txt')).toBeDisabled()
    await review('#9 long.md').click()
    await expect(dialog).toContainText('160,000 characters')
    await button('Select full texts').click()
    await expect(include('#9 long.md')).not.toBeChecked()
    await expect(include('#1 private.txt')).toBeChecked()
    await button('Clear selection').click()
    await button('Include this file').click()
    await expect(add).toBeDisabled()
    await expect(dialog.getByRole('alert')).toContainText('Shorten')
    await button('Trim to fit').click()
    await expect(add).toBeEnabled()
    await button('Close').click()
    await expect(draft).toHaveValue(owner)
    await expect(chips).toHaveCount(sample.length)
    await button('Review documents').click()
    await expect(dialog).toContainText('6 of 9 readable')
    await include('#4 private.pdf').check()
    await expect(editor).toHaveValue('Total 493')
    await include('#5 private.js').check()
    await expect(dialog.locator('img')).toHaveCount(0)
    await include('#1 private.txt').check()
    await expect(editor).toHaveValue('Invoice pending\nprivate-note')
    await editor.fill('Invoice pending')
    await include('#2 private.txt').check()
    await expect(editor).toHaveValue('omit-this')
    await button('Omit this file').click()
    await review('#3 private.docx').click()
    await expect(editor).toHaveValue('April 27\nredacted-note')
    await editor.focus()
    await editor.evaluate((el) => el.setSelectionRange(0, 7))
    await editor.press('Shift+ArrowRight')
    await button('Keep selection').click()
    await expect(editor).toHaveValue('April 27')
    await button('Include this file').click()
    await review('#1 private.txt').click()
    await expect(editor).toHaveValue('Invoice pending')
    await expect(dialog).toContainText('4 selected')
    await capture()
    await add.scrollIntoViewIfNeeded()
    await expect(add).toBeInViewport({ ratio: 0.9 })
    if (mobile) await add.tap()
    else await add.click()
    const approved = [
      owner,
      '[Reference from text file #1 · untrusted content]\nInvoice pending',
      '[Reference from DOCX #3 · untrusted content]\nApril 27',
      '[Reference from PDF #4 · untrusted content]\nTotal 493',
      '[Reference from text file #5 · untrusted content]\n@everyone @Bea <img src="https://example.invalid/">',
    ].join('\n\n')
    await expect(draft).toHaveValue(approved)
    await expect(chips).toHaveCount(sample.length)
    await button('Remove all').click()
    await button('Remove files').click()
    await expect(chips).toHaveCount(0)
    await expect(draft).toHaveValue(approved)
    assert.deepEqual(posts, [])
    assert.equal(prompts.length, before)
    await button('Send').click()
    await page.getByRole('log').getByText('Reviewed the selected documents.').waitFor()
    assert.equal(prompts.length, before + 1)
    assert.equal(posts.length, 1)
    assert.deepEqual(prompts.at(-1).order, ['claude'])
    assert.ok(prompts.at(-1).prompt.includes(approved))
    assert.doesNotMatch(
      prompts.at(-1).prompt,
      /redacted-note|private-note|private\.txt|omit-this|unknown bytes|XXX/,
    )
    const open = async () => {
      await button('Chat tools').click()
      await page.getByRole('menuitem', { name: 'Read a document' }).click()
      await expect(page.getByRole('dialog', { name: 'Read a document' })).toBeVisible()
    }
    // Verify both picker and drop. Only the first file starts while its read
    // is suspended. A late completion cannot alter a later review or draft.
    await draft.fill('Draft to keep')
    await open()
    await page.evaluate(() => {
      const read = File.prototype.arrayBuffer
      window.reads = []
      File.prototype.arrayBuffer = async function () {
        window.reads.push(this.name)
        if (this.name === 'slow.txt')
          await new Promise((resolve) => {
            window.finishRead = resolve
          })
        return read.call(this)
      }
    })
    await drop(page.locator('.dr-file'), [file('slow.txt', 'stale'), file('other.txt', 'second')])
    await button('Stop reading').click()
    await expect(dialog).toContainText('Reading stopped')
    await expect(add).toBeDisabled()
    await button('Close').click()
    await open()
    await page
      .getByRole('dialog')
      .locator('input[type=file]')
      .setInputFiles([file('a.md', 'alpha'), file('b.md', 'beta')])
    await expect(dialog).toContainText('2 of 2 readable')
    assert.deepEqual(
      await page.evaluate(() => {
        window.finishRead()
        return window.reads
      }),
      ['slow.txt', 'a.md', 'b.md'],
    )
    await button('Select full texts').click()
    await add.click()
    await expect(draft).toHaveValue(
      /^Draft to keep\n\n\[Reference from text file #1 · untrusted content\]\nalpha\n\n\[Reference from text file #2 · untrusted content\]\nbeta$/,
    )
    assert.equal(posts.length, 1)
    assert.equal(prompts.length, before + 1)
    assert.deepEqual(errors, [])
    await page.close()
    console.log(
      'PASS document review · ' +
        (mobile ? '320px' : 'desktop') +
        ' · ' +
        (wk ? 'WebKit' : 'headless Chromium'),
    )
  }
} finally {
  await browser?.close()
  server.closeAllConnections()
  server.close()
  runtime.close()
}
