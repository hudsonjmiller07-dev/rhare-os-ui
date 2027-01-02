import { chromium, webkit, expect } from '@playwright/test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { createRuntime } from '../../rgos/server/runtime.mjs'
import { createApp } from '../../rgos/server/http.mjs'

const errors = []
const wk = process.env.RGOS_WEBKIT === '1'
const runtime = createRuntime({
  path: ':memory:',
  memoryOptions: { env: {} },
  availability: async () => ({
    claude: { ready: true },
    gemini: { ready: false },
    grok: { ready: false },
    chatgpt: { ready: false },
  }),
  runWithFallback: async () => {
    errors.push('Unexpected model call')
    throw Error()
  },
})
const server = createApp({
  runtime,
  subscriptions: {
    usage: async () => ({
      checkedAt: Date.now(),
      windows: [
        { label: '5 hours', windowMinutes: 300, usedPercent: 32 },
        { label: 'Weekly', usedPercent: 56 },
      ],
    }),
  },
  subscribe: () => () => {},
  push: { publicKey: null },
  dist: process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url)),
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
const bot = await runtime.action({ type: 'createBot', name: 'Alex', order: ['claude'] })
const targets = [
  ['Subscription usage', 'General', 'Claude usage'],
  ['Launch checks', 'General', 'Setup'],
  ['Appearance', 'General', 'Appearance'],
  ['Typing and sending', 'General', 'Input'],
  ['Recording microphone', 'General', 'Recording microphone'],
  ['Keyboard shortcuts', 'General', 'Navigation'],
  ['Notifications', 'General', 'Notifications'],
  ['Draft recovery', 'General', 'Drafts'],
  ['Install on iPhone', 'General', 'Install on iPhone'],
  ['About RGOS', 'General', 'About'],
  ['Workspace', 'Account', 'Workspace'],
  ['Weekly usage', 'Usage', 'This week'],
  ['Task history', 'Usage', 'Usage'],
  ['Free storage', 'Usage', 'Chat server'],
  ['Bots and groups', 'Bots', 'Bots'],
  ['Import memory', 'Bots', 'Memory'],
  ['Allowed models', 'Permissions', 'Bot access'],
  ['Extra approvals', 'Permissions', 'Bot access'],
  ['Subscriptions', 'Connections', 'Subscriptions'],
  ['Apps and devices', 'Connections', 'Apps and devices'],
]
let browser
async function run(phone) {
  const page = await browser.newPage({
    viewport: phone ? { width: 320, height: 650 } : { width: 1350, height: 880 },
    hasTouch: phone,
    isMobile: phone,
    reducedMotion: 'reduce',
    serviceWorkers: 'block',
  })
  const capture = async (name) => {
    const overflow = await page.evaluate(() =>
      Array.from(
        document.querySelectorAll('.rp-rail,.rp-page,.rp-settings,.pref-find,.pref-searchbar,.rp-row'),
      )
        .filter((el) => el.scrollWidth > el.clientWidth + 1)
        .map((el) => el.className),
    )
    assert.deepEqual(overflow, [])
    if (process.env.RGOS_SCREENSHOTS)
      await page.screenshot({
        path: process.env.RGOS_SCREENSHOTS + '/preferences-' + name + (phone ? '-mobile' : '') + '.png',
      })
  }
  page.on('pageerror', (e) => errors.push(e.message))
  await page.route('**/*', (route) => {
    const req = route.request()
    if (new URL(req.url()).origin !== origin) {
      errors.push('Unexpected external request')
      return route.abort()
    }
    if (/\/api\/team-(?!tasks)/.test(req.url())) errors.push('Unexpected workspace request')
    return route.continue()
  })
  await page.addInitScript(
    (mode) => localStorage.setItem('rgos.preferences.v1', JSON.stringify({ theme: mode })),
    phone ? 'dark' : 'light',
  )
  page.setDefaultTimeout(6000)
  const dialog = page.getByRole('dialog')
  const find = dialog.getByRole('button', { name: 'Find settings', exact: true })
  const box = dialog.getByRole('searchbox', { name: 'Find a setting' })
  const button = (name) => dialog.getByRole('button', { name, exact: true })
  // A saved project choice from a previous release must remain inert.
  await page.addInitScript((id) => {
    const legacy = JSON.stringify({
      selection: { scope: 'old', workspace: 'previous:team', project: 'Retired project' },
      models: 'claude',
    })
    localStorage.setItem('rgos.follow.v1.' + id, legacy)
    sessionStorage.setItem('rgos.follow.v1.' + id, legacy)
  }, bot.threadId)
  await page.goto(origin + '/n/' + bot.threadId)
  await expect(page.locator('.who strong')).toHaveText('Alex')
  const draft = page.getByRole('textbox', { name: 'Message', exact: true })
  await draft.fill('Unsent and private')
  await expect(page.locator('body')).not.toContainText('Retired project')
  await page.keyboard.press('Control+,')
  await expect(dialog).toHaveAccessibleName('General')
  await expect(dialog.getByRole('progressbar')).toHaveCount(2)
  await capture('general')
  if (phone) await find.tap()
  else await page.keyboard.press('Control+f')
  await expect(box).toBeFocused()
  await expect(dialog.locator('[data-destination]')).toHaveCount(targets.length)
  await box.fill('zzzz')
  await expect(dialog).toContainText('No settings found')
  await button('Clear search').click()
  await expect(box).toBeFocused()
  await box.fill('Studio projects')
  await expect(dialog).toContainText('No settings found')
  await box.fill('team memory')
  await expect(dialog).toContainText('No settings found')
  await box.fill('bot')
  await capture('search')
  await box.fill('dark mode')
  await expect(dialog.locator('[data-destination]')).toHaveCount(1)
  await box.press('ArrowDown')
  await expect(dialog.locator('[data-destination="Appearance"]')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(dialog.getByRole('heading', { name: 'Appearance' })).toBeFocused()
  for (const [name, tab, heading] of targets) {
    await find.click()
    await expect(box).toBeFocused()
    await dialog.locator('[data-destination="' + name + '"]').click()
    await expect(dialog).toHaveAccessibleName(tab)
    const target = dialog.getByRole('heading', { name: heading, exact: true }).first()
    await expect(target).toBeFocused()
    await expect(target).toBeInViewport({ ratio: 0.98 })
    assert.ok(
      await target.evaluate((h) => {
        const r = h.getBoundingClientRect()
        return h.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2))
      }),
      'Heading covered after jumping to ' + name,
    )
  }
  // A device without microphone selection must not offer a dead search result.
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'mediaDevices', { value: undefined, configurable: true })
  })
  await button('General').click()
  await expect(dialog.getByRole('heading', { name: 'Recording microphone' })).toHaveCount(0)
  await find.click()
  await expect(dialog.locator('[data-destination]')).toHaveCount(targets.length - 1)
  await box.fill('recording microphone')
  await expect(dialog).toContainText('No settings found')
  await expect(button('Team memory')).toHaveCount(0)
  await button('Close').click()
  await expect(draft).toHaveValue('Unsent and private')
  await page.close()
}
try {
  browser = wk ? await webkit.launch() : await chromium.launch({ headless: true })
  await run(false)
  await run(true)
  assert.deepEqual(errors, [])
  console.log(
    'PASS all ' +
      targets.length +
      ' settings destinations on desktop and phone in ' +
      (wk ? 'WebKit' : 'Chrome'),
  )
} finally {
  await browser?.close()
  server.closeAllConnections()
  server.close()
  runtime.close()
}
