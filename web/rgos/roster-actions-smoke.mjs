// Production shell with disposable profiles. Clipboard writes are intercepted
// inside the browser, and the fixture never accepts application writes.
import { chromium, webkit, expect } from '@playwright/test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { join } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { createApp } from '../../rgos/server/http.mjs'

const bots = ['Ari', 'Kai', 'Mira', 'Z'.repeat(64)].map((name) => ({
  id: randomUUID(),
  name,
  instructions: '',
  order: ['claude'],
}))
const threads = bots.map((b) => ({
  id: randomUUID(),
  group: false,
  title: b.name,
  botIds: [b.id],
  updatedAt: Date.now(),
}))
threads.push({
  ...threads[0],
  id: randomUUID(),
  title: 'Design group',
  group: true,
  botIds: bots.slice(0, 2).map((b) => b.id),
})
const [ari, kai, mira] = threads
const run = { id: randomUUID(), threadId: kai.id, status: 'paused', createdAt: Date.now() }
const message = { ...run, id: randomUUID(), runId: run.id, botId: bots[1].id, text: 'Private project paused' }
const state = { threads, bots, runs: [run], messages: [message], providers: { claude: { ready: true } } }
const server = createApp({
  runtime: { snapshot: async () => state },
  subscribe: () => () => {},
  push: { publicKey: null },
  dist: process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url)),
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
const wk = process.env.RGOS_WEBKIT === '1'
const errors = []
const button = (root, name) => root.getByRole('button', { name, exact: true })
const list = (p) => p.getByRole('navigation', { name: 'Chat list' })
const row = (p, name) => button(list(p), name)
const menu = (p, name) => p.getByRole('menuitem', { name, exact: true })
const actions = (p, name) => row(p, 'Chat actions for ' + name)
async function setup(context) {
  context.setDefaultTimeout(6000)
  context.on('weberror', (e) => errors.push(e.error().message))
  await context.route('**/*', (route) => {
    // Drafts are kept by default. Their key request carries no text or files.
    const sent = route.request()
    if (sent.url() === origin + '/api/draft-recovery' && sent.postData() === '{"action":"unlock"}')
      return route.continue()
    if (new URL(route.request().url()).origin === origin && route.request().method() === 'GET')
      return route.continue()
    errors.push('Unexpected network access or write')
    return route.abort()
  })
  await context.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: async (id) => {
          if (window.rejectWrite) throw Error('Denied')
          window.copiedId = id
        },
      },
    })
  })
  return context.newPage()
}
async function capture(p, label) {
  await p.evaluate(() => document.fonts.ready)
  const bad = await p
    .locator('.roster,.rail-list,.rs-hidden,.menu,.rp-popup,.rp-body')
    .evaluateAll((nodes) =>
      nodes
        .filter(
          (el) =>
            el.scrollWidth > el.clientWidth + 1 ||
            el.getBoundingClientRect().left < -1 ||
            el.getBoundingClientRect().right > innerWidth + 1,
        )
        .map((el) => el.className),
    )
  assert.deepEqual(bad, [], label)
  if (process.env.RGOS_SCREENSHOTS)
    await p.screenshot({
      path: join(process.env.RGOS_SCREENSHOTS, 'roster-' + label + (wk ? '-wk' : '') + '.png'),
      animations: 'disabled',
    })
}
async function hold(p, target, move = false) {
  await target.scrollIntoViewIfNeeded()
  const box = await target.boundingBox()
  const x = box.x + 20,
    y = box.y + 28
  if (!wk) {
    const session = await p.context().newCDPSession(p)
    const send = (type, points) => session.send('Input.dispatchTouchEvent', { type, touchPoints: points })
    await send('touchStart', [{ x, y }])
    if (move) await send('touchMove', [{ x, y: y - 32 }])
    await p.waitForTimeout(680)
    await send('touchEnd', [])
    await session.detach()
  } else {
    // Playwright's WebKit touchscreen API only provides tap. Send the same
    // pointer sequence, including the synthetic click after a long press.
    const event = { pointerId: 7, pointerType: 'touch', isPrimary: true, button: 0, clientX: x, clientY: y }
    await target.dispatchEvent('pointerdown', event)
    if (move) await target.dispatchEvent('pointermove', { ...event, clientY: y - 32 })
    await p.waitForTimeout(680)
    await target.dispatchEvent('pointerup', event)
    if (!move) await target.dispatchEvent('click', { detail: 1 })
  }
}
let browser
try {
  browser = wk ? await webkit.launch() : await chromium.launch({ headless: true })
  const desktop = await browser.newContext({
    serviceWorkers: 'block',
    viewport: { width: 1240, height: 800 },
  })
  const p = await setup(desktop)
  const other = await desktop.newPage()
  await other.goto(origin + '/n/' + ari.id)
  await p.goto(origin + '/n/' + ari.id)
  await row(p, 'Kai').click({ button: 'right' })
  await expect(menu(p, 'Pin chat')).toBeVisible()
  await expect(menu(p, 'Delete')).toHaveCount(0)
  await menu(p, 'Pin chat').click()
  await expect(list(p).locator('.chat-link').first()).toHaveAccessibleName('Kai')
  await row(p, 'Kai').press('Shift+F10')
  await expect(menu(p, 'Unpin chat')).toBeVisible()
  await p.keyboard.press('Escape')
  await expect(row(p, 'Kai')).toBeFocused()
  await actions(p, 'Kai').press('Enter')
  await menu(p, 'Mark as unread').click()
  await expect(row(other, 'Kai').locator('.dot')).toHaveCount(1)
  await actions(p, 'Kai').click()
  await menu(p, 'Hide from sidebar').click()
  const heading = row(p, 'Expand Hidden Bots')
  await expect(heading).toHaveAccessibleDescription(/1 unread.*Paused tasks/)
  await expect(row(p, 'Kai')).toHaveCount(0)
  await expect(row(other, 'Kai')).toHaveCount(0)
  await heading.press('Enter')
  await expect(row(p, 'Kai').locator('.paused')).toBeVisible()
  await capture(p, 'compact-hidden')
  await row(p, 'Kai').press('Shift+F10')
  await menu(p, 'Unhide').click()
  await expect(row(p, 'Kai').locator('.pinned')).toBeVisible()
  await expect(list(p).locator('.chat-link').first()).toHaveAccessibleName('Kai')
  await expect(heading).toHaveCount(0)
  await row(p, 'Kai').click()
  await expect(row(other, 'Kai').locator('.dot')).toHaveCount(0)
  await expect(p.getByRole('log')).toContainText(message.text)
  await button(p, 'Expand sidebar').click()
  await actions(p, 'Mira').click()
  await menu(p, 'Copy conversation ID').click()
  await expect(p.getByText('Conversation ID copied')).toBeVisible()
  assert.equal(await p.evaluate(() => window.copiedId), mira.id)
  await p.evaluate(() => {
    window.rejectWrite = true
  })
  await actions(p, 'Design group').click()
  await expect(menu(p, 'Rename')).toHaveCount(0)
  await menu(p, 'Copy conversation ID').click()
  const popup = p.getByRole('dialog')
  await expect(popup.getByRole('textbox', { name: 'Conversation ID' })).toHaveValue(threads.at(-1).id)
  await button(popup, 'Close').click()
  await actions(p, 'Mira').click()
  await menu(p, 'Move to new section').click()
  await popup.getByRole('textbox', { name: 'Section name' }).fill('Studio')
  await button(popup, 'Create section').click()
  const section = list(p).getByRole('group', { name: 'Studio', exact: true })
  await expect(button(section, 'Mira')).toBeVisible()
  await row(p, 'Mira').click({ button: 'right' })
  await menu(p, 'Hide from sidebar').click()
  await p.reload()
  await heading.click()
  await capture(p, 'expanded-hidden')
  await row(p, 'Unhide Mira').click()
  await expect(button(section, 'Mira')).toBeVisible()
  await row(p, 'Kai').click()
  await p.keyboard.press('Control+Shift+u')
  await expect(row(p, 'Kai').locator('.dot')).toBeVisible()
  await row(p, 'Kai').click()
  await expect(row(p, 'Kai').locator('.dot')).toHaveCount(0)
  await desktop.close()

  const handset = await browser.newContext({
    serviceWorkers: 'block',
    viewport: { width: 320, height: 640 },
    hasTouch: true,
    isMobile: true,
  })
  const phone = await setup(handset)
  await phone.goto(origin)
  await expect(row(phone, 'Kai')).toBeVisible()
  await hold(phone, row(phone, 'Kai'), true)
  await expect(phone.getByRole('menu')).toHaveCount(0)
  await hold(phone, row(phone, 'Kai'))
  await expect(menu(phone, 'Rename')).toBeVisible()
  await expect(phone).toHaveURL(origin + '/')
  await capture(phone, 'long-press')
  await menu(phone, 'Rename').tap()
  await expect(phone.getByRole('textbox', { name: 'Bot name' })).toHaveValue('Kai')
  await button(phone.getByRole('dialog'), 'Close').tap()
  await hold(phone, row(phone, 'Kai'))
  await menu(phone, 'Hide from sidebar').tap()
  await row(phone, 'Expand Hidden Bots').tap()
  await expect(row(phone, 'Kai').locator('.paused')).toBeVisible()
  await capture(phone, 'phone-hidden')
  await row(phone, 'Unhide Kai').tap()
  await expect(row(phone, 'Hidden chats')).toHaveCount(0)
  await row(phone, 'Kai').tap()
  await expect(phone).toHaveURL(origin + '/n/' + kai.id)
  await expect(phone.getByRole('log')).toContainText(message.text)
  assert.deepEqual(errors, [])
  console.log(
    'PASS  Roster menus, hold vs scroll, local unread, pin restore, sections, copy, rename and hidden chats in ' +
      (wk ? 'WebKit' : 'Chrome'),
  )
} finally {
  await browser?.close()
  server.closeAllConnections()
  server.close()
}
