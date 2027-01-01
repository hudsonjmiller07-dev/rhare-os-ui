// Exercise the real owner action and scheduler, without any connected providers.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import process from 'node:process'
import { chromium, expect, webkit } from '@playwright/test'
import { createApp } from '../../rgos/server/http.mjs'
import { createRuntime } from '../../rgos/server/runtime.mjs'
import { PROVIDERS } from '../../rgos/server/providers.mjs'

const wk = process.env.RGOS_WEBKIT === '1'
const clock = Date.parse('2027-06-01T07:00:00Z')
const changes = new Set()
const calls = []
const runtime = createRuntime({
  path: ':memory:',
  memoryOptions: { env: {} },
  routineOptions: { now: () => clock },
  availability: async () => Object.fromEntries(PROVIDERS.map((id) => [id, { ready: true }])),
  runWithFallback: async (order, prompt) => {
    calls.push({ order, prompt })
    return { provider: order[0], text: 'Reserve Tuesday for filming.', attempts: [] }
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
let browser
try {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const base = 'http://127.0.0.1:' + server.address().port
  browser = wk
    ? await webkit.launch({ headless: true })
    : await chromium.launch({ headless: true })
  for (const mobile of [false, true]) {
    const name = mobile ? 'Atlas' : 'Nova'
    const { threadId } = await runtime.action({ type: 'createBot', name, order: ['claude'] })
    const routine = async () => (await runtime.snapshot()).routines.find((r) => r.threadId === threadId)
    const initial = calls.length
    const page = await browser.newPage({
      viewport: mobile ? { width: 320, height: 660 } : { width: 1400, height: 900 },
      isMobile: mobile,
      hasTouch: mobile,
      reducedMotion: 'reduce',
      timezoneId: 'UTC',
      colorScheme: mobile ? 'dark' : 'light',
      serviceWorkers: 'block',
    })
    page.setDefaultTimeout(6500)
    const errors = [],
      requests = []
    page.on('pageerror', (e) => errors.push(e.message))
    await page.route('**/*', async (route) => {
      const req = route.request()
      if (new URL(req.url()).origin !== base) {
        errors.push('Unexpected off-origin request')
        return route.abort()
      }
      if (req.method() === 'POST' && req.url() === base + '/api/action') {
        const p = req.postDataJSON()
        if (p.type === 'runRoutineNow') {
          requests.push(p)
          // Commit the first request and simulate a lost response. A retry
          // in the same review must retrieve the durable original receipt.
          if (requests.length === 1) {
            const response = await route.fetch()
            assert.equal(response.status(), 200)
            await response.dispose()
            return route.abort('failed')
          }
        } else if (!['saveRoutine', 'setRoutinePaused'].includes(p.type)) errors.push(p.type)
      }
      return route.continue()
    })
    const dialog = page.getByRole('dialog')
    const button = (name, parent = dialog) => parent.getByRole('button', { name, exact: true })
    const press = (locator) => (mobile ? locator.tap() : locator.click())
    async function capture(stage) {
      assert.ok(
        await dialog.locator('.rp-body').evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
        stage,
      )
      if (process.env.RGOS_SCREENSHOTS)
        await page.screenshot({
          animations: 'disabled',
          path:
            process.env.RGOS_SCREENSHOTS +
            '/routine-' +
            stage +
            '-' +
            (mobile ? 'phone' : 'desktop') +
            '.png',
        })
    }
    const title = 'Production brief'
    const prompt = 'Review the production calendar and recommend our next filming day.'
    const draft = 'Unsent notes stay in the composer'
    const composer = page.getByRole('textbox', { name: 'Message', exact: true })
    const save = button('Schedule message')
    const approve = dialog.getByRole('checkbox')
    const launch = button('Run now · ' + title)
    const run = button('Run now')
    const card = dialog.getByRole('region', { name: title, exact: true })
    const address = base + '/n/' + threadId
    await page.goto(address)
    await composer.fill(draft)
    // On the Mac these open from the chat's name.
    if (mobile) await press(button('Chat tools', page))
    else await button('Bot details', page).first().click({ button: 'right' })
    await press(page.getByRole('menuitem', { name: 'Routines', exact: true }))
    await press(button('New routine'))
    await dialog.getByLabel('Name', { exact: true }).fill(title)
    await dialog.getByLabel('Message', { exact: true }).fill(prompt)
    await dialog.getByRole('combobox', { name: 'Time zone', exact: true }).selectOption('UTC')
    await dialog.getByRole('combobox', { name: 'Repeat', exact: true }).selectOption('selected')
    for (const day of ['Monday', 'Wednesday', 'Friday']) await press(button(day))
    await expect(approve).toBeDisabled()
    await expect(dialog).toContainText('Pick at least one day')
    await press(button('Monday'))
    await press(approve)
    await expect(save).toBeEnabled()
    await press(button('Thursday'))
    await expect(approve).not.toBeChecked()
    await expect(save).toBeDisabled()
    await press(approve)
    await capture('days')
    await press(save)
    await expect(card).toContainText('Mon, Thu at 09:00')
    await press(button('Edit ' + title))
    await expect(button('Thursday')).toHaveAttribute('aria-pressed', 'true')
    await expect(button('Tuesday')).toHaveAttribute('aria-pressed', 'false')
    await press(button('Routines'))
    if (mobile) {
      const toggle = dialog.getByRole('switch', { name: title })
      await press(toggle)
      await expect(toggle).toHaveAttribute('aria-checked', 'false')
    }
    const before = await routine()
    assert.deepEqual(before.weekdays, [1, 4])
    assert.equal(before.nextAt, mobile ? null : Date.parse('2027-06-03T09:00:00Z'))
    await press(launch)
    await expect(dialog).toHaveAccessibleName('Run once now')
    await expect(dialog).toContainText(prompt)
    await expect(dialog).toContainText(mobile ? 'stays paused' : 'schedule stays the same')
    await expect(run).toBeDisabled()
    await press(approve)
    await press(button('Routines'))
    assert.equal(calls.length, initial)
    assert.equal(requests.length, 0)
    await press(launch)
    await expect(approve).not.toBeChecked()
    await press(approve)
    await capture('review')
    await press(run)
    await expect(dialog.getByRole('alert')).toContainText('No confirmation received')
    await expect.poll(() => calls.length).toBe(initial + 1)
    await press(run)
    await expect(dialog).toHaveAccessibleName('Routines')
    await expect(dialog.getByRole('status')).toContainText('Sent to ' + name)
    assert.equal(requests.length, 2)
    assert.deepEqual(requests[0], requests[1])
    assert.deepEqual(calls[initial].order, ['claude'])
    assert.ok(calls[initial].prompt.includes(prompt) && !calls[initial].prompt.includes(draft))
    const after = await routine()
    assert.equal(after.paused, before.paused)
    assert.equal(after.nextAt, before.nextAt)
    assert.equal(after.revision, before.revision)
    assert.equal(after.history.length, 1)
    assert.ok(after.history[0].manual)
    assert.equal(after.history[0].status, 'done')
    await press(card.locator('summary'))
    await expect(card).toContainText('Manual ·')
    await capture('completed')
    await press(launch)
    await press(approve)
    await press(run)
    await expect(dialog.getByRole('alert')).toContainText('ran recently')
    assert.notEqual(requests[0].requestId, requests[2].requestId)
    assert.equal(calls.length, initial + 1)
    await press(button('Routines'))
    await press(card.locator('summary'))
    await press(button('View reply'))
    await expect(page.locator('article[aria-current=location]')).toContainText('Reserve Tuesday for filming.')
    await expect(composer).toHaveValue(draft)
    assert.deepEqual(errors, [])
    await page.close()
  }
  console.log(
    'PASS  Pick days, manual run review and cancellation, unchanged schedule, paused test, lost response replay, collision, history and draft safety in ' +
      (wk ? 'WebKit' : 'Chrome'),
  )
} finally {
  await browser?.close()
  server.closeAllConnections()
  server.close()
  runtime.close()
}
