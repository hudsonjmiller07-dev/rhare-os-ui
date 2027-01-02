// What a held finger opens on a phone, with real touches on a chat of 1,000
// made-up messages. No AI, account or upload leaves the machine.
//   RGOS_TEST_DIST=/path/to/branded/build node web/rgos/hold-smoke.mjs
// RGOS_TEST_OUTPUT=/folder keeps pictures.
import { chromium, expect as strict } from '@playwright/test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { createApp } from '../../rgos/server/http.mjs'
import { createRuntime } from '../../rgos/server/runtime.mjs'

const expect = strict.configure({ timeout: 10000 })
const dist = process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url))
const output = process.env.RGOS_TEST_OUTPUT
if (output) mkdirSync(output, { recursive: true })
const listeners = new Set()
const changed = () => listeners.forEach((fn) => fn())
const app = createRuntime({
  path: ':memory:', memoryOptions: { env: {} }, onChange: changed,
  availability: async () => ({ claude: { ready: true } }), runWithFallback: assert.fail,
})
const bots = {}
for (const name of ['Atlas', 'Birch', 'Cedar', 'Delta', 'Ember', 'Flint', 'Gale', 'Haven', 'Iris', 'Juniper', 'Kai', 'Lark', 'Maple', 'Nova', 'Opal', 'Pine', 'Quill', 'Reed'])
  bots[name] = await app.action({ type: 'createBot', name, order: ['claude'] })
const group = await app.action({ type: 'createGroup', title: 'Garden team', botIds: [bots.Atlas.botId, bots.Birch.botId] })
const { threadId, botId } = bots.Reed
const start = Date.now() - 4_000_000
const long = 'Here is the plan. ' + 'Water the beds, then turn the soil and label every row. '.repeat(9)
const run = (threadId, createdAt) => ({ id: randomUUID(), threadId, status: 'done', createdAt })
const row = (r, botId, text, extra) =>
  ({ id: randomUUID(), threadId: r.threadId, runId: r.id, createdAt: r.createdAt + (botId ? 1 : 0), botId, provider: botId ? 'claude' : null, text, status: 'done', ...extra })
const runs = [], messages = []
for (const [i, name] of Object.keys(bots).filter((name) => name !== 'Reed').entries()) {
  const r = run(bots[name].threadId, start + i * 1000)
  runs.push(r)
  messages.push(row(r, null, 'Please check the ' + name + ' list'), row(r, bots[name].botId, name + ' is done. ' + (i % 2 ? long : 'All rows are labelled.')))
}
for (let i = 0; i < 500; i++) {
  const r = run(threadId, start + 100_000 + i * 3000)
  runs.push(r)
  messages.push(row(r, null, 'Plan ' + i), row(r, botId, 'Reply ' + i + '. ' + (i % 3 ? 'Bring the red folder.' : '**Schedule**\n\n1. Arrive at noon.\n2. Meet by the gate.')))
}
const actions = []
const runtime = {
  ...app,
  async action(p) {
    actions.push(p)
    if (p.type === 'readReplies') {
      for (const m of messages) if (m.threadId === p.threadId && p.receipts.includes(m.unreadReceipt)) delete m.unreadReceipt
      changed()
      return { type: 'readReplies' }
    }
    if (p.type !== 'react') return app.action(p)
    const m = messages.find((m) => m.id === p.messageId)
    m.reactions = (m.reactions ?? []).filter((r) => r.botId || r.emoji !== p.emoji)
    if (p.active) m.reactions.push({ botId: null, emoji: p.emoji })
    changed()
    return {}
  },
  async snapshot() {
    return { ...(await app.snapshot()), runs, messages }
  },
}
const server = createApp({
  runtime, dist, push: { publicKey: null },
  subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn) },
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
const failures = []
let browser

async function visit(options) {
  const context = await browser.newContext({ colorScheme: 'dark', serviceWorkers: 'block', ...options })
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin })
  const page = await context.newPage()
  page.setDefaultTimeout(10000)
  page.on('pageerror', (e) => failures.push(e.message))
  await page.goto(origin + '/n/' + threadId)
  await expect(page.getByRole('textbox', { name: 'Message', exact: true })).toBeVisible()
  const cdp = await context.newCDPSession(page)
  const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: x === undefined ? [] : [{ x, y }] })
  const middle = async (target) => {
    const box = await target.boundingBox()
    assert(box, 'Expected something on screen')
    return [box.x + Math.min(60, box.width / 2), box.y + box.height / 2]
  }
  const still = () =>
    page.evaluate(async () => {
      const running = () => document.getAnimations().filter((a) => a.playState === 'running' && a.effect?.getTiming().iterations !== Infinity)
      for (let i = 0; i < 40 && running().length; i++) await new Promise((done) => setTimeout(done, 25))
    })
  const names = async (root) =>
    root.evaluate((el) => [...el.querySelectorAll('[role="menuitem"],[role="separator"]')].map((i) => (i.getAttribute('role') === 'separator' ? '|' : i.getAttribute('aria-label') ?? i.textContent.trim())))
  const list = page.getByRole('navigation', { name: 'Chat list' })
  const t = {
    context, page, cdp, touch, middle, still, names, list,
    hold: page.locator('.hold'),
    main: page.locator('.hold-main'),
    under: page.locator('.hold-under'),
    chat: (name) => list.getByRole('button', { name, exact: true }),
    item: (name) => page.locator('.hold').getByRole('menuitem', { name, exact: true }).last(),
    // The finger stays down until the menu is there, then lifts.
    async press(target, lift = true) {
      await target.scrollIntoViewIfNeeded()
      const at = await middle(target)
      await touch('touchStart', ...at)
      await expect(t.hold).toHaveCount(1)
      await still()
      if (lift) {
        await touch('touchEnd')
        await page.waitForTimeout(380)
        await expect(t.hold, 'Lifting the finger keeps it open').toHaveCount(1)
      }
      return at
    },
    async gone() {
      await expect(t.hold).toHaveCount(0)
      await still()
    },
    async open() {
      const conversations = page.getByRole('main').getByRole('button', { name: 'Conversations', exact: true })
      if (!(await page.getByRole('main').evaluate((el) => el.inert))) await conversations.tap()
      await expect.poll(() => page.getByRole('main').evaluate((el) => el.inert)).toBe(true)
      await still()
    },
    shot: async (name) => output && page.screenshot({ path: join(output, 'hold-' + name + '.png') }),
  }
  return t
}
// The time between drawn frames while something opens, moves or closes.
async function frames(page, act) {
  await page.evaluate(() => {
    const times = (window.frameTimes = [])
    let last = performance.now()
    const tick = (now) => {
      times.push(now - last)
      last = now
      window.frameTimer = requestAnimationFrame(tick)
    }
    window.frameTimer = requestAnimationFrame(tick)
  })
  await act()
  const times = await page.evaluate(() => (cancelAnimationFrame(window.frameTimer), window.frameTimes.slice(1)))
  times.sort((a, b) => a - b)
  return { frames: times.length, middle: +times[times.length >> 1].toFixed(1), slow: times.filter((ms) => ms > 25).length, worst: +times.at(-1).toFixed(1) }
}
const steps = []
const step = (name, run) => steps.push([name, run])

step('hold a chat: order, dismissal and list place', async (t) => {
  const { page } = t
  await t.open()
  await t.list.evaluate((el) => (el.scrollTop = 150))
  const place = () => t.list.evaluate((el) => [el.scrollTop, el.scrollHeight])
  const before = await place()
  const target = t.chat('Haven')
  const box = await target.boundingBox()
  await t.press(target)
  await expect(page.getByRole('menu', { name: 'Chat options for Haven' })).toBeVisible()
  assert.deepEqual(await t.names(t.main), ['Mark unread', 'Pin', 'Make main bot', 'New section', 'Share as template…', 'Rename', 'Hide', 'More'])
  await expect(page.locator('.hold-card')).toContainText('Haven is done.')
  // Card and menu sit together, inside the screen and clear of each other.
  const [card, menu] = [await page.locator('.hold-card').boundingBox(), await t.main.boundingBox()]
  assert(card.y >= 0 && menu.y + menu.height <= 874 - 12, 'It fits the screen')
  assert(Math.abs(menu.y - card.y - card.height - 16) < 1 && Math.abs(card.x - 16) < 1 && Math.abs(menu.x - 16) < 1)
  assert.deepEqual([Math.round(card.width), Math.round(menu.width), Math.round(menu.height)], [321, 250, 356])
  await t.shot('chat')
  await t.item('More').tap()
  await t.still()
  assert.deepEqual(await t.names(t.under), ['More', '|', 'Copy ID', 'Delete'])
  await expect(t.item('More')).toHaveAttribute('aria-expanded', 'true')
  const under = await t.under.boundingBox()
  assert(under.y + under.height <= 874 - 12, 'The rest fits too')
  await t.shot('chat-more')
  // Escape folds it, then closes. The focus goes back to the chat.
  await page.keyboard.press('Escape')
  await expect(t.under).toHaveCount(0)
  await expect(t.hold).toHaveCount(1)
  await page.keyboard.press('Escape')
  await t.gone()
  await expect(target).toBeFocused()
  assert.deepEqual(await place(), before, 'The list stays where it was')
  assert.deepEqual(await target.boundingBox(), box)
  assert.equal(await target.evaluate((el) => getComputedStyle(el.parentElement).opacity), '1')
  // A tap beside it, and Back.
  await t.press(target)
  await page.touchscreen.tap(385, 30)
  await t.gone()
  await t.press(target)
  await page.goBack()
  await t.gone()
  assert.equal(await page.getByRole('main').evaluate((el) => el.inert), true, 'The list is still open')
  assert.deepEqual(await place(), before)
})
step('scrolling and swiping never open it, and it never moves the list or the drawer', async (t) => {
  const { page, touch } = t
  const [x, y] = await t.middle(t.chat('Haven'))
  await touch('touchStart', x, y)
  for (let i = 1; i <= 6; i++) await touch('touchMove', x, y - i * 8)
  await page.waitForTimeout(700)
  await touch('touchEnd')
  await expect(t.hold).toHaveCount(0)
  const before = await t.list.evaluate((el) => el.scrollTop)
  // Once open, the same finger slides over the choices instead.
  const at = await t.press(t.chat('Haven'), false)
  for (let i = 1; i <= 8; i++) await touch('touchMove', at[0] - i * 6, at[1] - i * 12)
  assert.equal(await page.getByRole('main').evaluate((el) => el.inert), true)
  assert.equal(await t.list.evaluate((el) => el.scrollTop), before)
  assert.equal(await page.evaluate(() => getSelection().toString()), '')
  await touch('touchMove', 385, 30)
  await touch('touchEnd')
  await expect(t.hold, 'Lifting beside the choices leaves it open').toHaveCount(1)
  await page.keyboard.press('Escape')
  await t.gone()
  // Lifting on a choice takes it.
  const from = await t.press(t.chat('Haven'), false)
  const [px, py] = await t.middle(t.item('Pin'))
  await touch('touchMove', (from[0] + px) / 2, (from[1] + py) / 2)
  await touch('touchMove', px, py)
  await expect(t.item('Pin')).toHaveAttribute('data-over', '')
  await touch('touchEnd')
  await t.gone()
  await expect(t.chat('Haven, main bot')).toHaveAccessibleDescription(/Pinned/)
})
step('every choice for a chat', async (t) => {
  const { page } = t
  const choose = async (chat, ...items) => {
    await t.press(t.chat(chat))
    for (const name of items) {
      await t.item(name).tap()
      await t.still()
    }
  }
  await choose('Haven, main bot', 'Unpin')
  await t.gone()
  await expect(t.chat('Haven')).not.toHaveAccessibleDescription(/Pinned/)
  await choose('Haven', 'Mark unread')
  await t.gone()
  await expect(t.chat('Haven')).toHaveAccessibleDescription(/Unread/)
  await choose('Haven', 'Mark read')
  await t.gone()
  await expect(t.chat('Haven')).not.toHaveAccessibleDescription(/Unread/)
  // A reply that came by itself is marked read here too.
  const fresh = run(bots.Iris.threadId, Date.now())
  runs.push(fresh)
  messages.push(row(fresh, null, 'And today?'), row(fresh, bots.Iris.botId, 'Today is clear.', { unreadReceipt: 'a'.repeat(32) }))
  changed()
  await expect(t.chat('Iris')).toHaveAccessibleDescription(/Unread/)
  await choose('Iris', 'Mark read')
  await t.gone()
  await expect(t.chat('Iris')).not.toHaveAccessibleDescription(/Unread/)
  await choose('Haven', 'More', 'Copy ID')
  await t.gone()
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), bots.Haven.threadId)
  await choose('Haven', 'New section')
  const section = page.getByRole('dialog', { name: 'New section' })
  await section.getByRole('textbox', { name: 'Section name' }).fill('Beds')
  await section.getByRole('button', { name: /^(Create|Save|Add)/ }).click()
  await expect(section).toHaveCount(0)
  const beds = t.list.getByRole('group', { name: 'Beds' })
  await expect(beds.getByRole('button', { name: 'Haven', exact: true })).toBeVisible()
  // With a section there, the choice unfolds in place.
  await t.press(t.chat('Iris'))
  assert.deepEqual((await t.names(t.main)).slice(1, 5), ['Pin', 'Make main bot', 'Move to', 'Share as template…'])
  await t.item('Move to').tap()
  await t.still()
  await t.shot('move')
  await expect(t.under.getByRole('menuitemcheckbox', { name: 'Beds' })).toHaveAttribute('aria-checked', 'false')
  await t.under.getByRole('menuitemcheckbox', { name: 'Beds' }).tap()
  await t.gone()
  await expect(beds.getByRole('button', { name: 'Iris', exact: true })).toBeVisible()
  await choose('Iris', 'Move to', 'No section')
  await t.gone()
  await expect(beds.getByRole('button', { name: 'Iris', exact: true })).toHaveCount(0)
  await choose('Iris', 'Rename')
  const rename = page.getByRole('dialog', { name: 'Rename' })
  await expect(rename.getByRole('textbox', { name: 'Name' })).toHaveValue('Iris')
  await t.shot('rename')
  await rename.getByRole('textbox', { name: 'Name' }).fill('Iris Two')
  await rename.getByRole('button', { name: 'Save' }).tap()
  await expect(rename).toHaveCount(0)
  await expect(t.chat('Iris Two')).toBeVisible()
  assert((await app.snapshot()).bots.some((b) => b.name === 'Iris Two' && b.order[0] === 'claude'))
  await choose('Iris Two', 'Share as template…')
  const share = page.getByRole('dialog', { name: 'Share as template' })
  await expect(share).toContainText('Iris Two')
  await t.shot('share')
  await share.getByRole('button', { name: 'Close', exact: true }).tap()
  await expect(share).toHaveCount(0)
  await choose('Iris Two', 'More', 'Delete')
  await page.getByRole('dialog', { name: 'Delete Iris Two?' }).getByRole('button', { name: 'Cancel' }).tap()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  // A quick tap while it still closes is not lost.
  await t.press(t.chat('Iris Two'))
  await t.item('Hide').tap()
  await page.locator('#roster-hidden').tap()
  await expect(page.locator('#roster-hidden')).toHaveAttribute('aria-expanded', 'true')
  await t.gone()
  await t.press(t.chat('Iris Two'))
  assert((await t.names(t.main)).includes('Unhide') && !(await t.names(t.main)).includes('Hide'))
  await t.item('Unhide').tap()
  await t.gone()
  await expect(t.chat('Iris Two')).toBeVisible()
  // A group cannot be shared or deleted, and can be renamed.
  await t.press(t.chat('Garden team'))
  assert.deepEqual(await t.names(t.main), ['Mark unread', 'Pin', 'Move to', 'Rename', 'Hide', 'More'])
  await t.shot('group')
  await t.item('More').tap()
  await t.still()
  assert.deepEqual(await t.names(t.under), ['More', '|', 'Copy ID'])
  await page.locator('.hold-main').tap({ position: { x: 120, y: 30 } })
  await expect(t.under, 'A tap on the menu behind folds it').toHaveCount(0)
  await t.item('Rename').tap()
  await rename.getByRole('textbox', { name: 'Name' }).fill('Garden crew')
  await rename.getByRole('button', { name: 'Save' }).tap()
  await expect(t.chat('Garden crew')).toBeVisible()
  assert.equal((await app.snapshot()).threads.find((x) => x.id === group.threadId).title, 'Garden crew')
})
step('hold a message: order, reactions, place and the full list', async (t) => {
  const { page } = t
  await page.touchscreen.tap(385, 400)
  await expect.poll(() => page.getByRole('main').evaluate((el) => el.inert)).toBe(false)
  await t.still()
  const stream = page.locator('.stream')
  const place = () => stream.evaluate((el) => [el.scrollTop, el.scrollHeight])
  // Older messages join first. Then read a little further up, with a finger.
  const settled = async () => {
    for (let last = '', same = 0; same < 4; ) {
      const now = String(await place())
      same = now === last ? same + 1 : 0
      last = now
      await page.waitForTimeout(150)
    }
  }
  await settled()
  await t.touch('touchStart', 200, 300)
  for (let i = 1; i <= 15; i++) await t.touch('touchMove', 200, 300 + i * 18)
  await page.waitForTimeout(200)
  await t.touch('touchEnd')
  await settled()
  const before = await place()
  const theirs = page.locator('article.theirs .bubble').filter({ hasText: 'Reply 495.' })
  const rect = await theirs.boundingBox()
  await t.press(theirs)
  await expect(page.getByRole('menu', { name: 'Message options' })).toBeVisible()
  const order = ['Reply', 'Mark as unread', '|', 'Copy', 'Select text', 'Read aloud', 'Copy request ID', '|', 'More']
  assert.deepEqual(await t.names(t.main), order)
  assert.deepEqual(
    await page.locator('.hold-pill > button').evaluateAll((all) => all.map((b) => b.getAttribute('aria-label'))),
    ['React 👍', 'React 👎', 'React ❤️', 'React 😂', 'React 🎉', 'React 😮', 'More reactions'],
  )
  const [pill, copy, menu] = [await page.locator('.hold-pill').boundingBox(), await page.locator('.hold-bubble').boundingBox(), await t.main.boundingBox()]
  assert(Math.abs(copy.y - pill.y - pill.height - 12) < 1 && Math.abs(menu.y - copy.y - copy.height - 12) < 1)
  assert(Math.abs(copy.width - rect.width) < 1 && Math.abs(copy.height - rect.height) < 1, 'The copy is as large as the message')
  assert.deepEqual([Math.round(pill.height), Math.round(menu.width), Math.round(menu.height)], [56, 238, 370])
  await t.shot('message')
  // The same letters in the same place, so nothing jumps under the finger.
  const looks = await page.evaluate(() => {
    const look = (el) => { const s = getComputedStyle(el); return [s.fontSize, s.lineHeight, s.color, s.letterSpacing, s.fontWeight].join() }
    const copy = document.querySelector('.hold-copy')
    const own = [...document.querySelectorAll('main article.theirs .bubble')].findLast((el) => el.textContent === copy.textContent)
    const texts = (el) => [...el.querySelectorAll('p, li, strong')].map(look)
    return [texts(copy), texts(own)]
  })
  assert.deepEqual(looks[0], looks[1])
  await page.locator('.hold').getByRole('menuitemcheckbox', { name: 'React ❤️' }).tap()
  await t.gone()
  await expect(theirs.locator('.rx-strip')).toContainText('❤️')
  assert.deepEqual([actions.at(-1).type, actions.at(-1).emoji, actions.at(-1).active], ['react', '❤️', true])
  await t.press(theirs)
  await expect(page.locator('.hold').getByRole('menuitemcheckbox', { name: 'React ❤️' })).toHaveAttribute('aria-checked', 'true')
  await page.locator('.hold').getByRole('menuitemcheckbox', { name: 'React ❤️' }).tap()
  await t.gone()
  await expect(theirs.locator('.rx-strip')).toHaveCount(0)
  await t.press(theirs)
  await page.locator('.hold').getByRole('menuitem', { name: 'More reactions' }).tap()
  await expect(page.getByRole('dialog', { name: 'React to message' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await t.gone()
  // Everything else Rhare can do unfolds from More, without the ones above it.
  await t.press(theirs)
  await t.item('More').tap()
  await expect(t.under.getByRole('menuitem', { name: 'Copy private message link' })).toBeVisible()
  await t.still()
  await t.shot('message-more')
  const all = await t.names(t.under)
  for (const name of ['Quote a passage', 'Copy private message link', 'Open in canvas', 'Task activity', 'Try another answer', 'Exclude exchange from recall'])
    assert(all.includes(name), name + ' is missing in ' + all)
  for (const name of ['Reply', 'React', 'Copy message', 'Read aloud']) assert(!all.includes(name), name + ' is there twice')
  const under = await t.under.boundingBox()
  assert(under.y >= 0 && under.y + under.height <= 874, 'The full list fits: ' + JSON.stringify(under))
  await page.keyboard.press('Escape')
  await expect(t.under).toHaveCount(0)
  await expect(t.hold).toHaveCount(1)
  await page.keyboard.press('Escape')
  await t.gone()
  await t.press(theirs)
  await t.item('More').tap()
  await t.under.getByRole('menuitem', { name: 'Quote a passage' }).tap()
  await expect(page.getByRole('dialog')).toBeVisible()
  await t.gone()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  // A tap beside it.
  await t.press(theirs)
  await page.touchscreen.tap(385, 850)
  await t.gone()
  assert.deepEqual(await place(), before, 'The chat stays where it was')
  assert.deepEqual(await theirs.boundingBox(), rect)
  assert.equal(await theirs.evaluate((el) => el.style.opacity), '')
})
step('copy, select, unread and reply', async (t) => {
  const { page, touch } = t
  const theirs = page.locator('article.theirs .bubble').filter({ hasText: 'Schedule' }).last()
  const mine = page.locator('article.mine .bubble').last()
  const read = () => page.evaluate(() => navigator.clipboard.readText())
  await t.press(theirs)
  await t.item('Copy').tap()
  await t.gone()
  assert.match(await read(), /^Reply \d+\. \*\*Schedule/)
  await t.press(theirs)
  await t.item('Copy request ID').tap()
  await t.gone()
  assert(runs.map((r) => r.id).includes(await read()))
  await t.press(theirs)
  await t.item('Select text').tap()
  const text = page.getByRole('dialog', { name: 'Select text' })
  await expect(text).toContainText('Arrive at noon.')
  assert.equal(await text.locator('.hold-text').evaluate((el) => getComputedStyle(el).userSelect), 'text')
  await t.shot('select')
  await page.keyboard.press('Escape')
  await expect(text).toHaveCount(0)
  // Your own message sits at the right and is never read aloud.
  await t.press(mine)
  assert.deepEqual(await t.names(t.main), ['Reply', 'Mark as unread', '|', 'Copy', 'Select text', 'Copy request ID', '|', 'More'])
  const menu = await t.main.boundingBox()
  assert(Math.abs(menu.x + menu.width - 386) < 1, 'It lines up with your message')
  await t.shot('mine')
  await t.item('Mark as unread').tap()
  await t.gone()
  await t.open()
  await expect(t.chat('Reed')).toHaveAccessibleDescription(/Unread/)
  await t.chat('Reed').tap()
  await expect.poll(() => page.getByRole('main').evaluate((el) => el.inert)).toBe(false)
  await t.still()
  // The message box has the focus before the touch ends, or iOS shows no keyboard.
  const field = page.getByRole('textbox', { name: 'Message', exact: true })
  await page.evaluate(() => {
    window.focusedIn = ''
    let touching = false
    window.addEventListener('touchend', () => {
      touching = true
      // After every listener for this touch, and before any timer.
      queueMicrotask(() => setTimeout(() => {}))
    }, true)
    window.addEventListener('touchend', () => (touching = false))
    document.addEventListener('focusin', (e) => { if (e.target.matches('textarea')) window.focusedIn = touching ? 'touch' : 'later' })
  })
  await t.press(theirs)
  const at = await t.middle(t.item('Reply'))
  await touch('touchStart', ...at)
  await touch('touchEnd')
  await expect(field).toBeFocused()
  assert.equal(await page.evaluate(() => window.focusedIn), 'touch')
  await t.gone()
  await expect(field).toBeFocused()
  await expect(page.locator('.send-area')).toContainText(/Reply \d+\./)
  await t.shot('reply')
  // So does sliding onto Reply with the finger that opened it.
  await page.evaluate(() => { document.activeElement.blur(); window.focusedIn = '' })
  await t.press(theirs, false)
  const to = await t.middle(t.item('Reply'))
  await touch('touchMove', to[0] + 40, to[1] + 30)
  await touch('touchMove', ...to)
  await touch('touchEnd')
  await expect(field).toBeFocused()
  assert.equal(await page.evaluate(() => window.focusedIn), 'touch')
  await t.gone()
})
step('keys and names for a screen reader', async (t) => {
  const { page } = t
  await t.open()
  const target = t.chat('Haven')
  await target.focus()
  await page.keyboard.press('Shift+F10')
  await expect(t.item('Mark unread')).toBeFocused()
  await page.keyboard.press('ArrowUp')
  await expect(t.item('More')).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(t.item('Mark unread'), 'Tab stays inside').toBeFocused()
  await page.keyboard.press('End')
  await page.keyboard.press('ArrowRight')
  await expect(t.item('More')).toHaveAttribute('aria-expanded', 'true')
  await page.keyboard.press('ArrowLeft')
  await expect(t.item('More')).toHaveAttribute('aria-expanded', 'false')
  await expect(t.item('More')).toBeFocused()
  await page.keyboard.press('Escape')
  await t.gone()
  await expect(target).toBeFocused()
})
step('it stays smooth', async (t) => {
  const { page, touch } = t
  const results = {}
  const measure = async (name, target) => {
    await target.scrollIntoViewIfNeeded()
    const at = await t.middle(target)
    await page.waitForTimeout(500)
    await touch('touchStart', ...at)
    results[name + ' opens'] = await frames(page, async () => {
      await expect(t.hold).toHaveCount(1)
      await page.waitForTimeout(350)
    })
    await touch('touchEnd')
    await page.waitForTimeout(380)
    results[name + ' unfolds'] = await frames(page, async () => {
      await t.item('More').tap()
      await page.waitForTimeout(400)
    })
    results[name + ' closes'] = await frames(page, async () => {
      await page.touchscreen.tap(385, 30)
      await page.waitForTimeout(350)
    })
    await t.gone()
  }
  await t.open()
  await measure('chat', t.chat('Haven'))
  await page.touchscreen.tap(385, 400)
  await expect.poll(() => page.getByRole('main').evaluate((el) => el.inert)).toBe(false)
  await t.still()
  await measure('message', page.locator('article.theirs .bubble').last())
  console.log('frames', JSON.stringify(results))
  // Other work shares this computer, so only a steady problem counts.
  for (const [name, { middle, slow, frames }] of Object.entries(results))
    assert(middle < 17.5 && slow <= Math.max(3, frames / 6), name + ' is not smooth: ' + JSON.stringify(results[name]))
})

try {
  browser = await chromium.launch({ channel: 'chrome' })
  const phone = { viewport: { width: 402, height: 874 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }
  const t = await visit(phone)
  for (const [name, run] of steps) {
    try {
      await run(t)
      console.log('ok', name)
    } catch (error) {
      if (output) await t.page.screenshot({ path: join(output, 'hold-failure.png') })
      error.message = name + ': ' + error.message
      throw error
    }
  }
  await t.context.close()
  // Without motion everything still opens and closes, and only fades.
  const calm = await visit({ ...phone, reducedMotion: 'reduce', colorScheme: 'light', viewport: { width: 375, height: 667 } })
  const last = calm.page.locator('article.theirs .bubble').last()
  await last.scrollIntoViewIfNeeded()
  await calm.touch('touchStart', ...(await calm.middle(last)))
  await expect(calm.hold).toHaveCount(1)
  const moving = await calm.page.evaluate(() =>
    document.getAnimations().filter((a) => a.effect?.target?.closest?.('.hold') && a.effect.getKeyframes().some((k) => k.transform && k.transform !== 'none')).length)
  assert.equal(moving, 0, 'Nothing moves')
  await calm.touch('touchEnd')
  await calm.page.waitForTimeout(400)
  await calm.shot('small-light')
  const box = await calm.main.boundingBox()
  assert(box.y >= 0 && box.y + box.height <= 667, 'It fits a small phone')
  await calm.page.touchscreen.tap(365, 660)
  await calm.gone()
  await calm.context.close()
  // A Mac keeps its own menus.
  const mac = await visit({ viewport: { width: 1200, height: 800 } })
  await mac.chat('Haven').click({ button: 'right' })
  await expect(mac.page.getByRole('menuitem', { name: 'Pin' })).toBeVisible()
  await expect(mac.hold).toHaveCount(0)
  await mac.page.keyboard.press('Escape')
  await mac.page.locator('article.theirs .bubble').last().click({ button: 'right' })
  await expect(mac.page.getByRole('menuitem', { name: 'Reply' })).toBeVisible()
  await expect(mac.hold).toHaveCount(0)
  await mac.context.close()
  assert.deepEqual(failures, [])
  console.log('Holding a chat and a message work on a phone.')
} finally {
  await browser?.close()
  server.closeAllConnections()
  server.close()
  app.close?.()
}
