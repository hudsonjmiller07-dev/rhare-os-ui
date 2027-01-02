// A bot's quick first message and its silent reaction, on a branded build and
// a temporary server with made-up chats. No model runs.
//   RGOS_TEST_DIST=/path/to/branded/dist node web/rgos/first-message-smoke.mjs
import { chromium, expect as strict } from '@playwright/test'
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

const expect = strict.configure({ timeout: 10000 })
const dist = process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url))
const output = process.env.RGOS_TEST_OUTPUT
if (output) mkdirSync(output, { recursive: true })
process.umask(0o077)
const root = mkdtempSync(join(tmpdir(), 'rgos-first-'))
const browser = await chromium.launch()
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function visit(size, options) {
  const directory = join(root, size)
  mkdirSync(directory)
  const storage = openStorage({ directory })
  const listeners = new Set()
  let turn
  const runtime = createRuntime({
    path: join(directory, 'chat.sqlite'),
    memoryOptions: { env: {} },
    availability: async () => ({ claude: { ready: true } }),
    onChange: () => listeners.forEach((fn) => fn()),
    vaultHas: ({ label }) => !!label,
    runWithFallback: ([provider], _, hooks) =>
      new Promise((resolve) => {
        hooks.onStart(provider)
        turn = {
          part: (text) => hooks.onPartial(provider, text),
          done: (value) => resolve({ provider, text: JSON.stringify(value) }),
        }
      }),
  })
  const server = createApp({
    runtime: storage.protect(runtime),
    push: { publicKey: null },
    subscribe: (fn) => (listeners.add(fn), () => listeners.delete(fn)),
    dist,
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const ada = await runtime.action({ type: 'createBot', name: 'Ada', order: ['claude'] })
  const bea = await runtime.action({ type: 'createBot', name: 'Bea', order: ['claude'] })
  const context = await browser.newContext({ ...options, colorScheme: 'dark' })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.stack))
  const picture = (name) => output && page.screenshot({ path: join(output, name + '-' + size + '.png') })
  const origin = 'http://127.0.0.1:' + server.address().port
  await page.goto(origin + '/n/' + ada.threadId)
  const box = page.getByRole('textbox', { name: 'Message', exact: true })
  const log = page.getByRole('log')
  const say = async (text) => {
    turn = undefined
    await box.fill(text)
    await page.getByRole('button', { name: /^Send/ }).click()
    for (let i = 0; i < 300 && !turn; i++) await pause(20)
    assert.ok(turn, 'the bot never started')
  }
  // Every frame: the first message may never blink out or move once shown.
  await page.evaluate(() => {
    window.watched = []
    const look = () => {
      const el = [...document.querySelectorAll('[role=log] .theirs .bubble')].find((b) => b.textContent.includes('Writing the caption now'))
      window.watched.push(el ? Math.round(el.getBoundingClientRect().height) : 0)
      window.watching = requestAnimationFrame(look)
    }
    look()
  })

  await say('Write a caption for the cinnamon rolls')
  await expect(log.locator('.is-typing')).toHaveCount(1)
  turn.part('{"first":"On it. Writing the caption now.","text":"')
  await expect(log.getByText('On it. Writing the caption now.')).toHaveCount(1)
  await expect(log.locator('.is-typing')).toHaveCount(1)
  await pause(300)
  await picture('working')
  const reading = await context.newPage()
  await reading.goto(origin + '/n/' + ada.threadId)
  await expect(reading.getByRole('log').getByText('On it. Writing the caption now.')).toBeVisible()
  await expect(reading.locator('.unread-line')).toHaveCount(0)
  await reading.close()
  for (const word of 'Fresh cinnamon rolls, warm from the oven at 7am every Friday.'.split(' ')) {
    turn.part(word + ' ')
    await pause(25)
  }
  turn.done({ first: 'On it. Writing the caption now.', text: 'Fresh cinnamon rolls, warm from the oven at 7am every Friday.' })
  await expect(log.locator('.is-typing')).toHaveCount(0)
  await expect(log.getByText('warm from the oven')).toHaveCount(1)
  await expect(log.getByText('On it. Writing the caption now.')).toHaveCount(1)
  await pause(300)
  await picture('done')
  const seen = await page.evaluate(() => (cancelAnimationFrame(window.watching), window.watched))
  const shown = seen.slice(seen.findIndex((h) => h > 0))
  assert.ok(shown.every((h) => h > 0), 'the first message blinked')
  assert.ok(new Set(shown).size <= 2, 'the first message changed size: ' + [...new Set(shown)])

  // Another chat is open when a silent reaction arrives: no dot, no message.
  await say('ok perfect, thanks!')
  const nod = turn
  await page.goto(origin + '/n/' + bea.threadId)
  await expect(box).toBeVisible()
  nod.done({ text: '', reaction: '👍' })
  await pause(900)
  if (size === 'mac') {
    const row = page.locator('#roster-chat-' + ada.threadId)
    await expect(row).toBeVisible()
    await expect(row.locator('.dot')).toHaveCount(0)
    await expect(row).toContainText('ok perfect, thanks!')
  }
  await page.goto(origin + '/n/' + ada.threadId)
  await expect(log.getByText('ok perfect, thanks!')).toHaveCount(1)
  await expect(log.getByRole('button', { name: /👍/ })).toHaveCount(1)
  await expect(log.locator('.theirs')).toHaveCount(2)
  await expect(log.locator('.is-typing')).toHaveCount(0)
  await pause(300)
  await picture('nod')
  // The chat carries on as usual afterwards, and a nod seen live just appears.
  await say('ok')
  turn.done({ text: '', reaction: '👍' })
  await expect(log.getByRole('button', { name: /👍/ })).toHaveCount(2)
  await expect(log.locator('.is-typing')).toHaveCount(0)
  await say('And for Saturday?')
  turn.done({ text: 'Saturday rolls, same warm oven.' })
  await expect(log.getByText('Saturday rolls')).toHaveCount(1)

  // ---- The working line ----
  const line = log.locator('.live-task')
  const words = line.locator('.task-words')
  // Every frame: words, the row's place, the icon itself and the chat's end.
  const watch = () =>
    page.evaluate(() => {
      const log = document.querySelector('[role=log]')
      const ids = new Map()
      const id = (el) => (ids.has(el) || ids.set(el, ids.size), ids.get(el))
      const frames = (window.frames2 = [])
      const began = performance.now()
      const look = () => {
        const row = log.querySelector('.is-typing')
        const icon = row?.querySelector('.at-work svg')
        const at = icon?.closest('.at-work').getBoundingClientRect()
        frames.push({
          t: performance.now() - began,
          words: row?.querySelector('.task-words')?.textContent,
          icon: icon && id(icon) + '@' + [at.x, at.y, row.getBoundingClientRect().height].map(Math.round),
          last: [...log.querySelectorAll('.bubble')].at(-1).textContent,
          bottom: Math.round(log.scrollHeight - log.clientHeight - log.scrollTop),
        })
        window.watching = requestAnimationFrame(look)
      }
      look()
    })
  const watched = () => page.evaluate(() => (cancelAnimationFrame(window.watching), window.frames2))

  await say('Rewrite the intro')
  await expect(words).toHaveText('Handling it')
  // Let the send animation scroll to the new row before measuring whether
  // the text change itself moves the face.
  await expect.poll(() => log.evaluate(el => el.scrollHeight - el.scrollTop - el.clientHeight)).toBeLessThanOrEqual(1)
  await words.evaluate(async el => {
    const frame = () => new Promise(resolve => requestAnimationFrame(resolve))
    let stable = 0, last
    for (let i = 0; i < 90 && stable < 5; i++) {
      await frame()
      const top = el.getBoundingClientRect().top
      stable = top === last ? stable + 1 : 0
      last = top
    }
  })
  await watch()
  turn.part('{"doing":"Polishing the opening","text":"Fresh')
  await expect(words).toHaveText('Putting it together')
  await pause(500)
  await picture('doing')
  const steady = await watched()
  assert.deepEqual([...new Set(steady.map((f) => f.words))], ['Handling it', 'Putting it together'])
  assert.equal(new Set(steady.map((f) => f.icon)).size, 1, 'the row moved or the icon restarted: ' + [...new Set(steady.map((f) => f.icon))])
  await expect(line).toHaveAccessibleName('View task activity')
  await expect(line).toHaveAccessibleDescription('Ada · Putting it together · Claude')
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
  // The words leave as the message lands, in one frame, and the chat stays at its end.
  await watch()
  turn.done({ doing: 'Polishing the opening', text: 'Your new intro opens with the smell of fresh rolls.' })
  await expect(log.getByText('Your new intro')).toHaveCount(1)
  await pause(400)
  const landing = await watched()
  assert.ok(landing.every((f) => !!f.words || f.last.includes('Your new intro')), 'an empty frame between the line and the message')
  assert.ok(landing.every((f) => f.bottom <= 2), 'the chat jumped: ' + [...new Set(landing.map((f) => f.bottom))])
  await expect(log).not.toContainText('Polishing')

  // A fast reply must never echo a model's unchecked status text.
  await watch()
  await say('Quick one')
  turn.part('{"doing":"Checking the calendar","text":"Fri')
  await pause(250)
  turn.done({ doing: 'Checking the calendar', text: 'Friday works.' })
  await expect(log.getByText('Friday works.')).toHaveCount(1)
  assert.ok((await watched()).every(({ words }) => !words || ['Handling it', 'Putting it together'].includes(words)))

  // Saving a key never identifies the action on the working line.
  await say('Set up the store')
  turn.done({ text: 'I need the shop key first.', vaultRequest: { kind: 'env', label: 'Shop key' } })
  await expect(log.getByText('I need the shop key first.')).toHaveCount(1)
  const { messages } = await runtime.snapshot()
  turn = undefined
  await watch()
  await runtime.action({ type: 'vaultSaved', messageId: messages.at(-1).id })
  await expect(words).toHaveText('Handling it')
  await pause(300)
  await picture('saving')
  turn.part('{"text":"Got')
  await expect(words).toHaveText('Putting it together')
  // On screen, not only in the page: the answer below can come before the next frame.
  await page.waitForFunction(() => window.frames2.at(-1)?.words === 'Putting it together')
  await picture('typing')
  turn.done({ text: 'Got it, the shop key is saved.' })
  await expect(log.getByText('the shop key is saved')).toHaveCount(1)
  await expect(line).toHaveCount(0)
  assert.deepEqual([...new Set((await watched()).map((f) => f.words).filter(Boolean))], ['Handling it', 'Putting it together'])

  // Opening the same chat later restores the current phrase, without a timer.
  await say('Write the guide')
  turn.part('{"doing":"Writing the guide","text":"Step')
  const later = await context.newPage()
  later.on('pageerror', (e) => errors.push(e.stack))
  await later.clock.install()
  await later.goto(origin + '/n/' + ada.threadId)
  const long = later.getByRole('log').locator('.task-words')
  await later.clock.runFor(2000)
  await expect(long).toHaveText('Putting it together')
  await later.clock.runFor(61000)
  await expect(long).toHaveText('Putting it together')
  await later.clock.runFor(60000)
  await expect(long).toHaveText('Putting it together')
  if (output) await later.screenshot({ path: join(output, 'minutes-' + size + '.png') })
  const sweep = () => later.evaluate(() => {
    const el = document.querySelector('.task-words')
    return [getComputedStyle(el).animationName, getComputedStyle(el).maskImage]
  })
  assert.equal((await sweep())[0], 'task-sweep')
  await later.emulateMedia({ reducedMotion: 'reduce' })
  assert.equal((await sweep())[0], 'none')
  await later.emulateMedia({ colorScheme: 'light', reducedMotion: 'no-preference' })
  await later.evaluate(() => localStorage.setItem('rgos.preferences.v1', JSON.stringify({ theme: 'light' })))
  await later.reload()
  await later.clock.runFor(2000)
  await expect(long).toHaveText('Putting it together')
  await expect(later.locator(':root')).toHaveAttribute('data-theme', 'light')
  if (output) await later.screenshot({ path: join(output, 'light-' + size + '.png') })
  await later.close()
  await page.getByRole('button', { name: /^Stop/ }).first().click()
  await expect(line).toHaveCount(0)
  assert.deepEqual(errors, [])
  await context.close()
  server.closeAllConnections()
  server.close()
  runtime.close()
  storage.close?.()
  console.log('PASS', size)
}
try {
  await Promise.all([
    visit('mac', { viewport: { width: 1200, height: 800 } }),
    visit('phone', { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }),
  ])
} finally {
  await browser.close()
  rmSync(root, { recursive: true, force: true })
}
