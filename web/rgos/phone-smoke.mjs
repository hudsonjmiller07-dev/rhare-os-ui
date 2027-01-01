// Pair fresh desktop and phone profiles through a temporary loopback HTTPS
// proxy. Never launch Tailscale, contact a push service or use an owner key.
import { chromium, devices, expect, webkit } from '@playwright/test'
import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { execFileSync } from 'node:child_process'
import { createHash, X509Certificate } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { createServer, get } from 'node:https'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { createApp } from '../../rgos/server/http.mjs'
import { createPhoneHost } from '../../rgos/server/phone-host.mjs'
import { createRuntime } from '../../rgos/server/runtime.mjs'
import { PROVIDERS } from '../../rgos/server/providers.mjs'

const useWebKit = process.env.RGOS_WEBKIT === '1'
const dir = mkdtempSync(join(tmpdir(), 'rgos-pair-'))
const loopback = '127.0.0.1'
async function listen(server, protocol) {
  server.listen(0, loopback)
  await once(server, 'listening')
  return protocol + '://' + loopback + ':' + server.address().port
}
function certificate() {
  const config = join(dir, 'openssl.conf'),
    key = join(dir, 'key.pem'),
    cert = join(dir, 'cert.pem')
  writeFileSync(
    config,
    '[req]\nprompt=no\ndistinguished_name=dn\nx509_extensions=ext\n[dn]\nCN=localhost\n[ext]\nsubjectAltName=IP:127.0.0.1\n',
  )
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
      '-config',
      config,
      '-keyout',
      key,
      '-out',
      cert,
    ],
    { stdio: 'ignore' },
  )
  return { key: readFileSync(key), cert: readFileSync(cert) }
}
let browser, desktop, proxy, host, runtime
try {
  const tls = certificate()
  let target
  proxy = createServer(tls, (req, res) => {
    const unavailable = () => {
      if (!res.headersSent) res.writeHead(503, { 'Cache-Control': 'no-store', 'Content-Type': 'text/plain' })
      res.end('Private access unavailable.')
    }
    if (!target) return unavailable()
    const upstream = request(
      {
        hostname: loopback,
        port: target,
        path: req.url,
        method: req.method,
        headers: req.headers,
        agent: false,
      },
      (source) => {
        res.writeHead(source.statusCode, source.headers)
        source.on('error', () => res.destroy())
        source.pipe(res)
      },
    )
    upstream.on('error', unavailable)
    res.on('close', () => upstream.destroy())
    req.pipe(upstream)
  })
  const origin = await listen(proxy, 'https')
  const calls = []
  const network = {
    async discover() {
      calls.push('check')
      if (calls.length === 1) return { state: 'login' }
      return { state: 'ready', origin }
    },
    start({ origin: site, port, signal }) {
      assert.equal(site, origin)
      assert.notEqual(port, desktop.address().port)
      assert(!target)
      target = port
      calls.push('start')
      signal.addEventListener(
        'abort',
        () => {
          target = undefined
          calls.push('stop')
        },
        { once: true },
      )
    },
    probe(site, signal) {
      assert.equal(site, origin)
      calls.push('probe')
      return new Promise((resolve, reject) => {
        get(origin + '/api/pair', { ca: tls.cert, signal, agent: false }, async (res) => {
          try {
            assert.equal(res.statusCode, 200)
            let body = ''
            for await (const chunk of res) body += chunk
            resolve(JSON.parse(body))
          } catch (error) {
            reject(error)
          }
        }).on('error', reject)
      })
    },
  }
  runtime = createRuntime({
    path: ':memory:',
    memoryOptions: { env: {} },
    availability: async () => Object.fromEntries(PROVIDERS.map((id) => [id, { ready: false }])),
    runWithFallback: () => assert.fail('Pairing must not run a bot'),
  })
  const title = 'Private test bot'
  await runtime.action({ type: 'createBot', name: title, order: ['claude'] })
  const services = {
    runtime,
    subscribe: () => () => {},
    dist: process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url)),
  }
  const alerts = []
  let now = Date.now()
  host = createPhoneHost({
    services,
    network,
    now: () => now,
    makePush(site) {
      assert.equal(site, origin)
      return {
        publicKey: null,
        hasDevices: () => false,
        clearDevices: () => alerts.push('clear'),
        notify: () => alerts.push('notify'),
        close: () => alerts.push('close'),
      }
    },
  })
  desktop = createApp({ ...services, phone: host, push: { publicKey: null } })
  const local = await listen(desktop, 'http')
  const pub = new X509Certificate(tls.cert).publicKey.export({ type: 'spki', format: 'der' })
  const pin = createHash('sha256').update(pub).digest('base64')
  browser = useWebKit
    ? await webkit.launch({ headless: true })
    : await chromium.launch({
        headless: true,
        args: ['--ignore-certificate-errors-spki-list=' + pin],
      })
  const mac = await browser.newPage({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' })
  const phone = await browser.newPage({
    // WebKit has no Chromium SPKI argument. Confine the exception to this
    // isolated phone context. Before navigation, network.probe validates the
    // loopback certificate and routing below blocks every other origin.
    ...(useWebKit ? { userAgent: devices['iPhone 13'].userAgent, ignoreHTTPSErrors: true } : {}),
    viewport: { width: 375, height: 720 },
    isMobile: true,
    hasTouch: true,
    serviceWorkers: 'block',
  })
  const errors = []
  for (const [page, site] of [
    [mac, local],
    [phone, origin],
  ]) {
    page.setDefaultTimeout(7500)
    page.on('pageerror', (e) => errors.push(e.message))
    await page.context().route('**/*', (route) => {
      if (new URL(route.request().url()).origin === site) return route.continue()
      errors.push('Unexpected external request')
      return route.abort()
    })
  }
  const button = (page, name) => page.getByRole('button', { name, exact: true })
  const setup = button(mac, 'Set up iPhone')
  const check = button(mac, 'Check again')
  const start = button(mac, 'Start private access')
  const stop = button(mac, 'Stop sharing')
  const approve = button(mac, 'Approve iPhone')
  const input = mac.getByLabel('Pairing code', { exact: true })
  const requestCode = button(phone, 'Request pairing code')
  const recovery = phone.getByRole('switch', { name: 'Keep drafts on this device' })
  const composer = phone.getByPlaceholder('Message ' + title)
  const savedDraft = button(phone, 'Saved draft')
  const note = 'Private pairing fixture, never sent'
  const file = {
    name: 'private-phone-note.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('Unsent attachment'),
  }
  const removeFile = button(phone, 'Remove ' + file.name)
  const blank = { enabled: true, drafts: 0, files: 0 }
  phone.on('request', (req) => {
    if (req.method() !== 'POST') return
    const path = new URL(req.url()).pathname
    if (
      path === '/api/attachments' ||
      path === '/api/action' ||
      path.startsWith('/api/studio/') ||
      req.postData()?.includes(note)
    )
      errors.push('An unsent draft left the phone')
  })
  // Check both object stores, not just the current session's filtered list.
  const stored = () =>
    phone.evaluate(async () => {
      const enabled = localStorage.getItem('rgos.keep-drafts.v1') !== 'off'
      return new Promise((resolve, reject) => {
        const open = indexedDB.open('rgos.drafts.v1')
        open.onupgradeneeded = () => {
          open.transaction.abort()
          resolve({ enabled, drafts: 0, files: 0 })
        }
        open.onerror = () => reject(open.error)
        open.onsuccess = () => {
          const db = open.result
          const tx = db.transaction(['drafts', 'files'])
          db.close()
          const drafts = tx.objectStore('drafts').count()
          const files = tx.objectStore('files').count()
          tx.oncomplete = () => resolve({ enabled, drafts: drafts.result, files: files.result })
          tx.onabort = () => reject(tx.error)
        }
      })
    })
  // Each login keeps drafts from the start. Nothing is switched on.
  async function checkDrafts() {
    await expect(recovery).toHaveAttribute('aria-checked', 'true')
    await expect(phone.getByText(/0 of 40 drafts/)).toBeVisible()
    await button(phone, 'Close').tap()
  }
  async function composeDraft() {
    await button(phone, title).tap()
    await expect(composer).toHaveValue('')
    await expect(savedDraft).toHaveCount(0)
    await expect(removeFile).toHaveCount(0)
    await composer.fill(note)
    await phone.getByLabel('Choose attachments').setInputFiles(file)
    await expect(removeFile).toBeVisible()
    await expect.poll(stored).toEqual({ enabled: true, drafts: 1, files: 1 })
    await expect(phone.getByText('Draft saved on this device')).toBeVisible()
  }
  const code = phone.getByLabel('Pairing code', { exact: true })
  const access = (page) =>
    page.evaluate(async () => (await fetch('/api/state', { cache: 'no-store' })).status)
  async function capture(page, label) {
    if (process.env.RGOS_SCREENSHOTS)
      await page.screenshot({
        animations: 'disabled',
        path: join(process.env.RGOS_SCREENSHOTS, (useWebKit ? 'webkit-phone-' : 'phone-') + label + '.png'),
      })
    assert(
      await page.evaluate(() =>
        [...document.querySelectorAll('html,.rp-page,.rp-body,.signin,.ph-setup,.ph-screen')].every(
          (el) => el.scrollWidth <= el.clientWidth + 1,
        ),
      ),
    )
  }
  async function requestDigits() {
    await requestCode.tap()
    await code.waitFor()
    const digits = (await code.innerText()).replace(/\D/g, '')
    assert(/^\d{6}$/.test(digits), 'Expected a six-digit code')
    assert.equal(await access(phone), 401)
    assert.equal(new URL(phone.url()).search, '')
    assert.equal(new URL(phone.url()).hash, '')
    return digits
  }
  async function pair(invalid) {
    const digits = await requestDigits()
    if (invalid) {
      await capture(phone, 'request')
      await input.fill(digits === '123456' ? '123457' : '123456')
      await approve.click()
      await expect(mac.getByText(/check the code/i)).toBeVisible()
      assert.equal(await access(phone), 401)
      await expect(button(phone, title)).toHaveCount(0)
    }
    await input.fill(digits)
    await approve.click()
    await expect(button(phone, title)).toBeVisible({ timeout: 10000 })
    await expect(mac.getByText('iPhone connected')).toBeVisible({ timeout: 10000 })
    assert.equal(await access(phone), 200)
    const cookie = (await phone.context().cookies(origin)).find((c) => c.name === '__Host-rgos')
    assert(cookie?.secure && cookie.httpOnly && cookie.sameSite === 'Strict')
    assert.equal(
      await phone.evaluate(async () => (await fetch('/api/state', { credentials: 'omit' })).status),
      401,
    )
    await capture(phone, 'approved')
  }
  await mac.goto(local)
  await button(mac, 'Settings').click()
  assert(!host.active())
  assert.deepEqual(calls, [])
  await setup.click()
  await expect(mac.getByText(/Sign in to Tailscale on your Mac/)).toBeVisible()
  await expect(start).toHaveCount(0)
  await check.click()
  await start.waitFor()
  assert(!target)
  await capture(mac, 'ready')
  await start.click()
  await input.waitFor()
  assert(host.active() && calls.includes('probe'))
  await expect(mac.getByRole('img', { name: 'Scan to open RGOS on your iPhone' })).toBeVisible()
  await expect(button(mac, origin)).toBeVisible()
  await expect(approve).toBeDisabled()
  await capture(mac, 'setup')
  await phone.goto(origin)
  await requestCode.waitFor()
  await capture(phone, 'welcome')
  await expect(button(phone, title)).toHaveCount(0)
  // Close the requesting screen before approval. An unredeemed ticket
  // expiring must release the Mac's approval form without a restart.
  const abandoned = await requestDigits()
  await phone.reload()
  await requestCode.waitFor()
  await input.fill(abandoned)
  await approve.click()
  await expect(mac.getByText(/Approved. Keep RGOS open/)).toBeVisible()
  await expect(input).toBeDisabled()
  now += 121000
  await expect(input).toBeEnabled()
  await expect(input).toHaveValue('')
  assert.equal(await access(phone), 401)
  await pair(true)
  await capture(mac, 'connected')
  await button(phone, 'Settings').tap()
  await button(phone, 'Account').waitFor()
  if (useWebKit) {
    await expect(phone.getByText(/On iPhone, notifications work from the Home Screen app/)).toBeVisible()
    await expect(phone.getByRole('switch', { name: 'Task alerts' })).toBeDisabled()
  }
  await capture(phone, 'settings')
  await expect(button(phone, 'Set up iPhone')).toHaveCount(0)
  await checkDrafts()
  await composeDraft()
  // Reload under the same login. The text and file are back without a keyboard.
  await phone.reload()
  await expect(composer).toHaveValue(note)
  await expect(removeFile).toBeVisible()
  await expect(composer).not.toBeFocused()
  await expect(savedDraft).toHaveCount(0)
  await button(phone, 'Conversations').tap()
  await button(phone, 'Settings').tap()
  await button(phone, 'Account').tap()
  await expect(phone.getByText('Studio projects', { exact: true })).toHaveCount(0)
  const signOut = phone.getByRole('dialog', { name: 'Sign out of RGOS?' })
  const beforeCancel = await stored()
  const logoutRequests = []
  phone.on('request', (request) => {
    if (request.url().endsWith('/api/logout')) logoutRequests.push(request.method())
  })
  await button(phone, 'Sign out').tap()
  await expect(signOut).toContainText(/unsent drafts.*attachments/i)
  await capture(phone, 'sign-out')
  await phone.setViewportSize({ width: 320, height: 568 })
  await capture(phone, 'sign-out-small')
  await button(signOut, 'Cancel').tap()
  await expect(signOut).toHaveCount(0)
  await phone.setViewportSize({ width: 375, height: 720 })
  assert.deepEqual(logoutRequests, [])
  assert.equal(await access(phone), 200)
  assert.deepEqual(await stored(), beforeCancel)
  await button(phone, 'Close').tap()
  await button(phone, title).tap()
  await expect(composer).toHaveValue(note)
  await expect(removeFile).toBeVisible()
  await button(phone, 'Conversations').tap()
  await button(phone, 'Settings').tap()
  await button(phone, 'Account').tap()
  await button(phone, 'Sign out').tap()
  await button(signOut, 'Confirm sign out').tap()
  await requestCode.waitFor()
  assert.deepEqual(logoutRequests, ['POST'])
  assert.equal(await access(phone), 401)
  await expect.poll(stored).toEqual(blank)
  await pair(false)
  await phone.reload()
  await button(phone, 'Settings').tap()
  await checkDrafts()
  await composeDraft()
  await expect(phone).toHaveTitle('RGOS')
  assert.equal(await access(phone), 200)
  await stop.click()
  await expect.poll(() => host.active()).toBe(false)
  assert(!target && alerts.includes('close'))
  await expect(phone.getByText(/Offline. Reconnect/)).toBeVisible({ timeout: 10000 })
  await expect(composer).toHaveCount(0)
  await expect(phone.getByText(title)).toHaveCount(0)
  await expect(phone).toHaveTitle('RGOS')
  await capture(phone, 'revoked')
  assert.equal(await access(phone), 503)
  const inactive = await phone.reload()
  assert.equal(inactive.status(), 503)
  await expect(button(phone, title)).toHaveCount(0)
  assert.equal(await access(mac), 200)
  // A fresh listener must refuse the browser's old session cookie.
  await check.click()
  await start.click()
  await input.waitFor()
  await phone.goto(origin)
  await requestCode.waitFor()
  assert.equal(await access(phone), 401)
  await expect(button(phone, title)).toHaveCount(0)
  // Reaching the fresh host with a revoked session clears this second draft as well.
  await expect.poll(stored).toEqual(blank)
  await pair(false)
  await button(phone, 'Settings').tap()
  await expect(recovery).toHaveAttribute('aria-checked', 'true')
  await button(phone, 'Account').tap()
  await button(phone, 'Close').tap()
  await button(phone, title).tap()
  await expect(composer).toHaveValue('')
  await expect(savedDraft).toHaveCount(0)
  await expect(removeFile).toHaveCount(0)
  assert.equal((await runtime.snapshot()).messages.length, 0)
  await stop.click()
  await expect.poll(() => host.active()).toBe(false)
  assert.equal(calls.filter((x) => x === 'start').length, 2)
  assert.equal(calls.filter((x) => x === 'stop').length, 2)
  assert.deepEqual(errors, [])
  console.log(
    'PASS (' +
      (useWebKit ? 'WebKit' : 'Chrome') +
      '): isolated HTTPS phone setup, draft recovery, logout and revocation.',
  )
} finally {
  await browser?.close()
  host?.close()
  for (const server of [desktop, proxy]) {
    server?.closeAllConnections()
    server?.close()
  }
  runtime?.close()
  rmSync(dir, { recursive: true, force: true })
}
