// Real pairing, SW registration, snapshot deltas, SQLite and HTTPS. The
// permission, subscription and delivery edges never reach a push service.
import { expect } from '@playwright/test'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { createServer } from 'node:https'
import { createApp } from '../../rgos/server/http.mjs'
import { createPairing } from '../../rgos/server/phone-host.mjs'
import { createPush } from '../../rgos/server/push.mjs'
import { pairedClick } from './paired-click-smoke.mjs'

function simulatePhone(base) {
  Object.defineProperty(navigator, 'standalone', { value: true })
  Object.defineProperty(navigator, 'userAgent', { value: 'iPhone' })
  let permission = 'default'
  Object.defineProperty(Notification, 'permission', { get: () => permission })
  Notification.requestPermission = async () => (permission = 'granted')
  ServiceWorkerRegistration.prototype.showNotification = async () => {
    throw Error('Unexpected local alert on a paired device')
  }
  let sub
  window.dropSubscription = () => (sub = null)
  window.registrations = 0
  PushManager.prototype.getSubscription = async () => sub ?? null
  PushManager.prototype.subscribe = async () => {
    if (sub) return sub
    const keys = {
      p256dh: crypto.getRandomValues(new Uint8Array(65)),
      auth: crypto.getRandomValues(new Uint8Array(16)),
    }
    keys.p256dh[0] = 4
    sub = {
      endpoint: base + ++window.registrations,
      getKey: (name) => keys[name].buffer,
      async unsubscribe() {
        if (window.blockRenewal) return false
        sub = null
        return true
      },
    }
    return sub
  }
}

export async function pairedAlerts(browser, dist, tls, data) {
  const listeners = new Set()
  const changed = () => {
    for (const fn of listeners) fn()
  }
  const sent = []
  const base = 'https://web.push.apple.com/test-paired-'
  let failWith
  const push = createPush({
    path: ':memory:',
    contact: 'mailto:paired@example.invalid',
    onExpired: changed,
    async send(device, payload) {
      if (failWith) throw Object.assign(Error(device.endpoint), { statusCode: failWith })
      sent.push(JSON.parse(payload))
    },
  })
  const server = createServer(tls)
  const page = await browser.newPage({
    viewport: { width: 375, height: 720 },
    hasTouch: true,
    isMobile: true,
  })
  try {
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const origin = 'https://127.0.0.1:' + server.address().port
    const pairing = createPairing({
      signal: new AbortController().signal,
      clearDevices: () => push.clearDevices(),
    })
    createApp({
      server,
      origin,
      secret: randomBytes(32).toString('hex'),
      pairing,
      push,
      changed,
      dist,
      runtime: { snapshot: async (since) => ({ ...data, cursor: '1', delta: since === '1' }) },
      subscribe(fn) {
        listeners.add(fn)
        return () => listeners.delete(fn)
      },
    })
    const button = (name) => page.getByRole('button', { name, exact: true })
    const alerts = page.getByRole('switch', { name: 'Task alerts' })
    const names = page.getByRole('switch', { name: 'Show chat names', exact: true })
    const testAlert = button('Test alert')
    const errors = []
    page.on('pageerror', (err) => errors.push(err.message))
    page.setDefaultTimeout(6500)
    await page.addInitScript(simulatePhone, base)
    await page.goto(origin)
    await button('Request pairing code').tap()
    pairing.approve((await page.locator('.ph-code').innerText()).replace(/\D/g, ''))
    await expect(button('Fixture')).toBeVisible()
    await page.evaluate(() => navigator.serviceWorker.ready.then(() => true))
    await button('Settings').tap()
    await expect(alerts).toBeEnabled()
    await expect(alerts).not.toBeChecked()
    await alerts.tap()
    await expect(testAlert).toBeEnabled()
    await names.tap()
    await expect(names).toBeChecked()
    await testAlert.tap()
    await expect(page.getByText(/Test sent/)).toBeVisible()
    assert.deepEqual(sent, [{ title: 'RGOS', body: 'Your test alert arrived.' }])
    failWith = 503
    await testAlert.tap()
    await expect(page.getByText(/Couldn’t show the test/)).toBeVisible()
    await expect(alerts).toBeChecked()
    assert.equal(push.hasDevices(), true)
    failWith = 410
    await testAlert.tap()
    await expect(alerts).not.toBeChecked()
    await expect(testAlert).toHaveCount(0)
    await expect(names).toHaveCount(0)
    await expect(page.getByText(/Turn on Task alerts again/)).toBeVisible()
    assert.equal(push.hasDevices(), false)
    await button('Close').tap()
    await button('Settings').tap()
    await expect(alerts).toBeEnabled()
    await expect(alerts).not.toBeChecked()
    assert.equal(await page.evaluate(() => window.registrations), 1)
    failWith = undefined
    await page.evaluate(() => (window.blockRenewal = true))
    await alerts.tap()
    await expect(page.getByRole('alert')).toContainText(/renew/)
    await expect(alerts).not.toBeChecked()
    assert.equal(push.hasDevices(), false)
    await page.evaluate(() => (window.blockRenewal = false))
    await alerts.tap()
    await expect(alerts).toBeChecked()
    await expect(names).toBeEnabled()
    await expect(names).not.toBeChecked()
    await expect(page.getByRole('alert')).toHaveCount(0)
    await expect(page.getByText(/Test sent/)).toHaveCount(0)
    assert.equal(await page.evaluate(() => window.registrations), 2)
    const event = { runId: 'r1', status: 'done', threadId: 'thread-1', label: 'Fixture' }
    assert.equal((await push.notify(event)).sent, 1)
    assert.equal(sent.at(-1).title, 'RGOS')
    failWith = 404
    assert.equal((await push.notify({ ...event, runId: 'r2' })).expired, 1)
    await expect(alerts).not.toBeChecked()
    await expect(testAlert).toHaveCount(0)
    failWith = undefined
    await alerts.tap()
    await expect(testAlert).toBeEnabled()
    await testAlert.tap()
    await expect(page.getByText(/Test sent/)).toBeVisible()
    assert.equal(await page.evaluate(() => window.registrations), 3)
    // The browser can also drop its subscription before the push service
    // expires the old endpoint. Replacing it must leave only one recipient.
    await page.evaluate(() => {
      window.dropSubscription()
      window.dispatchEvent(new Event('focus'))
    })
    await expect(alerts).not.toBeChecked()
    await alerts.tap()
    await expect(testAlert).toBeEnabled()
    assert.equal(await page.evaluate(() => window.registrations), 4)
    assert.equal((await push.notify({ ...event, runId: 'rotated' })).sent, 1)
    await pairedClick({ page, button, push, sent })
    assert.deepEqual(errors, [])
    console.log(
      'PASS  Paired phone push, transient failure, 410 test + 404 task expiry and explicit renewal.',
    )
  } finally {
    await page.close()
    server.closeAllConnections()
    server.close()
    push.close()
  }
}
