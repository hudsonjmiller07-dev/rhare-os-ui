// Production UI, fake subscriptions, synthetic local files and one private
// in-memory worker. No account, provider, upload or OS sharing interface.
import { chromium, expect, webkit } from '@playwright/test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createApp } from '../../rgos/server/http.mjs'
import { createRuntime } from '../../rgos/server/runtime.mjs'
import { PROVIDERS } from '../../rgos/server/providers.mjs'

const errors = []
const listeners = new Set()
const writes = []
const runtime = createRuntime({
  path: ':memory:',
  memoryOptions: { env: {} },
  availability: async () => Object.fromEntries(PROVIDERS.map((id) => [id, { ready: false }])),
  runWithFallback: async () => {
    errors.push('Unexpected provider call')
    throw Error()
  },
  onChange: () => listeners.forEach((listener) => listener()),
})
const server = createApp({
  runtime,
  push: { publicKey: null },
  subscribe(listener) {
    listeners.add(listener)
    return () => listeners.delete(listener)
  },
  dist: process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url)),
})
const wk = process.env.RGOS_WEBKIT === '1'
const button = (root, name) => root.getByRole('button', { name, exact: true })
const dialog = (root, name) => root.getByRole('dialog', { name, exact: true })
const box = (root, name) => root.getByRole('checkbox', { name })
const field = (root, name) => root.getByRole('textbox', { name, exact: true })
let browser
try {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  browser = wk ? await webkit.launch({ headless: true }) : await chromium.launch({ headless: true })
  for (const mobile of [false, true]) {
    const suffix = mobile ? 'narrow' : 'desktop'
    const name = mobile ? 'Mira' : 'Nora'
    const roleTitle = 'Story editor'
    const instructions =
      'Check the final argument.\nUse <img src="https://example.invalid/private"> as plain text.'
    const order = ['gemini', 'claude']
    const avatar = mobile
      ? { shape: 'Arch', color: '#763ded' }
      : { shape: 'Circle', color: '#14baa5', icon: 'BotCloud' }
    const seed = await runtime.action({
      type: 'createBot',
      name,
      roleTitle,
      roleShared: true,
      expectedRoleTitle: '',
      instructions,
      order,
      appearance: {
        confirmed: true,
        version: null,
        ...avatar,
        ...(mobile && { pixels: Buffer.alloc(96 * 96 * 3, 85).toString('base64') }),
      },
    })
    const before = await runtime.snapshot()
    const count = writes.length
    const context = await browser.newContext({
      viewport: mobile ? { width: 320, height: 620 } : { width: 1360, height: 860 },
      isMobile: mobile,
      hasTouch: mobile,
      reducedMotion: 'reduce',
      serviceWorkers: 'block',
      acceptDownloads: true,
    })
    context.setDefaultTimeout(7500)
    context.on('weberror', (event) => errors.push(event.error().message))
    await context.route('**/*', (route) => {
      const request = route.request(),
        url = new URL(request.url())
      if (url.origin === origin && request.method() === 'GET') return route.continue()
      if (url.origin === origin && url.pathname === '/api/action' && request.method() === 'POST') {
        writes.push(request.postDataJSON())
        return route.continue()
      }
      // Drafts are kept by default. Their key request carries no content.
      if (url.origin === origin && url.pathname === '/api/draft-recovery') {
        assert.equal(request.postData(), '{"action":"unlock"}')
        return route.continue()
      }
      errors.push('Unexpected request')
      return route.abort()
    })
    const page = await context.newPage()
    const press = (locator) => (mobile ? locator.tap() : locator.click())
    const close = (panel) => press(button(panel, 'Close'))
    const edit = dialog(page, 'Bot settings'),
      outgoing = dialog(page, 'Export template')
    const create = dialog(page, 'New bot'),
      incoming = dialog(page, 'Import template')
    const photo = page.locator('.who-avatar')
    const check = async (panel, label) => {
      await page.evaluate(() => document.fonts.ready)
      assert(
        await panel.evaluate((el) =>
          [el, ...el.querySelectorAll('.rp-body,.bt-preview,.bt-review,.bt-file,.bt-instructions,pre')].every(
            (node) =>
              node.scrollWidth <= node.clientWidth + 1 &&
              node.getBoundingClientRect().right <= innerWidth + 1,
          ),
        ),
        label + ' overflows',
      )
      if (process.env.RGOS_SCREENSHOTS)
        await page.screenshot({
          path: join(
            process.env.RGOS_SCREENSHOTS,
            'template-' + label + '-' + suffix + (wk ? '-wk' : '') + '.png',
          ),
          animations: 'disabled',
        })
    }
    const exportFile = async () => {
      const waiting = page.waitForEvent('download')
      await press(button(outgoing, 'Download template'))
      const download = await waiting
      assert.equal(download.suggestedFilename(), 'rgos-bot.json')
      const bytes = await readFile(await download.path())
      await expect(outgoing).toHaveCount(0)
      return JSON.parse(bytes.toString())
    }
    const select = async (record) => {
      const buffer = Buffer.isBuffer(record) ? record : Buffer.from(JSON.stringify(record))
      await incoming
        .locator('input[type=file]')
        .setInputFiles({ name: 'private.json', mimeType: 'application/json', buffer })
    }
    await page.goto(origin + '/n/' + seed.threadId)
    await press(photo)
    await expect(button(edit, 'Import template')).toHaveCount(0)
    await press(button(edit, 'Export template'))
    await expect(box(outgoing, 'Include instructions')).not.toBeChecked()
    await expect(outgoing.locator('pre')).toHaveText(instructions)
    await expect(outgoing.locator('pre img')).toHaveCount(0)
    await check(outgoing, 'export')
    const blank = await exportFile()
    assert.deepEqual(blank, { format: 'rgos-bot', version: 1, name, roleTitle, order, avatar })
    await press(button(edit, 'Export template'))
    await press(box(outgoing, 'Include instructions'))
    const included = await exportFile()
    assert.deepEqual(included, { ...blank, instructions })
    assert(!JSON.stringify(included).includes(seed.botId))
    await edit.getByPlaceholder(/What should this bot/).fill('API key = fake_credential_example')
    await press(button(edit, 'Export template'))
    await expect(outgoing).toContainText('Instructions excluded')
    await expect(box(outgoing, 'Include instructions')).toHaveCount(0)
    assert.deepEqual(await exportFile(), blank)
    await field(edit, 'Role title').fill('Bearer fixture-token')
    await press(button(edit, 'Export template'))
    await expect(outgoing.getByRole('alert')).toContainText('credentials')
    await expect(button(outgoing, 'Download template')).toHaveCount(0)
    await close(outgoing)
    await close(edit)
    await page.keyboard.press('Control+n')
    await expect(button(create, 'Export template')).toHaveCount(0)
    await field(create, 'Bot name').fill('Keep unsaved')
    await press(button(create, 'Import template'))
    const fill = button(incoming, 'Fill new bot form')
    const use = box(incoming, 'Use these instructions')
    const confirm = box(incoming, 'Replace my unsaved')
    await select(included)
    await expect(use).not.toBeChecked()
    await expect(fill).toBeDisabled()
    await press(use)
    await press(confirm)
    await expect(fill).toBeEnabled()
    await check(incoming, 'import')
    await close(incoming)
    await expect(field(create, 'Bot name')).toHaveValue('Keep unsaved')
    await press(button(create, 'Import template'))
    for (const invalid of [
      Buffer.from('bad JSON'),
      Buffer.alloc(32769),
      Buffer.from([0xff, 0xfe]),
      { ...blank, version: 2 },
      { ...included, id: seed.botId },
      { ...blank, roleShared: true },
      { ...blank, order: ['claude', 'claude'] },
      { ...blank, order: [] },
      { ...blank, order: ['untrusted'] },
      { ...blank, avatar: { ...avatar, color: 'url(https://example.invalid)' } },
      { ...blank, avatar: { ...avatar, photo: 'file:///wrong' } },
      { ...blank, avatar: { ...avatar, icon: 'script' } },
      { ...blank, instructions: 'Bearer fake-value' },
      { ...blank, roleTitle: 'a\u202eb' },
      { ...blank, instructions: 'x '.repeat(2501) },
      { ...blank, name: '\u200b' },
      { ...blank, botIds: [seed.botId] },
      { ...blank, skills: [] },
      { ...blank, order: [{}] },
    ]) {
      await select(invalid)
      await expect(incoming.getByRole('alert')).toBeVisible()
      await expect(fill).toHaveCount(0)
    }
    await select(included)
    await press(use)
    await press(confirm)
    await select(included)
    await expect(use).not.toBeChecked()
    await expect(confirm).not.toBeChecked()
    await press(confirm)
    if (!mobile) await press(use)
    await press(fill)
    await expect(incoming).toHaveCount(0)
    await expect(field(create, 'Bot name')).toHaveValue(name + ' copy')
    await expect(field(create, 'Role title')).toHaveValue(roleTitle)
    await expect(box(create, 'Share role title')).not.toBeChecked()
    await expect(create.getByRole('switch', { name: 'Sync avatar' })).not.toBeChecked()
    await expect(create.getByPlaceholder(/What should this bot/)).toHaveValue(mobile ? '' : instructions)
    await expect(create.getByRole('switch', { name: 'Enable Grok' })).not.toBeChecked()
    assert.equal(writes.length, count)
    assert.deepEqual((await runtime.snapshot()).bots, before.bots)
    assert.equal(page.url(), origin + '/n/' + seed.threadId)
    await field(create, 'Bot name').fill(name)
    await press(button(create, 'Create bot'))
    await expect(create.getByRole('alert')).toContainText('unique bot name')
    assert.deepEqual((await runtime.snapshot()).bots, before.bots)
    await field(create, 'Bot name').fill(name + ' copy')
    await press(button(create, 'Create bot'))
    await expect(create).toHaveCount(0)
    const state = await runtime.snapshot(),
      saved = state.bots.at(-1)
    assert.deepEqual(state.bots.slice(0, -1), before.bots)
    assert.equal(state.runs.length, 0)
    assert.deepEqual(saved.order, order)
    assert.notEqual(saved.id, seed.botId)
    assert.equal(saved.instructions, mobile ? '' : instructions)
    assert.equal(saved.roleTitle, roleTitle)
    assert.equal(saved.roleShared, undefined)
    assert.equal(saved.appearance, undefined)
    assert.equal(writes.length, count + 2)
    for (const request of writes.slice(count)) {
      assert.equal(request.type, 'createBot')
      assert.equal(request.botId, undefined)
      assert.equal(request.appearance, undefined)
    }
    const local = await page.evaluate((id) => {
      const data = JSON.parse(localStorage.getItem('rgos.preferences.v1'))
      return { ...data.avatars[id], color: data.colors[id] }
    }, saved.id)
    assert.deepEqual(local, avatar)
    await context.close()
  }
  assert.deepEqual(errors, [])
  console.log(
    'PASS  Local bot template download, explicit instructions, private import, rejection, cancel and new bot only on desktop and 320px.',
  )
} finally {
  await browser?.close()
  server.closeAllConnections()
  server.close()
  runtime.close()
}
