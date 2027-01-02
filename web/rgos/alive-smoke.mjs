// A bot's character moves while the bot works, shows happy eyes until its answer
// is seen, and watches the mouse. One bot carries the star. Made-up bots and a
// loopback port. No model is asked.
//   RGOS_TEST_DIST=/built/app node web/rgos/alive-smoke.mjs
import { chromium, expect as strict } from '@playwright/test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createApp } from '../../rgos/server/http.mjs'
import { PROVIDERS } from '../../rgos/server/providers.mjs'
import { createRuntime } from '../../rgos/server/runtime.mjs'

const expect = strict.configure({ timeout: 8000 })
const errors = []
let browser

async function check(phone) {
  const size = phone ? 'phone' : 'mac'
  const listeners = new Set()
  const gates = new Map()
  const runtime = createRuntime({
    path: ':memory:',
    memoryOptions: { env: {} },
    availability: async () => Object.fromEntries(PROVIDERS.map((id) => [id, { ready: true }])),
    onChange: () => listeners.forEach((listener) => listener()),
    async runWithFallback([provider], text) {
      for (const [task, gate] of gates) if (text.includes(task)) await gate.promise
      return { provider, text: 'All done.' }
    },
  })
  // Also exercise two working messages from the same group run. Only the
  // extra fixture page below requests this snapshot.
  let secondReply = false
  const server = createApp({
    runtime: {
      ...runtime,
      async snapshot(since) {
        const state = await runtime.snapshot(since)
        if (!secondReply) return state
        const marker = state.messages.find((m) => m.botId === bots.Cedar.botId && m.status === 'working')
        if (!marker) return state
        const extra = { ...marker, id: crypto.randomUUID(), botId: bots.Comet.botId }
        return { ...state, messages: [...state.messages, extra] }
      },
    },
    push: { publicKey: null },
    subscribe: (listener) => (listeners.add(listener), () => listeners.delete(listener)),
    dist: process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url)),
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  const bots = {}
  // Sixteen bots, so a long list with several at work is part of the check.
  const names = ['Atlas', 'River', 'Harbor', 'Maple', 'Cedar', 'Comet', 'Delta', 'Ember', 'Fjord', 'Grove', 'Haven', 'Iris', 'Juno', 'Koala', 'Lotus', 'Mango']
  // Exercise an off-center face on every run, including the pinned row.
  for (const name of names) bots[name] = await runtime.action({
    type: 'createBot', name, order: PROVIDERS,
    ...(name === 'Atlas' && { appearance: { version: null, confirmed: true, icon: 'BotEgg', shape: 'Circle', color: '#14baa5' } }),
  })
  const group = await runtime.action({ type: 'createGroup', name: 'Crew', title: 'Crew', botIds: ['Maple', 'Cedar', 'Comet'].map((n) => bots[n].botId) })
  const send = (chat, text) => {
    gates.set(text, Promise.withResolvers())
    return runtime.action({ type: 'send', text, threadId: chat.threadId ?? chat.id, requestId: crypto.randomUUID() })
  }
  const options = {
    viewport: phone ? { width: 402, height: 874 } : { width: 1180, height: 860 },
    isMobile: phone, hasTouch: phone, colorScheme: 'dark', locale: 'en-US', serviceWorkers: 'block',
  }
  async function screen(reducedMotion = 'no-preference') {
    const context = await browser.newContext({ ...options, reducedMotion })
    await context.route('**/*', (route) => (new URL(route.request().url()).origin === origin ? route.continue() : route.abort()))
    await context.addInitScript((ids) => {
      if (localStorage.getItem('rgos.roster.v1')) return
      localStorage.setItem('rgos.roster.v1', JSON.stringify(Object.fromEntries(ids.map((id) => [id, 'pinned']))))
    }, [bots.Atlas.threadId, bots.River.threadId])
    const page = await context.newPage()
    page.on('pageerror', (error) => errors.push(error.message))
    return page
  }
  const list = async (page) => {
    if (phone) await page.getByRole('button', { name: 'Conversations', exact: true }).tap()
  }
  const open = async (page, chat) => {
    await page.goto(origin + '/n/' + chat.threadId)
    await list(page)
    await expect(row(page, 'Atlas')).toBeInViewport()
  }
  const row = (page, name) => page.locator('#roster-chat-' + (bots[name] ?? group).threadId)
  const art = (page, name) => row(page, name).locator('.bot-character-art')
  const moving = (locator) => locator.evaluate((el) => el.getAnimations().map((a) => a.animationName).filter(Boolean))
  const press = (target) => (phone ? target.tap() : target.click())
  const first = (page) => page.locator('.rail-list .chat-link:not(.rs-pins *)').first()

  const page = await screen()
  const picture = async (step) => {
    if (!process.env.RGOS_TEST_OUTPUT) return
    if (step === 'rest' || step === 'start') await page.waitForTimeout(550)
    const clip = { x: 0, y: 0, width: phone ? 402 : 240, height: phone ? 874 : 410 }
    await page.screenshot({ clip, path: join(process.env.RGOS_TEST_OUTPUT, size + '-' + step + '.png') })
  }
  await open(page, bots.Juno)

  // The star is on the first pinned bot until the owner chooses.
  const star = page.locator('.main-star')
  await expect(star).toHaveCount(1)
  await expect(row(page, 'Atlas').locator('.main-star')).toBeVisible()
  await expect(row(page, 'Atlas')).toHaveAccessibleName('Atlas, main bot')
  await expect(row(page, 'River')).toHaveAccessibleName('River')
  const corner = () => row(page, 'Atlas').evaluate((el) => {
    const star = el.querySelector('.main-star').getBoundingClientRect()
    const art = el.querySelector('.portrait').getBoundingClientRect()
    return { x: star.x + star.width / 2 - art.x - art.width / 2, y: star.y + star.height / 2 - art.y - art.height / 2, cut: star.right > innerWidth }
  })
  const at = await corner()
  assert(at.x > 5 && at.y > 5 && !at.cut, 'The star is at the lower right: ' + JSON.stringify(at))

  // It starts to work: its row goes to the top and its character moves.
  await expect(art(page, 'Harbor')).not.toHaveAttribute('data-state', /./)
  await picture('rest')
  await send(bots.Harbor, 'Review the draft')
  await expect(art(page, 'Harbor')).toHaveAttribute('data-state', 'working')
  await expect(first(page)).toHaveAttribute('id', 'roster-chat-' + bots.Harbor.threadId)
  await expect(row(page, 'Harbor').locator('[aria-label="Working"]')).toHaveCount(1)
  await expect(page.locator('.busy-dots, .rail-list .busy-ring')).toHaveCount(0)
  // The line under its name stays the last message. Only the character says it works.
  await expect(row(page, 'Harbor').locator('small')).toHaveText('Review the draft')
  await expect(page.locator('.rail-list')).not.toContainText('Working')
  await expect(art(page, 'Harbor')).toHaveCSS('opacity', '1')
  assert.deepEqual(await moving(art(page, 'Harbor')), ['alive-body'])
  // It leans both ways and its eyes look both ways, and stays near its place.
  const poses = await art(page, 'Harbor').evaluate((art) => {
    const home = art.parentElement.getBoundingClientRect()
    const face = art.querySelector('.bot-character-face')
    const body = art.getAnimations().find((a) => a.animationName)
    const look = face.getAnimations().find((a) => a.animationName)
    const seen = []
    for (let t = 0; t < 8400; t += 100) {
      body.currentTime = look.currentTime = 400 + t
      const turn = new DOMMatrix(getComputedStyle(art).transform)
      const box = art.getBoundingClientRect()
      seen.push({ turn: (Math.atan2(turn.b, turn.a) * 180) / Math.PI, eyes: new DOMMatrix(getComputedStyle(face).transform).e, off: Math.hypot(box.x + box.width / 2 - home.x - home.width / 2, box.y + box.height / 2 - home.y - home.height / 2) / home.width })
    }
    return { turn: [Math.min(...seen.map((s) => s.turn)), Math.max(...seen.map((s) => s.turn))], eyes: [Math.min(...seen.map((s) => s.eyes)), Math.max(...seen.map((s) => s.eyes))], off: Math.max(...seen.map((s) => s.off)) }
  })
  assert(poses.turn[0] < -10 && poses.turn[1] > 10, 'Leans both ways: ' + JSON.stringify(poses))
  assert(poses.eyes[1] - poses.eyes[0] > 5, 'Looks both ways: ' + JSON.stringify(poses))
  assert(poses.off < 0.25, 'Stays in its place: ' + JSON.stringify(poses))

  // In a group only the bot that works moves.
  await send(group, '@Cedar Plan the launch')
  const faces = row(page, 'Crew').locator('.bot-character-art')
  await expect(row(page, 'Crew').locator('.bot-character-art[data-state="working"]')).toHaveCount(1)
  await expect(faces).toHaveCount(3)
  await expect(faces.nth(1)).toHaveAttribute('data-state', 'working')

  // Three at work in a long list, and nothing else moves for no reason.
  await send(bots.River, 'Check the schedule')
  await expect(page.locator('.rail-list .bot-character-art[data-state="working"]')).toHaveCount(3)
  await picture('start')
  const pace = await page.evaluate(() => new Promise((done) => {
    const gaps = []
    let last
    const tick = (now) => {
      if (last) gaps.push(now - last)
      last = now
      if (gaps.length < 90) requestAnimationFrame(tick)
      else done({ slow: gaps.filter((gap) => gap > 50).length, middle: gaps.sort((a, b) => a - b)[45] })
    }
    requestAnimationFrame(tick)
  }))
  console.log(size, 'of 90 frames', pace)
  await picture('working')
  assert(pace.middle < 34 && pace.slow < 9, 'Smooth: ' + JSON.stringify(pace))

  secondReply = true
  const parallel = await screen()
  await open(parallel, bots.Juno)
  const crew = row(parallel, 'Crew').locator('.bot-character-art')
  await expect(crew.nth(0)).not.toHaveAttribute('data-state', 'working')
  await expect(crew.nth(1)).toHaveAttribute('data-state', 'working')
  await expect(crew.nth(2)).toHaveAttribute('data-state', 'working')
  await parallel.context().close()
  secondReply = false

  // The answer arrives in a chat that is not open: happy eyes and a blue dot.
  gates.get('Review the draft').resolve()
  await expect(art(page, 'Harbor')).toHaveAttribute('data-state', 'happy')
  await expect(row(page, 'Harbor').locator('.dot')).toBeVisible()
  await expect(row(page, 'Harbor').locator('[aria-label="Working"]')).toHaveCount(0)
  assert.match(await art(page, 'Harbor').locator('.bot-character-eyes path').getAttribute('d'), /^M\S+ \S+a/)
  await expect.poll(() => moving(art(page, 'Harbor'))).toEqual([])
  await picture('unread')
  await press(row(page, 'Harbor'))
  await expect(page.getByRole('textbox', { name: 'Message', exact: true })).toBeVisible()
  await expect(art(page, 'Harbor')).not.toHaveAttribute('data-state', /./)
  await expect(row(page, 'Harbor').locator('.dot')).toHaveCount(0)

  // The same character moves where the answer will appear.
  await send(bots.Harbor, 'task-again')
  const typing = page.locator('.stream .at-work .bot-character-art')
  await expect(typing).toHaveAttribute('data-state', 'working')
  assert.deepEqual(await moving(typing), ['alive-body'])
  // The first words are visible before a more specific step.
  const words = page.locator('.stream .task-words')
  await expect(words).toHaveText('Handling it')
  await expect(words).not.toContainText('Working')
  gates.forEach((gate) => gate.resolve())
  await expect(typing).toHaveCount(0)
  await list(page)
  await expect(page.locator('.rail-list .bot-character-art[data-state="working"]')).toHaveCount(0)

  // The eyes follow a mouse, only on the character it is over.
  const gaze = (target) => target.locator('.bot-character-gaze').evaluate((el) => {
    const [x = 0, y = 0] = getComputedStyle(el).translate.split(' ').map((v) => parseFloat(v) || 0)
    return { x, y }
  })
  if (!phone) {
    const eyes = async (target, place, x, y) => {
      const box = await place.boundingBox()
      await page.mouse.move(box.x + box.width * x, box.y + box.height * y, { steps: 3 })
      await expect(target).toHaveAttribute('data-look', '')
      await page.waitForTimeout(300)
      return gaze(target)
    }
    const within = ({ x, y }) => assert(Math.abs(x) <= 9 && Math.abs(y) <= 9, 'The eyes stay on the face')
    async function follows(target, place) {
      const [up, down, left, right] = [await eyes(target, place, 0.5, 0.06), await eyes(target, place, 0.5, 0.94), await eyes(target, place, 0.06, 0.5), await eyes(target, place, 0.94, 0.5)]
      // On a tilted face the eyes can look up without crossing the SVG's
      // zero line. Compare both directions with looking at the center.
      const center = await eyes(target, place, 0.5, 0.5)
      const seen = JSON.stringify({ up, down, left, right, center })
      assert(up.y < down.y - 3 && left.x < right.x - 3, seen)
      assert(up.y < center.y && down.y > center.y && left.x < center.x && right.x > center.x, seen)
      for (const spot of [up, down, left, right]) within(spot)
    }
    for (const name of ['Atlas', 'Mango']) {
      await follows(art(page, name), row(page, name).locator('.portrait'))
      await expect(page.locator('[data-look]')).toHaveCount(1)
    }
    // Anywhere on the row counts, and leaving it lets the eyes go back.
    await follows(art(page, 'Lotus'), row(page, 'Lotus').locator('.portrait'))
    const far = await eyes(art(page, 'Lotus'), row(page, 'Lotus'), 0.8, 0.5)
    assert(far.x > 0, JSON.stringify(far))
    await page.mouse.move(700, 500)
    await expect(page.locator('[data-look]')).toHaveCount(0)
    await expect.poll(() => gaze(art(page, 'Lotus'))).toEqual({ x: 0, y: 0 })
    // The top of the chat and the large character of an empty chat.
    await page.goto(origin + '/n/' + bots.Koala.threadId)
    const head = page.locator('.who-toggle .bot-character-art:visible')
    await follows(head, head)
    const large = page.locator('.intro .bot-character-art')
    await follows(large, large)
  } else {
    await row(page, 'Lotus').dispatchEvent('pointerover', { pointerType: 'touch' })
    await expect(page.locator('[data-look]')).toHaveCount(0)
  }

  // Another bot becomes the main one from its own menu, on every screen.
  if (phone) {
    await row(page, 'Lotus').scrollIntoViewIfNeeded()
    const box = await row(page, 'Lotus').boundingBox()
    const touch = await page.context().newCDPSession(page)
    const point = [{ x: box.x + 90, y: box.y + box.height / 2 }]
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: point })
    await expect(page.getByRole('menuitem', { name: 'Make main bot', exact: true })).toBeVisible()
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  } else await row(page, 'Lotus').click({ button: 'right' })
  await press(page.getByRole('menuitem', { name: 'Make main bot', exact: true }))
  await expect(row(page, 'Lotus').locator('.main-star')).toBeVisible()
  await expect(row(page, 'Lotus')).toHaveAccessibleName('Lotus, main bot')
  await expect(star).toHaveCount(1)
  assert.equal((await runtime.snapshot()).mainBot, bots.Lotus.botId)
  await open(page, bots.Koala)
  await expect(row(page, 'Lotus').locator('.main-star')).toBeVisible()
  await expect(star).toHaveCount(1)
  if (!phone) {
    await row(page, 'Lotus').click({ button: 'right' })
    await expect(page.getByRole('menuitem', { name: 'Pin', exact: true })).toBeVisible()
    await expect(page.getByRole('menuitem', { name: 'Make main bot' })).toHaveCount(0)
    await page.keyboard.press('Escape')
  }

  // Less motion: no sway, only slow eyes, on another device with the same star.
  const calm = await screen('reduce')
  await open(calm, bots.Juno)
  await expect(row(calm, 'Lotus').locator('.main-star')).toBeVisible()
  await send(bots.Grove, 'task-calm')
  await expect(art(calm, 'Grove')).toHaveAttribute('data-state', 'working')
  assert.deepEqual(await moving(art(calm, 'Grove')), [])
  assert.deepEqual(await moving(art(calm, 'Grove').locator('.bot-character-eyes')), ['alive-slow-blink'])
  await expect(row(calm, 'Grove').locator('[aria-label="Working"]')).toHaveCount(1)
  gates.forEach((gate) => gate.resolve())
  await expect(art(calm, 'Grove')).toHaveAttribute('data-state', 'happy')
  assert.deepEqual(await moving(art(calm, 'Grove')), [])

  await page.context().close()
  await calm.context().close()
  server.closeAllConnections()
  server.close()
  runtime.close()
  console.log('ok ' + size)
}
try {
  browser = await chromium.launch({ headless: true, channel: 'chrome' })
  await check(false)
  await check(true)
  assert.deepEqual(errors, [])
} finally {
  await browser?.close()
}
process.exit(0)
