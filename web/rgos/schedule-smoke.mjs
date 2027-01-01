// The same in-memory scheduler as the server, driven by a test clock.
// No external services, logins, messages or real scheduled jobs.
import { chromium, webkit, expect } from '@playwright/test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { createApp } from '../../rgos/server/http.mjs'
import { createRuntime } from '../../rgos/server/runtime.mjs'
import { PROVIDERS } from '../../rgos/server/providers.mjs'

const wk = process.env.RGOS_WEBKIT === '1'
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
  browser = await (wk ? webkit.launch() : chromium.launch({ headless: true }))
  const page = await browser.newPage({
    viewport: { width: 1280, height: 880 },
    hasTouch: true,
    timezoneId: 'UTC',
    serviceWorkers: 'block',
  })
  const errors = [],
    posts = []
  await page.clock.setFixedTime(new Date(clock))
  page.setDefaultTimeout(8000)
  page.on('pageerror', (e) => errors.push(e.message))
  let commit, release
  const accepted = new Promise((resolve) => {
    commit = resolve
  })
  const network = new Promise((resolve) => {
    release = resolve
  })
  await page.context().route('**/*', async (r) => {
    const req = r.request(),
      url = new URL(req.url())
    if (url.origin !== origin) {
      errors.push('External request')
      return r.abort()
    }
    if (url.pathname === '/api/action') {
      posts.push(req.postDataJSON())
      if (posts.length === 1) {
        const response = await r.fetch()
        commit(response.status())
        await network
        return r.abort()
      }
    }
    return r.continue()
  })
  const dialog = page.getByRole('dialog')
  const btn = (name, root = page) => root.getByRole('button', { name, exact: true })
  const field = page.getByRole('textbox', { name: 'Message', exact: true })
  const menu = (name) => page.getByRole('menuitem', { name, exact: true })
  const hint = btn('Review suggested schedule')
  const ok = dialog.getByRole('checkbox')
  const submit = btn('Schedule message', dialog)
  const time = dialog.getByLabel('Time', { exact: true })
  const repeat = dialog.getByRole('combobox', { name: 'Repeat', exact: true })
  const date = dialog.getByLabel('Date', { exact: true })
  const prompt = dialog.getByRole('textbox', { name: 'Message', exact: true })
  const title = dialog.getByRole('textbox', { name: 'Name', exact: true })
  const capture = async (name) => {
    if (process.env.RGOS_SCREENSHOTS)
      await page.screenshot({
        animations: 'disabled',
        path: process.env.RGOS_SCREENSHOTS + '/schedule-' + name + '.png',
      })
    assert.deepEqual(
      await page.evaluate(() =>
        Array.from(document.querySelectorAll('html,.rp-body,.rp-popup,.composer,.schedule-hint'))
          .filter((el) => el.scrollWidth > el.clientWidth + 2)
          .map((el) => el.className),
      ),
      [],
    )
  }
  const close = async () => {
    await btn('Close', dialog).click()
    await expect(dialog).toHaveCount(0)
  }
  await page.goto(origin + '/n/' + group.threadId)
  await field.fill('Every Friday at 8, review the pipeline')
  await expect(hint).toHaveCount(0)
  await btn('Chat tools').tap()
  await expect(menu('Schedule message')).toHaveCount(0)
  const chat = origin + '/n/' + alice.threadId
  await page.goto(chat)
  const original = 'Tomorrow at 2:15 pm, check the final edit against our creative brief.'
  await field.fill(original)
  await expect(hint).toContainText('2027-04-02 at 14:15')
  await capture('suggestion')
  await hint.click()
  await expect(prompt).toHaveValue('check the final edit against our creative brief.')
  await expect(repeat).toHaveValue('once')
  await expect(date).toHaveValue('2027-04-02')
  await expect(time).toHaveValue('14:15')
  await expect(submit).toBeDisabled()
  await ok.check()
  await date.fill('2027-04-03')
  await expect(ok).not.toBeChecked()
  assert.ok((await repeat.boundingBox()).height >= 40)
  await capture('approval')
  await btn('Back to draft', dialog).click()
  await expect(field).toHaveValue(original)
  assert.deepEqual(posts, [])
  await hint.click()
  await title.fill('Trailer review')
  await ok.check()
  await submit.click()
  // Keep the HTTP reply in flight after a commit. None of the dismiss
  // controls may orphan this request, and retry reuses the same receipt.
  try {
    assert.equal(await accepted, 200)
    await expect(btn('Close', dialog)).toBeDisabled()
    await expect(btn('Back to draft', dialog)).toBeDisabled()
    await page.keyboard.press('Escape')
    await page.mouse.click(3, 3)
    await expect(dialog).toBeVisible()
    assert.equal((await snapshot()).length, 1)
  } finally {
    release()
  }
  await expect(dialog.getByRole('alert')).toBeVisible()
  await submit.click()
  await expect(dialog).toHaveCount(0)
  await expect(field).toHaveValue('')
  const link = btn('View scheduled messages')
  await expect(link).toContainText('Trailer review')
  assert.equal(posts.length, 2)
  assert.deepEqual(posts[0], posts[1])
  assert.equal((await snapshot()).length, 1)
  assert.equal(posts[0].date, '2027-04-02')
  assert.equal((await snapshot())[0].nextAt, Date.parse('2027-04-02T14:15Z'))
  assert.equal(runs.length, 0)
  await page.reload()
  await link.click()
  const toggle = dialog.getByRole('switch', { name: 'Trailer review' })
  await toggle.click()
  await expect(toggle).not.toBeChecked()
  await close()
  await expect(link).toHaveCount(0)
  await btn('Chat tools').click()
  await menu('Routines').click()
  await toggle.click()
  await expect(toggle).toBeChecked()
  await close()
  await tick('2027-04-02T14:14:59Z')
  assert.equal(runs.length, 0)
  await tick('2027-04-02T14:15:00Z')
  await expect(page.getByRole('log')).toContainText('Scheduled fixture answer.')
  await expect(link).toHaveCount(0)
  await tick('2027-04-02T14:16:00Z')
  assert.equal(runs.length, 1)
  assert(runs[0].prompt.endsWith('Current task: check the final edit against our creative brief.'))
  await btn('Chat tools').click()
  await menu('Routines').click()
  await expect(toggle).toHaveCount(0)
  await btn('View Trailer review').click()
  await expect(dialog).toContainText('Completed')
  await btn('Schedule another').click()
  await expect(ok).not.toBeChecked()
  await expect(prompt).toHaveValue('check the final edit against our creative brief.')
  await close()
  await page.setViewportSize({ width: 320, height: 624 })
  await page.clock.setFixedTime(new Date(clock))
  for (const [text, freq, expected] of [
    ['Every weekday at 8, review the project ledger.', 'weekdays', '08:00'],
    ['Daily at 12 pm: check the brief.', 'daily', '12:00'],
    ['Every Monday at 12:05 am, choose a story.', 'weekly', '00:05'],
    ['On 2027-04-06 at 18:24 send me a draft.', 'once', '18:24'],
  ]) {
    await field.fill(text)
    await hint.tap()
    await expect(repeat).toHaveValue(freq)
    await expect(time).toHaveValue(expected)
    if (freq === 'weekly')
      await expect(dialog.getByRole('combobox', { name: 'Day', exact: true })).toHaveValue('1')
    if (freq === 'once') await expect(date).toHaveValue('2027-04-06')
    await capture('phone-' + freq)
    await close()
    await expect(field).toHaveValue(text)
  }
  for (const text of [
    'Every weekday at 25:59, invalid',
    'Tomorrow at 16:90, invalid',
    'Some text\nDaily at 8, ignored',
    'Today at 19 pm, invalid',
    'Tomorrow at 9:00 am',
    'Tomorrow at 8:5 review plans',
    'Tomorrow at 8:050 review plans',
    'Tomorrow at 9 PM UTC, check prices',
    'Every day at 18:00 PST, check voice notes',
    'On 2027-02-29 at 12:00 check the calendar',
  ]) {
    await field.fill(text)
    await expect(hint).toHaveCount(0)
  }
  await field.fill('Send my notes back to me')
  await btn('Chat tools').tap()
  await menu('Schedule message').tap()
  await expect(prompt).toHaveValue('Send my notes back to me')
  await date.fill('2027-01-01')
  await ok.check()
  await submit.tap()
  await expect(dialog.getByRole('alert')).toContainText('future')
  await date.fill('2027-05-01')
  await expect(ok).not.toBeChecked()
  await close()
  assert.equal((await snapshot()).length, 1)
  // A second tab or an editor reopened after the save has a different
  // request ID. Do not send another copy, even if the owner renames it.
  const same = 'On 2027-04-05 at 14:00, write a shot list'
  await field.fill(same)
  await hint.tap()
  await ok.check()
  await submit.tap()
  await expect(dialog).toHaveCount(0)
  await field.fill(same)
  await hint.tap()
  await title.fill('Review')
  await ok.check()
  await submit.tap()
  await expect(dialog.getByRole('alert')).toContainText('already scheduled')
  await close()
  await expect(field).toHaveValue(same)
  assert.equal((await snapshot()).length, 2)
  assert.equal(runs.length, 1)
  assert.deepEqual(errors, [])
  console.log(
    'PASS ' +
      (wk ? 'WebKit' : 'Chrome') +
      ' scheduled chat, worded suggestions, reviewed one-time and recurring schedules, no premature sends, pause and resume, reload, exact dispatch and expired dates.',
  )
} finally {
  await browser?.close()
  server.closeAllConnections()
  server.close()
  runtime.close()
}
