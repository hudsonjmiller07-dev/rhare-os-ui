// Production app, in-memory owner, fake subscriptions and fully simulated
// speech APIs. No microphone, speakers, model account or outside connection.
import { chromium, devices, expect, webkit } from '@playwright/test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { createApp } from '../../rgos/server/http.mjs'
import { createRuntime } from '../../rgos/server/runtime.mjs'
import { PROVIDERS } from '../../rgos/server/providers.mjs'

function mockSpeech() {
  const log = { started: 0, cancelled: 0, aborted: 0, spoken: [], problems: [] }
  let mic, lateMic, utterance, lateSpeech
  const local = { name: 'Fixture', voiceURI: 'local', lang: 'en-US', localService: true }
  const remote = { ...local, name: 'Remote', voiceURI: 'remote', localService: false, default: true }
  let localAvailable = false
  class Recognition {
    start() {
      if (mic || utterance || document.hidden || this.continuous !== false || this.lang !== 'en-US')
        log.problems.push('Unexpected microphone start')
      log.started++
      mic = { onresult: this.onresult, onerror: this.onerror, stop: () => this.stop() }
      lateMic = [this.onresult, this.onend]
      this.onstart()
    }
    abort() {
      log.aborted++
      mic = undefined
      this.onend?.()
    }
    stop() {
      mic = undefined
      this.onend?.()
    }
  }
  class Speech {
    constructor(value) {
      this.text = value
    }
  }
  const engine = Object.assign(new EventTarget(), {
    getVoices: () => (localAvailable ? [remote, local] : [remote]),
    speak(value) {
      if (mic || utterance || value.voice !== local || document.hidden) log.problems.push('Unsafe playback')
      log.spoken.push(value.text)
      utterance = value
      lateSpeech = value.onend
    },
    cancel() {
      log.cancelled++
      utterance = undefined
    },
  })
  Object.defineProperty(engine, 'speaking', { get: () => !!utterance })
  const prefixed = /iPhone/.test(navigator.userAgent)
  const recognition = prefixed ? 'webkitSpeechRecognition' : 'SpeechRecognition'
  Object.defineProperties(window, {
    SpeechRecognition: { value: prefixed ? undefined : Recognition, configurable: true },
    webkitSpeechRecognition: { value: prefixed ? Recognition : undefined, configurable: true },
    speechSynthesis: { value: engine },
    SpeechSynthesisUtterance: { value: Speech },
  })
  const event = (text, final) => ({
    results: text.split('|').map((transcript) => Object.assign([{ transcript }], { isFinal: final })),
  })
  window.voiceTest = {
    installed:
      window[recognition] === Recognition &&
      window.speechSynthesis === engine &&
      window.SpeechSynthesisUtterance === Speech,
    log,
    voices(on) {
      localAvailable = on
      engine.dispatchEvent(new Event('voiceschanged'))
    },
    hide(hidden) {
      Object.defineProperty(document, 'hidden', { value: hidden, configurable: true })
      document.dispatchEvent(new Event('visibilitychange'))
    },
    say(text, final = true, end = true) {
      mic.onresult(event(text, final))
      if (end) mic.stop()
    },
    micError() {
      mic.onerror({ error: 'not-allowed' })
    },
    late() {
      lateMic[0](event('must never be sent', true))
      lateMic[1]()
      lateSpeech?.()
    },
    latePlayback() {
      lateSpeech?.()
    },
    finish(fail = false) {
      const current = utterance
      utterance = undefined
      if (fail) current.onerror({ error: 'private fixture detail' })
      else current.onend()
    },
  }
}
const observers = new Set()
const queue = []
const runtime = createRuntime({
  path: ':memory:',
  memoryOptions: { env: {} },
  onChange: () => observers.forEach((fn) => fn()),
  availability: async () => Object.fromEntries(PROVIDERS.map((id) => [id, { ready: true }])),
  runWithFallback: async ([provider]) => {
    const text = await queue.shift()
    if (text === 'quota') throw Object.assign(Error(), { code: 'quota' })
    if (!text) throw Error('Unexpected simulated request')
    return { provider, text, attempts: [] }
  },
})
const server = createApp({
  runtime,
  push: { publicKey: null },
  subscribe(fn) {
    observers.add(fn)
    return () => observers.delete(fn)
  },
  dist: process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url)),
})
let browser
try {
  const { botId, threadId } = await runtime.action({
    type: 'createBot',
    name: 'Ada',
    order: ['claude', 'chatgpt'],
  })
  const other = await runtime.action({ type: 'createBot', name: 'Bea', order: ['claude'] })
  const group = await runtime.action({ type: 'createGroup', title: 'Group', botIds: [botId, other.botId] })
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
  const sent = []
  const answers = []
  const stopped = []
  page.setDefaultTimeout(7500)
  page.on('pageerror', (error) => errors.push(error.message))
  await page.context().route('**/*', async (route) => {
    const req = route.request()
    const url = new URL(req.url())
    // Drafts are kept by default. Their key request carries no text or files.
    if (req.url() === origin + '/api/draft-recovery' && req.postData() === '{"action":"unlock"}')
      return route.continue()
    if (url.origin === origin) {
      if (req.method() === 'GET') return route.continue()
      if (
        req.method() === 'POST' &&
        url.pathname === '/api/action' &&
        req.postDataJSON().type === 'answerQuestions'
      ) {
        answers.push(req.postDataJSON())
        return route.continue()
      }
      if (req.method() === 'POST' && url.pathname === '/api/action' && req.postDataJSON().type === 'stop') {
        stopped.push(req.postDataJSON())
        return route.continue()
      }
      if (req.method() === 'POST' && url.pathname === '/api/action' && req.postDataJSON().type === 'send') {
        const payload = req.postDataJSON()
        sent.push(payload)
        if (sent.length === 1) {
          // Push a later answer from the same bot into this same direct chat
          // before the send response arrives. Only the original may be spoken.
          const response = await route.fetch()
          queue.push('Unrelated answer')
          const otherRun = await runtime.action({
            type: 'send',
            threadId,
            text: 'Other device',
            requestId: 'other-device',
          })
          await expect
            .poll(async () => (await runtime.snapshot()).runs.find((r) => r.id === otherRun.runId)?.status)
            .toBe('done')
          return route.fulfill({ response })
        }
        return route.continue()
      }
    }
    errors.push('Unexpected request')
    return route.abort()
  })
  await page.addInitScript(mockSpeech)
  await page.goto(origin + '/n/' + threadId)
  assert.equal(await page.evaluate(() => window.voiceTest?.installed), true, 'Require simulated speech')
  const button = (name, root = page) => root.getByRole('button', { name, exact: true })
  const dialog = page.getByRole('dialog', { name: 'Voice mode' })
  const click = (name) => button(name, dialog).tap()
  const status = (name) => expect(dialog.getByRole('status')).toHaveText(name)
  const toggle = dialog.getByRole('switch', { name: 'Hands-free' })
  const log = () => page.evaluate(() => window.voiceTest.log)
  const sim = (name, ...args) =>
    page.evaluate(([key, ...args]) => window.voiceTest[key](...args), [name, ...args])
  const snap = async (name, panel = dialog) => {
    assert.ok(
      await panel.evaluate(
        (el) =>
          el.scrollWidth <= el.clientWidth + 1 &&
          [...el.querySelectorAll('button')].every(
            (b) => b.getBoundingClientRect().right <= innerWidth && b.scrollWidth <= b.clientWidth + 1,
          ),
      ),
    )
    if (process.env.RGOS_SCREENSHOTS)
      await page.screenshot({
        animations: 'disabled',
        path: process.env.RGOS_SCREENSHOTS + '/voice-' + name + '.png',
      })
  }
  const menu = page.getByRole('menuitem', { name: 'Voice mode', exact: true })
  async function open() {
    await button('Chat tools').tap()
    await menu.tap()
    await expect(dialog).toBeVisible()
  }
  const composer = page.locator('.composer textarea')
  await composer.fill('Private unfinished draft')
  await button('Model for this message').tap()
  await page.getByRole('menuitem', { name: 'ChatGPT', exact: true }).tap()
  await open()
  await expect(dialog).toContainText('No on-device voice')
  await expect(button('Start', dialog)).toHaveCount(0)
  await sim('voices', true)
  await expect(dialog).toContainText('browser may send audio')
  await expect(dialog).toContainText('ChatGPT → Claude')
  await expect(toggle).toHaveAttribute('aria-checked', 'false')
  await snap('ready')
  assert.equal((await log()).started, 0)
  await click('Start')
  await status('Listening')
  await snap('listening')
  await sim('say', 'replace this', false, false)
  await sim('say', 'Draft|words', true, false)
  await click('Review')
  await status('Review your message')
  await expect(dialog.getByRole('textbox')).toHaveValue('Draft words')
  await dialog.getByRole('textbox').fill('Edited voice message')
  await snap('review')
  // Switching apps, locking the phone or losing connectivity must stop a
  // live take, but should leave an already reviewed draft alone.
  const beforeSwitch = await log()
  await sim('hide', true)
  await page.evaluate(() => {
    window.dispatchEvent(new Event('pagehide'))
    window.dispatchEvent(new Event('offline'))
    window.dispatchEvent(new Event('rgos:window-hidden'))
  })
  await sim('hide', false)
  await sim('late')
  await status('Review your message')
  await expect(dialog.getByRole('textbox')).toHaveValue('Edited voice message')
  assert.deepEqual(await log(), beforeSwitch)
  assert.equal(sent.length, 0)
  queue.push('Only my own **answer**.')
  await click('Send')
  await status('Reading reply')
  assert.deepEqual((await log()).spoken, ['Only my own answer.'])
  assert.deepEqual(sent[0], {
    type: 'send',
    text: 'Edited voice message',
    botId,
    threadId,
    model: 'chatgpt',
    requestId: sent[0].requestId,
  })
  await sim('finish')
  await status('Turn complete')
  await click('Close')
  await expect(composer).toHaveValue('Private unfinished draft')
  await open()
  const auto = async () => {
    await toggle.tap()
    await click('Start hands-free')
    await status('Listening')
  }
  await auto()
  await sim('say', 'discard me', true, false)
  await click('Pause')
  await sim('late')
  await status('Voice paused')
  assert.equal((await log()).aborted, 1)
  await click('Resume')
  await sim('micError')
  await expect(dialog).toContainText('Allow microphone')
  await auto()
  await sim('say', 'interim only', false)
  await status('Review your message')
  await click('Discard')
  await auto()
  await sim('hide', true)
  await sim('hide', false)
  await sim('late')
  await status('Voice paused')
  assert.equal(sent.length, 1)
  await auto()
  await sim('voices', false)
  await expect(dialog).toContainText('No on-device voice')
  await sim('late')
  await sim('voices', true)
  await status('Voice paused')
  await auto()
  await click('Close')
  await sim('late')
  await open()
  assert.equal(sent.length, 1)

  await auto()
  queue.push('An [exact](https://example.invalid/never-open) echo.')
  await sim('say', 'real speech', true, false)
  assert.equal(sent.length, 1)
  await sim('say', 'real speech')
  await status('Reading reply')
  assert.equal((await log()).spoken.at(-1), 'An exact echo.')
  await sim('finish')
  await status('Listening')
  await sim('say', 'an exact echo')
  await status('Review your message')
  await click('Discard')
  assert.equal(sent.length, 2)
  await auto()
  queue.push('quota')
  await sim('say', 'limited subscription')
  await expect(dialog).toContainText('request paused')
  assert.equal((await log()).spoken.length, 2)
  await auto()
  queue.push('Playback failure')
  await sim('say', 'something to read')
  await status('Reading reply')
  await sim('finish', true)
  await sim('late')
  await expect(dialog).toContainText('Couldn’t play the reply')
  await expect(dialog).not.toContainText('private fixture')
  await auto()
  queue.push('This should stop.')
  await sim('say', 'please stop')
  await status('Reading reply')
  const before = await log()
  await sim('hide', true)
  await sim('hide', false)
  await sim('late')
  await status('Voice paused')
  assert.equal((await log()).cancelled, before.cancelled + 1)
  assert.equal((await log()).started, before.started)
  const deferred = Promise.withResolvers()
  await auto()
  queue.push(deferred.promise)
  await sim('say', 'delayed answer')
  await status('Waiting for a reply…')
  await click('End')
  deferred.resolve('Should stay in chat')
  await expect(page.getByRole('log').getByText('Should stay in chat', { exact: true })).toBeVisible()
  assert.equal((await log()).spoken.length, before.spoken.length)

  await page.setViewportSize({ width: 1250, height: 820 })
  await open()
  await snap('desktop')
  await auto()
  const startCount = (await log()).started
  for (let i = 0; i < 5; i++) {
    await status('Listening')
    queue.push('Reply number ' + i)
    await sim('say', 'New question ' + i)
    await status('Reading reply')
    assert.equal((await log()).spoken.at(-1), 'Reply number ' + i)
    await sim('finish')
  }
  await status('Turn complete')
  await expect(dialog).toContainText('Five turns complete')
  assert.equal((await log()).started, startCount + 4)
  await click('Close')
  const call = page.getByRole('dialog', { name: 'Voice call', exact: true })
  const control = (name) => button(name, call).tap()
  const callStatus = (name) => expect(call.getByRole('status')).toHaveText(name)
  const dial = async () => {
    const before = await log()
    await button('Call Ada').tap()
    await expect(call).toBeVisible()
    await expect(call.getByRole('switch', { name: 'Hands-free' })).toHaveAttribute('aria-checked', 'true')
    await expect(call).toContainText('automatically')
    assert.equal((await log()).started, before.started)
  }
  await page.setViewportSize({ width: 320, height: 680 })
  await dial()
  await snap('call-ready', call)
  await control('Start call')
  await callStatus('Listening')
  queue.push('The morning train leaves at nine. Which station do you prefer?')
  await sim('say', 'When does the train leave?')
  await callStatus('Reading reply')
  await snap('call-speaking', call)
  const reading = await log()
  await control('Interrupt & speak')
  await callStatus('Listening')
  await sim('latePlayback')
  assert.equal((await log()).cancelled, reading.cancelled + 1)
  assert.equal((await log()).started, reading.started + 1)
  queue.push('Central Station is closest.')
  await sim('say', 'Central Station, please')
  await callStatus('Reading reply')
  await call.locator('summary').click()
  await expect(call.locator('details')).toContainText('Which station do you prefer?')
  await expect(call.locator('details')).toContainText('Central Station, please')
  await expect(call.locator('details')).not.toContainText('Unrelated answer')
  await page.setViewportSize({ width: 1190, height: 855 })
  await snap('call-transcript', call)
  await sim('finish')
  await callStatus('Your turn next')
  const leaving = await log()
  await control('End call')
  await sim('late')
  await expect(call).toHaveCount(0)
  await expect(composer).toHaveValue('Private unfinished draft')
  // End during the short echo guard must cancel the pending listener.
  await page.waitForTimeout(950)
  assert.equal((await log()).started, leaving.started)
  assert.equal(stopped.length, 0)
  await dial()
  await control('Start call')
  await callStatus('Listening')
  const stopReply = Promise.withResolvers()
  queue.push(stopReply.promise)
  await sim('say', 'Stop this request')
  await callStatus('Waiting for a reply…')
  await expect(button('Stop task', call)).toBeEnabled()
  const run = (await runtime.snapshot()).messages.find((m) => m.text === 'Stop this request')
  assert.ok(run)
  await control('Stop task')
  await callStatus('Voice paused')
  assert.deepEqual(stopped, [{ type: 'stop', runId: run.runId }])
  stopReply.resolve('Already stopped')
  await control('Resume call')
  await callStatus('Listening')
  const live = await log()
  await sim('say', 'discard this microphone input', true, false)
  await control('End call')
  await sim('late')
  assert.equal((await log()).aborted, live.aborted + 1)
  assert.equal((await log()).started, live.started)
  assert.equal((await log()).spoken.length, leaving.spoken.length)
  await dial()
  const handsFree = call.getByRole('switch', { name: 'Hands-free' })
  await handsFree.tap()
  await control('Start call')
  await callStatus('Listening')
  await control('Pause')
  await expect(handsFree).toHaveAttribute('aria-checked', 'false')
  await control('Resume call')
  await callStatus('Listening')
  await sim('say', 'Manual review is still required')
  await callStatus('Review your message')
  await control('Discard')
  await expect(handsFree).toHaveAttribute('aria-checked', 'false')
  await page.keyboard.press('Escape')
  await expect(call).toHaveCount(0)

  // The voice UI must not consume a decision as ordinary speech. Auto-play
  // a local cue, then route to the exact form even if another message arrives.
  const clarification = JSON.stringify({
    text: 'A few details first.',
    questions: [
      { question: 'Which service?', options: ['Express', 'Local'] },
      { question: 'What time?', options: ['Morning', 'Afternoon'] },
    ],
  })
  const ask = 'Answer questions in chat'
  await page.setViewportSize({ width: 320, height: 640 })
  await dial()
  await control('Start call')
  await callStatus('Listening')
  const listening = await log()
  const sends = sent.length
  queue.push(clarification)
  await sim('say', 'Plan my train trip')
  await callStatus('Voice paused')
  await expect(call.getByRole('listitem')).toHaveText(['Which service?', 'What time?'])
  await expect(button(ask, call)).toBeInViewport()
  await snap('call-questions', call)
  assert.equal((await log()).spoken.at(-1), 'Voice paused. Answer the questions in chat.')
  const question = (await runtime.snapshot()).messages.find((m) => m.clarification)
  assert.ok(question)
  await sim('finish')
  await sim('late')
  queue.push('Other answer')
  await runtime.action({ type: 'send', threadId, text: 'Separate request', requestId: 'separate' })
  await page.waitForTimeout(950)
  assert.equal((await log()).started, listening.started)
  assert.equal(sent.length, sends + 1)
  assert.equal(answers.length, 0)
  await control(ask)
  const form = page.getByRole('dialog', { name: 'Questions from Ada' })
  await expect(call).toHaveCount(0)
  await expect(form).toBeVisible()
  await form.getByRole('radio', { name: 'Express' }).check()
  await form.getByRole('radio', { name: 'Morning' }).check()
  queue.push('Trip planned')
  await button('Send answers', form).tap()
  await expect(form).toHaveCount(0)
  await expect(page.getByRole('log').getByText('Trip planned', { exact: true })).toBeVisible()
  assert.equal(answers.length, 1)
  assert.equal(answers[0].messageId, question.id)
  assert.deepEqual(answers[0].answers, [0, 0])
  await expect(composer).toHaveValue('Private unfinished draft')
  assert.equal((await log()).started, listening.started)

  // A response from another device retires the link and the spoken cue.
  await open()
  await auto()
  queue.push(clarification)
  await sim('say', 'Another train trip')
  await status('Voice paused')
  await expect(button(ask, dialog)).toBeVisible()
  const announcing = await log()
  const latest = (await runtime.snapshot()).messages.at(-1)
  queue.push('Second trip planned')
  await runtime.action({
    type: 'answerQuestions',
    messageId: latest.id,
    threadId,
    answers: [1, 1],
    requestId: 'another-device-answered',
  })
  await expect(dialog).toContainText('already been answered')
  await expect(button(ask, dialog)).toHaveCount(0)
  await sim('late')
  assert.equal((await log()).cancelled, announcing.cancelled + 1)
  assert.equal((await log()).started, announcing.started)
  await click('Back to chat')

  // Missing local voices needn't block recognition. Consent to text replies
  // never opens the microphone or quietly selects a remote voice.
  const quiet = await log()
  await sim('voices', false)
  await button('Call Ada').tap()
  await control('Use text replies')
  const speaker = call.getByRole('switch', { name: 'Spoken replies' })
  await expect(speaker).toHaveAttribute('aria-checked', 'false')
  await expect(speaker).toBeDisabled()
  assert.equal((await log()).started, quiet.started)
  await control('Start call')
  await callStatus('Listening')
  queue.push('Private text only.')
  await sim('say', 'Tell me in writing')
  await callStatus('Reply ready')
  await expect(call).toContainText('Private text only.')
  await snap('muted', call)
  await sim('voices', true)
  await expect(speaker).toHaveAttribute('aria-checked', 'false')
  await speaker.tap()
  await expect(speaker).toHaveAttribute('aria-checked', 'true')
  await page.waitForTimeout(950)
  assert.equal((await log()).started, quiet.started + 1)
  assert.deepEqual((await log()).spoken, quiet.spoken)
  await control('Speak again')
  await callStatus('Listening')
  queue.push('Stop this reply.')
  await sim('say', 'Read this one')
  await callStatus('Reading reply')
  await speaker.tap()
  await callStatus('Reply ready')
  await sim('late')
  await page.waitForTimeout(950)
  assert.equal((await log()).cancelled, quiet.cancelled + 1)
  assert.equal((await log()).started, quiet.started + 2)
  await expect(call).toContainText('Stop this reply.')
  await control('Speak again')
  await callStatus('Listening')
  await speaker.tap()
  queue.push('This one is finished.')
  await sim('say', 'Try once more')
  await callStatus('Reading reply')
  await sim('finish')
  await callStatus('Your turn next')
  await speaker.tap()
  await callStatus('Reply ready')
  await page.waitForTimeout(950)
  assert.equal((await log()).started, quiet.started + 3)
  await control('Speak again')
  await callStatus('Listening')
  queue.push(clarification)
  await sim('say', 'Check my next journey')
  await callStatus('Voice paused')
  await expect(button(ask, call)).toBeVisible()
  assert.deepEqual((await log()).spoken.slice(quiet.spoken.length), [
    'Stop this reply.',
    'This one is finished.',
  ])
  await control('End call')

  await page.setViewportSize({ width: 1190, height: 855 })
  await open()
  await expect(dialog.getByRole('switch', { name: 'Spoken replies' })).toHaveAttribute('aria-checked', 'true')
  await auto()
  await sim('say', 'ignore me', true, false)
  await runtime.action({ type: 'updateBot', botId, name: 'Ada', order: ['claude'] })
  await expect(dialog).toContainText('models changed')
  await sim('late')
  await click('Close')
  await expect(composer).toHaveValue('Private unfinished draft')
  assert.equal(sent.length, 20)
  assert.equal(new Set(sent.map((m) => m.requestId)).size, 20)
  assert.ok(sent.every((m) => m.threadId === threadId && m.botId === botId && m.model === 'chatgpt'))
  assert.deepEqual((await log()).problems, [])
  await button('Group', page.locator('.roster')).tap()
  await expect(page).toHaveURL(origin + '/n/' + group.threadId)
  await expect(page.locator('.call-button')).toHaveCount(0)
  await button('Chat tools').tap()
  await expect(page.getByRole('menuitem', { name: 'Record voice note' })).toBeVisible()
  await expect(menu).toHaveCount(0)
  assert.deepEqual(errors, [])
  console.log(
    'PASS  Voice consent, interruption, scoped stop, call transcript, questions, echo protection, pause, visibility, ending and five-turn limit.',
  )
} finally {
  await browser?.close()
  server.closeAllConnections()
  server.close()
  runtime.close()
}
