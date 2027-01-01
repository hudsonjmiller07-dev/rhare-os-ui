// Two disposable devices on the same in-memory host. No account, app or provider calls.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { join } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { chromium, expect, webkit } from '@playwright/test'
import { createApp } from '../../rgos/server/http.mjs'
import { createRuntime } from '../../rgos/server/runtime.mjs'
import { PROVIDERS } from '../../rgos/server/providers.mjs'

const wk = process.env.RGOS_WEBKIT === '1'
const changes = new Set()
const errors = [],
  writes = []
const runtime = createRuntime({
  path: ':memory:',
  memoryOptions: { env: {} },
  availability: async () => Object.fromEntries(PROVIDERS.map((id) => [id, { ready: false }])),
  onChange: () => changes.forEach((fn) => fn()),
  runWithFallback: async () => assert.fail('A group profile never starts a task'),
})
const server = createApp({
  runtime,
  push: { publicKey: null },
  subscribe(fn) {
    changes.add(fn)
    return () => changes.delete(fn)
  },
  dist: process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url)),
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
const button = (root, name) => root.getByRole('button', { name, exact: true })
const firstTitle = 'Release partners'
const renamed = 'Launch studio'
const draft = 'Private unsent note'
const square = { icon: 'BotSquare', color: '#925dfc', shape: 'Circle' }
let browser
try {
  const members = []
  for (const name of ['Atlas', 'Nova', 'Echo']) {
    const { botId } = await runtime.action({ type: 'createBot', name, order: ['claude'] })
    members.push(botId)
  }
  const { threadId } = await runtime.action({ type: 'createGroup', botIds: members, title: firstTitle })
  const before = await runtime.snapshot()
  const group = (state) => state.threads.find((t) => t.id === threadId)
  const original = group(before)
  browser = wk
    ? await webkit.launch({ headless: true })
    : await chromium.launch({ headless: true })
  async function device(phone) {
    const color = phone ? '#096e66' : '#763ded'
    const page = await browser.newPage({
      viewport: phone ? { width: 320, height: 620 } : { width: 1440, height: 920 },
      isMobile: phone,
      hasTouch: phone,
      reducedMotion: 'reduce',
      serviceWorkers: 'block',
    })
    page.setDefaultTimeout(8000)
    page.on('pageerror', (e) => errors.push(e.message))
    await page.addInitScript(
      (prefs) => {
        localStorage.setItem('rgos.preferences.v1', JSON.stringify(prefs))
      },
      { theme: phone ? 'light' : 'dark', groupColors: { [threadId]: color } },
    )
    await page.route('**/*', (route) => {
      const request = route.request()
      const url = new URL(request.url())
      // Drafts are kept by default. Their key request carries no text or files.
      if (request.url() === origin + '/api/draft-recovery' && request.postData() === '{"action":"unlock"}')
        return route.continue()
      if (url.origin === origin) {
        if (request.method() === 'GET') return route.continue()
        if (url.pathname === '/api/action' && request.postDataJSON()?.type === 'editGroup') {
          writes.push(request.postDataJSON())
          return route.continue()
        }
      }
      errors.push('Unexpected request')
      return route.abort()
    })
    await page.goto(origin + '/n/' + threadId)
    const press = (el) => (phone ? el.tap() : el.press('Enter'))
    const trigger = page.locator('#details-toggle')
    const header = page.locator('.who-avatar')
    const panel = page.getByRole('dialog', { name: 'Group profile', exact: true })
    const name = panel.getByRole('textbox', { name: 'Group name', exact: true })
    const mosaic = button(panel, 'Use member mosaic')
    const save = button(panel, 'Save changes')
    const select = async (label) => press(button(panel, label))
    const message = page.getByRole('textbox', { name: 'Message', exact: true })
    const checkColor = async () => {
      await expect
        .poll(() => page.evaluate(() => document.documentElement.style.getPropertyValue('--sender')))
        .toBe(color)
    }
    const open = async () => {
      if ((await trigger.getAttribute('aria-expanded')) !== 'true') await press(trigger)
      await press(button(page.locator('#chat-details'), 'Edit group profile'))
      await expect(panel).toBeVisible()
      await expect(
        panel.getByRole('group', { name: 'Bot shape', exact: true }).getByRole('button'),
      ).toHaveCount(14)
      await expect(
        panel.getByRole('group', { name: 'Bot palette', exact: true }).getByRole('button'),
      ).toHaveCount(11)
      await expect(save).toBeDisabled()
      await expect(panel.getByText(/Syncs to your RGOS devices/)).toBeInViewport()
    }
    const layout = async (shot) => {
      const overflow = await panel
        .locator('.rp-body,.gp-form,.rp-field,[role="group"],.rp-identity,.rp-submit,button')
        .evaluateAll((items) =>
          items
            .filter(
              (el) =>
                el.scrollWidth > el.clientWidth + 1 || el.getBoundingClientRect().right > innerWidth + 1,
            )
            .map((el) => el.className),
        )
      assert.deepEqual(overflow, [])
      if (process.env.RGOS_SCREENSHOTS)
        await page.screenshot({
          path: join(process.env.RGOS_SCREENSHOTS, 'group-profile-' + shot + (wk ? '-wk' : '') + '.png'),
          animations: 'disabled',
        })
    }
    await expect(trigger).toHaveAttribute('title', firstTitle)
    await expect(header.locator('.mosaic')).toHaveCount(1)
    await checkColor()
    return { page, trigger, header, panel, name, mosaic, save, select, open, layout, message, checkColor }
  }
  const desktop = await device(false)
  const phone = await device(true)
  await desktop.message.fill(draft)
  await desktop.open()
  await expect(desktop.mosaic).toHaveAttribute('aria-pressed', 'true')
  await desktop.name.fill('   ')
  await expect(desktop.name).toHaveAttribute('aria-invalid', 'true')
  await expect(desktop.save).toBeDisabled()
  await desktop.name.fill(renamed)
  await desktop.select('Square')
  await desktop.select('Purple')
  await expect(desktop.panel.locator('.rp-identity [data-glyph="BotSquare"]')).toHaveCount(1)
  await desktop.layout('desktop')
  await phone.open()
  await phone.select('Hex')
  await phone.layout('phone')
  await phone.page.setViewportSize({ width: 740, height: 360 })
  await phone.select('Pink')
  await expect(button(phone.panel, 'Pink')).toHaveAttribute('aria-pressed', 'true')
  await phone.save.scrollIntoViewIfNeeded()
  await phone.layout('landscape')
  await phone.page.setViewportSize({ width: 320, height: 620 })
  assert.equal(writes.length, 0)
  await desktop.select('Save changes')
  await expect(desktop.panel).toHaveCount(0)
  await expect(desktop.message).toHaveValue(draft)
  assert.deepEqual(writes[0], {
    type: 'editGroup',
    threadId,
    title: renamed,
    expectedTitle: firstTitle,
    groupAvatar: square,
    expectedAvatar: null,
  })
  await expect(phone.trigger).toHaveAttribute('title', renamed)
  await expect(phone.name).toHaveValue(firstTitle)
  await phone.select('Save changes')
  await expect(phone.panel.getByRole('alert')).toContainText('group changed')
  await expect(button(phone.panel, 'Hex')).toHaveAttribute('aria-pressed', 'true')
  assert.deepEqual(group(await runtime.snapshot()), { ...original, title: renamed, groupAvatar: square })
  await phone.select('Close')
  await expect(phone.panel).toHaveCount(0)
  for (const screen of [desktop, phone]) {
    await expect(screen.header.locator('.avatar.bot-glyph')).toHaveAttribute('data-glyph', square.icon)
    await screen.checkColor()
  }
  await phone.open()
  await expect(phone.name).toHaveValue(renamed)
  await expect(button(phone.panel, 'Purple')).toHaveAttribute('aria-pressed', 'true')
  await phone.select('Use member mosaic')
  await expect(phone.mosaic).toHaveAttribute('aria-pressed', 'true')
  await phone.name.fill('Launch team '.repeat(8) + '2027')
  await phone.layout('reset')
  await phone.select('Save changes')
  await expect(phone.panel).toHaveCount(0)
  assert.equal(writes.length, 3)
  assert.deepEqual(writes[2].expectedAvatar, square)
  assert.equal(writes[2].groupAvatar, null)
  const lastTitle = writes[2].title
  assert.equal(lastTitle.length, 100)
  await phone.page.reload()
  for (const screen of [phone, desktop]) {
    await expect(screen.trigger).toHaveAttribute('title', lastTitle)
    await expect(screen.header.locator('.mosaic')).toHaveCount(1)
    await screen.checkColor()
  }
  await desktop.open()
  await desktop.select('Round')
  await desktop.page.keyboard.press('Escape')
  await expect(desktop.panel).toHaveCount(0)
  await expect(desktop.message).toHaveValue(draft)
  const after = await runtime.snapshot()
  assert.deepEqual(group(after), { ...original, title: lastTitle })
  for (const field of ['bots', 'runs', 'messages']) assert.deepEqual(after[field], before[field])
  assert.equal(writes.length, 3)
  assert.deepEqual(errors, [])
  console.log(
    'PASS group name, icon, two-device conflicts, mosaic restore, drafts and local colors · ' +
      (wk ? 'WebKit' : 'Chrome'),
  )
} finally {
  await browser?.close()
  server.closeAllConnections()
  server.close()
  runtime.close()
}
