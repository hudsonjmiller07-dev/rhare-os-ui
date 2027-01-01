// Only the local app, its worker and the private subscription store are real.
// The chooser, notification display, push manager and push transport are fakes.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomBytes, createHash, X509Certificate } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer as http } from 'node:http'
import { createServer as https } from 'node:https'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { chromium, expect } from '@playwright/test'
import { createApp } from '../../rgos/server/http.mjs'
import { createPairing } from '../../rgos/server/phone-host.mjs'
import { PROVIDERS } from '../../rgos/server/providers.mjs'
import { createPush } from '../../rgos/server/push.mjs'

const root = mkdtempSync(join(tmpdir(), 'rgos-check-'))
const dist = process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url))
const endpoint = 'https://web.push.apple.com/fixture-check-only'
const data = {
  bots: ['Rain', 'Sunshine'].map((name, i) => ({
    id: 'bot' + i,
    name,
    order: PROVIDERS,
    instructions: 'Private',
  })),
  messages: [],
  runs: [],
  providers: Object.fromEntries(PROVIDERS.map((id) => [id, { ready: false }])),
}
data.threads = data.bots.map(({ id, name }) => ({
  id: 'dm-' + id,
  title: name,
  group: false,
  botIds: [id],
  updatedAt: Date.now(),
}))
data.threads.push({
  id: 'all',
  title: 'All',
  group: true,
  botIds: data.bots.map((b) => b.id),
  updatedAt: Date.now(),
})

function intercept({ endpoint, phone }) {
  if (phone) {
    Object.defineProperty(navigator, 'standalone', { value: true })
    Object.defineProperty(navigator, 'userAgent', { value: 'iPhone' })
  }
  window.promptCount = 0
  window.permit = 'default'
  Object.defineProperty(Notification, 'permission', { get: () => window.permit })
  Notification.requestPermission = async () => {
    window.promptCount++
    return (window.permit = 'granted')
  }
  ServiceWorkerRegistration.prototype.showNotification = async (title, opts) => {
    if (phone) throw Error('Unexpected local alert on paired phone')
    return window.record({ title, ...opts })
  }
  const keys = {
    auth: crypto.getRandomValues(new Uint8Array(16)),
    p256dh: crypto.getRandomValues(new Uint8Array(65)),
  }
  keys.p256dh[0] = 4
  let sub
  PushManager.prototype.getSubscription = async () => sub ?? null
  PushManager.prototype.subscribe = async () => {
    if (!phone) throw Error('Unexpected local subscription')
    sub = {
      endpoint,
      getKey: (key) => keys[key].buffer,
      async unsubscribe() {
        sub = null
        return true
      },
    }
    return sub
  }
}

async function tapAlert(page, notice, phone) {
  const worker = page.context().serviceWorkers()[0]
  assert(worker)
  const shown = await worker.evaluate(
    async ({ notice, phone }) => {
      // Feed the encrypted-payload shape through the shipped SW parser. Never
      // fall through to the OS, even when a click cannot be routed.
      const work = []
      const waitUntil = (task) => work.push(task)
      let displayed = notice
      ServiceWorkerRegistration.prototype.showNotification = async (title, opts) => {
        displayed = { title, ...opts }
      }
      if (phone) {
        displayed = undefined
        self.dispatchEvent(Object.assign(new Event('push'), { data: { json: () => notice }, waitUntil }))
        await Promise.all(work)
      }
      self.dispatchEvent(
        Object.assign(new Event('notificationclick'), {
          notification: { data: displayed.data, close() {} },
          waitUntil,
        }),
      )
      await Promise.all(work)
      return displayed
    },
    { notice, phone },
  )
  assert.equal(shown.title, notice.title)
  assert.equal(shown.body, 'Your test alert arrived.')
  assert.equal(shown.data.notification_id, 'dm-bot1')
}

async function check(browser, tls, phone) {
  const listeners = new Set(),
    sent = [],
    errors = []
  const changed = () => {
    for (const fn of listeners) fn()
  }
  let failure
  const push = createPush({
    path: ':memory:',
    contact: phone ? 'mailto:private@example.invalid' : undefined,
    onExpired: changed,
    async send(device, body, options) {
      assert.equal(device.endpoint, endpoint)
      assert.equal(options.TTL, 30)
      if (failure) throw Object.assign(Error('Sensitive details'), { statusCode: failure })
      sent.push(JSON.parse(body))
    },
  })
  const server = phone ? https(tls) : http()
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = (phone ? 'https' : 'http') + '://127.0.0.1:' + server.address().port
  const pairing = phone
    ? createPairing({ signal: new AbortController().signal, clearDevices: () => push.clearDevices() })
    : undefined
  createApp({
    dist,
    server,
    push,
    changed,
    ...(phone ? { pairing, origin, secret: randomBytes(32).toString('hex') } : { macAlerts: true }),
    subscribe(fn) {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    runtime: {
      snapshot: async () => data,
      alertBot: (id) => data.threads.find((t) => !t.group && t.id === id)?.title,
    },
  })
  const page = await browser.newPage({
    viewport: phone ? { width: 320, height: 640 } : { width: 1380, height: 870 },
    isMobile: phone,
    hasTouch: true,
  })
  page.setDefaultTimeout(7500)
  const button = (name) => page.getByRole('button', { name, exact: true })
  const toggle = (name) => page.getByRole('switch', { name, exact: true })
  const open = () => button('Settings').click()
  const checker = button('Check a bot alert')
  const send = button('Send bot test')
  const box = page.getByRole('group', { name: 'Bot alert test' })
  const pick = box.getByRole('combobox', { name: 'Bot to test' })
  const on = toggle('Task alerts')
  try {
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('request', (r) => {
      const url = new URL(r.url())
      if (url.origin !== origin) errors.push('Unexpected external request')
      if (url.pathname === '/api/action') errors.push('Alert test changed a task')
    })
    await page.exposeFunction('record', (notice) => sent.push(notice))
    await page.addInitScript(intercept, { endpoint, phone })
    await page.goto(origin + (phone ? '' : '/n/dm-bot0'))
    if (phone) {
      await button('Request pairing code').tap()
      pairing.approve((await page.locator('.ph-code').innerText()).replace(/\D/g, ''))
      await expect(button('Rain')).toBeVisible()
    } else await expect(page.locator('.who strong')).toHaveText('Rain')
    await page.evaluate(() => navigator.serviceWorker.ready.then(() => true))
    await open()
    await expect(on).toBeEnabled()
    await expect(checker).toHaveCount(0)
    assert.equal(await page.evaluate(() => window.promptCount), 0)
    await on.tap()
    await checker.tap()
    await expect(pick.locator('option')).toHaveCount(3)
    await pick.selectOption('dm-bot1')
    await expect(box).toContainText('No bot name')
    assert.equal(sent.length, 0)
    await send.tap()
    await expect(box).toContainText(phone ? 'Push service accepted' : 'Browser accepted')
    await expect(box).toContainText('Delivery isn’t confirmed')
    assert.equal(sent.length, 1)
    assert.equal(sent[0].title, 'RGOS')
    assert.doesNotMatch(JSON.stringify(sent[0]), /Private|Rain|Sunshine/)
    await box.scrollIntoViewIfNeeded()
    assert(
      await box.evaluate(
        (el) => el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().right <= innerWidth,
      ),
    )
    if (process.env.RGOS_SCREENSHOTS)
      await page.screenshot({
        path: join(process.env.RGOS_SCREENSHOTS, phone ? 'check-phone.png' : 'check-desktop.png'),
      })
    await page.keyboard.press('Escape')
    if (phone) await button('Rain').tap()
    await page.locator('.composer textarea').fill('Unsent note')
    await tapAlert(page, sent[0], phone)
    await expect(page).toHaveURL(origin + '/n/dm-bot1')
    await expect(page.locator('.composer textarea')).toHaveValue('')
    await page.goBack()
    await expect(page.locator('.composer textarea')).toHaveValue('Unsent note')
    if (phone) await button('Conversations').tap()
    await open()
    await checker.tap()
    await pick.selectOption('dm-bot1')
    await button('Mute chats').tap()
    const mute = toggle('Mute Sunshine')
    await mute.tap()
    await expect(send).toBeDisabled()
    await expect(box).toContainText('Muted on this device')
    assert.equal(sent.length, 1)
    await mute.tap()
    await expect(mute).not.toBeChecked()
    await toggle('Show chat names').tap()
    await expect(box).toContainText('lock screen')
    await send.tap()
    await expect(box).toContainText('accepted')
    assert.equal(sent[1].title, 'RGOS · Sunshine')
    if (phone) {
      // Simulate an opt-out in another tab. No implicit retry.
      const pref = push.preferences(endpoint)
      push.configure(endpoint, { ...pref, names: false })
      await send.tap()
      await expect(box).toContainText('Nothing was sent')
      assert.equal(sent.length, 2)
      await button('Reload alert settings').tap()
      await expect(box).toContainText('No bot name')
      failure = 503
      await send.tap()
      await expect(box).toContainText('Couldn’t confirm')
      await expect(on).toBeChecked()
      await expect(box).not.toContainText('Sensitive details')
      failure = 410
      await send.tap()
      await expect(checker).toHaveCount(0)
      await expect(on).not.toBeChecked()
      await expect(page.getByText(/Turn on Task alerts again/)).toBeVisible()
      assert(!push.hasDevices())
    } else {
      await page.evaluate(() => {
        window.permit = 'denied'
        window.dispatchEvent(new Event('focus'))
      })
      await expect(on).toBeDisabled()
      await expect(checker).toHaveCount(0)
    }
    assert.equal(await page.evaluate(() => window.promptCount), 1)
    assert.equal(sent.length, 2)
    assert.deepEqual(errors, [])
    console.log(
      'PASS ' +
        (phone ? 'Paired HTTPS iPhone fixture · 320px' : 'Local browser · desktop') +
        ' · check, names, mute, click, draft and revocation',
    )
  } finally {
    await page.close()
    server.closeAllConnections()
    server.close()
    push.close()
  }
}

let browser
try {
  const key = join(root, 'key.pem'),
    cert = join(root, 'cert.pem')
  execFileSync(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-days',
      '1',
      '-keyout',
      key,
      '-out',
      cert,
      '-subj',
      '/CN=localhost',
    ],
    { stdio: 'ignore' },
  )
  const tls = { key: readFileSync(key), cert: readFileSync(cert) }
  const pub = new X509Certificate(tls.cert).publicKey.export({ type: 'spki', format: 'der' })
  const pin = createHash('sha256').update(pub).digest('base64')
  browser = await chromium.launch({ headless: true, args: ['--ignore-certificate-errors-spki-list=' + pin] })
  await check(browser, tls, false)
  await check(browser, tls, true)
} finally {
  await browser?.close()
  rmSync(root, { recursive: true, force: true })
}
