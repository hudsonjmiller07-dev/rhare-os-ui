// Brand build, two layouts. Exercise the real local worker, Web Push payload,
// service worker and tap routing without a browser subscription or accounts.
import { chromium, expect as base } from '@playwright/test'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { openStorage } from '../../rgos/server/storage.mjs'
import { taskNotices } from '../../rgos/server/task-notices.mjs'
import { createApp } from '../../rgos/server/http.mjs'
import { createPush } from '../../rgos/server/push.mjs'
import { createRuntime } from '../../rgos/server/runtime.mjs'
import { PROVIDERS } from '../../rgos/server/providers.mjs'

const dist = process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url))
const expect = base.configure({ timeout: 12000 })
const browser = await chromium.launch()
const endpoint = 'https://web.push.apple.com/preview-test'
async function exercise(phone, local) {
  const directory = mkdtempSync(join(tmpdir(), 'preview-smoke-'))
  const storage = openStorage({ directory })
  const listeners = new Set()
  const payloads = []
  let viewing
  const push = createPush({
    name: 'Rhare OS', path: ':memory:', contact: local ? '' : 'mailto:preview@example.invalid',
    send: async (_, payload) => payloads.push(JSON.parse(payload)),
  })
  const register = () => push.subscribe({
    endpoint, keys: {
      auth: randomBytes(16).toString('base64url'),
      p256dh: Buffer.concat([Buffer.from([4]), randomBytes(64)]).toString('base64url'),
    },
  })
  if (!local) {
    register()
    const report = push.viewing
    push.viewing = data => { report(data); viewing = data.threadId }
  }
  const runtime = createRuntime({
    path: ':memory:', memoryOptions: { env: {} },
    availability: async () => Object.fromEntries(PROVIDERS.map(id => [id, { ready: true }])),
    runWithFallback: async ([provider]) => ({
      provider, attempts: [], text: JSON.stringify({ text: '**Ready.** The film is ready for review.' }),
    }),
    onChange(event) {
      for (const fn of listeners) fn()
      if (!local && event.type === 'run') {
        for (const item of taskNotices(runtime, event)) void push.notify(item)
      }
    },
  })
  const bot = name => runtime.action({ type: 'createBot', name, order: ['claude'] })
  const here = await bot('Atlas')
  const other = await bot('Nova')
  const server = createApp({
    runtime: storage.protect(runtime), dist, push, subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn) },
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  const context = await browser.newContext({
    viewport: phone ? { width: 390, height: 844 } : { width: 1200, height: 800 },
    isMobile: phone, hasTouch: phone, permissions: ['notifications'],
  })
  try {
    await context.route(url => url.hostname !== '127.0.0.1' && /^https?:$/.test(url.protocol), route => route.abort())
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', e => errors.push(e.message))
    await page.exposeFunction('recordAlert', notice => payloads.push(notice))
    await page.addInitScript(({ endpoint, local }) => {
      if (location.protocol === 'about:') return
      PushManager.prototype.getSubscription = async () => local ? null : { endpoint }
      ServiceWorkerRegistration.prototype.showNotification = async (title, options) =>
        window.recordAlert({ title, ...options })
    }, { endpoint, local })
    const ready = async () => {
      await expect(page.getByRole('textbox', { name: 'Message', exact: true })).toBeVisible()
      await page.evaluate(() => navigator.serviceWorker.ready.then(() => true))
      if (!local) await expect.poll(() => viewing).toBe(here.threadId)
    }
    await page.goto(origin + '/n/' + here.threadId)
    await ready()
    const button = name => page.getByRole('button', { name, exact: true }).first()
    const toggle = name => page.getByRole('switch', { name, exact: true })
    if (phone) {
      await button('Conversations').tap()
      await button('You, settings').tap()
      await page.getByRole('navigation', { name: 'Settings' }).locator('[data-tab="Notifications"]').tap()
    } else {
      await button('You, profile menu').click()
      const settings = page.getByRole('menuitem', { name: /^Settings/ })
      if (!(await settings.count())) await page.getByRole('menuitem', { name: /^More$/ }).click()
      await settings.click()
    }
    const enabled = toggle('Task alerts')
    await expect(enabled).toBeEnabled()
    if (local) await enabled.click()
    await expect(enabled).toBeChecked()
    const preview = toggle('Show the message in notifications')
    await expect(preview).toBeEnabled()
    await expect(preview).not.toBeChecked()
    await preview.click()
    await expect(preview).toBeChecked()
    if (!local) {
      assert.equal(push.preferences(endpoint).previews, true)
      await expect.poll(() => viewing).toBe(null)
      await enabled.evaluate(el => el.closest('.rp-row').scrollIntoView({ block: 'start' }))
      await expect(preview).toBeInViewport()
      if (process.env.RGOS_SHOTS) await page.screenshot({
        path: join(process.env.RGOS_SHOTS, 'notifications-' + (phone ? 'phone' : 'mac') + '.png'),
        animations: 'disabled',
      })
      // A rotated browser subscription keeps alerts but starts private.
      // Keep Settings mounted while the new registration takes over.
      register()
      await page.evaluate(() => window.dispatchEvent(new Event('rgos:push-restored')))
      await expect(preview).not.toBeChecked()
      await expect(enabled).toBeChecked()
      await preview.click()
      await expect(preview).toBeChecked()
    }
    // A same-URL reload deliberately restores the phone drawer from history.
    // Open a fresh chat, so this test really is looking at the conversation.
    await page.goto('about:blank')
    await page.goto(origin + '/n/' + here.threadId)
    await ready()
    await expect(page.locator('.workspace.drawer-open')).toHaveCount(0)
    const send = async ({ threadId }) => {
      const { runId } = await runtime.action({ type: 'send', threadId, text: 'Review the film.', requestId: randomUUID() })
      const result = () => runtime.alertsFor({ threadId, runId, status: 'done' })
      await expect.poll(() => result().length).toBe(1)
      return result()[0].messageId
    }
    await send(here)
    await expect(page.getByRole('log').getByText(/The film is ready for review/).first()).toBeVisible()
    const message = await send(other)
    await expect.poll(() => payloads.length).toBe(1)
    const [payload] = payloads
    assert.equal(payload.body, 'Ready. The film is ready for review.')
    assert.equal(payload.data.notification_id, other.threadId)
    assert.equal(payload.data.message_id, message)
    const worker = context.serviceWorkers()[0]
    if (!local) {
      const display = body => worker.evaluate(async notice => {
        const output = []
        const work = []
        ServiceWorkerRegistration.prototype.showNotification = async (title, options) => output.push({ title, ...options })
        const event = new Event('push')
        Object.assign(event, { data: { json: () => notice }, waitUntil: task => work.push(task) })
        self.dispatchEvent(event)
        await Promise.all(work)
        return output
      }, body)
      const [shown] = await display(payload)
      assert.equal(shown.body, payload.body)
      assert.deepEqual(shown.data, payload.data)
      for (const invalid of [{ preview: false }, { tag: '' }, { body: 'a\nb' }, { body: 'a'.repeat(151) }])
        assert.equal((await display({ ...payload, ...invalid }))[0].body, 'Open Rhare OS to check your tasks.')
    }
    await worker.evaluate(async data => {
      const work = []
      const event = new Event('notificationclick')
      Object.assign(event, { notification: { data, close() {} }, waitUntil: task => work.push(task) })
      self.dispatchEvent(event)
      await Promise.all(work)
    }, payload.data)
    await expect(page).toHaveURL(origin + '/n/' + other.threadId + '#m-' + message)
    await expect(page.locator('article[aria-current="location"]')).toContainText('The film is ready for review.')
    assert.equal(payloads.length, 1)
    assert.deepEqual(errors, [])
    console.log('PASS', phone ? 'phone' : 'Mac', local ? 'local' : 'push', 'preview, focused chat and tap')
  } finally {
    await context.close()
    server.closeAllConnections()
    server.close()
    runtime.close()
    push.close()
    storage.close()
    rmSync(directory, { recursive: true, force: true })
  }
}
try {
  for (const phone of [false, true]) {
    await exercise(phone, false)
    await exercise(phone, true)
  }
} finally {
  await browser.close()
}
