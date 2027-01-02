// RGOS_TEST_DIST=/path/to/branded-build RGOS_SCREENSHOTS=/path/to/pictures node web/rgos/own-place-smoke.mjs
// Three isolated storage areas. In-memory worker, real event stream, gated stand-in providers.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium, expect as check } from '@playwright/test'
import { createApp } from '../../rgos/server/http.mjs'
import { createRuntime } from '../../rgos/server/runtime.mjs'

const expect = check.configure({ timeout: 12000 })
const shots = process.env.RGOS_SCREENSHOTS
if (shots) mkdirSync(shots, { recursive: true })
const scratch = mkdtempSync(join(tmpdir(), 'own-place-'))
const dist = join(scratch, 'dist')
cpSync(realpathSync(process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url))), dist, { recursive: true })
const listeners = new Set()
const notify = () => listeners.forEach(fn => fn())
const turns = []
const errors = []
let hold = false
const runtime = createRuntime({
  path: ':memory:',
  memoryOptions: { env: {} },
  availability: async () => ({ claude: { ready: true }, grok: { ready: true } }),
  onChange: notify,
  runWithFallback: async ([provider], prompt, hooks) => {
    const reply = text => ({ provider, text: JSON.stringify({ text }), attempts: [] })
    if (!hold) {
      const n = Number(prompt.match(/scene (\d+)\?$/)?.[1])
      return reply(n ? 'Scene ' + n + ' opens with a wide shot. Cut to a close-up before the next line.' : 'The schedule is ready.')
    }
    hooks.onStart(provider)
    const gate = Promise.withResolvers()
    turns.push({
      write: text => hooks.onPartial(provider, text),
      finish: text => gate.resolve(reply(text)),
    })
    return gate.promise
  },
})
const server = createApp({
  runtime,
  push: { publicKey: null },
  changed: notify,
  subscribe(fn) {
    listeners.add(fn)
    return () => listeners.delete(fn)
  },
  dist,
})
const button = (page, name) => page.getByRole('button', { name, exact: true })
const field = p => p.getByRole('textbox', { name: 'Message', exact: true })
const row = (p, bot) => p.locator('#roster-chat-' + bot.threadId)
const compact = p => button(p, 'Toggle compact sidebar')
const log = p => p.locator('.stream')
const shot = async (p, name) => {
  if (shots) await p.screenshot({ path: join(shots, name + '.png'), animations: 'disabled' })
}
async function ask(bot, text) {
  const { runId } = await runtime.action({ type: 'send', threadId: bot.threadId, requestId: crypto.randomUUID(), text })
  await expect.poll(() => runtime.taskDetails(runId).status, { intervals: [5, 20, 100] }).toBe('done')
}
async function atChat(page, bot) {
  await expect(page).toHaveURL(origin + '/n/' + bot.threadId)
  await expect(field(page)).toHaveAttribute('placeholder', (page.viewportSize().width < 700 ? 'Ask ' : 'Message ') + bot.name)
  await expect(page.getByRole('main')).not.toHaveAttribute('inert')
}
async function coldStart(context, path = '/') {
  const page = await context.newPage()
  await page.goto(origin + path)
  await expect(page.locator('.workspace')).toBeVisible()
  await expect(page.locator('#opening')).toHaveCount(0)
  return page
}
async function profile(kind) {
  const phone = kind === 'phone'
  const context = await browser.newContext({
    viewport: phone ? { width: 390, height: 844 } : { width: 1280, height: 820 },
    isMobile: phone, hasTouch: phone, reducedMotion: 'reduce',
    colorScheme: phone ? 'dark' : 'light', serviceWorkers: 'block',
  })
  context.setDefaultTimeout(12000)
  context.on('weberror', event => errors.push(event.error().message))
  await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
  await context.addInitScript(kind => {
    if (kind === 'phone') {
      Object.defineProperty(navigator, 'standalone', { value: true })
      const media = window.matchMedia.bind(window)
      window.matchMedia = q => media(q === '(display-mode: standalone)' ? 'all' : q)
    }
    if (kind === 'mac') addEventListener('DOMContentLoaded', () => document.documentElement.dataset.mac = '')
  }, kind)
  return context
}
async function startTurn(p, text, count) {
  await field(p).fill(text)
  await button(p, 'Send').click()
  await expect(field(p)).toHaveValue('')
  await expect.poll(() => turns.length).toBe(count)
  return turns[count - 1]
}
async function draft(p, text) {
  await field(p).fill(text)
  await expect(p.locator('.dr-saved[aria-busy="false"]')).toHaveText('Draft saved on this device')
}
async function settle(p) {
  await p.evaluate(async () => {
    await document.fonts.ready
    for (let i = 0; i < 4; i++) await new Promise(resolve => requestAnimationFrame(resolve))
  })
}
// Check the same sentence at the same height. Matching scrollTop alone would
// miss a new message or a font change that shifts the content underneath.
async function anchor(page, scene) {
  const line = log(page).locator('article.mine').filter({ hasText: 'scene ' + scene + '?' })
  return line.evaluate(el => Math.round(el.getBoundingClientRect().top - el.closest('.stream').getBoundingClientRect().top))
}
async function readEarlier(page, scene) {
  // Older messages join just after a chat opens. Let them join first: a scroll
  // in that same frame has its own check at the end.
  const turns = () => log(page).locator('.turn').count()
  await expect.poll(async () => {
    const before = await turns()
    await page.waitForTimeout(400)
    return before > 0 && before === await turns()
  }).toBe(true)
  await settle(page)
  const delta = await anchor(page, scene)
  await log(page).evaluate((el, delta) => el.scrollBy(0, delta - 135), delta)
  await settle(page)
  const position = await anchor(page, scene)
  assert(Math.abs(position - 135) < 5, 'Earlier message must be in the reading area')
  return async p => {
    await expect.poll(async () => Math.abs(await anchor(p, scene) - position)).toBeLessThan(5)
    await settle(p)
    assert(Math.abs(await anchor(p, scene) - position) < 5, 'Restored chat jumped')
  }
}
let browser, origin
try {
  const bot = async (name, provider) => ({ name, ...await runtime.action({ type: 'createBot', name, order: [provider] }) })
  const river = await bot('River', 'claude')
  const atlas = await bot('Atlas', 'claude')
  const nova = await bot('Nova', 'grok')
  for (const chat of [atlas, nova]) {
    for (let i = 1; i <= 14; i++) await ask(chat, 'How should we film scene ' + i + '?')
  }
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  origin = 'http://127.0.0.1:' + server.address().port
  const executablePath = process.env.RGOS_CHROME
  browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : { channel: 'chrome' }) })
  const desktop = await profile('desktop'), home = await profile('phone'), wrapper = await profile('mac')
  let desk = await coldStart(desktop), phone = await coldStart(home), mac = await coldStart(wrapper)
  await atChat(desk, nova)
  await expect(row(phone, nova)).toBeInViewport()
  await row(phone, nova).tap()
  await row(mac, atlas).click()
  await row(desk, atlas).click()
  await expect(mac.locator('html')).toHaveAttribute('data-mac', '')
  await atChat(mac, atlas)
  await atChat(desk, atlas)
  await atChat(phone, nova)
  await expect.poll(() => listeners.size).toBe(3)

  // Both viewers of Atlas receive each prefix. Nova is independent, even
  // while the two turns overlap. Partial output lives in Task activity.
  hold = true
  const a = await startTurn(mac, 'What time should we film the harbor?', 1)
  const b = await startTurn(phone, 'What should I pack for the shoot?', 2)
  for (const p of [desk, mac, phone]) await button(p, 'View task activity').click()
  a.write('{"text":"Start at sunrise')
  b.write('{"text":"Bring two batteries')
  for (const p of [desk, mac]) await expect(p.locator('.live-answer')).toHaveText('Start at sunrise')
  await expect(phone.locator('.live-answer')).toHaveText('Bring two batteries')
  a.write(' at the pier.')
  b.write(' and a tripod.')
  for (const p of [desk, mac]) await expect(p.locator('.live-answer')).toHaveText('Start at sunrise at the pier.')
  await expect(phone.locator('.live-answer')).toHaveText('Bring two batteries and a tripod.')
  await shot(mac, 'mac-live')
  await shot(phone, 'phone-live')
  for (const p of [desk, mac, phone]) await p.keyboard.press('Escape')
  a.finish('Start at sunrise at the pier.')
  b.finish('Bring two batteries and a tripod.')
  hold = false
  for (const p of [desk, mac]) {
    await expect(log(p)).toContainText('Start at sunrise at the pier.')
    await expect(log(p)).not.toContainText('Bring two batteries')
    await atChat(p, atlas)
  }
  await expect(log(phone)).toContainText('Bring two batteries and a tripod.')
  await expect(log(phone)).not.toContainText('Start at sunrise')
  await atChat(phone, nova)
  console.log('ok independent live turns, same-chat streams, no cross-chat jumps')

  await row(desk, river).click({ button: 'right' })
  await desk.getByRole('menuitem', { name: 'Make main bot', exact: true }).click()
  await expect(row(mac, river)).toHaveAccessibleName('River, main bot')
  await row(desk, atlas).click({ button: 'right' })
  await desk.getByRole('menuitem', { name: 'Pin', exact: true }).click()
  await expect(row(mac, atlas)).toHaveAccessibleDescription(/Pinned/)
  await compact(desk).click()
  await expect(compact(desk)).toHaveAttribute('aria-pressed', 'true')
  await expect(compact(mac)).toHaveAttribute('aria-pressed', 'false')
  const saved = ['Check the weather first', 'Add a lens cloth', 'Ask about the light']
  await draft(desk, saved[0])
  await draft(phone, saved[1])
  await draft(mac, saved[2])
  const positions = [await readEarlier(desk, 4), await readEarlier(phone, 7), await readEarlier(mac, 9)]
  await shot(desk, 'desktop-before')
  await shot(phone, 'phone-before')
  await shot(mac, 'mac-before')
  await Promise.all([desk.close(), phone.close(), mac.close()])
  // Give a third chat the newest timestamp while every window is closed.
  await ask(river, 'Can you check the schedule?')
  desk = await coldStart(desktop)
  phone = await coldStart(home)
  mac = await coldStart(wrapper)
  await expect(mac.locator('html')).toHaveAttribute('data-mac', '')
  for (const [i, p] of [desk, phone, mac].entries()) {
    await atChat(p, i === 1 ? nova : atlas)
    await expect(field(p)).toHaveValue(saved[i])
    await positions[i](p)
  }
  await expect(compact(desk)).toHaveAttribute('aria-pressed', 'true')
  await expect(compact(mac)).toHaveAttribute('aria-pressed', 'false')
  await shot(desk, 'desktop-reopened')
  await shot(phone, 'phone-reopened')
  await shot(mac, 'mac-reopened')
  console.log('ok all three cold starts at /, three reading positions, separate drafts and sidebar widths')

  // Turning the phone can leave so little to scroll that the browser stops at
  // the end. Turning it back must return to the line, and so must a cold start.
  const turned = await coldStart(home, '/n/' + nova.threadId)
  await atChat(turned, nova)
  await settle(turned)
  const before = await log(turned).evaluate(el => el.scrollTop)
  await log(turned).evaluate(el => el.scrollTo(0, el.scrollHeight - el.clientHeight - 90))
  await turned.waitForTimeout(400)
  const line = await anchor(turned, 13)
  for (const sizes of [[[844, 390]], [[320, 844], [430, 844], [600, 844], [699, 844]], [[390, 500]]]) {
    for (const [width, height] of [...sizes, [390, 844]]) {
      await turned.setViewportSize({ width, height })
      await turned.waitForTimeout(350)
    }
    assert(Math.abs(await anchor(turned, 13) - line) <= 2, 'Turning the phone moved the chat: ' + line + ' to ' + await anchor(turned, 13))
  }
  // Scrolling in the other layout is the reader's own choice and stays.
  await turned.setViewportSize({ width: 844, height: 390 })
  await turned.waitForTimeout(350)
  await log(turned).evaluate(el => { el.scrollTop = el.scrollHeight })
  await turned.waitForTimeout(350)
  await turned.setViewportSize({ width: 390, height: 844 })
  await turned.waitForTimeout(350)
  assert(await log(turned).evaluate(el => el.scrollHeight - el.clientHeight - el.scrollTop <= 1), 'The chosen end was lost')
  await log(turned).evaluate((el, top) => el.scrollTo(0, top), before)
  await turned.waitForTimeout(400)
  await positions[1](turned)
  await turned.close()
  console.log('ok turning the phone keeps the line, the reader can still go to the end')

  // After the message box grew, even the slowest scroll is the reader's own.
  const slow = await profile('desktop')
  const reader = await coldStart(slow, '/n/' + atlas.threadId)
  await readEarlier(reader, 9)
  await field(reader).fill('One\nTwo\nThree')
  await settle(reader)
  const began = await log(reader).evaluate(el => el.scrollTop)
  await log(reader).hover()
  for (let i = 0; i < 30; i++) {
    await reader.mouse.wheel(0, -1)
    await reader.waitForTimeout(25)
  }
  await settle(reader)
  const went = began - await log(reader).evaluate(el => el.scrollTop)
  assert(went >= 25, 'A slow scroll was undone: ' + went + ' of 30')
  await slow.close()
  console.log('ok the slowest scroll is kept')

  // Select a real offline build change from one window. All three must
  // switch independently without changing the chat, draft or reading line.
  const index = join(dist, 'index.html')
  const html = readFileSync(index, 'utf8')
  const entry = /src="(\/assets\/[^"]+\.js)"/.exec(html)[1]
  const next = entry.replace(/\.js$/, '.next.js')
  // Back-references from lazy chunks must also point at the new launcher.
  // Merely copying the entry runs both launchers and strands a phone splash.
  const assets = join(dist, 'assets')
  const names = new Map(readdirSync(assets).filter(n => n.endsWith('.js')).map(n => [n, n.replace(/\.js$/, '.next.js')]))
  for (const [old, fresh] of names) renameSync(join(assets, old), join(assets, fresh))
  for (const file of [index, join(dist, 'sw.js'), ...[...names.values()].map(n => join(assets, n))]) {
    const code = readFileSync(file, 'utf8')
    writeFileSync(file, code.replace(/[\w.-]+\.js\b/g, n => names.get(n) ?? n))
  }
  const screens = [desk, phone, mac]
  for (const p of screens) await p.evaluate(() => dispatchEvent(new Event('online')))
  const tapped = desk.waitForResponse(r => r.url().endsWith('/api/update') && r.request().method() === 'POST')
  await button(desk, 'Update ready').click()
  assert.equal((await tapped).status(), 200)
  for (const [i, p] of screens.entries()) {
    await expect(p.locator('script[type=module]')).toHaveAttribute('src', next, { timeout: 30000 })
    await atChat(p, i === 1 ? nova : atlas)
    await expect(field(p)).toHaveValue(saved[i])
    await positions[i](p)
    await expect(p.locator('#opening')).toHaveCount(0)
    await shot(p, ['desktop-updated', 'phone-updated', 'mac-updated'][i])
  }
  await expect(compact(desk)).toHaveAttribute('aria-pressed', 'true')
  console.log('ok one update, three independent places and drafts')

  await button(phone, 'Conversations').tap()
  await expect(row(phone, atlas)).toHaveAccessibleDescription(/Pinned/)
  await expect(row(phone, river)).toHaveAccessibleName('River, main bot')
  if ((await runtime.snapshot()).sharedReads) {
    for (const p of [desk, mac, phone]) await expect(row(p, river).locator('.dot')).toBeVisible()
    await shot(phone, 'phone-unread')
    await row(phone, river).tap()
    await atChat(phone, river)
    for (const p of [desk, mac]) {
      await expect(row(p, river).locator('.dot')).toHaveCount(0)
      await atChat(p, atlas)
    }
    await shot(desk, 'desktop-read')
    await button(phone, 'Conversations').tap()
    console.log('ok reading on phone cleared both desktop dots')
  } else console.log('shared read checks require the small-fixes patch')
  await row(phone, atlas).tap()
  await atChat(phone, atlas)
  await expect(field(phone)).toHaveValue('')
  await expect(log(phone)).toContainText('Start at sunrise at the pier.')
  await button(phone, 'Conversations').tap()
  await row(phone, nova).tap()
  await expect(field(phone)).toHaveValue(saved[1])
  await positions[1](phone)
  console.log('ok shared messages, star and pin without sharing unsent text')

  // A reply this device has not seen outranks the saved line. Opening the chat
  // marks it as read, so it must be in view and not somewhere below.
  if ((await runtime.snapshot()).sharedReads) {
    const visitor = await profile('desktop')
    // No other window has this chat open, so nothing else reads the reply.
    const reef = await bot('Reef', 'claude')
    for (let i = 1; i <= 14; i++) await ask(reef, 'How should we film scene ' + i + '?')
    let guest = await coldStart(visitor, '/n/' + reef.threadId)
    await readEarlier(guest, 4)
    await guest.waitForTimeout(300)
    await guest.close()
    await ask(reef, 'Which lens should we bring?')
    guest = await coldStart(visitor)
    await atChat(guest, reef)
    await settle(guest)
    await expect(log(guest).locator('article.mine').filter({ hasText: 'Which lens' })).toBeInViewport()
    assert(await log(guest).evaluate(el => el.scrollHeight - el.clientHeight - el.scrollTop <= 1), 'An unread reply was left out of sight')
    await expect.poll(async () => (await runtime.snapshot()).messages.filter(m => m.threadId === reef.threadId && m.unreadReceipt).length).toBe(0)
    // Once read, the saved line counts again.
    const again = await readEarlier(guest, 4)
    await guest.waitForTimeout(300)
    await guest.close()
    guest = await coldStart(visitor)
    await again(guest)
    await visitor.close()
    console.log('ok an unread reply comes before the saved line')
    // A message sent from any place further up is shown, near the end or so
    // far back that the end is not drawn.
    const delta = await bot('Delta', 'claude')
    for (let i = 1; i <= 60; i++) await ask(delta, 'How should we film scene ' + i + '?')
    let sent = 0
    for (const kind of ['desktop', 'phone']) {
      const sender = await profile(kind)
      let page = await coldStart(sender, '/n/' + delta.threadId)
      const post = async () => {
        const text = 'Sent message ' + ++sent
        await field(page).fill(text)
        await button(page, 'Send').click()
        const line = log(page).locator('article.mine').filter({ hasText: new RegExp(text + '(?!\\d)') })
        await expect(line).toBeInViewport({ ratio: 0.9 })
        await expect.poll(async () => (await runtime.snapshot()).messages.filter(m => m.text === 'The schedule is ready.' && m.threadId === delta.threadId).length).toBe(sent)
        await settle(page)
        await expect(line).toHaveCount(1)
        await expect(line).toBeInViewport({ ratio: 0.9 })
        assert(await log(page).evaluate(el => el.scrollHeight - el.clientHeight - el.scrollTop <= 1), 'The chat must follow a sent message')
      }
      const up = async by => {
        // Older messages may still be joining above, so wait until it holds.
        await expect.poll(async () => {
          await log(page).evaluate((el, by) => el.scrollBy(0, -by), by)
          await page.waitForTimeout(500)
          return log(page).evaluate(el => el.scrollHeight - el.clientHeight - el.scrollTop)
        }).toBeGreaterThan(300)
      }
      await up(900)
      await post()
      for (const far of [false, true]) {
        for (let i = 0; i < (far ? 12 : 1); i++) await up(far ? 1500 : 900)
        await page.close()
        page = await coldStart(sender)
        await atChat(page, delta)
        await settle(page)
        assert(await log(page).evaluate(el => el.scrollHeight - el.clientHeight - el.scrollTop > 300), 'The test must start further up')
        if (far) await expect(button(page, 'Later messages')).toHaveCount(1)
        await post()
      }
      await sender.close()
    }
    console.log('ok a sent message is always shown, on Mac and phone')
  }

  // A reminder set by hand also clears when another device opens it.
  for (const p of [desk, mac]) if (await row(p, river).locator('.dot').count()) {
    await row(p, river).click({ button: 'right' })
    await p.getByRole('menuitem', { name: 'Mark as read', exact: true }).click()
    await expect(row(p, river).locator('.dot')).toHaveCount(0)
  }
  await row(mac, river).click({ button: 'right' })
  await mac.getByRole('menuitem', { name: 'Mark as unread', exact: true }).click()
  await expect(row(desk, river).locator('.dot')).toBeVisible()
  await button(phone, 'Conversations').tap()
  await row(phone, river).tap()
  await atChat(phone, river)
  await expect(row(desk, river).locator('.dot')).toHaveCount(0)
  await button(phone, 'Conversations').tap()
  await row(phone, nova).tap()
  await atChat(phone, nova)
  // A chat marked unread while it is open stays marked when the app reopens,
  // until someone opens the chat.
  const marking = await profile('desktop')
  let marker = await coldStart(marking, '/n/' + atlas.threadId)
  await row(marker, atlas).click({ button: 'right' })
  await marker.getByRole('menuitem', { name: 'Mark as unread', exact: true }).click()
  await expect(row(desk, atlas).locator('.dot')).toBeVisible()
  await marker.reload()
  await atChat(marker, atlas)
  await marker.close()
  marker = await coldStart(marking)
  await atChat(marker, atlas)
  await marker.waitForTimeout(700)
  assert((await runtime.snapshot()).sharedReminders.includes(atlas.threadId), 'Reopening the app cleared the mark')
  await expect(row(desk, atlas).locator('.dot')).toBeVisible()
  await row(marker, river).click()
  await atChat(marker, river)
  await row(marker, atlas).click()
  await expect(row(desk, atlas).locator('.dot')).toHaveCount(0)
  await marking.close()
  console.log('ok Mark as unread outlasts a reopen')
  await runtime.action({ type: 'updateBot', botId: river.botId, name: 'Brooke', order: ['claude'] })
  for (const p of [desk, mac]) await expect(row(p, river)).toHaveAccessibleName('Brooke, main bot')
  await button(mac, 'Bot details').click()
  const details = p => p.getByRole('complementary', { name: 'Bot details' })
  await expect(details(mac)).toBeVisible()
  const library = p => details(p).getByRole('tab', { name: 'Library', exact: true })
  await library(mac).click()
  await expect(library(mac)).toHaveAttribute('aria-selected', 'true')
  await button(phone, 'Conversations').tap()
  await expect(row(phone, river)).toHaveAccessibleName('Brooke, main bot')
  await button(phone, 'You, settings').tap()
  await phone.getByRole('navigation', { name: 'Settings' }).locator('[data-tab="Appearance"]').tap()
  const appearance = p => p.getByRole('dialog').getByRole('heading', { name: 'Appearance', exact: true }).first()
  await expect(appearance(phone)).toBeVisible()
  for (const width of [320, 360, 375, 390, 430, 600, 699, 390]) {
    await phone.setViewportSize({ width, height: 844 })
    await settle(phone)
  }
  await mac.close()
  await phone.close()
  await ask(river, 'Is it ready?')
  mac = await coldStart(wrapper)
  phone = await coldStart(home)
  await expect(details(mac)).toBeVisible()
  await expect(library(mac)).toHaveAttribute('aria-selected', 'true')
  await expect(appearance(phone)).toBeVisible()
  await expect(appearance(mac)).toHaveCount(0)
  await expect(details(desk)).toHaveCount(0)
  await atChat(desk, atlas)
  await positions[0](desk)
  await shot(mac, 'mac-details')
  await shot(phone, 'phone-appearance')
  await shot(desk, 'desktop-independent')
  // A deliberate message link must outrank the remembered panel and chat.
  const message = (await runtime.snapshot()).messages.find(m => m.threadId === nova.threadId && m.text.includes('Bring two batteries'))
  await mac.close()
  mac = await coldStart(wrapper, '/n/' + nova.threadId + '#m-' + message.id)
  await expect(details(mac)).toHaveCount(0)
  await expect(log(mac).locator('[aria-current="location"]')).toContainText('Bring two batteries')
  await expect(appearance(phone)).toBeVisible()
  await atChat(desk, atlas)
  console.log('ok shared bot settings, independent panels and direct link priority')
  await phone.reload()
  await expect(appearance(phone)).toBeVisible()
  await button(phone, 'All settings').tap()
  await button(phone, 'Close').tap()
  await expect(row(phone, nova)).toBeInViewport()
  await phone.close()
  phone = await coldStart(home)
  await expect(row(phone, nova)).toBeInViewport()
  await expect(appearance(phone)).toHaveCount(0)
  await shot(phone, 'phone-list')
  await row(phone, nova).tap()
  await atChat(phone, nova)
  await positions[1](phone)
  await button(phone, 'Conversations').tap()
  // An older device may still have the original pin after another device
  // unpinned it. Import its other pins without undoing that later choice.
  await row(mac, atlas).click({ button: 'right' })
  await mac.getByRole('menuitem', { name: 'Unpin', exact: true }).click()
  await expect(row(phone, atlas)).not.toHaveAccessibleDescription(/Pinned/)
  const older = await profile('desktop')
  await older.addInitScript(([old, other]) => {
    if (location.protocol !== 'http:') return
    localStorage.setItem('rgos.roster.v1', JSON.stringify({ [old]: 'pinned', [other]: 'hidden-pinned' }))
    if (!localStorage.getItem('rhare.reminders-imported')) localStorage.setItem('rgos.roster-unread.v1', JSON.stringify([old, 'deleted-chat']))
  }, [atlas.threadId, nova.threadId])
  const imported = await coldStart(older)
  await expect(row(phone, nova)).toHaveAccessibleDescription(/Pinned/)
  await expect(row(imported, atlas)).not.toHaveAccessibleDescription(/Pinned/)
  await expect(row(imported, nova)).toHaveCount(0)
  // Two quick taps end as read. A mark made before the update travels too.
  await expect(row(phone, atlas)).toHaveAccessibleDescription(/Unread/)
  await expect(imported.getByText('Could not sync')).toHaveCount(0)
  for (let i = 0; i < 2; i++) await mac.keyboard.press('ControlOrMeta+Shift+u')
  await settle(mac)
  await expect(row(mac, nova)).not.toHaveAccessibleDescription(/Unread/)
  await atChat(desk, atlas)
  // A reader who scrolls up in the very moment older messages join stays there.
  const vega = await bot('Vega', 'claude')
  for (let i = 1; i <= 12; i++) await ask(vega, 'Scene ' + i + '. ' + 'A longer note about the light. '.repeat(20))
  for (const kind of ['desktop', 'phone']) for (const when of ['before', 'after']) {
    for (let i = 0; i < 3; i++) {
      // A fresh device each time, or the kept line would be where it opens.
      const quick = await profile(kind)
      await quick.addInitScript(when => {
        let drew = false
        const scroll = () => {
          const el = document.querySelector('.stream')
          if (window.scrolled || !el || el.scrollHeight - el.clientHeight < 300) return
          const edge = el.getBoundingClientRect().top + 200
          const row = [...el.querySelectorAll('.turn')].findLast(row => row.getBoundingClientRect().top < edge)
          const turns = el.querySelectorAll('.turn').length
          el.scrollBy(0, -200)
          window.scrolled = { row, top: row.getBoundingClientRect().top, turns }
        }
        // The list asks for older messages in a frame callback and draws them in
        // the next task. This gets in between, before any scroll is reported.
        const frame = window.requestAnimationFrame.bind(window)
        if (when === 'before') window.requestAnimationFrame = run => frame(time => {
          if (/current\(\)/.test(String(run))) {
            const next = new MessageChannel()
            next.port1.onmessage = scroll
            next.port2.postMessage(0)
          }
          run(time)
        })
        // Right after they are drawn, also before any scroll is reported.
        else new MutationObserver(changes => {
          if (drew && changes.some(({ addedNodes }) => [...addedNodes].some(node => node.matches?.('.turn') && node.nextElementSibling))) scroll()
          drew ||= !!document.querySelector('.stream .turn')
        }).observe(document, { childList: true, subtree: true })
      }, when)
      const p = await coldStart(quick, '/n/' + vega.threadId)
      await p.waitForFunction(() => window.scrolled)
      await p.waitForTimeout(500)
      const { moved, left, joined } = await p.evaluate(() => {
        const el = document.querySelector('.stream')
        return { joined: el.querySelectorAll('.turn').length > window.scrolled.turns, moved: window.scrolled.row.getBoundingClientRect().top - window.scrolled.top, left: el.scrollHeight - el.clientHeight - el.scrollTop }
      })
      assert(when === 'after' || joined, 'No older messages joined after the scroll')
      assert(Math.abs(moved) <= 2 && left > 100, kind + ', scroll ' + when + ' older messages join: moved ' + moved + ', ' + left + ' from the end')
      await quick.close()
    }
  }
  console.log('ok a quick scroll up while older messages join is kept')
  assert.deepEqual(errors, [])
  console.log('PASS phone Settings reload, list cold start, local hiding, stale pin import and shared unpin')
} finally {
  for (const turn of turns) turn.finish('Finished.')
  await browser?.close()
  server.closeAllConnections()
  server.close()
  runtime.close()
  rmSync(scratch, { recursive: true, force: true })
}
