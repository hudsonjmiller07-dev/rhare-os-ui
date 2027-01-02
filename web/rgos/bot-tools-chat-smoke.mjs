// What a bot with tools shows in its chat: questions that wait for a yes,
// steps, sign-in pages, pictures and files. On a branded build, a temporary
// server and made-up tools. No model runs and nothing leaves this computer.
//   RGOS_TEST_DIST=/path/to/branded/dist node web/rgos/bot-tools-chat-smoke.mjs
// RGOS_TEST_SIZE=mac|phone picks one size. RGOS_TEST_ONLY='yes|expired' picks checks.
import { chromium, expect as strict } from '@playwright/test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import { createAttachments } from '../../rgos/server/attachments.mjs'
import { createBotTools } from '../../rgos/server/bot-tools.mjs'
import { createApp } from '../../rgos/server/http.mjs'
import { createRuntime } from '../../rgos/server/runtime.mjs'
import { openStorage } from '../../rgos/server/storage.mjs'
import { checkTool } from '../../rgos/server/tools/core.mjs'

const expect = strict.configure({ timeout: 10000 })
const dist = process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url))
const output = process.env.RGOS_TEST_OUTPUT
if (output) mkdirSync(output, { recursive: true })
const only = process.env.RGOS_TEST_ONLY && new RegExp(process.env.RGOS_TEST_ONLY, 'i')
process.umask(0o077)
const root = mkdtempSync(join(tmpdir(), 'rgos-tools-chat-'))
const sizes = {
  mac: { viewport: { width: 1200, height: 800 } },
  phone: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
}
const browser = await chromium.launch({ channel: 'chrome' })
const draw = async (width, height, colors) => {
  const page = await browser.newPage({ viewport: { width, height } })
  await page.setContent(`<body style="margin:0;height:100vh;background:linear-gradient(160deg,${colors});display:grid;place-items:center;font:700 90px Georgia;color:#fff">Kiln & Clay`)
  const bytes = await page.screenshot()
  await page.close()
  return bytes
}
const square = await draw(1024, 1024, '#d9793d,#472014')
const tall = await draw(832, 1248, '#3f7d8c,#10242b')
const obj = (properties) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false })
const str = { type: 'string' }
const checks = []
const check = (name, run, wait = 30000) => checks.push({ name, run, wait })

async function visit(size, { name, run, wait }, number) {
  const directory = join(root, size + number)
  mkdirSync(directory)
  const storage = openStorage({ directory })
  const listeners = new Set()
  const changed = () => listeners.forEach((fn) => fn())
  const attachments = createAttachments({ directory, storage })
  const sent = []
  let plan = async () => 'Noted.'
  let page
  const pages = [] // sign-in pages that wait
  const steps = []
  const signIns = {
    waiting: (threadId) => pages.filter((one) => one.threadId === threadId).map(({ threadId: _, ...one }) => one),
    owner: async (step) => {
      steps.push(step)
      if (['done', 'stop'].includes(step.action)) {
        pages.length = 0
        changed()
        return { ended: true }
      }
      return { picture: page, host: 'shop.example.com', width: 400, height: 500 }
    },
    onForget() {},
    close() {},
  }
  const mail = {
    description: 'Sends mail.', title: 'Send an email', effect: 'act', input: obj({ to: str, body: str }),
    preview: async ({ to, body }) => ({ account: 'sam@kiln.example', to, summary: 'Email ' + to, body }),
    run: async (input) => (sent.push(input), { text: 'Sent.' }),
  }
  const tools = [
    { ...mail, name: 'send_mail', scope: ({ to }) => to },
    { ...mail, name: 'send_once' },
    { name: 'read_page', description: 'Reads.', effect: 'read', input: obj({}),
      run: async (_, { report }) => {
        report('Reading kiln.example')
        await new Promise((resolve) => setTimeout(resolve, 900))
        return { text: 'Glaze.', sources: [{ url: 'https://kiln.example.com/glaze', title: 'Glaze' }] }
      } },
    { name: 'draw', description: 'Draws.', title: 'Make a picture', effect: 'make', input: obj({ name: str, shape: str }),
      run: async ({ name, shape }) => ({ text: 'Made.', files: [{ name, type: 'image/png', bytes: shape === 'tall' ? tall : square }] }) },
    { name: 'make_file', description: 'Writes.', title: 'Make a file', effect: 'make', input: obj({ name: str, type: str }),
      run: async ({ name, type }) => ({ text: 'Made.', files: [{ name, type, bytes: Buffer.from('%PDF-1.4 made up\n'.repeat(300)) }] }) },
  ].map(checkTool)
  const botTools = createBotTools({ directory, tools, signIns, sandbox: false, onChange: changed, fetch: async () => assert.fail('No network'), wait })
  const runtime = createRuntime({
    attachments, botTools,
    path: join(directory, 'chat.sqlite'),
    memoryOptions: { env: {} },
    availability: async () => ({ claude: { ready: true } }),
    onChange: changed,
    runWithFallback: async ([provider], _, { tools, onStart }) => {
      onStart?.(provider)
      return { provider, attempts: [], text: JSON.stringify({ text: await plan(tools) }) }
    },
  })
  const server = createApp({
    runtime: storage.protect(runtime), signIns, attachments, push: { publicKey: null },
    subscribe: (fn) => (listeners.add(fn), () => listeners.delete(fn)), dist,
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  const ada = await runtime.action({ type: 'createBot', name: 'Ada', order: ['claude'] })
  const bea = await runtime.action({ type: 'createBot', name: 'Bea', order: ['claude'] })
  const context = await browser.newContext({ ...sizes[size], serviceWorkers: 'block' })
  const errors = []
  const answers = []
  async function open(chat = ada) {
    const page = await context.newPage()
    page.setDefaultTimeout(10000)
    page.on('pageerror', (e) => errors.push(e.stack))
    page.on('request', (r) => {
      if (r.url() !== origin + '/api/action') return
      const body = r.postDataJSON()
      if (body.type === 'answerApproval') answers.push(body)
    })
    await page.goto(origin + '/n/' + chat.threadId)
    const t = {
      page, size, sent, answers, steps, pages, ada, bea, open, directory, origin, runtime,
      card: page.locator('.approval-card'),
      log: page.getByRole('log'),
      button: (label) => page.getByRole('button', { name: label, exact: true }),
      receipt: page.locator('.approval-receipt'),
      row: (name) => page.locator('.chat-link').filter({ hasText: name }),
      send: (text, chat = ada) => runtime.action({ type: 'send', threadId: chat.threadId, text, requestId: randomUUID() }),
      bot: (next) => { plan = next },
      changed,
    }
    // The end of the chat is in view, with the whole card above the box.
    t.atEnd = () => expect.poll(() => page.locator('.stream').evaluate((el) => Math.round(el.scrollHeight - el.clientHeight - el.scrollTop))).toBeLessThan(2)
    t.list = async () => { if (size === 'phone') await t.button('Conversations').click() }
    t.picture = async (label) => { if (output) { 
      for (const theme of ['light', 'dark']) {
        await page.evaluate((theme) => {
          localStorage.setItem('rgos.preferences.v1', JSON.stringify({ theme }))
          dispatchEvent(new StorageEvent('storage', { key: null }))
        }, theme)
        await page.waitForTimeout(350)
        await page.screenshot({ path: join(output, label + '-' + size + '-' + theme + '.png') })
      }
    } }
    await expect(page.getByRole('textbox', { name: 'Message', exact: true })).toBeVisible()
    return t
  }
  try {
    const blank = await browser.newPage({ viewport: { width: 400, height: 500 } })
    await blank.setContent('<h1>Check your phone</h1><input placeholder=Code>')
    page = (await blank.screenshot({ type: 'jpeg' })).toString('base64')
    await blank.close()
    await run(await open())
    assert.deepEqual(errors, [])
    console.log('ok  ' + size + ' · ' + name)
  } catch (error) {
    process.exitCode = 1
    console.log('NOT ' + size + ' · ' + name + '\n' + (error.stack ?? error))
    if (output) for (const [i, one] of context.pages().entries()) await one.screenshot({ path: join(output, 'failed-' + size + number + '-' + i + '.png') }).catch(() => {})
  } finally {
    await context.close()
    server.closeAllConnections()
    server.close()
    await runtime.close()
    attachments.close?.()
    botTools.close?.()
  }
}
const ask = (tool = 'send_mail', body = 'Yes, 12 mugs for Friday.') => async (tools) => {
  const result = await tools.call(tool, { to: 'dana@birch.example', body })
  return result.ok ? 'I told Dana yes.' : 'I sent nothing.'
}

check('yes: the bot asks, waits, sends once and carries on', async (t) => {
  t.bot(ask())
  await t.send('Tell Dana yes')
  await expect(t.card).toContainText('Send an email')
  for (const text of ['sam@kiln.example', 'dana@birch.example', 'Yes, 12 mugs for Friday.']) await expect(t.card).toContainText(text)
  await expect(t.log).toContainText('Waiting for you')
  await t.atEnd()
  await t.picture('ask')
  assert.deepEqual(t.sent, [])
  await t.button('Send email').click()
  await expect(t.log).toContainText('I told Dana yes.')
  await expect(t.card).toHaveCount(0)
  await expect(t.receipt).toHaveCount(0)
  assert.equal(t.sent.length, 1)
  await t.log.getByText('1 step', { exact: true }).click()
  await expect(t.log).toContainText('Finished a step')
  await t.picture('steps')
})
check('late yes: the bot was done already, and the chat says how it went', async (t) => {
  t.bot(async (tools) => ((await tools.call('send_mail', { to: 'dana@birch.example', body: 'Yes.\n\n' + 'All 12 mugs. '.repeat(300) })).ok ? 'Sent.' : 'It waits for your OK.'))
  await t.send('Tell Dana yes')
  await expect(t.log).toContainText('It waits for your OK.')
  await expect(t.card).toContainText('Scroll to read all')
  await t.atEnd()
  await expect(t.button('Send email')).toBeInViewport()
  await t.picture('long')
  await t.button('Send email').click()
  await expect(t.log).toContainText('Done. Email dana@birch.example.')
  await expect(t.card).toHaveCount(0)
  await expect(t.receipt).toHaveCount(0)
  assert.equal(t.sent.length, 1)
}, 50)
check('group: the card says which bot asks', async (t) => {
  const group = await t.runtime.action({ type: 'createGroup', title: 'Studio', botIds: [t.ada.botId, t.bea.botId] })
  await t.page.goto(t.origin + '/n/' + group.threadId)
  t.bot(ask())
  await t.runtime.action({ type: 'send', threadId: group.threadId, text: 'Tell Dana yes', botId: t.bea.botId, requestId: randomUUID() })
  await expect(t.page.locator('.needs-you')).toContainText('Bea')
  await expect(t.page.locator('.needs-you')).not.toContainText('Ada')
  await t.picture('group')
  await t.button('Decline').click()
  await expect(t.log).toContainText('I sent nothing.')
})
check('no: nothing is sent', async (t) => {
  t.bot(ask())
  await t.send('Tell Dana yes')
  await t.button('Decline').click()
  await expect(t.log).toContainText('I sent nothing.')
  await expect(t.card).toHaveCount(0)
  assert.deepEqual(t.sent, [])
})
check('always: asked once for this person, and only where it may be', async (t) => {
  t.bot(ask())
  await t.send('Tell Dana yes')
  await t.button('Always for dana@birch.example').click()
  await expect(t.log).toContainText('I told Dana yes.')
  t.bot(async (tools) => (await ask()(tools)) + ' Again.')
  await t.send('And again')
  await expect(t.log).toContainText('Again.')
  assert.equal(t.sent.length, 2)
  assert.equal(t.answers.length, 1)
  t.bot(ask('send_once'))
  await t.send('The other way')
  await expect(t.button('Send email')).toBeVisible()
  await expect(t.page.getByRole('button', { name: /^Always/ })).toHaveCount(0)
})
check('double tap: one answer, sent once', async (t) => {
  t.bot(ask())
  await t.send('Tell Dana yes')
  await expect(t.card).toBeVisible()
  await t.button('Send email').evaluate((el) => (el.click(), el.click(), el.click()))
  await expect(t.log).toContainText('I told Dana yes.')
  assert.equal(t.answers.length, 1)
  assert.equal(t.sent.length, 1)
})
check('second tab: answered there, gone here, and never twice', async (t) => {
  t.bot(ask())
  await t.send('Tell Dana yes')
  await expect(t.card).toBeVisible()
  const other = await t.open()
  await expect(other.card).toBeVisible()
  // This tab hears nothing while the other one answers.
  const held = Promise.withResolvers()
  await t.page.route('**/api/action', async (route) => { await held.promise; await route.continue() }, { times: 1 })
  await t.button('Decline').click()
  await other.button('Send email').click()
  await expect(other.log).toContainText('I told Dana yes.')
  held.resolve()
  await expect(t.card).toHaveCount(0)
  await expect(t.log).toContainText('I told Dana yes.')
  assert.equal(t.sent.length, 1)
})
check('lost answer: the same card can be tried again', async (t) => {
  t.bot(ask())
  await t.send('Tell Dana yes')
  await expect(t.card).toBeVisible()
  await t.page.route('**/api/action', (route) => route.abort(), { times: 1 })
  await t.button('Send email').click()
  await expect(t.card).toContainText('Please try again')
  assert.deepEqual(t.sent, [])
  await t.button('Send email').click()
  await expect(t.log).toContainText('I told Dana yes.')
  assert.equal(t.sent.length, 1)
})
check('reload while open: the card is still there and still works', async (t) => {
  t.bot(ask())
  await t.send('Tell Dana yes')
  await expect(t.card).toBeVisible()
  await t.page.reload()
  await expect(t.card).toContainText('Yes, 12 mugs for Friday.')
  await t.atEnd()
  await t.button('Send email').click()
  await expect(t.log).toContainText('I told Dana yes.')
  assert.equal(t.sent.length, 1)
})
check('expired: the card says so and cannot be answered', async (t) => {
  t.bot(ask())
  await t.page.clock.install()
  await t.send('Tell Dana yes')
  await expect(t.card).toBeVisible()
  await t.page.clock.fastForward(24 * 3600_000 + 1000)
  await expect(t.log).toContainText('This question ran out: Send an email.')
  await expect(t.card).toHaveCount(0)
  await t.picture('expired')
  assert.deepEqual(t.sent, [])
})
check('expired on the server only: the server has the last word', async (t) => {
  t.bot(ask())
  await t.send('Tell Dana yes')
  await expect(t.card).toBeVisible()
  const db = new DatabaseSync(join(t.directory, 'approvals.sqlite'))
  db.exec('UPDATE approvals SET expires=1')
  db.close()
  await t.button('Send email').click()
  await expect(t.receipt).toContainText('no longer open')
  assert.deepEqual(t.sent, [])
})
check('chat list: the chat says Needs you until it is answered', async (t) => {
  t.bot(ask())
  await t.send('Tell Dana yes', t.bea)
  await t.list()
  await expect(t.row('Bea')).toContainText('Needs you')
  await expect(t.row('Bea')).toHaveAttribute('aria-description', /Needs you/)
  await expect(t.row('Ada')).not.toContainText('Needs you')
  await t.picture('list')
  await t.row('Bea').click()
  await t.button('Send email').click()
  await expect(t.log).toContainText('I told Dana yes.')
  await t.list()
  await expect(t.row('Bea')).not.toContainText('Needs you')
})
check('reading further up: the chat stays, with a button to the card', async (t) => {
  for (const part of ['One', 'Two', 'Three', 'Four']) {
    t.bot(async () => part + ' about glaze. ' + 'It melts in the kiln and turns to glass. '.repeat(14))
    await t.send('Tell me about glaze')
    await expect(t.log).toContainText(part + ' about glaze.')
  }
  await t.page.locator('.stream').evaluate((el) => (el.scrollTop = 0))
  await expect(t.page.locator('.jump')).toBeVisible()
  t.bot(ask())
  await t.send('Tell Dana yes')
  await expect(t.button('New messages')).toBeVisible()
  assert.equal(await t.page.locator('.stream').evaluate((el) => el.scrollTop), 0)
  await t.button('New messages').click()
  await expect(t.card).toBeInViewport()
  await t.atEnd()
})
check('steps: what it does now, then what it did', async (t) => {
  t.bot(async (tools) => {
    for (let i = 0; i < 3; i++) await tools.call('read_page', {})
    return 'Glaze is glass.'
  })
  await t.send('What is glaze?')
  // The line beside the bot uses fixed words, never an address.
  await expect(t.log).toContainText('Reading a web page')
  await expect(t.log).not.toContainText('kiln.example')
  await t.picture('working')
  await expect(t.log).toContainText('Glaze is glass.')
  await t.log.getByText('3 steps', { exact: true }).click()
  await expect(t.log.getByRole('link', { name: /kiln\.example\.com/ }).first()).toHaveAttribute('href', 'https://kiln.example.com/glaze')
  await t.picture('steps-open')
})
check('sign-in: a card opens the live page, Later keeps it, done ends it', async (t) => {
  await t.send('Hello')
  await expect(t.log).toContainText('Noted.')
  t.pages.push({ id: 'turn-1', threadId: t.ada.threadId, botId: t.ada.botId, host: 'shop.example.com', label: 'Demo shop', why: 'It asks for a code.', expires: Date.now() + 200000 })
  t.changed()
  const card = t.page.getByRole('button', { name: /Finish the sign-in on shop\.example\.com/ })
  await expect(card).toContainText('It asks for a code.')
  await t.picture('sign-in')
  await card.click()
  await expect(t.page.getByAltText(/Live picture/)).toBeVisible()
  await t.picture('takeover')
  await t.button('Later').click()
  await expect(card).toBeVisible()
  await card.click()
  await t.button('I’m signed in').click()
  await expect(card).toHaveCount(0)
  assert(t.steps.every(({ id }) => id === 'turn-1'))
  assert.equal(t.steps.at(-1).action, 'done')
})
check('pictures: large, whole, open on a tap, save and share', async (t) => {
  await t.page.addInitScript(() => {
    navigator.canShare = () => true
    navigator.share = async ({ files }) => { window.shared = files.map(({ name, type, size }) => ({ name, type, size })) }
  })
  await t.page.reload()
  t.bot(async (tools) => {
    await tools.call('draw', { name: 'Kiln poster.png', shape: 'square' })
    return 'Here is your poster.'
  })
  await t.send('Make a poster')
  const picture = t.log.getByRole('button', { name: 'View Kiln poster.png' })
  await expect(picture).toBeVisible()
  await expect.poll(async () => (await picture.boundingBox()).width).toBeGreaterThan(t.size === 'mac' ? 480 : 270)
  await t.atEnd()
  await t.picture('picture')
  await picture.hover()
  const share = t.button('Share Kiln poster.png')
  await share.click()
  await expect.poll(() => t.page.evaluate(() => window.shared)).toEqual([{ name: 'Kiln poster.png', type: 'image/png', size: square.length }])
  const saved = t.page.waitForEvent('download')
  await t.page.getByRole('link', { name: 'Save Kiln poster.png' }).click()
  const file = await saved
  assert.equal(file.suggestedFilename(), 'Kiln poster.png')
  assert.deepEqual(readFileSync(await file.path()), square)
  await picture.click()
  await expect(t.page.getByRole('dialog', { name: 'Chat files' }).getByRole('img', { name: 'Kiln poster.png' })).toBeVisible()
  await t.picture('picture-open')
  await t.page.keyboard.press('Escape')
  t.bot(async (tools) => {
    await tools.call('draw', { name: 'Tall.png', shape: 'tall' })
    return 'Taller.'
  })
  await t.send('Now a tall one')
  const long = t.log.getByRole('button', { name: 'View Tall.png' })
  await expect(long).toBeVisible()
  await expect.poll(async () => { const { width, height } = await long.boundingBox(); return Math.round((height / width) * 100) }).toBe(150)
  assert((await long.boundingBox()).height <= sizes[t.size].viewport.height * 0.63)
  await t.picture('picture-tall')
  t.bot(async (tools) => {
    for (const name of ['One.png', 'Two.png', 'Three.png']) await tools.call('draw', { name, shape: name === 'Two.png' ? 'tall' : 'square' })
    return 'Three ideas.'
  })
  await t.send('Three ideas')
  await expect(t.log.getByRole('button', { name: 'View Three.png' })).toBeVisible()
  await t.picture('pictures')
})
check('files: a card with name, kind and size that saves the file', async (t) => {
  t.bot(async (tools) => {
    const office = 'application/vnd.openxmlformats-officedocument.'
    await tools.call('make_file', { name: 'Price list 2027.pdf', type: 'application/pdf' })
    await tools.call('make_file', { name: 'Glaze recipes and firing schedule for the whole studio, spring edition.docx', type: office + 'wordprocessingml.document' })
    await tools.call('make_file', { name: 'Orders.xlsx', type: office + 'spreadsheetml.sheet' })
    await tools.call('make_file', { name: 'Workshop.pptx', type: office + 'presentationml.presentation' })
    return 'All four files are ready.'
  })
  await t.send('Make the files')
  await expect(t.page.locator('.bf-card')).toHaveCount(4)
  await expect(t.page.locator('.bf-card').first()).toContainText('Price list 2027PDF · ')
  await t.picture('files')
  const width = sizes[t.size].viewport.width
  for (const box of await t.page.locator('.bf-card').evaluateAll((all) => all.map((el) => el.getBoundingClientRect().right))) assert(box <= width)
  const saved = t.page.waitForEvent('download')
  await t.page.getByRole('link', { name: 'Download Price list 2027.pdf' }).click()
  assert.equal((await saved).suggestedFilename(), 'Price list 2027.pdf')
})

try {
  for (const size of process.env.RGOS_TEST_SIZE ? [process.env.RGOS_TEST_SIZE] : ['mac', 'phone'])
    for (const [number, one] of checks.entries()) if (!only || only.test(one.name)) await visit(size, one, number)
} finally {
  await browser.close()
  rmSync(root, { recursive: true, force: true })
}
