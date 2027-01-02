// Production UI and worker on loopback with synthetic speech and model replies.
import { chromium, expect, webkit } from '@playwright/test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { createRuntime } from '../../rgos/server/runtime.mjs'
import { createApp } from '../../rgos/server/http.mjs'
import { PROVIDERS } from '../../rgos/server/providers.mjs'

const listeners = new Set()
const calls = []
const runtime = createRuntime({
  path: ':memory:',
  memoryOptions: { env: {} },
  onChange: () => listeners.forEach((fn) => fn()),
  availability: async () => Object.fromEntries(PROVIDERS.map((id) => [id, { ready: true }])),
  runWithFallback: async ([provider]) => {
    calls.push(provider)
    return { provider, text: JSON.stringify({ text: 'Received.', reaction: '👍' }) }
  },
})
const server = createApp({
  runtime,
  subscribe: (fn) => (listeners.add(fn), () => listeners.delete(fn)),
  push: { publicKey: null },
  dist: process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url)),
})
let browser
try {
  const { threadId } = await runtime.action({
    type: 'createBot', name: 'Design and editorial coordinator', order: ['claude', 'chatgpt'],
    appearance: { version: null, confirmed: true, color: '#3064d8', shape: 'Rounded', letters: 'DC' },
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  const engine = process.env.RGOS_WEBKIT === '1' ? webkit : chromium
  browser = await engine.launch({ headless: true })
  const errors = []
  const sends = []
  const screenshot = async (page, name) => {
    if (process.env.RGOS_SCREENSHOTS)
      await page.screenshot({ path: process.env.RGOS_SCREENSHOTS + '/' + name + '.png', animations: 'disabled' })
  }
  for (const width of [1150, 390, 320]) {
    const phone = width < 700
    const page = await browser.newPage({
      isMobile: phone, hasTouch: phone, serviceWorkers: 'block', viewport: { width, height: 770 },
    })
    page.setDefaultTimeout(5000)
    page.on('pageerror', (error) => errors.push(error.message))
    await page.route('**/*', (route) => {
      const req = route.request()
      const url = new URL(req.url())
      if (url.origin !== origin) return route.abort()
      if (url.pathname === '/api/action' && req.postDataJSON().type === 'send') sends.push(req.postDataJSON())
      return route.continue()
    })
    await page.addInitScript(() => {
      window.SpeechRecognition = class {
        start() { window.mic = this }
        stop() { this.onend() }
        abort() { this.onend() }
      }
    })
    await page.goto(origin + '/n/' + threadId)
    const composer = page.locator('.composer')
    const field = composer.locator('textarea')
    const model = composer.getByRole('button', { name: /^Model: / })
    const mic = composer.getByRole('button', { name: 'Dictate message' })
    const tap = (button) => phone ? button.tap() : button.click()
    await expect(model).toBeVisible()
    await expect(page.locator('.who-toggle .who-large .avatar')).toHaveCSS('border-radius', '50%')
    // Each device sees the choice left by the last one. Return to Auto
    // explicitly for the same selection and dictation exercise at each size.
    const picker = page.locator('.mc-popup')
    const auto = picker.getByRole('button', { name: 'Auto', exact: true })
    if (phone) {
      await expect(model).toHaveAccessibleName('Model: ChatGPT')
      await tap(model)
      await expect(auto).toHaveAttribute('aria-pressed', 'false')
      await tap(auto)
      await expect(picker).toHaveCount(0)
    }
    await expect(model).toHaveAccessibleName('Model: Auto')
    // Auto has the plain chip mark and its name, never a provider's logo.
    await expect(model.locator('svg.lucide-cpu')).toBeVisible()
    await expect(model.locator('.provider-logo')).toHaveCount(0)
    await expect(model).toHaveText('Auto')
    const bounds = await model.boundingBox()
    const dictation = await mic.boundingBox()
    assert(bounds.width >= 28 && bounds.x + bounds.width <= dictation.x + 1)
    assert(Math.abs(bounds.y + bounds.height / 2 - dictation.y - dictation.height / 2) < 4)
    await tap(model)
    await expect(picker).toBeVisible()
    await expect(auto).toHaveAttribute('aria-pressed', 'true')
    await expect(auto).toHaveAttribute('title', /^(Auto · )?Use the bot’s default order$/)
    await expect(auto.locator('svg')).toBeVisible()
    // Auto starts with the first plan in this bot's order, so its tab is open.
    const tabs = picker.getByRole('group', { name: 'Connected providers' })
    await expect(tabs.getByRole('button', { name: 'Claude', exact: true })).toHaveAttribute('aria-pressed', 'true')
    const claude = picker.getByRole('button', { name: 'Claude default', exact: true })
    await expect(claude).toHaveAttribute('aria-pressed', 'false')
    // Measure where it rests, not partway through its opening movement.
    await picker.evaluate((el) => Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished)))
    const rect = await picker.boundingBox()
    assert(rect.x >= 0 && rect.x + rect.width <= width + 1 && rect.y >= 0 && rect.y + rect.height <= 771)
    await screenshot(page, 'model-' + width)
    await tap(tabs.getByRole('button', { name: 'ChatGPT', exact: true }))
    // Looking at another plan must not choose it.
    await expect(auto).toHaveAttribute('aria-pressed', 'true')
    await tap(picker.getByRole('button', { name: 'ChatGPT default', exact: true }))
    await expect(picker).toHaveCount(0)
    await expect(model).toHaveAccessibleName('Model: ChatGPT')
    await expect(model).toHaveText('ChatGPT')
    await expect(model.locator('.provider-logo.chatgpt')).toBeVisible()
    const prefix = 'Check the timeline on device ' + width + '.'
    await field.fill(prefix)
    const before = sends.length
    await tap(mic)
    await tap(page.getByRole('button', { name: 'Start', exact: true }))
    const result = (final, interim) => page.evaluate(({ final, interim }) => {
      const results = final.map((transcript) => Object.assign([{ transcript }], { isFinal: true }))
      if (interim) results.push(Object.assign([{ transcript: interim }], { isFinal: false }))
      window.mic.onresult({ results })
    }, { final, interim })
    await result([], 'read it')
    // A Mac writes the words in the box. A phone shows them above its buttons.
    if (phone) await expect(page.locator('.vmsg-words')).toContainText('read it')
    await expect(field).toHaveValue(phone ? prefix : prefix + ' read it')
    await screenshot(page, 'dictation-' + width)
    await result(['Read the draft.'], 'include')
    await result(['Read the draft.', 'Include Tuesday.', 'Keep Friday.'])
    await tap(page.getByRole('button', { name: phone ? 'Edit before sending' : 'Stop dictation' }))
    const expected = prefix + ' Read the draft. Include Tuesday. Keep Friday.'
    await expect(field).toHaveValue(expected)
    assert.equal(sends.length, before)
    await tap(composer.getByRole('button', { name: 'Send', exact: true }))
    await expect.poll(() => sends.length).toBe(before + 1)
    assert.equal(sends.at(-1).model, 'chatgpt')
    assert.equal(sends.at(-1).text, expected)
    await expect.poll(async () => (await runtime.snapshot()).messages.filter((m) => !m.botId).at(-1)?.text).toBe(expected)
    await expect(model).toHaveAccessibleName('Model: ChatGPT')
    await expect(model.locator('.provider-logo.chatgpt')).toBeVisible()
    await expect(model).toHaveText('ChatGPT')
    const reaction = page.locator('.mine .rx-strip button').last()
    await expect(reaction).toBeVisible()
    await expect.poll(() => calls.length).toBe(before + 1)
    assert.equal(calls.at(-1), 'chatgpt')
    await screenshot(page, 'sent-' + width)
    const tip = page.locator('.hover-label')
    if (!phone) {
      for (const trigger of [
        page.locator('.sb-profile'), page.locator('.sb-foot [aria-label="Connect apps"]'),
        composer.getByRole('button', { name: 'More actions' }), mic, model, reaction,
      ]) {
        const initial = await trigger.boundingBox()
        await trigger.hover()
        await expect(tip).toBeVisible()
        await expect(tip).toHaveCSS('pointer-events', 'none')
        const box = await tip.boundingBox()
        assert(box.width <= 281 && box.height <= 100 && box.x >= 7 && box.y >= 7)
        assert(box.x + box.width <= width - 7 && box.y + box.height <= 763)
        assert.deepEqual(await trigger.boundingBox(), initial)
        await expect(page.locator('.hover-label[popover]')).toHaveCount(0)
      }
      await expect(tip).toContainText('Design and editorial coordinator')
      await screenshot(page, 'reaction-tooltip')
      await field.hover()
      await expect(tip).toHaveCount(0)
      // Simulate a large list of participants near the window edge.
      await reaction.evaluate((button) => button.title = 'Participant '.repeat(100))
      await reaction.hover()
      await expect(tip).toBeVisible()
      const long = await tip.boundingBox()
      assert(long.height <= 190 && long.x >= 7 && long.x + long.width <= width - 7)
      await page.setViewportSize({ width: 800, height: 500 })
      await expect(tip).toHaveCount(0)
      // Agreed to once on this device.
      await tap(mic)
      await result(['Keep this'], 'last phrase')
      await tap(page.getByRole('button', { name: 'Stop dictation' }))
      await expect(field).toHaveValue('Keep this last phrase')
      await expect(page.getByRole('alert')).toContainText('Check the last words')
      assert.equal(sends.length, before + 1)
    } else {
      await expect(tip).toHaveCount(0)
    }
    await page.close()
  }
  assert.deepEqual(errors, [])
  console.log('PASS bounded hover labels, saved model selection and manual reset, full multi-part dictation and delivery.')
} finally {
  await browser?.close()
  server.closeAllConnections()
  server.close()
  runtime.close()
}
