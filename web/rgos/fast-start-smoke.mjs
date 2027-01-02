// Run on the branded build. Only the local fixture answers. Hold full state
// at the server so the real service worker still controls installed launches.
import { chromium, expect as strict } from '@playwright/test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createApp } from '../../rgos/server/http.mjs'
import { createRuntime } from '../../rgos/server/runtime.mjs'

const dist = process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url))
assert.match(readFileSync(join(dist, 'index.html'), 'utf8'), /Rhare OS/, 'Use the branded build')
const expect = strict.configure({ timeout: 10_000 })
const preview = 'Fresh preview 3941'
const saved = 'Current reply 5297'
const name = 'River 7182'
let providers
const runtime = createRuntime({
  path: ':memory:',
  memoryOptions: { env: {} },
  availability: async () => {
    await providers?.promise
    return { claude: { ready: true } }
  },
  runWithFallback: async ([provider]) => ({ provider, text: saved }),
})
const { botId, threadId } = await runtime.action({ type: 'createBot', name, order: ['claude'] })
await runtime.action({ type: 'send', threadId, requestId: 'test-message', text: 'Hello' })
await expect.poll(async () => (await runtime.snapshot()).messages.at(-1)?.text).toBe(saved)

const server = createApp({ runtime, dist, subscribe: () => () => {}, push: { publicKey: null } })
const [serve] = server.listeners('request')
let launch, visit = 0
const json = (res, status, data) => res.writeHead(status, {
  'Content-Type': 'application/json', 'Cache-Control': 'no-store',
}).end(JSON.stringify(data))
const deny = (res, reason) => {
  if (reason === 'offline') return res.destroy()
  if (reason === 'gateway') return res.writeHead(401, { 'Content-Type': 'text/html' }).end('Access expired')
  return json(res, 401, reason === 'paired' ? { pairing: true } : { error: 'Sign in again.' })
}
server.removeListener('request', serve)
server.on('request', async (req, res) => {
  const path = req.url.split('?')[0]
  const run = launch
  if (req.url === '/theme.js' || /^\/assets\/.*\.(?:js|css)$/.test(req.url)) run.shell++
  if (path === '/api/test-tab') return res.writeHead(200, { 'Content-Type': 'text/html' }).end('<title>Second tab</title>')
  // A final event-stream refresh from a just-closed page belongs to that
  // page. Never count it as a new launch, or let it consume a login reply.
  if (path.startsWith('/api/') && run && req.headers['x-test-visit'] !== run.visit)
    return deny(res, 'owner')
  if (path === '/api/login/access') {
    run.renewals++
    return run.expired === 'renew' ? json(res, 200, { ok: true }) : deny(res, 'owner')
  }
  if (path === '/api/start') {
    run.starts++
    run.url = req.url
    run.thread = req.headers['x-rgos-thread']
    run.xhr = req.headers['x-requested-with']
    if (run.signedOut) return deny(res, 'owner')
    if (run.expired && !(run.expired === 'renew' && run.renewals)) return deny(res, run.expired)
    return json(res, 200, {
      bots: [{ id: botId, name }],
      threads: [{ id: threadId, title: name, group: false, botIds: [botId] }],
      messages: [{ id: 'sample', threadId, botId, text: preview }],
    })
  }
  if (req.method === 'GET' && req.url === '/api/state') {
    run.initial ??= req.headers['x-rgos-start']
    run.states++
    if (run.signedOut || (run.expired === 'renew' && !run.renewals)) return deny(res, 'owner')
    const refusal = await run.gate.promise
    if (res.destroyed) return
    if (refusal) return deny(res, refusal)
    // Exercise the hosted first-read behavior on this loopback fixture.
    // The next request goes through the normal HTTP and runtime delta path.
    if (providers && run.states === 1) {
      const first = await runtime.snapshot(undefined, true)
      return json(res, 200, { ...first, remote: false, csrf: 'fixture', publicKey: null })
    }
  }
  if (providers && path === '/api/state' && req.url !== path)
    run.since ??= new URL(req.url, origin).searchParams.get('since')
  return serve.call(server, req, res)
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
const errors = []
let browser

async function storage(page) {
  const persisted = await page.context().storageState({ indexedDB: true })
  for (const text of [preview, saved, name])
    assert(!JSON.stringify(persisted).includes(text), 'Private text in cookies, local storage or IndexedDB')
  const { keys, session } = await page.evaluate(async () => ({
    session: JSON.stringify(sessionStorage),
    keys: (await Promise.all((await caches.keys()).map(async key =>
      (await (await caches.open(key)).keys()).map(r => new URL(r.url).pathname)
    ))).flat(),
  }))
  for (const text of [preview, saved, name]) assert(!session.includes(text), 'Private text in session storage')
  assert(!keys.some(path => path.startsWith('/api/')), 'An API request entered the shell cache')
}

async function open(context, path, expired, phone = true) {
  launch = { gate: Promise.withResolvers(), visit: String(++visit), starts: 0, states: 0, shell: 0, renewals: 0, expired }
  const page = await context.newPage()
  await page.setExtraHTTPHeaders({ 'X-Test-Visit': launch.visit })
  const response = await page.goto(origin + path, { waitUntil: 'domcontentloaded' })
  if (phone) await expect.poll(() => launch.initial).toBe('1')
  else await expect.poll(() => launch.states).toBeGreaterThan(0)
  return { page, controlled: response.fromServiceWorker() }
}

async function full(page) {
  launch.gate.resolve()
  await expect(page.locator('.workspace')).toBeVisible()
  await expect(page.locator('[data-fast-chat],[data-fast-sidebar]')).toHaveCount(0)
  await expect(page.locator('body')).not.toContainText(preview)
  await storage(page)
}

async function closed(page) {
  await expect(page.locator('[data-fast-chat],[data-fast-sidebar],.workspace')).toHaveCount(0)
  for (const text of [name, saved, preview]) await expect(page.locator('body')).not.toContainText(text)
}

// A clean tab for each deployment case so the retry budget and the cached
// copy of the main module cannot leak between runs.
async function checkImport(misses) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, serviceWorkers: 'block',
  })
  const release = Promise.withResolvers()
  let loads = 0, requests = 0, fresh = false
  try {
    await context.addInitScript(() => {
      Object.defineProperty(navigator, 'standalone', { value: true })
      addEventListener('pageshow', () => { window.testShown = true }, { once: true })
    })
    context.on('weberror', e => errors.push(e.error().message))
    context.on('page', page => {
      // A chunk can be requested before DOMContentLoaded, or more than once
      // on a failed preload. Count document requests instead of chunk retries.
      page.on('request', req => {
        if (req.isNavigationRequest() && req.url() === origin + '/n/' + threadId) loads++
      })
      page.on('response', res => {
        if (res.ok() && res.url().startsWith(origin + '/?fresh=')) fresh = true
      })
    })
    await context.route('**/assets/main-*.js', async route => {
      requests++
      await release.promise
      if (misses === 2 || (misses === 1 && loads === 1)) return route.fulfill({ status: 404, body: '' })
      await route.continue()
    })
    const { page } = await open(context, '/n/' + threadId)
    await expect.poll(() => requests).toBeGreaterThan(0)
    await expect(page.locator('[data-fast-chat]')).toContainText(preview)
    if (!misses) {
      // The app's pageshow listener is installed only when main executes.
      await expect.poll(() => page.evaluate(() => window.testShown)).toBe(true)
    }
    release.resolve()
    if (misses === 2) {
      await expect(page.locator('.open-retry')).toBeVisible()
      await closed(page)
    } else {
      await full(page)
      await expect(page.getByRole('textbox', { name: 'Message', exact: true })).toBeEditable()
      await expect(page.getByRole('log')).toContainText(saved)
      // The early update check ships separately. Enable on the joined build.
      if (!misses && process.env.RGOS_CHECK_LAUNCH_UPDATE === '1')
        await expect.poll(() => fresh, { timeout: 3000 }).toBe(true)
    }
    // Chrome can fetch the same chunk twice when a module preload fails.
    assert(requests >= loads)
    assert.equal(loads, misses ? 2 : 1)
    console.log('ok', ['late main after pageshow', 'missing main recovered once', 'missing main retry capped'][misses])
  } finally {
    release.resolve()
    launch?.gate.resolve('owner')
    await context.close()
  }
}

async function check(phone, slowImport = false) {
  const context = await browser.newContext({
    viewport: phone ? { width: 390, height: 844 } : { width: 1280, height: 850 },
    hasTouch: phone, isMobile: phone, serviceWorkers: phone && !slowImport ? 'allow' : 'block',
    colorScheme: 'dark', locale: 'en-US',
  })
  context.on('weberror', e => errors.push(e.error().message))
  await context.addInitScript(({ phone, markers }) => {
    if (phone) {
      const media = window.matchMedia.bind(window)
      window.matchMedia = query => media(query.replace(/\(display-mode:\s*standalone\)/g, '(min-width: 1px)'))
      Object.defineProperty(navigator, 'standalone', { value: true })
    }
    // Catch even a transient preview while a new login is being refused.
    window.sawPrivate = false
    new MutationObserver(records => {
      for (const record of records) for (const node of record.addedNodes)
        if (markers.some(m => node.textContent?.includes(m))) window.sawPrivate = true
    }).observe(document, { subtree: true, childList: true })
  }, { phone, markers: [preview, saved, name] })

  const chat = '/n/' + threadId
  try {
    if (slowImport) {
      // A full state response can settle before React has even downloaded.
      // Either sign-out or a trip to the background must retire that read.
      const sleep = slowImport === 'sleep'
      const next = Promise.withResolvers()
      let held = false
      await context.route('**/assets/main-*.js', async route => {
        held = true
        await next.promise
        await route.continue()
      })
      try {
        const other = sleep ? null : await context.newPage()
        if (other) await other.goto(origin + '/api/test-tab')
        const { page } = await open(context, chat)
        await expect.poll(() => held).toBe(true)
        await expect(page.locator('[data-fast-chat]')).toContainText(preview)
        const state = page.waitForResponse(origin + '/api/state')
        launch.gate.resolve()
        const response = await state
        assert.equal(response.status(), 200)
        await response.finished()
        await expect.poll(() => page.evaluate(() => performance.getEntriesByType('resource')
          .some(r => new URL(r.name).pathname === '/api/state' && r.responseEnd > 0))).toBe(true)
        assert.equal(launch.states, 1)
        const visibility = hidden => page.evaluate(hidden => {
          Object.defineProperty(document, 'hidden', { configurable: true, value: hidden })
          Object.defineProperty(document, 'visibilityState', { configurable: true, value: hidden ? 'hidden' : 'visible' })
          document.dispatchEvent(new Event('visibilitychange'))
        }, hidden)
        if (sleep) await visibility(true)
        // A remote sign-out during sleep sends no storage event to this phone.
        launch.signedOut = true
        if (other) await other.evaluate(() => localStorage.setItem('rgos.signed-out.v1', crypto.randomUUID()))
        await closed(page)
        await page.evaluate(() => { window.sawPrivate = false })
        if (sleep) await visibility(false)
        next.resolve()
        if (sleep) {
          await expect(page.getByLabel('Owner key')).toBeVisible({ timeout: 3000 })
          assert(launch.states >= 2, 'Wake did not recheck the session')
        } else await expect(page.locator('.signin,.connection,.workspace').first()).toBeVisible()
        await closed(page)
        assert.equal(await page.evaluate(() => window.sawPrivate), false, 'Old session returned after sign-out')
        console.log(sleep ? 'ok wake rechecks a revoked session before showing chats' :
          'ok sign-out discards completed read before app import')
      } finally {
        next.resolve()
      }
      return
    }
    for (const [i, path] of ['/', chat, '/'].entries()) {
      const { page, controlled } = await open(context, path, undefined, phone)
      if (phone) {
        assert.equal(controlled, i > 0, 'Returning phone launch uses installed shell')
        if (!i) await expect(page.locator('[data-fast-sidebar]').filter({ hasText: name })).toBeVisible()
        else await expect(page.locator('[data-fast-chat]').filter({ hasText: preview })).toBeVisible()
        assert.equal(launch.starts, 1)
        assert.equal(launch.url, '/api/start', 'No private IDs in the request URL')
        assert.equal(launch.thread, i ? threadId : undefined)
        assert.equal(launch.xhr, 'XMLHttpRequest')
        if (i) assert.equal(launch.shell, 0, 'Installed startup does not re-fetch the shell')
        else assert(launch.shell > 0)
        await storage(page)
      } else {
        assert.equal(launch.starts, 0, 'No phone preview request on Mac')
        await closed(page)
      }
      await full(page)
      if (phone && !i) await page.evaluate(() => navigator.serviceWorker.ready.then(() => true))
      if (i) await expect(page.getByRole('log')).toContainText(saved)
      await page.close()
    }
    console.log('ok', phone ? 'installed phone' : 'Mac', 'first launch, chat and return')
    if (!phone) return

    {
      const { page } = await open(context, chat)
      providers = Promise.withResolvers()
      try {
        const initial = page.waitForResponse(origin + '/api/state')
        launch.gate.resolve()
        const before = await (await initial).json()
        assert.equal(before.pendingProviders, true)
        assert.equal(before.providers.claude.ready, false)
        assert(before.cursor && before.messages.some(m => m.text === saved))
        await expect.poll(() => launch.since).toBe(before.cursor)
        await expect(page.locator('[data-fast-chat]')).toContainText(preview)
        const composer = page.getByRole('textbox', { name: 'Message', exact: true })
        await expect(composer).toHaveCount(0)
        const reply = page.waitForResponse(r => r.url().startsWith(origin + '/api/state?since='))
        providers.resolve()
        const delta = await (await reply).json()
        assert.equal(delta.delta, true)
        assert.equal(delta.providers.claude.ready, true)
        assert.equal(delta.messages.length, 0)
        await expect(composer).toBeEditable()
        await expect(page.getByRole('log')).toContainText(saved)
        await expect(page.locator('#opening')).toHaveCount(0)
        assert.equal(launch.states, 1, 'Slow account checks must not fetch the full transcript twice')
        console.log('ok slow provider check keeps history and opens chat on one delta')
      } finally {
        providers.resolve()
        providers = undefined
        await page.close()
      }
    }

    {
      const { page } = await open(context, chat, 'renew')
      await expect(page.locator('[data-fast-chat]')).toContainText(preview)
      await full(page)
      assert.equal(launch.renewals, 1, 'Only one owner renewal')
      assert.equal(launch.starts, 2, 'Read new preview after successful renewal')
      await page.close()
      console.log('ok one verified owner renewal')
    }
    for (const reason of ['gateway', 'paired', 'owner', 'offline', 'other-tab']) {
      const { page } = await open(context, chat)
      await expect(page.locator('[data-fast-chat]').filter({ hasText: preview })).toBeVisible()
      if (reason === 'other-tab') {
        const other = await context.newPage()
        await other.goto(origin + '/api/test-tab')
        await other.evaluate(() => localStorage.setItem('rgos.signed-out.v1', crypto.randomUUID()))
        await closed(page)
        await other.close()
      }
      launch.gate.resolve(reason === 'other-tab' ? 'owner' : reason)
      await closed(page)
      await storage(page)
      await page.close()
      console.log('ok preview cleared on', reason)
    }
    for (const reason of ['gateway', 'paired', 'owner', 'offline']) {
      const { page, controlled } = await open(context, chat, reason)
      assert(controlled)
      launch.gate.resolve(reason)
      if (reason === 'gateway') await expect(page.getByRole('button', { name: 'Continue' })).toBeVisible()
      if (reason === 'paired') await expect(page.locator('.ph-screen')).toBeVisible()
      if (reason === 'owner') await expect(page.getByLabel('Owner key')).toBeVisible()
      if (reason === 'offline') await expect(page.getByText(/^Offline/)).toBeVisible()
      assert.equal(launch.renewals, reason === 'owner' ? 1 : 0, 'No renewal for gateway or paired device')
      await closed(page)
      assert.equal(await page.evaluate(() => window.sawPrivate), false, 'No private flash on ' + reason)
      await storage(page)
      if (reason === 'gateway') {
        launch.expired = undefined
        launch.gate = Promise.withResolvers()
        const navigation = page.waitForRequest(r => r.isNavigationRequest() && r.url().includes('rgos_reload='))
        await page.getByRole('button', { name: 'Continue' }).click()
        assert.equal(new URL((await navigation).url()).pathname, chat)
        await full(page)
        assert.equal(new URL(page.url()).pathname, chat)
      }
      await page.close()
      console.log('ok fresh installed launch denied on', reason)
    }
    // Both answers have already arrived in the browser when the phone
    // leaves. Aborting fetch alone cannot suppress these late callbacks.
    await context.addInitScript(() => {
      const read = Response.prototype.json
      const hold = Promise.withResolvers()
      window.resumeReads = hold.resolve
      window.waitingReads = []
      Response.prototype.json = async function () {
        const data = await read.call(this)
        const path = new URL(this.url, location.href).pathname
        if (this.ok && (path === '/api/start' || path === '/api/state')) {
          window.waitingReads.push(path)
          await hold.promise
        }
        return data
      }
    })
    {
      const { page, controlled } = await open(context, chat)
      assert(controlled)
      launch.gate.resolve()
      await expect.poll(() => page.evaluate(() => window.waitingReads.slice().sort()))
        .toEqual(['/api/start', '/api/state'])
      await expect(page.locator('#opening')).toHaveCount(1)
      launch.signedOut = true
      await page.evaluate(() => {
        window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }))
        window.resumeReads()
      })
      await expect(page.locator('#opening')).toHaveCount(0)
      await expect(page.locator('.connection,.signin,.workspace').first()).toBeVisible()
      await closed(page)
      assert.equal(await page.evaluate(() => window.sawPrivate), false, 'Private content appeared after pagehide')
      await storage(page)
      await page.close()
      console.log('ok pagehide discards a delayed preview and full chat')
    }
  } finally {
    launch?.gate.resolve('owner')
    await context.close()
  }
}

try {
  browser = await chromium.launch({ channel: 'chrome', headless: true })
  await check(false)
  await check(true)
  await check(true, 'sign-out')
  await check(true, 'sleep')
  for (const misses of [1, 2, 0]) await checkImport(misses)
  assert.deepEqual(errors, [])
} finally {
  await browser?.close()
  server.close()
  server.closeAllConnections()
  runtime.close()
}
