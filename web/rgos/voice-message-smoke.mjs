// Voice messages on a Mac and a phone, with a made-up speech service.
// No microphone, model account or outside connection.
import { chromium, expect, webkit } from '@playwright/test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { createRuntime } from '../../rgos/server/runtime.mjs'
import { createApp } from '../../rgos/server/http.mjs'
import { PROVIDERS } from '../../rgos/server/providers.mjs'
import { Take } from './brand/voice-words.ts'

const said = (final, live) => [
  ...final.map((transcript) => Object.assign([{ transcript }], { isFinal: true })),
  ...(live ? [Object.assign([{ transcript: live }], { isFinal: false })] : []),
]

// The words of a recording, without a browser.
{
  const take = new Take('Hi Sam,')
  take.hear(said(['Hello there.'], 'how are'))
  assert.equal(take.text, 'Hi Sam, Hello there. how are')
  assert.equal(take.settled, 'Hello there.')
  assert.equal(take.live, 'how are')
  take.hear(said(['Hello there.', 'How are you?']))
  assert.equal(take.text, 'Hi Sam, Hello there. How are you?')
  assert.equal(take.live, '')
  assert.equal(take.typed, 'Hi Sam,')
  // Typed at the end, then more speech: nothing twice, and cancel keeps it.
  take.edit(take.text + ' (typed)')
  take.hear(said(['Hello there.', 'How are you?', 'Bye.']))
  assert.equal(take.text, 'Hi Sam, Hello there. How are you? (typed) Bye.')
  assert.equal(take.typed, 'Hi Sam, (typed)')
  // Changed in the middle of a phrase that is still being heard.
  const other = new Take('')
  other.hear(said([], 'book the'))
  other.edit('Book the')
  other.hear(said(['Book the table.']))
  assert.equal(other.text, 'Book the table.')
  assert.equal(other.typed, 'B')
  // The typed part changed while speaking.
  const third = new Take('Dear Al')
  third.hear(said(['hello']))
  third.edit('Dear Alex hello')
  third.hear(said(['hello', 'again']))
  assert.equal(third.text, 'Dear Alex hello again')
  assert.equal(third.typed, 'Dear Alex')
  // A failed message returned to the box while the phone was recording.
  // A phrase can arrive in two open parts. Typing after it repeats neither.
  const parts = (...live) => live.map((transcript) => Object.assign([{ transcript }], { isFinal: false }))
  const fifth = new Take('')
  fifth.hear(parts('a b', 'c d'))
  fifth.edit('a b c d (typed)')
  fifth.hear(parts('a b', 'c d e'))
  assert.equal(fifth.text, 'a b c d (typed) e')
  assert.equal(fifth.unsure, true)
  fifth.hear(said(['A b c d e.']))
  assert.equal(fifth.text, 'a b c d (typed) e.')
  assert.equal(fifth.unsure, false)
  // Typing before the open phrase leaves it open, and it can still change.
  const sixth = new Take('Hi')
  sixth.hear(said([], 'pay four'))
  sixth.edit('Hi Al pay four')
  assert.equal(sixth.unsure, true)
  sixth.hear(said(['Pay forty.']))
  assert.equal(sixth.text, 'Hi Al Pay forty.')
  assert.equal(sixth.unsure, false)
  assert.equal(sixth.typed.trim(), 'Hi Al')
  // Typed over an open phrase that was then heard differently: never sure.
  const seventh = new Take('')
  seventh.hear(said([], 'pay four'))
  seventh.edit('pay four now')
  seventh.hear(said(['Pay forty.']))
  assert.equal(seventh.unsure, true)
  const fourth = new Take('')
  fourth.hear(said(['said']))
  fourth.type('Came back')
  assert.equal(fourth.text, 'Came back said')
}

const COLORS = ['#14c16f', '#ffffff', '#a36d3a', '#fe3241', '#fc670e', '#f69412', '#b17a0e', '#14baa5', '#1e87fc', '#925dfc', '#fd369b', '#777777']
const listeners = new Set()
const runtime = createRuntime({
  path: ':memory:',
  memoryOptions: { env: {} },
  onChange: () => listeners.forEach((fn) => fn()),
  availability: async () => Object.fromEntries(PROVIDERS.map((id) => [id, { ready: true }])),
  runWithFallback: async ([provider]) => ({ provider, text: JSON.stringify({ text: 'Here are three openings you can film today. Start with the one about your morning, then show the work.' }) }),
})
const server = createApp({
  runtime,
  subscribe: (fn) => (listeners.add(fn), () => listeners.delete(fn)),
  push: { publicKey: null },
  dist: process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url)),
})
const bot = async (name, color, icon) =>
  (await runtime.action({
    type: 'createBot', name, order: ['claude', 'chatgpt'],
    appearance: { version: null, confirmed: true, color, shape: 'Circle', icon },
  })).threadId

function fakeSpeech() {
  window.mics = []
  const Fake = class {
    start() {
      window.mic = this
      window.mics.push(this)
      if (window.throwOnStart) throw Error('busy')
      if (!window.silentStart) this.onstart?.()
    }
    stop() {
      this.stopped = true
      if (!window.holdEnd) this.onend?.()
    }
    abort() {
      this.aborted = true
    }
  }
  Object.defineProperty(window, 'SpeechRecognition', { value: Fake, configurable: true })
  Object.defineProperty(window, 'webkitSpeechRecognition', { value: Fake, configurable: true })
}

let browser
const passed = []
try {
  const green = await bot('Script Writer', COLORS[0], 'BotSpark')
  const other = await bot('Research', COLORS[8], 'BotFrost')
  await runtime.action({ type: 'send', threadId: green, text: 'Give me openings for a short video.', requestId: crypto.randomUUID() })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  const isWebkit = process.env.RGOS_WEBKIT === '1'
  browser = await (isWebkit ? webkit : chromium).launch({
    headless: true,
    args: isWebkit ? [] : ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
  })
  const errors = []
  const shot = async (page, name) => {
    if (process.env.RGOS_SCREENSHOTS) await page.screenshot({ path: process.env.RGOS_SCREENSHOTS + '/' + name + '.png' })
  }
  async function open({ width, height = 770, phone = width < 700, reduced = false, thread = green, agreed = true, init, light, mic } = {}) {
    const context = await browser.newContext({
      ...(phone && !isWebkit && { isMobile: true }), hasTouch: phone, serviceWorkers: 'block', viewport: { width, height },
      reducedMotion: reduced ? 'reduce' : 'no-preference', deviceScaleFactor: 2,
      ...(mic && { permissions: ['microphone'] }),
    })
    const page = await context.newPage()
    page.setDefaultTimeout(6000)
    page.on('pageerror', (error) => errors.push(error.message))
    page.on('console', (line) => {
      if (line.type() === 'error' && /flushSync|Maximum update/.test(line.text())) errors.push(line.text())
    })
    const sends = []
    await page.route('**/*', (route) => {
      const req = route.request()
      if (new URL(req.url()).origin !== origin) return route.abort()
      if (new URL(req.url()).pathname === '/api/action' && req.postDataJSON().type === 'send') sends.push(req.postDataJSON())
      return route.continue()
    })
    await page.addInitScript(fakeSpeech)
    if (agreed) await page.addInitScript(() => localStorage.setItem('rgos.voice-typing.v1', 'yes'))
    if (init) await page.addInitScript(init)
    await page.goto(origin + '/n/' + thread)
    const composer = page.locator('.composer')
    const t = {
      page, context, sends, composer, phone,
      field: composer.locator('textarea'),
      mic: composer.getByRole('button', { name: 'Dictate message' }),
      bar: page.getByRole('group', { name: 'Voice message' }),
      pill: page.getByRole('button', { name: 'Stop dictation' }),
      button: (name) => page.getByRole('button', { name, exact: true }),
      tap: (button) => (phone ? button.tap() : button.click()),
      hear: (final, live) =>
        page.evaluate(({ final, live }) => {
          const results = final.map((transcript) => Object.assign([{ transcript }], { isFinal: true }))
          if (live) results.push(Object.assign([{ transcript: live }], { isFinal: false }))
          window.mic.onresult({ results })
        }, { final, live }),
      run: (fn, arg) => page.evaluate(fn, arg),
      async record() {
        await t.tap(t.mic)
        await expect(phone ? t.bar : t.pill).toBeVisible()
      },
    }
    await expect(t.field).toBeAttached()
    if (light) await page.evaluate(() => (document.documentElement.dataset.theme = 'light'))
    await expect(t.mic).toBeVisible()
    return t
  }
  const check = async (name, options, body) => {
    const t = await open(options)
    try {
      await body(t)
      passed.push(name)
    } catch (error) {
      await t.page.screenshot({ path: (process.env.RGOS_SCREENSHOTS ?? '/tmp') + '/failed.png' }).catch(() => undefined)
      error.message = name + ': ' + error.message
      throw error
    } finally {
      await t.context.close()
    }
  }
  const MAC = { width: 1150 }
  const PHONE = { width: 390 }
  const still = async (t, ms = 400) => t.page.waitForTimeout(ms)

  await check('mac: asks once, then starts at once', { ...MAC, agreed: false }, async (t) => {
    await t.tap(t.mic)
    await expect(t.page.getByText('Use browser dictation?')).toBeVisible()
    assert.equal(await t.run(() => window.mics.length), 0)
    await t.button('Start').click()
    await expect(t.pill).toBeVisible()
    await t.pill.click()
    await expect(t.pill).toHaveCount(0)
    await t.tap(t.mic)
    await expect(t.pill).toBeVisible()
    await expect(t.page.getByText('Use browser dictation?')).toHaveCount(0)
  })
  await check('mac: live words, edits, stop keeps, nothing sent', MAC, async (t) => {
    await t.field.fill('Hi Sam,')
    await t.record()
    await expect(t.button('Send')).toBeVisible()
    await expect(t.bar).toHaveCount(0)
    await expect(t.pill).toContainText('0:0')
    await t.hear([], 'see you')
    await expect(t.field).toHaveValue('Hi Sam, see you')
    await t.hear(['See you Tuesday.'], 'and bring')
    await expect(t.field).toHaveValue('Hi Sam, See you Tuesday. and bring')
    await t.field.press('End')
    await t.field.pressSequentially(' ok')
    await t.hear(['See you Tuesday.', 'And bring lunch.'])
    await expect(t.field).toHaveValue('Hi Sam, See you Tuesday. and bring ok lunch.')
    await expect(t.pill).toContainText('0:01', { timeout: 3000 })
    await shot(t.page, 'mac-recording')
    await t.pill.click()
    await expect(t.pill).toHaveCount(0)
    await expect(t.mic).toBeVisible()
    await expect(t.field).toHaveValue('Hi Sam, See you Tuesday. and bring ok lunch.')
    await shot(t.page, 'mac-stopped')
    await still(t)
    assert.equal(t.sends.length, 0)
  })
  await check('mac: empty box says Listening, Escape restores the typed text', MAC, async (t) => {
    await t.record()
    await expect(t.field).toHaveAttribute('placeholder', 'Listening…')
    await shot(t.page, 'mac-listening')
    await t.page.keyboard.press('Escape')
    await expect(t.pill).toHaveCount(0)
    await t.field.fill('Keep me')
    await t.record()
    await t.hear(['Throw this away.'], 'and this')
    await expect(t.field).toHaveValue('Keep me Throw this away. and this')
    await t.page.keyboard.press('Escape')
    await expect(t.field).toHaveValue('Keep me')
    await expect(t.pill).toHaveCount(0)
    assert.equal(await t.run(() => window.mic.aborted), true)
    assert.equal(t.sends.length, 0)
  })
  await check('mac: fixing an earlier word while speaking', MAC, async (t) => {
    await t.field.fill('Hello world')
    await t.record()
    await t.hear([], 'pay four')
    await t.field.evaluate((el) => el.setSelectionRange(5, 5))
    await t.page.keyboard.type('X')
    await t.hear([], 'pay four hundred')
    await t.page.keyboard.type('Y')
    await expect(t.field).toHaveValue('HelloXY world pay four hundred')
    // The last phrase is still not confirmed, whatever was typed before it.
    await t.button('Send').click()
    await expect(t.page.getByRole('alert')).toContainText('Check the last words')
    await still(t)
    assert.equal(t.sends.length, 0)
  })
  await check('mac: the newest words stay in sight', MAC, async (t) => {
    await t.record()
    for (let n = 1; n <= 40; n++) await t.hear(['word '.repeat(n * 10).trim()])
    const hidden = () => t.field.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop)
    assert(await t.field.evaluate((el) => el.scrollHeight > el.clientHeight + 30))
    assert((await hidden()) <= 1)
    await t.pill.click()
    await still(t)
    assert((await hidden()) <= 1)
  })
  for (const [name, options] of [['mac', MAC], ['phone', PHONE]]) {
    const sendName = name === 'mac' ? 'Send' : 'Send voice message'
    await check(name + ': send waits for the last phrase, then sends once', options, async (t) => {
      await t.field.fill('Typed first.')
      await t.record()
      await t.run(() => (window.holdEnd = true))
      await t.hear(['Order the'], 'blue one')
      await t.tap(t.button(sendName))
      await still(t, 300)
      assert.equal(t.sends.length, 0, 'an unconfirmed phrase must wait')
      await t.hear(['Order the', 'blue paint.'])
      await t.run(() => window.mic.onend())
      await expect.poll(() => t.sends.length).toBe(1)
      assert.equal(t.sends[0].text, 'Typed first. Order the blue paint.')
      await expect(t.field).toHaveValue('')
      await expect(t.bar).toHaveCount(0)
      await still(t)
      assert.equal(t.sends.length, 1)
    })
    await check(name + ': an unconfirmed last phrase is never sent', options, async (t) => {
      await t.record()
      await t.hear(['Pay the'], 'four hundred')
      await t.tap(t.button(sendName))
      await expect(t.page.getByRole('alert')).toContainText('Check the last words')
      await expect(t.field).toHaveValue('Pay the four hundred')
      await still(t)
      assert.equal(t.sends.length, 0)
    })
    await check(name + ': no answer after stopping is never sent', options, async (t) => {
      await t.record()
      await t.run(() => (window.holdEnd = true))
      await t.hear(['All confirmed.'])
      await t.tap(t.button(sendName))
      await expect(t.page.getByRole('alert')).toContainText('Check the last words', { timeout: 8000 })
      await expect(t.field).toHaveValue('All confirmed.')
      assert.equal(t.sends.length, 0)
    })
    await check(name + ': nothing heard, nothing sent', options, async (t) => {
      await t.record()
      await t.tap(t.button(sendName))
      await expect(t.page.getByText('Didn’t catch that.')).toBeVisible()
      await still(t)
      assert.equal(t.sends.length, 0)
      await expect(t.field).toHaveValue('')
    })
    await check(name + ': errors keep the words and send nothing', options, async (t) => {
      await t.record()
      await t.run(() => (window.holdEnd = true))
      await t.hear(['Half of it.'])
      await t.tap(t.button(sendName))
      await t.run(() => window.mic.onerror({ error: 'network' }))
      await expect(t.page.getByRole('alert')).toContainText('speech service couldn’t connect')
      await expect(t.field).toHaveValue('Half of it.')
      await still(t)
      assert.equal(t.sends.length, 0)
    })
    await check(name + ': blocked service offers a voice note', options, async (t) => {
      await t.tap(t.mic)
      await t.run(() => window.mic.onerror({ error: 'service-not-allowed' }))
      await expect(t.page.getByText('You can record a voice note instead')).toBeVisible()
      await shot(t.page, name + '-not-available')
      await t.tap(t.button('Record voice note'))
      await expect(t.page.locator('dialog[open],[role="dialog"]').first()).toBeVisible()
      assert.equal(t.sends.length, 0)
    })
    await check(name + ': hidden page stops, keeps, never sends', options, async (t) => {
      await t.record()
      await t.run(() => (window.holdEnd = true))
      await t.hear(['Before the call.'])
      await t.tap(t.button(sendName))
      await t.run(() => {
        const old = window.mic
        Object.defineProperty(document, 'hidden', { value: true, configurable: true })
        document.dispatchEvent(new Event('visibilitychange'))
        old.onresult?.({ results: [Object.assign([{ transcript: 'late' }], { isFinal: true })] })
        old.onend?.()
      })
      await expect(t.field).toHaveValue('Before the call.')
      await expect(t.bar).toHaveCount(0)
      await still(t)
      assert.equal(t.sends.length, 0)
    })
    await check(name + ': start failure leaves nothing stuck', { ...options, init: () => (window.throwOnStart = true) }, async (t) => {
      await t.tap(t.mic)
      await expect(t.page.getByRole('alert')).toContainText('Dictation unavailable')
      await expect(t.mic).toBeVisible()
    })
  }
  await check('mac: switching chats keeps the words in their own chat', MAC, async (t) => {
    await t.record()
    await t.hear(['For the writer only.'])
    await t.page.locator('.roster').getByText('Research').first().click()
    await expect(t.page).toHaveURL(new RegExp(other))
    await expect(t.field).toHaveValue('')
    await t.page.locator('.roster').getByText('Script Writer').first().click()
    await expect(t.field).toHaveValue('For the writer only.')
    assert.equal(t.sends.length, 0)
  })
  await check('phone: switching chats keeps the words in their own chat', PHONE, async (t) => {
    await t.field.fill('Typed.')
    await t.record()
    await t.hear(['Said here.'], 'and')
    // A notification opens another chat straight over this one.
    await t.run((path) => {
      history.pushState({}, '', path)
      dispatchEvent(new PopStateEvent('popstate', { state: {} }))
    }, '/n/' + other)
    await expect(t.page).toHaveURL(new RegExp(other))
    await expect(t.bar).toHaveCount(0)
    await expect(t.field).toHaveValue('')
    await t.tap(t.page.locator('.chat-back'))
    await t.tap(t.page.locator('.roster').getByText('Script Writer').first())
    await expect(t.page).toHaveURL(new RegExp(green))
    await expect(t.field).toHaveValue('Typed. Said here. and')
    assert.equal(t.sends.length, 0)
  })
  await check('phone: the chat list stops the recording', PHONE, async (t) => {
    await t.record()
    await t.hear(['Kept.'])
    await t.tap(t.page.locator('.chat-back'))
    await expect(t.bar).toHaveCount(0)
    await expect(t.field).toHaveValue('Kept.')
  })
  await check('phone: the newest words in the bot color, older ones neutral, not in the box', PHONE, async (t) => {
    await t.field.tap()
    await t.record()
    await expect(t.bar).toContainText('Listening…')
    await expect(t.field).toBeFocused()
    await t.hear(['That'], 'in my mind, in my')
    await expect(t.bar.locator('.vmsg-words')).toContainText('That in my mind, in my')
    await expect(t.field).toHaveValue('')
    await expect(t.field).toHaveCSS('opacity', '1')
    await expect(t.composer).toHaveCSS('opacity', '0')
    for (const hidden of [t.mic, t.composer.getByRole('button').first()]) await expect(hidden).not.toBeVisible()
    assert.equal(await t.bar.locator('.vmsg-live').count(), 5)
    // Keys pressed on the open keyboard do nothing out of sight.
    await t.page.keyboard.type('xyz')
    await expect(t.field).toHaveValue('')
    await t.hear(['That', 'In my mind.'])
    assert.equal(await t.bar.locator('.vmsg-live').count(), 4, 'a short sentence keeps the color once confirmed')
    await t.hear(['One two three four five six seven eight.'])
    assert.deepEqual((await t.bar.locator('.vmsg-live').allInnerTexts()).map((word) => word.trim()), ['four', 'five', 'six', 'seven', 'eight.'])
    await t.hear(['word '.repeat(80).trim()], 'and the newest words')
    const box = await t.bar.locator('.vmsg-words').boundingBox()
    const last = await t.bar.locator('.vmsg-live').last().boundingBox()
    assert(last.y >= box.y && last.y + last.height <= box.y + box.height + 1, 'the newest words stay in sight')
    await t.tap(t.button('Cancel voice message'))
    await expect(t.bar).toHaveCount(0)
    await expect(t.field).toHaveValue('')
    await expect(t.field).toBeFocused()
    assert.equal(t.sends.length, 0)
  })
  await check('phone: cancel keeps what was typed', PHONE, async (t) => {
    await t.field.fill('Typed before')
    await t.record()
    await t.hear(['gone'], 'gone too')
    await t.tap(t.button('Cancel voice message'))
    await expect(t.field).toHaveValue('Typed before')
    await expect(t.mic).toBeVisible()
  })
  await check('phone: edit puts the words in the box, cursor at the end', PHONE, async (t) => {
    await t.field.fill('Typed.')
    await t.field.blur()
    await t.record()
    await t.run(() => (window.holdEnd = true))
    await t.hear(['Said it.'], 'and mo')
    await t.tap(t.button('Edit before sending'))
    await expect(t.field).toBeFocused()
    await expect(t.field).toHaveValue('Typed. Said it. and mo')
    await t.hear(['Said it.', 'and more.'])
    await t.run(() => window.mic.onend())
    await expect(t.field).toHaveValue('Typed. Said it. and more.')
    await still(t)
    assert.deepEqual(await t.field.evaluate((el) => [el.selectionStart, el.selectionEnd]), [25, 25])
    await t.page.keyboard.type(' Added.')
    await expect(t.field).toHaveValue('Typed. Said it. and more. Added.')
    await still(t)
    await shot(t.page, 'phone-edit')
    assert.equal(t.sends.length, 0)
    await t.tap(t.button('Send'))
    await expect.poll(() => t.sends.length).toBe(1)
  })
  await check('reduced motion: the timer runs and nothing else moves', { ...PHONE, reduced: true }, async (t) => {
    await t.record()
    await t.hear([], 'hello')
    await expect(t.bar).toContainText('0:01', { timeout: 3000 })
    const heights = await t.bar.locator('.vmsg-track i').evaluateAll((all) => all.map((el) => el.style.height))
    assert(heights.every((height) => !height))
    await expect(t.bar).toHaveCSS('animation-name', 'none')
  })
  if (!isWebkit)
    await check('the meter follows a real level without a second question', { ...PHONE, mic: true }, async (t) => {
      await t.record()
      // The browser's test microphone beeps once a second.
      await expect.poll(
        () => t.bar.locator('.vmsg-track i').evaluateAll((all) => Math.max(...all.map((el) => parseInt(el.style.height) || 5))),
        { timeout: 5000 },
      ).toBeGreaterThan(14)
    })
  if (!isWebkit)
    for (const broken of [false, true])
      await check('the microphone is let go' + (broken ? ', even without a meter' : ''), { ...MAC, mic: true, init: () => {
        window.streams = []
        const open = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
        navigator.mediaDevices.getUserMedia = async (wanted) => {
          const stream = await open(wanted)
          window.streams.push(stream)
          return stream
        }
      } }, async (t) => {
        if (broken) await t.run(() => { window.AudioContext = class { constructor() { throw Error('none') } } })
        const tracks = () => t.run(() => window.streams.flatMap((stream) => stream.getTracks().map((track) => track.readyState)))
        await t.record()
        await expect.poll(tracks).toEqual(['live'])
        await still(t, 200)
        await t.page.keyboard.press('Escape')
        await expect.poll(tracks).toEqual(['ended'])
      })
  for (const width of [320, 344, 360, 375, 390, 402, 430, 480])
    for (const height of [width === 320 ? 420 : 546]) {
      await check('phone layout ' + width, { width, height, light: width === 375, mic: width === 390 && !isWebkit }, async (t) => {
        await t.record()
        await t.hear(['That'], 'in my mind, in my')
        await still(t, width === 390 ? 2100 : 250)
        const parts = {}
        for (const [name, part] of Object.entries({
          words: t.bar.locator('.vmsg-words'), cancel: t.button('Cancel voice message'), send: t.button('Send voice message'),
          edit: t.button('Edit before sending'), meter: t.bar.locator('.vmsg-meter'), time: t.bar.locator('.vmsg-time'), track: t.bar.locator('.vmsg-track'),
        })) parts[name] = await part.boundingBox()
        const { words, cancel, send, edit, meter, time, track } = parts
        for (const box of Object.values(parts)) assert(box.x >= 0 && box.x + box.width <= width && box.y >= 0 && box.y + box.height <= height, JSON.stringify(parts))
        for (const box of [cancel, send, edit]) assert(box.height >= 44 && box.width >= 70)
        assert(Math.abs(cancel.width - send.width) < 1 && Math.abs(send.width - edit.width) < 1, JSON.stringify(parts))
        assert(cancel.x + cancel.width < send.x && send.x + send.width < edit.x)
        assert(words.y + words.height <= cancel.y && cancel.y + cancel.height < meter.y)
        assert(time.x + time.width <= track.x)
        assert.equal(await t.run(() => document.documentElement.scrollWidth <= innerWidth), true)
        // Nothing invisible lies over the buttons.
        for (const box of [cancel, send, edit])
          assert.equal(await t.run(([x, y]) => !!document.elementFromPoint(x, y)?.closest('.vmsg-buttons button'), [box.x + box.width / 2, box.y + box.height / 2]), true)
        await shot(t.page, 'phone-bar-' + width)
      })
    }
  await check('phone on its side above a keyboard', { width: 667, height: 180 }, async (t) => {
    await t.record()
    await t.hear(['Short'], 'screen')
    // What the app sets while a phone keyboard is open.
    await t.run(() => document.querySelector('.chat').toggleAttribute('data-keyboard', true))
    for (const part of [t.button('Cancel voice message'), t.bar.locator('.vmsg-meter'), t.bar.locator('.vmsg-words')]) {
      const box = await part.boundingBox()
      assert(box.y >= 0 && box.y + box.height <= 180, JSON.stringify(box))
    }
  })
  // Every bot color against the page behind it, in both looks.
  for (const light of [false, true])
    await check('readable colors, ' + (light ? 'light' : 'dark'), { ...PHONE, light }, async (t) => {
      await t.record()
      await t.hear(['That'], 'one two three four five')
      for (const color of COLORS) {
        const low = await t.run((color) => {
          const bar = document.querySelector('.vmsg-bar')
          bar.style.setProperty('--vmsg-bot', color)
          const pen = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true })
          const luminance = (css) => {
            pen.fillStyle = css
            pen.fillRect(0, 0, 1, 1)
            const [r, g, b] = [...pen.getImageData(0, 0, 1, 1).data].map((v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
            return 0.2126 * r + 0.7152 * g + 0.0722 * b
          }
          const page = luminance(getComputedStyle(document.documentElement).getPropertyValue('--bg'))
          return Math.min(...[...bar.querySelectorAll('.vmsg-words span')].map((el) => {
            const ink = luminance(getComputedStyle(el).color)
            return (Math.max(ink, page) + 0.05) / (Math.min(ink, page) + 0.05)
          }))
        }, color)
        assert(low >= 4.5, color + ' has contrast ' + low.toFixed(2))
      }
    })
  assert.deepEqual(errors, [])
  console.log('PASS ' + passed.length + ' voice message checks.\n  ' + passed.join('\n  '))
} finally {
  await browser?.close()
  server.closeAllConnections()
  server.close()
  runtime.close()
}
