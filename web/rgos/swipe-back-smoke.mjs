// A system edge swipe is already animated by the browser. Afterwards the list
// must simply be there: no frame of the chat, no second slide. The browser's
// own picture cannot run here, so its popstate flag is set on a real traversal.
// RGOS_WEBKIT=1 runs the same checks in WebKit.
import { chromium, webkit, expect } from '@playwright/test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { createApp } from '../../rgos/server/http.mjs'
import { createRuntime } from '../../rgos/server/runtime.mjs'

const useWebKit = process.env.RGOS_WEBKIT === '1'
const runtime = createRuntime({
  path: ':memory:',
  memoryOptions: { env: {} },
  availability: async () => ({ claude: { ready: true, reason: '' } }),
  runWithFallback: async () => ({ provider: 'claude', text: 'Fixture answer', attempts: [] }),
})
const server = createApp({
  runtime, push: { publicKey: null }, subscribe: () => () => {},
  dist: process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url)),
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
let browser
const failed = []
try {
  const bots = {}
  for (const name of ['Nova', 'Atlas'])
    bots[name] = (await runtime.action({ type: 'createBot', name, order: ['claude'] })).threadId
  browser = await (useWebKit ? webkit.launch() : chromium.launch({ channel: 'chrome', headless: true }))
  for (const mode of ['iPhone app', 'Android', 'narrow Mac window']) {
    const touch = mode !== 'narrow Mac window'
    const iPhone = mode === 'iPhone app'
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 }, hasTouch: touch, isMobile: touch, serviceWorkers: 'block',
    })
    context.setDefaultTimeout(6000)
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    await page.addInitScript((iPhone) => {
      if (iPhone) Object.defineProperty(navigator, 'standalone', { value: true })
      window.flag = false
      window.addEventListener('popstate', (event) => {
        Object.defineProperty(event, 'hasUAVisualTransition', { value: window.flag })
        window.popped = true
      }, true)
      // Every drawn frame: where the chat is, what is under the left side.
      window.record = () => {
        window.seen = []
        window.popped = false
        const frame = () => {
          const main = document.querySelector('.workspace > main')
          window.seen.push({
            popped: window.popped,
            left: Math.round(main.getBoundingClientRect().left),
            list: !!document.elementFromPoint(150, 420)?.closest('.roster'),
            moving: main.getAnimations().length > 0 || 'moving' in main.parentElement.dataset,
          })
          window.next = requestAnimationFrame(frame)
        }
        frame()
      }
      window.stopped = () => (cancelAnimationFrame(window.next), window.seen)
    }, iPhone)
    const field = page.getByRole('textbox', { name: 'Message', exact: true })
    const inert = () => page.locator('.workspace > main').evaluate((el) => el.inert)
    const at = async (list) => {
      await expect.poll(inert).toBe(list)
      await expect(page.locator('.workspace[data-moving]')).toHaveCount(0)
    }
    const choose = async (name) => {
      await page.getByRole('navigation', { name: 'Chat list' }).getByRole('button', { name, exact: true }).click()
      await at(false)
      await expect(field).toHaveAttribute('placeholder', new RegExp(name))
    }
    const drag = (moves, end) => page.evaluate(({ moves, end }) => {
      const target = document.elementFromPoint(2, 410)
      return [['touchstart', 2], ...moves.map((x) => ['touchmove', x]), ...(end ? [[end, moves.at(-1)]] : [])].map(([type, x]) => {
        const event = new Event(type, { bubbles: true, cancelable: true })
        const point = { identifier: 1, target, clientX: x, clientY: 410 }
        Object.defineProperties(event, { touches: { value: /end|cancel/.test(type) ? [] : [point] }, changedTouches: { value: [point] } })
        target.dispatchEvent(event)
        return event.defaultPrevented
      })
    }, { moves, end })
    const travel = async (by, flag, list) => {
      await page.evaluate(({ by, flag }) => {
        window.flag = flag
        window.record()
        requestAnimationFrame(() => history.go(by))
      }, { by, flag })
      await expect.poll(() => page.evaluate(() => window.popped)).toBe(true)
      await at(list)
      await page.waitForTimeout(450)
      const frames = (await page.evaluate(() => window.stopped())).filter((f) => f.popped)
      assert.ok(frames.length > 5, 'enough frames: ' + frames.length)
      return frames
    }
    const once_ = (frames, list, what) => {
      const wrong = frames.filter((f) => f.moving || f.list !== list || (list ? f.left < 300 : f.left !== 0))
      assert.equal(wrong.length, 0, `${what}: ${wrong.length} wrong frames of ${frames.length}, chat at ${wrong.map((f) => f.left).join(', ')}`)
    }
    const check = async (name, run) => {
      try {
        await run()
        console.log('PASS ' + mode + ' · ' + name)
      } catch (error) {
        failed.push(mode + ' · ' + name)
        console.log('FAIL ' + mode + ' · ' + name + '\n  ' + error.message.split('\n')[0])
      }
    }
    const fresh = async () => {
      await page.goto('about:blank')
      await page.goto(origin + '/')
      await page.evaluate(() => { localStorage.clear(); sessionStorage.clear() })
      await page.goto('about:blank')
      await page.goto(origin + '/')
      await at(true)
    }
    await check('swiped back: the list at once, then forward: the chat at once', async () => {
      await fresh()
      await choose('Atlas')
      await field.fill('Unsent words')
      once_(await travel(-1, true, true), true, 'back')
      once_(await travel(1, true, false), false, 'forward')
      assert.equal(await field.inputValue(), 'Unsent words')
      once_(await travel(-1, true, true), true, 'back again')
      await choose('Nova')
      once_(await travel(-1, true, true), true, 'back from another chat')
    })
    await check('a Back the browser did not animate slides exactly once', async () => {
      await fresh()
      await choose('Atlas')
      const frames = await travel(-1, false, true)
      assert.ok(frames.some((f) => f.moving), 'the app slides')
      assert.ok(frames.every((f, i) => !i || f.left >= frames[i - 1].left - 1), 'one way only: ' + frames.map((f) => f.left))
      const from = frames.findIndex((f) => f.moving)
      const to = frames.findLastIndex((f) => f.moving)
      assert.ok(frames.slice(from, to).every((f) => f.moving), 'one slide')
    })
    if (iPhone) {
      await check('the system takes a slow edge swipe: the app never moves the chat', async () => {
        await fresh()
        await choose('Atlas')
        assert.deepEqual(await drag([8, 14, 20]), [false, false, false, false])
        assert.equal(await page.locator('.workspace > main').evaluate((el) => el.getBoundingClientRect().left), 0)
        await drag([8, 14, 20], 'touchcancel')
        // Even where the browser does not set its flag.
        once_(await travel(-1, false, true), true, 'after a taken touch')
      })
      await check('opened straight into a chat: no step back to a picture of it', async () => {
        await page.goto('about:blank')
        await page.goto(origin + '/n/' + bots.Nova)
        await at(false)
        const length = await page.evaluate(() => history.length)
        assert.deepEqual(await page.evaluate(() => [history.state.phone, history.state.step]), ['chat', 0])
        await drag([30, 200, 300], 'touchend')
        await at(true)
        assert.equal(await page.evaluate(() => history.state.phone), 'list')
        assert.equal(await page.evaluate(() => history.length), length)
        await choose('Atlas')
        assert.equal(await page.evaluate(() => history.length), length + 1)
        once_(await travel(-1, true, true), true, 'back after choosing')
      })
    }
    assert.deepEqual(errors, [])
    await context.close()
  }
} finally {
  await browser?.close()
  server.close()
  server.closeAllConnections()
  runtime.close()
}
if (failed.length) {
  console.error(failed.length + ' failed')
  process.exitCode = 1
}
