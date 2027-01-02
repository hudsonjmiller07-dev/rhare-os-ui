// Run the production chat against isolated SQLite, live SSE and deterministic
// provider outcomes. No account, user transcript or external network.
import { chromium, expect, webkit } from '@playwright/test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { createApp } from '../../rgos/server/http.mjs'
import { createRuntime } from '../../rgos/server/runtime.mjs'
import { PROVIDERS, runWithFallback } from '../../rgos/server/providers.mjs'
const listeners = new Set()
const gates = new Map()
const inspecting = []
let peer,
  open = false
const runtime = createRuntime({
  path: ':memory:',
  memoryOptions: { env: {} },
  availability: async () => Object.fromEntries(PROVIDERS.map((id) => [id, { ready: true }])),
  onChange: () => listeners.forEach((fn) => fn()),
  runWithFallback: (order, text, hooks) =>
    runWithFallback(order, text, {
      ...hooks,
      run: async (provider, prompt) => {
        const task = prompt.split('Current task: ').at(-1)
        inspecting.push({ task, provider })
        if (task === 'Polish the launch video' && !prompt.includes('The final cut looks good.')) {
          if (provider === 'claude')
            throw Object.assign(Error('private provider response'), { code: 'quota' })
          return JSON.stringify({
            text: 'Checking the last cut with Nova.',
            groupTitle: 'Final cut',
            handoffs: [
              { botId: peer.botId, task: 'Check the closing shot and audio levels.', model: 'chatgpt' },
            ],
          })
        }
        if (task === 'Check the closing shot and audio levels.') return 'The final cut looks good.'
        if (task === 'Polish the launch video') return 'The video is ready for your review.'
        if (task === 'Review the voiceover' && !open) throw Object.assign(Error(), { code: 'unavailable' })
        if (gates.has(task)) return gates.get(task).promise
        return 'Answer via ' + provider
      },
    }),
})
// Model an upgrade after normal local controls have been exercised. The
// server's retired-context suite covers deriving this flag from SQLite.
const retired = new Set()
const server = createApp({
  runtime: {
    ...runtime,
    async snapshot(since) {
      const result = await runtime.snapshot(since)
      for (const run of result.runs)
        if (retired.has(run.id)) Object.assign(run, { retiredSource: true, recallBlocked: true })
      return result
    },
  },
  push: { publicKey: null },
  subscribe(fn) {
    listeners.add(fn)
    return () => listeners.delete(fn)
  },
  dist: process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url)),
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
const useWebKit = !!process.env.RGOS_WEBKIT
let browser
try {
  const a = await runtime.action({ type: 'createBot', name: 'Avery', order: ['claude', 'chatgpt'] })
  peer = await runtime.action({ type: 'createBot', name: 'Nova', order: ['chatgpt', 'claude'] })
  const send = (text, replyTo) =>
    runtime.action({ type: 'send', text, threadId: a.threadId, requestId: crypto.randomUUID(), replyTo })
  const first = await send('Polish the launch video')
  await expect.poll(() => runtime.taskDetails(first.runId).status).toBe('done')
  const url = origin + '/n/' + a.threadId
  browser = useWebKit ? await webkit.launch({ headless: true }) : await chromium.launch({ headless: true })
  const page = await browser.newPage({
    viewport: { width: 1260, height: 800 },
    serviceWorkers: 'block',
    hasTouch: true,
  })
  page.setDefaultTimeout(6000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  let onceOnly = true
  await page.context().route('**/*', (r) => {
    const target = new URL(r.request().url())
    if (target.origin !== origin) return r.abort()
    if (onceOnly && target.pathname.startsWith('/api/activity/')) {
      onceOnly = false
      return r.fulfill({ status: 503, json: { error: 'Temporarily unavailable.' } })
    }
    return r.continue()
  })
  const dialog = page.getByRole('dialog')
  const btn = (name, root = page) => root.getByRole('button', { name, exact: true })
  const article = page.getByRole('article')
  const menu = async (item, name) => {
    await btn('Message actions', item).press('Enter')
    await page.getByRole('menuitem', { name, exact: true }).click()
  }
  const field = page.getByRole('textbox', { name: 'Message', exact: true })
  const dialogCapture = async (name) => {
    await expect(dialog).toBeVisible()
    await expect
      .poll(() =>
        dialog.evaluate((el) =>
          [el, ...el.querySelectorAll('.rp-body,.task-log,.task-stage,.task-edit,.ct-row')].every(
            (n) => n.scrollWidth <= n.clientWidth + 1,
          ),
        ),
      )
      .toBe(true)
    if (process.env.RGOS_SCREENSHOTS)
      await page.screenshot({
        animations: 'disabled',
        path: process.env.RGOS_SCREENSHOTS + '/activity-' + name + '.png',
      })
  }
  await page.goto(url)
  await field.fill('Keep this draft')
  const routes = page.locator('.message-route')
  await expect(routes.filter({ hasText: 'Nova' }).first()).toContainText('Message from')
  await expect(routes.filter({ hasText: 'Nova' }).first()).toContainText('to')
  if (process.env.RGOS_SCREENSHOTS)
    await page.screenshot({ path: process.env.RGOS_SCREENSHOTS + '/private-handoff.png' })
  await menu(article.last(), 'Task activity')
  await expect(dialog).toContainText('Temporarily unavailable.')
  await btn('Retry', dialog).click()
  await expect(dialog).toContainText('Usage limit')
  await expect(dialog).toContainText('Check the closing shot')
  await expect(dialog).toContainText('Review')
  await expect(dialog).not.toContainText('private provider')
  await dialogCapture('team')
  await page.setViewportSize({ width: 667, height: 320 })
  await btn('Edit and resend', dialog).click()
  const input = dialog.getByRole('textbox', { name: 'Request' })
  await expect(input).toBeInViewport()
  await input.fill('Unsent changes')
  await btn('Back', dialog).click()
  await expect(btn('Open request', dialog)).toBeInViewport()
  await btn('Edit and resend', dialog).click()
  await expect(input).toHaveValue('Unsent changes')
  await expect(input).toBeInViewport()
  await btn('Back', dialog).click()
  await page.setViewportSize({ width: 1260, height: 800 })
  await btn('Open handoff from Nova', dialog).click()
  await expect(page.locator('article[aria-current="location"]')).toContainText('The final cut looks good.')
  await page.goBack()
  await expect(field).toHaveValue('Keep this draft')
  await page.setViewportSize({ width: 375, height: 720 })
  await menu(article.first(), 'Edit and resend')
  await expect(dialog.getByRole('textbox', { name: 'Request', exact: true })).toHaveValue(
    'Polish the launch video',
  )
  const originalCalls = inspecting.length
  const editor = dialog.getByRole('textbox', { name: 'Request', exact: true })
  await editor.fill(' ')
  await expect(btn('Send new version', dialog)).toBeDisabled()
  await editor.fill('Write a caption for the launch video')
  await dialog.getByRole('combobox', { name: 'Try first' }).selectOption('chatgpt')
  await dialogCapture('edit')
  assert.equal(inspecting.length, originalCalls)
  await btn('Send new version', dialog).click()
  await expect(dialog).toHaveCount(0)
  await expect(article.last()).toContainText('Answer via chatgpt')
  await expect(field).toHaveValue('Keep this draft')
  await expect(article.first()).toContainText('Polish the launch video')
  await btn('View previous request').click()
  await expect(page.locator('article[aria-current="location"]')).toContainText('Polish the launch video')
  await menu(article.last(), 'Try another answer')
  await expect(editor).toHaveValue('Write a caption for the launch video')
  // The first request's quota applies to later revisions too. The owner
  // releases it before explicitly selecting Claude for this version.
  const { quotaHold } = (await runtime.snapshot()).providers.claude
  assert.equal(inspecting.filter((entry) => entry.provider === 'claude').length, 1)
  runtime.releaseAllowance('claude', quotaHold.since)
  await dialog.getByRole('combobox', { name: 'Try first' }).selectOption('claude')
  await btn('Send new version', dialog).click()
  await expect(article.last()).toContainText('Answer via claude')
  await menu(article.last(), 'Task activity')
  await expect(btn('Version 3', dialog)).toBeDisabled()
  await dialogCapture('versions')
  await runtime.action({
    type: 'send',
    threadId: a.threadId,
    botId: a.botId,
    text: 'From another device',
    requestId: crypto.randomUUID(),
    reviseRun: first.runId,
  })
  await expect(btn('Version 4', dialog)).toBeVisible()
  await btn('Original', dialog).focus()
  await page.keyboard.press('Enter')
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)))),
  )
  await expect(page.locator('article[aria-current="location"]')).toBeFocused()
  await expect(page.locator('article[aria-current="location"]')).toContainText('Polish the launch video')
  await page.goto(url)
  await field.waitFor()
  const launcher = btn('Current tasks')
  const picker = page.getByRole('dialog', { name: 'Current tasks', exact: true })
  const rows = picker.locator('.ct-row')
  const quickStop = btn('Stop task')
  const jumpTo = async (runId, status, label) => {
    const target = (await runtime.snapshot()).messages.find(
      (m) => m.threadId === a.threadId && m.runId === runId && m.status === status,
    )
    assert(target)
    await btn(label, picker).click()
    await expect(picker).toHaveCount(0)
    await expect(page).toHaveURL(url + '#m-' + target.id)
    await expect(page.locator('article[aria-current="location"]')).toBeInViewport()
  }
  await expect(launcher).toHaveCount(0)
  // The saved draft comes back a moment after the page does.
  await expect(field).toHaveValue('Keep this draft')
  await field.fill('Unsent production notes')
  const paused = await send('Review the voiceover')
  await menu(article.filter({ hasText: 'Review the voiceover' }), 'Task activity')
  await expect(btn('Resume', dialog)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(quickStop).toHaveCount(0)
  // A later request must not bury the paused one or expose an ambiguous Stop button.
  const parallel = 'Check the color grade'
  gates.set(parallel, Promise.withResolvers())
  const working = await send(parallel)
  await expect(btn('View task activity')).toBeVisible()
  await expect(quickStop).toHaveCount(0)
  await page.setViewportSize({ width: 320, height: 540 })
  await launcher.focus()
  await page.keyboard.press('Enter')
  await expect(rows).toHaveCount(2)
  await expect(btn('Task activity for ' + parallel, picker)).toBeVisible()
  await expect(btn('Task activity for Review the voiceover', picker)).toBeVisible()
  await expect(picker.locator('.ct-intro')).toBeInViewport({ ratio: 1 })
  await dialogCapture('current-phone')
  await page.keyboard.press('Escape')
  await expect(launcher).toBeFocused()
  await launcher.click()
  await jumpTo(paused.runId, 'paused', 'Show paused message for Review the voiceover')
  await launcher.click()
  await jumpTo(working.runId, 'working', 'Show message for ' + parallel)
  await launcher.click()
  await btn('Task activity for Review the voiceover', picker).click()
  await expect(picker).toHaveCount(0)
  await expect(page.getByRole('dialog', { name: 'Task activity', exact: true })).toBeVisible()
  await expect(btn('Resume', dialog)).toBeVisible()
  open = true
  const resumed = Promise.withResolvers()
  gates.set('Review the voiceover', resumed)
  await btn('Resume', dialog).click()
  // Avery must finish the color grade before starting the resumed attempt.
  await expect(dialog.locator('.task-state [role=status]')).toHaveText('Queued')
  await expect(dialog.locator('.task-attempt')).toHaveCount(2)
  assert.equal(runtime.taskDetails(working.runId).status, 'working')
  assert.equal((await runtime.snapshot()).runs.find((run) => run.id === paused.runId).queued, true)
  gates.get(parallel).resolve('Color grade approved.')
  await expect(dialog.locator('.task-state [role=status]')).toHaveText('Working')
  await expect(dialog.locator('.task-attempt')).toHaveCount(3)
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  assert.equal(runtime.taskDetails(working.runId).status, 'done')
  assert.equal(runtime.taskDetails(paused.runId).status, 'working')
  await expect(quickStop).toBeVisible()
  await launcher.click()
  await expect(rows).toHaveCount(1)
  await expect(btn('Task activity for Review the voiceover', picker)).toBeVisible()
  resumed.resolve('Voiceover approved.')
  await expect(picker).toContainText('No current tasks')
  await expect(rows).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await menu(article.filter({ hasText: 'Voiceover approved.' }), 'Task activity')
  await expect(dialog.locator('.task-state [role=status]')).toHaveText('Complete')
  await expect(dialog.locator('.task-attempt')).toHaveCount(3)
  await btn('Close', dialog).click()
  await expect(dialog).toHaveCount(0)
  await expect(launcher).toHaveCount(0)
  await expect(quickStop).toHaveCount(0)
  await expect(field).toHaveValue('Unsent production notes')
  const pending = 'Assemble the selects'
  gates.set(pending, Promise.withResolvers())
  const r = await send(pending)
  await btn('View task activity').click()
  await expect(dialog.locator('.task-attempt')).toContainText('Working')
  await page.setViewportSize({ width: 320, height: 540 })
  await dialogCapture('live')
  await btn('Stop task', dialog).click()
  await expect(dialog.locator('.task-state')).toContainText('Stopped')
  gates.get(pending).resolve('Late reply')
  await btn('Close', dialog).click()
  await page.reload()
  await expect(article.last()).toContainText('Stopped.')
  assert.equal(runtime.taskDetails(r.runId).stages[0].attempts[0].outcome, 'stopped')
  assert.equal(runtime.taskDetails(first.runId).versions.length, 4)
  await expect(page.getByText('Late reply')).toHaveCount(0)
  const keep = 'Keep the original music'
  const cancel = 'Look for alternate takes'
  // A plain correction joins the active turn. An explicit reply to a finished
  // answer stays independent and exercises the queue and its own Stop button.
  const voiceover = (await runtime.snapshot()).messages.find((m) => m.runId === paused.runId && m.botId)
  assert.ok(voiceover)
  for (const name of [keep, cancel]) gates.set(name, Promise.withResolvers())
  const retained = await send(keep)
  const stopped = await send(cancel, voiceover.id)
  await expect(launcher).toHaveAccessibleDescription('1 in progress · 1 queued')
  await expect(quickStop).toHaveCount(0)
  await launcher.click()
  await expect(rows).toHaveCount(2)
  const running = picker.getByRole('group', { name: 'In progress' })
  const queued = picker.getByRole('group', { name: 'Queued' })
  await expect(btn('Task activity for ' + keep, running)).toBeVisible()
  await btn('Task activity for ' + cancel, queued).click()
  await expect(dialog).toContainText(cancel)
  await expect(dialog.locator('.task-state')).toContainText('Queued')
  await btn('Stop task', dialog).click()
  await expect(dialog.locator('.task-state')).toContainText('Stopped')
  assert.equal(runtime.taskDetails(stopped.runId).status, 'stopped')
  assert.equal(runtime.taskDetails(retained.runId).status, 'working')
  gates.get(cancel).resolve('Discarded reply')
  await btn('Close', dialog).click()
  await expect(quickStop).toBeVisible()
  gates.get(keep).resolve('Retained reply')
  await expect(launcher).toHaveCount(0)
  await expect(page.getByText('Retained reply')).toBeVisible()
  await expect(page.getByText('Discarded reply')).toHaveCount(0)
  const repeated = 'Check the last frame'
  const firstGate = Promise.withResolvers()
  gates.set(repeated, firstGate)
  const original = await send(repeated)
  await expect.poll(() => inspecting.filter((x) => x.task === repeated).length).toBe(1)
  const secondGate = Promise.withResolvers()
  gates.set(repeated, secondGate)
  const followUp = await send(repeated, voiceover.id)
  await expect(launcher).toHaveAccessibleDescription('1 in progress · 1 queued')
  await expect(page.locator('.live-task')).toHaveCount(2)
  await expect(page.locator('.live-task').filter({ hasText: 'In the queue' })).toBeVisible()
  await launcher.click()
  await expect(btn('Task activity for ' + repeated + ' · #1', running)).toBeVisible()
  await expect(btn('Task activity for ' + repeated + ' · #2', queued)).toBeVisible()
  await dialogCapture('queued-phone')
  firstGate.resolve('First frame checked')
  await expect(queued).toHaveCount(0)
  await expect(btn('Task activity for ' + repeated, running)).toBeVisible()
  await expect(rows).toHaveCount(1)
  assert.equal(runtime.taskDetails(original.runId).status, 'done')
  assert.equal(runtime.taskDetails(followUp.runId).status, 'working')
  secondGate.resolve('Second frame checked')
  await expect(picker).toContainText('No current tasks')
  await page.keyboard.press('Escape')
  await expect(field).toBeFocused()
  await expect(page.getByRole('log').getByText('Second frame checked')).toBeVisible()

  // A retired source cannot be restored or retried. Keep Stop available
  // and leave the ordinary, completed version in the same chat usable.
  open = false
  const interrupted = await send('Review the voiceover')
  await expect.poll(() => runtime.taskDetails(interrupted.runId).status).toBe('paused')
  retired.add(followUp.runId)
  retired.add(interrupted.runId)
  await page.reload()
  await expect(article.last()).toContainText('Stop it and ask again.')
  await expect(btn('Resume')).toHaveCount(0)
  await expect(btn('Stop', article.last())).toBeVisible()
  await launcher.click()
  await expect(rows).toContainText('Stop only')
  await btn('Task activity for Review the voiceover', picker).click()
  await expect(dialog).toContainText('This task used an earlier shared source. Stop it and start a new request.')
  await expect(btn('Resume', dialog)).toHaveCount(0)
  await dialogCapture('retired')
  await btn('Stop task', dialog).click()
  await expect(dialog.locator('.task-state')).toContainText('Stopped')
  await btn('Close', dialog).click()
  await expect(launcher).toHaveCount(0)
  assert.equal(runtime.taskDetails(interrupted.runId).status, 'stopped')
  const archived = article.filter({ hasText: 'Second frame checked' })
  await btn('Message actions', archived).press('Enter')
  await expect(page.getByRole('menuitem', { name: 'Copy message', exact: true })).toBeVisible()
  await expect(
    page.getByRole('menuitem', { name: /Try another answer|exchange (from|to) recall|Reply/ }),
  ).toHaveCount(0)
  await page.getByRole('menuitem', { name: 'Task activity', exact: true }).click()
  await expect(dialog).toContainText('cannot be reused for a new version')
  await expect(btn('Edit and resend', dialog)).toHaveCount(0)
  await btn('Close', dialog).click()
  await menu(article.filter({ hasText: 'First frame checked' }), 'Task activity')
  await expect(btn('Edit and resend', dialog)).toBeVisible()
  await btn('Close', dialog).click()
  await btn('Chat tools').click()
  await page.getByRole('menuitem', { name: 'Chat memory', exact: true }).click()
  await dialog.getByLabel('Show', { exact: true }).selectOption('excluded')
  await expect(dialog.getByText('Earlier shared content stays out of recall')).toHaveCount(2)
  await expect(btn('Restore recall', dialog)).toHaveCount(0)
  assert.deepEqual(errors, [])
  console.log(
    'PASS activity, provider fallback, handoff navigation, version history, targeted resend, draft isolation, current tasks, exact jumps, retry, live status, resume, stop and retired sources · ' +
      (useWebKit ? 'WebKit' : 'Chrome'),
  )
} finally {
  await browser?.close()
  server.closeAllConnections()
  server.close()
  runtime.close()
}
