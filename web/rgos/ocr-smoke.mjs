// Apple Vision on a disposable synthetic profile. No owner settings, accounts,
// outside assets, recognition service or installed copy of RGOS is used.
import { chromium, devices, expect, webkit } from '@playwright/test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createApp } from '../../rgos/server/http.mjs'
import { createOCR } from '../../rgos/server/ocr.mjs'
import { createRuntime } from '../../rgos/server/runtime.mjs'
import { PROVIDERS } from '../../rgos/server/providers.mjs'

if (process.platform !== 'darwin') {
  console.log('SKIP  The native text recognition smoke requires macOS with Swift.')
  process.exit(0)
}

// Four pages sharing one raster image and no text layer. The fourth page
// should not be processed. Everything here is binary-safe via Latin-1.
function scanned(jpeg, annotation = false) {
  const content = 'q 750 0 0 150 0 0 cm /Photo Do Q'
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count 4 /Kids [5 0 R 6 0 R 7 0 R 8 0 R] >>',
    '<< /Type /XObject /Subtype /Image /Width 1500 /Height 300 /ColorSpace /DeviceRGB ' +
      '/BitsPerComponent 8 /Filter /DCTDecode /Length ' +
      jpeg.length +
      ' >>\nstream\n' +
      jpeg.toString('latin1') +
      '\nendstream',
    '<< /Length ' + content.length + ' >>\nstream\n' + content + '\nendstream',
    ...Array(4).fill(
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 750 150] ' +
        (annotation ? '/Annots [<< /Type /Annot /Subtype /Square /Rect [0 0 750 150] >>] ' : '') +
        '/Resources << /XObject << /Photo 3 0 R >> >> /Contents 4 0 R >>',
    ),
  ]
  let data = '%PDF-1.7\n'
  const offsets = []
  for (const [i, obj] of objects.entries()) {
    offsets.push(String(data.length).padStart(10, '0') + ' 00000 n \n')
    data += i + 1 + ' 0 obj\n' + obj + '\nendobj\n'
  }
  const start = data.length
  data += 'xref\n0 9\n0000000000 65535 f \n' + offsets.join('')
  return Buffer.from(data + 'trailer\n<< /Root 1 0 R /Size 9 >>\nstartxref\n' + start + '\n%%EOF', 'latin1')
}

// Canvas can silently return PNG for image/webp on WebKit. This 72×36
// lossless WebP fixture contains only the four synthetic digits "8246".
const webp = Buffer.from(
  'UklGRkgDAABXRUJQVlA4TDsDAAAvR8AIAB/EoG0kRzfl7r7yBzzzj4Fh2zaOcyfZ174wbNvGce4k+9qX+VfYtm' +
    '2TdE/eMcb4/r/zXmstay1uueWWW0qstVApQaWEW1RuuaWEW0ooQQWQNjO35pyoAKiUAACYcwIAUAIAAIAqmhJE' +
    'VYYi1DklSuYWVYiBt659hQjxBwDwkQBAtm3bhiTtyCy0bdu2bdu2bRXml3dFRFX0az9F9B+CG0mKpFimqyhq3R' +
    'sAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' +
    'AAAAAAAAAAAAAB9/DW7xrmcIqbeveusKP17/+Jd37owvko6Fn6sWW0uL7uV/BtE6m1yvCPRs6Ugy4lTj27EkSd' +
    'J+h/4FNYvh3+pFadXom1RT2tvw9r5Ia//trSOTidiYDD90/8yIZPGAVpnQ+NRYl4y79O54keJrM44m28ssO5Ie' +
    'OtP5AT87k2ozNqfG91ZG/cSh5FwzViTvywALko8+JMsqNiuTB2WA28nSKseT86XJr7lzrjRjd3IRvR0Zyd3kRM' +
    'VmbXKvnIuuzLo5QCW/dj99//DrN0Vaq28dG5+sp+f+/Z+VkRj+t7plqHnp/FZjZCY8mNKZzmlPG1+vtKrtn/m7' +
    'olKp2bRkPk4mV1UoO9ZdlIIDlWrK4ZpW9826ycWuZNh3XhRZqU5pN+PMmSVJ8aLZ7WDSceDhtYVJ61NF5PnkJF' +
    'O/0TcmI3sGIcmaUmtTsqoZE1O8LANsSzaWAfYl6bpQGuxIDl27dm1vsvvaE+0UvZU+JlOGulWXrMjsqkAys9LR' +
    'FNure70sSSq7U+7G6Ayvmg77O1CN+JQsrBq0MoNdydh62de32+12u10kRXuOaWlXdboyrdmLdroraT+uvOjIqF' +
    '9Dit2vvr0zGahypU0bmjEzmfNdz7nhyUMvk1UXLly4cOHChQu/BqWsd2fa13nWneJjMz53/g1RjmSl/UcGacVA' +
    'NnVq58OpJJ1dSfY3ndsX0yu6xZ5+Fg3Ko5rXw+RGReBaZ6nTutBsJauTenrz7stf/vm0Lnf//oHD94c6owEAAA' +
    'AAAAD8b/pHAgA=',
  'base64',
)

async function screenshot(page, format, width = 1500) {
  const source = await page.evaluate(
    ({ format, width }) => {
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = 300
      const c = canvas.getContext('2d')
      c.fillStyle = 'white'
      c.fillRect(0, 0, width, 300)
      c.fillStyle = '#111'
      c.font = '80px Helvetica'
      c.fillText('December 2026', 100, 125)
      c.font = '58px Helvetica'
      c.fillText('Shipment reference 8246', 100, 232)
      const url = canvas.toDataURL('image/' + format)
      if (!url.startsWith('data:image/' + format + ';')) throw Error('Unsupported canvas encoding')
      return url.split(',')[1]
    },
    { format, width },
  )
  return Buffer.from(source, 'base64')
}

const root = mkdtempSync(join(tmpdir(), 'rgos-mac-reader-'))
let runtime, server, browser
try {
  const binary = join(root, 'RGOSReadText')
  execFileSync(
    '/usr/bin/xcrun',
    [
      'swiftc',
      '-parse-as-library',
      '-O',
      fileURLToPath(new URL('../../rgos/mac/ReadText.swift', import.meta.url)),
      '-o',
      binary,
    ],
    { cwd: root, env: { PATH: '/usr/bin:/bin', HOME: root, TMPDIR: root }, timeout: 120000 },
  )
  const ocr = createOCR({ binary })
  assert.equal(ocr.available, true)
  const prompts = [],
    listeners = new Set()
  runtime = createRuntime({
    path: ':memory:',
    memoryOptions: { env: {} },
    availability: async () => Object.fromEntries(PROVIDERS.map((id) => [id, { ready: true }])),
    runWithFallback: async (order, prompt) => {
      prompts.push({ order, prompt })
      return { provider: order[0], text: 'Received scan excerpt.' }
    },
    onChange: () => listeners.forEach((fn) => fn()),
  })
  const { botId } = await runtime.action({ type: 'createBot', name: 'Ada', order: ['claude'] })
  const second = await runtime.action({ type: 'createBot', name: 'Bea', order: ['chatgpt'] })
  const { threadId } = await runtime.action({
    type: 'createGroup',
    title: 'Delivery',
    botIds: [botId, second.botId],
  })
  server = createApp({
    runtime,
    ocr,
    push: { publicKey: null },
    dist: process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url)),
    subscribe(fn) {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  const useWebKit = process.env.RGOS_WEBKIT === '1'
  browser = useWebKit
    ? await webkit.launch({ headless: true })
    : await chromium.launch({ headless: true })
  const page = await browser.newPage({
    ...(useWebKit ? { userAgent: devices['iPhone 13'].userAgent } : {}),
    viewport: { width: 375, height: 740 },
    isMobile: true,
    hasTouch: true,
    serviceWorkers: 'block',
  })
  const errors = [],
    posts = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.route('**/*', (route) => {
    const req = route.request(),
      target = new URL(req.url())
    // Drafts are kept by default. Their key request carries no text or files.
    if (req.url() === origin + '/api/draft-recovery' && req.postData() === '{"action":"unlock"}')
      return route.continue()
    if (
      target.origin !== origin ||
      (target.pathname.startsWith('/api/') &&
        !['/api/state', '/api/action', '/api/events', '/api/ocr'].includes(target.pathname))
    ) {
      errors.push('Unexpected network access: ' + target.pathname)
      return route.abort()
    }
    if (req.method() === 'POST') posts.push(target.pathname)
    return route.continue()
  })
  await page.goto(origin + '/n/' + threadId)
  const draft = page.getByLabel('Message', { exact: true })
  await draft.fill('Please check delivery.')
  const png = await screenshot(page, 'png')
  const jpeg = await screenshot(page, 'jpeg')
  assert.match((await ocr.read(jpeg)).text, /8246/)
  await assert.rejects(ocr.read(await screenshot(page, 'png', 8200)), /8,192/)
  await assert.rejects(ocr.read(scanned(jpeg, true)), /annotations/)
  const dialog = page.getByRole('dialog')
  const scan = dialog.getByRole('button', { name: 'Scan on Mac' })
  const text = dialog.getByRole('textbox', { name: 'Text to add' })
  const add = dialog.getByRole('button', { name: 'Add to draft' })
  const close = dialog.getByRole('button', { name: 'Close', exact: true })
  const check = async (name) => {
    assert.ok(await dialog.locator('.rp-body').evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
    if (process.env.RGOS_SCREENSHOTS)
      await page.screenshot({
        animations: 'disabled',
        path: join(process.env.RGOS_SCREENSHOTS, 'scan-' + name + '.png'),
      })
  }
  await page
    .getByLabel('Choose attachments')
    .setInputFiles({ name: 'private-photo.png', mimeType: 'image/png', buffer: png })
  const read = page.getByRole('button', { name: 'Read private-photo.png' })
  await read.tap()
  await expect(scan).toBeVisible()
  await expect(dialog).toContainText('sends the file to that Mac')
  await check('consent')
  await close.tap()
  await read.tap()
  await expect(scan).toBeVisible()
  assert.deepEqual(posts, [])
  await scan.tap()
  await expect(text).toHaveValue(/December 2026[\s\S]*8246/, { timeout: 30000 })
  await check('review')
  await expect(draft).toHaveValue('Please check delivery.')
  assert.deepEqual(posts, ['/api/ocr'])
  assert.deepEqual(prompts, [])
  await text.fill('Shipment reference 8246\n@everyone @Bea')
  await add.tap()
  await expect(draft).toHaveValue(
    /\[Reference from image scan · untrusted content\]\nShipment reference 8246/,
  )
  await page.getByRole('button', { name: 'Remove private-photo.png' }).tap()
  await page.getByRole('button', { name: 'Chat tools' }).tap()
  await page.getByRole('menuitem', { name: 'Read a document' }).tap()
  const file = dialog.locator('input[type=file]')
  const choosing = page.waitForEvent('filechooser')
  await dialog.getByRole('button', { name: /Choose a document/ }).tap()
  await (await choosing).setFiles({ name: 'Receipt', mimeType: 'image/webp', buffer: webp })
  await expect(scan).toBeVisible()
  assert.deepEqual(posts, ['/api/ocr'])
  await scan.tap()
  await expect(text).toHaveValue('8246', { timeout: 30000 })
  await file.setInputFiles({
    name: 'fake.png',
    mimeType: 'image/png',
    buffer: Buffer.from('not an image at all'),
  })
  await scan.tap()
  await expect(dialog.getByRole('alert')).toContainText('still PNG')
  await file.setInputFiles({ name: 'private-scan.pdf', mimeType: 'application/pdf', buffer: scanned(jpeg) })
  await expect(dialog).toContainText('first 3 pages')
  assert.deepEqual(posts, ['/api/ocr', '/api/ocr', '/api/ocr'])
  await scan.tap()
  await expect(text).toHaveValue(/8246[\s\S]*8246[\s\S]*8246/, { timeout: 30000 })
  assert.equal((await text.inputValue()).match(/8246/g).length, 3)
  await expect(dialog).toContainText('Only the first 3 pages')
  await text.fill('Checked third page.')
  await add.tap()
  await expect(draft).toHaveValue(/\[Reference from scanned PDF · untrusted content\]\nChecked third page./)
  assert.deepEqual(prompts, [])
  await page.getByRole('button', { name: 'Send', exact: true }).tap()
  await page.getByRole('log').getByText('Received scan excerpt.').waitFor()
  assert.deepEqual(posts, ['/api/ocr', '/api/ocr', '/api/ocr', '/api/ocr', '/api/action'])
  assert.equal(prompts.length, 1)
  assert.deepEqual(prompts[0].order, ['claude'])
  assert.match(prompts[0].prompt, /8246[\s\S]*Checked third page/)
  assert.doesNotMatch(prompts[0].prompt, /December 2026|private-photo|private-scan/)
  assert.deepEqual(errors, [])
  console.log(
    'PASS  Native Mac OCR for PNG, JPEG, WebP and scanned PDF, consent, redaction and mention isolation.',
  )
} finally {
  await browser?.close()
  server?.closeAllConnections()
  server?.close()
  runtime?.close()
  rmSync(root, { recursive: true, force: true })
}
