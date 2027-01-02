// Exercise the branded gallery, secure paste and profile against an isolated worker.
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium, webkit, expect } from '@playwright/test'
import { createApp } from '../../rgos/server/http.mjs'
import { createRuntime } from '../../rgos/server/runtime.mjs'
import { createVault } from '../../rgos/server/vault.mjs'
import { PROVIDERS, binaries } from '../../rgos/server/providers.mjs'

const directory = mkdtempSync(join(tmpdir(), 'rgos-profile-ui-'))
const vault = createVault({ directory, key: randomBytes(32) })
const runtime = createRuntime({
  path: ':memory:', memoryOptions: { env: {} },
  availability: async () => Object.fromEntries(PROVIDERS.map((id) => [id, { ready: false }])),
  runWithFallback: async () => assert.fail('Must not run a bot'),
})
const server = createApp({
  runtime, vault, push: { publicKey: null },
  subscriptions: { status: async () => ({
    canLaunch: false, providers: PROVIDERS.map((id) => ({
      id, client: binaries[id], installed: true, managed: false, enabled: false, needsModel: false, model: '',
    })),
  }) },
  computer: () => ({ configured: true, host: 'Hetzner', name: 'Example' }),
  integrations: {
    configured: true,
    action: async () => ({
      items: [{ slug: 'gmail', name: 'Gmail', status: 'connected', description: 'Mail' }], nextCursor: null,
    }),
  },
  subscribe: () => () => {},
  dist: process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url)),
})
let browser
try {
  const { threadId } = await runtime.action({ type: 'createBot', name: 'Tester', order: ['claude'] })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  const wk = process.env.RGOS_WEBKIT === '1'
  browser = await (wk ? webkit : chromium).launch({ headless: true })
  const page = await browser.newPage({ colorScheme: 'dark', serviceWorkers: 'block' })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  const screenshot = async (name) => {
    if (process.env.RGOS_SCREENSHOTS) await page.screenshot({
      path: join(process.env.RGOS_SCREENSHOTS, name + '.png'), animations: 'disabled',
    })
  }
  const secret = 'simulated-' + randomBytes(20).toString('hex')
  const sent = []
  const edits = []
  await page.route('**/*', (route) => {
    const req = route.request()
    const url = new URL(req.url())
    if (req.postData()?.includes(secret)) sent.push(url.pathname)
    if (url.pathname === '/api/owner' && req.method() === 'POST') edits.push(req.postDataJSON())
    return url.origin === origin ? route.continue() : route.abort()
  })
  page.setDefaultTimeout(5000)
  const btn = (name) => page.getByRole('button', { name, exact: true })
  for (const width of [1120, 390]) {
    await page.setViewportSize({ width, height: 844 })
    // The last round left Settings open. Loading the same address reopens it for
    // a moment, which can close the key box opened below.
    await page.goto('about:blank')
    await page.goto(origin + '/n/' + threadId)
    const field = page.getByRole('textbox', { name: 'Message', exact: true })
    await field.fill('DEMO_' + width + '_TOKEN' + '=' + secret)
    await expect(page.locator('.vb-dialog')).toBeVisible()
    await page.getByPlaceholder('Your bots can read this').fill('For testing only')
    await screenshot('vault-' + width)
    await btn('Submit').click()
    await expect(page.locator('.vb-receipt')).toBeVisible()
    await expect(field).toHaveValue('')
    if (width === 390) await btn('Conversations').click()
    await page.locator(".sb-foot [aria-label='Connect apps']:visible").first().click()
    const search = page.getByRole('searchbox', { name: 'Search apps' })
    await expect(search).toBeVisible()
    await expect(page.locator('.cg-count')).toContainText('2')
    await screenshot('gallery-' + width)
    await search.fill('Claude')
    await page.locator('.cg-section button').filter({ hasText: 'Claude' }).first().click()
    await expect(btn('Show command')).toBeVisible()
    await btn('Close dialog').click()
    if (width === 390 && !(await page.locator('.workspace.drawer-open').count())) await btn('Conversations').click()
    await page.locator('.sb-profile').click()
    if (width === 1120) await page.getByRole('menuitem', { name: 'Settings', exact: true }).click()
    await page.locator('nav:visible [data-tab=Account], .rp-rail:visible [aria-label=Account]').click()
    await btn('Edit profile').click()
    const prior = (await runtime.snapshot()).owner
    const name = width === 1120 ? 'Sample Owner' : 'Sample User'
    await page.locator('#owner-name').fill('  ' + name + '  ')
    await screenshot('profile-' + width)
    await btn('Done').click()
    await expect.poll(async () => (await runtime.snapshot()).owner?.name).toBe(name)
    assert.deepEqual(edits.at(-1), { ...(prior?.version != null && { expected: prior.version }), name })
  }
  assert.deepEqual(sent, ['/api/vault', '/api/vault'])
  assert.equal((await runtime.snapshot()).messages.length, 0)
  assert.equal((await vault.action({ action: 'list' }, () => true)).length, 2)
  assert.deepEqual(errors, [])
  console.log('PASS ' + (wk ? 'WebKit' : 'Chrome') + ' gallery, subscription, profile and secure Vault capture across desktop and phone')
} finally {
  await browser?.close()
  server.closeAllConnections()
  server.close()
  runtime.close()
  rmSync(directory, { recursive: true, force: true })
}
