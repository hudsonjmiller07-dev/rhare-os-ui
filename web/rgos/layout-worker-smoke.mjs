// Exercise the real event stream, worker, storage wrapper and production UI.
// Provider text is gated so every intermediate state is observable.
import { chromium, expect, webkit } from '@playwright/test'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import { createRuntime } from '../../rgos/server/runtime.mjs'
import { openStorage } from '../../rgos/server/storage.mjs'
import { createApp } from '../../rgos/server/http.mjs'
import { PROVIDERS, runWithFallback } from '../../rgos/server/providers.mjs'


const dir = mkdtempSync(join(tmpdir(), 'rgos-preview-'))
const storage = openStorage({ directory: dir })
const listeners = new Set()
const calls = []
const runtime = createRuntime({
  path: join(dir, 'sample.sqlite'),
  availability: async () => Object.fromEntries(PROVIDERS.map((id) => [id, { ready: true }])),
  memoryOptions: { env: {} },
  onChange: () => listeners.forEach((fn) => fn()),
  runWithFallback: (order, text, hooks) =>
    runWithFallback(order, text, {
      ...hooks,
      run: (provider, prompt, opts) => {
        const gate = Promise.withResolvers()
        calls.push({
          ...gate,
          provider,
          send: opts.onPartial,
          signal: opts.signal,
          task: prompt.split('Current task: ').at(-1),
        })
        return gate.promise
      },
    }),
})
const server = createApp({
  runtime: storage.protect(runtime),
  push: { publicKey: null },
  subscribe(fn) {
    listeners.add(fn)
    return () => listeners.delete(fn)
  },
  dist: process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url)),
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
let browser
try {
  const { threadId, botId } = await runtime.action({
    type: 'createBot',
    name: 'Aster',
    order: ['claude', 'grok'],
  })
  const other = await runtime.action({ type: 'createBot', name: 'Mia', order: ['chatgpt'] })
  browser = await (process.env.RGOS_WEBKIT === '1' ? webkit : chromium).launch({ headless: true })
  const errors = []

  async function view(id, width, height) {
    const page = await browser.newPage({
      viewport: { width, height },
      hasTouch: width < 700,
      serviceWorkers: 'block',
    })
    page.setDefaultTimeout(7000)
    page.on('pageerror', (e) => {
      // WebKit reports a state read that a reload cut short. The app catches it.
      if (!e.message.endsWith('/api/state due to access control checks.')) errors.push(e.message)
    })
    await page.route('**/*', (r) => {
      const url = new URL(r.request().url())
      if (url.origin !== origin) return r.abort()

      return r.continue()
    })
    await page.goto(origin + '/n/' + id)
    await expect(page.locator('.composer textarea')).toBeVisible()
    return page
  }

  const desk = await view(threadId, 1250, 800)
  const phone = await view(threadId, 390, 844)
  async function snap(page, name) {
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true)
    if (process.env.RGOS_SCREENSHOTS)
      await page.screenshot({ path: join(process.env.RGOS_SCREENSHOTS, name + '.png'), animations: 'disabled' })
  }
  for (const page of [desk,phone]) {
    await expect(page).toHaveTitle(/Rhare OS/)
    await expect(page.locator('body')).not.toContainText('Rhare')
  }
  const sidebar = desk.locator('.workspace > .roster')
  const edge = desk.getByRole('separator', { name: 'Resize sidebar' })
  const toggle = desk.getByRole('button', { name: 'Toggle compact sidebar' })
  const expectWidth = async (width) => {
    await expect.poll(async () => Math.round((await sidebar.boundingBox()).width)).toBe(width)
    await expect(edge).toHaveAttribute('aria-valuenow', String(width))
    if (width > 88) {
      const selected = sidebar.locator('.chat-link[aria-current]')
      await expect.poll(async () => Math.round((await selected.boundingBox()).width)).toBe(width - 25)
    }
    await expect.poll(async () => {
      const box = await edge.boundingBox()
      return Math.abs(box.x + box.width / 2 - width)
    }).toBeLessThan(2)
  }
  const drag = async (to, width) => {
    const box = await edge.boundingBox()
    await desk.mouse.move(box.x + box.width / 2, 350)
    await desk.mouse.down()
    await desk.mouse.move(to, 350, { steps: 10 })
    // The list and chat should reflow before releasing the mouse.
    await expectWidth(width)
    await desk.mouse.up()
    await expectWidth(width)
  }
  await expect(phone.locator('.sb-resize')).toHaveCount(0)
  await expectWidth(240)
  await drag(340, 340)
  await desk.reload()
  await expectWidth(340)
  await desk.locator('.composer textarea').fill('Draft while resizing')
  await drag(80, 88)
  await toggle.click()
  await expectWidth(340)
  await toggle.click()
  await expectWidth(88)
  await drag(302, 302)
  await edge.press('ArrowRight')
  await expectWidth(318)
  await expect(desk.locator('.composer textarea')).toHaveValue('Draft while resizing')
  await snap(desk, 'resized')
  await edge.dblclick()
  await expectWidth(240)
  const send = async (page, text) => {
    const field = page.locator('.composer textarea')
    await field.fill(text)
    await page.getByRole('button', {name:'Send',exact:true}).click()
    await expect(field).toHaveValue('')
    await expect(page.locator('article.mine').last()).toContainText(text)
  }
  await send(desk, 'Check the schedule')
  await expect.poll(() => calls.length).toBe(1)
  await expect(phone.locator('.live-task')).toBeVisible()
  await send(phone, 'Include Tuesday')
  await expect(desk.locator('article.mine').last()).toContainText('Include Tuesday')
  for (const page of [desk, phone]) {
    // One running task has its controls beside the working line, never the
    // separate launcher of the look without the brand.
    await expect(page.locator('.ct-trigger')).toHaveCount(0)
    await expect(page.locator('.stream .typing-tools').getByRole('button', { name: 'Current tasks', exact: true })).toHaveCount(1)
    await expect(page.locator('.at-work .bot-character-art')).toHaveCount(1)
  }
  await snap(phone, 'phone-working')
  calls[0].resolve('Monday is open.')
  await expect.poll(() => calls.length).toBe(2)
  calls[1].resolve('Tuesday is free too.')
  for (const page of [desk,phone]) {
    await expect(page.locator('.transcript')).toContainText('Tuesday is free too.')
    await expect(page.locator('.live-task')).toHaveCount(0)
  }
  await snap(desk,'desktop')
  await snap(phone,'phone')
  await phone.getByRole('button',{name:'Conversations',exact:true}).click()
  await expect(phone.locator('.workspace')).toHaveClass(/drawer-open/)
  await snap(phone,'drawer')
  await phone.locator('#roster-chat-'+other.threadId).click()
  await expect(phone).toHaveURL(origin+'/n/'+other.threadId)
  await expect(phone.locator('main')).not.toContainText('Tuesday is free too.')
  await desk.locator('.composer textarea').fill('An unsent note')
  await desk.keyboard.press('Meta+f')
  if (!(await desk.locator('.find-bar').isVisible())) await desk.keyboard.press('Control+f')
  await desk.locator('.find-bar input').fill('Tuesday')
  await expect(desk.locator('.find-bar [role=status]')).toContainText('2')
  await desk.keyboard.press('Escape')
  await desk.locator('.sb-profile').click()
  await desk.getByRole('menuitem',{name:'Settings',exact:true}).click()
  await expect(desk.getByRole('dialog').first()).toBeVisible()
  await snap(desk,'settings')
  await desk.keyboard.press('Escape')
  await expect(desk.locator('.composer textarea')).toHaveValue('An unsent note')
  await desk.reload()
  await expect(desk.locator('.transcript')).toContainText('Tuesday is free too.')
  const state = await runtime.snapshot()
  assert.equal(state.threads.length,2)
  assert.equal(state.messages.length,4)
  assert.deepEqual(errors, [])
  console.log('PASS WebKit desktop and phone, drag, toggle, resize persistence, live messages, drawer, switch, find, settings, draft and reload')
} finally {
  await browser?.close()
  runtime.close()
  for (const call of calls) call.resolve('closed')
  server.close()
  server.closeAllConnections()
  storage.close()
  rmSync(dir, { recursive: true, force: true })
}
