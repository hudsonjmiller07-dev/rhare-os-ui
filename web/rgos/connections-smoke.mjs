// Exercise the built phone UI and real request handling with in-memory fakes.
// No provider CLI, Terminal or external network is required.
import { chromium, expect, webkit } from '@playwright/test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { createApp } from '../../rgos/server/http.mjs'
import { createRuntime } from '../../rgos/server/runtime.mjs'
import { PROVIDERS, binaries } from '../../rgos/server/providers.mjs'

let enabled = false
let signedIn = true
const configured = {}
const ended = Date.now() - 60_000
const actions = []
let signIn
function providerStatus() {
  return {
    canLaunch: true,
    signIn,
    providers: PROVIDERS.map((id) => ({
      id,
      client: binaries[id],
      installed: id !== 'grok',
      managed: false,
      enabled: id === 'chatgpt' && enabled,
      needsModel: id === 'grok' || id === 'gemini',
      model: '',
      installUrl: '/unused',
      ...configured[id],
    })),
  }
}
const subscriptions = {
  status: providerStatus,
  action(data) {
    assert.equal(data.provider, 'chatgpt')
    assert(!Object.hasOwn(data, 'method'))
    actions.push(data.action)
    switch (data.action) {
      case 'connect':
        assert.deepEqual(data, { action: 'connect', provider: 'chatgpt', confirmed: true })
        signIn = { ticket: crypto.randomUUID(), provider: 'chatgpt', phase: 'browser' }
        break
      case 'cancelSignIn':
        assert.equal(data.ticket, signIn.ticket)
        signIn.phase = 'cancelled'
        break
      case 'disable':
        enabled = false
        break
      case 'check':
        assert.deepEqual(data, { action: 'check', provider: 'chatgpt' })
        signedIn = !signedIn
        break
      default:
        assert.fail('Unexpected subscription action')
    }
    return providerStatus()
  },
}
import { hostComputer } from '../../rgos/server/computer.mjs'
const computer = hostComputer({directory:process.cwd(),provider:'Hetzner'})
const runtime = createRuntime({
  path: ':memory:',
  memoryOptions: { env: {} },
  availability: async () =>
    Object.fromEntries(
      PROVIDERS.map((id) => [
        id,
        {
          ready: configured[id]?.enabled ?? (id === 'chatgpt' && enabled && signedIn),
          reason: 'Offline test',
          ...(id === 'chatgpt' ? { lastAttempt: { outcome: 'quota', ended } } : {}),
        },
      ]),
    ),
  runWithFallback: async () => assert.fail('Setup must not run a model'),
})
const server = createApp({
  runtime,
  subscriptions,
  computer,
  push: { publicKey: null },
  dist: process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url)),
  subscribe: () => () => {},
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const url = 'http://127.0.0.1:' + server.address().port
let browser
try {
  browser =
    process.env.RGOS_WEBKIT === '1'
      ? await webkit.launch({ headless: true })
      : await chromium.launch({ headless: true })
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    serviceWorkers: 'block',
  })
  page.setDefaultTimeout(7000)
  const errors = []
  await page.context().route('**/*', (route) => {
    if (new URL(route.request().url()).origin === url) return route.continue()
    errors.push('Unexpected external request')
    return route.abort()
  })
  page.on('pageerror', (err) => errors.push(err.message))
  page.on('response', (res) => {
    if (res.status() >= 400) errors.push(res.status() + ' ' + new URL(res.url()).pathname)
  })
  const dialog = page.getByRole('dialog', { name: 'Connect apps' })
  const model = dialog.getByRole('region', { name: 'Configured model' })
  const btn = (name) => dialog.getByRole('button', { name, exact: true })
  const search = dialog.getByRole('searchbox', { name: 'Search apps' })
  const portrait = async () =>
    assert(
      await dialog.evaluate(
        (el) =>
          [el, ...el.querySelectorAll('.ca-scroll,.ca-configured,.ca-configured b')].every(
            (node) => node.scrollWidth <= node.clientWidth + 1,
          ) && document.documentElement.scrollWidth <= window.innerWidth,
      ),
    )
  async function screenshot(name) {
    if (process.env.RGOS_SCREENSHOTS)
      await page.screenshot({
        animations: 'disabled',
        path: process.env.RGOS_SCREENSHOTS + '/connections-' + name + '.png',
      })
  }

  await page.goto(url)
  await page.getByRole('button', { name: 'Connect apps', exact: true }).first().click()
  await expect(btn('Connect ChatGPT')).toBeVisible()
  await expect(btn('Manage Computer')).toBeVisible()
  await portrait()
  await screenshot('catalog')
  await search.fill('OpenAI')
  await expect(btn('Connect ChatGPT')).toBeVisible()
  await expect(btn('Connect Claude')).toHaveCount(0)
  await search.fill('unknown app')
  await btn('Show all apps').click()
  await expect(search).toHaveValue('')
  await btn('Subscriptions').click()
  await expect(btn('Manage Computer')).toHaveCount(0)
  await btn('Connect ChatGPT').click()
  await expect(dialog.getByText('Limit reached')).toHaveCount(0)
  await expect(model).toHaveCount(0)
  await expect(dialog).toContainText('Codex can use existing credits')
  const plan = dialog.getByRole('link', { name: 'Check plan rules' })
  await expect(plan).toHaveAttribute('href', /^https:\/\/help\.openai\.com\/en\/articles\/12642688-/)
  await expect(plan).toHaveAttribute('rel', /noreferrer/)
  await expect(btn('Device code')).toHaveCount(0)
  await expect(btn('Open sign-in')).toHaveCount(0)
  await expect(btn('Show command')).toHaveCount(0)
  await expect(dialog).not.toContainText('Terminal')
  await expect(dialog.getByRole('textbox')).toHaveCount(0)
  await expect(btn('Connect ChatGPT')).toBeDisabled()
  await dialog.getByRole('checkbox').check()
  await portrait()
  await screenshot('subscription')
  await btn('Connect ChatGPT').click()
  await expect(dialog.getByRole('status')).toContainText('Finish signing in on your Mac')
  await btn('Cancel sign-in').click()
  await expect(btn('Connect ChatGPT')).toBeDisabled()
  await dialog.getByRole('checkbox').check()
  await btn('Connect ChatGPT').click()
  await expect(btn('Cancel sign-in')).toBeVisible()
  await btn('Connect apps').click()
  await btn('Connect ChatGPT').click()
  await expect(btn('Cancel sign-in')).toBeVisible()
  await screenshot('browser')
  signIn.phase = 'connected'
  enabled = true
  await expect(dialog.getByText('Signed in with Codex')).toBeVisible()
  await expect(model.locator('b')).toHaveText('Official client default')
  await expect(plan).toHaveAttribute('href', /^https:\/\/help\.openai\.com\/en\/articles\/12642688-/)
  await expect(dialog.getByText('Last ChatGPT attempt across all bots')).toBeVisible()
  await expect(dialog.getByText('Limit reached')).toBeVisible()
  await expect(dialog.locator('time')).toHaveAttribute('datetime', new Date(ended).toISOString())
  await expect(dialog.getByText(/Check usage and billing with ChatGPT/)).toBeVisible()
  await page.setViewportSize({ width: 320, height: 640 })
  await screenshot('signed-in')
  await portrait()
  await btn('Check sign-in').tap()
  await expect(dialog.getByText('Check your sign-in')).toBeVisible()
  await expect(model.locator('b')).toHaveText('Official client default')
  await expect(dialog.getByText('Limit reached')).toBeVisible()
  await btn('Check again').tap()
  await expect(dialog.getByText('Signed in with Codex')).toBeVisible()
  await expect(dialog.getByRole('status')).toContainText('Sign-in checked. No task was sent.')
  await expect(dialog.getByText('Limit reached')).toBeVisible()
  await btn('Connect apps').click()
  await btn('Connected').click()
  await expect(btn('Manage ChatGPT')).toContainText('Last attempt · Limit reached')
  await expect(btn('Manage ChatGPT')).toHaveAccessibleDescription(/Signed in with Codex.+Limit reached/)
  await portrait()
  await page.setViewportSize({ width: 390, height: 844 })
  await btn('Manage ChatGPT').click()
  await btn('Disconnect ChatGPT').click()
  await expect(model).toHaveCount(0)
  await expect(btn('Connect ChatGPT')).toBeDisabled()
  await expect(btn('Disconnect ChatGPT')).toHaveCount(0)
  await btn('Connect apps').click()

  await btn('Computers').click()
  await btn('Manage Computer').click()
  await expect(dialog).toContainText('Online')
  await expect(dialog).toContainText('Storage')
  await portrait()
  await screenshot('computer')
  await btn('Close dialog').click()
  await expect(dialog).toHaveCount(0)

  await page.goto(url + '/?connect=apps')
  await expect(search).toBeVisible()
  await btn('Connect Claude').click()
  await expect(btn('Connect Claude Code')).toBeDisabled()
  await expect(dialog).not.toContainText('Terminal')
  await expect(btn('Show command')).toHaveCount(0)
  await screenshot('claude')
  await expect(dialog).toContainText('Claude may charge usage credits')
  await expect(plan).toHaveAttribute('href', /^https:\/\/support\.claude\.com\//)
  await expect(btn('Device code')).toHaveCount(0)
  await expect(dialog.getByRole('textbox')).toHaveCount(0)
  await btn('Connect apps').click()
  await btn('Connect Gemini').click()
  await expect(dialog).toContainText('Standard Workspace alone')
  await expect(plan).toHaveAttribute('href', 'https://antigravity.google/docs/plans/')
  await expect(dialog.getByRole('textbox')).toHaveCount(0)
  await expect(dialog.getByRole('button', { name: 'Connect Gemini' })).toBeDisabled()
  await dialog.getByRole('checkbox').check()
  await expect(dialog.getByRole('button', { name: 'Connect Gemini' })).toBeEnabled()
  await btn('Connect apps').click()
  await btn('Connect Grok').click()
  await expect(dialog.getByRole('link', { name: 'Get Grok Build' })).toHaveAttribute('href', '/unused')
  await expect(btn('Open sign-in')).toHaveCount(0)
  await btn('Check again').click()
  await expect(dialog.getByRole('alert')).toContainText('Client not found yet')
  await btn('Close dialog').click()

  await page.goto(url + '/?connect=computer')
  await expect(dialog).toContainText('Hetzner')
  await btn('Refresh computer').click()
  await expect(dialog).toContainText('Memory')
  // Exercise saved selections separately from sign-in and historical usage.
  // Use the maximum permitted ID length to catch narrow-screen overflow.
  const gemini = 'gemini-' + 'a'.repeat(93)
  const grok = 'grok-1234.56-example'
  Object.assign(configured, {
    chatgpt: { enabled: true },
    claude: { enabled: true, managed: true },
    gemini: { enabled: true, model: gemini },
    grok: { installed: true, enabled: true, managed: true, model: grok },
  })
  for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height: width === 320 ? 640 : 820 })
    await page.goto(url + '/?connect=apps')
    for (const [name, value, link] of [
      ['ChatGPT', 'Official client default', /^https:\/\/help\.openai\.com\//],
      ['Claude', 'Official client default', /^https:\/\/support\.claude\.com\//],
      ['Gemini', gemini, 'https://antigravity.google/docs/plans/'],
      ['Grok', grok, 'https://docs.grok.com/build/agents-window/models-and-pricing'],
    ]) {
      await btn('Manage ' + name).click()
      await expect(model.locator('b')).toHaveText(value)
      await expect(model).not.toContainText(/attempt|Limit reached/)
      await expect(dialog.getByText('Last ' + name + ' attempt across all bots')).toBeVisible()
      await expect(plan).toHaveAttribute('href', link)
      await expect(plan).toHaveAttribute('rel', /noreferrer/)
      await expect(plan).toBeInViewport()
      if (name === 'Grok' || name === 'Claude') {
        await expect(dialog.getByText('Managed by the host')).toBeVisible()
        await expect(btn('Disconnect ' + name)).toHaveCount(0)
      }
      await portrait()
      await screenshot('configured-' + name + '-' + width)
      await btn('Connect apps').click()
    }
    configured.grok = { installed: true, enabled: false, managed: true, model: '' }
    await page.goto(url + '/?connect=apps')
    await btn('Connect Grok').click()
    await expect(model.locator('b')).toHaveText('No model selected')
    await expect(dialog.getByText('Managed by the host')).toBeVisible()
    await expect(plan).toHaveAttribute('href', 'https://docs.grok.com/build/agents-window/models-and-pricing')
    await expect(dialog.getByRole('textbox')).toHaveCount(0)
    await portrait()
    await screenshot('unselected-' + width)
    configured.grok = { installed: true, enabled: true, managed: true, model: grok }
  }
  assert.deepEqual(actions, [
    'connect',
    'cancelSignIn',
    'connect',
    'check',
    'check',
    'disable',
  ])
  assert.equal(enabled, false)
  assert.deepEqual(errors, [])
  console.log(
    'PASS • Connection search, sign-in, activation, removal, model selections, plan links, deep links, missing client, shared host status.',
  )
} finally {
  await browser?.close()
  server.closeAllConnections()
  server.close()
  runtime.close()
}
