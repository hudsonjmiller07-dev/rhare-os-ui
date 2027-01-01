// Settings → Connections → Other services, on a branded build with a real
// Vault. No service is called: only its address is looked up, by a made-up name.
//   RGOS_TEST_DIST=/path/to/branded/dist node web/rgos/settings-connections-smoke.mjs
// RGOS_TEST_OUTPUT=/folder keeps pictures.
import { chromium, expect } from '@playwright/test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createBotTools } from '../../rgos/server/bot-tools.mjs'
import { createApp } from '../../rgos/server/http.mjs'
import { createRuntime } from '../../rgos/server/runtime.mjs'
import { loadTools } from '../../rgos/server/tools/core.mjs'
import { createVault } from '../../rgos/server/vault.mjs'

const dist = process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url))
const output = process.env.RGOS_TEST_OUTPUT
if (output) mkdirSync(output, { recursive: true })
const root = mkdtempSync(join(tmpdir(), 'rgos-services-'))
const browser = await chromium.launch({ channel: 'chrome' })
const { tools } = await loadTools()
const token = 'Made-Up-Token-123456'

async function visit(name, size) {
  const directory = join(root, name)
  mkdirSync(directory)
  const vault = createVault({ directory, key: randomBytes(32), mcpTransport: { resolve: async () => ['93.184.216.34'], connect: assert.fail } })
  const botTools = createBotTools({ directory, tools, apps: { connections: vault.connections }, ready: { apps: () => false } })
  const runtime = createRuntime({
    path: join(directory, 'chat.sqlite'), memoryOptions: { env: {} }, botTools,
    availability: async () => ({ claude: { ready: true } }), runWithFallback: assert.fail,
  })
  const server = createApp({ runtime, vault, push: { publicKey: null }, dist, subscribe: () => () => {} })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const context = await browser.newContext({ ...size, serviceWorkers: 'block' })
  try {
    const { threadId } = await runtime.action({ type: 'createBot', name: 'River', order: ['claude'] })
    const offered = () => botTools.names({}).includes('use_connection')
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.goto('http://127.0.0.1:' + server.address().port + '/n/' + threadId)
    const settings = page.getByRole('dialog').first()
    if (size.isMobile) {
      await page.locator('main').getByRole('button').first().tap()
      await page.getByRole('button', { name: 'You, settings' }).tap()
    } else {
      await page.getByRole('button', { name: 'You, profile menu' }).click()
      await page.getByRole('menuitem', { name: /^Settings/ }).click()
    }
    await settings.getByRole('navigation', { name: 'Settings', exact: true }).getByRole('button', { name: /^Connections/ }).click()
    const list = settings.locator('[data-setting="Other services"]')
    await list.scrollIntoViewIfNeeded()
    const add = async (label, address, secret) => {
      await list.getByRole('button', { name: 'Add', exact: true }).click()
      if (!size.isMobile) await expect(list.getByLabel('Name')).toBeFocused()
      await list.getByLabel('Name').fill(label)
      await list.getByLabel('Address').fill(address)
      await list.getByLabel('Access token (optional)').fill(secret)
      if (output) await page.screenshot({ path: join(output, name + '-form.png') })
      await list.getByRole('button', { name: 'Save' }).click()
    }
    assert.equal(offered(), false)
    // A bad address keeps the form and what was typed, but never the token.
    await add('Orders', 'https://localhost/mcp', token)
    await expect(list.getByRole('alert')).toContainText('public HTTPS address')
    await expect(list.getByLabel('Name')).toHaveValue('Orders')
    await expect(list.getByLabel('Access token (optional)')).toHaveValue('')
    await list.getByRole('button', { name: 'Cancel' }).click()
    await add('Orders', 'https://a-rather-long-name-for-one-service.reports.example.org/mcp', token)
    await expect(list.getByRole('status')).toHaveText('Saved. Ask a bot what it can do there.')
    await expect(list.getByRole('heading')).toBeFocused()
    assert.equal(offered(), true)
    await list.scrollIntoViewIfNeeded()
    if (output) await page.screenshot({ path: join(output, name + '.png') })
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
    for (const row of await list.locator('.rp-row').all()) assert(await row.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
    // It is still there after a reload, and the token is nowhere on the page.
    assert.equal((await page.content()).includes(token), false)
    assert.equal(JSON.stringify(await vault.action({ action: 'connections', op: 'list' }, () => true)).includes(token), false)
    await list.getByRole('button', { name: 'Remove Orders' }).click()
    await list.getByRole('button', { name: 'Keep' }).click()
    assert.equal(offered(), true)
    await list.getByRole('button', { name: 'Remove Orders' }).click()
    await list.getByRole('button', { name: 'Remove now, Orders' }).click()
    await expect(list.getByRole('status')).toHaveText('Orders is removed.')
    assert.equal(offered(), false)
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
    server.closeAllConnections()
    server.close()
    runtime.close()
    botTools.close()
  }
}
try {
  for (const [name, size] of Object.entries({
    mac: { viewport: { width: 1200, height: 860 }, colorScheme: 'dark' },
    phone: { viewport: { width: 390, height: 780 }, isMobile: true, hasTouch: true, colorScheme: 'light' },
  })) {
    await visit(name, size)
    console.log('ok ' + name)
  }
} finally {
  await browser.close()
  rmSync(root, { recursive: true, force: true })
}
