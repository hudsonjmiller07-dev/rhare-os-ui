// Switching chats and typing stay smooth, on a branded build and a temporary
// server with made-up chats. No model runs.
//   RGOS_TEST_DIST=/path/to/branded/dist node web/rgos/smooth-smoke.mjs
// Times are the best of three tries, so a busy computer does not fail them.
import { chromium } from '@playwright/test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createApp } from '../../rgos/server/http.mjs'
import { createRuntime } from '../../rgos/server/runtime.mjs'
import { openStorage } from '../../rgos/server/storage.mjs'

const dist = process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url))
process.umask(0o077)
const directory = mkdtempSync(join(tmpdir(), 'rgos-smooth-'))
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const answers = [
  'On it.',
  'Here’s the plan.\n\n1. **Finish** the pages.\n2. Post one video.\n3. Call the leads.\n\nShall I start?',
  'This should do it:\n\n```js\nconst open = leads.filter((lead) => !lead.replied)\nfor (const lead of open) await remind(lead)\n```',
  '| Day | Task |\n| --- | --- |\n| Monday | Film |\n| Friday | Call |\n\nFriday is the tight one.',
  'The brief is at https://docs.google.com/document/d/abc/edit and the page at https://example.com/spring.',
]
let count = 0
const storage = openStorage({ directory })
const listeners = new Set()
const runtime = createRuntime({
  path: join(directory, 'chat.sqlite'),
  memoryOptions: { env: {} },
  availability: async () => ({ claude: { ready: true } }),
  onChange: () => listeners.forEach((fn) => fn()),
  runWithFallback: async ([provider]) => ({
    provider,
    text: JSON.stringify({ text: answers[count++ % answers.length] }),
  }),
})
const server = createApp({
  runtime: storage.protect(runtime),
  push: { publicKey: null },
  subscribe: (fn) => (listeners.add(fn), () => listeners.delete(fn)),
  dist,
})
const browser = await chromium.launch({ channel: 'chrome' })

async function fill() {
  const bots = []
  for (const name of ['Ada', 'Bea', 'Cal', 'Dee', 'Eve', 'Fay'])
    bots.push(await runtime.action({ type: 'createBot', name, order: ['claude'] }))
  for (const [i, { threadId }] of bots.entries())
    for (let n = 0; n < (i < 3 ? 60 : 8); n++) {
      await runtime.action({
        type: 'send',
        threadId,
        text: n % 3 ? 'What should we do about number ' + n + '?' : 'ok',
        requestId: randomUUID(),
      })
      for (let k = 0; k < 500 && (await runtime.snapshot()).runs.at(-1).status === 'working'; k++) await pause(2)
    }
}

// Looks at the page after every painted frame.
function watch() {
  const channel = new MessageChannel()
  const frames = (window.frames_ = [])
  let at = 0
  let last
  channel.port1.onmessage = () => {
    const stream = document.querySelector('.stream')
    const turns = stream?.getElementsByClassName('turn') ?? []
    const end = turns[turns.length - 1]
    const before = last
    last = end && { end, bottom: end.getBoundingClientRect().bottom }
    frames.push({
      at,
      seen: performance.now(),
      box: document.querySelector('.composer textarea')?.placeholder ?? '',
      head: document.querySelector('.who strong')?.textContent ?? '',
      row: document.querySelector('.chat-link[aria-current]')?.getAttribute('aria-label') ?? '',
      left: stream ? stream.scrollHeight - stream.clientHeight - stream.scrollTop : 0,
      moved: before && before.end === end ? Math.abs(last.bottom - before.bottom) : 0,
      rows: turns.length,
    })
  }
  const loop = (now) => {
    at = now
    channel.port2.postMessage(0)
    requestAnimationFrame(loop)
  }
  requestAnimationFrame(loop)
  addEventListener('pointerdown', (event) => (window.pressed_ = event.timeStamp), true)
}
const gaps = (frames) => frames.slice(1).map((frame, i) => frame.at - frames[i].at)
const middle = (list) => [...list].sort((a, b) => a - b)[list.length >> 1]
async function best(name, limit, attempt) {
  let least = Infinity
  for (let i = 0; i < 3 && least > limit; i++) least = Math.min(least, await attempt())
  console.log(name, Math.round(least) + ' ms, limit ' + limit)
  assert.ok(least <= limit, name + ' took ' + Math.round(least) + ' ms')
}

try {
  await fill()
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  const context = await browser.newContext({ viewport: { width: 1200, height: 800 }, serviceWorkers: 'block' })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.addInitScript(watch)
  await page.goto(origin)
  await page.waitForSelector('.composer textarea')
  await pause(2000)
  const slow = await context.newCDPSession(page)
  const speed = (rate) => slow.send('Emulation.setCPUThrottlingRate', { rate })
  const spots = {}
  for (const name of ['Ada', 'Bea', 'Cal', 'Dee', 'Eve', 'Fay']) {
    const box = await page.locator('.chat-link[aria-label="' + name + '"]').boundingBox()
    spots[name] = [box.x + box.width / 2, box.y + box.height / 2]
  }
  const collect = () => page.evaluate(() => window.frames_.splice(0))

  // One frame shows the old chat, the next shows all of the new one.
  async function visit(name) {
    await collect()
    await page.mouse.click(...spots[name])
    await pause(450)
    const frames = await collect()
    const pressed = await page.evaluate(() => window.pressed_)
    const from = frames.findIndex((frame) => frame.box.endsWith(name))
    assert.ok(from >= 0, name + ' never opened')
    for (const [i, frame] of frames.slice(from).entries()) {
      assert.ok(frame.box.endsWith(name) && frame.head === name && frame.row === name, 'two chats in one frame')
      assert.ok(frame.left <= 1, name + ' was not at its latest message')
      assert.ok(!i || frame.moved <= 1, name + ' moved ' + frame.moved + ' after it opened')
    }
    assert.ok(frames[from].rows <= 20, name + ' drew ' + frames[from].rows + ' messages before it showed')
    return frames[from].seen - pressed
  }
  const tour = async () => {
    const times = []
    for (const name of ['Ada', 'Dee', 'Bea', 'Eve', 'Cal', 'Fay']) times.push(await visit(name))
    return middle(times)
  }
  await visit('Fay')
  await best('switch', 60, tour)
  await speed(4)
  await best('switch, slow computer', 160, tour)

  // Quick clicks all count, and the last one wins.
  await collect()
  const quick = ['Ada', 'Bea', 'Cal', 'Dee', 'Eve', 'Fay', 'Cal', 'Ada', 'Bea']
  for (const name of quick) {
    await page.mouse.click(...spots[name])
    await pause(60)
  }
  await pause(700)
  const ran = await collect()
  assert.ok(ran.at(-1).box.endsWith('Bea'), 'the last click lost')
  assert.ok(ran.every((f) => f.box.endsWith(f.head) && f.head === f.row), 'two chats in one frame')

  // Letters appear at once and never wait for old messages.
  const box = page.locator('.composer textarea')
  await box.focus()
  await best('longest frame while typing, slow computer', 70, async () => {
    await box.fill('')
    await pause(900)
    await collect()
    for (const letter of 'can you check the numbers again now') {
      await page.keyboard.press(letter === ' ' ? 'Space' : letter)
      await pause(35)
    }
    return Math.max(...gaps(await collect()))
  })
  await box.fill('')
  assert.deepEqual(errors, [])
  console.log('PASS')
} finally {
  await browser.close()
  server.closeAllConnections()
  server.close()
  runtime.close()
  storage.close?.()
  rmSync(directory, { recursive: true, force: true })
}
