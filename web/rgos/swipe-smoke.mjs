// One step from the list to a chat. Synthetic iPhone gestures and simulated
// browser traversals exercise the app in Chromium, not UIKit's interactive preview.
import { chromium, expect } from '@playwright/test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { createApp } from '../../rgos/server/http.mjs'
import { createRuntime } from '../../rgos/server/runtime.mjs'

const runtime = createRuntime({
  path: ':memory:',
  memoryOptions: { env: {} },
  availability: async () => Object.fromEntries(
    ['chatgpt', 'claude', 'gemini', 'grok'].map((id) => [id, { ready: true, reason: '' }]),
  ),
  runWithFallback: async ([provider]) => ({ provider, text: 'Ask @Nova for the schedule.', attempts: [] }),
})
const server = createApp({
  runtime, push: { publicKey: null }, subscribe: () => () => {},
  dist: process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url)),
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
let browser
try {
  const bots = {}
  for (const name of ['Nova', 'Atlas'])
    bots[name] = (await runtime.action({ type: 'createBot', name, order: ['claude'] })).threadId
  const { runId } = await runtime.action({
    type: 'send', threadId: bots.Atlas, requestId: crypto.randomUUID(), text: 'Is @Nova available?',
  })
  await expect.poll(() => runtime.taskDetails(runId).status).toBe('done')
  browser = await chromium.launch({ channel: 'chrome', headless: true })
  for (const mode of ['Home Screen', 'Safari', 'Mac']) {
    const phone = mode !== 'Mac'
    const context = await browser.newContext({
      viewport: phone ? { width: 390, height: 844 } : { width: 1280, height: 800 },
      hasTouch: phone, isMobile: phone, serviceWorkers: 'block',
      ...(phone && { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1' }),
    })
    context.setDefaultTimeout(6000)
    await context.route('**/*', (r) => new URL(r.request().url()).origin === origin ? r.continue() : r.abort())
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    await page.addInitScript((mode) => {
      if (mode !== 'Mac') {
        const standalone = mode === 'Home Screen'
        Object.defineProperty(navigator, 'standalone', { value: standalone })
        const original = matchMedia.bind(window)
        window.matchMedia = (query) => query === '(display-mode: standalone)'
          ? original(standalone ? 'all' : 'not all') : original(query)
      }
      window.pops = []
      window.addEventListener('popstate', () => window.pops.push(location.pathname))
    }, mode)
    const session = await context.newCDPSession(page)
    const index = async () => (await session.send('Page.getNavigationHistory')).currentIndex
    const back = () => page.evaluate(() => history.back())
    const button = (name) => page.getByRole('button', { name, exact: true })
    const main = page.locator('.workspace > main')
    const showing = async () => main.evaluate((el) => el.inert)
    const idle = () => expect(page.locator('.workspace[data-moving]')).toHaveCount(0)
    const chat = async (name) => {
      await expect(page.getByRole('textbox', { name: 'Message', exact: true })).toHaveAttribute(
        'placeholder', (phone ? 'Ask ' : 'Message ') + name,
      )
      await expect.poll(showing).toBe(false)
      await idle()
    }
    const list = async () => {
      await expect.poll(showing).toBe(true)
      await idle()
      await expect(page.getByRole('navigation', { name: 'Chat list' })).toBeVisible()
    }
    const choose = async (name) => {
      const row = page.getByRole('navigation', { name: 'Chat list' }).getByRole('button', { name, exact: true })
      if (phone) await row.tap()
      else await row.click()
      await chat(name)
    }
    await page.goto(origin + (phone ? '/' : '/n/' + bots.Atlas))
    if (!phone) {
      await chat('Atlas')
      await choose('Nova')
      await back()
      await chat('Atlas')
      await page.evaluate(() => history.forward())
      await chat('Nova')
      await expect(page.locator('.roster')).toBeVisible()
    } else {
      await list()
      const base = await index()
      // Record every visible chat and drawer reversal, including short flashes
      // of a previous bot that would be missed by a final URL assertion.
      async function leave(name, action) {
        await chat(name)
        await page.evaluate(() => {
          window.pops = []
          window.framesSeen = []
          const frame = () => {
            const main = document.querySelector('.workspace > main')
            const field = main?.querySelector('textarea[aria-label="Message"]')
            if (field) window.framesSeen.push([field.placeholder, main.inert, main.getBoundingClientRect().left])
            window.frameId = requestAnimationFrame(frame)
          }
          frame()
        })
        await action()
        await list()
        await page.waitForTimeout(100)
        const { pops, frames } = await page.evaluate(() => {
          cancelAnimationFrame(window.frameId)
          return { pops: window.pops, frames: window.framesSeen }
        })
        assert.ok(frames.every(([, , x], i) => !i || x >= frames[i - 1][2] - 2),
          'chat reversed direction: ' + frames.map(([, , x]) => Math.round(x)).join(', '))
        assert.equal(await index(), base, mode + ' should stop on the list')
        assert.equal(pops.length, 1, mode + ' should go back exactly once')
        assert.equal(new URL(page.url()).pathname, '/n/' + bots[name])
        assert.deepEqual([...new Set(frames.map(([text]) => text))], ['Ask ' + name])
        assert.deepEqual([...new Set(frames.map(([, open]) => open))], [false, true])
        assert(!frames.some(([, open], i) => !open && frames[i - 1]?.[1]), 'drawer snapped shut')
      }
      // Explicitly check who took the gesture. Never supply a fallback Back
      // for a touch that the app was supposed to handle.
      async function edge(kind) {
        const prevented = await page.evaluate(async (kind) => {
          const target = document.elementFromPoint(2, 410)
          const touch = (type, x) => {
            const point = new Touch({ identifier: 1, target, clientX: x, clientY: 410 })
            const event = new TouchEvent(type, {
              bubbles: true, cancelable: kind !== 'system',
              touches: type === 'touchend' || type === 'touchcancel' ? [] : [point],
              changedTouches: [point],
            })
            target.dispatchEvent(event)
            return event.defaultPrevented
          }
          const result = [touch('touchstart', 2)]
          if (kind !== 'single') result.push(touch('touchmove', 30))
          if (kind !== 'release') result.push(touch('touchmove', kind === 'cancel' ? 170 : 305))
          if (kind === 'interrupt') {
            const popped = new Promise(resolve => window.addEventListener('popstate', resolve, { once: true }))
            history.back()
            await popped
          }
          result.push(kind === 'cancel' ? touch('touchcancel', 170) : touch('touchend', 305))
          if (kind === 'system') history.back()
          return result
        }, kind)
        assert.equal(prevented[0], false, mode + ' edge start: ' + kind)
        if (kind === 'system') assert.ok(!prevented.some(Boolean), 'browser owns the whole gesture')
        else assert.ok(prevented.slice(1, -1).every(Boolean), 'app owns the drag: ' + kind)
      }
      const arrow = async () => {
        const box = await button('Conversations').boundingBox()
        await page.touchscreen.tap(box.x + 3, box.y + box.height / 2)
      }
      for (const go of [arrow, back,
        ...['app', 'system', 'single', 'release', 'interrupt'].map(kind => () => edge(kind))]) {
        await choose('Atlas')
        assert.equal(await index(), base + 1)
        await leave('Atlas', go)
      }
      await choose('Atlas')
      await page.evaluate(() => { window.pops = [] })
      await edge('cancel')
      await chat('Atlas')
      assert.equal(await index(), base + 1)
      assert.deepEqual(await page.evaluate(() => window.pops), [])
      await leave('Atlas', () => edge('app'))
      for (const via of ['notification', 'mention', 'bot reply', 'search']) {
        await choose('Atlas')
        if (via === 'notification') {
          await page.evaluate((id) => navigator.serviceWorker.dispatchEvent(new MessageEvent('message', {
            data: { kind: 'rgos-open-chat', id }, origin: location.origin,
          })), bots.Nova)
        } else if (via === 'search') {
          await page.keyboard.press('ControlOrMeta+k')
          await page.getByRole('combobox').fill('Nova')
          await page.keyboard.press('Enter')
        } else {
          const links = button('Open chat with Nova')
          await expect(links).toHaveCount(2)
          await links.nth(via === 'mention' ? 0 : 1).tap()
        }
        await chat('Nova')
        await expect.poll(index, { message: via + ' should replace the chat' }).toBe(base + 1)
        await leave('Nova', back)
      }
      for (const sheet of ['Bot details', 'Settings', 'Search']) {
        await choose('Atlas')
        if (sheet === 'Bot details') await button(sheet).tap()
        else await page.keyboard.press(sheet === 'Settings' ? 'ControlOrMeta+,' : 'ControlOrMeta+k')
        const layer = sheet === 'Settings' ? page.locator('.rp-settings') : page.getByRole('dialog', { name: sheet })
        await expect(layer).toBeVisible()
        await expect.poll(index).toBe(base + 2)
        await back()
        await expect(layer).toHaveCount(0)
        await leave('Atlas', back)
      }
      // A dismissed sheet must not leave a duplicate chat for the system
      // to preview. Reload can also discard a sheet without a close event.
      for (const dismiss of ['escape', 'reload']) {
        await choose('Atlas')
        await page.keyboard.press('ControlOrMeta+k')
        await expect(page.getByRole('combobox')).toBeVisible()
        await expect.poll(index).toBe(base + 2)
        if (dismiss === 'escape') await page.keyboard.press('Escape')
        else await page.reload()
        await expect(page.getByRole('combobox')).toHaveCount(0)
        await expect.poll(index, { message: dismiss + ' should retire the layer' }).toBe(base + 1)
        await leave('Atlas', back)
      }
      // Settings is a place to come back to. It reopens as the same single step.
      await choose('Atlas')
      await page.keyboard.press('ControlOrMeta+,')
      await expect(page.locator('.rp-settings')).toBeVisible()
      await expect.poll(index).toBe(base + 2)
      await page.reload()
      await expect(page.locator('.rp-settings')).toBeVisible()
      await expect.poll(index, { message: 'reload should not add a layer' }).toBe(base + 2)
      await back()
      await expect(page.locator('.rp-settings')).toHaveCount(0)
      await leave('Atlas', back)
      await choose('Nova')
      await page.reload()
      await leave('Nova', back)
      // Open a direct link from a document outside the app.
      await page.goto('about:blank')
      await page.goto(origin + '/n/' + bots.Atlas)
      await chat('Atlas')
      const direct = await index()
      // iOS would picture this chat as the entry underneath, so the installed
      // app has none and its own swipe opens the list. Safari keeps its step.
      if (mode === 'Home Screen') await edge('app')
      else await back()
      await list()
      assert.equal(await index(), mode === 'Home Screen' ? direct : direct - 1)
      if (mode === 'Home Screen') {
        await choose('Atlas')
        assert.equal(await index(), direct + 1)
        await back()
        await list()
        assert.equal(await index(), direct)
      }
      await expect(button('Atlas')).toHaveAttribute('aria-current', 'page')
    }
    assert.deepEqual(errors, [])
    await context.close()
    console.log('PASS swipe and Back · ' + mode)
  }
} finally {
  await browser?.close()
  server.close()
  server.closeAllConnections()
  runtime.close()
}
