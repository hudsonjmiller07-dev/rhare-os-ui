// The actual chat, upload, authorization and receipt paths. A local fixture
// replaces the external provider. No photos or credentials leave this test.
import { chromium, webkit, expect } from '@playwright/test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createApp } from '../../rgos/server/http.mjs'
import { createRuntime } from '../../rgos/server/runtime.mjs'
import { createAttachments } from '../../rgos/server/attachments.mjs'
import { validateVisionPng } from '../../rgos/server/vision.mjs'

const wk = process.env.RGOS_WEBKIT === '1'
const directory = mkdtempSync(join(tmpdir(), 'rgos-batch-ui-'))
const changes = new Set()
const calls = [],
  uploads = [],
  posts = [],
  errors = []
const ready = true
const attachments = createAttachments({
  directory,
  storage: { status: () => ({ freeBytes: 4 * 1024 ** 3 }) },
})
const runtime = createRuntime({
  path: join(directory, 'chat.db'),
  attachments,
  memoryOptions: { env: {} },
  availability: async () => ({
    claude: { ready: true },
    chatgpt: { ready },
    gemini: { ready: false },
    grok: { ready: false },
  }),
  runWithFallback: async (order, prompt, { images }) => {
    calls.push({ order, prompt, images })
    return { provider: order[0], text: 'I reviewed the screenshots in order.' }
  },
  onChange: () => changes.forEach((fn) => fn()),
})
const server = createApp({
  runtime,
  attachments,
  push: { publicKey: null },
  dist: process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url)),
  subscribe(fn) {
    changes.add(fn)
    return () => changes.delete(fn)
  },
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
let browser
try {
  const { threadId } = await runtime.action({
    type: 'createBot',
    name: 'Maya',
    order: ['claude', 'chatgpt'],
    instructions: 'secret-editor-instructions',
  })
  const url = origin + '/n/' + threadId
  browser = await (wk ? webkit.launch() : chromium.launch({ headless: true }))
  const page = await browser.newPage({
    viewport: { width: 1280, height: 880 },
    hasTouch: true,
    serviceWorkers: 'block',
  })
  page.setDefaultTimeout(20000)
  page.on('pageerror', (e) => errors.push(e.message))
  await page.context().route('**/*', async (route) => {
    const req = route.request(),
      target = new URL(req.url())
    if (target.origin !== origin) {
      errors.push('External request')
      return route.abort()
    }
    if (req.method() === 'POST' && target.pathname === '/api/attachments')
      uploads.push(req.headers()['x-rgos-name'])
    if (target.pathname === '/api/action') {
      const p = req.postDataJSON()
      // Opening a chat also reports what was read. Only requests count here.
      if (p.type !== 'readReplies') posts.push(p)
      if (p.vision && posts.length === 1) {
        // Commit the first request, then lose the acknowledgement.
        const response = await route.fetch()
        if (!response.ok()) errors.push('Server rejected: ' + (await response.text()))
        return route.abort()
      }
    }
    return route.continue()
  })
  const dialog = page.getByRole('dialog')
  const button = (name, root = page) => root.getByRole('button', { name, exact: true })
  const field = page.getByRole('textbox', { name: 'Message', exact: true })

  const capture = async (name) => {
    await expect
      .poll(() =>
        page.evaluate(() =>
          Array.from(
            document.querySelectorAll(
              'html,.rp-popup,.rp-body,.iq-review,.composer,.image-actions,.iq-action,.send-extras,.shared-batch',
            ),
          )
            .filter((el) => el.scrollWidth > el.clientWidth + 2)
            .map((el) => el.className || 'html'),
        ),
      )
      .toEqual([])
    if (process.env.RGOS_SCREENSHOTS)
      await page.screenshot({
        path: join(process.env.RGOS_SCREENSHOTS, 'bulk-' + name + (wk ? '-webkit' : '') + '.png'),
      })
  }
  await page.goto(url)
  await expect(field).toBeVisible()
  const ask = button('Ask about images')
  const picker = page.getByLabel('Image model', { exact: true })
  // Real encoded PNG Files in a DataTransfer. Duplicate filenames model
  // clipboard screenshots. Different widths give an independent order check.
  for (const [provider, count] of [
    ['Claude', 100],
    ['ChatGPT', 12],
  ]) {
    const mobile = provider === 'ChatGPT'
    if (mobile) await page.setViewportSize({ width: 320, height: 700 })
    const model = provider.toLowerCase()
    const query = 'Compare these ' + count + ' screenshots in the order I added them.'
    await field.fill(query)
    const data = await field.evaluateHandle(async (el, n) => {
      const batch = new DataTransfer()
      for (let i = 0; i < n; i++) {
        const c = document.createElement('canvas')
        c.width = 600 + i
        c.height = 360
        const ctx = c.getContext('2d')
        ctx.fillStyle = '#F6F5F1'
        ctx.fillRect(0, 0, c.width, 360)
        ctx.fillStyle = '#143F35'
        ctx.fillRect(0, 0, c.width, 42)
        ctx.font = 'bold 16px sans-serif'
        ctx.fillStyle = '#E9FFDA'
        ctx.fillText('NORTHLINE    /    Weekly overview', 24, 27)
        ctx.fillStyle = '#172E2A'
        ctx.font = 'bold 28px sans-serif'
        ctx.fillText('Store ' + (i + 1), 28, 93)
        ctx.fillStyle = '#465A52'
        ctx.font = '16px sans-serif'
        ctx.fillText('Orders by day', 29, 122)
        for (let k = 0; k < 14; k++) {
          const y = 25 + (((k + 3) * (i + 13)) % 135)
          ctx.fillStyle = k === 13 ? '#D77C53' : '#579880'
          ctx.fillRect(30 + 38 * k, 306 - y, 28, y)
        }
        const blob = await new Promise((resolve) => c.toBlob(resolve, 'image/png'))
        batch.items.add(new File([blob], 'private-screen.png', { type: 'image/png' }))
      }
      return batch
    }, count)
    await field.dispatchEvent('dragover', { dataTransfer: data })
    await expect(page.getByText('Drop files for Maya')).toBeVisible()
    await capture('drop-' + model)
    await field.dispatchEvent('drop', { dataTransfer: data })
    await data.dispose()
    await expect(page.getByText('Drop files for Maya')).toHaveCount(0)
    await expect(field).toHaveValue(query)
    await expect(ask).toBeVisible()
    await picker.selectOption(model)
    await capture('pending-' + model)
    await ask.click()
    const submit = button('Send ' + count + ' images to ' + provider, dialog)
    await expect(submit).toBeEnabled()
    await expect(dialog.getByRole('textbox', { name: 'Question' })).toHaveValue(query)
    await button('Next image', dialog).click()
    await expect(dialog.getByAltText('Image 2 to send to ' + provider)).toBeVisible()
    await button('Previous image', dialog).click()
    await dialog.getByRole('slider', { name: 'Image number' }).press('End')
    await expect(dialog.getByAltText('Image ' + count + ' to send to ' + provider)).toBeVisible()
    await expect(submit).toBeEnabled()
    await capture('review-' + model)
    const before = mobile ? 100 : 0
    assert.equal(uploads.length, before)
    await submit.click()
    if (!mobile) {
      await expect(ask).toContainText('Review image retry')
      assert.equal(calls.length, 1)
      await button('Send').click()
      await expect(submit).toBeEnabled()
      await submit.click()
    }
    await expect(field).toHaveValue('')
    await expect(page.getByText('Image request · ' + provider + ' only', { exact: true })).toBeVisible()
    const call = calls.at(-1)
    assert.deepEqual(call.order, [model])
    assert.equal(call.images.length, count)
    assert.deepEqual(
      call.images.map((b) => b.readUInt32BE(16)),
      Array.from({ length: count }, (_, i) => 600 + i),
    )
    assert.ok(call.images.every((image) => validateVisionPng(image)))
    assert.doesNotMatch(call.prompt, /private-screen|secret-editor-instructions/)
    assert.ok(call.prompt.endsWith(query))
    assert.equal(uploads.length, before + count)
    assert.ok(uploads.every((name) => /^image-\d{2,3}\.png$/.test(name)))
    assert.deepEqual(posts.at(-1).vision, {
      provider: model,
      confirmed: true,
      digests: call.images.map((b) => createHash('sha256').update(b).digest('hex')),
    })
    await capture('posted-' + model)
  }
  assert.equal(posts.length, 3)
  assert.deepEqual(posts[0], posts[1])
  assert.equal(calls.length, 2)
  assert.deepEqual(errors, [])
  console.log(
    'PASS drag-and-drop, Claude 100 and ChatGPT 12, review navigation, confirmed PNG order, retry after lost acknowledgement, desktop and 320px',
  )
} finally {
  await browser?.close()
  server.close()
  server.closeAllConnections()
  runtime.close()
  attachments.close()
  rmSync(directory, { recursive: true, force: true })
}
