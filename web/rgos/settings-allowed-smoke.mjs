// Settings → Permissions: "Always allowed" and "Website sign-ins", on a branded
// build with the real approvals and kept sign-ins. No browser of the bots, no model.
//   RGOS_TEST_DIST=/path/to/branded/dist node web/rgos/settings-allowed-smoke.mjs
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
import { createSignIns } from '../../rgos/server/sign-ins.mjs'
import { checkTool } from '../../rgos/server/tools/core.mjs'
import { signInTool } from '../../rgos/server/tools/sign-in.mjs'
import { createVault } from '../../rgos/server/vault.mjs'

const dist = process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url))
const output = process.env.RGOS_TEST_OUTPUT
if (output) mkdirSync(output, { recursive: true })
const root = mkdtempSync(join(tmpdir(), 'rgos-allowed-'))
const browser = await chromium.launch({ channel: 'chrome' })
const post = checkTool({
  name: 'send_message', title: 'Send a message', description: 'Send.', effect: 'act', scope: ({ to }) => to, run: async () => ({ text: 'Sent.' }),
  input: { type: 'object', additionalProperties: false, properties: { to: { type: 'string' } }, required: ['to'] },
})

async function visit(name, { full, ...size }) {
  const directory = join(root, name)
  mkdirSync(directory)
  const key = randomBytes(32)
  const vault = createVault({ directory, key })
  const signedIn = { state: 'in', title: 'Home', url: 'https://x.example/', text: 'Hi', profile: { cookies: [], origins: [] }, landing: 'https://x.example/' }
  const listeners = new Set()
  const changed = () => listeners.forEach((fn) => fn())
  const signIns = createSignIns({ directory, key, vault, send: async (action) => (action === 'sign_in' ? signedIn : {}), onChange: changed })
  const botTools = createBotTools({ directory, tools: [post, checkTool(signInTool)], signIns, wait: 0, onChange: changed })
  const runtime = createRuntime({
    path: join(directory, 'chat.sqlite'), memoryOptions: { env: {} }, botTools, onChange: changed,
    availability: async () => ({ claude: { ready: true } }), runWithFallback: assert.fail,
  })
  const server = createApp({ runtime, vault, signIns, push: { publicKey: null }, dist, subscribe: (fn) => (listeners.add(fn), () => listeners.delete(fn)) })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const context = await browser.newContext({ ...size, serviceWorkers: 'block' })
  try {
    const { botId, threadId } = await runtime.action({ type: 'createBot', name: 'River', order: ['claude'] })
    const job = () => botTools.job({ jobId: 'job' + Math.random(), botId, threadId, ownerText: 'go' })
    async function always(tool, input) {
      await job().call(tool, input)
      botTools.decide(botTools.waiting(threadId)[0].id, 'always')
    }
    if (full) {
      for (const [label, site] of [['Demo shop', 'shop.example.com'], ['Numbers', 'a-rather-long-name-for-one-website.reports.example.org']]) {
        await vault.action({ action: 'save', kind: 'login', label, fields: { site, username: 'robin@demo.example' }, value: 'Made-Up-' + label }, () => true)
        await signIns.forTools.signIn({ site }, { botId, threadId })
      }
      await always('send_message', { to: 'Slack #orders' })
      await always('browser_sign_in', { site: 'shop.example.com' })
    }
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.goto('http://127.0.0.1:' + server.address().port + '/n/' + threadId)
    const settings = page.getByRole('dialog').first()
    async function open() {
      if (size.isMobile) {
        await page.locator('main').getByRole('button').first().tap()
        await page.getByRole('button', { name: 'You, settings' }).tap()
      } else {
        await page.getByRole('button', { name: 'You, profile menu' }).click()
        await page.getByRole('menuitem', { name: /^Settings/ }).click()
      }
      await settings.getByRole('navigation', { name: 'Settings', exact: true }).getByRole('button', { name: /^Permissions/ }).click()
      await expect(settings.getByText('Allowed models')).toBeVisible()
    }
    await open()
    const team = settings.getByRole('switch', { name: 'Bots can read each other’s chats' })
    await expect(team).toBeChecked()
    await team.click()
    await expect(team).not.toBeChecked()
    assert.equal((await runtime.snapshot()).teamReading, false)
    await team.click()
    await expect(team).toBeChecked()
    assert.equal((await runtime.snapshot()).teamReading, true)
    const list = (title) => settings.locator('[data-setting="' + title + '"]')
    if (!full) {
      await expect(list('Always allowed')).toHaveCount(0)
      await expect(list('Website sign-ins')).toHaveCount(0)
      return assert.deepEqual(errors, [])
    }
    const rules = list('Always allowed')
    const sites = list('Website sign-ins')
    await expect(rules).toContainText('River · Slack #orders')
    await expect(rules.getByRole('button')).toHaveCount(2)
    await expect(sites.getByRole('button')).toHaveCount(2)
    await sites.scrollIntoViewIfNeeded()
    if (output) await page.screenshot({ path: join(output, name + '.png') })
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
    for (const row of await settings.locator('.sa-section .rp-row').all()) assert(await row.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
    assert.doesNotMatch(await page.content(), /robin@|Made-Up/)
    // Forgetting a site takes its "always" along. The other rule stays.
    await sites.getByRole('button', { name: 'Forget the sign-in on shop.example.com, Demo shop' }).click()
    await expect(sites.getByRole('button')).toHaveCount(1)
    await expect(sites.getByRole('heading')).toBeFocused()
    await expect(rules.getByRole('button')).toHaveCount(1)
    await rules.getByRole('button', { name: 'Remove Send a message, Slack #orders, for River' }).click()
    await expect(rules).toHaveCount(0)
    assert.deepEqual(botTools.rules(botId), [])
    // A failure keeps the row and says so.
    await page.route('**/api/sign-ins', (route) => route.fulfill({ status: 400, json: { error: 'The page could not be reached. Try again.' } }))
    await sites.getByRole('button').click()
    await expect(sites.getByRole('alert')).toHaveText('The page could not be reached. Try again.')
    await page.unroute('**/api/sign-ins')
    await sites.getByRole('button').click()
    await expect(sites).toHaveCount(0)
    await expect(settings.locator('.rp-title').first()).toBeFocused()
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
    server.closeAllConnections()
    server.close()
    runtime.close()
    botTools.close()
  }
}
const mac = { viewport: { width: 1200, height: 860 }, colorScheme: 'dark' }
const phone = { viewport: { width: 390, height: 780 }, isMobile: true, hasTouch: true, colorScheme: 'light' }
try {
  for (const [name, size] of Object.entries({ mac: { ...mac, full: true }, phone: { ...phone, full: true }, empty: mac })) {
    await visit(name, size)
    console.log('ok ' + name)
  }
} finally {
  await browser.close()
  rmSync(root, { recursive: true, force: true })
}
