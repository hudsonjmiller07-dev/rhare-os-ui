// Real root service worker and HTTPS owner sessions. Only OS permission,
// PushManager and the last hop to the push service are simulated.
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { devices } from '@playwright/test'
import { createPush } from '../../rgos/server/push.mjs'

function mockPush(mobile) {
  if (location.protocol !== 'https:') return
  if (mobile) Object.defineProperty(navigator, 'standalone', { value: true })
  const store = localStorage
  Object.defineProperty(window, 'Notification', { value: {
    get permission() { return store.allowed ? 'granted' : 'default' },
    async requestPermission() {
      store.prompts = String(Number(store.prompts || 0) + 1)
      store.allowed = 'yes'
      return 'granted'
    },
  } })
  const current = () => {
    if (!store.activePush) return null
    const endpoint = store.activePush
    return {
      endpoint,
      getKey(name) {
        const bytes = new Uint8Array(name === 'p256dh' ? 65 : 16).fill(Number(store.number))
        if (name === 'p256dh') bytes[0] = 4
        return bytes.buffer
      },
      async unsubscribe() { delete store.activePush; return true },
    }
  }
  Object.defineProperty(ServiceWorkerRegistration.prototype, 'pushManager', { get() {
    return {
      getSubscription: async () => current(),
      permissionState: async () => Notification.permission,
      async subscribe(options) {
        if (!store.allowed || !options.userVisibleOnly || !options.applicationServerKey) throw Error()
        store.number = String(Number(store.number || 0) + 1)
        store.activePush = 'https://web.push.apple.com/test-' + store.number
        return current()
      },
    }
  } })
}

export async function checkUpdateAlerts({ browser, start, base, deploy, assertion, threadId, directory, expect, shot }) {
  for (const mobile of [true, false]) {
    const label = mobile ? 'phone' : 'desktop'
    const path = join(directory, label + '.sqlite')
    const received = []
    const push = createPush({ path, contact: 'mailto:fixture@example.invalid',
      send: async (target, payload) => {
        assert.equal(JSON.parse(payload).body, 'Your test alert arrived.')
        received.push({ endpoint: target.endpoint, payload })
      } })
    const db = new DatabaseSync(path, { readOnly: true })
    const count = table => db.prepare('SELECT count(*) AS n FROM ' + table).get().n
    const context = await browser.newContext({
      ...(mobile ? { ...devices['iPhone 13'] } : { viewport: { width: 1200, height: 820 } }),
      extraHTTPHeaders: { 'cf-access-jwt-assertion': assertion }, ignoreHTTPSErrors: true,
    })
    await context.addInitScript(mockPush, mobile)
    let stop = await start(push)
    try {
      const url = base() + '/n/' + threadId
      let page = await context.newPage()
      const button = name => page.getByRole('button', { name, exact: true })
      const open = async () => {
        await page.goto(url, { waitUntil: 'commit' })
        await expect(page.getByRole('textbox', { name: 'Message', exact: true })).toBeVisible()
      }
      const active = () => page.evaluate(async () => {
        const registrations = await navigator.serviceWorker.getRegistrations()
        const [one] = registrations
        return registrations.length === 1 && one.scope === location.origin + '/' &&
          one.active?.scriptURL === location.origin + '/sw.js' &&
          one.active.state === 'activated'
      }).catch(() => false)
      const verify = async (cycle) => {
        await expect.poll(active).toBe(true)
        if (mobile) {
          // The new script tag is there before the app has drawn. Only a drawn
          // screen can tell whether the update kept the chat list open.
          const workspace = page.locator('.workspace')
          await expect(workspace).toBeVisible()
          // The list was open when Update was tapped, and a cold launch of a
          // chat shows the chat. In both, exactly the other side is inert.
          const list = cycle === 1
          await expect(workspace).toHaveClass(list ? /\bdrawer-open\b/ : /^(?!.*\bdrawer-open\b)/)
          await expect(page.locator('.workspace > main')).toHaveJSProperty('inert', list)
          await expect(page.locator('#chat-sidebar')).toHaveJSProperty('inert', !list)
          if (!list) await button('Conversations').tap()
          await button('You, settings').tap()
          await page.locator('[data-tab=Notifications]').tap()
        } else {
          await button('You, profile menu').click()
          await page.getByRole('menuitem', { name: /^Settings/ }).click()
        }
        const toggle = page.getByRole('switch', { name: 'Task alerts', exact: true })
        if (!cycle) {
          await expect(toggle).not.toBeChecked()
          await toggle.click()
        }
        await expect(toggle).toBeChecked()
        await button('Check a bot alert').click()
        await button('Send bot test').click()
        await expect(page.locator('.ac-receipt')).toContainText('accepted')
        assert.equal(received.length, cycle + 1)
        assert.equal(received.at(-1).endpoint, await page.evaluate(() => localStorage.activePush))
        // Exercise the installed worker's real push handler without letting
        // the test send a notification to the operating system.
        // The browser may still have an installing or waiting worker for
        // its next offline launch. Send to the currently active one only.
        let worker
        await expect.poll(async () => {
          for (const candidate of context.serviceWorkers()) {
            if (candidate.url() !== base() + '/sw.js') continue
            if (await candidate.evaluate(() => self.serviceWorker.state === 'activated').catch(() => false)) {
              worker = candidate
              return true
            }
          }
          return false
        }).toBe(true)
        const shown = await worker.evaluate(async payload => {
          const outputs = []
          const work = []
          const event = Object.assign(new Event('push'), {
            data: { json: () => JSON.parse(payload) },
            waitUntil: promise => work.push(promise),
          })
          self.registration.showNotification = async (_title, options) => outputs.push(options.body)
          try {
            self.dispatchEvent(event)
            await Promise.all(work)
            return outputs
          } finally { delete self.registration.showNotification }
        }, received.at(-1).payload)
        assert.deepEqual(shown, ['Your test alert arrived.'])
        assert.equal(await page.evaluate(() => localStorage.prompts), '1')
        assert.equal(count('devices'), 1)
        assert.equal(count('device_preferences'), 1)
        if (cycle === 2) await shot(page, 'alerts-' + label)
      }
      await open()
      await verify(0)
      // The first release replaces the server process and the cookie session.
      await page.keyboard.press('Escape')
      await expect(page.getByRole('dialog')).toHaveCount(0)
      await stop()
      const first = deploy()
      stop = await start(push)
      await page.evaluate(() => window.dispatchEvent(new Event('online')))
      const running = () => page.evaluate(() => document.querySelector('script[type=module]').src.split('/').pop()).catch(() => '')
      await page.locator('.up-pill').click({ timeout: 25000 })
      await expect.poll(running, { timeout: 25000 }).toBe(first)
      await verify(1)
      // Cached launch with no tap, and a subscription lost by the OS.
      await page.evaluate(() => { delete localStorage.activePush })
      await page.close()
      await stop()
      const second = deploy()
      stop = await start(push)
      page = await context.newPage()
      await open()
      await expect.poll(running, { timeout: 25000 }).toBe(second)
      await verify(2)
      assert.equal(received[0].endpoint, received[1].endpoint)
      assert.notEqual(received[1].endpoint, received[2].endpoint)
      const alerts = page.getByRole('switch', { name: 'Task alerts', exact: true })
      await alerts.click()
      await expect(alerts).not.toBeChecked()
      // Close the last window so even a pending worker finishes activation.
      // A clean launch must respect the opt-out with the new worker.
      await page.close()
      page = await context.newPage()
      await open()
      await expect.poll(active).toBe(true)
      await expect.poll(running).toBe(second)
      assert.equal(count('devices'), 0)
      assert.equal(await page.evaluate(() => localStorage.activePush), undefined)
      console.log('ok', label, 'alerts after update and cold launch, one prompt, one device, opt-out respected')
    } finally {
      await context.close()
      await stop()
      db.close()
      push.close()
    }
  }
}
