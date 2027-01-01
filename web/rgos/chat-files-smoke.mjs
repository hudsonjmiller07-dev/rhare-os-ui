// Only synthetic files on a disposable loopback server. No accounts, external
// fetches, remote storage, microphone or model are needed.
import { chromium, expect, webkit } from '@playwright/test'
import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import process from 'node:process'
import { execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createApp } from '../../rgos/server/http.mjs'
import { createRuntime } from '../../rgos/server/runtime.mjs'
import { createAttachments } from '../../rgos/server/attachments.mjs'
import { PROVIDERS } from '../../rgos/server/providers.mjs'

const directory = mkdtempSync(join(tmpdir(), 'rgos-gallery-'))
const storage = { status: () => ({ state: 'ok', freeBytes: 10 * 1024 ** 3 }) }
const attachments = createAttachments({ directory, storage })
const dates = new Map()
const runtime = createRuntime({
  path: ':memory:',
  attachments,
  memoryOptions: { env: {} },
  availability: async () => Object.fromEntries(PROVIDERS.map((id) => [id, { ready: false, reason: 'Test' }])),
  runWithFallback: () => assert.fail('Browsing files must not use a model'),
})
const server = createApp({
  runtime: {
    ...runtime,
    async snapshot(since) {
      const snapshot = await runtime.snapshot(since)
      for (const row of snapshot.messages) row.createdAt = dates.get(row.runId) ?? row.createdAt
      return snapshot
    },
  },
  push: { publicKey: null },
  attachments,
  subscribe: () => () => {},
  dist: process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url)),
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
const wk = process.env.RGOS_WEBKIT === '1'
let browser
try {
  const { csrf } = await (await fetch(origin + '/api/state')).json()
  const makeBot = (name) => runtime.action({ type: 'createBot', name, order: PROVIDERS })
  const a = await makeBot('Image editor'),
    b = await makeBot('Client'),
    empty = await makeBot('Empty')
  const group = await runtime.action({
    type: 'createGroup',
    title: 'W'.repeat(100),
    botIds: [a.botId, b.botId],
  })
  const today = new Date()
  const day = (delta) => new Date(today.getFullYear(), today.getMonth(), today.getDate() + delta).getTime()
  async function upload(name, body, type = 'application/octet-stream') {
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
  let serial = 0
  async function send(files, offset = 0, thread = group) {
    const result = await runtime.action({
      type: 'send',
      threadId: thread.threadId,
      text: '',
      attachmentIds: files.map((f) => f.id),
      requestId: crypto.randomUUID(),
    })
    dates.set(result.runId, day(offset) + 3600000 + serial++ * 1000)
    return result.runId
  }
  const generate = (name, source, ...args) => {
    const dest = join(directory, name)
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', source, ...args, dest])
    return readFileSync(dest)
  }
  const scene =
    'gradients=size=480x270:c0=0x19314d:c1=0x925fd5:c2=0xffab75:nb_colors=3:x0=5:y0=0:x1=470:y1=270'
  const mp4 = generate(
    'Trailer.mp4',
    scene,
    '-t',
    '2',
    '-pix_fmt',
    'yuv420p',
    '-c:v',
    'libx264',
    '-movflags',
    '+faststart',
  )
  const wav = generate('Silence.wav', 'anullsrc=r=8000:cl=mono', '-t', '1')
  const png = generate('Light.png', scene, '-frames:v', '1')
  const blue = generate(
    'Sky.png',
    scene.replace('925fd5', '03b2bd').replace('ffab75', 'a4f6da'),
    '-frames:v',
    '1',
  )
  const hidden = await upload('Other conversation.png', png)
  await send([hidden], 0, b)
  const orphan = await upload('Unsent draft.png', png)
  const long = 'W'.repeat(245) + '.pdf'
  const oldest = await upload(long, 'unpreviewable binary')
  const first = await send([oldest], -50)
  // More than the 80 messages rendered in chat. The gallery must use full history.
  for (let i = 0; i < 81; i++) await send([await upload('Brief ' + i + '.csv', 'a,b')], -35)
  await send([await upload('Earlier notes.txt', 'plain text')], -12)
  for (let i = 0; i < 4; i++)
    await send(
      await Promise.all([0, 1, 2, 3].map((j) => upload('Frame ' + (i * 4 + j) + '.png', j % 2 ? png : blue))),
      -1,
    )
  const forged = await upload('Looks like a video.mp4', '<svg onload="throw Error()"/>', 'video/mp4')
  assert.equal(forged.type, 'application/octet-stream')
  await send([forged, await upload('Draft.pdf', 'Synthetic notes')], -1)
  const video = await upload('Trailer.mp4', mp4, 'video/mp4')
  const picture = await upload('Café.png', png)
  const sound = await upload('Voice note.wav', wav)
  await send([picture, video, sound, await upload('Schedule.txt', 'draft schedule')])
  const initial = await runtime.snapshot()
  const firstId = initial.messages.find((m) => m.runId === first).id
  const threadPath = origin + '/n/' + group.threadId
  browser = wk ? await webkit.launch({ headless: true }) : await chromium.launch({ headless: true })
  for (const width of [1280, 320]) {
    const mobile = width === 320
    const page = await browser.newPage({
      viewport: { width, height: mobile ? 670 : 900 },
      hasTouch: mobile,
      isMobile: mobile,
      serviceWorkers: 'block',
      locale: 'en-US',
    })
    const errors = [],
      posts = [],
      requests = []
    let failRead = false,
      blocked
    // Install a stand-in before any app code. Never open a real system sheet.
    await page.addInitScript(() => {
      window.sheetCalls = []
      window.sheetMode = 'abort'
      const supported = ({ files }) =>
        files?.length === 1 &&
        files[0] instanceof File &&
        (files[0].type !== 'application/octet-stream' || files[0].name.endsWith('.pdf')) &&
        !(window.sheetMode === 'unsupported' && files[0].size > 1)
      Object.defineProperty(navigator, 'canShare', { value: supported })
      const openSheet = async (data) => {
        window.sheetCalls.push({
          fields: Object.keys(data),
          files: data.files.length,
          active: navigator.userActivation?.isActive,
          name: data.files[0].name,
          type: data.files[0].type,
          size: data.files[0].size,
        })
        window.sheetFile = data.files[0]
        if (window.sheetMode === 'abort') throw new DOMException('Canceled', 'AbortError')
        if (window.sheetMode === 'deny') throw new DOMException('Denied', 'NotAllowedError')
        if (window.sheetMode === 'wait') await new Promise((resolve) => (window.finishShare = resolve))
      }
      Object.defineProperty(navigator, 'share', {
        get: () => (window.sheetMode === 'missing' ? undefined : openSheet),
      })
    })
    page.on('pageerror', (e) => errors.push(e.message))
    await page.route('**/*', (route) => {
      const req = route.request(),
        u = new URL(req.url())
      // Drafts are kept by default. Their key request carries no text or files.
      if (req.url() === origin + '/api/draft-recovery' && req.postData() === '{"action":"unlock"}')
        return route.continue()
      if (u.origin !== origin) {
        errors.push('Off-origin request')
        return route.abort()
      }
      if (req.method() === 'POST') posts.push(u.pathname)
      if (u.pathname.startsWith('/api/attachments/')) {
        requests.push(u.pathname.split('/').at(-1))
        if (req.resourceType() === 'fetch' && u.pathname.endsWith(video.id)) {
          if (blocked) {
            blocked.started = true
            return blocked.release.promise.then(() => route.continue())
          }
          if (failRead) {
            failRead = false
            return route.fulfill({ status: 503, body: 'Unavailable' })
          }
        }
      }
      return route.continue()
    })
    page.setDefaultTimeout(7000)
    const dialog = page.getByRole('dialog', { name: 'Chat files' })
    const btn = (name, root = dialog) => root.getByRole('button', { name, exact: true })
    const click = (locator) => (mobile ? locator.tap() : locator.click())
    const name = (file) => dialog.locator('[data-file="' + file.id + '"]')
    const sheet = page.getByRole('dialog', { name: 'Share file', exact: true })
    const share = btn('Share file')
    const confirmShare = btn('Open share sheet', sheet)
    const cancelShare = btn('Cancel', sheet)
    const mode = (value) => page.evaluate((value) => (window.sheetMode = value), value)
    const shares = () => page.evaluate(() => window.sheetCalls)
    async function prepare(file) {
      await click(share)
      await expect(sheet).toBeVisible()
      await expect(sheet).toContainText(file.name)
      await expect(sheet).toContainText(file.size.toLocaleString('en-US') + ' bytes')
      await expect(sheet).toContainText('No chat link or message')
    }
    const search = dialog.getByRole('searchbox', { name: 'Search files' })
    const list = dialog.locator('[data-file]')
    const filter = dialog.getByRole('combobox', { name: 'Filter by date' })
    const draft = page.getByLabel('Message', { exact: true })
    const open = async () => {
      const share = btn('Chat tools', page)
      if (mobile) await click(share)
      else await share.press('Enter')
      const menu = page.getByRole('menuitem', { name: 'Chat files', exact: true })
      if (mobile) await click(menu)
      else await menu.press('Enter')
      await expect(dialog).toBeVisible()
    }
    const shot = async (tag, root = dialog) => {
      const overflow = await root.evaluate((d) =>
        [
          d,
          ...d.querySelectorAll(
            '.cf-shell,.cf-list,.cf-fields,.cf-grid,.cf-caption,.cf-stage,.cf-actions,.cf-preview,.cf-top,.cf-footer,.cf-review,.cf-original,.cf-confirm,.cf-confirm button',
          ),
        ]
          .filter((e) => e.scrollWidth > e.clientWidth + 1)
          .map((e) => [e.className, e.scrollWidth, e.clientWidth]),
      )
      assert.deepEqual(overflow, [])
      if (process.env.RGOS_SCREENSHOTS)
        await page.screenshot({
          animations: 'disabled',
          path: join(
            process.env.RGOS_SCREENSHOTS,
            'gallery-' + (wk ? 'webkit' : 'chrome') + '-' + width + '-' + tag + '.png',
          ),
        })
    }
    const download = async (file, contents) => {
      const link = dialog.getByRole('link', { name: 'Download' })
      await expect(link).toHaveAttribute('href', '/api/attachments/' + file.id + '?download=1')
      const received = page.waitForEvent('download')
      await click(link)
      const result = await received
      // macOS WebKit can return a decomposed form of an accented file name.
      assert.equal(result.suggestedFilename().normalize('NFC'), file.name)
      assert.deepEqual(readFileSync(await result.path()), Buffer.from(contents))
    }
    await page.goto(origin + '/n/' + empty.threadId)
    const shortcut = btn('Chat files', page)
    await expect(draft).toBeVisible()
    await expect(shortcut).toHaveCount(0)
    await open()
    await expect(dialog).toContainText('No files yet')
    await expect(list).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await page.goto(threadPath)
    await draft.fill('Keep this draft')
    await expect(page.locator('article video')).toHaveCount(1)
    await expect(shortcut).toBeVisible()
    const stream = page.locator('.stream')
    const distance = () => stream.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop)
    await expect.poll(distance).toBeLessThan(3)
    await draft.fill('Line one\nLine two\nLine three\nLine four\nLine five')
    await expect.poll(distance).toBeLessThan(3)
    await stream.evaluate((el) => {
      el.scrollTop -= 460
    })
    await expect(btn('Jump to latest', page)).toBeVisible()
    await draft.fill('Keep this draft')
    await expect.poll(distance).toBeGreaterThan(220)
    await click(btn('Jump to latest', page))
    await expect.poll(distance).toBeLessThan(3)
    const overlaps = await page.locator('.chat-head').evaluate((head) => {
      const controls = [...head.querySelectorAll('button')]
        .map((b) => b.getBoundingClientRect())
        .filter((r) => r.width)
      return controls.some((a, i) => controls.slice(i + 1).some((b) => a.left < b.right && a.right > b.left))
    })
    assert.equal(overlaps, false)
    await click(shortcut)
    await expect(dialog.getByRole('status')).toHaveText('105 files')
    await click(btn('Close chat files'))
    const inline = btn('Open ' + video.name + ' in chat files', page)
    await inline.evaluate((node) => node.scrollIntoView({ block: 'center', behavior: 'instant' }))
    await expect(inline).toBeInViewport({ ratio: 1 })
    await mode('missing')
    await click(inline)
    await expect(share).toHaveCount(0)
    await mode('abort')
    await expect(dialog.locator('video')).toBeVisible()
    await expect(btn('Edit in Studio')).toHaveCount(0)
    await click(btn('Back to files'))
    await expect(name(video)).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(draft).toHaveValue('Keep this draft')
    await expect(page.locator('article').filter({ hasText: long })).toHaveCount(0)
    await open()
    await expect(list).toHaveCount(12)
    await expect(dialog.getByRole('status')).toHaveText('105 files')
    await expect(dialog.locator('.cf-grid video,.cf-grid audio')).toHaveCount(0)
    await expect
      .poll(() =>
        name(picture)
          .locator('img')
          .evaluate((i) => i.naturalWidth),
      )
      .toBe(480)
    await shot('all')
    await click(btn('Next page'))
    await expect(dialog.locator('.cf-footer')).toContainText('2 / 9')
    await click(btn('Previous page'))
    await click(btn('Images'))
    await expect(dialog.getByRole('status')).toHaveText('17 files')
    await expect(dialog.locator('.cf-grid img')).toHaveCount(12)
    await list.last().press('Enter')
    await expect(btn('Back to files')).toBeFocused()
    await page.keyboard.press('ArrowRight')
    await expect(dialog.locator('.cf-nav')).toHaveText('13 / 17')
    await page.keyboard.press('Escape')
    await expect(list.first()).toBeFocused()
    await expect(dialog.locator('.cf-footer')).toContainText('2 / 2')
    await filter.selectOption(String(day(-1)))
    await expect(dialog.getByRole('status')).toHaveText('16 files')
    await filter.selectOption(String(day(0)))
    await expect(list).toHaveCount(1)
    await click(btn('All'))
    await expect(list).toHaveCount(4)
    await filter.selectOption('week')
    await expect(dialog.getByRole('status')).toHaveText('22 files')
    await filter.selectOption('month')
    await expect(dialog.getByRole('status')).toHaveText('23 files')
    await search.fill('Other conversation')
    await expect(dialog).toContainText('No matching files')
    await search.fill('Unsent draft')
    await expect(list).toHaveCount(0)
    await click(btn('Clear filters'))
    await expect(filter).toHaveValue('')
    await search.fill('CAFE\u0301')
    await expect(list).toHaveCount(1)
    await name(picture).press('Enter')
    await expect(dialog.getByRole('img', { name: picture.name })).toBeVisible()
    await expect(btn('Next file')).toBeDisabled()
    // Preview, prepare and back out without opening the system share sheet.
    await prepare(picture)
    await expect(confirmShare).toBeEnabled()
    await shot('share', sheet)
    await click(cancelShare)
    await expect(sheet).toHaveCount(0)
    await expect(share).toBeFocused()
    assert.deepEqual(await shares(), [])
    // Eligibility is checked against the actual bytes even if a small sample passed.
    await mode('unsupported')
    await prepare(picture)
    await expect(sheet.getByRole('alert')).toContainText('cannot share')
    await expect(confirmShare).toBeDisabled()
    await page.keyboard.press('Escape')
    await expect(sheet).toHaveCount(0)
    assert.deepEqual(await shares(), [])
    await mode('abort')
    await prepare(picture)
    await click(confirmShare)
    await expect(sheet).toHaveCount(0)
    await expect(dialog).toContainText('Share sheet dismissed')
    await expect(share).toBeFocused()
    await mode('deny')
    await prepare(picture)
    await click(confirmShare)
    await expect(sheet.getByRole('alert')).toContainText('Could not share')
    await click(cancelShare)
    await mode('wait')
    await prepare(picture)
    await expect(confirmShare).toBeEnabled()
    if (mobile) await click(confirmShare)
    else await confirmShare.press('Enter')
    await expect(btn('Opening…', sheet)).toBeDisabled()
    await expect(cancelShare).toBeDisabled()
    await page.evaluate(() => window.finishShare())
    await expect(sheet).toHaveCount(0)
    await expect(dialog).toContainText('Check the destination app')
    const calls = await shares()
    assert.equal(calls.length, 3)
    for (const call of calls) {
      assert.notEqual(call.active, false)
      assert.deepEqual(call.fields, ['files'])
      assert.equal(call.files, 1)
      assert.equal(call.name, picture.name)
      assert.equal(call.size, picture.size)
      assert.equal(call.type, picture.type)
    }
    const sharedBytes = await page.evaluate(async () =>
      Array.from(new Uint8Array(await window.sheetFile.arrayBuffer())),
    )
    assert.deepEqual(Buffer.from(sharedBytes), png)
    await download(picture, png)
    await page.keyboard.press('Escape')
    await expect(name(picture)).toBeFocused()
    await expect(search).toHaveValue('CAFE\u0301')
    await search.clear()
    await click(name(picture))
    await expect(btn('Previous file')).toBeDisabled()
    await page.keyboard.press('ArrowRight')
    await expect(dialog.locator('video')).toBeVisible()
    await page.keyboard.press('ArrowRight')
    const audio = dialog.locator('audio')
    await expect(audio).toBeVisible()
    await expect
      .poll(() => audio.evaluate((el) => el.readyState >= 1 && el.paused && !el.autoplay))
      .toBe(true)
    await prepare(sound)
    await expect(confirmShare).toBeEnabled()
    await page.keyboard.press('ArrowLeft')
    await expect(sheet).toContainText(sound.name)
    await page.keyboard.press('Escape')
    await expect(audio).toBeVisible()
    await download(sound, wav)
    await click(btn('Back to files'))
    await expect(name(sound)).toBeFocused()
    await click(btn('Audio'))
    await expect(list).toHaveCount(1)
    await expect(name(sound)).toBeVisible()
    await click(btn('Other'))
    await click(name(forged))
    await expect(dialog).toContainText('Download to open this file.')
    await expect(dialog.locator('iframe,embed,object,video,audio,img')).toHaveCount(0)
    await expect(btn('Edit in Studio')).toHaveCount(0)
    await expect(share).toHaveCount(0)
    assert(!requests.includes(forged.id))
    await download(forged, '<svg onload="throw Error()"/>')
    await click(btn('Back to files'))
    await search.fill('W'.repeat(50))
    await expect(list).toHaveCount(1)
    await click(name(oldest))
    await prepare(oldest)
    await expect(confirmShare).toBeEnabled()
    await expect(sheet.getByRole('heading', { name: 'Share file' })).toBeInViewport({ ratio: 1 })
    await shot('share-long', sheet)
    await cancelShare.focus()
    await expect(cancelShare).toBeInViewport()
    await click(cancelShare)
    await shot('long')
    await expect(btn('View message')).toBeInViewport()
    await click(btn(long))
    await expect(btn(long)).toHaveAttribute('aria-expanded', 'true')
    await click(btn(long))
    await click(btn('View message'))
    await expect(dialog).toHaveCount(0)
    await expect(page).toHaveURL(threadPath + '#m-' + firstId)
    const target = page.locator('article[aria-current=location]')
    await expect(target).toContainText(long)
    await expect(target).toBeFocused()
    await expect(target).toBeInViewport()
    await expect(draft).toHaveValue('Keep this draft')
    await page.getByLabel('Choose attachments').setInputFiles(
      Array.from({ length: 100 }, (_, i) => ({
        name: 'Draft ' + i + '.txt',
        mimeType: 'text/plain',
        buffer: Buffer.from('preserve'),
      })),
    )
    await open()
    await click(btn('Video'))
    await expect(list).toHaveCount(1)
    await click(name(video))
    await expect(btn('Edit in Studio')).toHaveCount(0)
    await expect(dialog.locator('video')).toBeVisible()
    await click(btn('Close chat files'))
    await click(btn('Remove Draft 0.txt', page))
    await open()
    await click(name(video))
    const player = dialog.locator('video')
    await expect
      .poll(() => player.evaluate((el) => el.readyState >= 1 && el.paused && !el.autoplay))
      .toBe(true)
    await shot('video')
    failRead = true
    await prepare(video)
    await expect(sheet.getByRole('alert')).toContainText('Could not prepare')
    await expect(confirmShare).toBeDisabled()
    await click(cancelShare)
    blocked = { started: false, release: Promise.withResolvers() }
    await prepare(video)
    await expect.poll(() => blocked.started).toBe(true)
    await expect(confirmShare).toBeDisabled()
    await click(cancelShare)
    blocked.release.resolve()
    blocked = null
    await expect(sheet).toHaveCount(0)
    assert.equal((await shares()).length, 3)
    await download(video, mp4)
    await click(btn('Back to files'))
    await expect(name(video)).toBeFocused()
    await click(name(video))
    await expect(dialog.locator('video')).toBeVisible()
    await expect(btn('Edit in Studio')).toHaveCount(0)
    await click(btn('Close chat files'))
    await expect(page.locator('.file-queue .file-chip')).toHaveCount(99)
    assert.deepEqual(posts, [])
    assert.deepEqual(
      (await page.locator('.file-queue .file-chip b').allTextContents()).slice(0, 99),
      Array.from({ length: 99 }, (_, i) => 'Draft ' + (i + 1) + '.txt'),
    )
    await expect(draft).toHaveValue('Keep this draft')
    assert.deepEqual((await runtime.snapshot()).messages, initial.messages)
    assert.deepEqual(
      Buffer.from(await (await fetch(origin + '/api/attachments/' + video.id)).arrayBuffer()),
      mp4,
    )
    await page.setViewportSize({ width: 667, height: 320 })
    await open()
    await shot('short')
    // In a short viewport the list and preview each scroll as a whole.
    // A selection must not inherit a list’s scroll offset or clip its controls.
    await list.last().scrollIntoViewIfNeeded()
    await list.last().press('Enter')
    await expect(btn('Back to files')).toBeFocused()
    for (const label of ['Back to files', 'Close chat files', 'Next file']) {
      await expect(btn(label)).toBeInViewport({ ratio: 1 })
    }
    await page.keyboard.press('ArrowLeft')
    await expect(dialog.locator('.cf-nav')).toHaveText('11 / 105')
    await expect(btn('Back to files')).toBeInViewport({ ratio: 1 })
    await page.keyboard.press('Escape')
    await expect(list.nth(10)).toBeFocused()
    await expect(list.nth(10)).toBeInViewport()
    await click(btn('Next page'))
    await expect(dialog.locator('.cf-footer')).toContainText('2 / 9')
    await click(btn('Close chat files'))
    assert(!requests.includes(hidden.id) && !requests.includes(orphan.id))
    assert.deepEqual(errors, [])
    await page.close()
  }
  console.log(
    'PASS: ' +
      (wk ? 'WebKit' : 'Chrome') +
      ' chat-only file history, search, dates, media, one-file share review, cancel and errors, private downloads, video playback, navigation and responsive layout.',
  )
} finally {
  await browser?.close()
  server.closeAllConnections()
  server.close()
  attachments.close()
  runtime.close()
  rmSync(directory, { recursive: true, force: true })
}
