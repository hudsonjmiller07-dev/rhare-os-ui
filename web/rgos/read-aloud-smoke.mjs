// Isolated production chat and in-memory SpeechSynthesis replacement. No
// microphone, native voice, speaker, model, or external resource is used.
import { chromium, devices, expect, webkit } from '@playwright/test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { createApp } from '../../rgos/server/http.mjs'
import { createRuntime } from '../../rgos/server/runtime.mjs'
import { PROVIDERS } from '../../rgos/server/providers.mjs'

function mockSpeech() {
  const local = {
    voiceURI: 'local',
    name: 'Local test voice',
    lang: 'en-US',
    localService: true,
    default: false,
  }
  const remote = {
    voiceURI: 'remote',
    name: 'Internet voice',
    lang: 'en-US',
    localService: false,
    default: true,
  }
  const unverified = { voiceURI: 'incomplete', name: 'Unknown voice', lang: 'en-US', default: true }
  const log = { spoken: [], cancel: 0, pause: 0, resume: 0 }
  let speech,
    late,
    available = false
  const engine = Object.assign(new EventTarget(), {
    paused: false,
    getVoices: () => (available ? [remote, unverified, local] : [remote, unverified]),
    speak(value) {
      if (value.voice !== local || value.voice?.localService !== true) throw Error('Unexpected remote voice')
      speech = value
      late = speech.onend
      log.spoken.push(value.text)
    },
    pause() {
      this.paused = true
      log.pause++
    },
    resume() {
      this.paused = false
      log.resume++
    },
    cancel() {
      speech = undefined
      log.cancel++
    },
  })
  class Utterance {
    constructor(text) {
      this.text = text
    }
  }
  Object.defineProperty(window, 'speechSynthesis', { value: engine })
  Object.defineProperty(window, 'SpeechSynthesisUtterance', { value: Utterance })
  window.readerFixture = {
    installed: window.speechSynthesis === engine && window.SpeechSynthesisUtterance === Utterance,
    log,
    voices(on) {
      available = on
      engine.dispatchEvent(new Event('voiceschanged'))
    },
    finish() {
      const old = speech
      speech = undefined
      old?.onend?.()
    },
    late() {
      late?.()
    },
    fail() {
      speech?.onerror?.({ error: 'private detail' })
    },
    hidden(on) {
      Object.defineProperty(document, 'hidden', { value: on, configurable: true })
      document.dispatchEvent(new Event('visibilitychange'))
    },
  }
}

const word = 'q'.repeat(179) + '📚' + 's'.repeat(76)
const answer =
  '**Morning report**\n\n[Review the notes](https://example.invalid/hidden-link).\n\n' +
  word +
  '\n\n' +
  'Twelve orders are ready. '.repeat(30) +
  'End of answer.\n\n<speak>Visible text</speak>'
const runtime = createRuntime({
  path: ':memory:',
  memoryOptions: { env: {} },
  availability: async () => Object.fromEntries(PROVIDERS.map((id) => [id, { ready: true }])),
  runWithFallback: async ([provider]) => ({ provider, text: answer, attempts: [] }),
})
const server = createApp({
  runtime,
  push: { publicKey: null },
  subscribe: () => () => {},
  dist: process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url)),
})
let browser
try {
  const { threadId } = await runtime.action({ type: 'createBot', name: 'Ada', order: ['claude'] })
  await runtime.action({ type: 'createBot', name: 'Bea', order: ['claude'] })
  await runtime.action({ type: 'send', threadId, requestId: 'reader-fixture', text: 'Synthetic prompt' })
  await expect.poll(async () => (await runtime.snapshot()).runs[0]?.status).toBe('done')
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  const useWebKit = process.env.RGOS_WEBKIT === '1'
  browser = useWebKit
    ? await webkit.launch({ headless: true })
    : await chromium.launch({ headless: true })
  const page = await browser.newPage({
    ...(useWebKit ? { userAgent: devices['iPhone 13'].userAgent } : {}),
    viewport: { width: 345, height: 710 },
    hasTouch: true,
    isMobile: true,
    serviceWorkers: 'block',
    locale: 'en-US',
  })
  const errors = []
  page.setDefaultTimeout(6500)
  page.on('pageerror', (error) => errors.push(error.message))
  await page.context().route('**/*', (route) => {
    // Drafts are kept by default. Their key request carries no text or files.
    const sent = route.request()
    if (sent.url() === origin + '/api/draft-recovery' && sent.postData() === '{"action":"unlock"}')
      return route.continue()
    if (new URL(route.request().url()).origin === origin && route.request().method() === 'GET')
      return route.continue()
    errors.push('Unexpected request')
    return route.abort()
  })
  await page.addInitScript(mockSpeech)
  await page.goto(origin + '/n/' + threadId)
  assert.equal(
    await page.evaluate(() => window.readerFixture?.installed),
    true,
    'Refuse to run without simulated audio',
  )
  const log = () => page.evaluate(() => window.readerFixture.log)
  const voices = (on) => page.evaluate((value) => window.readerFixture.voices(value), on)
  const button = (name, root = page) => root.getByRole('button', { name, exact: true })
  const open = (index = 1) => button('Message actions', page.getByRole('article').nth(index)).press('Enter')
  const menu = page.getByRole('menuitem', { name: 'Read aloud', exact: true })
  const unavailable = async (index = 1) => {
    await open(index)
    await expect(page.getByRole('menuitem', { name: 'Copy message', exact: true })).toBeVisible()
    await expect(menu).toHaveCount(0)
    await page.getByRole('menuitem', { name: 'Copy message', exact: true }).press('Escape')
    await expect(page.locator('.menu')).toHaveCount(0)
  }
  const player = page.getByRole('group', { name: 'Read aloud', exact: true })
  const read = async () => {
    await open()
    await menu.tap()
    await expect(player).toContainText('Local test voice')
    await expect(page.locator('.menu')).toHaveCount(0)
  }
  const capture = async (name) => {
    assert.ok(await player.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
    if (process.env.RGOS_SCREENSHOTS)
      await page.screenshot({
        animations: 'disabled',
        path: process.env.RGOS_SCREENSHOTS + '/aloud-' + name + '.png',
      })
  }
  await expect(page.getByRole('article')).toHaveCount(2)
  await unavailable()
  await voices(true)
  await unavailable(0)
  assert.equal((await log()).spoken.length, 0)
  await read()
  assert.equal((await log()).spoken.length, 1)
  await capture('playing')
  await button('Pause reading').tap()
  await expect(player.getByRole('status')).toHaveText('Paused')
  await capture('paused')
  await button('Resume reading').tap()
  assert.equal((await log()).pause, 1)
  assert.equal((await log()).resume, 1)
  await page.evaluate(() => window.readerFixture.finish())
  assert.equal((await log()).spoken.length, 2)
  await button('Pause reading').tap()
  // A mobile speech engine may finish its current utterance during pause.
  await page.evaluate(() => window.readerFixture.finish())
  assert.equal((await log()).spoken.length, 2)
  await button('Resume reading').tap()
  assert.equal((await log()).spoken.length, 3)
  await button('Stop reading').tap()
  await page.evaluate(() => window.readerFixture.late())
  await expect(player).toHaveCount(0)
  assert.equal((await log()).spoken.length, 3)
  assert.equal((await log()).cancel, 1)

  // Finish all chunks and verify that splitting didn't drop any text.
  await read()
  await page.evaluate(() => {
    for (let i = 0; i < 40; i++) window.readerFixture.finish()
  })
  await expect(player).toHaveCount(0)
  const spoken = (await log()).spoken.slice(3)
  assert.ok(spoken.length > 3 && spoken.every((s) => s.length <= 180 && s.isWellFormed()))
  const text = spoken.join('')
  assert.match(text, /Morning report[\s\S]*Review the notes/)
  assert.ok(text.includes(word))
  assert.equal(text.match(/Twelve orders are ready/g).length, 30)
  assert.match(text, /End of answer/)
  assert.doesNotMatch(text, /hidden-link|<speak>|\*\*/)
  await read()
  await voices(false)
  await expect(player.getByRole('alert')).toContainText('on-device voice')
  await button('Dismiss reading error').tap()
  await unavailable()
  await voices(true)
  await read()
  await page.evaluate(() => window.readerFixture.fail())
  await expect(player.getByRole('alert')).toContainText('on-device voice')
  await expect(player).not.toContainText('private detail')
  await button('Dismiss reading error').tap()

  await read()
  const before = await log()
  await page.evaluate(() => window.readerFixture.hidden(true))
  await expect(player).toHaveCount(0)
  await page.evaluate(() => {
    window.readerFixture.hidden(false)
    window.readerFixture.late()
  })
  assert.equal((await log()).cancel, before.cancel + 1)
  assert.equal((await log()).spoken.length, before.spoken.length)
  await read()
  await button('Chat tools').tap()
  await page.getByRole('menuitem', { name: 'Read a document' }).tap()
  await expect(player).toHaveCount(0)
  await button('Close', page.getByRole('dialog')).tap()
  await page.setViewportSize({ width: 1280, height: 800 })
  await read()
  const previous = await log()
  await button('Bea', page.locator('.roster')).tap()
  await expect(player).toHaveCount(0)
  assert.equal((await log()).cancel, previous.cancel + 1)
  await page.evaluate(() => window.readerFixture.late())
  assert.equal((await log()).spoken.length, previous.spoken.length)
  assert.deepEqual(errors, [])
  console.log(
    'PASS  Mock local-only narration, controls, split answers, errors, tool changes, navigation and visibility.',
  )
} finally {
  await browser?.close()
  server.closeAllConnections()
  server.close()
  runtime.close()
}
