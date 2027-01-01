// Exercise the production owner gate and the browser push flow without
// connecting accounts, registering devices or contacting a push service.
import { chromium, expect } from '@playwright/test'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { randomBytes, createHash, X509Certificate } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { createServer } from 'node:https'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import process from 'node:process'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { createApp } from '../../rgos/server/http.mjs'
import { createPush } from '../../rgos/server/push.mjs'
import { PROVIDERS } from '../../rgos/server/providers.mjs'
import { localNotifications } from './notifications-smoke.mjs'
import { pairedAlerts } from './paired-alerts-smoke.mjs'

const dir = mkdtempSync(join(tmpdir(), 'rgos-https-'))
const dist = process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url))
let browser, server, push
try {
  const key = join(dir, 'key.pem'),
    cert = join(dir, 'cert.pem')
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
  server = createServer({ key: readFileSync(key), cert: readFileSync(cert) })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'https://127.0.0.1:' + server.address().port
  const secret = randomBytes(32).toString('hex')
  const endpoint = 'https://web.push.apple.com/testing-only'
  const sent = []
  push = createPush({
    path: ':memory:',
    contact: 'mailto:test@example.invalid',
    send: async (device, payload) => {
      assert.equal(device.endpoint, endpoint)
      sent.push(JSON.parse(payload))
    },
  })
  const data = {
    bots: [],
    runs: [],
    threads: [],
    messages: [],
    providers: Object.fromEntries(PROVIDERS.map((p) => [p, { ready: false }])),
  }
  createApp({
    server,
    origin,
    secret,
    push,
    runtime: { snapshot: async () => data },
    subscribe() {
      return () => {}
    },
    dist,
  })
  // Trust only the temporary test server's public key in the disposable browser.
  const pub = new X509Certificate(readFileSync(cert)).publicKey.export({ type: 'spki', format: 'der' })
  const pin = createHash('sha256').update(pub).digest('base64')
  browser = await chromium.launch({
    headless: true,
    args: ['--ignore-certificate-errors-spki-list=' + pin],
  })
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  })
  const page = await context.newPage()
  page.setDefaultTimeout(6000)
  await page.addInitScript((endpoint) => {
    let sub = null
    window.prompts = 0
    Notification.requestPermission = async () => {
      window.prompts++
      return 'granted'
    }
    ServiceWorkerRegistration.prototype.showNotification = async () => {
      window.localAlert = true
    }
    Object.defineProperty(Notification, 'permission', { get: () => 'granted' })
    PushManager.prototype.getSubscription = async () => sub
    PushManager.prototype.subscribe = async () =>
      (sub = {
        endpoint,
        getKey(type) {
          const bytes = crypto.getRandomValues(new Uint8Array(type === 'p256dh' ? 65 : 16))
          if (type === 'p256dh') bytes[0] = 4
          return bytes.buffer
        },
        async unsubscribe() {
          sub = null
          return true
        },
      })
  }, endpoint)
  const button = (name) => page.getByRole('button', { name, exact: true })
  const names = page.getByRole('switch', { name: 'Show chat names', exact: true })
  const chats = button('Mute chats')
  const mute = page.getByRole('switch', { name: 'Mute Fixture', exact: true })
  await page.goto(origin)
  await page.getByLabel('Owner key').fill(secret)
  await button('Sign in').click()
  await page.getByText('Create your first bot').waitFor()
  for (const [id, name] of [
    ['thread-1', 'Fixture'],
    ['thread-2', 'Other'],
    ['thread-3', 'Planning ' + 'Q'.repeat(60)],
  ]) {
    data.bots.push({ id, name, order: PROVIDERS, instructions: '' })
    data.threads.push({ id, title: name, botIds: [id], group: false, updatedAt: Date.now() })
  }
  await page.reload()
  await expect(button('Fixture')).toBeVisible()
  assert.equal(
    await page.evaluate(() =>
      Promise.race([
        navigator.serviceWorker.ready.then((reg) => !!reg.active),
        new Promise((resolve) => setTimeout(() => resolve(false), 6000)),
      ]),
    ),
    true,
  )
  await button('Settings').click()
  await expect(names).toHaveCount(0)
  await expect(chats).toHaveCount(0)
  assert.equal(await page.evaluate(() => window.prompts), 0)
  await page.getByRole('switch', { name: 'Task alerts', checked: false }).click()
  await page.getByRole('switch', { name: 'Task alerts', checked: true }).waitFor()
  assert.equal(await page.evaluate(() => window.prompts), 1)
  await expect(names).toBeEnabled()
  await expect(names).not.toBeChecked()
  const choices = () => {
    const { names, muted } = push.preferences(endpoint)
    return { names, muted }
  }
  assert.deepEqual(choices(), { names: false, muted: [] })
  const event = { threadId: 'thread-1', runId: 'task-1', status: 'done', label: 'Fixture' }
  assert.equal((await push.notify({ ...event, status: 'working' })).sent, 0)
  assert.equal((await push.notify(event)).sent, 1)
  assert.equal((await push.notify(event)).sent, 0)
  assert.equal(sent[0].title, 'RGOS')
  assert.doesNotMatch(JSON.stringify(sent[0]), /Fixture/)
  assert.equal(sent[0].data.notification_id, event.threadId)
  assert.equal(await page.evaluate(() => window.localAlert), undefined)
  const display = (message) =>
    page
      .context()
      .serviceWorkers()[0]
      .evaluate(async (payload) => {
        const output = []
        const work = []
        ServiceWorkerRegistration.prototype.showNotification = async (title, options) =>
          output.push({ title, ...options })
        const input = new Event('push')
        Object.assign(input, { data: { json: () => payload }, waitUntil: (task) => work.push(task) })
        self.dispatchEvent(input)
        await Promise.all(work)
        return output
      }, message)
  const displayed = await display(sent[0])
  assert.equal(displayed.length, 1)
  assert.equal(displayed[0].title, 'RGOS')
  assert.equal(displayed[0].body, 'Your result is ready.')
  assert.deepEqual(displayed[0].data, { notification_id: event.threadId })
  // If the save fails, the switch and delivery settings must agree.
  await page.route(
    '**/api/v1/notifications/push/preferences',
    (route) =>
      route.fulfill({
        status: 503,
        json: { error: 'Simulated failure ' + endpoint },
      }),
    { times: 1 },
  )
  await names.tap()
  await expect(page.getByRole('alert')).toContainText(/Couldn’t save/)
  await expect(page.getByRole('dialog')).not.toContainText(endpoint)
  await expect(names).not.toBeChecked()
  assert.deepEqual(choices(), { names: false, muted: [] })
  await names.tap()
  await expect(names).toBeChecked()
  await expect(page.getByRole('alert')).toHaveCount(0)
  assert.deepEqual(choices(), { names: true, muted: [] })
  assert.equal((await push.notify({ ...event, runId: 'named' })).sent, 1)
  assert.equal(sent.at(-1).title, 'RGOS · Fixture')
  const [named] = await display(sent.at(-1))
  assert.equal(named.title, 'RGOS · Fixture')
  assert.equal(named.body, 'Your result is ready.')
  // A notification tag is a replacement key in the OS. Each new task
  // needs its own tag even if its tap goes to the same conversation.
  assert.ok(named.tag)
  assert.notEqual(named.tag, displayed[0].tag)
  assert.equal((await display(sent.at(-1)))[0].tag, named.tag)
  assert.deepEqual(named.data, displayed[0].data)
  const [invalid] = await display({
    title: 'Untrusted content',
    body: 'Private task text',
    data: { notification_id: '../outside' },
    icon: 'https://example.invalid/image',
    tag: 'private-label',
  })
  assert.equal(invalid.title, 'RGOS')
  assert.equal(invalid.data.notification_id, null)
  assert.doesNotMatch(JSON.stringify(invalid), /Private|private-label|example.invalid|outside/)
  await chats.tap()
  const search = page.getByRole('searchbox', { name: 'Search chats to mute' })
  await search.fill('no such chat')
  await expect(page.getByText('No matching chats')).toBeVisible()
  await search.fill('  FiX  ')
  await expect(page.getByRole('switch', { name: 'Mute Other', exact: true })).toHaveCount(0)
  await mute.tap()
  await expect(mute).toBeChecked()
  assert.deepEqual(choices(), { names: true, muted: [event.threadId] })
  const muted = { ...event, runId: 'muted', status: 'paused' }
  assert.equal((await push.notify(muted)).sent, 0)
  assert.equal(
    (await push.notify({ ...event, runId: 'other', threadId: 'thread-2', label: 'Other' })).sent,
    1,
  )
  assert.equal(sent.at(-1).title, 'RGOS · Other')
  const [other] = await display(sent.at(-1))
  assert.equal(other.data.notification_id, 'thread-2')
  assert.notEqual(other.tag, named.tag)
  assert.equal(sent.length, 3)
  // Remount the controls to verify that the saved choices came from the device.
  await button('Account').tap()
  await button('General').tap()
  await expect(names).toBeChecked()
  await chats.tap()
  await expect(mute).toBeChecked()
  const group = page.getByRole('group', { name: 'Mute alerts on this device' })
  await group.scrollIntoViewIfNeeded()
  assert(await group.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), 'Mute list should fit a phone')
  if (process.env.RGOS_SCREENSHOTS) {
    await page
      .getByText('Notifications', { exact: true })
      .evaluate((el) => el.scrollIntoView({ block: 'start' }))
    await page.screenshot({
      path: join(process.env.RGOS_SCREENSHOTS, 'alerts-phone.png'),
      animations: 'disabled',
    })
  }
  await mute.tap()
  await expect(mute).not.toBeChecked()
  assert.deepEqual(choices(), { names: true, muted: [] })
  assert.equal((await push.notify(muted)).sent, 0)
  assert.equal((await push.notify({ ...event, runId: 'unmuted' })).sent, 1)
  assert.equal(sent.at(-1).title, 'RGOS · Fixture')
  // Two Settings windows on one installation. The second still sees names
  // enabled. Its unrelated mute must never undo the first window's changes.
  const stale = await context.newPage()
  stale.setDefaultTimeout(6000)
  await stale.addInitScript((endpoint) => {
    Object.defineProperty(Notification, 'permission', { get: () => 'granted' })
    window.fakeEndpoint = endpoint
    PushManager.prototype.getSubscription = async () => ({ endpoint: window.fakeEndpoint })
  }, endpoint)
  await stale.goto(origin)
  await stale.getByRole('button', { name: 'Settings', exact: true }).click()
  const staleNames = stale.getByRole('switch', { name: 'Show chat names' })
  await expect(staleNames).toBeChecked()
  await stale.getByRole('button', { name: 'Mute chats' }).click()
  const staleOther = stale.getByRole('switch', { name: 'Mute Other' })
  await names.tap()
  await expect(names).not.toBeChecked()
  await mute.tap()
  await expect(mute).toBeChecked()
  await staleOther.tap()
  await expect(stale.getByRole('alert')).toContainText('Current settings reloaded')
  await expect(staleNames).not.toBeChecked()
  await expect(staleOther).not.toBeChecked()
  await expect(stale.getByRole('switch', { name: 'Mute Fixture' })).toBeChecked()
  assert.deepEqual(choices(), { names: false, muted: [event.threadId] })
  assert.equal((await push.notify({ ...event, runId: 'stale-window', speaker: 'Secret Bot' })).sent, 0)
  await staleOther.tap()
  await expect(staleOther).toBeChecked()
  assert.deepEqual(choices(), { names: false, muted: [event.threadId, 'thread-2'] })
  // Simulate a changed browser subscription between loading and saving.
  // Re-reading is safe, but the client must not address an edit to it.
  const writes = []
  stale.on('request', (request) => {
    if (request.url().endsWith('/push/preferences') && request.postDataJSON()?.settings) writes.push(true)
  })
  await stale.evaluate(() => {
    window.fakeEndpoint += '-changed'
  })
  await staleNames.tap()
  await expect(stale.getByRole('alert')).toContainText('Check that alerts are still on')
  assert.equal(writes.length, 0)
  await stale.close()
  assert.equal(await page.evaluate(() => window.prompts), 1)
  await page.getByRole('switch', { name: 'Task alerts', checked: true }).click()
  await page.getByRole('switch', { name: 'Task alerts', checked: false }).waitFor()
  await expect(names).toHaveCount(0)
  await expect(chats).toHaveCount(0)
  assert.deepEqual(choices(), { names: false, muted: [] })
  assert.equal((await push.notify({ ...event, runId: 'opted-out' })).sent, 0)
  await page.getByRole('switch', { name: 'Task alerts', checked: false }).click()
  await page.getByRole('switch', { name: 'Task alerts', checked: true }).waitFor()
  assert.equal((await push.notify({ ...event, runId: 're-enabled' })).sent, 1)
  await expect(names).toBeEnabled()
  await expect(names).not.toBeChecked()
  assert.equal(sent.at(-1).title, 'RGOS')
  await button('Account').click()
  await button('Sign out').click()
  const confirmation = page.getByRole('dialog', { name: 'Sign out of RGOS?' })
  // On a phone a dialog takes the focus itself, so no keyboard opens.
  await expect(confirmation).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(confirmation).toHaveCount(0)
  await expect(button('Sign out')).toBeFocused()
  assert.equal((await push.notify({ ...event, runId: 'still-signed-in' })).sent, 1)
  await button('Sign out').click()
  await button('Confirm sign out').click()
  await page.getByLabel('Owner key').waitFor()
  assert.equal((await push.notify({ ...event, runId: 'task-2' })).sent, 0)
  assert.equal(await page.evaluate(async () => (await fetch('/api/state')).status), 401)
  console.log(
    'PASS: HTTPS owner sign-in, device push, opt-in names, searchable mutes, private re-subscription and sign-out revocation.',
  )
  await context.close()
  await localNotifications(browser, dist)
  await pairedAlerts(browser, dist, { key: readFileSync(key), cert: readFileSync(cert) }, data)
} finally {
  await browser?.close()
  server?.closeAllConnections()
  server?.close()
  push?.close()
  rmSync(dir, { recursive: true, force: true })
}
