// Branded production bundle, real local Vault and worker. All app and sign-in
// requests are simulated. No model, service, installed profile or account.
import { chromium, expect } from '@playwright/test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { workspaceApps } from '../../rgos/server/composio-project.mjs'
import { newProject, projectFetch } from '../../rgos/server/composio.fixture.mjs'
import { createApp } from '../../rgos/server/http.mjs'
import { createRuntime } from '../../rgos/server/runtime.mjs'
import { createVault } from '../../rgos/server/vault.mjs'
import { PROVIDERS } from '../../rgos/server/providers.mjs'

const pictures = process.env.RGOS_SCREENSHOTS
if (pictures) mkdirSync(pictures, { recursive: true })
const browser = await chromium.launch({ headless: true })
async function run(size, width, height) {
  const phone = size === 'phone'
  const directory = mkdtempSync(join(tmpdir(), 'app-gallery-'))
  const vault = createVault({ directory, key: randomBytes(32) })
  const state = newProject()
  state.key = 'example-' + randomBytes(16).toString('hex')
  const fake = projectFetch(() => state)
  const problems = []
  const launched = []
  const reads = []
  const pasted = []
  let denied = false
  const integrations = workspaceApps({
    vault, env: {},
    async fetcher(url, init) {
      const body = init.body && JSON.parse(init.body)
      if (body?.connected_accounts)
        return Response.json({ session_id: 'trs_demo', config: body })
      if (url.endsWith('/proxy_execute')) {
        reads.push(body)
        return Response.json({ status: denied ? 403 : 200, result_type: 'completed',
          data: { files: [{ id: 'only', name: 'private-fixture-title' }] } })
      }
      return fake(url, init)
    },
  })
  const runtime = createRuntime({
    path: ':memory:', memoryOptions: { env: {} },
    availability: async () => Object.fromEntries(PROVIDERS.map(id => [id, { ready: false }])),
    runWithFallback: async () => assert.fail('Unexpected model call'),
  })
  const server = createApp({
    runtime, vault, integrations, subscribe: () => () => {}, push: { publicKey: null },
    subscriptions: { status: async () => ({ providers: [] }) },
    computer: () => ({ configured: false }),
    dist: process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url)),
  })
  const context = await browser.newContext({
    viewport: { width, height }, hasTouch: phone, isMobile: phone,
    reducedMotion: 'reduce', serviceWorkers: 'block', colorScheme: size === 'compact' ? 'light' : 'dark',
  })
  try {
    const { threadId } = await runtime.action({ type: 'createBot', name: 'Atlas', order: ['claude'] })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const origin = 'http://127.0.0.1:' + server.address().port
    await context.route('**/*', route => {
      const req = route.request()
      const url = new URL(req.url())
      if (req.postData()?.includes(state.key)) pasted.push(url.pathname)
      if (url.origin === origin) return route.continue()
      if (url.origin === 'https://connect.composio.dev' && url.pathname === '/link/lt_1') {
        launched.push(url.pathname)
        return route.fulfill({ contentType: 'text/html', body: '<title>Offline sign-in</title>' })
      }
      problems.push('Unexpected network request')
      return route.abort()
    })
    const page = await context.newPage()
    page.on('pageerror', e => problems.push(e.message))
    page.setDefaultTimeout(7000)
    if (size === 'mac-wrapper') await page.addInitScript(() => {
      document.addEventListener('DOMContentLoaded', () => document.documentElement.setAttribute('data-mac', ''))
    })
    await page.goto(origin + '/n/' + threadId)
    const btn = name => page.getByRole('button', { name, exact: true })
    const dialog = page.getByRole('dialog')
    const tap = locator => phone ? locator.tap() : locator.click()
    const shot = async name => {
      await page.evaluate(() => document.fonts.ready)
      const overflow = await dialog.locator('.cg-list,.cg-row,.ca-box,.ca-scroll,.ca-test').evaluateAll(
        rows => rows.filter(row => row.scrollWidth > row.clientWidth + 1).map(row => row.className))
      assert.deepEqual(overflow, [], size + ' ' + name)
      if (pictures) await page.screenshot({ animations: 'disabled', path: join(pictures, size + '-' + name + '.png') })
    }
    if (phone) await tap(btn('Conversations'))
    if (size === 'compact') {
      await tap(btn('Toggle compact sidebar'))
      await expect(btn('Toggle compact sidebar')).toHaveAttribute('aria-pressed', 'true')
    }
    if (size === 'mac-wrapper') await expect(page.locator('html')).toHaveAttribute('data-mac', '')
    await tap(btn('Connect apps').first())
    await expect(btn('Add your connection key')).toBeVisible()
    await shot('1-setup')
    await tap(btn('Set up Google Drive').first())
    await expect(dialog.getByRole('heading', { name: 'Google Drive' })).toBeVisible()
    await expect(btn('Add your connection key')).toBeVisible()
    await tap(dialog.getByRole('button', { name: 'Connect apps', exact: true }))
    await tap(btn('Add your connection key'))
    const input = page.getByLabel('Composio project key', { exact: true })
    await expect(input).toHaveAttribute('type', 'password')
    await expect(dialog).toContainText('COMPOSIO_API_KEY')
    await expect(btn('Save to Vault')).toBeDisabled()
    await shot('2-vault')
    await input.fill('invalid pasted text')
    await tap(dialog.getByRole('checkbox'))
    await tap(btn('Save to Vault'))
    await expect(dialog.getByRole('alert')).toBeVisible()
    await expect(input).toHaveValue('')
    assert.equal(integrations.configured, false)
    await input.fill(state.key)
    assert.ok(!(await dialog.innerText()).includes(state.key))
    assert.equal(state.calls.length, 0)
    await tap(btn('Save to Vault'))
    await expect(btn('Connect Google Drive').first()).toBeVisible()
    await expect(dialog).toContainText('through Composio')
    await shot('3-gallery')
    const search = page.getByRole('searchbox', { name: 'Search apps' })
    await search.fill('Drive')
    if (size === 'compact') await page.evaluate(() => { window.open = () => null })
    await tap(btn('Connect Google Drive').first())
    await expect(dialog).toContainText('Waiting for sign-in')
    assert.deepEqual(state.calls.filter(row => row.path.endsWith('/link')).map(row => row.body), [{ toolkit: 'googledrive' }])
    if (size === 'compact') {
      assert.equal(launched.length, 0)
      await tap(dialog.getByRole('link', { name: 'Open sign-in' }))
    }
    await expect.poll(() => launched.length).toBe(1)
    assert.equal(reads.length, 0)
    state.accounts[0].status = 'ACTIVE'
    await page.bringToFront()
    await page.evaluate(() => dispatchEvent(new Event('focus')))
    await expect(dialog.locator('.ca-ready').first()).toHaveText('Connected')
    await expect(dialog).toContainText('All bots with app tools')
    assert.equal(reads.length, 0)
    await tap(btn('Test'))
    await expect(dialog.locator('.ca-test [role=status]')).toBeVisible()
    assert.equal(reads.length, 1)
    assert.equal(reads[0].method, 'GET')
    assert.equal(new URL(reads[0].endpoint).searchParams.get('pageSize'), '1')
    await expect(dialog).not.toContainText('private-fixture-title')
    await shot('4-tested')
    denied = true
    await tap(btn('Test'))
    await expect(dialog.getByRole('alert')).toBeVisible()
    await expect(dialog.locator('.ca-test [role=status]')).toHaveCount(0)
    await tap(dialog.getByRole('button', { name: 'Connect apps', exact: true }))
    await expect(btn('Manage Google Drive').first()).toBeVisible()
    await tap(btn('Manage Google Drive').first())
    await expect(btn('Test')).toBeVisible()
    assert.equal(reads.length, 2)
    if (size === 'desktop') {
      const back = dialog.getByRole('button', { name: 'Connect apps', exact: true })
      denied = false
      state.accounts.push({ ...state.accounts[0], id: 'ca_second', user_id: 'other' })
      await tap(btn('Check connection'))
      await expect(dialog).toContainText('Choose the account')
      await tap(btn('Test'))
      await expect(btn('Test')).toBeDisabled()
      assert.equal(reads.length, 2)
      await dialog.getByRole('combobox').selectOption({ index: 2 })
      await tap(btn('Test'))
      await expect(dialog.locator('.ca-test [role=status]')).toContainText('Test passed.')
      assert.equal(reads.length, 3)
      await tap(back)
      state.apps.slack = { managed: false }
      await search.fill('Slack')
      await tap(btn('Connect Slack').first())
      await expect(dialog).toContainText('Managed sign-in is unavailable')
      assert.equal(launched.length, 1)
      await tap(back)
      state.accounts.push({ ...state.accounts[0], id: 'ca_noread', toolkit: { slug: 'recallai' } })
      await tap(btn('Close dialog'))
      await tap(btn('Connect apps').first())
      await search.fill('Recall.ai')
      await tap(btn('Manage Recall.ai').first())
      await expect(dialog).toContainText('No safe read test')
      await expect(btn('Test')).toHaveCount(0)
      assert.equal(reads.length, 3)
    }
    assert.deepEqual(pasted, ['/api/vault/import'])
    const storage = await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]))
    assert.ok(!storage.includes(state.key) && !storage.includes('/link/lt_'))
    assert.deepEqual(problems, [])
    console.log('PASS', size, 'Vault, sign-in, automatic return, read, refused read, Manage')
  } finally {
    await context.close()
    server.closeAllConnections()
    server.close()
    runtime.close()
    rmSync(directory, { recursive: true, force: true })
  }
}
try {
  for (const setup of [['desktop', 1360, 900], ['compact', 840, 730], ['mac-wrapper', 1100, 780], ['phone', 375, 812]])
    await run(...setup)
} finally {
  await browser.close()
}
