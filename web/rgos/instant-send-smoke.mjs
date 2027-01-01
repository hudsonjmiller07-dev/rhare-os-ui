// A sent message shows at once, letters typed meanwhile stay, and nothing goes
// out twice. On a branded build and a temporary server. No model runs.
//   RGOS_TEST_DIST=/path/to/branded/dist node web/rgos/instant-send-smoke.mjs
// RGOS_TEST_SIZE=mac|phone picks one size. RGOS_TEST_ONLY='files|vault' picks checks.
import { chromium, expect as strict } from '@playwright/test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createAttachments } from '../../rgos/server/attachments.mjs'
import { createApp } from '../../rgos/server/http.mjs'
import { createRuntime } from '../../rgos/server/runtime.mjs'
import { openStorage } from '../../rgos/server/storage.mjs'
import { createVault } from '../../rgos/server/vault.mjs'

const expect = strict.configure({ timeout: 10000 })
const dist = process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url))
const output = process.env.RGOS_TEST_OUTPUT
if (output) mkdirSync(output, { recursive: true })
const only = process.env.RGOS_TEST_ONLY && new RegExp(process.env.RGOS_TEST_ONLY, 'i')
process.umask(0o077)
const root = mkdtempSync(join(tmpdir(), 'rgos-instant-'))
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const sizes = {
  mac: { viewport: { width: 1200, height: 800 } },
  phone: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
}
const pixel = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
)
const browser = await chromium.launch({ channel: 'chrome' })
const checks = []
const check = (name, run) => checks.push({ name, run })

async function visit(size, { name, run }, number) {
  const directory = join(root, size + number)
  mkdirSync(directory)
  const storage = openStorage({ directory })
  const listeners = new Set()
  const attachments = createAttachments({ directory, storage })
  const runtime = createRuntime({
    attachments,
    path: join(directory, 'chat.sqlite'),
    memoryOptions: { env: {} },
    availability: async () => ({ claude: { ready: true }, chatgpt: { ready: true } }),
    onChange: () => listeners.forEach((fn) => fn()),
    runWithFallback: async ([provider]) => ({ provider, text: JSON.stringify({ text: 'Noted.' }) }),
  })
  const vault = createVault({ directory, key: randomBytes(32) })
  const server = createApp({
    runtime: storage.protect(runtime),
    vault,
    attachments,
    push: { publicKey: null },
    subscribe: (fn) => (listeners.add(fn), () => listeners.delete(fn)),
    dist,
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  const ada = await runtime.action({ type: 'createBot', name: 'Ada', order: ['claude', 'chatgpt'] })
  await runtime.action({ type: 'createBot', name: 'Bea', order: ['claude'] })
  const context = await browser.newContext({ ...sizes[size], serviceWorkers: 'block' })
  const errors = []
  const sends = []
  async function open() {
    const page = await context.newPage()
    page.setDefaultTimeout(10000)
    page.on('pageerror', (e) => errors.push(e.stack))
    page.on('request', (r) => {
      if (r.url() !== origin + '/api/action') return
      const body = r.postDataJSON()
      if (body.type === 'send') sends.push(body)
    })
    await page.goto(origin + '/n/' + ada.threadId)
    const t = {
      page,
      size,
      box: page.getByRole('textbox', { name: 'Message', exact: true }),
      log: page.getByRole('log'),
      unsent: page.locator('.unsent'),
      error: page.locator('.compose-error'),
      button: (label) => page.getByRole('button', { name: label, exact: true }),
      mine: (text) => page.locator('[role=log] article.mine').filter({ hasText: text }),
    }
    await expect(t.box).toBeVisible()
    // The draft store is open once Send accepts a message.
    await t.box.fill('ready')
    await expect(t.button('Send')).toBeEnabled()
    await t.box.fill('')
    t.write = async (text) => {
      await t.box.fill(text)
      await t.button('Send').click()
    }
    // The next send waits at the server's door until it is let in or refused.
    t.hold = async () => {
      const arrived = Promise.withResolvers()
      const answer = Promise.withResolvers()
      const gone = Promise.withResolvers()
      await page.route(
        '**/api/action',
        async (route) => {
          arrived.resolve()
          const how = await answer.promise
          if (how === 'lose') await route.fetch()
          if (how === 'pass') await route.continue()
          else await route.abort()
          gone.resolve()
        },
        { times: 1 },
      )
      const settle = (how) => async () => (answer.resolve(how), gone.promise)
      const late = pause(10000).then(() => assert.fail('nothing was sent'))
      late.catch(() => {})
      return { arrived: Promise.race([arrived.promise, late]), pass: settle('pass'), fail: settle('fail'), lose: settle('lose') }
    }
    // Every painted frame: how often a text is in the chat, and where.
    t.watch = (text) =>
      page.evaluate((text) => {
        const frames = (window.frames_ = [])
        const look = () => {
          const rows = [...document.querySelectorAll('[role=log] article.mine')].filter((row) => row.textContent.includes(text))
          const bubble = rows[0]?.querySelector('.bubble').getBoundingClientRect()
          const stream = document.querySelector('.stream')
          frames.push({
            count: rows.length,
            box: document.querySelector('.composer textarea').value,
            at: bubble && [bubble.x, bubble.width, bubble.height].map(Math.round).join(),
            left: Math.round(stream.scrollHeight - stream.clientHeight - stream.scrollTop),
          })
          window.looking = requestAnimationFrame(look)
        }
        look()
      }, text)
    t.watched = () => page.evaluate(() => (cancelAnimationFrame(window.looking), window.frames_))
    t.picture = (label) => output && page.screenshot({ path: join(output, label + '-' + size + '.png') })
    return t
  }
  const copies = async (text) => (await runtime.snapshot()).messages.filter((m) => !m.botId && m.text === text).length
  try {
    const t = await open()
    await run(t, { open, copies, sends, runtime, vault, ada })
    assert.deepEqual(errors, [])
  } catch (error) {
    if (output) await context.pages()[0]?.screenshot({ path: join(output, 'failed-' + number + '-' + size + '.png') }).catch(() => {})
    if (errors.length) error.message += '\n' + errors.join('\n')
    throw error
  } finally {
    await context.close()
    server.closeAllConnections()
    server.close()
    runtime.close()
    vault.close?.()
    attachments.close?.()
    storage.close?.()
  }
}

check('the message shows at once and letters stay', async (t, { copies, sends }) => {
  // Also in a chat that has no messages yet.
  for (const text of ['The very first one', 'And one more after that']) {
    const door = await t.hold()
    await t.box.fill(text)
    await t.watch(text)
    await t.button('Send').click()
    await door.arrived
    await expect(t.mine(text)).toHaveCount(1)
    await expect(t.box).toHaveValue('')
    await expect(t.box).toBeFocused()
    await t.page.keyboard.type('typed meanwhile')
    await expect(t.box).toHaveValue('typed meanwhile')
    // Not a second message while the first is on its way. A phone writes a new line.
    if (t.size === 'mac') await t.page.keyboard.press('Enter')
    await t.picture('waiting')
    // A skill only adds words to the box, so it opens meanwhile too.
    await t.page.keyboard.press('ControlOrMeta+Shift+k')
    await expect(t.page.getByRole('dialog')).toBeVisible()
    await t.page.keyboard.press('Escape')
    await expect(t.page.getByRole('dialog')).toHaveCount(0)
    assert.equal(await copies(text), 0, 'the server had it already')
    await door.pass()
    await expect(t.log.getByText('Noted.').last()).toBeVisible()
    await expect(t.button('Send')).toBeEnabled()
    await pause(300)
    const frames = await t.watched()
    const from = frames.findIndex((f) => f.count)
    // The box empties in the frame that shows the message, never before or after.
    assert.ok(frames.slice(0, from).every((f) => f.box === text), 'the words were nowhere')
    assert.ok(frames.slice(from).every((f) => f.count === 1), 'shown ' + [...new Set(frames.slice(from).map((f) => f.count))] + ' times')
    assert.ok(frames.slice(from).every((f) => f.box !== text), 'the words were in both places')
    assert.equal(new Set(frames.slice(from).map((f) => f.at)).size, 1, 'the message changed its look when it arrived')
    assert.ok(frames.slice(from).every((f) => f.left <= 1), 'the chat left its end')
    await expect(t.box).toHaveValue('typed meanwhile')
    assert.equal(await copies(text), 1)
  }
  assert.equal(sends.length, 2)
  await t.button('Send').click()
  await expect(t.mine('typed meanwhile')).toHaveCount(1)
  await expect.poll(() => copies('typed meanwhile')).toBe(1)
})

check('a failed send goes back in an empty box', async (t, { copies, sends }) => {
  const door = await t.hold()
  await t.write('Back to the box')
  await expect(t.mine('Back to the box')).toHaveCount(1)
  await door.fail()
  await expect(t.box).toHaveValue('Back to the box')
  await expect(t.error).toBeVisible()
  await expect(t.mine('Back to the box')).toHaveCount(0)
  await t.button('Send').click()
  await expect(t.box).toHaveValue('')
  await expect.poll(() => copies('Back to the box')).toBe(1)
  await expect(t.mine('Back to the box')).toHaveCount(1)
  assert.equal(sends[0].requestId, sends[1].requestId)
})

check('a failed send waits in the chat when more was typed', async (t, { copies, sends }) => {
  const door = await t.hold()
  await t.write('First thought')
  await door.arrived
  await t.box.pressSequentially('Second thought')
  await door.fail()
  await expect(t.unsent).toBeVisible()
  await expect(t.error).toBeVisible()
  await expect(t.box).toHaveValue('Second thought')
  await t.picture('not-sent')
  // Send explains itself instead of changing the order.
  await t.button('Send').click()
  await expect(t.error).toContainText('Your last message was not sent')
  await expect(t.box).toHaveValue('Second thought')
  assert.equal(sends.length, 1)
  // It waits through another chat and a reload.
  await pause(400)
  await t.page.reload()
  await expect(t.unsent).toBeVisible()
  await expect(t.mine('First thought')).toHaveCount(1)
  await expect(t.box).toHaveValue('Second thought')
  await t.button('Send again').click()
  await expect(t.unsent).toHaveCount(0)
  await expect.poll(() => copies('First thought')).toBe(1)
  await expect(t.mine('First thought')).toHaveCount(1)
  await expect(t.box).toHaveValue('Second thought')
  assert.equal(sends[0].requestId, sends[1].requestId)
  await t.button('Send').click()
  await expect(t.mine('Second thought')).toHaveCount(1)
  await expect.poll(() => copies('Second thought')).toBe(1)
})

check('a message that did arrive is never offered again', async (t, { copies, sends }) => {
  for (const reload of [false, true]) {
    const text = 'Arrived without an answer ' + reload
    const door = await t.hold()
    await t.write(text)
    await door.arrived
    await t.box.pressSequentially('next one')
    if (reload) {
      await pause(400)
      // The page is gone before the answer, the message is not.
      await Promise.all([door.lose(), t.page.reload()])
    } else await door.lose()
    await expect.poll(() => copies(text)).toBe(1)
    await expect(t.unsent).toHaveCount(0)
    await expect(t.mine(text)).toHaveCount(1)
    await expect(t.box).toHaveValue('next one')
    await expect(t.button('Send')).toBeEnabled()
    await t.box.fill('')
  }
  assert.equal(sends.length, 2)
})

check('deleting it keeps what was typed', async (t, { copies }) => {
  const door = await t.hold()
  await t.write('Not this one')
  await door.arrived
  await t.box.pressSequentially('This one')
  await door.fail()
  await t.button('Delete').click()
  await expect(t.mine('Not this one')).toHaveCount(0)
  await expect(t.error).toHaveCount(0)
  await pause(400)
  await t.page.reload()
  await expect(t.box).toHaveValue('This one')
  await expect(t.unsent).toHaveCount(0)
  await t.button('Send').click()
  await expect.poll(() => copies('This one')).toBe(1)
  assert.equal(await copies('Not this one'), 0)
})

check('another chat meanwhile, and back', async (t, { copies }) => {
  const visit = async (name) => {
    if (t.size === 'phone') await t.page.goBack().catch(() => {})
    await t.page.locator('.chat-link[aria-label="' + name + '"]').click()
  }
  const door = await t.hold()
  await t.write('Sent before leaving')
  await door.arrived
  await t.box.pressSequentially('half a sen')
  if (t.size === 'mac') {
    await visit('Bea')
    await expect(t.box).toHaveValue('')
    await visit('Ada')
    await expect(t.mine('Sent before leaving')).toHaveCount(1)
    await expect(t.box).toHaveValue('half a sen')
    await visit('Bea')
    await door.pass()
    await expect.poll(() => copies('Sent before leaving')).toBe(1)
    await visit('Ada')
  } else await door.pass()
  await expect(t.mine('Sent before leaving')).toHaveCount(1)
  await expect(t.box).toHaveValue('half a sen')
  await expect(t.button('Send')).toBeEnabled()
})

check('a second device shows it once', async (t, { open, copies }) => {
  const other = await open()
  const text = 'Same words from both'
  const [here, there] = [await t.hold(), await other.hold()]
  await t.write(text)
  await other.write(text)
  await Promise.all([here.arrived, there.arrived])
  await here.pass()
  await expect.poll(() => copies(text)).toBe(1)
  await expect(t.mine(text)).toHaveCount(1)
  await there.pass()
  await expect.poll(() => copies(text)).toBe(2)
  for (const page of [t, other]) {
    await expect(page.mine(text)).toHaveCount(2)
    await expect(page.box).toHaveValue('')
  }
})

check('the network drops and comes back', async (t, { copies, sends }) => {
  await t.page.context().setOffline(true)
  await t.write('Sent in a tunnel')
  await expect(t.error).toBeVisible()
  await expect(t.box).toHaveValue('Sent in a tunnel')
  await t.page.context().setOffline(false)
  await expect(t.button('Send')).toBeEnabled()
  await t.button('Send').click()
  await expect.poll(() => copies('Sent in a tunnel')).toBe(1)
  await expect(t.mine('Sent in a tunnel')).toHaveCount(1)
  assert.equal(new Set(sends.map((s) => s.requestId)).size, 1)
})

check('files show at once', async (t, { runtime }) => {
  const door = await t.hold()
  await t.page.getByLabel('Choose attachments').setInputFiles([
    { name: 'dot.png', mimeType: 'image/png', buffer: pixel },
    { name: 'list.txt', mimeType: 'text/plain', buffer: Buffer.from('eggs') },
  ])
  await t.write('Look at these')
  await door.arrived
  await expect(t.mine('Look at these').getByAltText('dot.png')).toBeVisible()
  await expect(t.mine('Look at these')).toContainText('list.txt')
  await t.picture('files')
  await t.box.pressSequentially('more')
  await door.fail()
  await t.button('Send again').click()
  await expect(t.unsent).toHaveCount(0)
  await expect(t.mine('Look at these')).toHaveCount(1)
  await expect(t.box).toHaveValue('more')
  await expect.poll(async () => (await runtime.snapshot()).messages.filter((m) => m.attachments?.length === 2).length).toBe(1)
})

check('a picture question goes out again only after its review', async (t, { sends, runtime }) => {
  await t.page.getByLabel('Choose attachments').setInputFiles([{ name: 'dot.png', mimeType: 'image/png', buffer: pixel }])
  const review = t.page.getByRole('dialog')
  await t.page.locator('.iq-action').first().click()
  await review.getByLabel('Question').fill('What color is this?')
  const door = await t.hold()
  await review.getByRole('button', { name: /^Send image to/ }).click()
  await door.arrived
  await expect(review).toHaveCount(0)
  await expect(t.mine('What color is this?').locator('img')).toBeVisible()
  await expect(t.box).toHaveValue('')
  await t.box.pressSequentially('and then')
  await door.fail()
  await t.button('Send again').click()
  await expect(review).toContainText('This retries the same request')
  assert.equal(sends.length, 1, 'it went out without the review')
  await review.getByRole('button', { name: /^Send image to/ }).click()
  await expect(t.unsent).toHaveCount(0)
  await expect(t.mine('What color is this?')).toHaveCount(1)
  await expect(t.box).toHaveValue('and then')
  await expect.poll(() => sends.length).toBe(2)
  assert.equal(sends[0].requestId, sends[1].requestId)
  assert.deepEqual(sends[0].vision, sends[1].vision)
  await expect.poll(async () => (await runtime.snapshot()).messages.filter((m) => m.text === 'What color is this?').length).toBe(1)
})

check('a vault key typed meanwhile stays out', async (t, { runtime }) => {
  const key = 'sk-proj-' + randomBytes(24).toString('hex')
  const door = await t.hold()
  await t.write('Setting up the shop')
  await door.arrived
  await t.box.focus()
  await t.page.keyboard.insertText('the key is ' + key)
  const form = t.page.locator('.vb')
  const field = t.page.locator('.composer textarea')
  await expect(form).toBeVisible()
  assert.ok(!(await field.inputValue()).includes(key), 'the key stayed in the box')
  // It fails now, and must not land in the box under the open form.
  await door.fail()
  await expect(t.unsent).toBeAttached()
  assert.ok(!(await field.inputValue()).includes('Setting up'))
  await form.getByRole('button', { name: 'Submit' }).click()
  await expect(form.locator('input')).toHaveCount(0)
  await t.button('Send again').click()
  await expect(t.unsent).toHaveCount(0)
  await expect(t.mine('Setting up the shop')).toHaveCount(1)
  assert.ok(!JSON.stringify(await runtime.snapshot()).includes(key))
})

const failures = []
const jobs = checks
  .filter(({ name }) => !only || only.test(name))
  .flatMap((one) => Object.keys(sizes).map((size) => ({ ...one, size })))
  .filter(({ size }) => !process.env.RGOS_TEST_SIZE || process.env.RGOS_TEST_SIZE === size)
assert.ok(jobs.length, 'No check matches')
try {
  let next = 0
  await Promise.all(
    [0, 1, 2, 3].map(async () => {
      while (next < jobs.length) {
        const number = next++
        const job = jobs[number]
        try {
          await visit(job.size, job, number)
          console.log('ok    ' + job.size + ' · ' + job.name)
        } catch (error) {
          failures.push(job.name)
          console.log('FAIL  ' + job.size + ' · ' + job.name + '\n' + (error.stack ?? error).slice(0, 1500))
        }
      }
    }),
  )
} finally {
  await browser.close()
  rmSync(root, { recursive: true, force: true })
}
console.log(failures.length ? failures.length + ' of ' + jobs.length + ' failed' : 'PASS')
process.exit(failures.length ? 1 : 0)
