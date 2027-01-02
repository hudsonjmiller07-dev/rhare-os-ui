import assert from 'node:assert/strict'
import test from 'node:test'
import { freshPage, isAppReload } from './reload.ts'

const origin = 'https://local.invalid'
const match = (path, extra = {}) => {
  const url = new URL(path, origin)
  return isAppReload({
    request: { method: 'GET', mode: 'navigate', cache: 'default', ...extra },
    url, sameOrigin: url.origin === origin,
  })
}

test('only explicit same-origin app navigation reloads go to the network first', () => {
  for (const path of ['/', '/n/bot-123_X']) {
    assert.equal(match(path), false)
    for (const cache of ['reload', 'no-cache']) assert.ok(match(path, { cache }))
    assert.ok(match(path + '?focus=abc&rgos_reload=123'))
    assert.equal(match(path + '?rgos_reload=123', { mode: 'cors' }), false)
    assert.equal(match(path + '?rgos_reload=123', { method: 'POST' }), false)
  }
  for (const path of ['https://other.invalid/', '/api/state', '/sw.js', '/assets/main.js', '/n/', '/n/a/b', '/cdn-cgi/access']) {
    assert.equal(match(path + '?rgos_reload=123', { cache: 'reload' }), false)
  }
})

const request = new Request(origin + '/n/abc?rgos_reload=123')
const shell = async path => {
  assert.equal(path, '/index.html')
  return new Response('offline')
}

test('reload keeps the original request and bypasses the HTTP cache without masking access checks', async () => {
  for (const status of [200, 302, 401, 403]) {
    const remote = new Response('online', { status })
    const response = await freshPage(request, assert.fail, async (actual, options) => {
      assert.equal(actual, request)
      assert.equal(options.cache, 'no-store')
      return remote
    })
    assert.equal(response, remote)
  }
})

test('offline or unavailable server falls back to the existing shell without caching a failure', async () => {
  const remote = new Response('unavailable', { status: 503 })
  const offline = async () => { throw Error('offline') }
  for (const fetchPage of [offline, async () => remote]) {
    assert.equal(await (await freshPage(request, shell, fetchPage)).text(), 'offline')
  }
  assert.equal(await freshPage(request, async () => undefined, async () => remote), remote)
  await assert.rejects(freshPage(request, async () => undefined, offline), /offline/)
})

test('a stalled reload times out and returns the offline shell', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const page = freshPage(request, shell, (_request, { signal }) => new Promise((_resolve, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason))
  }))
  t.mock.timers.tick(8000)
  assert.equal(await (await page).text(), 'offline')
})
