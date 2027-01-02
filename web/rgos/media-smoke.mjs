// Real owner HTTP boundary, disposable host, synthetic microphone and text replies.
import { chromium, expect, webkit } from '@playwright/test'
import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import process from 'node:process'
import { once } from 'node:events'
import { setImmediate } from 'node:timers/promises'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRuntime } from '../../rgos/server/runtime.mjs'
import { createApp } from '../../rgos/server/http.mjs'
import { createAttachments } from '../../rgos/server/attachments.mjs'
import { PROVIDERS } from '../../rgos/server/providers.mjs'
const dir = mkdtempSync(join(tmpdir(), 'rgos-browser-files-'))
const listeners = new Set()
const attachments = createAttachments({
  directory: dir,
  storage: { status: () => ({ state: 'ok', freeBytes: 10 * 1024 ** 3 }) },
})
const prompts = []
const runtime = createRuntime({
  path: ':memory:',
  attachments,
  memoryOptions: { env: {} },
  availability: async () =>
    Object.fromEntries(PROVIDERS.map((id) => [id, { ready: true, reason: 'Simulated' }])),
  runWithFallback: async ([provider], prompt) => {
    prompts.push(prompt)
    return { provider, text: 'Test response for message ' + prompts.length }
  },
  onChange() {
    for (const listener of listeners) listener()
  },
})
const server = createApp({
  runtime,
  attachments,
  push: { publicKey: null },
  dist: process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url)),
  subscribe(listener) {
    listeners.add(listener)
    return () => listeners.delete(listener)
  },
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const url = 'http://127.0.0.1:' + server.address().port
const wk = process.env.RGOS_WEBKIT === '1'
function mockAudio() {
  // Feed the real encoder a synthetic tone. No device, speech service or
  // playback output is connected to this browser profile.
  const tracks = []
  const log = { starts: 0, aborts: 0 }
  let speech, stale
  class Recognition {
    start() {
      if (speech || !this.continuous || !this.interimResults) throw Error('Unexpected recognition')
      speech = { onresult: this.onresult, onerror: this.onerror }
      stale = this.onresult
      log.starts++
    }
    stop() {
      speech = undefined
      this.onend?.()
    }
    abort() {
      log.aborts++
      this.stop()
    }
  }
  const result = (text) => ({ results: [Object.assign([{ transcript: text }], { isFinal: true })] })
  const record = async () => {
    if (window.denyMic) throw new DOMException('Synthetic microphone denial', 'NotAllowedError')
    const context = new AudioContext()
    const output = context.createMediaStreamDestination()
    const signal = context.createOscillator()
    signal.connect(output)
    signal.start()
    await context.resume()
    const track = output.stream.getAudioTracks()[0]
    tracks.push(track)
    const stop = track.stop.bind(track)
    track.stop = () => {
      stop()
      if (context.state !== 'closed') void context.close()
    }
    if (window.deferMic)
      await new Promise((resolve) => {
        window.allowAudio = resolve
      })
    return output.stream
  }
  Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia: record } })
  Object.defineProperties(window, {
    SpeechRecognition: { value: wkSpeech() ? undefined : Recognition, configurable: true },
    webkitSpeechRecognition: { value: wkSpeech() ? Recognition : undefined, configurable: true },
  })
  function wkSpeech() {
    return !navigator.userAgent.includes('Chrome')
  }
  window.testAudio = {
    ready:
      (window.SpeechRecognition ?? window.webkitSpeechRecognition) === Recognition &&
      navigator.mediaDevices.getUserMedia === record,
    status: () => ({
      ...log,
      watching: !!speech,
      live: tracks.filter((t) => t.readyState === 'live').length,
    }),
    say: (text) => speech.onresult(result(text)),
    late: () => stale(result('Forbidden late words')),
    fail: () => speech.onerror({ error: 'not-allowed' }),
  }
}
let browser
try {
  const { threadId } = await runtime.action({ type: 'createBot', name: 'Editor', order: PROVIDERS })
  async function ask(text) {
    await runtime.action({ type: 'send', text, threadId, requestId: crypto.randomUUID() })
    await setImmediate()
  }
  await ask('Aurora launch color is sapphire.')
  // Push the fact beyond the 200 recent messages so the reply cites an older exchange.
  const fillerExchanges = 101
  const seeded = fillerExchanges + 2
  for (let i = 0; i < fillerExchanges; i++) await ask('Filler ' + i)
  await ask('Which color for the Aurora launch?')
  browser = wk
    ? await webkit.launch({ headless: true })
    : await chromium.launch({ headless: true })
  const p = await browser.newPage({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
    serviceWorkers: 'block',
  })
  await p.addInitScript(mockAudio)
  p.setDefaultTimeout(5500)
  const errors = []
  const posts = []
  await p.context().route('**/*', (route) => {
    const request = route.request()
    if (new URL(request.url()).origin !== url) {
      errors.push('External connection attempted')
      return route.abort()
    }
    if (request.method() === 'POST') posts.push(new URL(request.url()).pathname)
    return route.continue()
  })
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text().slice(0, 200))
  })
  const btn = (name) => p.getByRole('button', { name, exact: true })
  const menu = (name) => p.getByRole('menuitem', { name, exact: true })
  const openTool = async (name) => {
    await btn('Chat tools').click()
    await menu(name).click()
  }
  const shot = async (name) => {
    if (process.env.RGOS_SCREENSHOTS)
      await p.screenshot({ animations: 'disabled', path: join(process.env.RGOS_SCREENSHOTS, name + '.png') })
  }
  await p.goto(url + '/n/' + threadId)
  await btn('Earlier messages in context').last().click()
  await shot('earlier')
  await p.getByRole('menuitem', { name: /sapphire/ }).click()
  const focused = p.locator('article[aria-current=location]')
  await focused.filter({ hasText: 'sapphire' }).waitFor()
  await focused.getByRole('button', { name: 'Message actions' }).press('Enter')
  await menu('Exclude exchange from recall').click()
  await btn('Restore').waitFor()
  await p.reload()
  await btn('Restore').click()
  await btn('Restore').waitFor({ state: 'hidden' })
  await btn('Jump to latest').click()
  await openTool('Draw')
  const canvas = p.locator('canvas')
  await btn('Blue pen').click()
  const rect = await canvas.boundingBox()
  await p.mouse.move(rect.x + 25, rect.y + 50)
  await p.mouse.down()
  for (let i = 0; i < 75; i++) await p.mouse.move(rect.x + 25 + i * 3, rect.y + 85 + 30 * Math.sin(i * 0.18))
  await p.mouse.up()
  await btn('Undo stroke').click()
  assert(await btn('Attach drawing').isDisabled())
  await btn('Redo stroke').click()
  await shot('sketch')
  await btn('Attach drawing').click()
  await btn('Remove Sketch.png').waitFor()
  const input = p.getByLabel('Choose attachments')
  await input.setInputFiles({
    name: 'notes.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('private-body'),
  })
  await btn('Remove notes.txt').click()
  await btn('Send').click()
  await btn('View Sketch.png').click()
  await btn('Close chat files').click()
  assert.equal(prompts.length, seeded)
  await openTool('Record voice note')
  assert.equal(await p.evaluate(() => window.testAudio.ready), true, 'Require synthetic input')
  const recorder = p.getByRole('dialog', { name: 'Voice note', exact: true })
  const transcript = recorder.getByRole('textbox', { name: 'Transcript', exact: true })
  const toggle = recorder.getByRole('switch', { name: 'Live transcript' })
  const status = () => p.evaluate(() => window.testAudio.status())
  const loaded = async () => {
    const audio = recorder.getByLabel('Listen to recording')
    await expect.poll(() => audio.evaluate((el) => el.error?.message || el.readyState >= 1)).toBe(true)
  }
  await expect(toggle).toHaveAttribute('aria-checked', 'false')
  await btn('Start recording').click()
  await p.getByText('0:01', { exact: true }).waitFor()
  await btn('Stop recording').click()
  await expect(transcript).toHaveValue('')
  await loaded()
  assert.deepEqual(await status(), { starts: 0, aborts: 0, watching: false, live: 0 })
  await btn('Attach note').click()
  await btn('Send').click()
  await p.locator('article audio').waitFor()
  await p.waitForFunction(() => document.querySelector('article audio')?.readyState >= 1)
  await input.setInputFiles({
    name: 'board.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('private-body'),
  })
  await p.getByLabel('Message', { exact: true }).fill('Review my brief')
  await btn('Send').click()
  await p.locator('article').filter({ hasText: 'Test response for message ' + (seeded + 1) }).waitFor()
  assert.doesNotMatch(prompts.at(-1), /board\.pdf|Sketch\.png|private-body|Voice note/)
  await p.reload()
  await p.getByRole('link', { name: 'Download board.pdf' }).waitFor()
  const received = p.waitForEvent('download')
  await p.getByRole('link', { name: 'Download board.pdf' }).click()
  const downloaded = await received
  assert.equal(downloaded.suggestedFilename(), 'board.pdf')
  assert.equal(await downloaded.failure(), null)
  await shot('media')
  await p.keyboard.press('Control+k')
  const search = p.getByRole('combobox', { name: 'Search chats' })
  await search.fill('board.pdf')
  await search.press('Enter')
  await focused.filter({ hasText: 'board.pdf' }).waitFor()
  await p.setViewportSize({ width: 320, height: 670 })
  const compose = p.getByLabel('Message', { exact: true })
  await compose.fill('My draft')
  const oldPosts = posts.length
  await btn('Record voice message').tap()
  await expect(toggle).toHaveAttribute('aria-checked', 'false')
  await toggle.tap()
  await shot('note-ready')
  await p.evaluate(() => (window.denyMic = true))
  await btn('Start recording').tap()
  await expect(recorder.getByRole('alert')).toContainText('microphone access')
  assert.equal((await status()).starts, 0)
  await p.evaluate(() => (window.denyMic = false))
  await btn('Start recording').tap()
  await btn('Pause recording').waitFor()
  await p.evaluate(() => {
    window.testAudio.say('Speech false start')
    window.testAudio.say('Morning review')
  })
  await expect(recorder).toContainText('Morning review')
  await btn('Pause recording').tap()
  await p.evaluate(() => window.testAudio.late())
  assert.equal((await status()).watching, false)
  await btn('Resume recording').tap()
  await btn('Pause recording').waitFor()
  await p.evaluate(() => window.testAudio.say('at eleven'))
  await expect(recorder).toContainText('Morning review at eleven')
  await p.getByText('0:01', { exact: true }).waitFor()
  await shot('note-recording')
  await btn('Stop recording').tap()
  await expect(transcript).toHaveValue('Morning review at eleven')
  await expect(recorder).toContainText('Editing the text leaves the audio unchanged.')
  await loaded()
  assert.deepEqual(await status(), { starts: 2, aborts: 1, watching: false, live: 0 })
  await p.evaluate(() => window.testAudio.late())
  await expect(transcript).toHaveValue('Morning review at eleven')
  await transcript.fill('x'.repeat(15999))
  await btn('Attach note').tap()
  await expect(recorder.getByRole('alert')).toContainText('Shorten')
  await expect(compose).toHaveValue('My draft')
  await transcript.fill('Morning review at ten')
  await shot('note-review')
  await btn('Attach note').tap()
  await expect(compose).toHaveValue('My draft\n\nMorning review at ten')
  await expect(p.locator('.file-queue')).toContainText('Bots may open files and transcribe audio.')
  assert.equal(posts.length, oldPosts)
  await btn('Send').tap()
  await expect(p.locator('article audio')).toHaveCount(2)
  await expect.poll(() => prompts.length).toBe(seeded + 2)
  assert.match(prompts.at(-1), /Current task: My draft\n\nMorning review at ten/)
  // The current audio attachment is named, but this fixture has no computer to hear it.
  // Never pass the draft transcript, its corrections or the late speech event to the model.
  assert.match(prompts.at(-1), /Voice note\.\w+ could not be transcribed: No computer is connected/)
  assert.doesNotMatch(prompts.at(-1), /eleven|Forbidden late|false start/)
  await btn('Record voice message').tap()
  await toggle.tap()
  await btn('Start recording').tap()
  await btn('Pause recording').waitFor()
  await p.evaluate(() => window.testAudio.fail())
  await expect(recorder).toContainText('Check the transcript')
  await p.getByText('0:01', { exact: true }).waitFor()
  await p.evaluate(() => window.dispatchEvent(new Event('pagehide')))
  await expect(transcript).toHaveValue('')
  await loaded()
  assert.equal((await status()).live, 0)
  await btn('Retake').tap()
  await btn('Pause recording').waitFor()
  await btn('Close recorder').tap()
  await p.evaluate(() => window.testAudio.late())
  assert.equal((await status()).watching, false)
  assert.equal((await status()).live, 0)
  // A microphone approved after dismissal must be released without
  // recording, transcribing or changing the composer.
  await btn('Record voice message').tap()
  await toggle.tap()
  const requests = (await status()).starts
  await p.evaluate(() => (window.deferMic = true))
  await btn('Start recording').tap()
  await p.waitForFunction(() => typeof window.allowAudio === 'function')
  await btn('Close recorder').tap()
  await p.evaluate(() => window.allowAudio())
  await expect.poll(async () => (await status()).live).toBe(0)
  assert.equal((await status()).starts, requests)
  await expect(compose).toHaveValue('')
  assert.equal(prompts.length, seeded + 2)
  for (const width of [320, 390, 1280]) {
    await p.setViewportSize({ width, height: 765 })
    assert(
      await p.evaluate(() =>
        [document.documentElement, document.querySelector('.stream')].every(
          (el) => el.scrollWidth <= el.clientWidth + 1,
        ),
      ),
    )
  }
  assert.deepEqual(errors, [])
  console.log(
    'PASS  Sources, drawing, voice notes, opt-in transcripts, scoped uploads, late permissions, download and file search.',
  )
} finally {
  await browser?.close()
  server.closeAllConnections()
  server.close()
  attachments.close()
  runtime.close()
  rmSync(dir, { recursive: true, force: true })
}
