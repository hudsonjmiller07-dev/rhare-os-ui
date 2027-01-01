// A new installation with no owner profile or key, serving the production
// bundle and the complete shipped Composio directory. No upstream fixtures.
import { chromium, devices, expect, webkit } from '@playwright/test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { createApp } from '../../rgos/server/http.mjs'
import { createIntegrations } from '../../rgos/server/integrations.mjs'
import { createRuntime } from '../../rgos/server/runtime.mjs'
import { PROVIDERS } from '../../rgos/server/providers.mjs'

const errors = []
const integrations = createIntegrations({
  env: {},
  fetch() {
    errors.push('Unexpected Composio request')
    throw Error('Offline catalog')
  },
})
assert.equal(integrations.configured, false)
const runtime = createRuntime({
  path: ':memory:',
  memoryOptions: { env: {} },
  availability: async () => Object.fromEntries(PROVIDERS.map((provider) => [provider, { ready: false }])),
  runWithFallback() {
    errors.push('Unexpected model request')
    throw Error('No models in this fixture')
  },
})
const server = createApp({
  runtime,
  integrations,
  subscriptions: { status: () => ({ providers: [] }) },
  push: { publicKey: null },
  subscribe: () => () => {},
  dist: process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url)),
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
const wk = process.env.RGOS_WEBKIT === '1'
let browser
try {
  browser = wk
    ? await webkit.launch({ headless: true })
    : await chromium.launch({ headless: true })
  for (const phone of [false, true]) {
    const page = await browser.newPage({
      viewport: phone ? { width: 320, height: 600 } : { width: 1280, height: 820 },
      ...(phone && wk ? { userAgent: devices['iPhone 13'].userAgent } : {}),
      isMobile: phone,
      hasTouch: phone,
      serviceWorkers: 'block',
    })
    page.setDefaultTimeout(7000)
    page.on('pageerror', (error) => errors.push(error.message))
    const posts = []
    await page.context().route('**/*', (route) => {
      const request = route.request()
      const url = new URL(request.url())
      if (url.origin !== origin) {
        errors.push('External request from catalog')
        return route.abort()
      }
      // Drafts are kept by default. Their key request carries no content.
      if (url.pathname === '/api/draft-recovery') {
        assert.equal(request.postData(), '{"action":"unlock"}')
        return route.continue()
      }
      if (request.method() === 'POST') {
        if (url.pathname !== '/api/integrations' || request.postDataJSON().action !== 'catalog') {
          errors.push('Unexpected account operation')
          return route.abort()
        }
        posts.push(request.postDataJSON())
      }
      return route.continue()
    })
    await page.goto(origin + '/?connect=integrations')
    const dialog = page.getByRole('dialog')
    const button = (name) => dialog.getByRole('button', { name, exact: typeof name === 'string' })
    const search = dialog.getByRole('searchbox', { name: 'Search Composio' })
    const rows = dialog.locator('button.ca-row')
    const tap = (locator) => (phone ? locator.tap() : locator.click())
    const find = async (value) => {
      await search.fill(value)
      await tap(button('Search'))
    }
    const capture = async (label) => {
      const overflow = await dialog
        .locator('.ca-scroll,.ca-row,.ca-heading')
        .evaluateAll((nodes) =>
          nodes.filter((el) => el.scrollWidth > el.clientWidth + 1).map((el) => el.className),
        )
      assert.deepEqual(overflow, [], label)
      if (process.env.RGOS_SCREENSHOTS)
        await page.screenshot({
          path: process.env.RGOS_SCREENSHOTS + '/catalog-' + (phone ? 'phone-' : 'desktop-') + label + '.png',
          animations: 'disabled',
        })
    }
    await expect(dialog.getByRole('heading', { name: 'Composio apps', exact: true })).toBeVisible()
    await expect(rows).toHaveCount(40)
    await expect(dialog).toContainText(/2[,.\s]?623/)
    await expect(button('All apps')).toBeVisible()
    await expect(button('Connected')).toBeVisible()
    await expect(dialog.locator('input:not([type=search])')).toHaveCount(0)
    await expect(dialog).not.toContainText(/Signed in|One private account verified/)
    await capture('all')
    await tap(button('Show more apps'))
    await expect(rows).toHaveCount(80)
    await find('Google')
    await expect(rows).toHaveCount(40)
    await tap(button('Show more apps'))
    await expect(rows).toHaveCount(45)
    await expect(button('Show more apps')).toHaveCount(0)
    assert.ok(posts.some((data) => data.search === 'Google' && data.cursor?.startsWith('catalog:')))
    await find('3GPP Scout')
    await expect(rows).toHaveCount(1)
    await expect(button(/^3GPP Scout MCP/)).toBeVisible()
    await find('YouTube')
    await expect(rows).toHaveCount(4)
    await expect(button(/^YouTube Analytics/)).toBeVisible()
    await expect(rows.first()).toContainText('YouTube')
    await capture('youtube')
    const before = posts.length
    await tap(rows.first())
    await expect(dialog).toContainText('Keychain')
    await expect(dialog.locator('input,textarea')).toHaveCount(0)
    await expect(button('Create sign-in link')).toHaveCount(0)
    const docs = dialog.locator('a[href^="https://docs.composio.dev/"]')
    await expect(docs.first()).toBeVisible()
    await expect(docs.first()).toHaveAttribute('rel', /noreferrer/)
    await capture('setup')
    assert.equal(posts.length, before)
    await tap(button('Composio apps'))
    await expect(search).toHaveValue('YouTube')
    await expect(rows).toHaveCount(4)
    await tap(button('Connected'))
    await expect(dialog).toContainText('Composio is not configured')
    await expect(rows).toHaveCount(0)
    await expect(dialog.locator('input:not([type=search])')).toHaveCount(0)
    await tap(button('All apps'))
    await expect(rows).toHaveCount(4)
    await find('fixture-missing-127986')
    await expect(dialog).toContainText('No matching apps')
    await tap(button('Show all apps'))
    await expect(rows).toHaveCount(40)
    await page.context().close()
  }
  assert.deepEqual(errors, [])
  assert.deepEqual((await runtime.snapshot()).messages, [])
  console.log(
    'PASS  Public Composio directory on desktop and 320px. Complete offline catalog, paging, search, account-free setup and no requests to external services.',
  )
} finally {
  await browser?.close()
  server.closeAllConnections()
  server.close()
  runtime.close()
}
