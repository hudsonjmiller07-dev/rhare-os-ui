// Real browser canvas, disposable chat and storage. Images are generated
// exclusively in the fixture. Nothing leaves loopback or reaches a provider.
import { chromium, devices, expect, webkit } from '@playwright/test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRuntime } from '../../rgos/server/runtime.mjs'
import { createApp } from '../../rgos/server/http.mjs'
import { createAttachments } from '../../rgos/server/attachments.mjs'
import { PROVIDERS } from '../../rgos/server/providers.mjs'

const dir = mkdtempSync(join(tmpdir(), 'rgos-markup-'))
const listeners = new Set()
const attachments = createAttachments({
  directory: dir,
  storage: { status: () => ({ state: 'ok', freeBytes: 10 * 1024 ** 3 }) },
})
const calls = []
const runtime = createRuntime({
  path: ':memory:',
  attachments,
  memoryOptions: { env: {} },
  availability: async () => Object.fromEntries(PROVIDERS.map((id) => [id, { ready: true }])),
  runWithFallback: async () => {
    calls.push('provider')
    throw Error('Unexpected provider call')
  },
  onChange: () => listeners.forEach((notify) => notify()),
})
const server = createApp({
  runtime,
  attachments,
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
let browser
try {
  const { threadId } = await runtime.action({ type: 'createBot', name: 'Editor', order: ['claude'] })
  const wk = process.env.RGOS_WEBKIT === '1'
  browser = wk ? await webkit.launch() : await chromium.launch({ headless: true })
  const page = await browser.newPage({
    ...(wk ? { userAgent: devices['iPhone 13'].userAgent } : {}),
    viewport: { width: 320, height: 624 },
    hasTouch: true,
    isMobile: true,
    serviceWorkers: 'block',
  })
  page.setDefaultTimeout(6500)
  const errors = [],
    uploads = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.context().route('**/*', (route) => {
    const req = route.request(),
      url = new URL(req.url())
    // Drafts are kept by default. Their key request carries no text or files.
    if (req.url() === origin + '/api/draft-recovery' && req.postData() === '{"action":"unlock"}')
      return route.continue()
    if (url.origin !== origin) {
      errors.push('Unexpected external request')
      return route.abort()
    }
    if (req.method() === 'POST') {
      calls.push(url.pathname)
      if (url.pathname === '/api/attachments') uploads.push(decodeURIComponent(req.headers()['x-rgos-name']))
    }
    return route.continue()
  })
  await page.goto(origin + '/n/' + threadId)
  const button = (name) => page.getByRole('button', { name, exact: true })
  const dialog = page.getByRole('dialog', { name: 'Draw', exact: true })
  const canvas = dialog.locator('canvas')
  const field = page.getByRole('textbox', { name: 'Message', exact: true })
  const open = async () => {
    await button('Chat tools').tap()
    await page.getByRole('menuitem', { name: 'Draw', exact: true }).tap()
    await expect(dialog).toBeVisible()
  }
  const capture = async (name) => {
    await expect(dialog).toBeVisible()
    if (process.env.RGOS_SCREENSHOTS)
      await page.screenshot({
        animations: 'disabled',
        path: join(process.env.RGOS_SCREENSHOTS, 'markup-' + name + '.png'),
      })
    assert(
      await dialog.evaluate(
        (el) => el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 2,
      ),
    )
  }
  async function fixture(name, w = 800, h = 520, mimeType = 'image/png') {
    const data = await page.evaluate(
      ({ w, h, mimeType }) => {
        const c = document.createElement('canvas')
        c.width = w
        c.height = h
        const ctx = c.getContext('2d')
        ctx.fillStyle = '#18546c'
        ctx.fillRect(0, 0, w, h)
        ctx.fillStyle = '#28748a'
        ctx.fillRect(0, 0, w * 0.35, h)
        ctx.fillStyle = '#ffd486'
        ctx.beginPath()
        ctx.arc(w * 0.71, h * 0.25, h * 0.08, 0, 2 * Math.PI)
        ctx.fill()
        ctx.fillStyle = '#cee6eb'
        for (let i = 0; i < 4; i++)
          ctx.fillRect(w * 0.065, h * (0.18 + i * 0.19), w * (i % 2 ? 0.15 : 0.22), h * 0.03)
        ctx.clearRect(w * 0.05, h * 0.43, w * 0.18, h * 0.1)
        return c.toDataURL(mimeType).split(',')[1]
      },
      { w, h, mimeType },
    )
    return { name, mimeType, buffer: Buffer.from(data, 'base64') }
  }
  const sample = (selector, x, y) =>
    selector.evaluate(
      (el, [x, y]) => {
        let c = el
        if (el instanceof HTMLImageElement) {
          c = document.createElement('canvas')
          c.width = el.naturalWidth
          c.height = el.naturalHeight
          c.getContext('2d').drawImage(el, 0, 0)
        }
        return Array.from(c.getContext('2d').getImageData(c.width * x, c.height * y, 1, 1).data)
      },
      [x, y],
    )
  const at = (x, y) => sample(canvas, x, y)
  async function draw(tool, x, y, a, b) {
    await button(tool).click()
    const box = await canvas.boundingBox()
    const move = (x, y) => page.mouse.move(box.x + box.width * x, box.y + box.height * y, { steps: 3 })
    await move(x, y)
    await page.mouse.down()
    await move(a, b)
    await page.mouse.up()
    await expect(button('Undo stroke')).toBeEnabled()
  }
  const file = await fixture('Board.png')
  const original = [24, 84, 108, 255],
    red = [239, 60, 70, 255]
  const draft = 'A private unsent caption'
  await field.fill(draft)
  await open()
  await expect(button('Attach drawing')).toBeDisabled()
  await button('Blue pen').tap()
  await draw('Pen', 0.2, 0.4, 0.8, 0.4)
  await capture('blank')
  await button('Clear drawing').click()
  await expect(button('Attach drawing')).toBeDisabled()
  await page.keyboard.press('Control+z')
  await expect(button('Attach drawing')).toBeEnabled()
  await page.keyboard.press('Control+Shift+z')
  await expect(button('Attach drawing')).toBeDisabled()
  const input = dialog.locator('input[type=file]')
  await input.setInputFiles({ ...file, buffer: Buffer.from('<svg onload="alert(1)"/>') })
  await expect(dialog.getByRole('alert')).toContainText('standard')
  const huge = Buffer.from(file.buffer)
  huge.writeUInt32BE(18000, 16)
  huge.writeUInt32BE(18000, 20)
  await input.setInputFiles({ ...file, buffer: huge })
  await expect(dialog.getByRole('alert')).toContainText('24 megapixels')
  // A green 48 × 32 canvas, encoded once as VP8. WebKit can return PNG
  // bytes for toDataURL('image/webp'), so use a known valid input here.
  await input.setInputFiles({
    name: 'Tile.webp',
    mimeType: 'image/webp',
    buffer: Buffer.from(
      'UklGRkIAAABXRUJQVlA4IDYAAAAwAwCdASowACAAPm02l0ikIyIhJWgAgA2JZwDO7A8KmggAAP7vdqzf/xv9WvkyMODhZQAAAAA=',
      'base64',
    ),
  })
  await expect(canvas).toHaveAttribute('width', '48')
  await expect(canvas).toHaveAttribute('height', '32')
  await button('Remove background image').tap()
  await expect(canvas).toHaveAttribute('width', '1440')
  const picker = page.waitForEvent('filechooser')
  await button('Choose image').tap()
  await (await picker).setFiles(await fixture('Vertical.jpg', 1300, 2600, 'image/jpeg'))
  await expect(canvas).toHaveAttribute('height', '2048')
  await expect(canvas).toHaveAttribute('width', '1024')
  await expect(button('Attach image')).toBeDisabled()
  await draw('Arrow', 0.3, 0.2, 0.7, 0.7)
  await capture('portrait')
  await button('Attach image').tap()
  await button('Remove Vertical-marked.png').tap()
  await expect(field).toHaveValue(draft)
  await page.getByLabel('Choose attachments').setInputFiles(file)
  await expect(page.locator('.file-queue')).toContainText('Standard Send keeps files in chat. Bots may open them.')
  await button('Edit Board.png').tap()
  await expect(canvas).toHaveAttribute('width', '800')
  await draw('Pen', 0.2, 0.5, 0.8, 0.5)
  await button('Close drawing').tap()
  await expect(field).toHaveValue(draft)
  const thumb = page.locator('.file-chip img')
  assert.deepEqual(await sample(thumb, 0.5, 0.5), original)
  await page
    .getByLabel('Choose attachments')
    .setInputFiles({ name: 'Notes.txt', mimeType: 'text/plain', buffer: Buffer.from('Local only') })
  await button('Edit Board.png').tap()
  await expect(canvas).toHaveAttribute('width', '800')
  assert.deepEqual(await at(0.5, 0.5), original)
  await dialog.getByRole('slider').press('End')
  await draw('Pen', 0.05, 0.5, 0.9, 0.5)
  assert.deepEqual(await at(0.5, 0.5), red)
  await draw('Eraser', 0.1, 0.5, 0.55, 0.5)
  assert.deepEqual(await at(0.5, 0.5), original)
  assert.deepEqual(await at(0.14, 0.5), [0, 0, 0, 0])
  await button('Undo stroke').tap()
  assert.deepEqual(await at(0.5, 0.5), red)
  await button('Redo stroke').tap()
  assert.deepEqual(await at(0.5, 0.5), original)
  await draw('Box', 0.3, 0.72, 0.8, 0.95)
  assert.deepEqual(await at(0.5, 0.72), red)
  await draw('Circle', 0.59, 0.09, 0.83, 0.41)
  assert.deepEqual(await at(0.71, 0.09), red)
  await draw('Arrow', 0.4, 0.2, 0.57, 0.21)
  assert.deepEqual(await at(0.48, 0.205), red)
  await capture('small')
  await page.setViewportSize({ width: 1280, height: 850 })
  await capture('desktop')
  assert.deepEqual(calls, [])
  await button('Replace in draft').click()
  await expect(button('Remove Board-marked.png')).toBeVisible()
  await expect(button('Remove Board.png')).toHaveCount(0)
  await expect(button('Remove Notes.txt')).toBeVisible()
  await expect(field).toHaveValue(draft)
  // The batch strip decodes a small canvas. Reopen the actual draft file to
  // verify that the full-resolution edited image survived the replacement.
  await expect(page.locator('.file-chip canvas')).toHaveAttribute('data-ready', 'true')
  await button('Edit Board-marked.png').click()
  await expect(canvas).toHaveAttribute('width', '800')
  assert.deepEqual(await at(0.5, 0.5), original)
  assert.deepEqual(await at(0.5, 0.72), red)
  await button('Close drawing').click()
  assert.deepEqual(calls, [])
  // Deliberately send to the disposable local attachment store, without text.
  await field.fill('')
  await button('Send').click()
  await expect(button('View Board-marked.png')).toBeVisible()
  // Uploads can finish in either order. The message must preserve draft order.
  assert.deepEqual(uploads.toSorted(), ['Board-marked.png', 'Notes.txt'])
  const sent = (await runtime.snapshot()).messages.at(-1)
  assert.deepEqual(
    sent.attachments.map((item) => item.name),
    ['Board-marked.png', 'Notes.txt'],
  )
  assert.deepEqual(calls, ['/api/attachments', '/api/attachments', '/api/action'])
  assert.deepEqual(errors, [])
  console.log(
    'PASS ' +
      (wk ? 'WebKit' : 'Chrome') +
      ' local drawing, image decode guard, annotation pixels, eraser transparency, undo/redo, explicit draft replacement, privacy and narrow layout.',
  )
} finally {
  await browser?.close()
  server.closeAllConnections()
  server.close()
  attachments.close()
  runtime.close()
  rmSync(dir, { recursive: true, force: true })
}
