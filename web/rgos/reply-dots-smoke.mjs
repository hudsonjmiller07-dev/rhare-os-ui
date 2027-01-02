// Two isolated devices on the same disposable branded server.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium, expect } from '@playwright/test'
import { createRuntime } from '../../rgos/server/runtime.mjs'
import { createApp } from '../../rgos/server/http.mjs'

const listeners = new Set()
const runtime = createRuntime({
  path: ':memory:', memoryOptions: { env: {} },
  onChange: () => listeners.forEach(fn => fn()),
  availability: async () => ({ claude: { ready: true } }),
  runWithFallback: async ([provider]) => ({ provider, text: 'The draft is ready for review.' }),
})
const server = createApp({
  runtime, push: { publicKey: null },
  dist: process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url)),
  subscribe(fn) {
    listeners.add(fn)
    return () => listeners.delete(fn)
  },
})
let browser
try {
  const bot = name => runtime.action({ type: 'createBot', name, order: ['claude'] })
  const main = await bot('Atlas'), pin = await bot('Oak'), plain = await bot('Cedar'), open = await bot('River')
  const team = await runtime.action({ type: 'createGroup', title: 'Studio', botIds: [pin.botId, plain.botId] })
  const chats = [main, pin, plain, team]
  const row = (p, t) => p.locator('#roster-chat-' + t.threadId)
  const dot = (p, t) => row(p, t).locator('.portrait > .dot')
  const send = t => runtime.action({ type: 'send', threadId: t.threadId, requestId: randomUUID(), text: 'Review this draft' })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  browser = await chromium.launch({ headless: true })
  const errors = []
  async function device(phone) {
    const page = await browser.newPage({
      viewport: { width: phone ? 375 : 1200, height: 820 },
      hasTouch: phone, isMobile: phone, serviceWorkers: 'block', reducedMotion: 'reduce',
    })
    page.on('pageerror', e => errors.push(e.message))
    await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
    await page.addInitScript(ids => {
      localStorage.setItem('rgos.roster.v1', JSON.stringify(Object.fromEntries(ids.map(id => [id, 'pinned']))))
    }, [main.threadId, pin.threadId])
    await page.goto(origin + '/n/' + open.threadId)
    await expect(page.getByRole('textbox', { name: 'Message', exact: true })).toBeVisible()
    if (phone) await page.getByRole('button', { name: 'Conversations', exact: true }).tap()
    await expect(row(page, main).locator('.main-star')).toBeVisible()
    return page
  }
  async function check(page, label) {
    await expect(page.locator('.chat-link .row-dot')).toHaveCount(0)
    for (const t of chats) {
      await expect(dot(page, t)).toBeInViewport()
      await expect(row(page, t)).toHaveAccessibleDescription(/Unread/)
      const match = await dot(page, t).evaluate(el => {
        const d = el.getBoundingClientRect(), p = el.parentElement.getBoundingClientRect()
        const star = el.parentElement.querySelector('.main-star')
        const style = getComputedStyle(el)
        return d.width === 8 && d.height === 8 && style.backgroundColor === 'rgb(113, 175, 255)' &&
          style.boxShadow.includes('2px') && Math.abs(p.bottom - d.bottom) <= 6 &&
          !star && Math.abs(p.right - d.right) <= 6
      })
      assert.ok(match, 'Check the blue dot, ring and star in ' + label)
    }
    if (process.env.RGOS_SCREENSHOTS) await page.screenshot({
      animations: 'disabled', path: join(process.env.RGOS_SCREENSHOTS, 'reply-dots-' + label + '.png'),
    })
  }
  const desk = await device(false), phone = await device(true)
  for (const t of chats) await send(t)
  await check(desk, 'wide')
  await check(phone, 'phone')
  await desk.getByRole('button', { name: 'Toggle compact sidebar' }).click()
  await expect(desk.locator('.workspace.expanded')).toHaveCount(0)
  await check(desk, 'compact')
  // Reading the main chat on the phone restores its star on both devices.
  await row(phone, main).tap()
  await expect(dot(desk, main)).toHaveCount(0)
  await expect(row(desk, main).locator('.main-star')).toBeVisible()
  await phone.getByRole('button', { name: 'Conversations', exact: true }).tap()
  await expect(row(phone, main).locator('.main-star')).toBeVisible()
  await expect(dot(phone, main)).toHaveCount(0)
  await row(phone, plain).tap()
  await expect(dot(desk, plain)).toHaveCount(0)
  await row(desk, team).click()
  await phone.getByRole('button', { name: 'Conversations', exact: true }).tap()
  await expect(dot(phone, team)).toHaveCount(0)
  // The phone's drawer hides the open chat. A new answer there still counts.
  await send(plain)
  await expect(dot(phone, plain)).toBeVisible()
  await expect(dot(desk, plain)).toBeVisible()
  await row(phone, plain).tap()
  await expect(dot(desk, plain)).toHaveCount(0)
  await expect(dot(desk, pin)).toBeVisible()
  await phone.getByRole('button', { name: 'Conversations', exact: true }).tap()
  await send(plain)
  await expect(dot(desk, plain)).toBeVisible()
  await phone.setViewportSize({ width: 900, height: 650 })
  await expect(dot(desk, plain)).toHaveCount(0)
  assert.deepEqual(errors, [])
  console.log('ok avatar dots, pinned and group chats, two-way reading, phone drawer')
} finally {
  await browser?.close()
  server.close()
  server.closeAllConnections()
  runtime.close()
}
