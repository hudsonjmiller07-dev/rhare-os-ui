// A stubbed host: what a bot did, the quiet typing indicator, a spending approval, the two
// autonomy switches and the key setting. Nothing reaches a model or an app.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { chromium, expect, webkit } from '@playwright/test'
import { createApp } from '../../rgos/server/http.mjs'
import { PROVIDERS } from '../../rgos/server/providers.mjs'

const wk = process.env.RGOS_WEBKIT === '1'
const bot = { id: crypto.randomUUID(), name: 'Alex', instructions: '', order: PROVIDERS }
const thread = { id: crypto.randomUUID(), title: 'Alex', botIds: [bot.id], group: false, updatedAt: Date.now() }
const data = {
  threads: [thread],
  bots: [bot],
  runs: [],
  messages: [],
  providers: Object.fromEntries(PROVIDERS.map((id) => [id, { ready: true }])),
  vaultEnabled: true,
  teamReading: true,
  autonomy: { approvals: false, paused: false },
}
function exchange(request, reply, status = 'done') {
  const base = { threadId: thread.id, createdAt: Date.now(), runId: crypto.randomUUID(), provider: null }
  data.runs.push({ id: base.runId, threadId: thread.id, createdAt: base.createdAt, status })
  data.messages.push({ ...base, id: crypto.randomUUID(), botId: null, status: 'done', text: request })
  const message = { ...base, id: crypto.randomUUID(), botId: bot.id, status, text: '', ...reply }
  data.messages.push(message)
  return message
}
const summaries = [
  'Searched the web for “launch dates”',
  'Read notes/plan.md',
  'Ran a script in agents/alex',
  'Scheduled 3 posts in Postiz',
  'Asked Jordan to check the numbers',
  'Read ' + 'a-very-long-file-name-without-any-break-'.repeat(3),
]
const work = exchange('Do the work', {
  text: 'Done.',
  actions: summaries.map((summary, i) => ({
    tool: 'tool_' + i,
    kind: i < 2 || i === 5 ? 'read' : 'act',
    summary,
    ok: i !== 3,
  })),
})
work.updates = ['On it, pulling the launch dates now.', 'Found all 3. Scheduling the posts.']
const asking = exchange('Renew the plan', {
  text: 'I need your approval.',
  approval: {
    status: 'pending',
    summary: 'Pay the $29 renewal',
    details: 'One charge of $29.\nIt renews the yearly plan.',
    keys: ['STRIPE_API_KEY'],
  },
})
// Alex asked Eva for work. It belongs to Alex's task, and shows only in Eva's chat.
const eva = { id: crypto.randomUUID(), name: 'Eva', instructions: '', order: PROVIDERS }
const evaChat = { id: crypto.randomUUID(), title: 'Eva', botIds: [eva.id], group: false, updatedAt: Date.now() }
data.bots.push(eva)
data.threads.push(evaChat)
function pass(request, answer) {
  const shared = {
    threadId: evaChat.id, runId: work.runId, createdAt: Date.now(), provider: null, status: 'done',
    between: [bot.id, eva.id],
  }
  data.messages.push(
    { ...shared, id: crypto.randomUUID(), botId: bot.id, text: '@Eva ' + request, handoffTo: eva.id },
    { ...shared, id: crypto.randomUUID(), botId: eva.id, text: answer, handoffFrom: bot.id },
  )
}
exchange('Find the news', { progress: { phase: 'tool', note: 'Running a command', started: Date.now() }, updates: ['On it, reading the news sites now.'] }, 'working')

const listeners = new Set()
const notify = () => listeners.forEach((listener) => listener())
const posted = []
const saved = []
const entry = {
  id: crypto.randomUUID(),
  kind: 'env',
  label: 'Weather key',
  fields: { variable: 'WEATHER_API_KEY' },
  canToggle: true,
  server: '',
  revision: 1,
}
const spending = { ...entry, id: crypto.randomUUID(), label: 'Ads key', fields: { variable: 'ADS_API_KEY' }, gated: true, canToggle: false }
let rows = [entry, spending]
let finish
const server = createApp({
  runtime: {
    snapshot: async () => structuredClone(data),
    taskDetails(id) {
      if (id !== work.runId) return
      return {
        id, status: 'done', threadId: thread.id, owner: data.messages[0].id, targets: [], versions: [],
        stages: [{ id: work.id, messageId: work.id, threadId: thread.id, botId: bot.id, state: 'done', attempts: [] }],
      }
    },
    async action(payload) {
      posted.push(payload)
      if (payload.type === 'approveRequest') {
        asking.approval.status = 'running'
        finish = () => {
          asking.approval.status = 'done'
          notify()
        }
        notify()
      }
      if (payload.type === 'setTeamReading') {
        data.teamReading = payload.on
        notify()
      }
      if (payload.type === 'setAutonomy') {
        const { type, ...patch } = payload
        Object.assign(data.autonomy, patch)
        notify()
      }
      return {}
    },
  },
  vault: {
    async action(input) {
      if (input.action === 'save') {
        saved.push(input)
        rows = rows.map((row) => row.id === input.id
          ? { ...row, fields: input.fields, revision: row.revision + 1 }
          : row)
      }
      return rows
    },
  },
  push: { publicKey: null },
  dist: process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url)),
  subscribe: (listener) => (listeners.add(listener), () => listeners.delete(listener)),
})
let browser
try {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  browser = await (wk ? webkit : chromium).launch({ headless: true })
  const page = await browser.newPage({ viewport: { width: 1100, height: 850 }, serviceWorkers: 'block' })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.setDefaultTimeout(7000)
  await page.route('**/*', (route) => {
    if (new URL(route.request().url()).origin === origin) return route.continue()
    errors.push('Unexpected external request')
    return route.abort()
  })
  await page.goto(origin + '/n/' + thread.id)
  const sent = (type) => posted.filter((payload) => payload.type === type)

  const desktop = { width: 1100, height: 850 }
  const phone = { width: 390, height: 844 }
  async function pictures(name, target, restore = desktop) {
    if (!process.env.RGOS_SCREENSHOTS) return
    for (const [suffix, size] of [['mac', desktop], ['phone', phone]]) {
      await page.setViewportSize(size)
      await target.scrollIntoViewIfNeeded()
      await page.waitForTimeout(350)
      await page.screenshot({ path: process.env.RGOS_SCREENSHOTS + '/agent-' + name + '-' + suffix + '.png', animations: 'disabled' })
    }
    await page.setViewportSize(restore)
  }
  const evaRow = page.locator('#roster-chat-' + evaChat.id)
  await expect(evaRow).toBeVisible()
  pass('Set up the secret plan.', 'The routines are set up.')
  notify()
  // Both chats show a link to the private conversation. Neither shows its words.
  const mine = page.locator('.stream .transcript')
  const line = mine.locator('.bot-line')
  const hidden = async (area) => {
    for (const words of ['secret plan', 'The routines are set up']) await expect(area).not.toContainText(words)
  }
  await expect(mine).toContainText('Do the work')
  await expect(line).toHaveText('MessagedEva')
  await hidden(mine)
  await hidden(evaRow)
  // A result from Eva's own task marks her chat as unread.
  const receipt = { id: crypto.randomUUID(), threadId: evaChat.id, createdAt: Date.now(), status: 'done' }
  data.runs.push(receipt)
  data.messages.push({ ...receipt, id: crypto.randomUUID(), runId: receipt.id, provider: null, botId: eva.id, text: 'Ready.' })
  notify()
  await expect(evaRow).toHaveAttribute('data-unread', 'true')
  await evaRow.click()
  await expect(line).toHaveText('Message fromAlex')
  await hidden(mine)
  await expect(evaRow).not.toHaveAttribute('data-unread', 'true')
  await pictures('teammate-chat', line)
  await line.getByRole('button', { name: 'Open exchange with Alex' }).click()
  const exchangeView = page.getByRole('dialog', { name: 'Exchange between Alex and Eva' })
  await expect(exchangeView).toContainText('Set up the secret plan.')
  await expect(exchangeView).toContainText('The routines are set up.')
  await pictures('exchange', exchangeView)
  await page.keyboard.press('Escape')
  await expect(exchangeView).toHaveCount(0)
  // A missing sender or task must not reveal the contents in the remaining chat.
  const kept = { bots: data.bots, runs: data.runs, threads: data.threads }
  data.bots = [eva]
  data.threads = [evaChat]
  data.runs = data.runs.filter((run) => run.id !== work.runId)
  notify()
  await expect(line).toHaveText('Message fromDeleted bot')
  await hidden(mine)
  Object.assign(data, kept)
  notify()
  await expect(line).toHaveText('Message fromAlex')
  await page.locator('#roster-chat-' + thread.id).click()
  await expect(mine).toContainText('Do the work')

  const answer = page.locator('article.theirs').filter({ hasText: 'Done.' }).first()
  const activity = page.getByRole('dialog', { name: 'Task activity', exact: true })
  const trail = activity.locator('.action-trail > button')
  const list = activity.locator('.action-trail ol')
  async function openActivity() {
    await expect(mine.locator('.action-trail')).toHaveCount(0)
    await expect(mine).not.toContainText('did not work')
    await answer.getByRole('button', { name: 'Message actions', exact: true }).press('Enter')
    await page.getByRole('menuitem', { name: 'Task activity', exact: true }).click()
    await expect(trail).toHaveAttribute('aria-expanded', 'false')
    await expect(list).toBeHidden()
  }
  // What the bot wrote while it worked comes first, each in its own bubble.
  const said = mine.locator('.work-update .bubble').filter({ hasNotText: 'reading the news sites' })
  await expect(said).toHaveText(work.updates)
  await expect(mine.locator('.work-update').last()).toHaveText('On it, reading the news sites now.')
  await expect(mine.locator('.turn:has(.live-task) .work-update')).toHaveCount(0)
  const top = async (l) => (await l.boundingBox()).y
  assert.ok((await top(said.first())) < (await top(said.last())) && (await top(said.last())) < (await top(answer)))
  await pictures('updates', answer)
  await openActivity()
  await expect(trail).toHaveText('6 steps · 1 failed')
  await trail.click()
  await expect(trail).toHaveAttribute('aria-expanded', 'true')
  await expect(list.locator('li')).toHaveText(summaries)
  await expect(list.getByRole('img', { name: 'Did not work' })).toHaveCount(1)
  await pictures('activity', trail)
  await trail.click()
  await expect(list).toBeHidden()
  await trail.focus()
  await page.keyboard.press('Enter')
  await expect(list).toBeVisible()
  await page.keyboard.press('Space')
  await expect(list).toBeHidden()

  await page.keyboard.press('Escape')
  await expect(activity).toHaveCount(0)
  const typing = page.locator('.live-task')
  await expect(typing).toHaveAccessibleName('View task activity')
  await expect(typing).toHaveAttribute('aria-description', /^Alex/)
  await expect(mine.locator('.is-typing .at-work .bot-character-art[data-state="working"]')).toHaveCount(1)
  await expect(mine.locator('.task-pulse')).toHaveCount(0)
  await expect(mine).not.toContainText('Running a command')

  const card = page.getByRole('region', { name: 'Approval request' })
  await expect(card).toContainText('Pay the $29 renewal')
  await expect(card.locator('p')).toHaveText(asking.approval.details, { useInnerText: true })
  await expect(card).toContainText('Uses: STRIPE_API_KEY')
  await expect(card).toContainText('Waiting for the reply to finish')
  await expect(card.getByRole('button')).toHaveCount(0)
  asking.approval.status = 'ready'
  notify()
  await expect(card.getByRole('button', { name: 'Dismiss', exact: true })).toBeVisible()
  await pictures('approval', card)

  await page.setViewportSize({ width: 375, height: 720 })
  await expect(mine.locator('.action-trail')).toHaveCount(0)
  const fits = () =>
    page.evaluate(() =>
      [document.documentElement, ...document.querySelectorAll('.transcript,.action-trail,.agent-approval-card,.rp-settings,.rp-page')].every(
        (el) => el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().right <= innerWidth,
      ),
    )
  await expect.poll(fits).toBe(true)
  const approve = card.getByRole('button', { name: 'Approve', exact: true })
  assert.ok((await approve.boundingBox()).height >= 44)
  await approve.click()
  await expect(card).toContainText('Approved. Working on it…')
  await expect(card.getByRole('button')).toHaveCount(0)
  finish()
  await expect(card.locator('footer')).toHaveText('Approved')
  await expect(card.getByRole('button')).toHaveCount(0)
  assert.deepEqual(sent('approveRequest'), [{ type: 'approveRequest', messageId: asking.id }])
  assert.deepEqual(sent('dismissRequest'), [])

  // All the failures were in the steps that the server dropped.
  work.actions = Array.from({ length: 80 }, (_, i) => ({
    tool: 'read', kind: 'read', summary: 'Read note ' + (i + 11), ok: true,
  }))
  work.actionTotals = { count: 90, failed: 3 }
  notify()
  await openActivity()
  await expect(trail).toHaveText('90 steps · 3 failed')
  await trail.click()
  await expect.poll(fits).toBe(true)
  await expect(list.locator('li').first()).toHaveText('Earlier steps are not shown.')
  await expect(list.locator('li').last()).toHaveText('Read note 90')
  await expect(list.getByRole('img', { name: 'Did not work' })).toHaveCount(0)

  await page.keyboard.press('Escape')
  await expect(activity).toHaveCount(0)
  await expect(mine.locator('.action-trail')).toHaveCount(0)

  // Older requests can omit the keys or store them in a different shape.
  for (const [status, keys, line] of [
    ['done', undefined, 'Approved'],
    ['failed', 'STRIPE_API_KEY', 'Approved, but the action failed.'],
    ['dismissed', ['STRIPE_API_KEY', 42], 'Not approved'],
    ['unknown', undefined, 'Rhare OS could not confirm what happened.'],
    ['unrecognized', [], 'Rhare OS could not confirm what happened.'],
  ]) {
    const summary = status + 'x'.repeat(200)
    const details = 'y'.repeat(300)
    asking.approval = { status, summary, details, keys, result: status === 'done' ? 'Job 42\nAll checks passed.' : 'The payment was declined.' }
    notify()
    await expect(card.locator('strong')).toHaveText(summary)
    await expect(card).toContainText(details)
    await expect(card).toContainText(line)
    await expect(card.locator('small')).toHaveCount(0)
    await expect(card.getByRole('button')).toHaveCount(0)
    if (status === 'done') {
      const receipt = card.locator('footer p')
      await expect(receipt).toHaveCSS('white-space', 'pre-wrap')
      assert.equal(await receipt.textContent(), asking.approval.result)
    } else if (status === 'failed') await expect(card).toContainText(asking.approval.result)
    else await expect(card).not.toContainText(asking.approval.result)
    await expect.poll(fits).toBe(true)
  }

  await page.setViewportSize({ width: 1100, height: 850 })
  await page.keyboard.press('Control+,')
  const settings = page.getByRole('dialog')
  await settings.getByRole('button', { name: 'Permissions', exact: true }).click()
  const ask = settings.getByRole('switch', { name: 'Extra approvals', exact: true })
  const pause = settings.getByRole('switch', { name: 'Pause all bots', exact: true })
  const reading = settings.getByRole('switch', { name: 'Bots can read each other’s chats' })
  await expect(reading).toBeChecked()
  await reading.click()
  await expect(reading).not.toBeChecked()
  assert.deepEqual(sent('setTeamReading'), [{ type: 'setTeamReading', on: false }])
  await expect(ask).not.toBeChecked()
  await expect(pause).not.toBeChecked()
  await ask.click()
  await expect(ask).toBeChecked()
  await expect(pause).toBeEnabled()
  assert.deepEqual(sent('setAutonomy'), [{ type: 'setAutonomy', approvals: true }])
  await pause.click()
  await expect(pause).toBeChecked()
  assert.deepEqual(sent('setAutonomy')[1], { type: 'setAutonomy', paused: true })
  await expect(reading).not.toBeChecked()
  await pictures('permissions', ask)
  await page.setViewportSize({ width: 375, height: 720 })
  await expect.poll(fits).toBe(true)

  // A key with no saved choice keeps none until the owner makes one.
  await page.setViewportSize({ width: 1100, height: 850 })
  await settings.getByRole('button', { name: 'General', exact: true }).click()
  await settings.getByRole('button', { name: 'Vault', exact: true }).click()
  const box = page.getByRole('checkbox', { name: 'Ask me before a bot uses this key', exact: true })
  const save = async (change) => {
    await page.getByRole('button', { name: /^Weather key/ }).click()
    await page.getByRole('button', { name: 'Edit', exact: true }).click()
    await change()
    await page.getByRole('button', { name: 'Save changes', exact: true }).click()
    await expect(page.getByText('Changes saved.')).toBeVisible()
    return saved.at(-1).fields
  }
  assert.deepEqual(await save(async () => {
    await expect(box).not.toBeChecked()
    await pictures('vault-key', box)
  }), { variable: 'WEATHER_API_KEY', note: '' })
  assert.deepEqual(await save(() => box.check()), { variable: 'WEATHER_API_KEY', note: '', approval: 'ask' })
  assert.deepEqual(await save(() => box.uncheck()), { variable: 'WEATHER_API_KEY', note: '', approval: 'auto' })
  await page.getByRole('button', { name: /^Ads key/ }).click()
  await page.getByRole('button', { name: 'Edit', exact: true }).click()
  await expect(box).toHaveCount(0)
  // The prior dialog's inert exit animation still contains its help text.
  const rule = page.locator('#vt-approval-help')
  await expect(rule).toHaveText('Spending always needs your approval.')
  await expect(rule).toBeVisible()
  await pictures('vault-spending', rule)
  await page.getByRole('button', { name: 'Save changes', exact: true }).click()
  await expect(page.getByText('Changes saved.')).toBeVisible()
  assert.deepEqual(saved.at(-1).fields, { variable: 'ADS_API_KEY', note: '' })

  assert.deepEqual(errors, [])
  console.log(
    'PASS: ' + (wk ? 'WebKit' : 'Chrome') + ' activity trail, quiet tool progress, approval, autonomy and key setting.',
  )
} finally {
  await browser?.close()
  server.closeAllConnections()
  server.close()
}
