// One day, one document. Use a branded build, a fresh profile and disposable
// servers. Set RGOS_TEST_OUTPUT for pictures or RGOS_TEST_SIZE for one layout.
import { chromium, expect as check } from '@playwright/test'
import assert from 'node:assert/strict'
import { fork } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createAttachments } from '../../rgos/server/attachments.mjs'
import { createBotTools } from '../../rgos/server/bot-tools.mjs'
import { workspaceApps } from '../../rgos/server/composio-project.mjs'
import { createApp } from '../../rgos/server/http.mjs'
import { createRuntime } from '../../rgos/server/runtime.mjs'
import { openStorage } from '../../rgos/server/storage.mjs'
import { checkTool, loadTools } from '../../rgos/server/tools/core.mjs'
import { reader } from '../../rgos/server/tools/office.mjs'
import { createVault } from '../../rgos/server/vault.mjs'

process.umask(0o077)
const expect = check.configure({ timeout: 10000 })
const dist = process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url))
const source = 'https://shop.example.com/concert'
const html = '<title>Spring concert</title><h1>Four balcony seats</h1>'
const sizes = {
  mac: { viewport: { width: 1200, height: 800 } },
  phone: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
}
const { tools } = await loadTools()

// Keep the crash real, including loss of in-memory state and the events socket.
async function serve(directory, port) {
  delete process.env.RGOS_MEDIA_SOCKET
  const storage = openStorage({ directory })
  const attachments = createAttachments({ directory, storage })
  const key = readFileSync(join(directory, 'key'))
  const vault = createVault({ directory, key })
  const integrations = workspaceApps({ vault, env: {}, fetcher: () => { throw Error('Unexpected remote call') } })
  const listeners = new Set()
  const changed = () => listeners.forEach(fn => fn())
  const connection = randomUUID()
  let reads = 0
  const connections = {
    ready: () => true,
    preview({ name }, ctx) {
      ctx.connectionList(connection, 'Box office', new Map([[name, {
        name, description: 'Read available seats', annotations: { readOnlyHint: true },
        inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      }]]), name)
      return { account: 'Box office', summary: 'Read available seats', body: 'Spring concert' }
    },
    run() {
      reads++
      return { text: 'Four seats' }
    },
  }
  const search = checkTool({
    name: 'research', title: 'Search', description: 'Find tickets', effect: 'read', sends: [],
    input: { type: 'object', properties: {}, additionalProperties: false },
    run: async () => ({ text: 'Balcony seats', sources: [{ url: source, title: 'Spring concert' }] }),
  })
  const botTools = createBotTools({
    directory, apps: { connections }, onChange: changed, sandbox: false, wait: 30000,
    fetch: async () => new Response(html, { headers: { 'Content-Type': 'text/html' } }),
    tools: [search, ...tools.filter(t => ['add_reminder', 'watch_page', 'save_page', 'use_connection'].includes(t.name))],
  })
  let kai, asked = false, groupReplies = 0
  async function reply(task, hooks, provider) {
    async function use(name, args, text) {
      const result = await hooks.tools.call(name, args)
      return { text: result.ok ? text : 'Could not finish.' }
    }
    if (task.startsWith('Search for')) return use('research', {}, 'I found balcony seats.')
    if (task.startsWith('Remind me')) return use('add_reminder', {
      title: 'Check seats', prompt: 'Check the seats.', when: 'in 20 minutes',
    }, 'Your reminder is set.')
    if (task.startsWith('Read seats')) {
      const before = reads
      const result = await hooks.tools.call('use_connection', { connection, name: 'list_events', args: {} })
      if (!result.ok && reads === before) return { text: 'Skipped the read.' }
      return { text: result.ok && reads === before + 1 ? 'Seat check ' + reads + ' done.' : 'Unexpected read.' }
    }
    if (task.startsWith('Watch')) return use('watch_page', {
      title: 'Spring tickets', url: source, field: 'text', minutes: 60, prompt: 'Tell me if the price changes.',
    }, 'Watching the prices.')
    if (task.startsWith('Make a live')) return use('save_page', {
      title: 'Ticket desk', sections: [{ text: 'Four seats open.' }],
    }, 'Your page is ready.')
    if (task.startsWith('Ask Kai')) {
      if (asked) return { text: 'Kai confirmed four.' }
      asked = true
      return { text: 'Checking with Kai.', handoffs: [{ botId: kai.botId, task: 'Count the seats.' }] }
    }
    if (task.startsWith('Count the seats')) return { text: 'I counted four.' }
    if (task.includes('@everyone')) return { text: ++groupReplies === 1 ? 'I can go.' : 'Me too.' }
    if (task.startsWith('Save my') && !vault.has({ variable: 'STRIPE_API_KEY' })) {
      return { text: 'Use the secure box.', vaultRequest: { kind: 'env', label: 'Stripe API key', variable: 'STRIPE_API_KEY' } }
    }
    if (task.startsWith('Prepare the')) {
      if (!port) {
        hooks.onPartial(provider, '{"first":"I am checking the concert time.","text":"Your concert')
        process.send('answer started')
        await new Promise(() => {})
      }
      return { text: 'Your concert plan is ready.' }
    }
    if (task.startsWith('Back online')) return { text: 'Welcome back.' }
    if (vault.has({ variable: 'STRIPE_API_KEY' })) return { text: 'The key is saved.' }
    return { text: 'Received ' + task.split('\n')[0] }
  }
  const runtime = createRuntime({
    path: join(directory, 'chat.sqlite'), memoryOptions: { env: {} }, botTools, attachments,
    availability: async () => ({ claude: { ready: true } }), onChange: changed,
    vaultContext: integrations.context, containsSecret: vault.containsSecret, vaultHas: vault.has, appConnected: async () => false,
    async runWithFallback([provider], prompt, hooks) {
      if (prompt.includes('tour-private-')) throw Error('Secret in prompt')
      hooks.onStart?.(provider)
      const task = prompt.split('Current task: ').at(-1).split('\nContinue the same task from saved')[0].trim()
      const answer = await reply(task, hooks, provider)
      return { provider, attempts: [], text: JSON.stringify(answer) }
    },
  })
  let june, group
  if (!port) {
    const bot = name => runtime.action({ type: 'createBot', name, order: ['claude'] })
    june = await bot('June')
    kai = await bot('Kai')
    group = await runtime.action({ type: 'createGroup', title: 'Studio', botIds: [june.botId, kai.botId] })
  }
  const protectedRuntime = storage.protect(runtime)
  await runtime.tick(protectedRuntime.action)
  const server = createApp({
    runtime: protectedRuntime, attachments, vault, integrations, dist, push: { publicKey: null },
    subscribe: fn => (listeners.add(fn), () => listeners.delete(fn)),
  })
  server.listen(port, '127.0.0.1')
  await once(server, 'listening')
  process.send({ port: server.address().port, june, group })
  process.on('disconnect', () => process.exit())
}

// Sample the pressed control and visible surface at paint opportunities.
// Starting at pointerdown includes the phone's touch-to-click delay.
function arm(el) {
  const visual = () => {
    const s = getComputedStyle(el)
    return [s.backgroundColor, s.color, s.opacity, s.transform, s.boxShadow, s.outline,
      el.innerText, el.querySelector('svg')?.innerHTML, document.body.innerText,
      document.querySelectorAll('dialog[open],[role=dialog],[role=menu],[role=search]').length].join('|')
  }
  const initial = visual()
  window.feedback = null
  el.addEventListener('pointerdown', event => {
    window.pressTime = performance.timeOrigin + event.timeStamp
    function sample() {
      const ms = performance.now() - event.timeStamp
      if (window.feedback !== null) return
      if (!el.isConnected || visual() !== initial || ms > 300) window.feedback = ms
      else requestAnimationFrame(sample)
    }
    requestAnimationFrame(sample)
  }, { once: true })
}

function layout() {
  const problems = []
  if (document.documentElement.scrollWidth > innerWidth + 1) problems.push('Side scroll')
  const scope = document.querySelector('[role=dialog]') ?? document
  const notice = document.querySelector('button.connection')?.getBoundingClientRect()
  const name = document.querySelector('.chat-head .who-toggle')?.getBoundingClientRect()
  if (notice && name && notice.bottom > name.top && notice.top < name.bottom &&
      notice.left < name.right && notice.right > name.left) problems.push('Offline notice covers chat name')
  const focus = document.activeElement
  if (focus !== document.body && !focus.getClientRects().length) problems.push('Hidden focus')
  if (scope !== document && scope.scrollWidth > scope.clientWidth + 1) problems.push('Dialog width')
  for (const el of scope.querySelectorAll('.rp-row,.rp-page,.rp-body,.approval-card,.turn,.file-chip,.approval-actions,.tool-steps,.composer,.shared-actions,.bx-stream,.vb-dialog')) {
    const r = el.getBoundingClientRect()
    if (!r.width || r.bottom < 0 || r.top > innerHeight) continue
    if (r.left < -1 || r.right > innerWidth + 1 || el.scrollWidth > el.clientWidth + 1) problems.push(el.className)
    const buttons = [...el.querySelectorAll('button')]
      .filter(b => b.checkVisibility({ opacityProperty: true, visibilityProperty: true }))
      .map(b => ({ ...b.getBoundingClientRect().toJSON(), label: b.ariaLabel || b.innerText }))
      .filter(b => b.width && b.bottom > 0 && b.top < innerHeight)
    for (const [i, a] of buttons.entries()) {
      for (const b of buttons.slice(i + 1)) {
        const width = Math.min(a.right, b.right) - Math.max(a.left, b.left)
        const height = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)
        if (width > 1 && height > 1) problems.push(['Overlap in ' + el.className, a.label, b.label, width, height])
      }
    }
  }
  return problems
}

async function tour(browser, name, directory) {
  mkdirSync(directory)
  writeFileSync(join(directory, 'key'), randomBytes(32))
  const context = await browser.newContext({ ...sizes[name], serviceWorkers: 'block' })
  const phone = name === 'phone'
  const page = await context.newPage()
  page.setDefaultTimeout(8000)
  const errors = [], delays = []
  let offline = false, child, step = 0
  const output = process.env.RGOS_TEST_OUTPUT
  page.on('pageerror', error => errors.push(error.message))
  page.on('popup', async () => {
    // A new tab is the visible response to opening a source.
    const openedAt = Date.now()
    await page.evaluate(t => { window.feedback ??= t - window.pressTime }, openedAt)
  })
  page.on('console', msg => {
    if (msg.type() !== 'error') return
    // Chrome logs the severed SSE transport when we kill its peer.
    if (offline && /\/api\/events\b/.test(msg.location().url) && msg.text().endsWith('net::ERR_INCOMPLETE_CHUNKED_ENCODING')) return
    if (offline && /\/api\/(events|state)\b/.test(msg.location().url) && /net::ERR_(INTERNET_DISCONNECTED|CONNECTION_REFUSED|CONNECTION_RESET|EMPTY_RESPONSE)/.test(msg.text())) return
    errors.push(msg.text())
  })
  async function start(port = 0) {
    child = fork(fileURLToPath(import.meta.url), ['--server', directory, String(port)])
    return Promise.race([
      once(child, 'message', { signal: AbortSignal.timeout(15000) }).then(([data]) => data),
      once(child, 'exit').then(() => { throw Error('Test server exited before starting') }),
    ])
  }
  async function stop() {
    if (child && child.exitCode === null && !child.signalCode) {
      const done = once(child, 'exit')
      child.kill('SIGKILL')
      await done
    }
  }
  const button = (name, root = page) => root.getByRole('button', { name, exact: true })
  const log = page.getByRole('log')
  const input = page.getByRole('textbox', { name: 'Message', exact: true })
  const dialog = page.getByRole('dialog').first()
  const seen = text => expect(log.getByText(text, { exact: true }).last()).toBeVisible()
  async function tap(el, opensTab = false) {
    await el.scrollIntoViewIfNeeded()
    await expect(el).toBeInViewport()
    await el.evaluate(arm)
    if (phone) await el.tap()
    // A zero-duration synthetic click can switch tabs before the pressed
    // state gets even one paint. Count the press itself in the 100 ms.
    else await el.click({ delay: opensTab ? 35 : 0 })
    await page.waitForFunction(() => window.feedback !== null)
    const ms = await page.evaluate(() => window.feedback)
    delays.push(ms)
    assert(ms >= 0 && ms <= 100, 'Late response for ' + el + ' (' + Math.ceil(ms) + ' ms)')
    assert.deepEqual(errors, [])
  }
  async function point(label) {
    step++
    console.log(name, step, label)
    const changes = await page.evaluate(async () => {
      const frame = () => new Promise(resolve => requestAnimationFrame(resolve))
      await document.fonts.ready
      // Replaced animations can leave an old finished promise pending.
      // Re-read live animations, preserving the layout and focus checks below.
      const until = performance.now() + 1500
      while (performance.now() < until && document.getAnimations().some(
        a => a.playState === 'running' && a.effect?.getComputedTiming().endTime <= 1000,
      )) await frame()
      await frame()
      // While following replies the transcript can grow as media loads.
      // Measure from the anchored edge, just as the reader sees it.
      const bottom = el => el.scrollHeight - el.clientHeight - el.scrollTop
      const focus = document.activeElement
      const positions = [...document.querySelectorAll('.stream,.rp-body,.rp-page,.roster,.bx-stream,.rg-phone-settings')].map(el => [el, el.scrollTop, bottom(el)])
      await frame()
      await frame()
      return [
        ...(!window.sameDocument ? ['reload'] : []),
        ...(focus !== document.activeElement ? ['focus'] : []),
        ...positions.filter(([el, y, gap]) => Math.abs(el.scrollTop - y) > 1 &&
          !(el.matches('.stream') && gap <= 1 && bottom(el) <= 1))
          .map(([el, y, gap]) => [el.className, y, el.scrollTop, gap, bottom(el)]),
      ]
    })
    assert.deepEqual(changes, [], label + ' lost focus, moved or reloaded')
    assert.deepEqual(await page.evaluate(layout), [], label)
    assert.deepEqual(errors, [], label)
    if (output) await page.screenshot({ path: join(output, name + '-' + String(step).padStart(2, '0') + '-' + label + '.png') })
  }
  async function send(text) {
    await input.fill(text)
    await tap(button('Send'))
    await seen(text)
    await expect(input).toBeFocused()
  }
  async function menu(name) {
    // On the Mac these open from the chat's name.
    if (phone) await tap(button('Chat tools'))
    else await button('Bot details').first().click({ button: 'right' })
    await tap(page.getByRole('menuitem', { name, exact: true }))
  }
  async function roster() {
    if (phone) await tap(page.locator('main').getByRole('button').first())
  }
  async function chat(title, id) {
    await roster()
    await tap(button(title, page.locator('.roster')))
    await expect(page).toHaveURL(new RegExp('/n/' + id))
  }
  async function settings() {
    await roster()
    if (phone) await tap(button('You, settings'))
    else {
      await tap(button('You, profile menu'))
      await tap(page.getByRole('menuitem', { name: /^Settings/ }))
    }
    await expect(dialog).toBeVisible()
  }
  async function section(title) {
    const nav = dialog.getByRole('navigation', { name: 'Settings', exact: true })
    await tap(phone ? nav.locator('[data-tab="' + title + '"]') : button(title, nav))
  }
  async function close() {
    // A Settings page on a phone has only its way back.
    if (phone && await button('All settings', dialog).isVisible()) await tap(button('All settings', dialog))
    await tap(dialog.locator('.rp-close'))
    await expect(dialog).toBeHidden()
    if (phone && await button('Close chat list').isVisible()) await tap(button('Close chat list'))
  }
  try {
    const { port, june, group } = await start()
    const origin = 'http://127.0.0.1:' + port
    await context.route('**/*', route => {
      const url = route.request().url()
      if (url === source) return route.fulfill({ contentType: 'text/html', body: html })
      if (url.startsWith(origin + '/')) return route.continue()
      errors.push('Unexpected outside request')
      return route.abort()
    })
    await page.goto(origin + '/n/' + june.threadId)
    await expect(input).toBeVisible()
    await expect(page.locator('.intro h1')).toHaveText('June')
    await page.evaluate(() => { window.sameDocument = true })
    await point('first-open')
    await send('Plan the April matinee')
    await seen('Received Plan the April matinee')
    await point('message')
    const canvas = reader('@napi-rs/canvas').createCanvas(160, 90)
    const pen = canvas.getContext('2d')
    pen.fillStyle = '#187188'
    pen.fillRect(0, 0, 160, 90)
    pen.fillStyle = 'white'
    pen.fillText('Balcony A', 45, 50)
    const book = await tools.find(t => t.name === 'make_file').run({
      name: 'Tickets.xlsx', sheets: [{ name: 'Seats', rows: [['Section', 'Free'], ['Balcony', 4]] }],
    }, { signal: new AbortController().signal })
    for (const [file, mimeType, buffer] of [
      ['Seats.png', 'image/png', canvas.toBuffer('image/png')],
      ['Tickets.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', book.files[0].bytes],
      ['Concert.mp4', 'video/mp4', readFileSync(new URL('../../rgos/evals/card.mp4', import.meta.url))],
    ]) {
      await page.getByLabel('Choose attachments').setInputFiles({ name: file, mimeType, buffer })
      await expect(page.locator('.file-queue')).toBeVisible()
      await send('Check ' + file)
      await seen('Received Check ' + file)
      await expect(page.locator('.file-queue')).toBeHidden()
      await expect(button('Open ' + file + ' in chat files', log)).toBeVisible()
      if (mimeType === 'video/mp4') await expect.poll(() => log.locator('video').evaluate(v => v.videoWidth)).toBeGreaterThan(0)
      await point(file.split('.')[1])
    }
    await send('Search for concert seats')
    await seen('I found balcony seats.')
    await tap(log.locator('.tool-steps summary').last())
    const link = log.locator('a[href="' + source + '"]')
    await point('sources')
    const opened = context.waitForEvent('page')
    await tap(link, true)
    const popup = await opened
    await expect(popup.getByRole('heading')).toHaveText('Four balcony seats')
    if (output) await popup.screenshot({ path: join(output, name + '-06-source.png') })
    await popup.close()
    await expect(link).toBeInViewport()
    await point('source-return')
    await send('Remind me in 20 minutes to check the seats')
    const card = page.locator('.approval-actions')
    const allow = card.locator('.approval-yes')
    // A source in the same chat can require confirmation of the schedule.
    await expect(allow.or(log.getByText('Your reminder is set.'))).toBeVisible()
    if (await allow.isVisible()) await tap(allow)
    await seen('Your reminder is set.')
    await point('reminder')
    const decline = button('Decline', card)
    for (const [label, choice, answer] of [
      ['once', allow, 'Seat check 1 done.'],
      ['decline', decline, 'Skipped the read.'],
      ['always', card.locator('.approval-always'), 'Seat check 2 done.'],
    ]) {
      await send('Read seats ' + label)
      await expect(choice).toBeVisible()
      await point(label)
      await tap(choice)
      await seen(answer)
      await expect(card).toBeHidden()
      await point(label + '-result')
    }
    await send('Read seats again')
    await seen('Seat check 3 done.')
    await point('automatic-read')
    await settings()
    await section('Permissions')
    const rules = dialog.locator('[data-setting="Always allowed"]')
    await expect(rules).toContainText('Box office')
    await rules.scrollIntoViewIfNeeded()
    await point('permission')
    await tap(rules.getByRole('button'))
    await expect(rules).toBeHidden()
    await close()
    await send('Read seats after removal')
    await expect(decline).toBeVisible()
    await point('revoked')
    await tap(decline)
    await expect(log.getByText('Skipped the read.', { exact: true })).toHaveCount(2)
    await send('Watch the ticket price')
    await expect(allow).toBeVisible()
    await point('watch')
    await tap(allow)
    await seen('Watching the prices.')
    await settings()
    await section('Permissions')
    const watches = dialog.locator('[data-setting="Watching"]')
    await tap(button('Pause Spring tickets', watches))
    await expect(watches).toContainText('Paused')
    await point('paused')
    await tap(button('Remove Spring tickets', watches))
    await expect(watches).toBeHidden()
    // The removed control hands focus back to Permissions on the next frame.
    await expect(dialog.locator('.rp-title').first()).toBeFocused()
    await point('removed')
    await close()
    await send('Make a live ticket page')
    await seen('Your page is ready.')
    await menu('Private pages')
    await expect(page.frameLocator('iframe[title="Ticket desk"]').getByText('Four seats open.')).toBeVisible()
    await point('live-page')
    await close()
    await send('Ask Kai how many seats are open')
    await seen('Kai confirmed four.')
    await tap(button('Open exchange with Kai'))
    await expect(dialog.getByRole('article').first()).toContainText('Count the seats.')
    await expect(dialog.getByRole('article').last()).toContainText('I counted four.')
    await point('exchange')
    await tap(button('Close chat'))
    await expect(button('Open exchange with Kai')).toBeInViewport()
    await chat('Studio', group.threadId)
    await send('@everyone Who can come?')
    await seen('I can go.')
    await seen('Me too.')
    await point('group')
    await chat('June', june.threadId)
    await send('Save my Stripe API key')
    await tap(button('Open secure form'))
    const key = page.locator('.vb-dialog .vb-secret input')
    await expect(key).toHaveAttribute('type', 'password')
    const fake = 'tour-private-' + randomUUID()
    await key.fill(fake)
    await point('vault-box')
    await tap(button('Submit', page.locator('.vb-dialog')))
    await expect(key).toBeHidden()
    await seen('The key is saved.')
    assert(!(await page.content()).includes(fake))
    await point('saved')
    await settings()
    await point('settings')
    for (const title of phone
      ? ['Notifications', 'Appearance', 'Input', 'Drafts', 'Account', 'Usage', 'Bots and groups', 'Permissions', 'Vault', 'Connections', 'Updates']
      : ['General', 'Account', 'Usage', 'Bot', 'Permissions', 'Vault', 'Connections', 'Find settings']) {
      await section(title)
      await expect(dialog.locator('.rp-page > .rp-title')).toHaveText(title)
      await expect(dialog.locator('.rp-page')).toBeVisible()
      await point(title.replaceAll(' ', '-'))
      if (phone) await tap(button('All settings'))
    }
    await close()
    await input.fill('Back online')
    const draftScroll = await page.locator('.stream').evaluate(el => el.scrollTop)
    offline = true
    await context.setOffline(true)
    // Wake the app as if the phone came back to the foreground. An open
    // events socket can otherwise mask a dropped link until the next sync.
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
    await expect(page.locator('.connection')).toContainText('Offline')
    await expect.poll(() => page.evaluate(() => navigator.onLine)).toBe(false)
    await expect(input).toBeFocused()
    await expect(input).toHaveValue('Back online')
    await point('offline')
    await context.setOffline(false)
    await expect(page.locator('.connection')).toBeHidden()
    await expect.poll(() => page.evaluate(() => navigator.onLine)).toBe(true)
    await expect(input).toBeFocused()
    await expect(input).toHaveValue('Back online')
    await expect.poll(() => page.locator('.stream').evaluate(el => el.scrollTop)).toBe(draftScroll)
    offline = false
    await tap(button('Send'))
    await seen('Welcome back.')
    await point('reconnected')
    const working = once(child, 'message', { signal: AbortSignal.timeout(10000) })
    await send('Prepare the concert plan')
    assert.equal((await working)[0], 'answer started')
    await seen('I am checking the concert time.')
    await expect(log.locator('.is-typing').last()).toBeVisible()
    await point('answering')
    offline = true
    await stop()
    await start(port)
    const plan = log.getByText('Your concert plan is ready.', { exact: true })
    await expect(plan).toBeVisible({ timeout: 30000 })
    offline = false
    await expect(log.getByText('Prepare the concert plan', { exact: true })).toHaveCount(1)
    await point('restarted')
    await menu('Find in chat')
    const found = log.locator(phone ? 'article:focus mark' : 'mark')
    if (phone) {
      await page.getByRole('combobox', { name: 'Find in chat' }).fill('April matinee')
      await tap(page.getByRole('option').filter({ hasText: 'Plan the April matinee' }).last())
    } else {
      // The bar over the chat keeps the keyboard and shows the newest match.
      await page.getByRole('textbox', { name: 'Find in chat' }).fill('April matinee')
      await expect(page.getByRole('textbox', { name: 'Find in chat' })).toBeFocused()
    }
    await expect(found).toHaveText('April matinee')
    await expect(found).toBeInViewport()
    await point('found')
    console.log(name, step, 'checks,', delays.length, 'taps, slowest', Math.ceil(Math.max(...delays)), 'ms')
  } catch (error) {
    console.error(name, 'after step', step, errors)
    throw error
  } finally {
    await stop()
    await context.close()
  }
}

if (process.argv[2] === '--server') {
  await serve(process.argv[3], Number(process.argv[4]))
} else {
  const root = mkdtempSync(join(tmpdir(), 'rgos-tour-'))
  let browser
  try {
    browser = await chromium.launch({ channel: 'chrome' })
    for (const name of process.env.RGOS_TEST_SIZE ? [process.env.RGOS_TEST_SIZE] : Object.keys(sizes)) {
      assert(Object.hasOwn(sizes, name))
      await tour(browser, name, join(root, name))
    }
  } finally {
    await browser?.close()
    rmSync(root, { recursive: true, force: true })
  }
}
