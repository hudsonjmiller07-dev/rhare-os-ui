// Talking to a bot on the owner's iPhone: one microphone question for the whole
// visit, words soon after he speaks, in that bot's color, and a message box
// that is as wide as the old app's while the keyboard is open.
// The microphone is made up and counts how often it is asked for. The speech
// program is made up and takes as long as the real one was estimated to take.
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
// The real program took about 2.5 seconds for 8 seconds of sound, and its time
// follows the part of its 30-second window it is told to fill (hear.mjs).
const part = (seconds, rough) => Math.max(rough ? 256 : 512, Math.ceil(seconds * 50) + (rough ? 64 : 128))
let unit
const reset = () => (unit = { ready: true, drafts: true, quick: false, garbage: false, pieces: [] })
reset()
const speech = createLiveSpeech({
  ready: () => unit.ready,
  hear: async (file, { seconds, draft, signal }) => {
    const { drafts, quick, garbage } = unit
    const rough = !!draft && drafts
    await new Promise((resolve, reject) => {
      const timer = setTimeout(resolve, quick ? 60 : (2500 * part(seconds, rough)) / 528)
      signal.addEventListener('abort', () => (clearTimeout(timer), reject(signal.reason)), { once: true })
    })
    const sound = new Int16Array(file.buffer.slice(file.byteOffset + 44, file.byteOffset + file.length))
    let loud = 0
    for (let at = 0; at + 320 <= sound.length; at += 320) if (sound.subarray(at, at + 320).some((value) => Math.abs(value) > 1500)) loud += 0.02
    unit.pieces.push({ seconds, rough })
    const text = Array(rough && garbage ? 200 : Math.round(loud * 2)).fill('hum').join(' ')
    return draft ? { text, rough } : text
  },
})
const server = createApp({
  runtime, speech,
  subscribe: (fn) => (listeners.add(fn), () => listeners.delete(fn)),
  push: { publicKey: null },
  dist: process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url)),
})

function iphone() {
  window.asked = 0
  window.recognitions = 0
  window.streams = []
  class Silent {
    start() {
      window.recognitions++
    }
    stop() {}
    abort() {}
  }
  Object.defineProperty(window, 'webkitSpeechRecognition', { value: Silent, configurable: true })
  Object.defineProperty(window, 'SpeechRecognition', { value: undefined, configurable: true })
  Object.defineProperty(navigator, 'userAgent', { value: 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148' })
  Object.defineProperty(navigator, 'maxTouchPoints', { value: 5 })
  const real = window.matchMedia.bind(window)
  window.matchMedia = (query) => (query.includes('display-mode: standalone') ? { ...real('all'), matches: true, addEventListener() {}, removeEventListener() {} } : real(query))
  navigator.mediaDevices.getUserMedia = async () => {
    window.asked++
    const context = new AudioContext()
    await context.resume()
    const out = context.createMediaStreamDestination()
    const hum = new OscillatorNode(context, { frequency: 220 })
    const gain = new GainNode(context, { gain: 0 })
    const room = new OscillatorNode(context, { frequency: 90 })
    hum.connect(gain).connect(out)
    room.connect(new GainNode(context, { gain: 0.002 })).connect(out)
    hum.start()
    room.start()
    const [track] = out.stream.getAudioTracks()
    let muted = false
    Object.defineProperty(track, 'muted', { get: () => muted })
    window.mute = (on) => {
      muted = on
      track.dispatchEvent(new Event(on ? 'mute' : 'unmute'))
    }
    window.talk = (on) => gain.gain.setValueAtTime(on ? 0.3 : 0, context.currentTime)
    window.streams.push(out.stream)
    return out.stream
  }
  let away = false
  let skipped = 0
  const now = Date.now.bind(Date)
  Date.now = () => now() + skipped
  Object.defineProperty(document, 'hidden', { get: () => away })
  window.leave = () => {
    away = true
    window.mute?.(true)
    document.dispatchEvent(new Event('visibilitychange'))
  }
  window.comeBack = (after) => {
    skipped += after
    away = false
    document.dispatchEvent(new Event('visibilitychange'))
    setTimeout(() => window.mute?.(false), 150)
  }
}

let browser
const passed = []
const failed = []
const numbers = []
try {
  const bot = async (name, color, icon) =>
    (await runtime.action({
      type: 'createBot', name, order: ['claude', 'chatgpt'],
      appearance: { version: null, confirmed: true, color, shape: 'Circle', icon },
    })).threadId
  const green = await bot('Script Writer', '#14c16f', 'BotSpark')
  const blue = await bot('CEO', '#1e87fc', 'BotFrost')
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  browser = await chromium.launch({ headless: true, args: ['--autoplay-policy=no-user-gesture-required'] })
  async function check(name, { thread = green, light, ...change }, body) {
    reset()
    Object.assign(unit, change)
    const context = await browser.newContext({ isMobile: true, hasTouch: true, serviceWorkers: 'block', viewport: { width: 402, height: 560 }, deviceScaleFactor: 2 })
    const page = await context.newPage()
    page.setDefaultTimeout(8000)
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    const sends = []
    await page.route('**/*', (route) => {
      const req = route.request()
      const url = new URL(req.url())
      if (url.origin !== origin) return route.abort()
      if (url.pathname === '/api/action' && req.postDataJSON().type === 'send') sends.push(req.postDataJSON())
      return route.continue()
    })
    await page.addInitScript(iphone)
    const button = (name) => page.getByRole('button', { name, exact: true })
    const t = {
      page, sends, button,
      field: page.locator('.composer textarea'),
      mic: page.locator('.composer').getByRole('button', { name: 'Dictate message' }),
      bar: page.getByRole('group', { name: 'Voice message' }),
      run: (fn, arg) => page.evaluate(fn, arg),
      wait: (ms) => page.waitForTimeout(ms),
      asked: () => page.evaluate(() => window.asked),
      record: async () => {
        await t.mic.tap()
        await expect(t.bar).toBeVisible()
        await page.waitForFunction(() => window.talk)
        await t.wait(200)
      },
      talk: async (ms) => {
        await page.evaluate(() => window.talk(true))
        await t.wait(ms)
        await page.evaluate(() => window.talk(false))
      },
      // What is on the screen, every 50 ms of a talk.
      follow: (ms) =>
        page.evaluate(async (ms) => {
          const began = performance.now()
          const shown = []
          window.talk(true)
          for (;;) {
            const at = (performance.now() - began) / 1000
            if (at * 1000 > ms) break
            const words = (document.querySelector('.vmsg-words')?.innerText.match(/hum/g) ?? []).length
            if (words > (shown.at(-1)?.words ?? 0)) shown.push({ at, words })
            await new Promise((resolve) => setTimeout(resolve, 50))
          }
          window.talk(false)
          return shown
        }, ms),
      shot: async (file) => {
        if (process.env.RGOS_SCREENSHOTS) await page.screenshot({ path: process.env.RGOS_SCREENSHOTS + '/' + file + '.png' })
      },
    }
    try {
      await page.goto(origin + '/n/' + thread)
      await expect(t.mic).toBeVisible()
      if (light) await page.evaluate(() => (document.documentElement.dataset.theme = 'light'))
      await body(t)
      assert.deepEqual(errors, [])
      passed.push(name)
    } catch (error) {
      failed.push(name + ': ' + error.message.split('\n').slice(0, 4).join(' '))
    } finally {
      await context.close()
    }
  }

  await check('five recordings and a voice note ask for the microphone once', { quick: true }, async (t) => {
    const ends = ['Cancel voice message', 'Edit before sending', 'Send voice message', 'Cancel voice message', 'Send voice message']
    for (const end of ends) {
      await t.record()
      assert.equal(await t.run(() => window.streams.at(-1).getAudioTracks()[0].enabled), true)
      await t.talk(900)
      await t.button(end).tap()
      await expect(t.bar).toHaveCount(0)
      if (end.startsWith('Edit')) {
        await expect.poll(() => t.field.inputValue()).toMatch(/hum/)
        await t.field.fill('')
      }
      // Nothing is heard between two recordings.
      await expect.poll(() => t.run(() => window.streams.every((stream) => stream.getAudioTracks().every((track) => !track.enabled || track.readyState === 'ended')))).toBe(true)
      await t.wait(250)
    }
    await expect.poll(() => t.sends.length).toBe(2)
    // Without the speech part the app offers a voice note. Same microphone.
    unit.ready = false
    await t.mic.tap()
    await t.button('Record voice note').tap()
    await expect(t.page.getByText('Live transcript')).toHaveCount(0)
    await t.button('Start recording').tap()
    await expect(t.page.getByText('Recording · 5-minute limit')).toBeVisible()
    await t.talk(1200)
    await t.page.locator('.recorder-body ~ footer').getByRole('button').last().tap()
    await expect(t.page.getByLabel('Listen to recording')).toBeVisible()
    assert.equal(await t.asked(), 1)
    assert.equal(await t.run(() => window.recognitions), 0)
  })
  await check('a short time in another app does not ask again, a long one lets the microphone go', { quick: true }, async (t) => {
    await t.record()
    await t.button('Cancel voice message').tap()
    await t.run(() => window.leave())
    await t.wait(100)
    await t.run(() => window.comeBack(60_000))
    await t.record()
    await t.talk(900)
    await expect(t.bar).toContainText('hum')
    // Leaving in the middle of a recording keeps the words and the permission.
    await t.run(() => window.leave())
    await expect(t.bar).toHaveCount(0)
    await expect(t.field).toHaveValue(/hum/)
    await t.field.fill('')
    await t.run(() => window.comeBack(1000))
    await t.record()
    await t.button('Cancel voice message').tap()
    assert.equal(await t.asked(), 1)
    await t.run(() => window.leave())
    await t.run(() => window.comeBack(6 * 60_000))
    assert.equal(await t.run(() => window.streams[0].getAudioTracks()[0].readyState), 'ended')
    await t.record()
    assert.equal(await t.asked(), 2)
  })
  await check('a microphone that iOS took away is asked for again, and works', { quick: true }, async (t) => {
    await t.record()
    await t.button('Cancel voice message').tap()
    await t.run(() => window.streams[0].getAudioTracks()[0].stop())
    await t.record()
    await t.talk(900)
    await expect(t.bar).toContainText('hum')
    assert.equal(await t.asked(), 2)
  })

  const timing = (name, want, change) =>
    check(name, change, async (t) => {
      await t.record()
      const shown = await t.follow(9500)
      await t.shot('live')
      const first = shown[0]?.at ?? Infinity
      const gaps = shown.slice(1).map(({ at }, i) => at - shown[i].at)
      // How far the screen is behind him: what he has said, less what it shows.
      const behind = []
      for (let at = 2; at < 9.5; at += 0.1) behind.push(at - (shown.findLast((each) => each.at <= at)?.words ?? 0) / 2)
      const mean = behind.reduce((sum, x) => sum + x, 0) / behind.length
      const line = `${name}: first words ${first.toFixed(1)} s, longest wait for more ${Math.max(0, ...gaps).toFixed(1)} s, on average ${mean.toFixed(1)} s behind`
      numbers.push(line)
      const sent = performance.now()
      await t.button('Send voice message').tap()
      await expect.poll(() => t.sends.length, { timeout: 15000, intervals: [50] }).toBe(1)
      numbers.push('  sent ' + ((performance.now() - sent) / 1000).toFixed(1) + ' s after the arrow')
      const words = t.sends[0].text.match(/hum/g).length
      assert(Math.abs(words - 19) <= 2, 'sent ' + words + ' words of 19')
      assert.equal(unit.pieces.at(-1).rough, false, 'the last words are written with care')
      assert(first <= want.first, line)
      assert(Math.max(0, ...gaps) <= want.gap, line)
    })
  await timing('words while he talks, new media part', { first: 2.1, gap: 2.8 }, {})
  await timing('words while he talks, media part as it is today', { first: 3.4, gap: 3.2 }, { drafts: false })
  await check('a draft that repeats itself is never shown or sent', { garbage: true, quick: true }, async (t) => {
    await t.record()
    const shown = await t.follow(2500)
    assert(shown.every(({ words }) => words <= 8), JSON.stringify(shown))
    await t.button('Send voice message').tap()
    await expect.poll(() => t.sends.length).toBe(1)
    assert(t.sends[0].text.match(/hum/g).length <= 7)
  })

  const hue = (css) => {
    const pen = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true })
    pen.fillStyle = css
    pen.fillRect(0, 0, 1, 1)
    const [r, g, b] = [...pen.getImageData(0, 0, 1, 1).data].map((v) => v / 255)
    const most = Math.max(r, g, b), range = most - Math.min(r, g, b)
    const at = most === r ? ((g - b) / range + 6) % 6 : most === g ? (b - r) / range + 2 : (r - g) / range + 4
    return { hue: at * 60, strong: range / most }
  }
  for (const light of [false, true])
    for (const [name, thread, color] of [['Script Writer', green, '#14c16f'], ['CEO', blue, '#1e87fc']])
      await check(`the newest words have the color of ${name}, ${light ? 'light' : 'dark'}, also once confirmed`, { thread, light, quick: true }, async (t) => {
        await t.record()
        const look = () => t.run(({ hue, color }) => {
          const read = new Function('return ' + hue)()
          const wanted = read(color)
          return [...document.querySelectorAll('.vmsg-words p > span')].slice(-4, -1).map((word) => {
            const got = read(getComputedStyle(word).color)
            return { off: Math.abs(got.hue - wanted.hue), strong: got.strong }
          })
        }, { hue: hue.toString(), color })
        const right = (words) => assert(words.length >= 2 && words.every(({ off, strong }) => off < 25 && strong > 0.35), JSON.stringify(words))
        await t.run(() => window.talk(true))
        await t.wait(2600)
        right(await look())
        await t.run(() => window.talk(false))
        await t.wait(1400)
        assert.equal(unit.pieces.at(-1).rough, false)
        right(await look())
        assert.equal(await t.run(() => document.documentElement.dataset.theme), light ? 'light' : 'dark')
        await t.shot('color-' + name.replace(' ', '-').toLowerCase() + (light ? '-light' : '-dark'))
      })

  await check('with the keyboard open the message box is as wide as the old app’s', {}, async (t) => {
    const edges = () => t.run(() => {
      const pill = document.querySelector('.composer').getBoundingClientRect()
      return [Math.round(pill.left), Math.round(innerWidth - pill.right), Math.round(innerHeight - pill.bottom)]
    })
    await t.field.tap()
    await t.run(() => document.querySelector('.chat').toggleAttribute('data-keyboard', true))
    const [left, right, below] = await edges()
    assert.deepEqual([left, right], [18, 18])
    assert(below <= 8, below + ' below')
    await t.field.fill('One\ntwo\nthree')
    assert((await t.field.boundingBox()).height > 60, 'several lines fit')
    // Apple hides the room only it needs to hide.
    assert.equal(await t.run(() => (function find(rules) {
      return [...rules].some((rule) => /-webkit-touch-callout/.test(rule.conditionText ?? '') || (rule.cssRules && find(rule.cssRules)))
    })([...document.styleSheets].flatMap((sheet) => [...sheet.cssRules]))), true)
    await t.wait(400)
    await t.shot('keyboard-box')
  })

  console.log(numbers.join('\n'))
  if (failed.length) throw Error(failed.length + ' of ' + (failed.length + passed.length) + ' failed\n  ' + failed.join('\n  ') + '\npassed\n  ' + passed.join('\n  '))
  console.log('PASS ' + passed.length + ' checks of talking on an iPhone.\n  ' + passed.join('\n  '))
} finally {
  await browser?.close()
  server.closeAllConnections()
  server.close()
  runtime.close()
}
