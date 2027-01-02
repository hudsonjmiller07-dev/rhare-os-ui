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
const directory = mkdtempSync(join(tmpdir(), 'rgos-vision-ui-'))
const changes = new Set()
const calls = [],
  uploads = [],
  posts = [],
  errors = []
let ready = false,
  loseAgain = false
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
  runWithFallback: async (order, prompt, { image }) => {
    calls.push({ order, prompt, image })
    if (image && prompt.endsWith('Check after sign-in') && ready) {
      ready = false
      throw Object.assign(Error(), { code: 'unavailable' })
    }
    return {
      provider: order[0],
      text: image
        ? 'The coral sun meets the horizon. Try moving the title into the open sky.'
        : 'I received the caption.',
    }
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
  page.setDefaultTimeout(7000)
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
      if (p.vision && (posts.length === 1 || loseAgain)) {
        loseAgain = false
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
  const input = () => page.getByLabel('Choose attachments')
  const ask = button('Ask about image'),
    submit = button('Send image to ChatGPT', dialog)
  const question = dialog.getByRole('textbox', { name: 'Question' })
  const preview = dialog.getByAltText('Image to send to ChatGPT')
  const capture = async (name) => {
    await expect
      .poll(() =>
        page.evaluate(() =>
          Array.from(document.querySelectorAll('html,.rp-popup,.rp-body,.iq-review,.composer,.iq-action'))
            .filter((el) => el.scrollWidth > el.clientWidth + 2)
            .map((el) => el.className || 'html'),
        ),
      )
      .toEqual([])
    if (process.env.RGOS_SCREENSHOTS)
      await page.screenshot({
        path: join(process.env.RGOS_SCREENSHOTS, 'vision-' + name + '.png'),
        animations: 'disabled',
      })
  }
  await page.goto(url)
  const pic = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 2048
    canvas.height = 1024
    const ctx = canvas.getContext('2d')
    const g = ctx.createLinearGradient(0, 0, 0, 780)
    g.addColorStop(0, '#7aa1bf')
    g.addColorStop(0.55, '#f7c8a5')
    g.addColorStop(1, '#f2a57f')
    ctx.fillStyle = g
    ctx.fillRect(0, 0, 2048, 1024)
    ctx.fillStyle = '#ff684e'
    ctx.beginPath()
    ctx.arc(1460, 510, 260, 0, 2 * Math.PI)
    ctx.fill()
    ctx.fillStyle = '#435f75'
    ctx.fillRect(0, 595, 2048, 450)
    for (let i = 0; i < 65; i++) {
      ctx.fillStyle = i % 2 ? '#ffab7a' : '#f59b77'
      ctx.fillRect(1460 - (69 - i) * 3 + Math.sin(i * 10) * 32, 596 + i * 6, 6 * (69 - i), 3)
    }
    for (let s = 0; s < 3; s++) {
      ctx.beginPath()
      ctx.moveTo(0, 400 + 140 * s)
      for (let i = 0; i < 2100; i += 10)
        ctx.lineTo(i, 430 + s * 118 + i * 0.23 + 110 * Math.sin(i / 260 + s) + 22 * Math.cos(i / 91))
      ctx.lineTo(2048, 1024)
      ctx.lineTo(0, 1024)
      ctx.closePath()
      ctx.fillStyle = ['#354961', '#21364c', '#11253b'][s]
      ctx.fill()
    }
    ctx.fillStyle = '#fff6dc'
    ctx.font = 'bold 145px Georgia'
    ctx.fillText('Afterlight', 114, 845)
    ctx.font = '38px sans-serif'
    ctx.fillText('A   S H O R T   F I L M', 121, 929)
    ctx.clearRect(0, 0, 4, 4)
    return canvas.toDataURL().split(',')[1]
  })
  const file = { name: 'Private-shot.png', mimeType: 'image/png', buffer: Buffer.from(pic, 'base64') }
  const initial = 'Where would you place the title?'
  await input().setInputFiles(file)
  await page.getByLabel('Image model', { exact: true }).selectOption('chatgpt')
  await field.fill(initial)
  await ask.click()
  const manage = button('Manage ChatGPT', dialog)
  await expect(manage).toBeVisible()
  await expect(submit).toBeDisabled()
  await expect(question).toHaveValue(initial)
  for (const edit of [
    'Keep this question when I manage the subscription.',
    '',
    'Title placement?\n  Left or right?',
  ]) {
    await question.fill(edit)
    await expect(question).toHaveValue(edit)
    await manage.click()
    await expect(question).toHaveCount(0)
    await button('Close dialog').click()
    await expect(question).toHaveValue(edit)
    await expect(submit).toBeDisabled()
  }
  // A replacement can be visible before the editor gets its change event.
  // Leave in the same task so no intervening render can mask a stale snapshot.
  const replacement = 'What about the subtitle?'
  await manage.evaluate((button, value) => {
    const field = button.closest('.iq-review').querySelector('textarea')
    field.setRangeText(value, 0, field.value.length)
    button.click()
  }, replacement)
  await expect(question).toHaveCount(0)
  await button('Close dialog').click()
  await expect(question).toHaveValue(replacement)
  await expect(submit).toBeDisabled()
  await button('Close', dialog).click()
  await expect(field).toHaveValue(initial)
  await ask.click()
  await expect(question).toHaveValue(initial)
  await button('Close', dialog).click()
  await expect(field).toHaveValue(initial)
  assert.equal(uploads.length, 0)
  assert.equal(calls.length, 0)
  ready = true
  await page.reload()
  // Drafts are kept by default. The question and its image are already back.
  await expect(field).toHaveValue(initial)
  await expect(ask).toBeVisible()
  await page.getByLabel('Image model', { exact: true }).selectOption('chatgpt')
  await ask.click()
  await expect(question).toHaveValue(initial)
  await expect(submit).toBeEnabled()
  await expect(dialog).toContainText('1536 × 768')
  await preview.evaluate((el) => el.decode())
  await capture('review')
  await button('Enlarge preview').click()
  await button('Fit preview').click()
  await question.fill(' ')
  await expect(submit).toBeDisabled()
  await button('Close', dialog).click()
  await expect(field).toHaveValue(initial)
  await expect(page.getByText(file.name, { exact: true }).first()).toBeVisible()
  assert.equal(uploads.length + posts.length, 0)
  await page.setViewportSize({ width: 320, height: 692 })
  await ask.tap()
  await expect(submit).toBeEnabled()
  await preview.evaluate((el) => el.decode())
  await expect(submit).toBeInViewport({ ratio: 0.98 })
  await capture('phone')
  const final = 'Where could we move the title on this poster?'
  await question.fill(final)
  await submit.tap()
  await expect(ask).toContainText('Review image retry')
  await expect(field).toHaveValue(final)
  assert.equal(calls.length, 1, JSON.stringify(errors))
  await button('Send').tap()
  await expect(submit).toBeEnabled()
  await expect(question).toHaveValue(final)
  assert.equal(posts.length, 1)
  await submit.tap()
  await expect(field).toHaveValue('')
  await expect(page.getByText('Image request · ChatGPT only', { exact: true })).toBeVisible()
  await expect(
    page
      .getByRole('log')
      .getByText(/The coral sun meets/)
      .first(),
  ).toBeVisible()
  await page.setViewportSize({ width: 1160, height: 820 })
  await capture('result')
  // The box empties at once, before the server has the request.
  await expect.poll(() => posts.length).toBe(2)
  assert.equal(uploads.length, 1)
  assert.equal(decodeURIComponent(uploads[0]), 'Image review.png')
  assert.equal(calls.length, 1)
  assert.deepEqual(posts[1], posts[0])
  assert.deepEqual(calls[0].order, ['chatgpt'])
  assert.ok(validateVisionPng(calls[0].image))
  assert.equal(calls[0].image.readUInt32BE(16), 1536)
  assert.equal(calls[0].image.readUInt32BE(20), 768)
  assert.ok(calls[0].prompt.endsWith(final))
  assert.doesNotMatch(calls[0].prompt, /secret-editor|Private-shot/)
  assert.deepEqual(posts[0].vision, {
    confirmed: true,
    digest: createHash('sha256').update(calls[0].image).digest('hex'),
  })
  await input().setInputFiles(file)
  await page.getByLabel('Image model', { exact: true }).selectOption('chatgpt')
  await field.fill('Read the caption only')
  await button('Send').click()
  await expect(page.getByRole('log').getByText('I received the caption.').first()).toBeVisible()
  assert.equal(calls.length, 2)
  assert.equal(calls[1].image, undefined)
  assert.doesNotMatch(calls[1].prompt, /The coral sun|this poster/)
  await input().setInputFiles(file)
  await page.getByLabel('Image model', { exact: true }).selectOption('chatgpt')
  await ask.click()
  loseAgain = true
  await question.fill('Check the background too')
  await submit.click()
  await expect(ask).toContainText('Review image retry')
  await ask.click()
  await question.fill('Check the foreground instead')
  await expect(dialog).toContainText('Your previous request may have arrived')
  await button('Send as new image request').click()
  await expect(field).toHaveValue('')
  await expect.poll(() => posts.length).toBe(5)
  await expect.poll(() => calls.length).toBe(4)
  assert.notEqual(posts.at(-1).requestId, posts.at(-2).requestId)
  assert.notDeepEqual(posts.at(-1).attachmentIds, posts.at(-2).attachmentIds)
  assert.deepEqual(calls[2].image, calls[3].image)
  await input().setInputFiles(file)
  await page.getByLabel('Image model', { exact: true }).selectOption('chatgpt')
  await ask.click()
  await question.fill('Check after sign-in')
  await submit.click()
  await expect(button('Connect ChatGPT')).toBeVisible()
  await expect(button('Resume image with ChatGPT')).toBeDisabled()
  await expect(page.getByRole('log').getByText(/Connect ChatGPT, then choose Resume/)).toBeVisible()
  await expect(button('Restore')).toHaveCount(3)
  await page.reload()
  await expect(button('Resume image with ChatGPT')).toBeDisabled()
  assert.equal(calls.length, 5)
  assert.deepEqual(errors, [])
  console.log(
    'PASS image review, cancel, disabled account, private raster, explicit consent, lost acknowledgement, no duplicate, standard Send, narrow viewport',
  )
} finally {
  await browser?.close()
  server.close()
  server.closeAllConnections()
  runtime.close()
  attachments.close()
  rmSync(directory, { recursive: true, force: true })
}
