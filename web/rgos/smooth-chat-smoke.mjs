// One browser, one local server and made-up snapshots. No AI, account or upload leaves the machine.
// RGOS_TEST_DIST=/path/to/branded/build node web/rgos/smooth-chat-smoke.mjs
// RGOS_WEBKIT=1 uses Playwright WebKit. RGOS_TEST_SIZE=phone|mac selects one layout.
import { chromium, webkit, expect } from '@playwright/test'
import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as pause } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { createApp } from '../../rgos/server/http.mjs'
import { createRuntime } from '../../rgos/server/runtime.mjs'
import { createVault } from '../../rgos/server/vault.mjs'

const dist = process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url))
const directory = mkdtempSync(join(tmpdir(), 'rgos-smooth-chat-'))
const listeners = new Set(), writers = new Set()
const vault = createVault({ directory, key: randomBytes(32) })
const app = createRuntime({
  path: join(directory, 'chat.sqlite'), memoryOptions: { env: {} },
  availability: async () => ({ claude: { ready: true } }), runWithFallback: assert.fail,
})
const { threadId, botId } = await app.action({ type: 'createBot', name: 'June', order: ['claude'] })
const peer = await app.action({ type: 'createBot', name: 'Kai', order: ['claude'] })
const base = await app.snapshot()
const start = Date.now() - 2_000_000
const writingId = randomUUID()
const runs = Array.from({ length: 500 }, (_, i) => ({
  id: randomUUID(), threadId, status: 'done', createdAt: start + i * 3000,
}))
const messages = runs.flatMap(({ id: runId, createdAt }, i) => [
  { id: randomUUID(), threadId, runId, createdAt, botId: null, provider: null, text: 'Plan ' + i, status: 'done' },
  { id: randomUUID(), threadId, runId, createdAt: createdAt + 1, botId, provider: 'claude', status: 'done',
    text: 'Reply ' + i + '. ' + (i % 3 ? 'The first session is at noon. Bring the red folder.' : '**Schedule**\n\n1. Arrive at noon.\n2. Meet with June.') },
])
const file = { id: randomUUID(), type: 'application/pdf', size: 72000, name: 'Spring tour ' + 'events'.repeat(28) + '.pdf' }
const picture = { id: randomUUID(), type: 'image/png', size: 1024, name: 'Spring.png' }
const card = {
  id: randomUUID(), threadId, botId, tool: 'send_mail', title: 'Send an email',
  preview: { to: 'press@example.org', body: 'Draft message. '.repeat(35), summary: 'Share the new schedule.' },
  fields: [], reason: 'Please check before sending.', expires: Date.now() + 900000, always: 'this address',
}
messages.at(-11).attachments = [file]
messages.at(-9).connectRequest = 'gmail'
messages.at(-7).between = [botId, peer.botId]
messages.at(-7).text = '@Kai ' + messages.at(-7).text // as the server writes every request
messages.at(-5).steps = [{ tool: 'read_page', outcome: 'done', url: 'https://example.org/schedule' }]
const watches = Array.from({ length: 12 }, (_, i) => ({
  id: randomUUID(), title: 'Schedule ' + i + ' ' + 'updates'.repeat(16), threadId, botId, minutes: 15,
  paused: false, nextAt: Date.now() + 900000, revision: 1, failures: 0,
}))
let live, asked, photo, ticks = 0
const runtime = {
  ...app,
  watchWriting(fn) { writers.add(fn); return () => writers.delete(fn) },
  snapshot(cursor) {
    const recent = cursor ? 8 : runs.length
    const list = messages.slice(-recent * 2)
    const work = runs.slice(-recent)
    if (live) {
      work[work.length - 1] = { ...work.at(-1), status: 'working' }
      list[list.length - 1] = { ...list.at(-1), status: 'working', text: '',
        progress: { writingId, doing: 'Checking group ' + ticks, started: start, phase: 'step', step: 24, total: 100, steps: 30 + ticks } }
    }
    if (photo) list[list.length - 15] = { ...list.at(-15), attachments: [picture] }
    return { ...base, watches, delta: !!cursor, runs: work, messages: list,
      threads: base.threads.map(t => t.id === threadId ? { ...t, approvals: asked ? [card] : [] } : t) }
  },
}
const changed = () => listeners.forEach(fn => fn())
let provider
const subscriptions = {
  status: () => ({
    canLaunch: false,
    providers: ['claude', 'chatgpt', 'gemini', 'grok'].map(id => ({
      id, client: id, installed: true, managed: false, enabled: false, needsModel: true, model: '', installUrl: '/unused',
    })),
    signIn: { provider, phase: 'code', ticket: 'test', url: 'https://example.org/',
      ...(provider === 'grok' ? { code: 'ABCD-EFGH' } : { paste: true }) },
  }),
}
const server = createApp({ runtime, vault, subscriptions, dist, push: { publicKey: null },
  subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn) } })
const failures = []
const browsers = process.env.RGOS_WEBKIT === '1' ? webkit : chromium
let browser

// Track actual rendered controls, including those below the fold. Hidden menu
// items and links in a collapsed disclosure have no layout rectangle.
async function inspect(page, selector) {
  return page.evaluate(selector => {
    const issues = new Set()
    const label = e => e.className || e.getAttribute('aria-label') || e.textContent.trim().slice(0, 16)
    const identify = e => e.tagName + '.' + label(e)
    for (const e of document.querySelectorAll('html,body,.stream,.turn,.composer,.approval-card,.bf-card,.connect-card,.tool-steps,.video-upload,.rp-card,.rp-row,.ca-box,[role=dialog]')) {
      if (e.clientWidth && e.scrollWidth > e.clientWidth + 2) issues.add('overflow ' + identify(e) + ' +' + (e.scrollWidth - e.clientWidth))
    }
    if (matchMedia('(pointer: fine)').matches) {
      // Keep the compact mouse layout. Only touch needs a 44px minimum.
      for (const [path, size] of [['.rp-rail button:not(.pref-find-button)', 36], ['.rp-rail .pref-find-button', 32],
        ['.sa-section .rp-row > .pill', 32], ['.bf-actions .icon', 34], ['.connect-card .cc-pill', 32]]) {
        for (const el of document.querySelectorAll(path)) {
          if (el.offsetHeight && el.offsetHeight !== size) issues.add(path + ' height ' + el.offsetHeight)
        }
      }
      return [...issues]
    }
    for (const parent of document.querySelectorAll(selector)) {
      const matches = 'button,a[href],summary,[role=switch],input:not([type=hidden])'
      for (const e of [...(parent.matches(matches) ? [parent] : []), ...parent.querySelectorAll(matches)]) {
        const rect = e.getBoundingClientRect()
        if (!rect.width || !rect.height || getComputedStyle(e).visibility === 'hidden') continue
        // Compact controls can extend their hit area into the gap around them.
        const after = getComputedStyle(e, '::after')
        if (after.content !== 'none' && after.position === 'absolute' && after.pointerEvents !== 'none' &&
            parseFloat(after.width) >= 44 && parseFloat(after.height) >= 44) continue
        if (rect.width < 43.95 || rect.height < 43.95)
          issues.add(identify(e) + ' ' + Math.round(rect.width) + 'x' + Math.round(rect.height))
      }
    }
    return [...issues]
  }, selector)
}

async function visit(phone, large) {
  const label = (phone ? 'phone' : 'mac') + (large ? ' dark large' : ' light')
  live = asked = photo = false
  ticks = 0
  provider = undefined
  const viewport = phone ? { width: 375, height: 812 } : { width: 1280, height: 800 }
  const context = await browser.newContext({ viewport, isMobile: phone, hasTouch: phone,
    colorScheme: large ? 'dark' : 'light', serviceWorkers: 'block' })
  const page = await context.newPage()
  const origin = 'http://127.0.0.1:' + server.address().port
  const note = (what, value) => {
    console.log(label, what, JSON.stringify(value))
    if (Array.isArray(value) && value.length) failures.push([label, what, value])
  }
  page.setDefaultTimeout(7000)
  page.on('pageerror', e => note('error', [e.message]))
  // A tall picture arrives *after* the layout has acquired a reading position.
  const png = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 480
    canvas.height = 960
    canvas.getContext('2d').fillRect(0, 0, 480, 960)
    return canvas.toDataURL().split(',')[1]
  })
  await page.route('**/*', async r => {
    const u = new URL(r.request().url())
    if (u.origin !== origin) return r.abort()
    // Hold the upload in processing. video-upload-smoke checks actual bytes.
    if (r.request().headers()['x-rgos-video'])
      return r.fulfill({ json: { offset: 0, processing: true } })
    if (u.pathname.endsWith(picture.id)) {
      await pause(150)
      return r.fulfill({ contentType: 'image/png', body: Buffer.from(png, 'base64') })
    }
    return r.continue()
  })
  const log = page.locator('.stream').first()
  const box = page.getByRole('textbox', { name: 'Message', exact: true })
  async function scroll(phase) {
    const frames = await log.evaluate(async el => {
      const times = []
      for (let i = 0; i < 72; i++) {
        times.push(await new Promise(requestAnimationFrame))
        el.scrollTop -= 24
      }
      return times.slice(1).map((at, i) => at - times[i])
    })
    const worst = Math.max(...frames)
    note(phase + ' scroll ms', { worst: Math.round(worst), slow: frames.filter(ms => ms > 50.5).length })
    if (worst > 50.5) failures.push([label, phase, worst])
  }
  const appearance = () => page.evaluate(large => {
    document.documentElement.dataset.theme = large ? 'dark' : 'light'
    if (large) {
      document.documentElement.style.setProperty('--message-size', '22px', 'important')
      document.documentElement.style.fontSize = '20px'
    }
  }, large)
  try {
    await page.goto(origin + '/n/' + threadId)
    await box.waitFor()
    await appearance()
    await page.locator('.bf-card').first().waitFor({ state: 'attached' })
    await pause(450)
    const steps = page.locator('.tool-steps summary').last()
    await steps.click()
    await page.locator('.tool-steps[open]').waitFor({ state: 'attached' })
    await page.locator('.connect-card').first().waitFor()
    const controls = '.bf-card,.bf-picture,.bot-line,.tool-steps,.approval-card,.connect-card,.live-task'
    note('controls', await inspect(page, controls))
    const peer = page.getByRole('button', { name: 'Open exchange with Kai' })
    const reachable = el => {
      const box = el.getBoundingClientRect()
      return [-21, 21].every(dy => el.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2 + dy)))
    }
    await expect.poll(async () => {
      await peer.evaluate(e => e.scrollIntoView({ block: 'center', behavior: 'instant' }))
      return peer.evaluate(reachable)
    }, { message: 'Private message tap area' }).toBe(true)
    if (phone) await peer.tap()
    else await peer.click()
    const close = page.getByRole('button', { name: 'Close chat', exact: true })
    await close.waitFor()
    await expect.poll(() => close.evaluate(reachable), { message: 'Private chat Close tap area' }).toBe(true)
    await close.click()
    await close.waitFor({ state: 'hidden' })
    await scroll('static')
    const anchor = page.getByText('Plan 493', { exact: true }).first()
    await anchor.evaluate(el => {
      const scroll = el.closest('.stream')
      scroll.scrollTop += el.getBoundingClientRect().top - scroll.getBoundingClientRect().top - 65
    })
    await pause(300)
    const y = () => anchor.evaluate(e => Math.round(e.getBoundingClientRect().top - e.closest('.stream').getBoundingClientRect().top))
    const shifts = {}
    let last = await y()
    assert.ok(last > 0 && last < 150, 'Start while reading an older message, at ' + last)
    // Sample after each resize too. A late correction could hide a jump
    // between the snapshots below.
    await anchor.evaluate(el => {
      const scroller = el.closest('.stream')
      const y = () => el.getBoundingClientRect().top - scroller.getBoundingClientRect().top
      const before = y()
      let largest = 0
      const observer = new ResizeObserver(() => { largest = Math.max(largest, Math.abs(y() - before)) })
      observer.observe(scroller)
      observer.observe(scroller.querySelector('.transcript'))
      window.stopMeasuring = () => { observer.disconnect(); return Math.round(largest) }
    })
    async function checkPosition(what) {
      await pause(250)
      const pos = await y()
      shifts[what] = pos - last
      last = pos
    }
    live = true
    changed()
    await page.locator('.live-task').first().waitFor({ state: 'attached' })
    await expect(page.locator('.live-task').first()).toContainText('Following the plan')
    await checkPosition('progress')
    asked = true
    changed()
    await page.locator('.approval-card').waitFor({ state: 'attached' })
    await checkPosition('approval')
    photo = true
    changed()
    await page.locator('.bf-picture img').first().evaluate(img => img.decode())
    await checkPosition('image')
    note('cards', await inspect(page, controls))
    asked = false
    changed()
    await page.locator('.approval-card').waitFor({ state: 'detached' })
    await checkPosition('dismiss')
    if (phone) {
      await page.setViewportSize({ ...viewport, height: 478 })
      await checkPosition('keyboard')
      await page.setViewportSize(viewport)
      await checkPosition('restore')
    }
    let n = 0
    const stream = setInterval(() => {
      const text = 'A streamed answer ' + 'word '.repeat(++n)
      for (const send of writers) send({ id: writingId, text })
      if (n % 4 === 0) { ticks++; changed() }
    }, 65)
    try {
      await expect.poll(() => ticks).toBeGreaterThan(0)
      await expect(page.locator('.live-task').first()).toContainText('Putting it together')
      assert.ok(writers.size)
      await checkPosition('writing')
      shifts.peak = await page.evaluate(() => window.stopMeasuring())
      note('shifts', shifts)
      if (Object.values(shifts).some(d => Math.abs(d) > 2)) failures.push([label, shifts])
      await scroll('live')
      await box.evaluate(el => {
        window.delays = []
        el.addEventListener('input', e => {
          requestAnimationFrame(() => window.delays.push(performance.now() - e.timeStamp))
        })
      })
      const sentence = 'Review each item'
      await box.pressSequentially(sentence, { delay: 28 })
      await expect(box).toHaveValue(sentence)
      await pause(80)
      const delays = await page.evaluate(() => window.delays)
      note('typing ms', Math.round(Math.max(...delays)))
      if (delays.length !== sentence.length || Math.max(...delays) > 50.5) failures.push([label, 'typing'])
    } finally {
      clearInterval(stream)
    }
    live = false
    changed()
    await page.locator('.live-task').first().waitFor({ state: 'detached' })
    await page.getByLabel('Choose attachments').evaluate(input => {
      const transfer = new DataTransfer()
      transfer.items.add(new File([new Uint8Array(26 * 1024 ** 2)], 'Tour.mp4', { type: 'video/mp4' }))
      input.files = transfer.files
      input.dispatchEvent(new Event('change', { bubbles: true }))
    })
    await page.getByText(/only a smaller copy/).waitFor()
    await page.getByRole('button', { name: 'Send', exact: true }).click()
    const upload = page.locator('.video-upload')
    await expect(upload).toContainText('Making a smaller video')
    note('video', await inspect(page, '.video-upload'))
    await upload.getByRole('button', { name: 'Cancel' }).click()
    await page.getByText('Video upload cancelled.').waitFor()
    if (phone) await page.locator('main').getByRole('button').first().tap()
    if (phone) await page.getByRole('button', { name: 'You, settings' }).tap()
    else {
      await page.getByRole('button', { name: 'You, profile menu' }).click()
      await page.getByRole('menuitem', { name: /^Settings/ }).click()
    }
    const dialog = page.getByRole('dialog').first()
    const nav = dialog.getByRole('navigation', { name: 'Settings', exact: true })
    await nav.getByRole('button', { name: /^Connections/ }).click()
    const services = dialog.locator('[data-setting="Other services"]')
    await services.getByRole('button', { name: 'Add', exact: true }).click()
    await services.getByLabel('Name').fill('Sample service')
    await pause(250)
    note('settings', await inspect(page, '.rp-row,.sa-section,.ca-box,.rp-rail,.rg-phone-settings'))
    await services.getByRole('button', { name: 'Cancel' }).click()
    if (phone) await dialog.getByRole('button', { name: 'All settings' }).click()
    await nav.getByRole('button', { name: /^Permissions/ }).click()
    await dialog.getByText('Allowed models').first().waitFor()
    await pause(200)
    note('permissions', await inspect(page, '.sa-section,.rp-rail'))
    await expect(dialog.locator('[data-setting="Watching"] .rp-row')).toHaveCount(watches.length)
    for (provider of ['grok', 'gemini']) {
      await page.goto(origin + '/?connect=' + provider)
      await page.locator('.cc-code').waitFor()
      await appearance()
      await pause(180)
      note(provider, await inspect(page, '.cc-code'))
    }
  } finally {
    await context.close()
  }
}

try {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  browser = await browsers.launch(browsers === chromium ? { channel: 'chrome' } : {})
  for (const phone of [true, false]) {
    if (process.env.RGOS_TEST_SIZE && process.env.RGOS_TEST_SIZE !== (phone ? 'phone' : 'mac')) continue
    for (const large of [false, true]) await visit(phone, large)
  }
  assert.deepEqual(failures, [])
} finally {
  await browser?.close()
  server.close()
  server.closeAllConnections()
  app.close()
  rmSync(directory, { recursive: true, force: true })
}
