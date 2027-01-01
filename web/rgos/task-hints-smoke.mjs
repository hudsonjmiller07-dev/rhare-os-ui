// Real HTTP, UI, dispatch and SQLite. No live accounts, workspace or provider.
import { chromium, expect, webkit } from '@playwright/test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { join } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { createApp } from '../../rgos/server/http.mjs'
import { createRuntime } from '../../rgos/server/runtime.mjs'
import { createWorkService } from '../../rgos/server/work-service.mjs'

const dist = process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url))
async function listen(server) {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return 'http://127.0.0.1:' + server.address().port
}
function stop(server) {
  server.closeAllConnections()
  server.close()
}
const owner = createWorkService({ path: ':memory:' })
const local = createWorkService({ path: ':memory:', env: {} })
let current = owner
const work = { status: () => current.status(), action: (input, signal) => current.action(input, signal) }
const runtime = createRuntime({
  path: ':memory:',
  work,
  memoryOptions: { env: {} },
  availability: async () => ({ claude: { ready: true } }),
  runWithFallback: () => assert.fail('Unexpected model call'),
})
const server = createApp({ runtime, work, subscribe: () => () => {}, push: { publicKey: null }, dist })
const origin = await listen(server)
const wk = process.env.RGOS_WEBKIT === '1'
const drafts = 'Please compare opening titles today\nPrivate canary stays here · 92f06.'
const original = 'Compare opening titles'
const operation = async (input) =>
  (await owner.action({ ...input, scope: owner.status().scope, requestId: randomUUID() })).task
const claim = (title) => operation({ action: 'claim', title, project: 'Meridian' })
const update = (task, stage, evidence) =>
  operation({ action: 'update', taskId: task.id, revision: task.revision, stage, evidence })
let browser
try {
  const first = await runtime.action({ type: 'createBot', name: 'Lou', order: ['claude'] })
  const second = await runtime.action({ type: 'createBot', name: 'Alex', order: ['claude'] })
  const group = await runtime.action({
    type: 'createGroup',
    botIds: [first.botId, second.botId],
    title: 'Slides',
  })
  const active = await claim(original)
  const other = await claim('Collect approved illustrations')
  await update(other, 'released', '')
  browser = wk ? await webkit.launch() : await chromium.launch({ headless: true })
  const desktop = { width: 1280, height: 820 },
    mobile = { width: 320, height: 645 }
  const page = await browser.newPage({
    viewport: desktop,
    hasTouch: true,
    isMobile: true,
    reducedMotion: 'reduce',
    serviceWorkers: 'block',
  })
  page.setDefaultTimeout(6500)
  const errors = [],
    posts = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.context().route('**/*', (route) => {
    const req = route.request(),
      url = new URL(req.url())
    // Drafts are kept by default. Their key request carries no text or files.
    if (req.url() === origin + '/api/draft-recovery' && req.postData() === '{"action":"unlock"}')
      return route.continue()
    if (url.origin !== origin) {
      errors.push('Unexpected external request')
      return route.abort()
    }
    if (req.method() !== 'GET') {
      if (url.pathname !== '/api/team-tasks') {
        errors.push('Unexpected action ' + url.pathname)
        return route.abort()
      }
      posts.push(req.postDataJSON())
    }
    return route.continue()
  })
  const button = (name, root = page) => root.getByRole('button', { name, exact: true })
  const field = page.getByRole('textbox', { name: 'Message', exact: true })
  const dialog = page.getByRole('dialog', { name: 'Team tasks', exact: true })
  const toggle = dialog.getByRole('checkbox', { name: /Warn me about duplicate work/ })
  const hint = button('Review possible duplicate')
  const access = button('Check team task access')
  const pref = () => page.evaluate(() => sessionStorage.getItem('rgos:task-hints:v1'))
  const open = async () => {
    await button('Chat tools').tap()
    await page.getByRole('menuitem', { name: 'Team tasks', exact: true }).tap()
    await expect(toggle).toBeVisible()
  }
  const close = async () => {
    await button('Close', dialog).tap()
    await expect(dialog).toHaveCount(0)
    await expect(field).toHaveValue(drafts)
  }
  const capture = async (name) => {
    await page.evaluate(() => document.fonts.ready)
    const overflow = await page.evaluate(() =>
      [
        ...document.querySelectorAll(
          'html,.rp-popup,.rp-body,.wb-watch,.send-area,.composer,.task-hint,.task-hint button',
        ),
      ]
        .filter(
          (el) =>
            el.scrollWidth > el.clientWidth + 1 ||
            el.getBoundingClientRect().right > innerWidth + 1 ||
            el.getBoundingClientRect().left < -1,
        )
        .map((el) => el.className),
    )
    assert.deepEqual(overflow, [], name + ' overflow')
    if (process.env.RGOS_SCREENSHOTS)
      await page.screenshot({
        animations: 'disabled',
        path: join(process.env.RGOS_SCREENSHOTS, 'task-hints-' + name + (wk ? '-wk' : '') + '.png'),
      })
  }
  await page.goto(origin + '/n/' + first.threadId)
  await field.fill(drafts)
  await expect(hint).toHaveCount(0)
  assert.equal(await pref(), null)
  assert.equal(posts.length, 0)
  await open()
  await expect(toggle).not.toBeChecked()
  await toggle.check()
  await close()
  await expect(hint).toContainText('In progress · You')
  await expect(hint).toContainText('Meridian · ' + original)
  assert.deepEqual(JSON.parse(await pref()), { scope: owner.status().scope, member: 'owner' })
  await capture('desktop')
  await field.fill('Collect approved illustrations')
  await expect(hint).toHaveCount(0)
  await field.fill(drafts)
  await expect(hint).toBeVisible()
  await page.setViewportSize(mobile)
  await capture('phone')
  const blocked = await update(active, 'blocked', 'Waiting on a replacement clip.')
  // The displayed status is stale until tap. The panel must use a new list,
  // not the cached task attached to the suggestion.
  const checkCount = posts.length
  await hint.tap()
  await expect(dialog).toContainText('Waiting on a replacement clip.')
  await expect(dialog).toContainText('Blocked')
  await expect(dialog).toContainText('Private board')
  await expect(button('Review with bot', dialog)).toBeDisabled()
  await expect(button('Save status', dialog)).toBeVisible()
  assert.ok(posts.length > checkCount)
  await capture('detail')
  await close()
  await expect(hint).toContainText('Blocked · You')
  await button('Dismiss task suggestion').tap()
  await expect(hint).toHaveCount(0)
  await expect(field).toHaveValue(drafts)
  await update(blocked, 'done', 'Private task evidence.')
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await expect(hint).toContainText('Completed · You')
  await expect(hint).not.toContainText('Private task evidence.')
  await open()
  await expect(toggle).toBeChecked()
  await capture('toggle')
  await toggle.uncheck()
  await close()
  await expect(hint).toHaveCount(0)
  assert.equal(await pref(), null)
  await open()
  await toggle.check()
  await close()
  await expect(hint).toBeVisible()
  await field.fill('')
  const before = posts.length
  await page.goto(origin + '/n/' + group.threadId)
  await field.fill(drafts)
  await expect(hint).toHaveCount(0)
  await expect(field).toHaveValue(drafts)
  await field.fill('')
  await page.goto(origin + '/n/' + first.threadId)
  assert.equal(posts.length, before)
  await field.fill(drafts)
  await expect(hint).toBeVisible()
  current = local
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await expect(hint).toHaveCount(0)
  await expect(access).toBeVisible()
  await expect(page.locator('.task-hint')).not.toContainText(original)
  await access.tap()
  await expect(dialog).toContainText('Private board')
  await expect(toggle).not.toBeChecked()
  await expect(dialog).not.toContainText(original)
  await close()
  assert.equal(await pref(), null)
  await expect(hint).toHaveCount(0)
  await expect(access).toHaveCount(0)
  for (const data of posts) {
    assert.ok([owner.status().scope, local.status().scope].includes(data.scope))
    assert.deepEqual(data, { action: 'list', scope: data.scope })
  }
  assert.ok(posts.length >= 5)
  assert.deepEqual(errors, [])
  console.log(
    'PASS',
    wk ? 'WebKit' : 'Chrome',
    'opt-in task checks, owner, fresh recheck, dismiss and revision, workspace reset, group isolation and preserved private draft.',
  )
} finally {
  await browser?.close()
  stop(server)
  runtime.close()
  for (const service of [owner, local]) service.close()
}
