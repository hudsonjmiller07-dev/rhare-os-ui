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

const work = createWorkService({
  path: ':memory:',
  env: {},
  fetch: () => assert.fail('Unexpected board connection'),
})
const { scope } = work.status()
const tasks = async () => (await work.action({ action: 'list', scope })).tasks
const listeners = new Set()
const prompts = []
const gate = Promise.withResolvers()
const bot = 'Mika'
const project = 'Meridian'
const title = 'Check opening titles'
const unsent = 'Unsent budget notes'
const instructions = 'Privately compare the backup headline.'
const reply = 'Private suggestion for the opening line.'
const evidence = 'Opening titles verified in cut 3 at 00:05.'
const blocker = 'Waiting for the approved font.'
const runtime = createRuntime({
  path: ':memory:',
  work,
  memoryOptions: { env: {} },
  availability: async () => ({ claude: { ready: true } }),
  onChange: () => listeners.forEach((fn) => fn()),
  runWithFallback: async ([provider], prompt) => {
    prompts.push(prompt)
    await gate.promise
    return { provider, text: reply, attempts: [] }
  },
})
const server = createApp({
  runtime,
  work,
  push: { publicKey: null },
  subscribe(fn) {
    listeners.add(fn)
    return () => listeners.delete(fn)
  },
  dist,
})
const origin = await listen(server)
const wk = process.env.RGOS_WEBKIT === '1'
let browser, secondBoard
try {
  const { threadId, botId } = await runtime.action({ type: 'createBot', name: bot, order: ['claude'] })
  const peer = await runtime.action({ type: 'createBot', name: 'Lan', order: ['claude'] })
  const group = await runtime.action({
    type: 'createGroup',
    title: 'Production',
    botIds: [botId, peer.botId],
  })
  browser = await (wk ? webkit.launch() : chromium.launch({ headless: true }))
  const phone = { width: 320, height: 610 }
  const desktop = { width: 1280, height: 840 }
  const page = await browser.newPage({
    viewport: phone,
    hasTouch: true,
    isMobile: true,
    serviceWorkers: 'block',
  })
  page.setDefaultTimeout(7500)
  const errors = []
  const writes = []
  let loseClaim = false
  page.on('pageerror', (error) => errors.push(error.message))
  await page.context().route('**/*', async (route) => {
    const req = route.request()
    const url = new URL(req.url())
    if (url.origin !== origin && url.origin !== secondBoard?.origin) {
      errors.push('Unexpected external request')
      return route.abort()
    }
    if (url.pathname === '/api/team-tasks' && req.method() === 'POST') {
      const data = req.postDataJSON()
      writes.push(data)
      if (loseClaim && data.action === 'claim') {
        loseClaim = false
        const saved = await route.fetch()
        assert.equal(saved.status(), 200)
        return route.abort()
      }
    }
    return route.continue()
  })
  const dialog = page.getByRole('dialog', { name: 'Team tasks', exact: true })
  const button = (name, root = dialog) => root.getByRole('button', { name, exact: true })
  const input = (name, root = dialog) => root.getByRole('textbox', { name, exact: true })
  const field = input('Message', page)
  const status = dialog.getByRole('combobox', { name: 'Task status' })
  const notes = input('Evidence or note')
  const save = button('Save status')
  const open = async (label = 'Private board') => {
    await button('Chat tools', page).tap()
    await page.getByRole('menuitem', { name: 'Team tasks', exact: true }).tap()
    await expect(dialog).toBeVisible()
    await expect(dialog).toContainText(label)
  }
  const capture = async (name) => {
    await page.evaluate(() => document.fonts.ready)
    const overflow = await dialog.evaluate((root) => {
      const box = root.getBoundingClientRect()
      return (
        box.left < -1 ||
        box.right > innerWidth + 1 ||
        box.bottom > innerHeight + 1 ||
        [root, ...root.querySelectorAll('.rp-body,button,form')].some(
          (el) => el.scrollWidth > el.clientWidth + 1,
        )
      )
    })
    assert.equal(overflow, false, name + ' overflows')
    // Safari can shrink a native select to 26px despite its min-height.
    if (page.viewportSize().width <= 430) {
      for (const control of await dialog.getByRole('combobox').all()) {
        // Ignore the dialog's transient entrance scale.
        expect(
          await control.evaluate((el) => el.offsetHeight),
          name + ' select height',
        ).toBeGreaterThanOrEqual(42)
      }
    }
    if (process.env.RGOS_SCREENSHOTS)
      await page.screenshot({
        animations: 'disabled',
        path: join(process.env.RGOS_SCREENSHOTS, 'work-' + name + (wk ? '-wk' : '') + '.png'),
      })
  }
  const check = async (projectName, taskName) => {
    await button('New task').tap()
    await input('Project').fill(projectName)
    await input('Task title').fill(taskName)
    await button('Check for duplicates').tap()
  }
  const stage = async (expected) => {
    await expect.poll(async () => (await tasks()).map((t) => t.stage)).toEqual([expected])
    return (await tasks())[0]
  }
  const update = async (next, note) => {
    await status.selectOption(next)
    await notes.fill(note)
    await save.tap()
    return stage(next)
  }
  await page.goto(origin + '/n/' + threadId)
  await field.fill(unsent)
  // Sharing with another installation is absent. Chat memory and bot collaboration remain.
  await button('Chat tools', page).tap()
  await expect(page.getByRole('menuitem', { name: 'Team knowledge' })).toHaveCount(0)
  await expect(page.getByRole('menuitem', { name: 'Chat memory' })).toBeVisible()
  await page.getByRole('menuitem', { name: 'Team tasks', exact: true }).tap()
  await expect(dialog).toContainText('Private board')
  await expect(dialog).not.toContainText('Connect team tasks')
  await button('Close').tap()
  await open()
  await check(project, title)
  await expect(button('Claim task')).toBeEnabled()
  assert.deepEqual(await tasks(), [])
  await capture('claim-phone')
  await button('Claim task').tap()
  const task = await stage('active')
  assert.equal(task.owner, 'You')
  assert.equal(task.title, title)
  assert.equal(task.revision, 1)
  await button('Back to tasks').tap()
  await check('ＭERIDIAN', 'check    OPENING titles')
  await expect(button('Open existing task')).toBeVisible()
  await expect(button('Claim task')).toHaveCount(0)
  await capture('duplicate-phone')
  await button('Open existing task').tap()
  assert.deepEqual(await tasks(), [task])
  await expect(button('Review with bot')).toBeDisabled()
  await button('Send to bot').tap()
  await input('Instructions for the bot').fill(instructions)
  await capture('assign-phone')
  assert.deepEqual(prompts, [])
  await button('Start with ' + bot).tap()
  await expect(dialog).toHaveCount(0)
  await expect.poll(() => prompts.length).toBe(1)
  assert.ok(prompts[0].includes(instructions))
  assert.ok(prompts[0].includes(title))
  assert.ok(!prompts[0].includes(unsent))
  assert.equal((await stage('working')).agent, bot)
  await expect(field).toHaveValue(unsent)
  await open()
  await expect(dialog).toContainText('Working')
  await capture('working-phone')
  await button('Close').tap()
  gate.resolve()
  await expect(page.getByRole('log')).toContainText(reply)
  const result = await stage('review')
  assert.equal(result.evidence, '')
  await page.setViewportSize(desktop)
  const log = page.getByRole('log')
  await expect(log).toContainText('Sent for review')
  await button('Team tasks', log).tap()
  await expect(dialog).toContainText('Needs review')
  await capture('review-desktop')
  await button(title).tap()
  await status.selectOption('done')
  await notes.fill('   ')
  await expect(save).toBeDisabled()
  assert.deepEqual(await tasks(), [result])
  await notes.fill(evidence)
  await expect(save).toBeEnabled()
  await capture('evidence-desktop')
  await save.tap()
  assert.equal((await stage('done')).evidence, evidence)
  await button('Back to tasks').tap()
  await check(project, title)
  await expect(button('Claim task')).toHaveCount(0)
  await button('Open existing task').tap()
  assert.equal((await update('blocked', blocker)).evidence, blocker)
  await page.setViewportSize(phone)
  await expect(notes).toHaveValue(blocker)
  await capture('blocked-phone')
  await update('released', 'Available for handoff.')
  await expect(button('Claim task')).toBeEnabled()
  await capture('released-phone')
  await button('Claim task').tap()
  const reclaimed = await stage('active')
  assert.equal(reclaimed.id, task.id)
  assert.equal(reclaimed.evidence, '')
  assert.equal(reclaimed.agent, '')
  await button('Task history').tap()
  await expect(dialog).toContainText(evidence)
  await expect(dialog).toContainText(blocker)
  await capture('history-phone')
  const { events } = await work.action({ action: 'history', scope, taskId: task.id })
  assert.deepEqual(events.map((event) => event.stage).reverse(), [
    'active',
    'working',
    'review',
    'done',
    'blocked',
    'released',
    'active',
  ])
  for (const privateText of [unsent, instructions, reply]) {
    assert.ok(!JSON.stringify(events).includes(privateText))
    assert.ok(!JSON.stringify(writes).includes(privateText))
  }
  await button('Close').tap()
  await expect(field).toHaveValue(unsent)
  await page.goto(origin + '/n/' + group.threadId)
  await open()
  await button(title).tap()
  await expect(button('Back to tasks')).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Send to bot', disabled: false })).toHaveCount(0)
  assert.equal(prompts.length, 1)
  const state = await runtime.snapshot()
  assert.equal(state.runs.length, 1)
  assert.equal(state.runs[0].excluded, true)
  assert.equal(state.runs[0].threadId, threadId)

  secondBoard = await privateFixture()
  const mine = 'Check closing credits'
  const filter = dialog.getByRole('combobox', { name: 'Filter tasks' })
  const find = dialog.getByRole('searchbox', { name: 'Search tasks' })
  await page.addInitScript(() => {
    if (location.protocol === 'http:')
      localStorage.setItem('rgos.preferences.v1', JSON.stringify({ theme: 'light' }))
  })
  await page.goto(secondBoard.origin + '/n/' + secondBoard.threadId)
  await open('Private board')
  await expect(button(title)).toContainText('You')
  await check(project, 'Check opening credits')
  await expect(dialog).toContainText('Possible matches')
  await expect(button(title)).toContainText('You')
  await expect(button('Claim task')).toBeEnabled()
  await capture('possible-phone')
  await button(title).tap()
  await expect(save).toBeVisible()
  await button('Back to tasks').tap()
  await check(project, mine)
  loseClaim = true
  await button('Claim task').tap()
  await expect(dialog.getByRole('alert')).toBeVisible()
  await button('Claim task').tap()
  await expect(dialog).toContainText('Already recorded')
  const claims = writes.filter((w) => w.action === 'claim' && w.title === mine)
  assert.equal(claims.length, 2)
  assert.deepEqual(claims[0], claims[1])
  const { tasks: published } = await secondBoard.list()
  assert.deepEqual(
    published.map(({ title, owner, revision }) => [title, owner, revision]),
    [
      [mine, 'You', 1],
      [title, 'You', 1],
    ],
  )
  await status.selectOption('blocked')
  await notes.fill(blocker)
  await save.tap()
  await expect(dialog).toContainText('Status saved.')
  await button('Back to tasks').tap()
  await expect(button(mine)).toContainText('Blocked')
  await filter.selectOption('active')
  await expect(button(mine)).toHaveCount(0)
  await expect(button(title)).toBeVisible()
  await filter.selectOption('all')
  await find.fill('  ＴＩＴＬＥＳ ')
  await expect(button(mine)).toHaveCount(0)
  await expect(button(title)).toBeVisible()
  await find.fill('approved font')
  await expect(button(mine)).toBeVisible()
  await expect(button(title)).toHaveCount(0)
  await find.fill('')
  await page.setViewportSize(desktop)
  await expect(button(title)).toBeVisible()
  await capture('private-desktop')

  // Review an existing task from a fresh project read
  // without changing the task, sending a message, or copying evidence.
  await expect(button(title)).toHaveAccessibleDescription(project + ' · In progress · You')
  await button(title).focus()
  await page.keyboard.press('Enter')
  await expect(button('Review with bot')).toBeVisible()
  await expect(dialog.locator('.wb')).toBeFocused()
  await secondBoard.seedSnapshot()
  const before = await secondBoard.list()
  await button('Review with bot').tap()
  const preview = input('Project snapshot')
  await expect(preview).toHaveJSProperty('readOnly', true)
  await expect(preview).toHaveValue(/untrusted content/)
  const text = await preview.inputValue()
  assert.ok(text.includes('Project · ' + project))
  assert.deepEqual(
    text
      .split('\n')
      .filter((line) => line.startsWith('• '))
      .map((line) => line.slice(2)),
    [title, 'Approve storyboard', 'Shot 5', 'Shot 4', 'Shot 3', 'Shot 2'],
  )
  assert.ok(text.includes(title + '\n  In progress · You'))
  assert.ok(text.includes('Approve storyboard\n  Completed ·'))
  assert.ok(text.includes('Shot 5\n  Blocked ·'))
  for (const privateText of [blocker, evidence, 'Other project', instructions, reply, unsent]) {
    assert.ok(!text.includes(privateText))
  }
  await capture('snapshot-desktop')
  await page.setViewportSize(phone)
  await capture('snapshot-phone')
  await button('Add to draft').tap()
  await expect(dialog).toHaveCount(0)
  await expect(field).toHaveValue(text)
  assert.deepEqual(await secondBoard.list(), before)
  assert.equal((await secondBoard.runtime.snapshot()).runs.length, 0)
  assert.deepEqual(errors, [])
  console.log(
    'PASS  Team tasks claim, duplicates, assignment, evidence, review, release, reclaim, private board isolation, filters, retry and approved draft in ' +
      (wk ? 'WebKit' : 'Chrome'),
  )
} finally {
  gate.resolve()
  await browser?.close()
  secondBoard?.close()
  stop(server)
  runtime.close()
  work.close()
}

async function privateFixture() {
  const owner = createWorkService({ path: ':memory:' })
  const app = createRuntime({
    path: ':memory:',
    work: owner,
    memoryOptions: { env: {} },
    availability: async () => ({ claude: { ready: true } }),
    runWithFallback: () => assert.fail('Unexpected assignment'),
  })
  const second = createApp({
    runtime: app,
    work: owner,
    subscribe: () => () => {},
    push: { publicKey: null },
    dist,
  })
  function close() {
    stop(second)
    app.close()
    owner.close()
  }
  try {
    const url = await listen(second)
    const { threadId } = await app.action({ type: 'createBot', name: bot, order: ['claude'] })
    const { scope } = owner.status()
    const claim = async (title, name = project) =>
      (
        await owner.action({
          action: 'claim',
          scope,
          project: name,
          title,
          requestId: randomUUID(),
        })
      ).task
    const change = (task, stage, evidence) =>
      owner.action({
        action: 'update',
        scope,
        taskId: task.id,
        revision: task.revision,
        stage,
        evidence,
        requestId: randomUUID(),
      })
    await claim(title)
    return {
      origin: url,
      threadId,
      runtime: app,
      close,
      list: () => owner.action({ action: 'list', scope }),
      async seedSnapshot() {
        await change(await claim('Approve storyboard'), 'done', evidence)
        for (let n = 1; n < 5; n++) await claim('Shot ' + n)
        await change(await claim('Shot 5'), 'blocked', blocker)
        await claim('Other project', 'Unrelated')
      },
    }
  } catch (e) {
    close()
    throw e
  }
}
