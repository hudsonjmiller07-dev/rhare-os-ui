// The private browser talks to the actual RGOS adapter. All provider responses
// are deterministic and the browser is blocked from making external requests.
import { chromium, devices, expect, webkit } from '@playwright/test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { createApp } from '../../rgos/server/http.mjs'
import { createIntegrations } from '../../rgos/server/integrations.mjs'
import { accountPage, accountsUrl } from '../../rgos/server/composio.fixture.mjs'
import { createRuntime } from '../../rgos/server/runtime.mjs'
import { PROVIDERS } from '../../rgos/server/providers.mjs'

const calls = []
const owner = 'test-owner-private'
const key = 'fixture-only-key'
const host = 'https://backend.composio.dev'
const auth = 'https://connect.composio.dev/link/ln_offline'
let linked
let busy = false
let accountState = 'ok'
const checked = []
const account = (status) => ({ id: 'ca_private', user_id: owner, status, token: 'hidden-provider-value' })
function app(slug, name, extra) {
  return {
    slug,
    name,
    meta: { description: 'Details for ' + name },
    composio_managed_auth_schemes: ['OAUTH2'],
    ...extra,
  }
}
const configured = createIntegrations({
  env: { COMPOSIO_API_KEY: key, RGOS_COMPOSIO_USER_ID: owner },
  async fetch(url, options) {
    const { origin, pathname, searchParams } = new URL(url)
    assert.equal(origin, host)
    assert.equal(options.headers['x-api-key'], key)
    assert.equal(options.redirect, 'error')
    calls.push(pathname)
    if (url.startsWith(accountsUrl)) {
      const slug = searchParams.get('toolkit_slugs')
      checked.push(slug)
      const page = accountPage(url, options, owner, slug, 'ca_private', accountState === 'multiple')
      if (accountState === 'disabled') page.items[0].auth_config.is_disabled = true
      if (accountState === 'missing') page.items = []
      if (accountState === 'mismatch') page.items[0].id = 'ca_other'
      if (accountState === 'busy') return new Response('hidden-upstream-error', { status: 429 })
      return Response.json(page)
    }
    if (pathname.endsWith('/session')) {
      assert.equal(JSON.parse(options.body).user_id, owner)
      assert.equal(JSON.parse(options.body).proxy_execute.enable, false)
      return Response.json({ session_id: 'trs_offline', config: { user_id: owner } })
    }
    if (pathname.endsWith('/link')) {
      assert.equal(JSON.parse(options.body).toolkit, 'gmail')
      linked = 'INITIATED'
      return Response.json({ redirect_url: auth })
    }
    assert(pathname.endsWith('/toolkits'))
    if (busy) return new Response('', { status: 429 })
    const query = searchParams.get('search')?.toLowerCase()
    const slug = searchParams.get('toolkits')
    const onlyActive = searchParams.get('is_connected') === 'true'
    const items = [
      app('gmail', 'Gmail', { connected_account: linked && account(linked) }),
      app('googlecalendar', 'Google Calendar', { connected_account: account('ACTIVE') }),
      app('googlesheets', 'Google Sheets', { connected_account: account('EXPIRED') }),
      app('googledrive', 'Google Drive', { connected_account: account('INITIATED') }),
      app('noauth', 'Public API', { is_no_auth: true }),
      app('custom', 'Custom app', { enabled: false }),
      app('googledocs', 'Google Docs'),
      app('slack', 'Slack', { connected_account: account('ACTIVE') }),
      app('notion', 'Notion'),
      app('github', 'GitHub'),
    ].filter(
      (item) =>
        (!slug || item.slug === slug) &&
        (!query || item.name.toLowerCase().includes(query)) &&
        (!onlyActive || item.connected_account?.status === 'ACTIVE'),
    )
    if (searchParams.get('cursor') === 'page2') return Response.json({ items: items.slice(5) })
    if (items.length > 6) return Response.json({ items: items.slice(0, 6), next_cursor: 'page2' })
    return Response.json({ items })
  },
})
const runtime = createRuntime({
  path: ':memory:',
  memoryOptions: { env: {} },
  availability: async () => Object.fromEntries(PROVIDERS.map((id) => [id, { ready: false }])),
  runWithFallback: () => assert.fail('Connecting apps must never run a model'),
})
const integrations = { ...configured, configured: false }
let setupRequests = 0
const server = createApp({
  openComposio: () => {
    setupRequests++
  },
  runtime,
  integrations,
  subscriptions: { status: () => ({ providers: [] }) },
  push: { publicKey: null },
  subscribe: () => () => {},
  dist: process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url)),
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const url = 'http://127.0.0.1:' + server.address().port
let browser
try {
  const useWebKit = process.env.RGOS_WEBKIT === '1'
  browser = useWebKit
    ? await webkit.launch({ headless: true })
    : await chromium.launch({ headless: true })
  const errors = []
  async function openPage() {
    const page = await browser.newPage({
      ...(useWebKit ? { userAgent: devices['iPhone 13'].userAgent } : {}),
      viewport: { width: 375, height: 720 },
      isMobile: true,
      hasTouch: true,
      serviceWorkers: 'block',
    })
    page.setDefaultTimeout(6500)
    page.on('pageerror', (e) => errors.push(e.message))
    await page.context().route('**/*', (route) => {
      if (new URL(route.request().url()).origin === url) return route.continue()
      errors.push('Unexpected external browser request')
      return route.abort()
    })
    return page
  }
  const page = await openPage()
  // Simulate an older app snapshot during native Keychain restart. The
  // directory must use the new worker token before the live feed catches up.
  let staleSnapshots = 0
  await page.route(/\/api\/state(?:\?|$)/, async (route) => {
    const response = await route.fetch()
    staleSnapshots++
    await route.fulfill({ response, json: { ...(await response.json()), csrf: 'previous-worker-token' } })
  })
  const dialog = page.getByRole('dialog', { name: 'Connect apps' })
  const button = (name) => dialog.getByRole('button', { name, exact: typeof name === 'string' })
  const search = dialog.getByRole('searchbox', { name: 'Search Composio' })
  const capture = async (name) => {
    assert(await dialog.locator('.ca-scroll').evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
    if (process.env.RGOS_SCREENSHOTS)
      await page.screenshot({
        animations: 'disabled',
        path: process.env.RGOS_SCREENSHOTS + '/apps-' + name + '.png',
      })
  }
  await page.goto(url + '/?connect=apps')
  await button(/Apps via Composio/).tap()
  await expect(search).toBeVisible()
  await expect(dialog.locator('input[type="password"]')).toHaveCount(0)
  await expect(button(/^Gmail/)).toBeVisible()
  assert.equal(setupRequests, 0)
  await button('Set up Composio').click()
  await expect(dialog.getByText(/Finish in the Mac window/)).toBeVisible()
  assert.equal(setupRequests, 1)
  assert.ok(staleSnapshots > 0)
  await capture('setup')
  assert.deepEqual(calls, [])
  integrations.configured = true
  await button('Check again').tap()
  await expect(button(/^Gmail/)).toBeVisible()
  await expect(button(/^Gmail/)).toContainText('Read excerpts and save drafts')
  await expect(button(/^Custom app/)).toContainText('Sign-in only')
  await expect(button(/^Public API/)).toContainText('No chat tools')
  await expect(button(/^Google Calendar/)).toContainText('Read excerpts')
  await expect(button(/Google Calendar Signed in/)).toBeVisible()
  await expect(button(/Google Sheets Sign in again/)).toBeVisible()
  await expect(button(/Google Drive Pending/)).toBeVisible()
  await capture('directory')
  await button('Show more apps').tap()
  await expect(button(/^Google Docs/)).toBeVisible()
  await expect(button(/^Custom app/)).toHaveCount(1)
  for (const source of [/^Slack/, /^Notion/, /^GitHub/]) {
    const before = calls.length
    await button(source).tap()
    await expect(dialog).toContainText('Use Add from apps in chat')
    await button('Composio apps').tap()
    assert.equal(calls.length, before)
  }
  for (const title of [/^Custom app/, /^Public API/]) {
    await button(title).tap()
    await expect(button('Create sign-in link')).toHaveCount(0)
    await button('Composio apps').tap()
  }
  const before = calls.length
  await search.fill('Gmail')
  assert.equal(calls.length, before)
  await search.press('Enter')
  await expect(button(/^Google Calendar/)).toHaveCount(0)
  await button(/^Gmail/).tap()
  await expect(dialog).toContainText('Create Gmail draft')
  assert(!calls.some((p) => p.endsWith('/link')))
  await button('Create sign-in link').tap()
  const link = dialog.getByRole('link', { name: 'Open sign-in' })
  await expect(link).toHaveAttribute('href', auth)
  await expect(link).toHaveAttribute('rel', /noreferrer/)
  await capture('sign-in')
  await button('Check connection').tap()
  await expect(dialog.getByRole('status')).toHaveText('Checked · Pending')
  linked = 'ACTIVE'
  assert.deepEqual(checked, [])
  const state = dialog.getByRole('status')
  await page.setViewportSize({ width: 320, height: 640 })
  for (const [result, title] of [
    ['multiple', 'Multiple accounts found'],
    ['disabled', 'Connection disabled'],
    ['missing', 'No active private account'],
    ['mismatch', 'Account could not be verified'],
    ['ok', 'One private account verified'],
    ['busy', 'Connection not confirmed'],
    ['ok', 'One private account verified'],
  ]) {
    accountState = result
    const before = checked.length
    await button('Check connection').tap()
    await expect(state).toHaveText(title)
    assert.deepEqual(checked.slice(before), ['gmail'])
    assert.doesNotMatch(
      await dialog.textContent(),
      /ca_private|ca_other|private-fixture|hidden-upstream-error/,
    )
    await expect(button('Create sign-in link')).toHaveCount(0)
    if (result === 'multiple') await expect(dialog).toContainText('Keep one active private account')
    if (result === 'busy') await expect(dialog.getByRole('alert')).toContainText('Composio is busy')
    if (result === 'ok') await expect(dialog).toContainText('Access to individual items')
    await capture('account-' + result)
  }
  await expect(link).toHaveCount(0)
  await expect(button('Create sign-in link')).toHaveCount(0)
  assert.equal(calls.filter((p) => p.endsWith('/link')).length, 1)
  await button('Composio apps').tap()
  await expect(button(/Gmail Signed in/)).toBeVisible()
  const beforeReopen = calls.length
  await button(/^Gmail/).tap()
  await expect(state).toHaveText('Signed in')
  await expect(dialog).toContainText('without opening your content')
  assert.equal(calls.length, beforeReopen)
  await button('Composio apps').tap()
  await search.fill('Unlisted')
  await button('Search').click()
  await button('Show all apps').click()
  await button('Connected').click()
  await expect(dialog.locator('.ca-row')).toHaveCount(3)
  busy = true
  await button('Refresh apps').click()
  await expect(dialog.getByRole('alert')).toContainText('Composio is busy')
  busy = false
  await button('Retry').click()
  await expect(button(/Gmail Signed in/)).toBeVisible()
  await page.setViewportSize({ width: 1280, height: 800 })
  await capture('connected')
  await button('Connect apps').click()
  const count = calls.length
  await dialog.getByRole('searchbox', { name: 'Search apps' }).fill('Google Docs')
  await button(/^Google Docs/).click()
  await expect(button('Check connection')).toBeVisible()
  await button('Composio apps').click()
  await expect(button('Directory')).toHaveAttribute('aria-pressed', 'true')
  await expect(search).toHaveValue('Google Docs')
  await expect(button(/^Google Docs/)).toBeVisible()
  await button('Refresh apps').click()
  await expect(button('Refresh apps')).toBeEnabled()
  await expect(button('Directory')).toHaveAttribute('aria-pressed', 'true')
  await expect(button(/^Google Docs/)).toBeVisible()
  await search.fill('local-only-fixture')
  await button('Search').click()
  await button('Show all apps').click()
  await expect(dialog.locator('.ca-row')).toHaveCount(40)
  await expect(button('Directory')).toHaveAttribute('aria-pressed', 'true')
  await button('Connect apps').click()
  assert.equal(calls.length, count)
  await button(/Search Composio for/).click()
  await expect(button(/^Google Docs/)).toBeVisible()
  await expect(dialog.locator('.ca-row')).toHaveCount(1)
  assert.doesNotMatch(
    await page.content(),
    /hidden-provider-value|test-owner-private|fixture-only-key|ln_offline/,
  )
  // Use a cold context so an already cached WebKit module cannot mask a
  // missing chunk. The connection panel must remain recoverable on reload.
  await page.close()
  const cold = await openPage()
  const chunk = /\/assets\/connections-[^/]+\.js$/
  await cold.route(chunk, (route) => route.abort())
  await cold.goto(url + '/?connect=apps')
  await cold.getByRole('button', { name: 'Reload RGOS' }).waitFor()
  await cold.unroute(chunk)
  await cold.getByRole('button', { name: 'Close', exact: true }).click()
  await cold.getByRole('button', { name: 'Connect apps', exact: true }).click()
  await cold.getByRole('button', { name: 'Reload RGOS' }).click()
  await cold.getByRole('button', { name: 'Connect apps', exact: true }).click()
  await expect(cold.getByRole('button', { name: /Apps via Composio/ })).toBeVisible()
  assert.deepEqual(errors, [])
  assert.equal(calls.filter((path) => path.endsWith('/session')).length, 1)
  assert.ok(!calls.some((path) => path.endsWith('/proxy_execute')))
  console.log(
    'PASS: Composio setup, explicit search, pagination, private sign-in link, pending and connected states, inactive accounts, filtering and retry.',
  )
} finally {
  await browser?.close()
  server.closeAllConnections()
  server.close()
  runtime.close()
}
