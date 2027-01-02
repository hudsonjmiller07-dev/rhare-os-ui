import { setImmediate } from 'node:timers/promises'
// Seed the scheduler through its normal action and tick, then reopen SQLite.
// No accounts, real dispatch or personal data. The browser clock is separate.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium, expect, webkit } from '@playwright/test'
import { createApp } from '../../rgos/server/http.mjs'
import { createRuntime } from '../../rgos/server/runtime.mjs'
import { PROVIDERS } from '../../rgos/server/providers.mjs'
import { pickChatTool } from './check-ui.mjs'

const wk = process.env.RGOS_WEBKIT === '1'
const directory = mkdtempSync(join(tmpdir(), 'rgos-run-history-'))
const title = 'Morning production brief'
const prompt = 'Summarize the shoot schedule.'
const onceTitle = 'Review the final cut'
let clock = Date.parse('2027-06-01T07:00:00Z')
let outcome,
  calls = 0,
  browser,
  server,
  runtime
function start() {
  return createRuntime({
    path: join(directory, 'fixture.sqlite'),
    memoryOptions: { env: {} },
    routineOptions: { now: () => clock },
    availability: async () => Object.fromEntries(PROVIDERS.map((id) => [id, { ready: true }])),
    runWithFallback: async ([provider]) => {
      calls++
      if (outcome) throw Object.assign(Error(), { code: outcome })
      return { provider, text: 'The stage opens at seven.', attempts: [] }
    },
  })
}
async function seed() {
  runtime = start()
  const lead = await runtime.action({ type: 'createBot', name: 'Nova', order: ['claude'] })
  const other = await runtime.action({ type: 'createBot', name: 'Atlas', order: ['claude'] })
  const request = {
    type: 'saveRoutine',
    threadId: lead.threadId,
    title,
    prompt,
    frequency: 'daily',
    time: '08:00',
    timezone: 'UTC',
    confirmed: true,
    models: ['claude'],
  }
  await runtime.action({ ...request, requestId: crypto.randomUUID() })
  await runtime.action({
    ...request,
    requestId: crypto.randomUUID(),
    title: onceTitle,
    prompt: 'Watch for a change in pacing.',
    time: '09:00',
    frequency: 'once',
    date: '2027-06-05',
  })
  async function dispatch(day, time, code) {
    clock = Date.parse('2027-06-0' + day + 'T' + time + ':00Z')
    outcome = code
    await runtime.tick(runtime.action)
    await setImmediate()
  }
  await dispatch(1, '08:20')
  // More than six hours late is the only run that is still missed.
  await dispatch(2, '16:00')
  await dispatch(3, '08:00', 'denied')
  await dispatch(4, '08:00', 'unavailable')
  await dispatch(5, '08:00')
  await dispatch(5, '09:00')
  // Identical text in both chats and enough intervening messages to ensure
  // the first reply needs a new transcript window. A text search is wrong.
  for (let i = 0; i < 43; i++) {
    clock += 60000
    await runtime.action({
      type: 'send',
      threadId: i ? lead.threadId : other.threadId,
      text: prompt,
      requestId: crypto.randomUUID(),
    })
    await setImmediate()
  }
  runtime.close()
  runtime = start()
  const state = await runtime.snapshot()
  const [daily, single] = state.routines
  assert.deepEqual(
    daily.history.map((r) => r.status),
    ['busy', 'paused', 'error', 'missed', 'done'],
  )
  assert.ok(single.ended)
  const message = (row, reply) =>
    state.messages.find((m) => m.threadId === lead.threadId && m.runId === row.runId && !!m.botId === reply)
  return {
    lead,
    teammate: state.threads.find((t) => t.id === other.threadId).botIds[0],
    first: message(daily.history[4], true),
    failed: message(daily.history[2], true),
    paused: message(daily.history[1], true),
    single: message(single.history[0], true),
  }
}
const realNow = Date.now
try {
  Date.now = () => clock
  const { lead, teammate, first, failed, paused, single } = await seed()
  Date.now = realNow
  const baseline = calls
  // Nova's reply was created first, then filled in after Atlas answered.
  // The server marks the assignment and the teammate's reply, as it does for a real one.
  const assignment = { ...first, id: crypto.randomUUID(), text: '@Atlas Check the opening time.', handoffTo: teammate }
  const answer = { ...first, id: crypto.randomUUID(), botId: teammate, text: 'I checked the schedule.', handoffFrom: lead.botId }
  const partial = { ...first, id: crypto.randomUUID(), status: 'stopped', text: 'Checking…' }
  server = createApp({
    runtime: {
      ...runtime,
      async snapshot(...args) {
        const state = await runtime.snapshot(...args)
        const index = state.messages.findIndex((m) => m.id === first.id)
        if (index >= 0) state.messages.splice(index + 1, 0, assignment, answer, partial)
        return state
      },
    },
    subscribe: () => () => {},
    push: { publicKey: null },
    dist: process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url)),
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const base = 'http://127.0.0.1:' + server.address().port
  const address = base + '/n/' + lead.threadId
  browser = wk
    ? await webkit.launch({ headless: true })
    : await chromium.launch({ headless: true })
  for (const mobile of [false, true]) {
    const page = await browser.newPage({
      viewport: mobile ? { width: 320, height: 640 } : { width: 1400, height: 930 },
      isMobile: mobile,
      hasTouch: mobile,
      timezoneId: 'America/Los_Angeles',
      reducedMotion: 'reduce',
      serviceWorkers: 'block',
    })
    page.setDefaultTimeout(6000)
    const issues = []
    page.on('pageerror', (e) => issues.push(e.message))
    await page.route('**/*', (route) => {
      const req = route.request()
      // Drafts are kept by default. Their key request carries no text or files.
      if (req.url() === base + '/api/draft-recovery' && req.postData() === '{"action":"unlock"}')
        return route.continue()
      if (new URL(req.url()).origin === base && req.method() === 'GET') return route.continue()
      // Opening a chat reports the replies it showed.
      if (req.url() === base + '/api/action' && req.postDataJSON().type === 'readReplies') return route.continue()
      issues.push('Unexpected mutation or off-origin request')
      return route.abort()
    })
    const dialog = page.getByRole('dialog')
    const btn = (name, root = dialog) => root.getByRole('button', { name, exact: true })
    const click = (locator) => (mobile ? locator.tap() : locator.click())
    const region = dialog.getByRole('region', { name: title, exact: true })
    const draft = page.getByRole('textbox', { name: 'Message', exact: true })
    const rows = region.locator('.routine-history li')
    const unsent = 'Private unsent notes'
    async function open() {
      await pickChatTool(page, 'Routines', mobile ? 'tap' : 'click')
      await expect(dialog).toHaveAccessibleName('Routines')
      await expect(region).toBeVisible()
    }
    async function jump(link, m) {
      assert.ok(m)
      await click(link)
      await expect(dialog).toHaveCount(0)
      await expect(page).toHaveURL(address + '#m-' + m.id)
      const row = page.locator('article[aria-current=location]')
      if (m.status === 'paused') await expect(row.getByRole('button', { name: 'Resume', exact: true })).toBeVisible()
      else await expect(row).toContainText(m.text)
      await expect(row).toBeFocused()
      await expect(row).toBeInViewport()
      await expect(draft).toHaveValue(unsent)
    }
    await page.goto(address)
    await draft.fill(unsent)
    await open()
    await click(region.locator('summary'))
    await expect(rows).toHaveCount(5)
    const last = rows.last()
    await expect(last).toContainText('Completed')
    const dateOptions = {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      timeZoneName: 'short',
    }
    const expected = await page.evaluate(
      (opts) => new Intl.DateTimeFormat(undefined, opts).format(new Date('2027-06-01T08:00:00Z')),
      dateOptions,
    )
    await expect(last.locator('time').first()).toHaveText('Scheduled · ' + expected)
    await expect(last.locator('time').last()).toHaveAttribute('datetime', '2027-06-01T08:20:00.000Z')
    await expect(rows.nth(0)).toContainText('Skipped')
    await expect(rows.nth(3)).toContainText('Missed')
    for (const i of [0, 3]) await expect(rows.nth(i).getByRole('button')).toHaveCount(0)
    await expect(rows.nth(1)).toContainText('Task paused')
    await expect(rows.nth(2)).toContainText('Failed')
    await expect(region.getByRole('button', { name: 'View reply' })).toHaveCount(1)
    assert(await dialog.locator('.rp-body').evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
    if (process.env.RGOS_SCREENSHOTS)
      await page.screenshot({
        path: process.env.RGOS_SCREENSHOTS + '/routine-runs-' + (mobile ? 'phone' : 'desktop') + '.png',
        animations: 'disabled',
      })
    await jump(btn('View reply', last), first)
    await expect(page.getByRole('log')).not.toContainText(assignment.text)
    await expect(page.getByRole('log')).not.toContainText(answer.text)
    await open()
    await click(region.locator('summary'))
    await jump(btn('View status', rows.nth(2)), failed)
    await open()
    await click(btn('Edit ' + title))
    await click(dialog.locator('summary'))
    const promptBox = dialog.getByRole('textbox', { name: 'Message', exact: true })
    await promptBox.fill('Unsaved instructions')
    const openStatus = btn('View status').first()
    await expect(openStatus).toBeDisabled()
    await promptBox.fill(prompt)
    await jump(openStatus, paused)
    await open()
    await click(btn('View ' + onceTitle))
    await click(dialog.locator('summary'))
    await jump(btn('View reply'), single)
    await page.reload()
    await expect(page.locator('article[aria-current=location]')).toContainText(single.text)
    assert.deepEqual(issues, [])
    assert.equal(calls, baseline)
    await page.close()
  }
  console.log(
    'PASS  Routine history after restart, local timestamps, skipped and failed states, exact reply and status links, one-time schedules and draft safety in ' +
      (wk ? 'WebKit' : 'Chrome'),
  )
} finally {
  Date.now = realNow
  await browser?.close()
  server?.closeAllConnections()
  server?.close()
  runtime?.close()
  rmSync(directory, { recursive: true, force: true })
}
