// Real HTTPS owner sessions and live streams in separate disposable browsers.
// The worker, certificate and sign-in key belong only to this test.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash, randomBytes, X509Certificate } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:https'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { chromium, devices, expect, webkit } from '@playwright/test'
import { createApp } from '../../rgos/server/http.mjs'
import { PROVIDERS } from '../../rgos/server/providers.mjs'
import { createPush } from '../../rgos/server/push.mjs'
import { createRuntime } from '../../rgos/server/runtime.mjs'

const wk = process.env.RGOS_WEBKIT === '1'
const dir = mkdtempSync(join(tmpdir(), 'rgos-sessions-'))
const secret = randomBytes(32).toString('hex')
const bot = 'Private project'
const endpoint = 'https://web.push.apple.com/fixture-sessions-only'
const button = (parent, name) => parent.getByRole('button', { name, exact: true })
const signIn = (page) => page.getByLabel('Owner key', { exact: true })
const region = (page) => page.getByRole('region', { name: 'Signed-in devices', exact: true })
const confirm = (page, n) =>
  page.getByRole('dialog', { name: 'Sign out ' + n + (n === 1 ? ' device?' : ' devices?'), exact: true })
const faults = []
const approvals = []

async function sessions(page) {
  const list = await page.evaluate(async () => (await (await fetch('/api/sessions')).json()).sessions)
  assert.equal(list.filter((row) => row.current).length, 1)
  return list
}

// Simulate a retained subscription in a Home Screen app after its previous
// login was revoked. All permission checks, keys and deliveries stay local.
function phoneAlerts(endpoint) {
  if (location.protocol !== 'https:') return
  Object.defineProperty(navigator, 'standalone', { value: true })
  Object.defineProperty(window, 'Notification', {
    value: { permission: 'granted', requestPermission: async () => 'granted' },
  })
  if (!window.PushManager) Object.defineProperty(window, 'PushManager', { value: class {} })
  const subscription = {
    endpoint,
    getKey(name) {
      const bytes = new Uint8Array(name === 'p256dh' ? 65 : 16).fill(5)
      if (name === 'p256dh') bytes[0] = 4
      return bytes.buffer
    },
  }
  const registration = { pushManager: { getSubscription: async () => subscription } }
  Object.defineProperty(navigator.serviceWorker, 'getRegistration', { value: async () => registration })
}

async function account(page, mobile = false, reconnect = false) {
  const activate = (control) => (mobile ? control.tap() : control.click())
  await activate(button(page, 'Settings'))
  if (reconnect) {
    const alerts = page.getByRole('switch', { name: 'Task alerts', exact: true })
    await expect(page.getByText('Turn on Task alerts again for this sign-in.')).toBeVisible()
    await expect(alerts).not.toBeChecked()
    assert.equal(push.hasDevices(), false)
    await activate(alerts)
    await expect(alerts).toBeChecked()
    assert.equal(push.hasDevices(), true)
    assert.equal((await push.test()).sent, 1)
  }
  await activate(button(page.getByRole('dialog').getByRole('navigation'), 'Account'))
  await expect(region(page)).toContainText('This device')
  const current = (await sessions(page)).find((row) => row.current)
  await expect(region(page)).toContainText(current.label)
  await expect(button(region(page), 'Sign out ' + current.label)).toHaveCount(0)
  return region(page)
}

async function inspect(page, container, stage) {
  await container.scrollIntoViewIfNeeded()
  await expect(container).toBeInViewport()
  const fits = await container.evaluate((root) => {
    const boxes = [root, ...root.querySelectorAll('button, time, p, .rp-row, .rp-grow')]
    return boxes.every((element) => {
      const rect = element.getBoundingClientRect()
      return (
        !rect.width ||
        (rect.left >= -1 && rect.right <= innerWidth + 1 && element.scrollWidth <= element.clientWidth + 1)
      )
    })
  })
  assert(fits, stage + ' clips text or controls horizontally')
  if (process.env.RGOS_SCREENSHOTS)
    await page.screenshot({
      path: join(process.env.RGOS_SCREENSHOTS, 'sessions-' + stage + '.png'),
      animations: 'disabled',
    })
}

async function locked(page) {
  // No reload or focus change. The active stream must clear open workspaces.
  await expect(signIn(page)).toBeVisible({ timeout: 8500 })
  await expect(page.locator('body')).not.toContainText(bot)
  await expect(page.getByRole('dialog')).toHaveCount(0)
  const statuses = await page.evaluate(() =>
    Promise.all(['/api/state', '/api/sessions'].map(async (route) => (await fetch(route)).status)),
  )
  assert.deepEqual(statuses, [401, 401])
}

let browser, server, runtime, push
try {
  const key = join(dir, 'key.pem')
  const cert = join(dir, 'cert.pem')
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
  server = createServer(tls)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'https://127.0.0.1:' + server.address().port
  runtime = createRuntime({
    path: ':memory:',
    memoryOptions: { env: {} },
    availability: async () => Object.fromEntries(PROVIDERS.map((id) => [id, { ready: false }])),
    runWithFallback: () => assert.fail('Session management must never run a model'),
  })
  await runtime.action({ type: 'createBot', name: bot, order: ['claude'] })
  push = createPush({
    path: ':memory:',
    contact: 'mailto:fixture@example.invalid',
    send: async (target) => assert.equal(target.endpoint, endpoint),
  })
  const streams = new Set()
  createApp({
    server,
    origin,
    secret,
    runtime,
    push,
    subscribe(fn) {
      streams.add(fn)
      return () => streams.delete(fn)
    },
    changed() {
      for (const fn of streams) fn()
    },
    dist: process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url)),
  })
  const publicKey = new X509Certificate(tls.cert).publicKey.export({ type: 'spki', format: 'der' })
  const pin = createHash('sha256').update(publicKey).digest('base64')
  browser = wk
    ? await webkit.launch({ headless: true })
    : await chromium.launch({ headless: true, args: ['--ignore-certificate-errors-spki-list=' + pin] })

  async function device(profile, mobile = false) {
    const context = await browser.newContext({
      userAgent: devices[profile].userAgent,
      viewport: mobile ? { width: 320, height: 568 } : { width: 1320, height: 860 },
      isMobile: mobile,
      hasTouch: mobile,
      colorScheme: mobile ? 'dark' : 'light',
      reducedMotion: 'reduce',
      // WebKit has no per-key pin argument. Allow only this loopback origin.
      ignoreHTTPSErrors: wk,
      serviceWorkers: 'block',
    })
    context.setDefaultTimeout(8500)
    await context.addInitScript(
      (theme) => {
        if (location.protocol === 'https:')
          localStorage.setItem('rgos.preferences.v1', JSON.stringify({ theme }))
      },
      mobile ? 'dark' : 'light',
    )
    context.on('page', (page) => page.on('pageerror', () => faults.push('Page error')))
    await context.route('**/*', (route) => {
      const request = route.request()
      const url = new URL(request.url())
      if (url.origin !== origin) {
        faults.push('Offsite request')
        return route.abort()
      }
      if (url.pathname === '/api/sessions/revoke') approvals.push(request.postDataJSON())
      return route.continue()
    })
    return context
  }

  async function open(context, login = true) {
    const page = await context.newPage()
    const live = page.waitForResponse(
      (response) => response.url().startsWith(origin + '/api/events?') && response.ok(),
    )
    await Promise.all([
      live,
      (async () => {
        await page.goto(origin)
        if (login) {
          await signIn(page).fill(secret)
          await button(page, 'Sign in').click()
        }
        await expect(button(page, bot)).toBeVisible()
      })(),
    ])
    return page
  }

  const desktop = await open(await device('Desktop Safari'))
  const desktopList = await account(desktop)
  await expect(button(desktopList, 'Sign out all other devices')).toHaveCount(0)
  const phone = await device('iPhone 13', true)
  await phone.addInitScript(phoneAlerts, endpoint)
  const first = await open(phone)
  const second = await open(phone, false)
  await account(first, true, true)
  const firstSession = (await sessions(first)).find((row) => row.current)
  const other = await open(await device('Desktop Firefox'))
  await button(desktopList, 'Refresh devices').click()
  const revokePhone = button(desktopList, 'Sign out ' + firstSession.label)
  await expect(revokePhone).toBeEnabled()
  assert.equal((await sessions(desktop)).length, 3)
  await inspect(desktop, desktopList, 'desktop')
  await revokePhone.click()
  await inspect(desktop, confirm(desktop, 1), 'confirm-desktop')
  await button(confirm(desktop, 1), 'Cancel').click()
  await expect(confirm(desktop, 1)).toHaveCount(0)
  assert.equal(approvals.length, 0)
  assert.equal((await sessions(first)).length, 3)
  await revokePhone.click()
  await button(confirm(desktop, 1), 'Confirm sign out').click()
  await expect(desktopList).toContainText('Signed out 1 device.')
  assert.deepEqual(approvals, [{ ids: [firstSession.id], confirmed: true }])
  await Promise.all([locked(first), locked(second)])
  assert.equal(push.hasDevices(), false)
  assert.equal((await push.test()).sent, 0)
  await expect(revokePhone).toHaveCount(0)
  assert.equal((await sessions(other)).length, 2)

  const owner = await open(phone)
  const phoneList = await account(owner, true, true)
  const all = button(phoneList, 'Sign out all other devices')
  const before = await sessions(owner)
  const targets = before.filter((row) => !row.current).map((row) => row.id)
  assert.equal(targets.length, 2)
  await inspect(owner, phoneList, 'phone')
  await all.tap()
  await inspect(owner, confirm(owner, 2), 'confirm-phone')
  // A browser that signed in after the review opened must be left alone.
  const late = await open(await device('Pixel 5', true))
  await button(confirm(owner, 2), 'Confirm sign out').tap()
  await expect(phoneList).toContainText('Signed out 2 devices.')
  assert.equal(approvals.length, 2)
  assert.deepEqual(approvals[1].ids.toSorted(), targets.toSorted())
  assert.equal(approvals[1].confirmed, true)
  await Promise.all([locked(desktop), locked(other)])
  const remaining = await sessions(late)
  assert.equal(remaining.length, 2)
  const latest = remaining.find((row) => row.current)
  await expect(button(phoneList, 'Sign out ' + latest.label)).toBeEnabled()
  await all.tap()
  await expect(confirm(owner, 1)).toBeVisible()
  // The reviewed login disappears. Its replacement on the same browser
  // has the same label, but must require a fresh decision.
  await account(late, true)
  await button(late, 'Sign out').tap()
  await button(late.getByRole('dialog', { name: 'Sign out of RGOS?' }), 'Confirm sign out').tap()
  await expect(signIn(late)).toBeVisible()
  const replacement = await open(late.context())
  const renewed = (await sessions(replacement)).find((row) => row.current)
  assert.equal(renewed.label, latest.label)
  assert(renewed.id !== latest.id)
  await button(confirm(owner, 1), 'Confirm sign out').tap()
  await expect(phoneList.getByRole('alert')).toContainText('Check the updated list')
  assert.equal((await sessions(replacement)).length, 2)
  await expect(all).toBeEnabled()
  await all.tap()
  await button(confirm(owner, 1), 'Confirm sign out').tap()
  await locked(replacement)
  assert.equal((await push.test()).sent, 1)
  assert.deepEqual(approvals.slice(2), [
    { ids: [latest.id], confirmed: true },
    { ids: [renewed.id], confirmed: true },
  ])
  const after = await sessions(owner)
  assert.equal(after.length, 1)
  assert(after[0].id === before.find((row) => row.current).id)
  await expect(all).toHaveCount(0)
  await owner.reload()
  await expect(button(owner, bot)).toBeVisible()
  assert.deepEqual(faults, [])
  console.log(
    'PASS hosted device list, refresh, cancel, live tab revocation, alert reconnection, new and replaced sessions, retained login and phone layout in ' +
      (wk ? 'WebKit' : 'headless Chromium'),
  )
} finally {
  await browser?.close()
  server?.closeAllConnections()
  server?.close()
  runtime?.close()
  push?.close()
  rmSync(dir, { recursive: true, force: true })
}
