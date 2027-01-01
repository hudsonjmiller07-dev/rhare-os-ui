// One private phone-size chat with a synthetic clip, a cancelled transfer
// and a lost response. Use RGOS_TEST_DIST pointing at a fresh branded build.
import { chromium, expect, webkit } from '@playwright/test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { createAttachments } from '../../rgos/server/attachments.mjs'
import { createApp } from '../../rgos/server/http.mjs'
import { createRuntime } from '../../rgos/server/runtime.mjs'

const directory = mkdtempSync(join(process.cwd(), '.phone-video-'))
const dist = process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url))
const listeners = new Set()
let browser, runtime, attachments, server
try {
  delete process.env.RGOS_MEDIA_SOCKET
  const phone = join(directory, 'Phone.mov')
  execFileSync(process.env.RGOS_FFMPEG || 'ffmpeg', [
    '-v', 'error', '-nostdin', '-f', 'lavfi', '-i', 'testsrc2=size=1280x720:d=60:r=24',
    '-f', 'lavfi', '-i', 'sine=d=60', '-threads', '2', '-c:v', 'libx264', '-preset', 'ultrafast',
    '-b:v', '4700k', '-c:a', 'aac', phone,
  ], { timeout: 90_000 })
  assert.ok(statSync(phone).size > 25 * 1024 ** 2)
  const storage = { status: () => ({ state: 'ok', freeBytes: 4 * 1024 ** 3 }) }
  attachments = createAttachments({ directory, storage })
  const upload = attachments.upload
  let cancel = true, lose = true
  const offsets = []
  attachments.upload = async (req, auth) => {
    const result = await upload(req, auth)
    const action = req.headers['x-rgos-video']
    if (action === 'cancel') cancel = false
    if (action === 'part') {
      if (cancel) await wait(1500)
      else {
        offsets.push(Number(req.headers['x-rgos-offset']))
        if (lose) {
          lose = false
          throw Object.assign(Error('Lost reply'), { expose: true, status: 503 })
        }
      }
    }
    return result
  }
  runtime = createRuntime({
    attachments, path: join(directory, 'test.sqlite'), memoryOptions: { env: {} },
    availability: async () => ({ claude: { ready: true } }),
    onChange: () => listeners.forEach(fn => fn()),
    runWithFallback: async ([provider]) => ({ provider, text: JSON.stringify({ text: 'Received.' }) }),
  })
  const { threadId } = await runtime.action({ type: 'createBot', name: 'Film', order: ['claude'] })
  server = createApp({ runtime, attachments, push: { publicKey: null }, dist,
    subscribe: fn => (listeners.add(fn), () => listeners.delete(fn)) })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  browser = process.env.RGOS_WEBKIT === '1' ? await webkit.launch() : await chromium.launch({ channel: 'chrome' })
  const page = await browser.newPage({
    viewport: { width: 375, height: 760 }, isMobile: true, hasTouch: true, serviceWorkers: 'block',
  })
  page.setDefaultTimeout(12_000)
  await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
  await page.goto(origin + '/n/' + threadId)
  const button = name => page.getByRole('button', { name, exact: true })
  await page.getByLabel('Choose attachments').setInputFiles(phone)
  await expect(page.getByText(/only a smaller copy/)).toBeVisible()
  await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Check this clip')
  await button('Send').click()
  const progress = page.locator('.video-upload')
  await expect(progress).toContainText('Uploading video')
  assert.ok(await progress.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
  await progress.getByRole('button', { name: 'Cancel' }).click()
  await expect(page.getByText('Video upload cancelled.')).toBeVisible()
  await expect(page.getByRole('textbox', { name: 'Message', exact: true })).toHaveValue('Check this clip')
  await expect.poll(() => cancel).toBe(false)
  await expect.poll(() => readdirSync(join(directory, 'attachments')).length).toBe(0)
  await button('Send').click()
  await expect(progress).toContainText('Reconnecting')
  await expect(progress).toContainText('Making a smaller video', { timeout: 20_000 })
  const sent = async () => (await runtime.snapshot()).messages.filter(m => m.attachments?.length)
  await expect.poll(async () => (await sent()).length, { timeout: 90_000 }).toBe(1)
  const [file] = (await sent())[0].attachments
  assert.equal(file.type, 'video/mp4')
  assert.ok(file.size <= 25 * 1024 ** 2)
  assert.deepEqual(readdirSync(join(directory, 'attachments')), [file.id])
  assert.equal(offsets[0], 0)
  assert.equal(offsets[1], 8 * 1024 ** 2)
  assert.equal(new Set(offsets).size, offsets.length)
  console.log('Phone layout, cancel, resume and send passed.', statSync(phone).size, 'bytes to', file.size)
} finally {
  await browser?.close()
  server?.close()
  server?.closeAllConnections()
  attachments?.close()
  runtime?.close()
  rmSync(directory, { recursive: true, force: true })
}
