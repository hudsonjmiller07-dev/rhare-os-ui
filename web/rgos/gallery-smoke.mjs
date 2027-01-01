// Exercise actual private file serving and deep links with disposable screenshots.
import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { chromium, expect, webkit } from '@playwright/test'
import { createApp } from '../../rgos/server/http.mjs'
import { createRuntime } from '../../rgos/server/runtime.mjs'
import { createAttachments } from '../../rgos/server/attachments.mjs'

const wk = process.env.RGOS_WEBKIT === '1'
const directory = mkdtempSync(join(tmpdir(), 'rgos-browse-'))
const storage = { status: () => ({ state: 'ok', freeBytes: 10 * 1024 ** 3 }) }
const attachments = createAttachments({ directory, storage })
const runtime = createRuntime({
  path: ':memory:',
  attachments,
  memoryOptions: { env: {} },
  availability: async () => ({}),
  runWithFallback: () => assert.fail('No model requests allowed'),
})
const server = createApp({
  runtime,
  attachments,
  push: { publicKey: null },
  subscribe: () => () => {},
  dist: process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url)),
})

// Exercise the loopback listener behind the phone HTTPS proxy. Only
// pairing approval is simulated. The session cookie and file gate are real.
async function verifyPairedFile(file, expected) {
  const local = createServer()
  local.listen(0, '127.0.0.1')
  await once(local, 'listening')
  const host = '127.0.0.1:' + local.address().port
  const origin = 'https://' + host
  let approved = true
  try {
    createApp({
      runtime,
      attachments,
      server: local,
      origin,
      secret: crypto.randomUUID(),
      pairing: { poll: (ticket) => ticket === 'approved', paired: () => approved },
    })
    const base = 'http://' + host + '/api/'
    const url = base + 'attachments/' + file.id
    assert.equal((await fetch(url)).status, 401)
    const pairing = await fetch(base + 'pair', {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'poll', ticket: 'approved' }),
    })
    assert.equal(pairing.status, 200)
    const headers = { Cookie: pairing.headers.get('set-cookie').split(';')[0] }
    const response = await fetch(url, { headers })
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('cache-control'), 'no-store')
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), expected)
    approved = false
    assert.equal((await fetch(url + '?download=1', { headers })).status, 401)
  } finally {
    local.closeAllConnections()
    local.close()
  }
}
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
let browser
try {
  browser = await (wk ? webkit : chromium).launch({ headless: true })
  const canvas = await browser.newPage()
  const images = await canvas.evaluate(() =>
    ['#116555', '#514293', '#316eb7', '#974939', '#6b4d28', '#244354', '#8d3170'].map((color, i) => {
      const c = document.createElement('canvas')
      c.width = 420
      c.height = 720
      const ctx = c.getContext('2d')
      ctx.fillStyle = color
      ctx.fillRect(0, 0, 420, 720)
      ctx.fillStyle = '#ffffff'
      ctx.font = 'bold 18px sans-serif'
      ctx.fillText('WEEK IN REVIEW', 32, 51)
      ctx.font = 'bold 44px sans-serif'
      ctx.fillText(
        ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'][i],
        32,
        126,
      )
      ctx.font = '18px sans-serif'
      ctx.fillText('Activity by hour', 32, 196)
      for (let j = 0; j < 22; j++) {
        const height = 18 + ((j * 27 + i * 19) % 100)
        ctx.fillStyle = j % 5 === i % 5 ? '#f7cd86' : '#ffffffb0'
        ctx.fillRect(32 + j * 16, 338 - height, 11, height)
      }
      for (let k = 0; k < 3; k++) {
        ctx.fillStyle = '#ffffff16'
        ctx.fillRect(32, 394 + 96 * k, 356, 82)
        ctx.fillStyle = '#ffffff'
        ctx.fillText(['Focus time', 'Research', 'Team reviews'][k], 51, 441 + 96 * k)
        ctx.fillText((i + 2) * (k + 3) + ' min', 295, 441 + 96 * k)
      }
      return c.toDataURL().split(',')[1]
    }),
  )
  await canvas.close()
  const { csrf } = await (await fetch(origin + '/api/state')).json()
  async function upload(name, body, type = 'image/png') {
    const response = await fetch(origin + '/api/attachments', {
      method: 'POST',
      body,
      headers: {
        Origin: origin,
        'X-CSRF-Token': csrf,
        'X-RGOS-Name': encodeURIComponent(name),
        'Content-Type': type,
      },
    })
    assert.equal(response.status, 201)
    return response.json()
  }
  const bot = (name) => runtime.action({ type: 'createBot', name, order: ['chatgpt'] })
  const a = await bot('Studio')
  const b = await bot('Hidden')
  const send = (chat, files) =>
    runtime.action({
      type: 'send',
      threadId: chat.threadId,
      text: '',
      requestId: crypto.randomUUID(),
      attachmentIds: files.map((f) => f.id),
    })
  const bytes = (i) => Buffer.from(images[i % images.length], 'base64')
  const hidden = await upload('Private.png', bytes(0))
  await send(b, [hidden])
  const removed = await upload('Draft.png', bytes(1))
  const note = await upload('Notes.txt', 'Notes', 'text/plain')
  await send(a, [note])
  const files = []
  for (let i = 0; i < 100; i++) {
    // Two distinct photos can legitimately have identical names.
    const name = i < 2 ? 'Overview.png' : 'Snapshot ' + String(i + 1).padStart(3, '0') + '.png'
    files.push(await upload(name, bytes(i)))
  }
  const { runId } = await send(a, files)
  const message = (await runtime.snapshot()).messages.find((m) => m.runId === runId)
  assert.deepEqual(
    message.attachments.map((f) => f.id),
    files.map((f) => f.id),
  )
  await verifyPairedFile(files[1], bytes(1))
  const base = origin + '/n/' + a.threadId
  for (const phone of [false, true]) {
    const page = await browser.newPage({
      viewport: phone ? { width: 320, height: 640 } : { width: 1376, height: 906 },
      hasTouch: phone,
      isMobile: phone,
      serviceWorkers: 'block',
      colorScheme: phone ? 'dark' : 'light',
    })
    page.setDefaultTimeout(9000)
    const errors = [],
      requests = []
    page.on('pageerror', (e) => errors.push(e.message))
    await page.context().route('**/*', (route) => {
      const req = route.request()
      const u = new URL(req.url())
      // Drafts are kept by default. Their key request carries no text or files.
      if (req.url() === origin + '/api/draft-recovery' && req.postData() === '{"action":"unlock"}')
        return route.continue()
      if (u.origin !== origin || req.method() === 'POST') {
        errors.push('Unexpected request')
        return route.abort()
      }
      if (u.pathname.startsWith('/api/attachments/')) requests.push(u.pathname.split('/').at(-1))
      return route.continue()
    })
    await page.addInitScript(() =>
      localStorage.setItem('rgos.preferences.v1', JSON.stringify({ theme: 'system' })),
    )
    await page.goto(base)
    const draft = page.getByLabel('Message', { exact: true })
    await draft.fill('An unsent caption')
    const dialog = page.getByRole('dialog', { name: 'Chat files' })
    const click = (loc) => (phone ? loc.tap() : loc.click())
    const button = (name, root = dialog) => root.getByRole('button', { name, exact: true })
    const open = page.getByRole('button', { name: 'View Overview.png', exact: true })
    const stage = dialog.getByRole('group', { name: 'Image viewer' })
    const photo = stage.locator('img')
    const strip = dialog.getByRole('group', { name: 'Nearby files' })
    const fit = button('Fit image')
    const link = dialog.getByRole('link', { name: 'Download' })
    async function selected(i) {
      const file = files[i],
        url = '/api/attachments/' + file.id
      await expect(photo).toHaveAttribute('src', url)
      await expect(photo).toHaveAttribute('alt', file.name)
      await expect.poll(() => photo.evaluate((el) => el.naturalWidth)).toBe(420)
      await expect(fit).toBeEnabled()
      await expect(link).toHaveAttribute('href', url + '?download=1')
      await expect(strip.locator('[aria-current]')).toHaveAttribute(
        'aria-label',
        'File ' + (i + 1) + ' · ' + file.name,
      )
      await expect(dialog.locator('.cf-nav')).toHaveText(i + 1 + ' / 100')
      await expect(fit).toHaveText('Fit')
    }
    async function shot(name) {
      await expect
        .poll(() =>
          dialog.evaluate((d) =>
            [d, ...d.querySelectorAll('.cf-preview,.cf-actions,.gallery-strip,.cf-top')].every(
              (el) => el.clientWidth + 1 >= el.scrollWidth,
            ),
          ),
        )
        .toBeTruthy()
      await expect(button('Close chat files')).toBeInViewport({ ratio: 1 })
      await expect
        .poll(() => strip.locator('img').evaluateAll((imgs) => imgs.every((img) => img.naturalWidth > 0)))
        .toBeTruthy()
      if (process.env.RGOS_SCREENSHOTS)
        await page.screenshot({
          path: join(
            process.env.RGOS_SCREENSHOTS,
            'gallery-' + (phone ? 'phone-' : 'desktop-') + name + '.png',
          ),
          animations: 'disabled',
        })
    }
    await click(open.nth(1))
    await selected(1)
    await expect(strip.getByRole('button')).toHaveCount(7)
    await expect(link).toBeInViewport()
    await shot('images')
    assert(new Set(requests).size <= 7, 'The initial view loaded distant files')
    await click(strip.getByRole('button').first())
    await selected(0)
    await expect(button('Previous file')).toBeDisabled()
    const download = page.waitForEvent('download')
    await click(link)
    const result = await download
    assert.equal(result.suggestedFilename(), files[0].name)
    assert.deepEqual(readFileSync(await result.path()), bytes(0))
    await click(button('Next file'))
    await selected(1)
    if (!phone) {
      await page.keyboard.press('End')
      await selected(99)
      await expect(button('Next file')).toBeDisabled()
      await page.keyboard.press('Home')
      await selected(0)
      await page.keyboard.press('ArrowRight')
      await selected(1)
      await stage.focus()
      await page.keyboard.press('=')
      await expect(fit).toHaveText('150%')
      const prior = await photo.evaluate((el) => el.style.transform)
      await page.keyboard.press('ArrowDown')
      assert.notEqual(await photo.evaluate((el) => el.style.transform), prior)
      await page.keyboard.press('0')
      await selected(1)
      await photo.evaluate((el) => el.closest('.gallery-image').focus())
      await page.keyboard.press('f')
      await expect(button('Restore image')).toBeVisible()
      await expect(strip).toHaveCount(0)
      await page.keyboard.press('Escape')
      await selected(1)
    } else {
      // A real touchscreen tap, then deterministic pointer streams for
      // multi-finger gestures (Playwright exposes only single touches).
      await stage.tap()
      await stage.tap()
      await expect(fit).toHaveText('250%')
      await click(fit)
      async function gesture(points) {
        await stage.evaluate((el, points) => {
          const rect = el.getBoundingClientRect()
          for (const [event, id, x, y] of points)
            el.dispatchEvent(
              new PointerEvent('pointer' + event, {
                bubbles: true,
                pointerType: 'touch',
                pointerId: id,
                button: 0,
                clientX: rect.left + x * rect.width,
                clientY: rect.top + y * rect.height,
              }),
            )
        }, points)
      }
      const swipe = [
        ['down', 7, 0.85, 0.5],
        ['move', 7, 0.38, 0.5],
        ['up', 7, 0.1, 0.5],
      ]
      await gesture(swipe)
      await selected(2)
      await gesture([
        ['down', 2, 0.4, 0.5],
        ['down', 3, 0.6, 0.5],
        ['move', 2, 0.2, 0.5],
        ['move', 3, 0.8, 0.5],
        ['up', 2, 0.2, 0.5],
        ['up', 3, 0.8, 0.5],
      ])
      await expect(fit).toHaveText('300%')
      const prior = await photo.evaluate((el) => el.style.transform)
      await gesture(swipe)
      assert.notEqual(await photo.evaluate((el) => el.style.transform), prior)
      await expect(link).toHaveAttribute('href', '/api/attachments/' + files[2].id + '?download=1')
      await click(button('Expand image'))
      await expect(button('Restore image')).toBeVisible()
      await expect(fit).toHaveText('300%')
      await page.setViewportSize({ width: 640, height: 320 })
      await expect(stage).toBeInViewport({ ratio: 1 })
      await expect(button('Restore image')).toBeInViewport({ ratio: 1 })
      await expect(fit).toHaveText('300%')
      await click(button('Restore image'))
      await page.setViewportSize({ width: 320, height: 640 })
      await click(fit)
      await selected(2)
    }
    await click(dialog.getByRole('button', { name: /^Go to file number/ }))
    const number = dialog.getByLabel('File number', { exact: true })
    await number.fill('101')
    await expect(button('Go')).toBeDisabled()
    await number.fill('76')
    await click(button('Go'))
    await selected(75)
    await click(button('Zoom in'))
    await expect(fit).toHaveText('150%')
    await click(button('Zoom out'))
    await expect(fit).toHaveText('Fit')
    await shot('jump')
    assert(new Set(requests).size < 24, 'Navigation must not fetch the full batch')
    await click(button('Back to files'))
    await expect(button('Images')).toHaveAttribute('aria-pressed', 'true')
    await expect(dialog.locator('[data-file="' + files[75].id + '"]')).toBeFocused()
    await click(button('All'))
    await expect(dialog.getByRole('status')).toHaveText('101 files')
    await click(button('Close chat files'))
    await expect(draft).toHaveValue('An unsent caption')
    await click(open.first())
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await click(open.first())
    await selected(0)
    await click(button('View message'))
    await expect(page).toHaveURL(base + '#m-' + message.id)
    await expect(draft).toHaveValue('An unsent caption')
    assert(!requests.includes(hidden.id) && !requests.includes(removed.id) && !requests.includes(note.id))
    assert.deepEqual(errors, [])
    await page.close()
  }
  console.log(
    'PASS',
    wk ? 'WebKit' : 'Chromium',
    'gallery, 100 private screenshots, same-name downloads, limited reads, touch, keyboard, zoom, pan, window, drafts and message links.',
  )
} finally {
  await browser?.close()
  server.closeAllConnections()
  server.close()
  runtime.close()
  attachments.close()
  rmSync(directory, { recursive: true, force: true })
}
