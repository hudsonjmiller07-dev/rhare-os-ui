// Exercise real routes with an in-memory workspace, stubbed dictation, clipboard
// and model, and no access to external services, personal data, or credentials.
import { chromium, expect, webkit } from '@playwright/test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { createApp } from '../../rgos/server/http.mjs'
import { createRuntime } from '../../rgos/server/runtime.mjs'
import { PROVIDERS } from '../../rgos/server/providers.mjs'

const changes = new Set()
let ready = false
const runtime = createRuntime({
  path: ':memory:',
  memoryOptions: { env: {} },
  availability: async () => Object.fromEntries(PROVIDERS.map((id) => [id, { ready }])),
  runWithFallback: async ([provider]) => ({ provider, text: 'Fixture reply.', attempts: [] }),
  onChange: () => changes.forEach((fn) => fn()),
})
const server = createApp({
  runtime,
  subscribe(fn) {
    changes.add(fn)
    return () => changes.delete(fn)
  },
  dist: process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url)),
  push: { publicKey: null },
  computer: () => ({
    configured: true,
    host: 'Hetzner',
    name: 'Test',
    memory: 1000,
    available: 500,
    cores: 1,
    os: 'Linux',
    uptime: 60,
  }),
  subscriptions: {
    status: () => ({
      canLaunch: false,
      providers: PROVIDERS.map((id) => ({
        id,
        client: id,
        installed: false,
        enabled: false,
        managed: true,
        model: '',
        needsModel: false,
        installUrl: 'https://example.invalid/',
      })),
    }),
  },
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
const name = 'W'.repeat(64)
const title = 'M'.repeat(100)
const bot = (name) => runtime.action({ type: 'createBot', name, order: PROVIDERS })
const first = await bot(name)
for (let i = 1; i < 11; i++) await bot('Bot ' + i)
const url = origin + '/n/' + first.threadId
const wk = process.env.RGOS_WEBKIT === '1'
const plist = await readFile(new URL('../../rgos/mac/Info.plist', import.meta.url), 'utf8')
const value = (key) =>
  plist
    .split('<key>' + key + '</key>')[1]
    .split('<string>')[1]
    .split('</string>')[0]
const version = 'RGOS ' + value('CFBundleShortVersionString') + ' (build ' + value('CFBundleVersion') + ')'
// A wholly synthetic picker and recorder. Never expose physical devices,
// permission prompts, microphone input or speaker output to this test.
function fakeInputs() {
  const log = (window.fakeInputs = { requests: [], checks: 0, live: 0, starts: 0 })
  const media = {
    getSupportedConstraints: () => ({ deviceId: true }),
    async enumerateDevices() {
      log.checks++
      if (!log.allowed) return [{ kind: 'audioinput', deviceId: '', label: '' }]
      return [
        { kind: 'audiooutput', deviceId: 'speaker', label: 'Speakers' },
        { kind: 'audioinput', deviceId: 'default', label: 'Default microphone' },
        { kind: 'audioinput', deviceId: 'desk', label: 'USB desk microphone' },
        ...(!log.unplugged ? [{ kind: 'audioinput', deviceId: 'headset', label: 'Studio headset' }] : []),
      ]
    },
    async getUserMedia(constraints) {
      log.requests.push(constraints)
      const id = constraints.audio.deviceId?.exact
      if (id && log.unplugged) throw new DOMException('Fixture device unavailable', 'NotFoundError')
      log.allowed = true
      log.live++
      let stopped = false
      const track = {
        getSettings: () => ({ deviceId: log.mismatch ? 'other' : id }),
        stop() {
          if (!stopped) log.live--
          stopped = true
        },
      }
      return { getTracks: () => [track], getAudioTracks: () => [track] }
    },
  }
  Object.defineProperty(navigator, 'mediaDevices', { value: media })
  window.MediaRecorder = class {
    constructor(stream) {
      this.stream = stream
    }
    start() {
      log.starts++
      this.state = 'recording'
    }
    stop() {
      this.state = 'inactive'
    }
  }
}
let browser
try {
  browser = wk ? await webkit.launch({ headless: true }) : await chromium.launch({ headless: true })
  const context = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    serviceWorkers: 'block',
    reducedMotion: 'reduce',
  })
  const errors = []
  await context.addInitScript(fakeInputs)
  await context.route('**/*', (route) => {
    if (new URL(route.request().url()).origin === origin) return route.continue()
    errors.push('Unexpected external request')
    return route.abort()
  })
  await context.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: async (text) => {
          window.lastCopy = text
        },
      },
    })
    window.SpeechRecognition = class {
      start() {
        window.voice = this
      }
      stop() {
        // Stop and Send must stay distinct even if the result is synchronous.
        this.onresult({ results: [[{ transcript: 'Test dictation' }]] })
        this.onend()
      }
      abort() {
        window.aborted = this
        this.onend()
      }
    }
  })
  const page = await context.newPage()
  page.setDefaultTimeout(5000)
  page.on('pageerror', (e) => errors.push(e.message))
  const dialog = page.getByRole('dialog')
  const btn = (name, root = page) => root.getByRole('button', { name, exact: typeof name === 'string' })
  const item = (name) => page.getByRole('menuitem', { name, exact: true })
  const sw = (name) => dialog.getByRole('switch', { name, exact: true })
  const field = page.getByRole('textbox', { name: 'Message', exact: true })
  const tab = async (name) => {
    await btn(name, dialog.getByRole('navigation')).click()
    await expect(dialog).toHaveAccessibleName(name)
  }
  const open = async () => {
    await expect(page.locator('[role="menu"]')).toHaveCount(0)
    await page.keyboard.press('Control+,')
    await expect(dialog).toHaveAccessibleName('General')
  }
  const escape = async () => {
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
  }
  const pick = async (name, option) => {
    const combo = dialog.getByRole('combobox', { name })
    await combo.click()
    await page.getByRole('option', { name: option, exact: true }).click()
    await expect(combo).toHaveText(option)
  }
  const capture = async (label) => {
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    )
    if (process.env.RGOS_SCREENSHOTS)
      await page.screenshot({
        path: process.env.RGOS_SCREENSHOTS + '/settings-' + label + '.png',
        animations: 'disabled',
      })
    const overflow = await page.evaluate(() =>
      Array.from(
        document.querySelectorAll(
          'html,.rp-popup,.rp-heading,.rp-page,.rp-body,.rp-row,.new-choice,.stream,.chat-head,.composer,.menu,.rail-list',
        ),
      )
        .filter((e) => e.scrollWidth > e.clientWidth + 1)
        .map((e) => [e.className, e.clientWidth, e.scrollWidth]),
    )
    assert.deepEqual(overflow, [], label)
  }
  async function checkHeader() {
    const issues = await page.locator('.chat').evaluate((chat) => {
      const rect = (selector) => chat.querySelector(selector).getBoundingClientRect()
      const who = rect('.who')
      const end = rect('.head-end')
      const header = rect('.chat-head')
      const start = [...chat.querySelectorAll('.apps-link,.mobile-only')].find((e) => e.clientWidth)
      return {
        overlap: who.right > end.left || (start && start.getBoundingClientRect().right > who.left) || false,
        covered: header.bottom > rect('.stream').top,
      }
    })
    assert.deepEqual(issues, { overlap: false, covered: false })
  }
  await page.goto(url)
  await expect(page.locator('.who strong')).toHaveText(name)
  await btn('Expand sidebar').click()
  await expect(btn('Collapse sidebar')).toBeVisible()
  await page.setViewportSize({ width: 881, height: 650 })
  await capture('wide-name')
  await checkHeader()
  await btn('Chat tools').click()
  await expect(item('Export conversation')).toBeDisabled()
  await page.keyboard.press('Escape')
  await open()
  const microphone = dialog.getByRole('radio', { name: 'Studio headset' })
  const inputs = () => page.evaluate(() => window.fakeInputs)
  assert.deepEqual(await inputs(), { requests: [], checks: 0, live: 0, starts: 0 })
  await btn('Check devices').click()
  await expect(btn('Allow microphone access')).toBeVisible()
  assert.deepEqual((await inputs()).requests, [])
  await btn('Allow microphone access').click()
  await microphone.check()
  await capture('microphone')
  await expect(dialog.getByRole('radio')).toHaveCount(3)
  assert.equal((await inputs()).live, 0)
  assert.equal((await inputs()).starts, 0)
  await expect(dialog).toContainText('calls use the system input')
  await escape()
  const note = async () => {
    await btn('Chat tools').click()
    await item('Record voice note').click()
    await expect(dialog).toHaveAccessibleName('Voice note')
  }
  await note()
  await expect(dialog).toContainText('Studio headset')
  assert.deepEqual((await inputs()).requests, [{ audio: true }])
  await btn('Start recording').click()
  await expect(btn('Pause recording')).toBeVisible()
  const exact = { audio: { deviceId: { exact: 'headset' } } }
  assert.deepEqual((await inputs()).requests.at(-1), exact)
  await btn('Close recorder').click()
  assert.equal((await inputs()).live, 0)
  await note()
  await page.evaluate(() => (window.fakeInputs.mismatch = true))
  await btn('Start recording').click()
  await expect(dialog.getByRole('alert')).toContainText('selected microphone')
  assert.equal((await inputs()).live, 0)
  await page.evaluate(() => (window.fakeInputs.unplugged = true))
  await btn('Start recording').click()
  await expect(dialog.getByRole('alert')).toContainText('selected microphone')
  assert.deepEqual((await inputs()).requests, [{ audio: true }, exact, exact, exact])
  assert.equal((await inputs()).starts, 1)
  await btn('Close recorder').click()
  await open()
  await expect(microphone).toBeChecked()
  await btn('Check devices').click()
  await expect(dialog).toContainText('Choose another input')
  await dialog.getByRole('radio', { name: 'System default' }).check()
  await expect(dialog).not.toContainText('Choose another input')
  await dialog.getByRole('radio', { name: 'USB desk microphone' }).check()
  await expect(dialog.getByText(version, { exact: true })).toBeVisible()
  await btn('Copy version', dialog).click()
  await expect(dialog).toContainText('Version copied.')
  assert.equal(await page.evaluate(() => window.lastCopy), version)
  await expect(btn('Check for updates', dialog)).toHaveCount(0)
  await capture('about')
  await pick('Theme', 'Light')
  await pick('Text size', 'Small')
  await expect(page.locator('.composer textarea')).toHaveCSS('font-size', '14px')
  await pick('Text size', 'Large')
  await pick('Accent', 'Teal')
  await sw('Check spelling while typing').press('Space')
  await sw('Send message with Command and Enter').click()
  await expect(sw('Task alerts')).toBeDisabled()
  await capture('light')
  await escape()
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
  await expect(page.locator('html')).toHaveCSS('--accent', '#096e66')
  await expect(field).toHaveCSS('font-size', '17px')
  await expect(field).toHaveAttribute('spellcheck', 'false')
  await field.fill('Draft')
  await field.press('Enter')
  await expect(field).toHaveValue('Draft\n')
  await open()
  await expect(dialog).toContainText('System default')
  await expect(dialog).not.toContainText('USB desk microphone')
  assert.equal((await inputs()).checks, 0)
  await pick('Theme', 'System')
  await page.emulateMedia({ colorScheme: 'dark' })
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await page.emulateMedia({ colorScheme: 'light' })
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
  await pick('Theme', 'Dark')
  await pick('Accent', 'Bot color')
  await page.setViewportSize({ width: 320, height: 568 })
  await capture('small')
  await tab('Account')
  await expect(dialog).toContainText('Local access')
  await expect(dialog).toContainText('127.0.0.1')
  await expect(btn('Sign out')).toHaveCount(0)
  await tab('Usage')
  await expect(dialog).toContainText('Total0')
  await expect(dialog.locator('.wu')).toContainText('No tasks this week.')
  await tab('Permissions')
  await expect(sw('Task alerts')).toBeDisabled()
  await btn(/Allowed models/).click()
  await expect(dialog).toHaveAccessibleName('Bots')
  await capture('bots')
  await btn('New bot', dialog).click()
  await expect(btn('Create bot')).toBeDisabled()
  await page.getByLabel('Bot name').fill('Bot 1')
  await btn('Create bot').click()
  await expect(dialog.getByRole('alert')).toContainText('unique')
  await escape()
  await expect(field).toHaveValue('Draft\n')
  await open()
  await tab('Bots')
  await btn(/^W{64}/, dialog).click()
  const botName = page.getByLabel('Bot name')
  await botName.fill('Uncommitted')
  await btn('Move Claude down').press('Enter')
  await btn('Close', dialog).click()
  await expect(page.locator('.who strong')).toHaveText(name)
  await btn('Bot settings', page.locator('.chat-head')).click()
  await expect(btn('Move Claude up')).toBeDisabled()
  const oldChunk = /\/assets\/avatar-editor-[^/]+\.js$/
  await page.route(oldChunk, (route) => route.abort())
  await btn('Edit avatar').click()
  await expect(dialog.getByRole('alert')).toContainText('reload RGOS')
  await btn('Edit avatar').click()
  await page.unroute(oldChunk)
  await sw('Disable Gemini').click()
  await sw('Disable ChatGPT').click()
  await sw('Disable Grok').click()
  await expect(sw('Disable Claude')).toBeDisabled()
  await sw('Enable ChatGPT').click()
  await btn('Move Claude down').click()
  await capture('editor')
  await btn('Save changes').click()
  await expect(dialog).toHaveCount(0)
  await expect(btn('Model for this message')).toHaveText('ChatGPT')
  await expect(field).toHaveValue('Draft\n')
  await capture('intro')
  await checkHeader()

  // Verify that each Settings shortcut leads to the selected integration.
  for (const model of ['ChatGPT', 'Claude', 'Grok', 'Gemini', 'Shared computer', 'Connect apps']) {
    await open()
    await tab('Connections')
    await btn(new RegExp('^' + model), dialog).click()
    await expect(
      dialog.getByRole('heading', { name: model === 'Shared computer' ? 'Computer' : model, exact: true }),
    ).toBeVisible()
    await btn('Close dialog').click()
  }

  await field.fill('')
  await btn('Dictate message').click()
  await btn('Cancel').click()
  assert(!(await page.evaluate(() => !!window.voice)))
  await btn('Dictate message').click()
  await btn('Start').click()
  await btn('Chat tools').click()
  for (const name of ['Create visuals', 'Video studio', 'Video exports'])
    await expect(item(name)).toHaveCount(0)
  for (const name of ['Record voice note', 'Draw']) await expect(item(name)).toBeDisabled()
  await page.keyboard.press('Escape')
  await expect(btn('Stop dictation')).toBeVisible()
  await open()
  await expect.poll(() => page.evaluate(() => window.aborted === window.voice)).toBe(true)
  await escape()
  await btn('Dictate message').click()
  await btn('Start').click()
  await page.evaluate(() => {
    window.aborted.onresult({ results: [[{ transcript: 'Never put this into the draft' }]] })
    window.aborted.onend()
  })
  await expect(field).toHaveValue('')
  await expect(btn('Stop dictation')).toBeVisible()
  // The owner can see that RGOS hears them before the words are final.
  const hearing = page.locator('.listening-now')
  await expect(hearing).toContainText('Listening… speak now')
  await page.evaluate(() =>
    window.voice.onresult({ results: [Object.assign([{ transcript: 'book the' }], { isFinal: false })] }),
  )
  await expect(hearing).toContainText('“book the”')
  await expect(field).toHaveValue('')
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')))
  await expect(btn('Dictate message')).toBeVisible()
  await btn('Dictate message').click()
  await btn('Start').click()
  await btn('Stop dictation').click()
  await expect(field).toHaveValue('Test dictation')
  await expect(btn('Send')).toBeEnabled()
  const attempts = []
  await page.route('**/api/action', (route) => {
    attempts.push(route.request().postDataJSON().requestId)
    return attempts.length === 1 ? route.abort() : route.continue()
  })
  await field.press('Control+Enter')
  await expect(page.locator('.compose-error')).toBeVisible()
  await expect(field).toHaveValue('Test dictation')
  await btn('Dismiss error').click()
  await btn('Send').click()
  await expect(page.getByRole('log')).toContainText('Fixture reply.')
  await page.unroute('**/api/action')
  assert(attempts[0])
  assert.deepEqual(attempts, [attempts[0], attempts[0]])
  await expect(page.getByRole('log').locator('article.mine')).toHaveCount(1)
  await btn('Chat tools').click()
  await item('Copy private link').click()
  await expect.poll(() => page.evaluate(() => window.lastCopy)).toBe(url)
  await btn('Chat tools').click()
  const download = page.waitForEvent('download')
  await item('Export conversation').click()
  const exported = await download
  assert.equal(exported.suggestedFilename(), name + '.txt')
  assert.match(await readFile(await exported.path(), 'utf8'), /Test dictation[\s\S]*Fixture reply\./)
  await btn('Message actions').first().press('Enter')
  await item('Copy message').click()
  await expect.poll(() => page.evaluate(() => window.lastCopy)).toBe('Test dictation')
  await btn('Chat tools').click()
  await item('Settings').click()
  await tab('Usage')
  await expect(dialog).toContainText('Completed1')
  const chart = dialog.locator('.wu')
  await expect(chart.locator('.wu-top strong')).toHaveText('1')
  await expect(chart.locator('.wu-legend')).toContainText('You')
  await btn('By bot', chart).click()
  await expect(chart.locator('.wu-legend')).toContainText(name)
  await btn('By routine', chart).click()
  await expect(chart).toContainText('No routines ran this week.')
  await btn('By source', chart).click()
  const week = dialog.getByRole('group', { name: 'Tasks started in the last seven days' })
  await week.getByRole('button').first().click()
  await expect(dialog).toContainText('No tasks match')
  await btn('Show all dates', dialog).click()
  await dialog.getByRole('button', { name: /^Paused/ }).click()
  await expect(dialog).toContainText('No tasks match')
  await dialog.getByRole('button', { name: /^Completed/ }).click()
  await week.getByRole('button').last().click()
  await expect(dialog).toContainText('Test dictation')
  const stamp = dialog.locator('.usage-stamp')
  await expect(stamp).toContainText('Completed')
  assert(await stamp.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
  await capture('usage')
  await dialog.getByRole('button', { name: /Test dictation/ }).click()
  await expect(page.locator('article[aria-current=location]')).toContainText('Test dictation')
  await page.keyboard.press('Escape')
  for (const command of ['Shared computer', 'Connect apps']) {
    await btn('Chat tools').click()
    await item(command).click()
    await expect(dialog).toHaveAccessibleName('Connect apps')
    await escape()
  }
  await btn('Model for this message').click()
  await item('Default and fallback order').click()
  await expect(dialog).toHaveAccessibleName('Bot settings')
  await escape()
  await btn('Model for this message').click()
  await item('Connect subscriptions').click()
  await expect(dialog).toHaveAccessibleName('Connect apps')
  await escape()

  ready = true
  await page.reload()
  await btn('Conversations').click()
  await btn('New conversation').click()
  await btn('New group').click()
  await page.getByLabel('Group name').fill(title)
  await btn(name, dialog).press('Space')
  await expect(btn('Create group')).toBeDisabled()
  for (let i = 1; i <= 9; i++) await btn('Bot ' + i, dialog).click()
  await expect(btn('Bot 10', dialog)).toBeDisabled()
  await btn('Bot 9', dialog).click()
  await expect(btn('Bot 10', dialog)).toBeEnabled()
  await btn('Create group').click()
  await expect(page.locator('.who strong')).toHaveText(title)
  await capture('group')
  await btn('View members').click()
  await capture('members')
  await escape()
  await btn('Reply to').click()
  await capture('recipients')
  await item(name).click()
  await btn('Model for this message').click()
  await expect(item('Grok')).toHaveCount(0)
  await item('Claude').click()
  await field.fill('Tall message\n'.repeat(90))
  await btn('Send').click()
  await expect(page.getByRole('log')).toContainText('Fixture reply.')
  await page.locator('.stream').evaluate((el) => (el.scrollTop = 150))
  await capture('scrolled')
  await checkHeader()
  await page.setViewportSize({ width: 1280, height: 800 })
  await capture('desktop-group')
  await checkHeader()
  await btn('Members').click()
  await btn(name, dialog).click()
  await expect(page).toHaveURL(url)
  // A genuine touch context checks soft-keyboard behavior and device isolation.
  const phone = await browser.newPage({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    serviceWorkers: 'block',
  })
  phone.on('pageerror', (e) => errors.push(e.message))
  await phone.addInitScript(fakeInputs)
  await phone.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: async () => {
          throw Error('Clipboard blocked by fixture')
        },
      },
    })
  })
  await phone.route('**/*', (route) =>
    new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
  )
  await phone.goto(url)
  await btn('Chat tools', phone).tap()
  await phone.getByRole('menuitem', { name: 'Settings' }).tap()
  await phone.setViewportSize({ width: 320, height: 568 })
  await btn('Check devices', phone).tap()
  await btn('Allow microphone access', phone).tap()
  const headset = phone.getByRole('radio', { name: 'Studio headset' })
  await headset.tap()
  await expect(headset).toBeChecked()
  if (process.env.RGOS_SCREENSHOTS)
    await phone.screenshot({
      path: process.env.RGOS_SCREENSHOTS + '/settings-microphone-phone.png',
      animations: 'disabled',
    })
  assert.equal(await phone.evaluate(() => window.fakeInputs.live), 0)
  await phone.setViewportSize({ width: 390, height: 844 })
  const theme = phone.getByRole('combobox', { name: 'Theme' })
  await expect(phone.getByRole('switch', { name: 'Check spelling while typing' })).toBeChecked()
  await theme.tap()
  await phone.getByRole('option', { name: 'Light' }).tap()
  await btn('Close', phone).tap()
  await expect(phone.locator('html')).toHaveAttribute('data-theme', 'light')
  const mobileInput = phone.getByLabel('Message', { exact: true })
  await mobileInput.fill('First line')
  await mobileInput.press('Enter')
  await expect(mobileInput).toHaveValue('First line\n')
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  // A short landscape phone must be able to reach the last menu item and
  // scroll the settings pane without scrolling the underlying conversation.
  const phoneDialog = phone.getByRole('dialog')
  const touchCapture = async (name) => {
    if (process.env.RGOS_SCREENSHOTS)
      await phone.screenshot({
        animations: 'disabled',
        path: process.env.RGOS_SCREENSHOTS + '/settings-' + name + '.png',
      })
    const overflow = await phone.evaluate(() =>
      Array.from(
        document.querySelectorAll(
          'html,.rail-list,.chat-head,.stream,.composer,.menu,.rp-page,.rp-title,.rp-body',
        ),
      )
        .filter((e) => e.scrollWidth > e.clientWidth + 1)
        .map((e) => [e.className, e.clientWidth, e.scrollWidth]),
    )
    assert.deepEqual(overflow, [], name)
  }
  for (const [width, height] of [
    [320, 480],
    [568, 320],
    [844, 390],
  ]) {
    await phone.setViewportSize({ width, height })
    await btn('Chat tools', phone).tap()
    const menu = phone.getByRole('menu')
    await expect(menu).toBeInViewport({ ratio: 0.98 })
    const settings = menu.getByRole('menuitem', { name: 'Settings' })
    await settings.scrollIntoViewIfNeeded()
    await expect(settings).toBeInViewport({ ratio: 0.95 })
    await touchCapture('menu-' + width)
    await settings.tap()
    const install = phoneDialog.getByRole('heading', { name: 'Install on iPhone' })
    await install.scrollIntoViewIfNeeded()
    await expect(install).toBeInViewport()
    await touchCapture('scroll-' + width)
    await btn('Copy version', phoneDialog).tap()
    const manual = phoneDialog.getByRole('textbox', { name: 'Version to copy' })
    await expect(manual).toHaveValue(version)
    await expect(manual).toBeFocused()
    assert(
      await manual.evaluate(
        (el) => el.readOnly && el.selectionStart === 0 && el.selectionEnd === el.value.length,
      ),
    )
    await touchCapture('about-fallback-' + width)
    await btn('Connections', phoneDialog.getByRole('navigation')).tap()
    await expect(phoneDialog).toHaveAccessibleName('Connections')
    await btn('Close', phoneDialog).tap()
    await btn('Model for this message', phone).tap()
    const last = menu.getByRole('menuitem', { name: 'Connect subscriptions' })
    await last.scrollIntoViewIfNeeded()
    await expect(last).toBeInViewport()
    await touchCapture('model-' + width)
    await phone.keyboard.press('Escape')
    await expect(mobileInput).toHaveValue('First line\n')
  }
  // Drive the app's existing registration listeners without requesting any
  // real browser install, update, service worker replacement or account.
  await page.addInitScript(() => {
    const service = new EventTarget()
    const registered = new EventTarget()
    service.controller = registered.active = { scriptURL: new URL('/sw.js', location.origin).href }
    service.register = service.getRegistration = async () => registered
    service.ready = Promise.resolve(registered)
    window.checks = 0
    registered.update = async () => {
      window.checks++
      if (window.checks === 1) throw Error('Fixture offline')
      if (window.checks !== 3) return
      const incoming = new EventTarget()
      window.applied = 0
      incoming.postMessage = () => {
        window.applied++
      }
      window.lateUpdate = () => service.dispatchEvent(new Event('controllerchange'))
      registered.installing = incoming
      registered.dispatchEvent(new Event('updatefound'))
      setTimeout(() => {
        registered.installing = null
        registered.waiting = incoming
        incoming.state = 'installed'
        incoming.dispatchEvent(new Event('statechange'))
      }, 10)
    }
    Object.defineProperty(navigator, 'serviceWorker', { value: service, configurable: true })
  })
  await page.goto(url)
  await field.fill('Draft while checking for updates')
  await open()
  const check = btn('Check for updates', dialog)
  await expect(check).toBeVisible()
  assert.equal(await page.evaluate(() => window.checks), 0)
  await check.click()
  await expect(dialog).toContainText('Couldn’t check this host')
  await check.click()
  await expect(dialog).toContainText('No newer app version found on this host.')
  await check.click()
  await expect(dialog).toContainText('Close Settings and choose Update available.')
  await capture('about-update')
  await escape()
  await btn('Update available').click()
  await expect(dialog).toHaveAccessibleName('Update RGOS?')
  await btn('Keep working', dialog).click()
  await expect(field).toHaveValue('Draft while checking for updates')
  assert.equal(await page.evaluate(() => window.checks), 3)
  await btn('Update available').click()
  await btn('Reload and update', dialog).click()
  await expect(btn('Updating…', dialog)).toBeDisabled()
  await expect(btn('Keep working', dialog)).toBeDisabled()
  await expect(btn('Try again', dialog)).toBeEnabled({ timeout: 16000 })
  assert.equal(await page.evaluate(() => window.applied), 1)
  await btn('Keep working', dialog).click()
  await page.evaluate(() => window.lateUpdate())
  await expect(field).toHaveValue('Draft while checking for updates')
  assert.equal(await page.evaluate(() => window.applied), 1)
  assert.deepEqual(errors, [])
  console.log(
    'PASS  Settings, exact microphone choice, version copy and fallback, guarded app checks, preferences, keyboard, offline retry, dictation stub, export, bot and group limits in ' +
      (wk ? 'WebKit' : 'Chrome'),
  )
} finally {
  await browser?.close()
  server.closeAllConnections()
  server.close()
  runtime.close()
}
