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

const work = createWorkService({ path: ':memory:' })
const runtime = createRuntime({
  path: ':memory:',
  work,
  memoryOptions: { env: {} },
  availability: async () => ({ claude: { ready: true } }),
  runWithFallback: () => assert.fail('Unexpected model call'),
})
const server = createApp({
  runtime,
  work,
  subscribe: () => () => {},
  push: { publicKey: null },
  dist,
})
const origin = await listen(server)
const wk = process.env.RGOS_WEBKIT === '1'
const operation = async (source, input) =>
  (await source.action({ ...input, scope: source.status().scope, requestId: randomUUID() })).task
const claim = (source, title, project = 'Meridian') => operation(source, { action: 'claim', project, title })
const change = (source, task, stage, evidence = '') =>
  operation(source, { action: 'update', taskId: task.id, revision: task.revision, stage, evidence })
const ownerTitle = 'Cut opening sequence',
  otherTitle = 'Review opening sequence',
  archived = 'Confirm music sign-off',
  newTitle = 'Compare cast credits'
const evidence = 'Confidential details about the render.'
const shareLabel = 'Share outcome to team knowledge'
let browser
try {
  const { threadId } = await runtime.action({ type: 'createBot', name: 'Lou', order: ['claude'] })
  await change(work, await claim(work, ownerTitle), 'done', evidence)
  await change(
    work,
    await claim(work, otherTitle, 'ＭＥＲＩＤＩＡＮ'),
    'blocked',
    'Waiting for version three.',
  )
  await change(work, await claim(work, archived), 'released')
  const otherDone = await change(
    work,
    await claim(work, 'Review opening notes', 'Season two'),
    'done',
    'Private note',
  )
  const qa = await claim(work, 'Verify final sound mix')
  const working = await operation(work, {
    action: 'dispatch',
    taskId: qa.id,
    revision: qa.revision,
    agent: 'Lou',
  })
  await claim(work, 'Proofread titles', 'Season two')
  browser = wk ? await webkit.launch() : await chromium.launch({ headless: true })
  const phone = { width: 320, height: 620 }
  const desktop = { width: 1280, height: 840 }
  const page = await browser.newPage({
    viewport: desktop,
    hasTouch: true,
    isMobile: true,
    serviceWorkers: 'block',
    colorScheme: 'dark',
  })
  const errors = []
  const reads = []
  let switched = false
  page.on('pageerror', (e) => errors.push(e.message))
  await page.context().route('**/*', (route) => {
    const req = route.request(),
      url = new URL(req.url())
    if (url.origin !== origin) {
      errors.push('Unexpected external request')
      return route.abort()
    }
    if (url.pathname === '/api/team-tasks') {
      if (req.method() === 'GET' && switched)
        return route.fulfill({ json: { mode: 'local', scope: randomUUID() } })
      if (req.method() === 'POST') reads.push(req.postDataJSON().action)
    }
    return route.continue()
  })
  page.setDefaultTimeout(6000)
  const dialog = page.getByRole('dialog', { name: 'Team tasks', exact: true })
  const button = (name, root = dialog) => root.getByRole('button', { name, exact: true })
  const refresh = () => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  const capture = async (name, root = dialog) => {
    await page.evaluate(() => document.fonts.ready)
    const overflow = await root.evaluate((el) =>
      [el, ...el.querySelectorAll('.rp-body,button,form,.wo-summary,section')]
        .filter(
          (node) =>
            node.scrollWidth > node.clientWidth + 1 ||
            node.getBoundingClientRect().right > innerWidth + 1 ||
            node.getBoundingClientRect().left < -1,
        )
        .map((node) => node.className),
    )
    assert.deepEqual(overflow, [], name + ' overflow')
    if (process.env.RGOS_SCREENSHOTS)
      await page.screenshot({
        animations: 'disabled',
        path: join(process.env.RGOS_SCREENSHOTS, 'overview-' + name + (wk ? '-wk' : '') + '.png'),
      })
  }
  const open = async () => {
    await button('Chat tools', page).tap()
    await page.getByRole('menuitem', { name: 'Team tasks', exact: true }).tap()
    await expect(dialog).toContainText('Private board')
  }
  const back = async () => {
    await button('Back to tasks').tap()
    await expect(button('Bots')).toBeVisible()
  }
  const meter = dialog.getByRole('progressbar', { name: 'Task completion' })
  await page.goto(origin + '/n/' + threadId)
  await open()
  await expect(meter).toHaveAttribute('aria-valuenow', '40')
  await expect(dialog).toContainText('2 of 5 complete')
  await expect(dialog).toContainText('1 released')
  await expect(button(qa.title)).toContainText('Lou')
  await capture('desktop')
  await button('Show in progress and working tasks').tap()
  await expect(button(qa.title)).toBeVisible()
  await expect(button(ownerTitle)).toHaveCount(0)
  await button('Show blocked tasks').tap()
  await expect(button(otherTitle)).toBeVisible()
  await expect(button(qa.title)).toHaveCount(0)
  await button('Clear filters').tap()
  await button('Bots').focus()
  await page.keyboard.press('Enter')
  const member = dialog.getByRole('region', { name: 'Lou', exact: true })
  await expect(button(qa.title, member)).toBeVisible()
  await expect(member).toContainText('1 working')
  await expect(dialog.getByRole('region', { name: 'No bot assigned' })).toContainText('2 done')
  await expect(dialog.getByRole('region', { name: 'No bot assigned' })).toContainText(archived)
  await capture('bots')
  await operation(work, { action: 'finish', taskId: working.id, revision: working.revision })
  await claim(work, newTitle)
  await refresh()
  await expect(member).toContainText('1 for review')
  await expect(dialog).toContainText('2 of 6 complete')
  await button('Show needs review tasks').tap()
  await expect(button(qa.title, member)).toBeVisible()
  await expect(button(archived)).toHaveCount(0)
  await button('Clear filters').tap()
  await button('Projects').tap()
  await expect(dialog.getByRole('region')).toHaveCount(2)
  const query = dialog.getByRole('searchbox', { name: 'Search tasks' })
  await query.fill('  ＬＯＵ ')
  await expect(dialog).toContainText('0 of 1 complete')
  await expect(button(qa.title)).toBeVisible()
  await expect(button(otherTitle)).toHaveCount(0)
  await query.fill('')
  await page.setViewportSize(phone)
  await dialog.locator('.rp-body').evaluate((el) => (el.scrollTop = 0))
  await capture('phone')
  await button('Possible overlap · 2 tasks').tap()
  await expect(dialog.locator('.wb-row')).toHaveCount(2)
  await expect(button(otherDone.title)).toHaveCount(0)
  await expect(button(ownerTitle)).toBeVisible()
  await button(otherTitle).tap()
  await expect(button('Save status')).toBeVisible()
  await expect(button(ownerTitle)).toBeVisible()
  await capture('possible')
  await button(ownerTitle).tap()
  const note = dialog.getByRole('textbox', { name: 'Evidence or note' })
  await expect(note).toHaveValue(evidence)
  await note.fill('Work in progress')
  await expect(button(shareLabel)).toHaveCount(0)
  await expect(button(otherTitle)).toBeDisabled()
  await back()
  await button('Clear filters').tap()
  await button(otherDone.title).tap()
  await expect(note).toHaveValue('Private note')
  await expect(button('Save status')).toBeVisible()
  await expect(button(shareLabel)).toHaveCount(0)
  // Back starts a new list request. Simulate a worker change on that request.
  switched = true
  await button('Back to tasks').tap()
  await expect(dialog.getByRole('alert')).toContainText('Board access changed')
  await expect(meter).toHaveCount(0)
  await expect(button(ownerTitle)).toHaveCount(0)
  await expect(button('New task')).toHaveCount(0)
  assert.deepEqual([...new Set(reads)].sort(), ['history', 'list'])
  assert.deepEqual(errors, [])
  console.log(
    'PASS',
    wk ? 'WebKit' : 'Chrome',
    'team overview, bot and project summaries, search, duplicate checks and private board isolation on desktop + phone.',
  )
} finally {
  await browser?.close()
  stop(server)
  runtime.close()
  work.close()
}
