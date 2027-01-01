// Disposable chats, files and timers. All providers and computer settings are synthetic.
import { chromium, expect, webkit } from '@playwright/test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createApp } from '../../rgos/server/http.mjs'
import { createRuntime } from '../../rgos/server/runtime.mjs'
import { createAttachments } from '../../rgos/server/attachments.mjs'
import { PROVIDERS } from '../../rgos/server/providers.mjs'

const wk = process.env.RGOS_WEBKIT === '1'
const directory = mkdtempSync(join(tmpdir(), 'rgos-details-'))
const storage = { status: () => ({ state: 'ok', freeBytes: 10 * 1024 ** 3 }) }
const attachments = createAttachments({ directory, storage })
const events = new Set()
const finish = Promise.withResolvers()
const held = 'Check the music cue for the opening shot'
const working = 'Prepare two alternate endings'
const question = 'Give me the strongest opening for the launch film.'
const answer = 'Open on the empty soundstage. Hold for one beat, then cut to the team building the first set.'
const notes = 'Use the shot list and mark every unresolved edit.'
const runtime = createRuntime({
  path: ':memory:',
  memoryOptions: { env: {} },
  attachments,
  routineOptions: { now: () => Date.parse('2027-04-01T08:00:00Z') },
  availability: async () => Object.fromEntries(PROVIDERS.map((id) => [id, { ready: true }])),
  onChange: () => events.forEach((fn) => fn()),
  runWithFallback: async ([provider], prompt) => {
    const task = prompt.split('Current task: ').at(-1)
    if (task === held) throw Object.assign(Error(), { code: 'unavailable' })
    if (task === working) await finish.promise
    return { provider, text: task === question ? answer : 'The review is ready.', attempts: [] }
  },
})
const server = createApp({
  runtime,
  attachments,
  push: { publicKey: null },
  computer: () => ({configured:true,host:'Hetzner',name:'Test',memory:1000,available:500,cores:1,os:'Linux',uptime:60}),
  subscriptions: {
    status: () => ({
      canLaunch: false,
      providers: PROVIDERS.map((id) => ({ id, client: id, installed: false })),
    }),
  },
  subscribe(fn) {
    events.add(fn)
    return () => events.delete(fn)
  },
  dist: process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url)),
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
const desktop = { width: 1440, height: 960 }
const narrow = { width: 320, height: 620 }
const phone = { width: 390, height: 844 }
let browser, page
try {
  const bot = (name, roleTitle, icon, color) =>
    runtime.action({
      type: 'createBot',
      name,
      roleTitle,
      instructions: notes,
      order: ['chatgpt', 'claude'],
      appearance: { icon, color, shape: 'Circle', version: null, confirmed: true },
    })
  const alice = await bot('Atlas', 'Creative director', 'Orbit', '#3064d8')
  const nova = await bot('Nova', 'Film editor', 'Nova', '#763ded')
  const iris = await bot('Iris', 'Visual designer', 'Bloom', '#b82261')
  const group = await runtime.action({
    type: 'createGroup',
    title: 'Launch film',
    botIds: [alice.botId, nova.botId, iris.botId],
  })
  let long
  const schedule = 'Morning production brief'
  await runtime.action({
    type: 'saveRoutine',
    threadId: alice.threadId,
    title: schedule,
    prompt: 'Check the production calendar.',
    frequency: 'weekdays',
    time: '10:00',
    timezone: 'UTC',
    models: ['chatgpt', 'claude'],
    confirmed: true,
    requestId: crypto.randomUUID(),
  })
  const { csrf } = await (await fetch(origin + '/api/state')).json()
  async function upload(name) {
    const result = await fetch(origin + '/api/attachments', {
      method: 'POST',
      body: 'A private test document',
      headers: {
        Origin: origin,
        'Content-Type': 'application/octet-stream',
        'X-CSRF-Token': csrf,
        'X-RGOS-Name': encodeURIComponent(name),
      },
    })
    assert.equal(result.status, 201)
    return (await result.json()).id
  }
  async function send(who, text, status = 'done', attachmentIds = []) {
    const { runId } = await runtime.action({
      type: 'send',
      threadId: who.threadId,
      requestId: crypto.randomUUID(),
      text,
      attachmentIds,
    })
    if (runId)
      await expect
        .poll(async () => (await runtime.snapshot()).runs.find((item) => item.id === runId)?.status)
        .toBe(status)
    return runId
  }
  await send(nova, 'Private instructions from another chat')
  await send(nova, '', 'done', [await upload('Scene timings.txt')])
  await send(alice, '', 'done', [await upload('Storyboard.md'), await upload('Production plan.txt')])
  await send(alice, question)
  await send(alice, held, 'paused')
  await send(alice, working, 'working')
  const baseline = (await runtime.snapshot()).runs.length
  browser = wk ? await webkit.launch({ headless: true }) : await chromium.launch({ headless: true })
  for (const mobile of [false, true]) {
    page = await browser.newPage({
      viewport: mobile ? phone : desktop,
      isMobile: mobile,
      hasTouch: mobile,
      colorScheme: mobile ? 'dark' : 'light',
      serviceWorkers: 'block',
      reducedMotion: 'reduce',
    })
    page.setDefaultTimeout(6000)
    if (!mobile)
      await page.addInitScript(() => {
        localStorage.setItem('rgos.preferences.v1', JSON.stringify({ theme: 'light' }))
        localStorage.setItem('rgos.rail', 'true')
      })
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    await page.route('**/*', (route) => {
      if (new URL(route.request().url()).origin === origin) return route.continue()
      errors.push('Off-origin request')
      return route.abort()
    })
    const panel = page.locator('#chat-details')
    const trigger = page.locator('#details-toggle')
    const button = (name, root = panel) => root.getByRole('button', { name, exact: typeof name === 'string' })
    const tab = (name) => panel.getByRole('tab', { name, exact: true })
    const form = (name) => page.getByRole('dialog', { name, exact: true })
    const field = page.getByRole('textbox', { name: 'Message', exact: true })
    const click = (target) => (mobile ? target.tap() : target.click())
    const press = (key) => page.keyboard.press(key)
    async function open() {
      await click(trigger)
      await expect(panel).toBeVisible()
      await expect(trigger).toHaveAttribute('aria-expanded', 'true')
      await expect(button('Close')).toBeFocused()
    }
    async function layout(name) {
      await expect(panel).toBeVisible()
      await page.evaluate(
        () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
      )
      const overflow = await panel.evaluate((el) =>
        [el, ...el.querySelectorAll('.dt-profile,.dt-view,.dt-tabs,.dt-row,.dt-bar')]
          .filter((n) => n.scrollWidth > n.clientWidth + 1)
          .map((n) => [n.className, n.scrollWidth, n.clientWidth]),
      )
      assert.deepEqual(overflow, [], name)
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1))
      if (process.env.RGOS_SCREENSHOTS)
        await page.screenshot({
          path: process.env.RGOS_SCREENSHOTS + '/details-' + name + '.png',
          animations: 'disabled',
        })
    }
    const go = (who) => page.goto(origin + '/n/' + who.threadId)
    await go(alice)
    const draft = 'Try a closer shot before the title.'
    await field.fill(draft)
    await open()
    await expect(panel).toContainText('Creative director')
    await expect(panel).not.toContainText('Private instructions from another chat')
    await expect(panel).toContainText(schedule)
    await click(panel.locator('summary'))
    await expect(panel.getByText(notes)).toBeVisible()
    await click(panel.locator('summary'))
    await layout(mobile ? 'overview-phone' : 'overview-desktop')
    await press('Escape')
    await expect(panel).toHaveCount(0)
    await expect(trigger).toBeFocused()
    await press('Control+Alt+b')
    await expect(button('Close')).toBeFocused()
    await press('Control+Alt+b')
    await expect(panel).toHaveCount(0)
    await open()
    if (!mobile) {
      const grip = panel.getByRole('separator')
      const value = await grip.boundingBox()
      const w = (await panel.boundingBox()).width
      await page.mouse.move(value.x + 4, value.y + 10)
      await page.mouse.down()
      await page.mouse.move(value.x - 60, value.y + 10, { steps: 6 })
      await page.mouse.up()
      await expect.poll(async () => (await panel.boundingBox()).width).toBe(w + 64)
      await expect
        .poll(() => page.evaluate(() => Number(localStorage.getItem('rgos.details.width'))))
        .toBe(w + 64)
      // Rapid releases must commit the final coordinate, not a previous
      // move or the previous render's width.
      for (const delta of [-32, 32]) {
        const box = await grip.boundingBox()
        const before = (await panel.boundingBox()).width
        await page.mouse.move(box.x + 4, box.y + 10)
        await page.mouse.down()
        await page.mouse.move(box.x + 4 - delta, box.y + 10)
        await page.mouse.up()
        await expect(grip).toHaveAttribute('aria-valuenow', String(before + delta))
        assert.equal(
          await page.evaluate(() => Number(localStorage.getItem('rgos.details.width'))),
          before + delta,
        )
      }
      await grip.press('ArrowLeft')
      await expect.poll(async () => (await panel.boundingBox()).width).toBe(w + 80)
      await click(trigger)
      await expect(panel).toHaveCount(0)
      await open()
      assert.equal((await panel.boundingBox()).width, w + 80)
      await grip.press('Home')
      await layout('narrow-desktop')
      await grip.press('End')
      await page.setViewportSize({ width: 1180, height: 720 })
      await layout('compact-desktop')
      await expect(grip).toHaveAttribute('aria-valuenow', '340')
      await grip.press('ArrowRight')
      await expect.poll(async () => (await panel.boundingBox()).width).toBe(324)
      await page.setViewportSize(desktop)
      await grip.dblclick()
      await click(button('Edit bot avatar'))
      const edit = form('Bot settings')
      await expect(edit.getByRole('textbox', { name: 'Bot name' })).toHaveValue('Atlas')
      await expect(button('Edit avatar', edit)).toHaveAttribute('aria-expanded', 'true')
      await click(button('More styles', edit))
      await click(button('Rounded', edit))
      await click(button('Bloom', edit))
      await edit.getByRole('textbox', { name: 'Role title' }).fill('Director')
      await click(button('Save changes', edit))
      await expect(panel.locator('.dt-profile')).toContainText('Director')
      await click(button('Edit profile'))
      await expect(button('Edit avatar', edit)).toHaveAttribute('aria-expanded', 'false')
      await click(button('Edit avatar', edit))
      await click(button('More styles', edit))
      await expect(button('Bloom', edit)).toHaveAttribute('aria-pressed', 'true')
      await click(button('Orbit', edit))
      await click(button('Circle', edit))
      await edit.getByRole('textbox', { name: 'Role title' }).fill('Creative director')
      await click(button('Save changes', edit))
      await expect(panel.locator('.dt-profile')).toContainText('Creative director')
      await click(button(schedule))
      await expect(page.getByRole('dialog').getByLabel('Name', { exact: true })).toHaveValue(schedule)
      await press('Escape')
      await expect(page.getByRole('dialog')).toHaveCount(0)
      await expect(panel).toBeVisible()
    }
    await tab('Overview').press('ArrowRight')
    await expect(tab('Activity')).toBeFocused()
    await expect(button('Task activity for ' + held)).toHaveAttribute('aria-description', /Paused/)
    await expect(button('Task activity for ' + question)).toHaveAttribute('aria-description', /Complete/)
    if (!mobile)
      await expect(button('Task activity for ' + working)).toHaveAttribute('aria-description', /Working/)
    await click(button('Task activity for ' + held))
    await expect(form('Task activity')).toBeVisible()
    await press('Escape')
    await expect(form('Task activity')).toHaveCount(0)
    if (mobile) await open()
    else {
      finish.resolve()
      await expect(button('Task activity for ' + working)).toHaveAttribute('aria-description', /Complete/)
    }
    await click(tab('Library'))
    await expect(panel).not.toContainText('Scene timings.txt')
    await layout(mobile ? 'library-phone' : 'library-desktop')
    await click(button('Storyboard.md'))
    await expect(form('Chat files')).toContainText('Storyboard.md')
    await click(button('Close chat files', form('Chat files')))
    if (mobile) {
      await open()
      await click(tab('Library'))
    }
    await click(button('Open in canvas · ' + answer))
    const canvas = form('Writing canvas')
    const editor = canvas.getByRole('textbox', { name: 'Markdown editor' })
    await expect(editor).toHaveValue(answer)
    await editor.fill('A revised opening.')
    await canvas.getByRole('textbox', { name: 'Document name' }).fill('Launch film treatment')
    await click(button('Close canvas', canvas))
    await click(button('Keep in tab', form('Keep your edits?')))
    if (mobile) {
      await open()
      await click(tab('Library'))
    }
    await click(button('Open in canvas · Launch film treatment'))
    await expect(editor).toHaveValue('A revised opening.')
    await click(button('Close canvas', canvas))
    await expect(canvas).toHaveCount(0)
    if (!mobile) {
      await button('Chat tools', page).click()
      const draw = page.getByRole('menuitem', { name: 'Draw', exact: true })
      await expect(draw).toBeVisible()
      await expect(
        page.getByRole('menuitem', { name: /Video studio|Video exports|Create visuals/i }),
      ).toHaveCount(0)
      await draw.click()
      await expect(form('Draw')).toBeVisible()
      await page.setViewportSize({ width: 900, height: 700 })
      await expect(panel).toHaveCount(0)
      await expect(form('Draw')).toBeVisible()
      await page.setViewportSize(desktop)
      await button('Close drawing', form('Draw')).click()
      await open()
      await click(tab('Overview'))
      await click(button('Shared computer'))
      await expect(button('Close dialog', page)).toBeVisible()
      await click(button('Close dialog', page))
      await expect(panel).toBeVisible()
      await click(button('Close'))
    }
    await expect(field).toHaveValue(draft)
    await go(group)
    await open()
    await expect(panel).not.toContainText('Shared computer')
    await expect(panel).not.toContainText(notes)
    await expect(panel).not.toContainText(held)
    await click(tab('Members'))
    const picker = (name) => panel.getByRole('combobox', { name: 'Notifications for ' + name })
    const summary = button('Summary')
    const separate = button('By bot')
    await expect(summary).toHaveAttribute('aria-pressed', 'true')
    await expect(picker('Atlas')).toHaveCount(0)
    await click(separate)
    await expect(picker('Atlas')).toHaveValue('all')
    await picker('Atlas').selectOption('mine')
    await expect(picker('Atlas')).toHaveValue('mine')
    await picker('Iris').selectOption('mute')
    await expect(picker('Iris')).toHaveValue('mute')
    await expect(picker('Nova')).toHaveValue('all')
    await click(button('Close'))
    await page.reload()
    await click(button('Members', page.locator('.chat-head')))
    await click(button('Group notifications', form('Launch film')))
    await expect(tab('Members')).toHaveAttribute('aria-selected', 'true')
    await expect(picker('Atlas')).toHaveValue('mine')
    await expect(picker('Iris')).toHaveValue('mute')
    await expect(picker('Nova')).toHaveValue('all')
    await layout(mobile ? 'members-phone' : 'members-desktop')
    if (mobile) {
      await page.setViewportSize(narrow)
      await layout('members-compact')
      await page.setViewportSize({ width: 640, height: 320 })
      await expect.poll(async () => (await panel.boundingBox()).height).toBe(320)
      await layout('members-landscape')
      await page.setViewportSize(phone)
    }
    await click(summary)
    await expect(picker('Iris')).toHaveCount(0)
    await click(button('Open chat with Nova'))
    await expect(panel).toHaveCount(0)
    await expect(trigger).toHaveText('Nova')
    long ??= await bot('W'.repeat(64), 'W'.repeat(48), 'Signal', '#0c8eac')
    await go(long)
    if (mobile) await page.setViewportSize(narrow)
    await open()
    await layout(mobile ? 'long-phone' : 'long-desktop')
    await click(button('Close'))
    await expect(trigger).toBeFocused()
    assert.deepEqual(errors, [])
    assert.equal((await runtime.snapshot()).runs.length, baseline)
    await page.close()
  }
  console.log(
    'PASS  Details profile, routines, current work, scoped files, canvas, drawing, members, resize, keyboard and draft safety in ' +
      (wk ? 'WebKit' : 'Chrome'),
  )
} catch (error) {
  if (page && !page.isClosed() && process.env.RGOS_SCREENSHOTS)
    await page.screenshot({ path: process.env.RGOS_SCREENSHOTS + '/details-failure.png' }).catch(() => {})
  throw error
} finally {
  finish.resolve()
  await browser?.close()
  server.closeAllConnections()
  server.close()
  runtime.close()
  rmSync(directory, { recursive: true, force: true })
}
