// Exercise the production launch checks entirely on loopback. Every endpoint
// that could visit a cloud service or prompt for permission is a test failure.
import { chromium, expect, webkit } from '@playwright/test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { join } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { createApp } from '../../rgos/server/http.mjs'
import { createRuntime } from '../../rgos/server/runtime.mjs'

const wk = process.env.RGOS_WEBKIT === '1'
const routes = ['computer/setup', 'integrations', 'team-tasks', 'visuals', 'ocr'].map(
  (path) => '/api/' + path,
)
const errors = [],
  checks = []
const hidden = 'workspace-and-member-details-must-stay-private'
const forbidden = () => {
  errors.push('Unexpected active probe or mutation')
  throw Error(hidden)
}
let configured = false,
  deny = false,
  remote = false
const runtime = createRuntime({
  path: ':memory:',
  memoryOptions: { env: {} },
  availability: async () => ({
    claude: { ready: true },
    chatgpt: { ready: true },
    grok: { ready: false },
    gemini: { ready: false },
  }),
  runWithFallback: forbidden,
})
const { threadId } = await runtime.action({ type: 'createBot', name: 'Dara', order: ['chatgpt'] })
await runtime.action({ type: 'createBot', name: 'Sam', order: ['claude'] })
const server = createApp({
  runtime: {
    ...runtime,
    async snapshot(...args) {
      const state = await runtime.snapshot(...args)
      state.providers = {
        ...state.providers,
        chatgpt: { ready: true, quotaHold: { since: Date.now() - 5000 }, reason: hidden },
      }
      return {
        ...state,
        storage: remote
          ? { state: 'ok', freeBytes: 32 * 2 ** 30 }
          : { state: 'critical', freeBytes: 2 ** 29 },
      }
    },
  },
  subscribe: () => () => {},
  push: { publicKey: null },
  dist: process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url)),
  phone: { active: () => true, action: forbidden },
  macAlerts: true,
  computer: forbidden,
  subscriptions: { status: forbidden },
  integrations: {
    get configured() {
      return configured
    },
    action: forbidden,
  },
  work: {
    status: () => ({ mode: 'local', workspace: hidden, scope: hidden }),
    action: forbidden,
  },
  visuals: { status: () => ({ styles: ['illustration'] }), image: forbidden },
  ocr: { available: true, read: forbidden },
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
let browser
try {
  browser = wk ? await webkit.launch() : await chromium.launch({ headless: true })
  const desktop = { width: 1280, height: 820 },
    phone = { width: 320, height: 620 }
  const page = await browser.newPage({
    viewport: desktop,
    hasTouch: true,
    isMobile: true,
    serviceWorkers: 'block',
    reducedMotion: 'reduce',
    colorScheme: 'dark',
  })
  page.setDefaultTimeout(6500)
  page.on('pageerror', (e) => errors.push(e.message))
  await page.addInitScript(() => {
    // Recording and speech recognition can be available independently.
    const speechOnly = sessionStorage.getItem('test-speech-only') === '1'
    Object.defineProperties(window, {
      SpeechRecognition: { configurable: true, value: undefined },
      webkitSpeechRecognition: { configurable: true, value: speechOnly ? class {} : undefined },
      MediaRecorder: { configurable: true, value: speechOnly ? undefined : class {} },
    })
    if (typeof Notification === 'function')
      Object.defineProperty(Notification, 'requestPermission', {
        value: () => {
          throw Error('Unexpected notification prompt')
        },
      })
    Object.defineProperty(navigator, 'mediaDevices', {
      value: {
        getUserMedia() {
          throw Error('Unexpected microphone prompt')
        },
      },
    })
  })
  await page.context().route('**/*', async (route) => {
    const req = route.request(),
      url = new URL(req.url())
    // Drafts are kept by default. Their key request carries no text or files.
    if (req.url() === origin + '/api/draft-recovery' && req.postData() === '{"action":"unlock"}')
      return route.continue()
    if (url.origin !== origin || req.method() !== 'GET') {
      errors.push('Unexpected external or non-GET request ' + url.pathname)
      return route.abort()
    }
    if (url.pathname === '/api/state' && remote) {
      const response = await route.fetch()
      const json = await response.json()
      delete json.macAlerts
      delete json.canPair
      delete json.sharing
      return route.fulfill({ response, json: { ...json, remote: true, phoneAlerts: false } })
    }
    if (routes.includes(url.pathname)) {
      checks.push(url.pathname)
      if (deny && url.pathname === '/api/team-tasks')
        return route.fulfill({ status: 403, json: { error: hidden } })
    } else if (url.pathname.startsWith('/api/') && !['/api/state', '/api/events'].includes(url.pathname)) {
      errors.push('Unexpected API ' + url.pathname)
      return route.abort()
    }
    return route.continue()
  })
  const panel = (name) => page.getByRole('dialog', { name, exact: true })
  const general = panel('General'),
    report = panel('Launch checks')
  const button = (name, root = report) => root.getByRole('button', { name, exact: true })
  const row = (title) => report.locator('.rd-line').filter({ has: page.getByText(title, { exact: true }) })
  async function capture(name, root = report) {
    await page.evaluate(() => document.fonts.ready)
    const overflow = await root.evaluate((el) =>
      [el, ...el.querySelectorAll('.rp-body,.rp-page,.rd-name,.rd-group,button')]
        .filter(
          (n) =>
            n.scrollWidth > n.clientWidth + 1 ||
            n.getBoundingClientRect().right > innerWidth + 1 ||
            n.getBoundingClientRect().left < -1,
        )
        .map((n) => n.className),
    )
    assert.deepEqual(overflow, [], name + ' overflows')
    if (process.env.RGOS_SCREENSHOTS)
      await page.screenshot({
        animations: 'disabled',
        path: join(process.env.RGOS_SCREENSHOTS, 'readiness-' + name + (wk ? '-wk' : '') + '.png'),
      })
  }
  async function settings() {
    await button('Chat tools', page).tap()
    await page.getByRole('menuitem', { name: 'Settings', exact: true }).tap()
    await expect(general).toBeVisible()
  }
  async function check(trigger = button('Launch checks', general)) {
    const before = checks.length
    await trigger.tap()
    await expect(report).toBeVisible()
    await expect(report.getByRole('status')).toContainText(
      deny ? '1 host check unavailable' : 'Host settings checked',
    )
    assert.deepEqual(checks.slice(before).sort(), [...routes].sort())
    await expect(report).not.toContainText(hidden)
  }
  await page.goto(origin + '/n/' + threadId)
  await settings()
  await capture('entry', general)
  assert.equal(checks.length, 0)
  await check()
  await expect(row('Shared server')).toContainText('Configured')
  await expect(report).toContainText('Private setup · one owner')
  await expect(row('Host storage')).toContainText('Critical')
  await expect(row('Claude')).toContainText('Signed in')
  await expect(row('ChatGPT')).toContainText('Signed in · Usage hold')
  await expect(row('Grok')).toContainText('Not connected')
  await expect(row('Bot access')).toContainText('1 without an available model')
  await expect(row('Team tasks')).toContainText('Private board')
  await expect(row('Team knowledge')).toHaveCount(0)
  await expect(row('Studio export')).toHaveCount(0)
  await expect(row('Video from scenes')).toHaveCount(0)
  await expect(row('Image Playground')).toContainText('Styles detected')
  await expect(row('Document scan')).toContainText('Reader installed')
  await expect(row('Voice notes')).toContainText('Browser support')
  await expect(row('Dictation and calls')).toContainText('Unavailable')
  await expect(row('iPhone sharing')).toContainText('Sharing active')
  await expect(row('Mac alert support')).toContainText('Available')
  await capture('desktop')
  configured = true
  deny = true
  await check(button('Check again'))
  await expect(row('Team tasks')).toContainText('Unknown')
  await expect(row('Shared server')).toContainText('Configured')
  await expect(row('Composio')).toContainText('Configured')
  await expect(row('Image Playground')).toContainText('bot avatar')
  deny = false
  await check(button('Check again'))
  await expect(row('Team tasks')).toContainText('Private board')
  await row('Composio').scrollIntoViewIfNeeded()
  await capture('configured')
  await button('Review connections').focus()
  await page.keyboard.press('Enter')
  await expect(panel('Connections')).toBeVisible()
  await expect(panel('Connections').getByRole('heading', { name: 'Connections', exact: true })).toBeFocused()
  await button('General', panel('Connections')).tap()
  await check()
  await button('View iPhone setup').tap()
  await expect(button('Manage iPhone', general)).toBeFocused()
  await expect(button('Manage iPhone', general)).toBeInViewport()
  await page.setViewportSize(phone)
  await check()
  await capture('narrow')
  await button('View alert settings').tap()
  await expect(panel('Permissions')).toBeVisible()
  await button('Close', panel('Permissions')).tap()
  remote = true
  await page.emulateMedia({ colorScheme: 'light' })
  await page.evaluate(() => sessionStorage.setItem('test-speech-only', '1'))
  await page.evaluate(() => localStorage.setItem('rgos.preferences.v1', JSON.stringify({ theme: 'light' })))
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
  await settings()
  await check()
  await expect(row('Access')).toContainText('Paired device')
  await expect(row('Voice notes')).toContainText('Unavailable')
  await expect(row('Dictation and calls')).toContainText('Browser support')
  await expect(row('Host storage')).toContainText('32.0 GiB free')
  await expect(row('iPhone sharing')).toContainText('Paired')
  await expect(row('Mac alert support')).toHaveCount(0)
  await expect(button('View iPhone setup')).toHaveCount(0)
  await expect(row('Image Playground')).toContainText('Mac only')
  await row('iPhone sharing').scrollIntoViewIfNeeded()
  await capture('paired')
  await page.setViewportSize({ width: 667, height: 320 })
  await button('Review bot access').scrollIntoViewIfNeeded()
  await capture('landscape')
  await button('Review bot access').tap()
  await expect(panel('Bots')).toBeVisible()
  assert.deepEqual(errors, [])
  console.log(
    'PASS',
    wk ? 'WebKit' : 'Chrome',
    'private launch checks, passive GET allowlist, quota and storage warnings, unavailable checks, app links, paired and narrow layouts.',
  )
} finally {
  await browser?.close()
  server.closeAllConnections()
  server.close()
  runtime.close()
}
