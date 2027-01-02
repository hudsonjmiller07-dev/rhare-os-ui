// Production UI, private temporary worker and entirely synthetic screenshots.
// No account, clipboard, microphone, file picker, or provider is contacted.
import { chromium, expect, webkit } from '@playwright/test'
import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import process from 'node:process'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { createApp } from '../../rgos/server/http.mjs'
import { createRuntime } from '../../rgos/server/runtime.mjs'
import { createAttachments } from '../../rgos/server/attachments.mjs'
import { PROVIDERS } from '../../rgos/server/providers.mjs'

const directory = mkdtempSync(join(tmpdir(), 'rgos-batch-'))
const listeners = new Set()
const storage = { status: () => ({ state: 'ok', freeBytes: 10 * 1024 ** 3 }) }
const attachments = createAttachments({ directory, storage })
const upload = attachments.upload
let inflight = 0,
  peak = 0,
  fail = false
const requests = [],
  finished = [],
  prompts = []
attachments.upload = async (...args) => {
  const name = decodeURIComponent(args[0].headers['x-rgos-name'])
  requests.push(name)
  peak = Math.max(peak, ++inflight)
  try {
    const file = await upload(...args)
    // Return receipts out of order and lose one after the bytes arrive.
    await delay(name.endsWith('001.png') ? 140 : 16)
    if (fail && name.endsWith('009.png')) {
      fail = false
      throw Object.assign(Error('Interrupted upload'), { expose: true, status: 503 })
    }
    finished.push(name)
    return file
  } finally {
    inflight--
  }
}
const runtime = createRuntime({
  path: join(directory, 'fixture.sqlite'),
  attachments,
  memoryOptions: { env: {} },
  availability: async () => Object.fromEntries(PROVIDERS.map((id) => [id, { ready: true }])),
  runWithFallback: async ([provider], prompt) => {
    prompts.push(prompt)
    return { provider, text: 'Fixture answer.', attempts: [] }
  },
  onChange: () => listeners.forEach((fn) => fn()),
})
const server = createApp({
  runtime,
  attachments,
  push: { publicKey: null },
  subscribe(fn) {
    listeners.add(fn)
    return () => listeners.delete(fn)
  },
  dist: process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url)),
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
const wk = process.env.RGOS_WEBKIT === '1'
let browser
try {
  const other = await runtime.action({ type: 'createBot', name: 'Other', order: PROVIDERS })
  browser = await (wk ? webkit.launch() : chromium.launch({ headless: true }))
  for (const mobile of [false, true]) {
    const name = mobile ? 'Phone' : 'Desktop'
    const { threadId } = await runtime.action({ type: 'createBot', name, order: PROVIDERS })
    const url = origin + '/n/' + threadId
    const context = await browser.newContext({
      serviceWorkers: 'block',
      reducedMotion: 'reduce',
      viewport: mobile ? { width: 320, height: 640 } : { width: 1280, height: 820 },
      hasTouch: mobile,
      isMobile: mobile,
    })
    context.setDefaultTimeout(9000)
    const errors = [],
      sends = []
    context.on('weberror', (e) => errors.push(e.error().message))
    await context.route('**/*', (r) => {
      if (new URL(r.request().url()).origin === origin) return r.continue()
      errors.push('Unexpected network request')
      return r.abort()
    })
    context.on('request', (req) => {
      if (req.url() === origin + '/api/action') sends.push(req.postDataJSON())
    })
    const page = await context.newPage()
    const btn = (name, root = page) => root.getByRole('button', { name, exact: true })
    const field = page.getByRole('textbox', { name: 'Message', exact: true })
    const shot = async (stage) => {
      const overflows = await page
        .locator('html,.chat,.send-area,.batch-tools,.file-chip,.shared-batch,.shared-file,.bubble,.composer')
        .evaluateAll((all) =>
          all
            .filter((el) => el.scrollWidth > el.clientWidth + 2)
            .map((el) => [el.className, el.clientWidth, el.scrollWidth]),
        )
      assert.deepEqual(overflows, [], stage)
      if (process.env.RGOS_SCREENSHOTS)
        await page.screenshot({
          animations: 'disabled',
          path: join(process.env.RGOS_SCREENSHOTS, 'batch-' + name + '-' + stage + '.png'),
        })
    }
    const chips = page.locator('.file-chip b')
    const saved = () =>
      expect(page.getByText('Draft saved on this device', { exact: true })).toBeVisible({ timeout: 15000 })
    const switchTo = async (name, id) => {
      if (mobile) await btn('Conversations').click()
      await btn(name, page.locator('.roster')).click()
      await expect(page).toHaveURL(origin + '/n/' + id)
    }
    // A reload brings the text and every attachment back without a prompt.
    const restore = async (n) => {
      await page.reload()
      await expect(chips).toHaveCount(n, { timeout: 15000 })
      await expect(field).toHaveValue(caption)
      await expect(btn('Saved draft')).toHaveCount(0)
      await saved()
    }
    await page.goto(url)
    await btn('Chat tools').click()
    await page.getByRole('menuitem', { name: 'Settings', exact: true }).click()
    await expect(page.getByRole('switch', { name: 'Keep drafts on this device' })).toBeChecked()
    await expect(page.getByText('0 of 40 drafts')).toBeVisible()
    await page.keyboard.press('Escape')
    const caption = 'Only this caption goes to a model.'
    await field.fill(caption)
    const png = await page.evaluate(() => {
      const c = document.createElement('canvas')
      c.width = 180
      c.height = 240
      const ctx = c.getContext('2d')
      ctx.fillStyle = '#235879'
      ctx.fillRect(0, 0, c.width, c.height)
      ctx.fillStyle = '#7de3ff'
      ctx.fillRect(15, 130, 150, 28)
      ctx.fillStyle = 'white'
      ctx.font = 'bold 24px sans-serif'
      ctx.fillText('Preview', 15, 94)
      return c.toDataURL('image/png').split(',')[1]
    })
    const names = Array.from({ length: 101 }, (_, i) => name + ' ' + String(i + 1).padStart(3, '0') + '.png')
    const stage = async (how, list, sizes) => {
      const target = how === 'paste' ? field : page.locator('main.chat')
      return target.evaluate(
        (element, { how, list, png, sizes }) => {
          const data = new DataTransfer()
          const bytes = Uint8Array.from(atob(png), (c) => c.charCodeAt(0))
          list.forEach((n, i) => {
            const file = new File([bytes], n, { type: 'image/png' })
            data.items.add(file)
            // A synthetic File.size keeps the overflow checks under a few KB.
            if (sizes) Object.defineProperty(data.files[i], 'size', { value: sizes[i] })
          })
          const e = new Event(how, { bubbles: true, cancelable: true })
          Object.defineProperty(e, how === 'paste' ? 'clipboardData' : 'dataTransfer', { value: data })
          return !element.dispatchEvent(e)
        },
        { how, list, png, sizes },
      )
    }
    const remove = async () => {
      await btn('Remove all').click()
      await btn('Remove files').click()
      await expect(chips).toHaveCount(0)
      await expect(field).toHaveValue(caption)
    }
    await page
      .getByLabel('Choose attachments')
      .setInputFiles({ name: names[0], mimeType: 'image/png', buffer: Buffer.from(png, 'base64') })
    assert(await stage('paste', names.slice(1, 3)))
    await expect(chips).toHaveText(names.slice(0, 3))
    await btn('Remove ' + names[1]).click()
    await expect(chips).toHaveText([names[0], names[2]])
    await btn('Remove all').click()
    await btn('Keep files').click()
    await expect(chips).toHaveCount(2)
    await remove()
    const max = 4 * 1024 ** 3
    assert(await stage('drop', [names[0]], [max + 1]))
    await expect(page.getByText('Choose files up to 4 GB each.')).toBeVisible()
    assert(await stage('drop', names.slice(0, 3), [max, max, 1]))
    await expect(page.getByText('Choose files totaling up to 8 GB a message.')).toBeVisible()
    await expect(chips).toHaveCount(0)
    if (!mobile) {
      // Exercise large encrypted file parts in a real IndexedDB transaction.
      await field.evaluate((el) => {
        const data = new DataTransfer()
        const payload = new Blob([new Uint8Array(17 * 1024 ** 2)])
        for (const filename of ['one.bin', 'two.bin']) data.items.add(new File([payload], filename))
        const e = new Event('paste', { bubbles: true, cancelable: true })
        Object.defineProperty(e, 'clipboardData', { value: data })
        el.dispatchEvent(e)
      })
      await expect(chips).toHaveText(['one.bin', 'two.bin'])
      await saved()
      await restore(2)
      await remove()
    }
    assert(await stage('dragover', names.slice(0, 2)))
    await expect(page.getByText('Drop files for ' + name)).toBeVisible()
    await shot('drop')
    const expected = names.slice(0, 100)
    assert(await stage('drop', expected))
    await expect(page.locator('.file-drop')).toHaveCount(0)
    await expect(chips).toHaveText(expected)
    await expect(page.locator('.batch-thumb canvas[data-ready]').first()).toBeVisible()
    assert((await page.locator('.batch-thumb canvas[data-ready]').count()) < 10)
    await shot('queue')
    await btn('Next attachments').click()
    await expect(btn('Previous attachments')).toBeEnabled()
    await btn('Previous attachments').click()
    await expect(btn('Previous attachments')).toBeDisabled()
    assert(await stage('paste', [names[100]]))
    await expect(page.getByText('Attach up to 100 files at once.')).toBeVisible()
    await expect(chips).toHaveText(expected)
    await saved()
    await switchTo('Other', other.threadId)
    await expect(chips).toHaveCount(0)
    await expect(field).toHaveValue('')
    await switchTo(name, threadId)
    await expect(chips).toHaveText(expected)
    await expect(field).toHaveValue(caption)
    await saved()
    await restore(100)
    await expect(chips).toHaveText(expected)
    await expect(field).toHaveValue(caption)
    assert.equal(requests.length, 0)
    assert.deepEqual(sends, [])
    // Plain file-only send, with a failed transfer followed by the same retry.
    await field.fill('')
    await saved()
    fail = true
    await btn('Send').click()
    await expect(page.getByText(/Interrupted upload/)).toBeVisible()
    // With nothing typed since, the whole batch is back in the composer.
    await expect(chips).toHaveText(expected)
    assert.deepEqual(sends, [])
    assert(requests.length < 20, 'worker pool must stop on failure')
    await expect.poll(() => inflight).toBe(0)
    assert.equal(peak, 3)
    assert.notEqual(finished[0], expected[0])
    const acknowledged = [...finished]
    await btn('Send').click()
    await expect(page.locator('.shared-batch')).toBeVisible({ timeout: 15000 })
    assert.equal(peak, 3)
    assert.equal(
      requests.filter((n) => n === names[1]).length,
      1,
      'acknowledged uploads should not be repeated',
    )
    for (const name of acknowledged)
      assert.equal(requests.filter((n) => n === name).length, 1, 'sent twice: ' + name)
    assert.equal(sends.length, 1)
    assert(!sends[0].vision)
    assert.equal(sends[0].attachmentIds.length, 100)
    const sent = (await runtime.snapshot()).messages.filter((m) => m.threadId === threadId)
    assert.equal(sent.length, 1)
    assert.deepEqual(
      sent[0].attachments.map((item) => item.name),
      expected,
    )
    assert.deepEqual(
      sent[0].attachments.map((item) => item.id),
      sends[0].attachmentIds,
    )
    assert.deepEqual(prompts, [])
    await expect(chips).toHaveCount(0)
    await expect(page.locator('.shared-file')).toHaveCount(4)
    await shot('sent')
    await btn('Next files').click()
    await expect(btn('View ' + expected[4])).toBeVisible()
    await page.getByRole('slider', { name: 'Attachment page' }).press('End')
    await btn('View ' + expected[99]).click()
    await btn('Close chat files').click()
    await expect(page.getByRole('link', { name: 'Download ' + expected[99] })).toHaveAttribute(
      'download',
      expected[99],
    )
    await page.reload()
    await expect(page.locator('.shared-batch')).toBeVisible()
    await expect(btn('Saved draft')).toHaveCount(0)
    assert.deepEqual(errors, [])
    requests.length = finished.length = peak = 0
    await context.close()
  }
  console.log(
    'PASS (' +
      (wk ? 'WebKit' : 'Chrome') +
      ') desktop and phone, 100 attachments in order, drop, paste, limits, removal, private recovery, failed upload and retry, bounded parallelism and paged previews.',
  )
} finally {
  await browser?.close()
  server.closeAllConnections()
  server.close()
  runtime.close()
  attachments.close()
  rmSync(directory, { recursive: true, force: true })
}
