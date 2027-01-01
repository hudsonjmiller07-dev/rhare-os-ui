// The same in-memory scheduler as the server, driven by a test clock.
// No external services, logins, messages or real scheduled jobs.
import { chromium, expect, webkit } from '@playwright/test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { createApp } from '../../rgos/server/http.mjs'
import { createRuntime } from '../../rgos/server/runtime.mjs'
import { PROVIDERS } from '../../rgos/server/providers.mjs'

let clock = Date.parse('2027-04-01T08:00:00Z')
const changes = new Set()
const runs = []
const runtime = createRuntime({
  path: ':memory:',
  memoryOptions: { env: {} },
  routineOptions: { now: () => clock },
  availability: async () => Object.fromEntries(PROVIDERS.map((id) => [id, { ready: true }])),
  runWithFallback: async ([provider], prompt) => {
    runs.push({ provider, prompt })
    return { provider, text: 'Scheduled fixture answer.', attempts: [] }
  },
  onChange: () => changes.forEach((fn) => fn()),
})
const server = createApp({
  runtime,
  subscribe(fn) {
    changes.add(fn)
    return () => changes.delete(fn)
  },
  push: { publicKey: null },
  dist: process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url)),
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
const alice = await runtime.action({ type: 'createBot', name: 'Alice', order: ['claude'] })
const bob = await runtime.action({ type: 'createBot', name: 'Bob', order: ['gemini'] })
const group = await runtime.action({ type: 'createGroup', botIds: [alice.botId, bob.botId], title: 'Group' })
const snapshot = async () => (await runtime.snapshot()).routines
const tick = async (iso) => {
  clock = Date.parse(iso)
  await runtime.tick(runtime.action)
}
let browser
try {
  const wk = process.env.RGOS_WEBKIT === '1'
  browser = await (wk ? webkit : chromium).launch({ headless: true })
  const page = await browser.newPage({
    viewport: { width: 375, height: 740 },
    isMobile: true,
    hasTouch: true,
    timezoneId: 'UTC',
    serviceWorkers: 'block',
  })
  page.setDefaultTimeout(6000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.context().route('**/*', (route) => {
    if (new URL(route.request().url()).origin === origin) return route.continue()
    errors.push('Unexpected external request')
    return route.abort()
  })
  const dialog = page.getByRole('dialog')
  const button = (name) => dialog.getByRole('button', { name, exact: true })
  const open = async () => {
    // In a wide window these open from the details panel.
    const tools = page.getByRole('button', { name: 'Chat tools' })
    if (page.viewportSize().width >= 700) await page.getByRole('button', { name: 'Bot details' }).first().tap()
    await tools.tap()
    await page.getByRole('menuitem', { name: 'Routines' }).tap()
    await expect(dialog).toHaveAccessibleName('Routines')
  }
  async function capture(label) {
    if (process.env.RGOS_SCREENSHOTS)
      await page.screenshot({
        animations: 'disabled',
        path: process.env.RGOS_SCREENSHOTS + '/routine-' + label + '.png',
      })
    assert(await dialog.locator('.rp-body').evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
  }
  const title = 'Morning brief'
  const prompt = 'Review the project ledger.'
  const approval = dialog.getByRole('checkbox', { name: /Approve this recurring message to Alice/ })
  const save = button('Save changes')
  const schedule = button('Schedule message')
  const toggle = dialog.getByRole('switch', { name: title })
  const edit = button('Edit ' + title)
  const repeat = dialog.getByRole('combobox', { name: 'Repeat', exact: true })
  const time = dialog.getByLabel('Time', { exact: true })
  const zone = dialog.getByRole('combobox', { name: 'Time zone', exact: true })
  const firstChat = origin + '/n/' + alice.threadId
  await page.goto(origin + '/n/' + group.threadId)
  await page.getByRole('button', { name: 'Chat tools' }).click()
  await expect(page.getByRole('menuitem', { name: 'Routines' })).toHaveCount(0)
  await page.goto(firstChat)
  const draft = page.getByLabel('Message', { exact: true })
  await draft.fill('Unsent draft')
  await open()
  await capture('empty')
  await button('New routine').tap()
  await expect(schedule).toBeDisabled()
  await expect(approval).toBeDisabled()
  await dialog.getByRole('textbox', { name: 'Name', exact: true }).fill(title)
  await dialog.getByRole('textbox', { name: 'Message', exact: true }).fill(prompt)
  await expect(repeat).toHaveValue('daily')
  await time.fill('08:01')
  await expect(zone).toHaveValue('UTC')
  await approval.check()
  await expect(schedule).toBeEnabled()
  await repeat.selectOption('weekly')
  await expect(approval).not.toBeChecked()
  await dialog.getByRole('combobox', { name: 'Day', exact: true }).selectOption('4')
  await approval.check()
  await zone.selectOption('America/New_York')
  await expect(schedule).toBeDisabled()
  await time.fill('04:01')
  await approval.check()
  await capture('weekly')
  assert.deepEqual(await snapshot(), [])
  // Lose the HTTP response after the server commits. Retry cannot duplicate.
  const attempts = []
  await page.route('**/api/action', async (route) => {
    const data = route.request().postDataJSON()
    attempts.push(data)
    if (attempts.length === 1) {
      await route.fetch()
      return route.abort()
    }
    return route.continue()
  })
  await schedule.tap()
  await expect(dialog.getByRole('alert')).toBeVisible()
  await expect(dialog.getByRole('textbox', { name: 'Message', exact: true })).toHaveValue(prompt)
  await schedule.tap()
  await expect(toggle).toBeChecked()
  await page.unroute('**/api/action')
  assert.equal(attempts.length, 2)
  assert.equal(attempts[0].requestId, attempts[1].requestId)
  assert.deepEqual(attempts[0].models, ['claude'])
  assert.equal((await snapshot()).length, 1)
  assert.equal((await snapshot())[0].nextAt, Date.parse('2027-04-01T08:01:00Z'))
  assert.equal(runs.length, 0)
  await expect(dialog).toContainText('Every Thursday at 04:01')
  await tick('2027-04-01T08:01:00Z')
  await expect(dialog).toContainText('Last · Completed')
  assert.equal(runs.length, 1)
  assert.equal(runs[0].provider, 'claude')
  assert(runs[0].prompt.includes(prompt))
  await toggle.tap()
  await expect(toggle).not.toBeChecked()
  await edit.tap()
  await repeat.selectOption('weekdays')
  await expect(save).toBeDisabled()
  await approval.check()
  await save.tap()
  await expect(toggle).not.toBeChecked()
  await tick('2027-04-02T08:01:00Z')
  assert.equal(runs.length, 1)
  await toggle.tap()
  await expect(toggle).toBeChecked()
  assert.equal((await snapshot())[0].nextAt, Date.parse('2027-04-05T08:01:00Z'))
  await capture('active')
  await button('Close').tap()
  await expect(draft).toHaveValue('Unsent draft')
  await expect(page.getByRole('log')).toContainText('Scheduled fixture answer.')
  await page.goto(origin + '/n/' + bob.threadId)
  await open()
  await expect(edit).toHaveCount(0)
  await button('Close').tap()
  await page.keyboard.press('Control+k')
  const search = page.getByRole('combobox', { name: 'Search chats' })
  await search.fill('ledger')
  await page.getByRole('option', { name: /Morning brief/ }).tap()
  await expect(page).toHaveURL(firstChat)
  await expect(dialog).toHaveAccessibleName('Edit routine')
  await expect(dialog.getByRole('textbox', { name: 'Message', exact: true })).toHaveValue(prompt)
  await expect(approval).not.toBeChecked()
  await approval.check()
  await runtime.action({ type: 'updateBot', botId: alice.botId, name: 'Alice', order: ['claude', 'gemini'] })
  await expect(approval).not.toBeChecked()
  await expect(dialog).toContainText('Claude → Gemini')
  await expect(save).toBeDisabled()
  await button('Routines').click()
  await tick('2027-04-05T08:02:00Z')
  await expect(toggle).not.toBeChecked()
  await expect(dialog).toContainText('Models changed')
  await toggle.tap()
  await expect(dialog.getByRole('alert')).toContainText('confirm')
  await edit.tap()
  await approval.check()
  await save.tap()
  await expect(toggle).not.toBeChecked()
  await toggle.tap()
  await expect(toggle).toBeChecked()
  await tick('2027-04-06T09:03:00Z')
  await expect(dialog).toContainText('Last · Missed')
  assert.equal(runs.length, 1)
  await page.setViewportSize({ width: 1280, height: 800 })
  await dialog.locator('summary').click()
  await capture('history')
  await page.reload()
  await open()
  await expect(toggle).toBeChecked()
  await expect(dialog).toContainText('Last · Missed')
  assert.deepEqual(errors, [])
  console.log(
    'PASS: direct-chat routines, explicit approval, timezone, retries, fake clock runs, weekdays, history, search, pause and model changes.',
  )
} finally {
  await browser?.close()
  server.closeAllConnections()
  server.close()
  runtime.close()
}
