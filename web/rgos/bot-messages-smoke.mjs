// Messages between bots in the branded chat: the "Messaged" and "Message from"
// lines, the exchange they open, and every way of reaching a message the chat
// leaves out. Uses a temporary database, a loopback port, made-up bots and
// scripted replies. No account, network or private chat is touched.
//   RGOS_TEST_DIST=/built/app node web/rgos/bot-messages-smoke.mjs
// RGOS_SCREENSHOTS=/folder keeps a picture of every state.
import { chromium, expect as strict } from '@playwright/test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { createAttachments } from '../../rgos/server/attachments.mjs'
import { createBotTools } from '../../rgos/server/bot-tools.mjs'
import { createApp } from '../../rgos/server/http.mjs'
import { PROVIDERS, runWithFallback } from '../../rgos/server/providers.mjs'
import { createRuntime } from '../../rgos/server/runtime.mjs'
import { openStorage } from '../../rgos/server/storage.mjs'
import { checkTool } from '../../rgos/server/tools/core.mjs'

const expect = strict.configure({ timeout: 8000 })
const pictures = process.env.RGOS_SCREENSHOTS
if (pictures) mkdirSync(pictures, { recursive: true })

// ---- Scripted bots ----
const listeners = new Set()
const script = new Map() // task -> reply, a list of replies in turn, or a function
const gates = new Map()
const hold = (task) => {
  const gate = Promise.withResolvers()
  gates.set(task, gate)
  return gate
}
const failed = (code) => Object.assign(Error('scripted'), { code })
process.umask(0o077)
const directory = mkdtempSync(join(tmpdir(), 'rgos-bot-messages-'))
const storage = openStorage({ directory })
const attachments = createAttachments({ directory, storage })
const work = new Map() // task -> what the bot does with its tools first
const made = []
const body = { type: 'object', properties: { body: { type: 'string' } }, required: ['body'], additionalProperties: false }
const botTools = createBotTools({
  directory, sandbox: false, wait: 0, fetch: async () => assert.fail('No network'),
  onChange: () => listeners.forEach((listener) => listener()),
  tools: [
    { name: 'send_once', title: 'Send an email', description: 'Sends mail.', effect: 'act', input: body,
      preview: async ({ body }) => ({ to: 'test@example.invalid', summary: 'Emailed the list', body }),
      run: async (input) => (made.push(input), { text: 'Sent.' }) },
    { name: 'draw', title: 'Make a picture', description: 'Draws.', effect: 'make', input: body,
      run: async () => ({ text: 'Made.', files: [{ name: 'Launch logo.png', type: 'image/png', bytes: logo }] }) },
  ].map(checkTool),
})
let logo
const runtime = createRuntime({
  path: ':memory:',
  attachments,
  botTools,
  memoryOptions: { env: {} },
  availability: async () => Object.fromEntries(PROVIDERS.map((id) => [id, { ready: true }])),
  onChange: () => listeners.forEach((listener) => listener()),
  runWithFallback: (order, text, hooks) =>
    runWithFallback(order, text, {
      ...hooks,
      run: async (_, prompt) => {
        // Resume appends saved progress after the assignment. Match the
        // scripted reply to the assignment, even if a saved note quotes it.
        const task = prompt.split('\nContinue the same task from saved')[0].split('Current task: ').at(-1).trim()
        if (gates.has(task)) await gates.get(task).promise
        await work.get(task)?.(hooks.tools)
        let next = script.get(task) ?? 'Done with that.'
        if (Array.isArray(next)) next = next.length > 1 ? next.shift() : next[0]
        if (typeof next === 'function') next = next()
        return typeof next === 'string' ? next : JSON.stringify(next)
      },
    }),
})
const server = createApp({
  runtime,
  attachments,
  push: { publicKey: null },
  subscribe(listener) {
    listeners.add(listener)
    return () => listeners.delete(listener)
  },
  dist: process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url)),
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port

const bot = async (name) => ({ name, ...(await runtime.action({ type: 'createBot', name, order: ['claude', 'chatgpt'] })) })
const send = (to, text) =>
  runtime.action({ type: 'send', text, threadId: to.threadId, requestId: crypto.randomUUID() })
const settled = (sent, status = 'done') =>
  expect.poll(async () => (await runtime.snapshot()).runs.find((run) => run.id === sent.runId)?.status).toBe(status)
const messages = async (sent) => (await runtime.snapshot()).messages.filter((m) => m.runId === sent.runId)
const ask = (text, ...tasks) => ({ text, handoffs: tasks.map(([to, task]) => ({ botId: to.botId, task })) })

const ada = await bot('CTO 1')
const bea = await bot('Editor 1')
const cal = await bot('QA Checker')
const crew = [bea, cal, await bot('Sales'), await bot('Research'), await bot('Design')]
const long = await bot('The bot that looks after every newsletter and partner')

let browser
const steps = []
const step = async (name, run) => {
  await run()
  steps.push(name)
  if (process.env.RGOS_VERBOSE) console.log('ok ·', name)
}
try {
  browser = await chromium.launch({ headless: true, channel: 'chrome' })
  {
    const easel = await browser.newPage({ viewport: { width: 640, height: 420 } })
    await easel.setContent('<body style="margin:0;height:100vh;background:linear-gradient(160deg,#d9793d,#472014);display:grid;place-items:center;font:700 80px Georgia;color:#fff">Launch')
    logo = await easel.screenshot()
    await easel.close()
  }
  const errors = []
  async function screen(options) {
    const context = await browser.newContext({ serviceWorkers: 'block', reducedMotion: 'no-preference', colorScheme: 'dark', ...options })
    await context.route('**/*', (route) =>
      new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
    )
    const page = await context.newPage()
    page.setDefaultTimeout(8000)
    page.on('pageerror', (error) => errors.push(error.message))
    return page
  }
  const page = await screen({ viewport: { width: 940, height: 949 } })
  const lineIn = (root) => root.locator('.bot-line')
  const line = lineIn(page)
  const view = page.getByRole('dialog', { name: /^Exchange between/ })
  const open = (name, root = page) => root.getByRole('button', { name: 'Open exchange with ' + name, exact: true })
  const shut = page.getByRole('button', { name: 'Close chat', exact: true })
  const field = page.getByRole('textbox', { name: 'Message', exact: true })
  const dots = page.locator('.stream .is-typing')
  const box = (locator) => locator.evaluate((el) => {
    const { x, y, width, height, right, bottom } = el.getBoundingClientRect()
    return { x, y, width, height, right, bottom }
  })
  const shot = async (name, from = page) => {
    if (pictures) await from.screenshot({ animations: 'disabled', path: pictures + '/' + name + '.png' })
  }
  const visit = async (to, id, from = page) => {
    // A link opens the app afresh. Only a new hash would not load anything.
    if (id) await from.goto('about:blank')
    await from.goto(origin + '/n/' + to.threadId + (id ? '#m-' + id : ''))
  }
  const near = (value, target, slack = 0.6) =>
    assert(Math.abs(value - target) <= slack, value + ' is not close to ' + target)
  const measured = {}

  let one
  await step('one bot: line at once, one typing row, then the answer', async () => {
    script.set('Get the launch note checked', [ask('I’ll ask our editor.', [bea, 'Check the launch note for tone.']), 'The note is ready.'])
    script.set('Check the launch note for tone.', 'It reads well.\n\nI cut **one** line.')
    const gate = hold('Check the launch note for tone.')
    await visit(ada)
    one = await send(ada, 'Get the launch note checked')
    await expect(line).toHaveCount(1)
    await expect(line).toHaveText('MessagedEditor 1')
    await expect(dots).toHaveCount(1)
    await expect(page.locator('.stream')).not.toContainText('@Editor 1')
    await shot('mac-working')
    // The typing row stays the same element while the work changes hands.
    await dots.evaluate((el) => (el.closest('.turn').dataset.same = 'yes'))
    const last = hold('Get the launch note checked')
    gate.resolve()
    await expect.poll(async () => (await messages(one)).at(-1).botId).toBe(ada.botId)
    await expect(dots).toHaveCount(1)
    assert.equal(await dots.evaluate((el) => el.closest('.turn').dataset.same), 'yes')
    last.resolve()
    gates.clear()
    await settled(one)
    await expect(page.locator('.stream article').last()).toContainText('The note is ready.')
    await expect(line).toHaveCount(1)
    await expect(page.locator('.stream')).not.toContainText('It reads well.')
    await expect(dots).toHaveCount(0)
    const order = await page.locator('.stream .turn').allTextContents()
    assert.match(order[0], /Get the launch note checked/)
    assert(order.findIndex((text) => text.startsWith('Messaged')) < order.findIndex((text) => text.includes('The note is ready.')))
  })

  await step('line measurements', async () => {
    const row = await box(line)
    const icon = await box(line.locator('.avatar'))
    const name = await box(line.locator('bdi'))
    const word = await box(line.locator('> span').first())
    const before = await page.locator('.stream .turn').evaluateAll((all) => {
      const at = all.findIndex((el) => el.querySelector('.bot-line'))
      const own = all[at].getBoundingClientRect()
      return [own.top - all[at - 1].getBoundingClientRect().bottom, all[at + 1].getBoundingClientRect().top - own.bottom]
    })
    const middle = await box(page.locator('.transcript'))
    const style = await line.evaluate((el) => getComputedStyle(el).fontSize)
    const content = [word.x, name.right]
    Object.assign(measured, {
      line: row.height,
      above: before[0],
      below: before[1],
      font: style,
      icon: icon.width,
      iconBefore: icon.x - word.right,
      iconAfter: name.x - icon.right,
      offCenter: (content[0] + content[1]) / 2 - (middle.x + middle.width / 2),
    })
    near(row.height, 24)
    near(before[0], 16)
    near(before[1], 16)
    assert.equal(style, '13px')
    near(icon.width, 15)
    near(measured.iconBefore, 6)
    near(measured.iconAfter, 5)
    near(measured.offCenter, 0, 1)
    await shot('mac-line')
  })

  await step('exchange view: content, measurements and same-frame opening', async () => {
    await field.fill('Keep this draft')
    // The view is there before the next frame, and the chat is out of reach.
    const instant = await open('Editor 1').evaluate(async (el) => {
      el.click()
      await new Promise(queueMicrotask)
      const now = !!document.querySelector('.bot-exchange')
      await new Promise(requestAnimationFrame)
      return now && !!document.querySelector('.bot-exchange .bubble')
    })
    assert(instant)
    await expect(view).toHaveAccessibleName('Exchange between CTO 1 and Editor 1')
    await expect(field).toBeHidden()
    await expect(view.getByRole('article')).toHaveCount(2)
    await expect(view.getByRole('article').first()).toContainText('Check the launch note for tone.')
    await expect(view).not.toContainText('@Editor 1')
    await expect(view.getByRole('article').last()).toContainText('It reads well.')
    await expect(view.locator('.day')).toContainText('Today')
    const main = await box(page.locator('main.chat'))
    const pill = await box(page.locator('.bx-pill'))
    const button = await box(shut)
    const bubble = await box(view.locator('.bubble').first())
    const name = await box(view.locator('.turn-name bdi').first())
    const face = await box(view.locator('.turn-bot .avatar').first())
    Object.assign(measured, {
      pill: pill.height,
      pillTop: pill.y,
      pillOffCenter: pill.x + pill.width / 2 - (main.x + main.width / 2),
      pillIcons: (await box(page.locator('.bx-pill .avatar').first())).width,
      close: button.width + 'x' + button.height,
      nameInset: name.x - bubble.x,
      nameFont: await view.locator('.turn-name').first().evaluate((el) => getComputedStyle(el).fontSize),
      avatar: face.width,
      avatarBelow: bubble.bottom - face.bottom,
      closeOffCenter: button.x + button.width / 2 - (main.x + main.width / 2),
      radius: await view.locator('.bubble').first().evaluate((el) => getComputedStyle(el).borderRadius),
    })
    near(pill.height, 40)
    near(pill.y, 10)
    near(measured.pillOffCenter, 0, 1)
    near(measured.pillIcons, 22)
    near(button.width, 102)
    near(button.height, 36)
    near(measured.closeOffCenter, 0, 1)
    near(measured.nameInset, 12)
    assert.equal(measured.nameFont, '13px')
    near(face.width, 22)
    near(measured.avatarBelow, 0, 1)
    assert(face.right <= bubble.x)
    await shot('mac-exchange')
    await shut.click()
    await expect(view).toHaveCount(0)
    await expect(field).toHaveValue('Keep this draft')
    // The scripted click left the focus in the message box, so it returns there.
    await expect(field).toBeFocused()
    await open('Editor 1').click()
    await shut.click()
    await expect(open('Editor 1')).toBeFocused()
  })

  await step('the other bot’s empty chat shows where the message came from', async () => {
    await visit(bea)
    await expect(line).toHaveText('Message fromCTO 1')
    await expect(page.locator('.stream article')).toHaveCount(0)
    await expect(page.locator('.intro')).toHaveCount(0)
    await shot('mac-recipient')
    await open('CTO 1').click()
    await expect(view).toHaveAccessibleName('Exchange between CTO 1 and Editor 1')
    await page.keyboard.press('Escape')
    await expect(view).toHaveCount(0)
  })

  await step('the line sits at the right point among later messages', async () => {
    const later = await send(bea, 'Anything for me today?')
    await settled(later)
    await expect(page.locator('.stream article')).toHaveCount(2)
    const texts = await page.locator('.stream .turn').allTextContents()
    assert.match(texts[0], /Message from/)
    assert.match(texts[1], /Anything for me today/)
  })

  await step('two bots', async () => {
    script.set('Plan the week', [ask('On it.', [bea, 'Draft Monday.'], [cal, 'Test Monday.']), 'The week is planned.'])
    script.set('Draft Monday.', 'Monday is drafted.')
    script.set('Test Monday.', 'Monday passes.')
    await visit(ada)
    await settled(await send(ada, 'Plan the week'))
    await expect(line).toHaveCount(2)
    await expect(line.last()).toHaveText('MessagedEditor 1andQA Checker')
    await shot('mac-two')
    await open('QA Checker').click()
    await expect(view.getByRole('article')).toHaveCount(2)
    await expect(view).toContainText('Monday passes.')
    await expect(view).not.toContainText('Monday is drafted.')
    await shut.click()
  })

  await step('five bots: overlapped icons and a menu', async () => {
    script.set('Ask the whole crew', [ask('Asking everyone.', ...crew.map((to) => [to, 'Report, ' + to.name + '.'])), 'All five answered.'])
    for (const to of crew) script.set('Report, ' + to.name + '.', to.name + ' has no blockers.')
    await settled(await send(ada, 'Ask the whole crew'))
    await expect(line).toHaveCount(3)
    await expect(line.last()).toHaveText('Messaged5 Bots')
    const trigger = line.last().getByRole('button')
    const icons = await line.last().locator('.avatar').evaluateAll((all) => all.map((el) => el.getBoundingClientRect().x))
    assert.equal(icons.length, 3)
    near(icons[1] - icons[0], 10)
    near(icons[2] - icons[1], 10)
    await trigger.click()
    const items = page.getByRole('menuitem')
    await expect(items).toHaveCount(5)
    await page.waitForTimeout(250)
    await items.nth(1).hover()
    const at = await box(trigger)
    const menu = await box(page.getByRole('menu'))
    Object.assign(measured, {
      iconStep: icons[1] - icons[0],
      menuTrigger: at.height,
      // At the foot of a chat there is only room above.
      menuGapAbove: at.y - menu.bottom,
      menuWidth: menu.width,
      menuRow: (await box(items.first())).height,
      menuIcon: (await box(items.first().locator('.avatar'))).width,
      menuFont: await items.first().evaluate((el) => getComputedStyle(el).fontSize),
    })
    near(at.height, 24)
    near(measured.menuGapAbove, 4, 1)
    near(menu.width, 200, 3)
    near(measured.menuRow, 34)
    near(measured.menuIcon, 17)
    assert.equal(measured.menuFont, '15px')
    await shot('mac-menu')
    await items.filter({ hasText: 'Research' }).click()
    await expect(view).toHaveAccessibleName('Exchange between CTO 1 and Research')
    await expect(view).toContainText('Research has no blockers.')
    await expect(page.getByRole('menu')).toHaveCount(0)
    await page.goBack()
    await expect(view).toHaveCount(0)
    await expect(page).toHaveURL(origin + '/n/' + ada.threadId)
    await expect(trigger).toBeFocused()
    // The keyboard alone does the same.
    await page.keyboard.press('Enter')
    await expect(items).toHaveCount(5)
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
    await expect(view).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(view).toHaveCount(0)
  })

  await step('scroll position and draft survive every way of closing', async () => {
    for (let i = 0; i < 24; i++) await settled(await send(ada, 'Filler question ' + i))
    await visit(ada)
    // The saved draft opens a moment after the chat.
    await expect(field).toHaveValue('Keep this draft')
    await field.fill('Half a thought\nand another line')
    await page.waitForTimeout(700)
    await line.last().evaluate((el) => el.scrollIntoView({ block: 'center' }))
    const crowd = line.last().getByRole('button')
    await crowd.click()
    await page.waitForTimeout(250)
    measured.menuGapBelow = (await box(page.getByRole('menu'))).y - (await box(crowd)).bottom
    near(measured.menuGapBelow, 4, 1)
    await page.keyboard.press('Escape')
    await expect(page.getByRole('menu')).toHaveCount(0)
    const partner = open('QA Checker').last()
    await partner.evaluate((el) => {
      el.scrollIntoView({ block: 'start' })
      el.closest('.stream').scrollTop -= 37
    })
    await page.waitForTimeout(400)
    const top = () => page.locator('.stream').evaluate((el) => el.scrollTop)
    const spot = await box(partner)
    assert((await top()) > 0)
    const place = await top()
    for (const leave of [() => shut.click(), () => page.keyboard.press('Escape'), () => page.goBack()]) {
      await partner.click()
      await expect(view).toBeVisible()
      assert.equal(await top(), place)
      await leave()
      await expect(view).toHaveCount(0)
      assert.equal(await top(), place)
      assert.equal((await box(partner)).y, spot.y)
      await expect(field).toHaveValue('Half a thought\nand another line')
    }
    await page.goForward()
    await expect(field).toHaveValue('Half a thought\nand another line')
    await field.fill('')
  })

  await step('no frame shows a gap or a jump while opening and closing', async () => {
    const frames = await page.evaluate(async () => {
      const button = document.querySelector('.bot-line-peer')
      const stream = document.querySelector('.stream')
      const seen = []
      const look = () => {
        const layer = document.querySelector('.bot-exchange')
        const chat = getComputedStyle(stream).visibility === 'visible'
        seen.push([!!layer, chat, stream.scrollTop, layer ? getComputedStyle(layer).opacity : '1'].join())
      }
      const next = () => new Promise(requestAnimationFrame)
      for (let i = 0; i < 5; i++) {
        button.click()
        for (let n = 0; n < 4; n++) look(await next())
        document.querySelector('.bx-close').click()
        for (let n = 0; n < 4; n++) look(await next())
      }
      return [...new Set(seen)]
    })
    // Always exactly one of the two, fully drawn, at one scroll position.
    assert.equal(frames.length, 2, frames.join(' | '))
  })

  await step('links, search, quotes and activity open the exchange', async () => {
    const [assignment, answer] = (await messages(one)).filter((m) => m.handoffTo || m.handoffFrom)
    await visit(ada, answer.id)
    await expect(view).toBeVisible()
    await expect(view.locator('[aria-current="location"]')).toContainText('It reads well.')
    await shut.click()
    await expect(line.first()).toBeInViewport()
    await page.reload()
    await expect(view).toBeVisible()
    await page.keyboard.press('Escape')
    await visit(ada, assignment.id)
    await expect(view.locator('[aria-current="location"]')).toContainText('Check the launch note')
    await shut.click()
    // Search
    await visit(cal)
    await expect(line).toHaveCount(2)
    await page.keyboard.press('ControlOrMeta+k')
    const search = page.getByRole('dialog', { name: 'Search' })
    await search.getByRole('combobox').fill('reads well')
    await search.getByRole('option', { name: /reads well/ }).first().click()
    await expect(view).toBeVisible()
    await expect(view.locator('mark')).toHaveText(/reads well/i)
    await shot('mac-search')
    await page.keyboard.press('Escape')
    await expect(view).toHaveCount(0)
    // Activity
    await page.locator('.stream article', { hasText: 'The note is ready.' }).getByRole('button', { name: 'Message actions', exact: true }).press('Enter')
    await page.getByRole('menuitem', { name: 'Task activity', exact: true }).click()
    await page.getByRole('button', { name: 'Open handoff from Editor 1', exact: true }).click()
    await expect(view.locator('[aria-current="location"]')).toContainText('It reads well.')
    await shut.click()
  })

  await step('a quote of a hidden message opens the exchange', async () => {
    const answer = (await messages(one)).find((m) => m.handoffFrom)
    const sent = await runtime.action({ type: 'send', text: 'More on this please', threadId: ada.threadId, replyTo: answer.id, requestId: crypto.randomUUID() })
    await settled(sent)
    await visit(ada)
    await page.getByRole('button', { name: 'Jump to quoted message from Editor 1' }).last().click()
    await expect(view.locator('[aria-current="location"]')).toContainText('It reads well.')
    await shut.click()
  })

  await step('paused: Resume and Stop in the chat and in the exchange', async () => {
    script.set('Prepare the invoice', [ask('Checking the numbers.', [bea, 'Check the totals.']), 'The invoice is ready.'])
    let down = true
    script.set('Check the totals.', () => {
      if (down) throw failed('unavailable')
      return 'The totals match.'
    })
    await visit(ada)
    const sent = await send(ada, 'Prepare the invoice')
    await settled(sent, 'paused')
    const paused = page.locator('.stream article').last()
    await expect(paused.getByRole('button', { name: 'Resume', exact: true })).toBeVisible()
    await expect(paused.getByRole('button', { name: 'Stop', exact: true })).toBeVisible()
    await shot('mac-paused')
    await open('Editor 1').last().click()
    await expect(view.getByRole('button', { name: 'Stop', exact: true })).toBeVisible()
    await shot('mac-paused-exchange')
    down = false
    await view.getByRole('button', { name: 'Resume', exact: true }).click()
    await expect(view).toContainText('The totals match.')
    await settled(sent)
    await shut.click()
    await expect(page.locator('.stream article').last()).toContainText('The invoice is ready.')
  })

  await step('stopped and failed work can be sent again', async () => {
    script.set('Prepare the contract', [ask('Asking for a check.', [bea, 'Check the dates.']), 'The contract is ready.'])
    hold('Check the dates.')
    const sent = await send(ada, 'Prepare the contract')
    await expect(dots).toHaveCount(1)
    await expect(page.locator('.stream .typing-tools').getByRole('button', { name: 'Current tasks', exact: true })).toBeVisible()
    await runtime.action({ type: 'stop', runId: sent.runId })
    await expect(dots).toHaveCount(0)
    const row = page.locator('.stream article').last()
    await expect(row).toContainText('Stopped.')
    await expect(row.getByRole('button', { name: 'Send again' })).toBeVisible()
    await shot('mac-stopped')
    gates.get('Check the dates.').resolve()
    gates.clear()
    await open('Editor 1').last().click()
    await expect(view).toContainText('Stopped.')
    await shut.click()
    script.set('Prepare the slides', [ask('Asking for a check.', [bea, 'Check the charts.']), 'The slides are ready.'])
    script.set('Check the charts.', () => {
      throw failed('failed')
    })
    const broken = await send(ada, 'Prepare the slides')
    await expect.poll(async () => (await runtime.snapshot()).runs.find((run) => run.id === broken.runId).status).not.toBe('working')
    const last = page.locator('.stream article').last()
    await expect(last.getByRole('button', { name: /Send again|Resume/ })).toBeVisible()
  })

  await step('a helper that asks another bot shows it in its own chat', async () => {
    script.set('Ship the page', [ask('Asking our editor.', [bea, 'Review the page.']), 'The page is live.'])
    script.set('Review the page.', [ask('Checking the links first.', [cal, 'Test the links.']), 'Reviewed, links included.'])
    script.set('Test the links.', 'Every link works.')
    await visit(ada)
    const sent = await send(ada, 'Ship the page')
    await settled(sent)
    await expect(line.last()).toHaveText('MessagedEditor 1')
    for (const words of ['Checking the links first.', 'Test the links.', 'Every link works.'])
      await expect(page.locator('.stream')).not.toContainText(words)
    await open('Editor 1').last().click()
    await expect(view).toContainText('Checking the links first.')
    await expect(view).toContainText('Reviewed, links included.')
    await expect(view).not.toContainText('Every link works.')
    await shot('mac-joined')
    await shut.click()
    const nested = (await messages(sent)).find((m) => m.text === 'Every link works.')
    await visit(ada, nested.id)
    await expect(view).toHaveAccessibleName('Exchange between Editor 1 and QA Checker')
    await visit(bea)
    await expect(line.last()).toHaveText('MessagedQA Checker')
    await expect(line.nth((await line.count()) - 2)).toHaveText('Message fromCTO 1')
    await expect(page.locator('.stream')).not.toContainText('Every link works.')
    await open('QA Checker').last().click()
    await expect(view).toHaveAccessibleName('Exchange between Editor 1 and QA Checker')
    await expect(view).toContainText('Every link works.')
    await expect(view).not.toContainText('Review the page.')
    await shut.click()
    await visit(cal)
    await expect(line.last()).toHaveText('Message fromEditor 1')
  })

  await step('long names fit without clipping', async () => {
    script.set('Ask the newsletter bot', [ask('Asking.', [long, 'Send the list.'], [cal, 'Check the list.']), 'Sent.'])
    await visit(ada)
    await settled(await send(ada, 'Ask the newsletter bot'))
    await expect(open(long.name)).toBeVisible()
    const fits = el => el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1
    for (const label of await line.last().locator('bdi').all()) assert(await label.evaluate(fits))
    await open(long.name).click()
    for (const label of await page.locator('.bx-pill bdi').all()) assert(await label.evaluate(fits))
    const wide = () => page.evaluate(() => ['.bot-exchange', '.bx-stream', 'html'].every((s) => document.querySelector(s).scrollWidth <= document.querySelector(s).clientWidth + 1))
    assert(await wide())
    await shot('mac-long')
    await shut.click()
  })

  await step('choosing the open chat in the list goes back to it', async () => {
    await open('QA Checker').last().click()
    await expect(view).toBeVisible()
    await page.locator('.roster [aria-current="page"]').click()
    await expect(view).toHaveCount(0)
    await expect(page).toHaveURL(origin + '/n/' + ada.threadId)
  })

  await step('a long answer keeps to the bubble width', async () => {
    script.set('Get the long version', [ask('Asking.', [bea, 'Write it all out.']), 'Here it is.'])
    script.set('Write it all out.', 'A sentence that goes on for a while, then on. '.repeat(120))
    await settled(await send(ada, 'Get the long version'))
    await expect(line.last()).toHaveText('MessagedEditor 1')
    await expect(page.locator('.stream article').last()).toContainText('Here it is.')
    await open('Editor 1').last().click()
    await expect(view.locator('.bubble')).toHaveCount(2)
    measured.widest = (await box(view.locator('.bubble').last())).width
    near(measured.widest, 489)
    // It opens at the start, and scrolls with the keyboard alone.
    const list = view.locator('.bx-stream')
    assert.equal(await list.evaluate((el) => el.scrollTop), 0)
    await page.keyboard.press('PageDown')
    await expect.poll(() => list.evaluate((el) => el.scrollTop)).toBeGreaterThan(200)
    await shut.click()
  })

  await step('groups keep every message', async () => {
    const group = await runtime.action({ type: 'createGroup', title: 'Launch', botIds: [ada.botId, bea.botId] })
    script.set('@CTO 1 Check the plan', [ask('Asking.', [bea, 'Check the plan twice.']), 'All checked.'])
    script.set('Check the plan twice.', 'Checked twice.')
    await visit(bea)
    await expect(line.last()).toBeVisible()
    const before = await line.count()
    assert(before > 0)
    await settled(await send(group, '@CTO 1 Check the plan'))
    await visit(group)
    await expect(page.locator('.stream')).toContainText('Checked twice.')
    await expect(line).toHaveCount(0)
    await visit(bea)
    await expect(line).toHaveCount(before)
  })

  await step('a group shows only its members, and a bot outside it answers in private', async () => {
    const group = (await runtime.snapshot()).threads.find((thread) => thread.title === 'Launch')
    const crowd = { threadId: group.id }
    script.set('@CTO 1 Get it tested', [ask('I’ll have it tested.', [cal, 'Test the hidden checkout.']), 'It passed every test.'])
    script.set('Test the hidden checkout.', 'The checkout has no faults.')
    // Counted once the whole chat is there.
    const lines = async (to) => {
      await visit(to)
      await expect(line.last()).toBeVisible()
      await page.waitForTimeout(600)
      return line.count()
    }
    const own = await lines(ada)
    const before = await lines(cal)
    await visit(crowd)
    const gate = hold('Test the hidden checkout.')
    const sent = await send(crowd, '@CTO 1 Get it tested')
    await expect(line).toHaveCount(1)
    await expect(line).toHaveText('CTO 1 messagedQA Checker')
    // The member of the group works. Nobody else appears.
    await expect(dots).toHaveCount(1)
    await expect(dots).toContainText('Checking the handoff')
    await expect(dots.getByRole('button', { name: 'View task activity' })).toHaveAttribute('aria-description', /^CTO 1/)
    await expect(page.locator('.stream .turn-name', { hasText: 'QA Checker' })).toHaveCount(0)
    await shot('group-working')
    gate.resolve()
    gates.clear()
    await settled(sent)
    await expect(page.locator('.stream article').last()).toContainText('It passed every test.')
    await expect(page.locator('.stream')).not.toContainText('hidden checkout')
    await expect(page.locator('.stream')).not.toContainText('no faults')
    await shot('group-line')
    await open('QA Checker').click()
    await expect(view).toHaveAccessibleName('Exchange between CTO 1 and QA Checker')
    await expect(view.getByRole('article')).toHaveCount(2)
    await expect(view).toContainText('The checkout has no faults.')
    await shot('group-exchange')
    await shut.click()
    // Search says who told whom, and opens the exchange.
    await page.keyboard.press('ControlOrMeta+k')
    const search = page.getByRole('dialog', { name: 'Search' })
    await search.getByRole('combobox').fill('no faults')
    await expect(search.getByRole('option', { name: /no faults/ })).toContainText('QA Checker to CTO 1 · Launch')
    await shot('group-search')
    await search.getByRole('option', { name: /no faults/ }).click()
    await expect(view.locator('mark')).toHaveText('no faults')
    await shut.click()
    // A saved copy of the chat says it as well.
    await page.getByRole('button', { name: /^(Bot|Group) details$/ }).click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'More tools' }).click()
    const saved = page.waitForEvent('download')
    await page.getByRole('menuitem', { name: 'Export conversation' }).click()
    assert.match(readFileSync(await (await saved).path(), 'utf8'), /QA Checker to CTO 1 \(private\)\nThe checkout has no faults\./)
    // The helper sees it in its own chat. The member's own chat stays as it was.
    await visit(cal)
    await expect(line).toHaveCount(before + 1)
    await expect(line.last()).toHaveText('Message fromCTO 1')
    await open('CTO 1').last().click()
    await expect(view).toContainText('The checkout has no faults.')
    await shot('group-helper')
    await shut.click()
    await visit(ada)
    await expect(line).toHaveCount(own)
  })

  await step('a group: two members ask at once, and paused work of a helper', async () => {
    const group = { threadId: (await runtime.snapshot()).threads.find((thread) => thread.title === 'Launch').id }
    script.set('@everyone Prepare the fair', [ask('Asking around.', [cal, 'Check the booth.']), ask('Asking too.', [cal, 'Check the flyers.']), 'The fair is ready.'])
    await visit(group)
    await settled(await send(group, '@everyone Prepare the fair'))
    await expect(line).toHaveCount(3)
    assert.deepEqual((await line.allTextContents()).slice(1).sort(), ['CTO 1 messagedQA Checker', 'Editor 1 messagedQA Checker'])
    let down = true
    script.set('@Editor 1 Count the chairs', [ask('Asking.', [cal, 'Count them.']), 'Forty chairs.'])
    script.set('Count them.', () => {
      if (down) throw failed('unavailable')
      return 'Forty.'
    })
    const sent = await send(group, '@Editor 1 Count the chairs')
    await settled(sent, 'paused')
    const paused = page.locator('.stream .turn').last()
    await expect(paused).toContainText('Editor 1')
    await expect(paused).not.toContainText('QA Checker')
    await shot('group-paused')
    down = false
    await paused.getByRole('button', { name: 'Resume', exact: true }).click()
    await settled(sent)
    await expect(page.locator('.stream article').last()).toContainText('Forty chairs.')
  })

  await step('a helper’s question, result and picture reach the chat of the bot that asked', async () => {
    const group = { threadId: (await runtime.snapshot()).threads.find((thread) => thread.title === 'Launch').id }
    script.set('Email the list', [ask('Asking our tester.', [cal, 'Email it out.']), 'QA Checker needs your OK.'])
    script.set('@CTO 1 Email the list', [ask('Asking our tester.', [cal, 'Email it out.']), 'QA Checker needs your OK.'])
    work.set('Email it out.', (tools) => tools.call('send_once', { body: 'Hello list' }))
    script.set('Email it out.', 'I am waiting for the owner.')
    for (const [chat, text, name] of [[ada, 'Email the list', 'direct'], [group, '@CTO 1 Email the list', 'group']]) {
      await visit(chat)
      await settled(await send(chat, text))
      const card = page.locator('.needs-you')
      await expect(card).toContainText('QA Checker is helping here and asks you')
      await shot('card-' + name)
      const count = made.length
      await card.getByRole('button', { name: 'Send email', exact: true }).click()
      const answer = page.locator('.stream .turn').filter({ has: page.locator('article') }).last()
      await expect(answer).toContainText('QA Checker did what you approved. Done. Emailed the list.')
      assert.equal(made.length, count + 1)
      await open('QA Checker').last().click()
      await expect(view.locator('.tool-steps')).toContainText('1 step')
      await expect(view).toContainText('I am waiting for the owner.')
      await shut.click()
    }
    await expect(page.locator('.stream .turn-name', { hasText: 'QA Checker' })).toHaveCount(0)
    script.set('Get a logo', [ask('Asking for one.', [cal, 'Draw the logo.']), 'Here is the logo.'])
    script.set('Draw the logo.', 'The logo is attached.')
    work.set('Draw the logo.', (tools) => tools.call('draw', { body: 'Launch' }))
    await visit(ada)
    await settled(await send(ada, 'Get a logo'))
    const last = page.locator('.stream article').last()
    await expect(last).toContainText('Here is the logo.')
    await expect(last.getByRole('button', { name: 'View Launch logo.png' })).toBeVisible()
    await expect.poll(() => last.locator('img').first().evaluate((el) => el.naturalWidth)).toBe(640)
    await shot('helper-picture')
  })

  await step('the chat list never quotes a helper', async () => {
    script.set('Stop halfway', [ask('Asking for a check.', [cal, 'Whisper this.']), 'Never sent.'])
    hold('Whisper this.')
    await visit(ada)
    const sent = await send(ada, 'Stop halfway')
    await expect(dots).toHaveCount(1)
    const row = page.locator('.roster .chat-link').filter({ hasText: ada.name }).first()
    await expect(row).not.toContainText('Whisper')
    await runtime.action({ type: 'stop', runId: sent.runId })
    await expect(dots).toHaveCount(0)
    await expect(row).not.toContainText('Whisper')
    gates.get('Whisper this.').resolve()
    gates.clear()
    await settled(await send(ada, 'Get the launch note checked'))
  })

  await step('phone: a group line and its exchange', async () => {
    const phone = await screen({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 })
    const group = (await runtime.snapshot()).threads.find((thread) => thread.title === 'Launch')
    script.set('@CTO 1 Ask the newsletter bot', [ask('Asking.', [long, 'Send it.'], [cal, 'Check it.']), 'Both answered.'])
    await settled(await send({ threadId: group.id }, '@CTO 1 Ask the newsletter bot'))
    await visit({ threadId: group.id }, undefined, phone)
    const last = lineIn(phone).last()
    await expect(last).toContainText('CTO 1 messaged')
    await shot('phone-group', phone)
    const row = await box(last)
    for (const name of await last.locator('bdi').all()) {
      const { x, right, width } = await box(name)
      assert(x >= row.x && right <= row.right + 1 && width > 30, 'Names fit: ' + [x, right, width, row.right])
    }
    await open('QA Checker', phone).last().tap()
    await expect(phone.getByRole('dialog', { name: 'Exchange between CTO 1 and QA Checker' })).toBeVisible()
    await shot('phone-group-exchange', phone)
    await phone.context().close()
  })

  await step('phone: touch sizes, Back and the light theme', async () => {
    const phone = await screen({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 })
    await visit(ada, undefined, phone)
    const rows = lineIn(phone)
    await rows.last().scrollIntoViewIfNeeded()
    near((await box(rows.last())).height, 24)
    await shot('phone-long', phone)
    const editor = open('Editor 1', phone).last()
    await editor.scrollIntoViewIfNeeded()
    const reach = await editor.evaluate((el) => {
      const { x, y, width, height } = el.getBoundingClientRect()
      const hit = (dy) => el.contains(document.elementFromPoint(x + width / 2, y + height / 2 + dy))
      return hit(-20) && hit(20) && width + 6 >= 44
    })
    assert(reach, 'The name needs a 44px touch target.')
    await shot('phone-line', phone)
    await editor.tap()
    const layer = phone.getByRole('dialog', { name: /^Exchange between/ })
    await expect(layer).toBeVisible()
    await shot('phone-exchange', phone)
    const button = phone.getByRole('button', { name: 'Close chat', exact: true })
    assert(
      await button.evaluate((el) => {
        const { x, y, width, height } = el.getBoundingClientRect()
        return [-21, 21].every((dy) => el === document.elementFromPoint(x + width / 2, y + height / 2 + dy))
      }),
      'Close chat needs a 44px touch target.',
    )
    await phone.goBack()
    await expect(layer).toHaveCount(0)
    await expect(rows.last()).toBeAttached()
    const many = rows.filter({ hasText: '5 Bots' }).getByRole('button')
    await many.scrollIntoViewIfNeeded()
    await many.tap()
    await phone.waitForTimeout(250)
    near((await box(phone.getByRole('menuitem').first())).height, 44)
    await shot('phone-menu', phone)
    await phone.getByRole('menuitem').first().tap()
    await expect(layer).toBeVisible()
    await button.tap()
    await phone.evaluate(() => (document.documentElement.dataset.theme = 'light'))
    await shot('phone-light', phone)
    await editor.scrollIntoViewIfNeeded()
    await editor.tap()
    await shot('phone-exchange-light', phone)
    await phone.context().close()
  })

  await step('light theme and text contrast', async () => {
    await visit(ada)
    await expect(line.last()).toBeVisible()
    const contrast = () =>
      page.evaluate(() => {
        const canvas = document.createElement('canvas').getContext('2d', { willReadFrequently: true })
        const rgb = (color) => {
          canvas.clearRect(0, 0, 1, 1)
          canvas.fillStyle = color
          canvas.fillRect(0, 0, 1, 1)
          return [...canvas.getImageData(0, 0, 1, 1).data].slice(0, 3)
        }
        const light = (color) => {
          const [r, g, b] = rgb(color).map((v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
          return 0.2126 * r + 0.7152 * g + 0.0722 * b
        }
        const ground = light(getComputedStyle(document.querySelector('.chat')).getPropertyValue('--bg'))
        const ratio = (el) => {
          const own = light(getComputedStyle(el).color)
          return (Math.max(own, ground) + 0.05) / (Math.min(own, ground) + 0.05)
        }
        return [ratio(document.querySelector('.bot-line')), ratio(document.querySelector('.bot-line-peer'))]
      })
    const dark = await contrast()
    await page.evaluate(() => (document.documentElement.dataset.theme = 'light'))
    await page.waitForTimeout(200)
    const light = await contrast()
    for (const [words, name] of [dark, light]) assert(words >= 4.5 && name > words, words + ' and ' + name)
    measured.contrast = [...dark, ...light].map((n) => n.toFixed(1)).join(' ')
    await line.last().scrollIntoViewIfNeeded()
    await shot('light-line')
    await open('Editor 1').last().click()
    await shot('light-exchange')
    await shut.click()
  })

  await step('a deleted bot', async () => {
    const gone = await bot('Temp helper')
    script.set('Ask the helper', [ask('Asking.', [gone, 'Count the seats.']), 'Forty seats.'])
    script.set('Count the seats.', 'There are forty.')
    await settled(await send(ada, 'Ask the helper'))
    await runtime.action({ type: 'deleteBot', botId: gone.botId, name: gone.name, confirmed: true })
    await visit(ada)
    await expect(line.last()).toHaveText(/^Messaged(Temp helper|Deleted bot)$/)
    measured.deleted = await line.last().textContent()
    await line.last().getByRole('button').click()
    await expect(view).toContainText('There are forty.')
    await shot('mac-deleted')
    await shut.click()
  })

  await step('a long chat with many exchanges stays quick', async () => {
    script.set('Again', [ask('Asking.', [bea, 'Again, please.']), 'Fine.'])
    for (let i = 0; i < 60; i++) {
      script.set('Again ' + i, [ask('Asking.', [bea, 'Part ' + i]), 'Part ' + i + ' is fine.'])
      await settled(await send(ada, 'Again ' + i))
    }
    await visit(ada)
    await page.waitForTimeout(1200)
    const times = await page.evaluate(async () => {
      const spent = []
      for (let i = 0; i < 12; i++) {
        const button = [...document.querySelectorAll('.bot-line-peer')].at(-1)
        const start = performance.now()
        button.click()
        await new Promise(queueMicrotask)
        document.querySelector('.bot-exchange').getBoundingClientRect()
        spent.push(performance.now() - start)
        await new Promise(requestAnimationFrame)
        document.querySelector('.bx-close').click()
        await new Promise(requestAnimationFrame)
      }
      return spent.sort((a, b) => a - b)
    })
    measured.openMs = times[6].toFixed(1) + ' median, ' + times.at(-1).toFixed(1) + ' worst'
    assert(times[6] < 16, 'Opening took ' + times[6] + ' ms.')
  })

  await step('more bots than one request may ask: 24, then the rest on "continue"', async () => {
    const lead = await bot('Team lead')
    const team = []
    for (let i = 1; i <= 27; i++) team.push(await bot('Member ' + i))
    for (const to of team) script.set('No calls before ten, ' + to.name + '.', 'Understood.')
    const tell = (all) => all.map((to) => [to, 'No calls before ten, ' + to.name + '.'])
    script.set('Tell every bot: no calls before ten', [ask('Telling everyone.', ...tell(team)), '24 have it.'])
    // Even if the lead repeats the whole roster, only the remaining three may be asked.
    const repeat = ask('Telling the rest.', ...tell(team))
    script.set('continue', [repeat, 'All 27 have it.', repeat])
    const left = 'Not asked yet: Member 25, Member 26, Member 27. One request reaches 24 bots. Say “continue” and I’ll ask the rest.'
    const small = await screen({ viewport: { width: 402, height: 874 }, isMobile: true, hasTouch: true })
    for (const from of [page, small]) await visit(lead, undefined, from)
    await field.fill('Tell every bot: no calls before ten')
    await field.press('Enter')
    for (const from of [page, small]) {
      const last = from.locator('.stream article').last()
      await expect(last).toContainText('24 have it.')
      await expect(last).toContainText(left)
      await expect(lineIn(from)).toHaveText('Messaged24 Bots')
      assert.equal(await from.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0)
    }
    await shot('mac-not-asked-yet')
    await shot('phone-not-asked-yet', small)
    await field.fill('continue')
    await field.press('Enter')
    for (const from of [page, small]) {
      const last = from.locator('.stream article').last()
      await expect(last).toContainText('All 27 have it.')
      await expect(last).not.toContainText('Not asked yet')
      await expect(lineIn(from).last()).toHaveText('Messaged3 Bots')
    }
    await field.fill('continue')
    await field.press('Enter')
    for (const from of [page, small]) {
      await expect(from.locator('.stream article').last()).toContainText('No bots were asked.')
      await expect(lineIn(from)).toHaveCount(2)
    }
    const { messages: all } = await runtime.snapshot()
    const asked = all.filter((m) => m.botId === lead.botId && m.handoffTo).map((m) => m.handoffTo)
    assert.deepEqual(asked.toSorted(), team.map((to) => to.botId).sort(), 'Each bot is asked exactly once')
    await small.context().close()
  })

  assert.deepEqual(errors, [])
  console.log('Passed bot messages:\n- ' + steps.join('\n- '))
  console.log(JSON.stringify(measured, null, 1))
} catch (error) {
  console.error('Failed after: ' + steps.join(' / '))
  if (pictures && browser) {
    const page = browser.contexts()[0]?.pages()[0]
    await page?.screenshot({ path: pictures + '/failure.png' }).catch(() => {})
  }
  throw error
} finally {
  await browser?.close()
  server.closeAllConnections()
  server.close()
  runtime.close?.()
  botTools.close()
  attachments.close?.()
  storage.close()
  rmSync(directory, { recursive: true, force: true })
}
