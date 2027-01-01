// Exercise the production chat, connection controls and authenticated HTTP
// route with a private SQLite fixture. No account, CLI or provider API calls.
import { chromium, expect, webkit } from '@playwright/test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { fileURLToPath } from 'node:url'
import { createApp } from '../../rgos/server/http.mjs'
import { createPairing } from '../../rgos/server/phone-host.mjs'
import { PROVIDERS, binaries, runWithFallback } from '../../rgos/server/providers.mjs'
import { createRuntime } from '../../rgos/server/runtime.mjs'

const listeners = new Set()
const calls = []
const checks = []
const enabled = (id) => id === 'claude' || id === 'chatgpt'
let limited = true
const runtime = createRuntime({
  path: ':memory:',
  memoryOptions: { env: {} },
  availability: async () =>
    Object.fromEntries(
      PROVIDERS.map((id) => [id, { ready: enabled(id), reason: enabled(id) ? 'Signed in' : 'Disabled' }]),
    ),
  onChange: () => listeners.forEach((f) => f()),
  runWithFallback: (order, prompt, hooks) =>
    runWithFallback(order, prompt, {
      ...hooks,
      run: async (id) => {
        calls.push(id)
        if (id === 'claude' && limited)
          throw Object.assign(Error('private fixture diagnostic'), { code: 'quota' })
        if (id === 'claude') return 'I’d open with the new timeline and show the export next.'
        return calls.length === 2
          ? 'Lead with the launch date and a short preview.'
          : 'Show the editor in the second scene.'
      },
    }),
})
const accounts = () => ({
  canLaunch: false,
  providers: PROVIDERS.map((id) => ({
    id,
    client: binaries[id],
    installed: enabled(id),
    enabled: enabled(id),
    managed: false,
    model: '',
    needsModel: !enabled(id),
    installUrl: '/unused',
  })),
})
const services = {
  runtime,
  computer: () => ({configured:true,host:'Hetzner',name:'Test',memory:1000,available:500,cores:1,os:'Linux',uptime:60}),
  dist: process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url)),
  push: { publicKey: null, hasDevices: () => false },
  subscribe(f) {
    listeners.add(f)
    return () => listeners.delete(f)
  },
  subscriptions: {
    status: accounts,
    action(data) {
      checks.push(data)
      assert.deepEqual(data, { provider: 'claude', action: 'check' })
      return accounts()
    },
  },
}
async function listen(server) {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return 'http://127.0.0.1:' + server.address().port
}
const release = (since) => ({ action: 'releaseQuota', provider: 'claude', since })
const hold = async () => (await runtime.snapshot()).providers.claude.quotaHold

// As on the private phone host the inner HTTP server listens on loopback.
// Redeem a real, one-use approval ticket and use the paired session's CSRF.
async function pairedGuard(since) {
  const server = createServer()
  const url = await listen(server)
  const origin = url.replace('http:', 'https:')
  const abort = new AbortController()
  const pairing = createPairing({ signal: abort.signal, clearDevices() {} })
  try {
    createApp({ ...services, server, origin, secret: crypto.randomUUID(), pairing })
    const { ticket, code } = pairing.request()
    pairing.approve(code)
    const post = (path, body, headers) =>
      fetch(url + path, {
        method: 'POST',
        headers: { origin, 'content-type': 'application/json', ...headers },
        body: JSON.stringify(body),
      })
    const paired = await post('/api/pair', { action: 'poll', ticket })
    assert.equal(paired.status, 200)
    const cookie = paired.headers.get('set-cookie').split(';')[0]
    const state = await (await fetch(url + '/api/state', { headers: { cookie } })).json()
    assert.equal(state.phoneAlerts, false)
    assert.equal(state.providers.claude.quotaHold.since, since)
    const denied = await post('/api/subscriptions', release(since), { cookie, 'x-csrf-token': state.csrf })
    assert.equal(denied.status, 403)
    assert.equal((await hold()).since, since)
  } finally {
    abort.abort()
    server.close()
    server.closeAllConnections()
  }
}

const server = createApp(services)
const origin = await listen(server)
const wk = process.env.RGOS_WEBKIT === '1'
let browser
try {
  const alpha = await runtime.action({ type: 'createBot', name: 'Alpha', order: ['claude', 'chatgpt'] })
  const beta = await runtime.action({ type: 'createBot', name: 'Beta', order: ['claude'] })
  browser = wk
    ? await webkit.launch({ headless: true })
    : await chromium.launch({ headless: true })
  const page = await browser.newPage({
    viewport: { width: 1190, height: 810 },
    hasTouch: true,
    serviceWorkers: 'block',
  })
  page.setDefaultTimeout(7000)
  const errors = []
  await page.context().route('**/*', (route) => {
    if (new URL(route.request().url()).origin === origin) return route.continue()
    errors.push('Unexpected external request')
    return route.abort()
  })
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('response', (response) => {
    if (response.status() >= 400) errors.push(response.status() + ' ' + new URL(response.url()).pathname)
  })
  const btn = (name, root = page) => root.getByRole('button', { name, exact: true })
  const log = page.getByRole('log')
  const dialog = page.getByRole('dialog', { name: 'Connect apps' })
  const limit = dialog.getByRole('region', { name: 'Usage limit' })
  const send = async (text) => {
    await page.getByLabel('Message', { exact: true }).fill(text)
    await btn('Send').click()
  }
  async function capture(name) {
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            document.documentElement.scrollWidth <= innerWidth &&
            [...document.querySelectorAll('.ca-scroll,.ca-hold,.ca-shell,[role="log"]')].every(
              (el) => el.scrollWidth <= el.clientWidth + 1,
            ),
        ),
      )
      .toBe(true)
    if (process.env.RGOS_SCREENSHOTS)
      await page.screenshot({
        path: process.env.RGOS_SCREENSHOTS + '/allowances-' + name + '.png',
        animations: 'disabled',
      })
  }
  await page.goto(origin + '/n/' + alpha.threadId)
  await send('How should we introduce the launch video?')
  await expect(log).toContainText('Lead with the launch date')
  await expect(log).toContainText('Claude unavailable. ChatGPT answered instead.')
  const { since } = await hold()
  await send('And the second scene?')
  await expect(log).toContainText('Show the editor')
  assert.deepEqual(calls, ['claude', 'chatgpt', 'chatgpt'])
  await btn('Beta', page.locator('.roster')).click()
  await expect(page).toHaveURL(origin + '/n/' + beta.threadId)
  await page.setViewportSize({ width: 320, height: 690 })
  await send('Review the opening scene and suggest a stronger hook.')
  await expect(log).toContainText('An earlier task reached a usage limit')
  await expect(btn('Resume')).toBeInViewport()
  const paused = (await runtime.snapshot()).runs.find((run) => run.threadId === beta.threadId)
  assert.deepEqual(runtime.taskDetails(paused.id).stages[0].attempts, [])
  await capture('paused')
  await pairedGuard(since)

  const { csrf } = await (await page.request.get(origin + '/api/state')).json()
  async function reject(data, expected, token = csrf) {
    const res = await page.request.post(origin + '/api/subscriptions', {
      data,
      headers: { origin, ...(token && { 'x-csrf-token': token }) },
    })
    assert.equal(res.status(), expected)
  }
  await reject(release(since), 403, null)
  await reject(release(since), 403, 'invalid')
  await reject({ action: 'releaseQuota', provider: 'claude' }, 403)
  await reject({ ...release(since), extra: true }, 403)
  await reject(release(String(since)), 403)
  await reject(release(since - 1), 400)
  await reject({ ...release(since), provider: 'chatgpt' }, 400)
  assert.equal((await hold()).since, since)

  await btn('Chat tools').tap()
  await page.getByRole('menuitem', { name: 'Connect apps', exact: true }).tap()
  await expect(btn('Manage Claude', dialog)).toContainText('Usage limit')
  await btn('Manage Claude', dialog).tap()
  await expect(limit).toContainText('Skipped on new tasks')
  await expect(dialog).toContainText('Signed in with Claude Code')
  await btn('Check sign-in', dialog).tap()
  await expect(dialog.getByRole('status')).toContainText('Sign-in checked. No task was sent.')
  assert.deepEqual(checks, [{ action: 'check', provider: 'claude' }])
  assert.equal((await hold()).since, since)
  const allow = btn('Allow future tasks', dialog)
  await limit.scrollIntoViewIfNeeded()
  await expect(allow).toBeInViewport()
  await capture('manage')
  const posted = page.waitForRequest(
    (req) => req.url() === origin + '/api/subscriptions' && req.method() === 'POST',
  )
  await allow.tap()
  const request = await posted
  assert.deepEqual(request.postDataJSON(), release(since))
  assert.equal(request.headers()['x-csrf-token'], csrf)
  await expect(limit).toHaveCount(0)
  await expect(dialog).toContainText('Paused requests still need Resume.')
  assert.equal(await hold(), undefined)
  assert.equal(runtime.taskDetails(paused.id).status, 'paused')
  assert.deepEqual(calls, ['claude', 'chatgpt', 'chatgpt'])
  await btn('Close dialog', dialog).tap()
  limited = false
  await btn('Resume').tap()
  await expect(log).toContainText('I’d open with the new timeline')
  assert.equal(runtime.taskDetails(paused.id).status, 'done')
  assert.deepEqual(calls, ['claude', 'chatgpt', 'chatgpt', 'claude'])

  // A second limit rejects a real stale-tab release. Resuming directly
  // from chat can still recover without a second trip to Connections.
  limited = true
  await send('Review the new ending.')
  await expect(btn('Resume')).toBeVisible()
  const latest = await hold()
  assert.ok(latest.since > since)
  await reject(release(since), 400)
  assert.deepEqual(await hold(), latest)
  limited = false
  await btn('Resume').tap()
  await expect(btn('Resume')).toHaveCount(0)
  await expect.poll(hold).toBeUndefined()
  await expect(log.getByText(/I’d open with the new timeline/)).toHaveCount(2)
  assert.deepEqual(calls, ['claude', 'chatgpt', 'chatgpt', 'claude', 'claude', 'claude'])
  await expect(log).not.toContainText('private fixture diagnostic')
  assert.deepEqual(errors, [])
  console.log(
    'PASS',
    wk ? 'WebKit' : 'Chrome',
    'shared quota hold, checked sign-in, guarded release and explicit Resume.',
  )
} finally {
  await browser?.close()
  server.close()
  server.closeAllConnections()
  runtime.close()
}
