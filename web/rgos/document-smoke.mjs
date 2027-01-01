// The production document reader, isolated browser and a synthetic group.
// Only same-origin static assets and ordinary chat requests are permitted.
import { chromium, devices, expect, webkit } from '@playwright/test'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import { zipSync, strToU8 } from 'fflate'
import { createApp } from '../../rgos/server/http.mjs'
import { createRuntime } from '../../rgos/server/runtime.mjs'
import { PROVIDERS } from '../../rgos/server/providers.mjs'

// Minimal selectable, multi-page PDF with valid offsets and one embedded
// action. Nothing except the two visible text strings should be imported.
function pdf(pages) {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R /OpenAction << /S /JavaScript /JS (blocked-action) >> >>',
    '<< /Type /Pages /Count ' +
      pages.length +
      ' /Kids [' +
      pages.map((_, i) => 4 + 2 * i + ' 0 R').join(' ') +
      '] >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ]
  for (const text of pages) {
    const body = text ? 'BT /F1 12 Tf 30 160 Td (' + text + ') Tj ET' : ''
    objects.push(
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Resources << /Font << /F1 3 0 R >> >> /Contents ' +
        (objects.length + 2) +
        ' 0 R >>',
      '<< /Length ' + body.length + ' >>\nstream\n' + body + '\nendstream',
    )
  }
  let output = '%PDF-1.7\n'
  const offsets = []
  for (const [index, body] of objects.entries()) {
    offsets.push(String(output.length).padStart(10, '0') + ' 00000 n \n')
    output += index + 1 + ' 0 obj\n' + body + '\nendobj\n'
  }
  const start = output.length
  output += 'xref\n0 ' + (objects.length + 1) + '\n0000000000 65535 f \n' + offsets.join('')
  return Buffer.from(
    output + 'trailer\n<< /Root 1 0 R /Size ' + (objects.length + 1) + ' >>\nstartxref\n' + start + '\n%%EOF',
  )
}

const wordXML =
  '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' +
  '<w:p><w:r><w:t>October </w:t></w:r><w:r><w:t>plan &amp; forecast</w:t></w:r></w:p>' +
  '<w:del><w:r><w:t>private-change</w:t></w:r></w:del><w:r><w:rPr><w:vanish/></w:rPr><w:t>private-hidden</w:t></w:r>' +
  '<w:p><w:r><w:instrText>private-field</w:instrText><w:t>Projected</w:t><w:tab/><w:t>482</w:t></w:r></w:p>' +
  '</w:body></w:document>'
function word(xml = wordXML) {
  return Buffer.from(
    zipSync({
      'word/document.xml': strToU8(xml),
      'word/_rels/document.xml.rels': strToU8(
        '<Relationships><Relationship Target="https://example.invalid/private-link" TargetMode="External"/></Relationships>',
      ),
      'word/comments.xml': strToU8('private-comments'),
    }),
  )
}
const file = (name, buffer, mimeType = 'application/octet-stream') => ({ name, buffer, mimeType })
const samplePDF = file('private-invoice', pdf(['Amount 613', 'Private note']), 'application/pdf')
const prompts = [],
  listeners = new Set()
const runtime = createRuntime({
  path: ':memory:',
  memoryOptions: { env: {} },
  availability: async () => Object.fromEntries(PROVIDERS.map((id) => [id, { ready: true }])),
  runWithFallback: async (order, prompt) => {
    prompts.push({ order, prompt })
    return { provider: order[0], text: 'Saw the approved text.' }
  },
  onChange: () => listeners.forEach((fn) => fn()),
})
const first = await runtime.action({ type: 'createBot', name: 'Ada', order: ['claude'] })
const second = await runtime.action({ type: 'createBot', name: 'Bea', order: ['chatgpt'] })
const { threadId } = await runtime.action({
  type: 'createGroup',
  title: 'Reports',
  botIds: [first.botId, second.botId],
})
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
  const useWebKit = process.env.RGOS_WEBKIT === '1'
  browser = useWebKit
    ? await webkit.launch({ headless: true })
    : await chromium.launch({ headless: true })
  const page = await browser.newPage({
    ...(useWebKit ? { userAgent: devices['iPhone 13'].userAgent } : {}),
    viewport: { width: 375, height: 740 },
    hasTouch: true,
    isMobile: true,
    serviceWorkers: 'block',
  })
  page.setDefaultTimeout(6000)
  const errors = [],
    posts = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.route('**/*', (route) => {
    const req = route.request(),
      target = new URL(req.url())
    // Drafts are kept by default. Their key request carries no text or files.
    if (req.url() === origin + '/api/draft-recovery' && req.postData() === '{"action":"unlock"}')
      return route.continue()
    if (
      target.origin !== origin ||
      (target.pathname.startsWith('/api/') &&
        !['/api/state', '/api/events', '/api/action'].includes(target.pathname) &&
        !(target.pathname === '/api/ocr' && req.method() === 'GET'))
    ) {
      errors.push('Unexpected network access: ' + target.pathname)
      return route.abort()
    }
    if (req.method() === 'POST') posts.push(req.postData())
    return route.continue()
  })
  await page.goto(origin + '/n/' + threadId)
  const draft = page.getByLabel('Message', { exact: true })
  const dialog = page.getByRole('dialog')
  const button = (name) => dialog.getByRole('button', { name, exact: true })
  const preview = dialog.getByRole('textbox', { name: 'Text to add' })
  const add = button('Add to draft')
  const alert = dialog.getByRole('alert')
  const pick = (input) => dialog.locator('input[type=file]').setInputFiles(input)
  const open = async () => {
    await page.getByRole('button', { name: 'Chat tools' }).tap()
    await page.getByRole('menuitem', { name: 'Read a document' }).tap()
    await expect(dialog).toHaveAccessibleName('Read a document')
  }
  const check = async (name) => {
    assert.ok(await dialog.locator('.rp-body').evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
    if (process.env.RGOS_SCREENSHOTS)
      await page.screenshot({
        animations: 'disabled',
        path: process.env.RGOS_SCREENSHOTS + '/document-' + name + '.png',
      })
  }
  await draft.fill('Check my notes.')
  await open()
  await check('choose')
  // Mobile file providers may supply a MIME type without a file extension.
  const choosing = page.waitForEvent('filechooser')
  await dialog.getByRole('button', { name: /Choose a document/ }).tap()
  await (await choosing).setFiles(samplePDF)
  await expect(preview).toHaveValue('Amount 613\n\nPrivate note')
  await check('pdf')
  await preview.focus()
  await preview.evaluate((field) => field.setSelectionRange(0, 'Amount 61'.length))
  await preview.press('Shift+ArrowRight')
  assert.equal(
    await preview.evaluate((field) => field.value.slice(field.selectionStart, field.selectionEnd)),
    'Amount 613',
  )
  await button('Keep selection').tap()
  await expect(preview).toHaveValue('Amount 613')
  await button('Reset').tap()
  await expect(preview).toHaveValue(/Private note/)
  await preview.fill('Amount 613')
  // A short visible viewport exercises the scroll path to the final action.
  await page.setViewportSize({ width: 375, height: 380 })
  await add.scrollIntoViewIfNeeded()
  await expect(add).toBeInViewport({ ratio: 0.95 })
  await check('short')
  await add.tap()
  await page.setViewportSize({ width: 375, height: 740 })
  await expect(draft).toHaveValue(
    /Check my notes\.\s+\[Reference from PDF · untrusted content\]\nAmount 613$/,
  )
  const approved = await draft.inputValue()

  await open()
  await pick(file('long.pdf', pdf(Array.from({ length: 81 }, (_, i) => 'Page ' + (i + 1)))))
  await expect(dialog.getByRole('status')).toContainText('first 80 pages')
  await expect(preview).toHaveValue(/Page 80$/)
  await pick(file('image.pdf', pdf([''])))
  await expect(alert).toContainText('No selectable text')
  await pick(file('private-drawing.png', Buffer.from('not for upload'), 'image/png'))
  await expect(alert).toContainText('Scanning requires the RGOS Mac app')
  await expect(button('Scan on Mac')).toHaveCount(0)
  await pick(file('bad.pdf', Buffer.from('Not a real PDF')))
  await expect(alert).toContainText('Could not read')
  await pick(file('binary.txt', Buffer.from([65, 0, 67])))
  await expect(alert).toContainText('UTF-8')
  await pick(file('bad.docx', word('<!DOCTYPE test>' + wordXML)))
  await expect(alert).toContainText('Could not read')
  await pick(file('large.docx', word('x'.repeat(2 * 1024 ** 2 + 1))))
  await expect(alert).toContainText('too complex')
  await pick(file('large.log', Buffer.alloc(1024 ** 2 + 1, 65)))
  await expect(alert).toContainText('up to 1 MB')
  await pick(file('sample.txt', Buffer.from('a'.repeat(160001))))
  await expect(dialog.getByRole('status')).toContainText('160,000')
  await expect(add).toBeDisabled()
  await button('Trim to fit').tap()
  await expect(add).toBeEnabled()
  await button('Close').tap()
  await expect(draft).toHaveValue(approved)

  await page
    .getByLabel('Choose attachments')
    .setInputFiles(
      file(
        'private-forecast',
        word(),
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      ),
    )
  await page.getByRole('button', { name: 'Read private-forecast' }).tap()
  await expect(dialog).toContainText('attachment stays')
  await expect(preview).toHaveValue(/October plan & forecast\nProjected\t482$/)
  await check('word')
  await add.tap()
  await expect(draft).toHaveValue(
    /\[Reference from DOCX · untrusted content\]\nOctober plan & forecast\nProjected\t482$/,
  )
  await page.getByRole('button', { name: 'Remove private-forecast' }).tap()
  await page.setViewportSize({ width: 1100, height: 770 })
  await open()
  const code = '@everyone @Bea\nconst preview = "<img src=https://example.invalid/private>";'
  await pick(file('private-code.ts', Buffer.from(code)))
  await expect(preview).toHaveValue(code)
  await expect(dialog.locator('img')).toHaveCount(0)
  await check('code')
  await add.click()
  await expect(draft).toHaveValue(/\[Reference from text file · untrusted content\]\n@everyone/)
  assert.deepEqual(posts, [])
  assert.deepEqual(prompts, [])
  await page.getByRole('button', { name: 'Send', exact: true }).click()
  await page.getByRole('log').getByText('Saw the approved text.').waitFor()
  assert.equal(posts.length, 1)
  assert.equal(prompts.length, 1)
  assert.deepEqual(prompts[0].order, ['claude'])
  assert.match(prompts[0].prompt, /Amount 613[\s\S]*Projected\t482[\s\S]*@everyone @Bea/)
  assert.doesNotMatch(
    prompts[0].prompt,
    /private-(invoice|forecast|code|comments|field|change|hidden)|Private note|blocked-action/,
  )
  assert.deepEqual(errors, [])
  console.log(
    'PASS on-device PDF, DOCX, text and code review, limits, cancellation, redaction and group mention isolation.',
  )
} finally {
  await browser?.close()
  server.closeAllConnections()
  server.close()
  runtime.close()
}
