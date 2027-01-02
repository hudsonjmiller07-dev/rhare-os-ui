// Voice messages written down by the owner's own server, on a Mac and a phone.
// A made-up microphone hums, and a made-up speech program counts the humming:
// one word for every half second. No model, account or outside connection.
import { chromium, expect } from '@playwright/test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { createRuntime } from '../../rgos/server/runtime.mjs'
import { createApp } from '../../rgos/server/http.mjs'
import { createLiveSpeech } from '../../rgos/server/live-speech.mjs'
import { PROVIDERS } from '../../rgos/server/providers.mjs'

const listeners = new Set()
const runtime = createRuntime({
  path: ':memory:',
  memoryOptions: { env: {} },
  onChange: () => listeners.forEach((fn) => fn()),
  availability: async () => Object.fromEntries(PROVIDERS.map((id) => [id, { ready: true }])),
  runWithFallback: async ([provider]) => ({ provider, text: JSON.stringify({ text: 'Fine.' }) }),
})
// What the speech program does in each check.
let program
const reset = () => (program = { ready: true, delay: 150, fail: undefined, pieces: [], ended: 0, running: 0, most: 0 })
reset()
function count(file) {
  const sound = new Int16Array(file.buffer.slice(file.byteOffset + 44, file.byteOffset + file.length))
  let loud = 0
  for (let at = 0; at + 320 <= sound.length; at += 320)
    if (sound.subarray(at, at + 320).some((value) => Math.abs(value) > 1500)) loud += 0.02
  return loud
}
const speech = createLiveSpeech({
  ready: () => program.ready,
  hear: async (file, { seconds, signal }) => {
    const now = program
    now.most = Math.max(now.most, ++now.running)
    try {
      await new Promise((resolve, reject) => {
        const timer = setTimeout(resolve, now.delay)
        signal.addEventListener('abort', () => (clearTimeout(timer), now.ended++, reject(signal.reason)), { once: true })
      })
      if (now.fail) throw Object.assign(Error('Failed'), now.fail)
      const loud = count(file)
      now.pieces.push({ seconds, loud })
      return Array(Math.round(loud * 2)).fill('hum').join(' ')
    } finally {
      now.running--
    }
  },
})
const server = createApp({
  runtime, speech,
  subscribe: (fn) => (listeners.add(fn), () => listeners.delete(fn)),
  push: { publicKey: null },
  dist: process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url)),
})
// A microphone with a quiet room behind it. window.talk(true) starts the humming.
function fakeMicrophone() {
  window.asked = 0
  window.streams = []
  navigator.mediaDevices.getUserMedia = async () => {
    window.asked++
    if (window.denied) throw new DOMException('no', 'NotAllowedError')
    const context = new AudioContext()
    await context.resume()
    const out = context.createMediaStreamDestination()
    const hum = new OscillatorNode(context, { frequency: 220 })
    const gain = new GainNode(context, { gain: 0 })
    const room = new OscillatorNode(context, { frequency: 90 })
    const low = new GainNode(context, { gain: 0.002 })
    hum.connect(gain).connect(out)
    room.connect(low).connect(out)
    hum.start()
    room.start()
    window.talk = (on) => gain.gain.setValueAtTime(on ? 0.3 : 0, context.currentTime)
    window.streams.push(out.stream)
    return out.stream
  }
}
const none = () => {
  for (const name of ['SpeechRecognition', 'webkitSpeechRecognition'])
    Object.defineProperty(window, name, { value: undefined, configurable: true })
}
const refuses = () => {
  window.tries = 0
  class Refusing {
    start() {
      window.tries++
      setTimeout(() => this.onerror?.({ error: 'service-not-allowed' }), 30)
    }
    stop() {}
    abort() {}
  }
  for (const name of ['SpeechRecognition', 'webkitSpeechRecognition'])
    Object.defineProperty(window, name, { value: Refusing, configurable: true })
}
const works = () => {
  class Working {
    start() {
      window.browserUsed = true
      this.onstart?.()
    }
    stop() {
      this.onend?.()
    }
    abort() {}
  }
  for (const name of ['SpeechRecognition', 'webkitSpeechRecognition'])
    Object.defineProperty(window, name, { value: Working, configurable: true })
}

// Safari's Home Screen apps have the service by name, but it never answers.
const homeScreen = () => {
  class Silent {
    start() {
      window.browserUsed = true
    }
    stop() {}
    abort() {}
  }
  Object.defineProperty(window, 'webkitSpeechRecognition', { value: Silent, configurable: true })
  Object.defineProperty(navigator, 'userAgent', { value: 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148' })
  Object.defineProperty(navigator, 'maxTouchPoints', { value: 5 })
  const real = window.matchMedia.bind(window)
  window.matchMedia = (query) => (query.includes('display-mode: standalone') ? { ...real('all'), matches: true, addEventListener() {}, removeEventListener() {} } : real(query))
}

let browser
const passed = []
try {
  const { threadId } = await runtime.action({
    type: 'createBot', name: 'Script Writer', order: ['claude', 'chatgpt'],
    appearance: { version: null, confirmed: true, color: '#14c16f', shape: 'Circle', icon: 'BotSpark' },
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  browser = await chromium.launch({ headless: true, args: ['--autoplay-policy=no-user-gesture-required'] })
  const errors = []
  async function check(name, { width, service = none, agreed = false, ...change }, body) {
    reset()
    Object.assign(program, change)
    const phone = width < 700
    const context = await browser.newContext({
      isMobile: phone, hasTouch: phone, serviceWorkers: 'block', viewport: { width, height: 770 }, deviceScaleFactor: 2,
    })
    const page = await context.newPage()
    page.setDefaultTimeout(8000)
    page.on('pageerror', (error) => errors.push(name + ': ' + error.message))
    const sends = []
    await page.route('**/*', (route) => {
      const req = route.request()
      const url = new URL(req.url())
      if (url.origin !== origin) return route.abort()
      if (url.pathname === '/api/action' && req.postDataJSON().type === 'send') sends.push(req.postDataJSON())
      return route.continue()
    })
    await page.addInitScript(fakeMicrophone)
    await page.addInitScript(service)
    if (agreed) await page.addInitScript(() => localStorage.setItem('rgos.voice-typing.v1', 'yes'))
    const button = (name) => page.getByRole('button', { name, exact: true })
    const t = {
      page, phone, sends, button,
      field: page.locator('.composer textarea'),
      mic: page.locator('.composer').getByRole('button', { name: 'Dictate message' }),
      bar: page.getByRole('group', { name: 'Voice message' }),
      pill: button('Stop dictation'),
      press: (target) => (phone ? target.tap() : target.click()),
      talk: async (ms) => {
        await page.evaluate(() => window.talk(true))
        await page.waitForTimeout(ms)
        await page.evaluate(() => window.talk(false))
      },
      wait: (ms) => page.waitForTimeout(ms),
      run: (fn) => page.evaluate(fn),
      // The words on the screen so far, in the box or above the three buttons.
      words: async () => (phone && (await t.bar.count()) ? (await t.bar.locator('.vmsg-words').innerText()) : await t.field.inputValue()).split(/\s+/).filter((word) => word === 'hum').length,
      live: () => t.bar.locator('.vmsg-live').count(),
      closed: () => page.evaluate(() => window.streams.every((stream) => stream.getTracks().every((track) => track.readyState === 'ended'))),
      shot: async (file) => {
        if (process.env.RGOS_SCREENSHOTS) await page.screenshot({ path: process.env.RGOS_SCREENSHOTS + '/server-' + file + '.png' })
      },
      record: async () => {
        await t.press(t.mic)
        await expect(phone ? t.bar : t.pill).toBeVisible()
        await page.waitForFunction(() => window.talk)
        await page.waitForTimeout(250)
      },
    }
    try {
      await page.goto(origin + '/n/' + threadId)
      await expect(t.mic).toBeVisible()
      await body(t)
      assert.equal(program.most <= 1, true, 'one piece at a time')
      passed.push(name)
    } catch (error) {
      await page.screenshot({ path: (process.env.RGOS_SCREENSHOTS ?? '/tmp') + '/failed.png' }).catch(() => undefined)
      error.message = name + ': ' + error.message
      throw error
    } finally {
      await context.close()
    }
  }
  const near = (got, want, by = 1) => assert(Math.abs(got - want) <= by, 'got ' + got + ' words, expected about ' + want)

  for (const [name, width] of [['mac', 1150], ['phone', 390]]) {
    const send = name === 'mac' ? 'Send' : 'Send voice message'
    await check(name + ': words appear while talking, settle at a pause, and send whole', { width }, async (t) => {
      await t.field.fill('Typed first.')
      await t.record()
      await expect(t.page.getByText('Use browser dictation?')).toHaveCount(0)
      assert.equal(await t.run(() => localStorage.getItem('rgos.voice-typing.v1')), null)
      await t.run(() => window.talk(true))
      await t.wait(3000)
      assert((await t.words()) >= 2, 'words show before the pause')
      if (t.phone) assert((await t.live()) >= 2, 'the newest words have the bot color')
      await t.shot(name + '-live')
      await t.run(() => window.talk(false))
      await t.wait(1600)
      near(await t.words(), 6)
      if (t.phone) assert.equal(await t.live(), 5)
      await t.talk(2000)
      await t.press(t.button(send))
      await expect.poll(() => t.sends.length).toBe(1)
      near(t.sends[0].text.match(/hum/g).length, 10)
      assert.match(t.sends[0].text, /^Typed first\. hum/)
      await expect(t.field).toHaveValue('')
      assert.equal(await t.closed(), true)
    })
    await check(name + ': a refused browser service hands over without another press', { width, service: refuses, agreed: true }, async (t) => {
      await t.record()
      await t.talk(1500)
      await t.press(name === 'mac' ? t.pill : t.button('Edit before sending'))
      await expect.poll(() => t.field.inputValue()).toMatch(/hum hum/)
      await expect(t.mic.or(t.button('Send'))).not.toHaveCount(0)
      assert.equal(await t.run(() => window.tries), 1)
      await t.field.fill('')
      await t.record()
      assert.equal(await t.run(() => window.tries), 1, 'the refusal is remembered')
      assert.equal(t.sends.length, 0)
    })
    await check(name + ': a working browser service is still the one used', { width, service: works, agreed: true }, async (t) => {
      await t.press(t.mic)
      await expect(t.phone ? t.bar : t.pill).toBeVisible()
      await t.wait(1000)
      assert.equal(await t.run(() => window.browserUsed), true)
      assert.equal(program.pieces.length, 0)
    })
    await check(name + ': a slow server says it is writing, then sends once', { width, delay: 2500 }, async (t) => {
      await t.record()
      await t.talk(2600)
      await t.press(t.button(send))
      await expect(t.page.getByText('Writing it out…').first()).toBeVisible()
      await t.shot(name + '-writing')
      assert.equal(t.sends.length, 0)
      await expect.poll(() => t.sends.length, { timeout: 9000 }).toBe(1)
      near(t.sends[0].text.match(/hum/g).length, 5)
    })
    await check(name + ': cancel throws everything away, here and on the server', { width, delay: 3000 }, async (t) => {
      await t.field.fill('Keep me')
      await t.record()
      await t.talk(2000)
      if (t.phone) await t.press(t.button('Cancel voice message'))
      else await t.page.keyboard.press('Escape')
      await expect(t.field).toHaveValue('Keep me')
      await expect.poll(() => program.ended).toBe(1)
      await t.wait(1800)
      assert.equal(program.pieces.length, 0)
      await expect(t.field).toHaveValue('Keep me')
      assert.equal(await t.closed(), true)
      assert.equal(t.sends.length, 0)
    })
    await check(name + ': without the speech program it says so and offers a voice note', { width, ready: false }, async (t) => {
      await t.press(t.mic)
      await expect(t.page.getByText('isn’t set up on your server yet')).toBeVisible()
      await expect(t.bar).toHaveCount(0)
      await t.shot(name + '-not-installed')
      await t.press(t.button('Record voice note'))
      await expect(t.page.locator('dialog[open],[role="dialog"]').first()).toBeVisible()
    })
    await check(name + ': a server that stops answering keeps the words and sends nothing', { width }, async (t) => {
      await t.record()
      await t.talk(2000)
      await t.wait(1500)
      program.fail = { expose: true, status: 400 }
      await t.talk(1500)
      await t.press(t.button(send))
      await expect(t.page.getByRole('alert')).toContainText('last words couldn’t be written down')
      assert.match(await t.field.inputValue(), /^hum hum hum/)
      await t.wait(400)
      assert.equal(t.sends.length, 0)
    })
    await check(name + ': a microphone that is not allowed', { width }, async (t) => {
      await t.run(() => (window.denied = true))
      await t.press(t.mic)
      await expect(t.page.getByRole('alert')).toContainText('Allow microphone')
      await expect(t.mic).toBeVisible()
    })
    await check(name + ': silence is never sent to be written, or as a message', { width }, async (t) => {
      await t.record()
      await t.wait(2500)
      await t.press(t.button(send))
      await expect(t.page.getByText('Didn’t catch that.')).toBeVisible()
      assert.equal(program.pieces.length, 0)
      assert.equal(t.sends.length, 0)
    })
  }
  await check('phone: the iPhone Home Screen app goes straight to the server', { width: 390, service: homeScreen }, async (t) => {
    await t.record()
    await t.talk(1500)
    await t.press(t.button('Edit before sending'))
    await expect.poll(() => t.field.inputValue()).toMatch(/hum hum/)
    assert.equal(await t.run(() => window.browserUsed), undefined)
    assert.equal(t.sends.length, 0)
  })
  // The app can be newer than the server's speech part. Then it is as before.
  const older = { expose: true, status: 503, message: 'Videos are not set up on this server.' }
  for (const [name, change] of [['no speech part', { ready: false }], ['a speech part from before this', { fail: older }]])
    await check('phone: the iPhone Home Screen app with ' + name + ' offers the keyboard and a voice note', { width: 390, service: homeScreen, ...change }, async (t) => {
      await t.field.fill('Keep me')
      await t.press(t.mic)
      await t.page.waitForFunction(() => window.talk)
      await t.talk(2500)
      await expect(t.page.getByText('Speech to text isn’t set up on your server yet. Use the microphone on your keyboard, or record a voice note.')).toBeVisible()
      await expect(t.bar).toHaveCount(0)
      await expect(t.field).toHaveValue('Keep me')
      // An iPhone keeps the microphone for the next press, silenced.
      await expect.poll(() => t.run(() => window.streams.every((stream) => stream.getAudioTracks().every((track) => !track.enabled)))).toBe(true)
      assert.equal(t.sends.length, 0)
      await t.shot('phone-' + (change.ready === false ? 'missing' : 'older'))
      await t.press(t.button('Record voice note'))
      await expect(t.page.locator('dialog[open],[role="dialog"]').first()).toBeVisible()
    })
  for (const [name, width] of [['mac', 1150], ['phone', 390]])
    await check(name + ': without the speech part, each press still tries the browser first', { width, ready: false, service: refuses, agreed: true }, async (t) => {
      for (const tries of [1, 2]) {
        await t.press(t.mic)
        await expect.poll(() => t.run(() => window.tries)).toBe(tries)
        await expect(t.page.getByText('Speech to text isn’t available in this browser. You can record a voice note instead.')).toBeVisible()
        await expect(t.mic).toBeVisible()
        await t.press(t.button('Dismiss'))
      }
    })
  await check('phone: a passing failure is tried again and nothing is lost', { width: 390, fail: { expose: true, status: 400 } }, async (t) => {
    await t.record()
    setTimeout(() => (program.fail = undefined), 1900)
    await t.talk(3000)
    await t.press(t.button('Send voice message'))
    await expect.poll(() => t.sends.length).toBe(1)
    near(t.sends[0].text.match(/hum/g).length, 6)
  })
  await check('phone: talking on without a pause is cut into pieces', { width: 390, delay: 600 }, async (t) => {
    await t.record()
    await t.talk(15000)
    await t.press(t.button('Send voice message'))
    await expect.poll(() => t.sends.length).toBe(1)
    near(t.sends[0].text.match(/hum/g).length, 30, 2)
    assert(program.pieces.every(({ seconds }) => seconds <= 13))
  })
  assert.deepEqual(errors, [])
  console.log('PASS ' + passed.length + ' checks of voice messages on the own server.\n  ' + passed.join('\n  '))
} finally {
  await browser?.close()
  server.closeAllConnections()
  server.close()
  runtime.close()
}
