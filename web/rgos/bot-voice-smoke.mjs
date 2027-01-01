// No native speakers, microphone or accounts. Exercise the production
// settings controls, speech routing and device storage with synthetic voices.
import { chromium, expect, webkit } from '@playwright/test'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import { createApp } from '../../rgos/server/http.mjs'
import { createRuntime } from '../../rgos/server/runtime.mjs'
import { PROVIDERS } from '../../rgos/server/providers.mjs'

function device() {
  const a = { voiceURI: 'device-a', name: 'Mira', lang: 'en-US', default: true, localService: true }
  const b = { voiceURI: 'device-b', name: 'Rowan', lang: 'en-GB', localService: true }
  const c = {
    voiceURI: 'device-c',
    name: 'Inherent very long local voice name for testing small screens',
    lang: 'es-MX',
    localService: true,
  }
  const online = { ...a, voiceURI: 'untrusted', name: 'Online only', localService: false }
  let voices = [online, a, b, c],
    spoken,
    recording
  const log = { samples: [], errors: [], cancels: 0, starts: 0 }
  class Speech {
    constructor(text) {
      this.text = text
    }
  }
  class Input {
    start() {
      if (spoken || recording) log.errors.push('overlap')
      log.starts++
      recording = { onresult: this.onresult, stop: () => this.stop() }
      this.onstart?.()
    }
    abort() {
      this.stop()
    }
    stop() {
      recording = undefined
      this.onend?.()
    }
  }
  const engine = Object.assign(new EventTarget(), {
    getVoices: () => voices,
    speak(value) {
      if (recording || spoken || value.voice?.localService !== true) log.errors.push('wrong speech')
      spoken = value
      log.samples.push([value.voice.name, value.rate, value.text])
    },
    cancel() {
      spoken = undefined
      log.cancels++
    },
  })
  Object.defineProperties(window, {
    speechSynthesis: { value: engine },
    SpeechSynthesisUtterance: { value: Speech },
    SpeechRecognition: { value: Input },
    webkitSpeechRecognition: { value: Input },
  })
  window.voicesFixture = {
    installed: window.speechSynthesis === engine && window.SpeechRecognition === Input,
    log,
    removeAtSubscription() {
      // The system can finish loading its voice list after first render,
      // before the details panel starts receiving change notifications.
      const subscribe = engine.addEventListener.bind(engine)
      engine.addEventListener = (...args) => {
        if (args[0] === 'voiceschanged') {
          engine.addEventListener = subscribe
          this.drop('one')
        }
        subscribe(...args)
      }
    },
    drop(which) {
      voices = which === 'both' ? [online] : [online, a]
      engine.dispatchEvent(new Event('voiceschanged'))
    },
    say() {
      recording.onresult({
        results: [Object.assign([{ transcript: 'Tell me the plan' }], { isFinal: true })],
      })
      recording?.stop()
    },
  }
}
const listeners = new Set()
const runtime = createRuntime({
  path: ':memory:',
  memoryOptions: { env: {} },
  onChange: () => listeners.forEach((fn) => fn()),
  availability: async () => Object.fromEntries(PROVIDERS.map((id) => [id, { ready: true }])),
  runWithFallback: async ([provider]) => ({ provider, text: 'The next show is on Friday.', attempts: [] }),
})
const server = createApp({
  runtime,
  push: { publicKey: null },
  subscribe(fn) {
    listeners.add(fn)
    return () => listeners.delete(fn)
  },
  dist: process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url)),
})
const wk = process.env.RGOS_WEBKIT === '1'
let browser
try {
  const one = await runtime.action({ type: 'createBot', name: 'Ellis', order: ['claude'] })
  const two = await runtime.action({ type: 'createBot', name: 'Uma', order: ['claude'] })
  const group = await runtime.action({
    type: 'createGroup',
    botIds: [one.botId, two.botId],
    title: 'Planning',
  })
  for (const [i, x] of [one, two, group].entries()) {
    await runtime.action({
      type: 'send',
      threadId: x.threadId,
      requestId: 'task-' + i,
      text: 'When is the show?',
      ...(x === group ? { botId: one.botId } : {}),
    })
  }
  await expect
    .poll(async () => (await runtime.snapshot()).runs.filter((r) => r.status === 'done').length)
    .toBe(3)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  browser = await (wk ? webkit : chromium).launch({ headless: true })
  const page = await browser.newPage({
    locale: 'en-US',
    hasTouch: true,
    serviceWorkers: 'block',
    viewport: { width: 1280, height: 820 },
  })
  await page.addInitScript(device)
  const errors = [],
    posts = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.setDefaultTimeout(7000)
  await page.route('**/*', (r) => {
    const req = r.request()
    if (new URL(req.url()).origin !== origin) {
      errors.push('unexpected network')
      return r.abort()
    }
    // Drafts are kept by default. Their key request carries no content.
    const key = new URL(req.url()).pathname === '/api/draft-recovery'
    if (key) assert.equal(req.postData(), '{"action":"unlock"}')
    else if (req.method() === 'POST') posts.push(req.postData())
    return r.continue()
  })
  async function go(bot) {
    await page.goto(origin + '/n/' + bot.threadId)
    await expect(page.locator('article.theirs').last()).toContainText('next show')
    assert.equal(await page.evaluate(() => window.voicesFixture?.installed), true)
  }
  const button = (name, root = page) => root.getByRole('button', { name, exact: true })
  const panel = page.locator('#chat-details')
  const voice = panel.getByRole('combobox', { name: 'Voice', exact: true })
  const speed = panel.getByRole('combobox', { name: 'Speed', exact: true })
  const log = () => page.evaluate(() => window.voicesFixture.log)
  const open = async () => {
    await page.locator('#details-toggle').click()
    await expect(voice).toBeVisible()
  }
  const close = async () => {
    await button('Close', panel).click()
    await expect(panel).toHaveCount(0)
  }
  async function read(name, factor) {
    await button('Message actions', page.locator('article.theirs').last()).press('Enter')
    await page.getByRole('menuitem', { name: 'Read aloud', exact: true }).click()
    await expect(button('Stop reading')).toBeVisible()
    assert.deepEqual((await log()).samples.at(-1), [name, factor, 'The next show is on Friday.'])
    await button('Stop reading').click()
  }
  async function snap(label) {
    await voice.scrollIntoViewIfNeeded()
    assert.ok(await page.locator('.bot-voice').evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
    if (process.env.RGOS_SCREENSHOTS)
      await page.screenshot({
        path: process.env.RGOS_SCREENSHOTS + '/bot-voice-' + label + '.png',
        animations: 'disabled',
      })
  }
  await go(one)
  await open()
  await expect(voice.locator('option')).toHaveCount(4)
  assert.doesNotMatch(await voice.textContent(), /Online only/)
  await voice.selectOption({ label: 'Rowan · en-GB' })
  await speed.selectOption('1.25')
  assert.equal((await log()).samples.length, 0)
  await button('Preview voice').click()
  assert.deepEqual((await log()).samples.at(-1).slice(0, 2), ['Rowan', 1.25])
  await button('Stop voice preview').click()
  await snap('desktop')
  await close()
  await page.setViewportSize({ width: 320, height: 650 })
  await go(one)
  await open()
  await expect(voice.locator('option:checked')).toHaveText('Rowan · en-GB')
  await expect(speed).toHaveValue('1.25')
  await snap('phone')
  await button('Preview voice').tap()
  await close()
  assert.equal((await log()).starts, 0)
  assert.equal((await log()).cancels, 1)
  await read('Rowan', 1.25)
  await go(two)
  await read('Mira', 1)
  await go(group)
  await read('Rowan', 1.25)
  assert.deepEqual(posts, [])
  await go(one)
  const call = page.getByRole('dialog', { name: 'Voice call' })
  await button('Call Ellis').tap()
  await button('Start call', call).tap()
  await expect(call.getByRole('status')).toHaveText('Listening')
  await page.evaluate(() => window.voicesFixture.say())
  await expect(call.getByRole('status')).toHaveText('Reading reply')
  assert.deepEqual((await log()).samples.at(-1).slice(0, 2), ['Rowan', 1.25])
  assert.equal(posts.length, 1)
  assert.doesNotMatch(posts[0], /device-b|Rowan|en-GB|speed/)
  await button('End call', call).tap()
  await page.evaluate(() => window.voicesFixture.removeAtSubscription())
  await open()
  await expect(panel).toContainText('selected voice is unavailable')
  await button('Preview voice').tap()
  assert.deepEqual((await log()).samples.at(-1).slice(0, 2), ['Mira', 1.25])
  await page.evaluate(() => window.voicesFixture.drop('both'))
  await expect(panel).toContainText('No on-device voices')
  await expect(voice).toHaveCount(0)
  assert.deepEqual((await log()).errors, [])
  assert.deepEqual(errors, [])
  console.log(
    'PASS device voice selector, local preview, speed, persistence, group author, call, missing voices, phone, no network voice data · ' +
      (wk ? 'WebKit' : 'Chromium'),
  )
} finally {
  await browser?.close()
  server.close()
  server.closeAllConnections()
  runtime.close()
}
