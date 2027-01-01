// Production client and real reply contract, with disposable models and database.
import { chromium, expect, webkit } from '@playwright/test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { createApp } from '../../rgos/server/http.mjs'
import { createRuntime } from '../../rgos/server/runtime.mjs'
import { PROVIDERS } from '../../rgos/server/providers.mjs'

const listeners = new Set()
// The last steps make the provider fail outright or ask for a later retry.
let outcome = 'ok'
const prompts = []
const runtime = createRuntime({
  path: ':memory:',
  memoryOptions: { env: {} },
  availability: async () => Object.fromEntries(PROVIDERS.map((id) => [id, { ready: true }])),
  runWithFallback: async ([provider], prompt) => {
    prompts.push(prompt)
    if (outcome === 'fail') throw Error('Fixture failure')
    if (outcome === 'pause') throw Object.assign(Error(), { code: 'transient' })
    return { provider, text: 'Fixture answer via ' + provider + '.', attempts: [] }
  },
  onChange: () => listeners.forEach((fn) => fn()),
})
const server = createApp({
  runtime,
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
let browser
try {
  const alice = await runtime.action({ type: 'createBot', name: 'Alice', order: PROVIDERS })
  const bob = await runtime.action({ type: 'createBot', name: 'Bob', order: PROVIDERS })
  const group = await runtime.action({
    type: 'createGroup',
    title: 'Project',
    botIds: [alice.botId, bob.botId],
  })
  const source = 'A very specific reference. ' + 'Long line '.repeat(25).trim()
  await runtime.action({ type: 'send', threadId: group.threadId, text: source, requestId: 'fixture-1' })
  await expect.poll(async () => (await runtime.snapshot()).runs[0]?.status).toBe('done')
  const [original, answer] = (await runtime.snapshot()).messages
  const wk = process.env.RGOS_WEBKIT === '1'
  browser = await (wk ? webkit : chromium).launch({ headless: true })
  const page = await browser.newPage({
    viewport: { width: 375, height: 720 },
    hasTouch: true,
    isMobile: true,
    serviceWorkers: 'block',
  })
  page.setDefaultTimeout(6000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page
    .context()
    .route('**/*', (route) =>
      new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
    )
  const btn = (name, root = page) => root.getByRole('button', { name, exact: true })
  const menu = (name) => page.getByRole('menuitem', { name, exact: true })
  const article = page.getByRole('article')
  const field = page.getByRole('textbox', { name: 'Message', exact: true })
  const quote = page.getByRole('group', { name: 'Reply reference' })
  const open = async (i) => btn('Message actions', article.nth(i)).press('Enter')
  const reply = async (i) => {
    await open(i)
    await menu('Reply').tap()
  }
  async function capture(name) {
    if (process.env.RGOS_SCREENSHOTS)
      await page.screenshot({
        animations: 'disabled',
        path: process.env.RGOS_SCREENSHOTS + '/reply-' + name + '.png',
      })
    assert(
      await page.evaluate(() =>
        ['html', '.stream', '.send-area', '.composer'].every((s) => {
          const el = document.querySelector(s)
          return el.scrollWidth <= el.clientWidth + 1
        }),
      ),
    )
  }
  const url = origin + '/n/' + group.threadId
  await page.goto(url)
  await reply(0)
  await expect(quote).toContainText('A very specific reference')
  await btn('Conversations').tap()
  await btn('Alice', page.locator('.roster')).tap()
  await expect(quote).toHaveCount(0)
  await field.fill('Other chat draft')
  await page.goBack()
  await btn('Project', page.locator('.roster')).tap()
  await expect(quote).toContainText('A very specific reference')
  await capture('draft')
  await btn('Remove reply').tap()
  await expect(quote).toHaveCount(0)
  await btn('Reply to').tap()
  await menu('Bob').tap()
  await btn('Model for this message').tap()
  await menu('Gemini').tap()
  const text = 'Please clarify.'
  await field.fill(text)
  await reply(1)
  await expect(quote).toContainText('Fixture answer via claude.')
  await btn('Jump to quoted message from Alice', quote).tap()
  await expect(page).toHaveURL(url + '#m-' + answer.id)
  await expect(page.locator('article[aria-current="location"] .msg')).toContainText(answer.text)
  await expect(field).toHaveValue(text)
  const attempts = []
  await page.route('**/api/action', async (route) => {
    attempts.push(route.request().postDataJSON())
    if (attempts.length === 1) {
      await route.fetch()
      return route.abort()
    }
    return route.continue()
  })
  await btn('Send').tap()
  await expect(page.locator('.compose-error')).toBeVisible()
  await expect(quote).toContainText(answer.text)
  await btn('Send').tap()
  await expect(quote).toHaveCount(0)
  await page.unroute('**/api/action')
  assert.equal(attempts.length, 2)
  assert.deepEqual(attempts[0], attempts[1])
  assert.equal(attempts[0].replyTo, answer.id)
  assert.equal(attempts[0].text, text)
  assert.equal(attempts[0].botId, bob.botId)
  assert.equal(attempts[0].model, 'gemini')
  await expect(article).toHaveCount(4)
  const sent = article.nth(2)
  await expect(sent.locator('.msg')).toHaveText(text)
  await expect(btn('Earlier messages in context', sent)).toHaveCount(0)
  await expect(btn('Jump to quoted message from Alice', sent)).toBeVisible()
  await capture('sent')
  await page.reload()
  await btn('Jump to quoted message from Alice', sent).tap()
  await expect(page).toHaveURL(url + '#m-' + answer.id)
  await page.setViewportSize({ width: 1280, height: 800 })
  await reply(0)
  await field.fill('Keep this draft')
  await runtime.action({ type: 'setRecall', runId: original.runId, excluded: true })
  await expect(quote).toContainText('unavailable')
  await expect(btn('Send')).toBeDisabled()
  await open(0)
  await expect(menu('Reply')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await capture('excluded')
  await open(2)
  await expect(menu('Reply')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(btn('Show source')).toBeVisible()
  await btn('Restore').click()
  await expect(btn('Show source')).toHaveCount(0)
  await expect(field).toHaveValue('Keep this draft')
  await reply(2)
  await expect(quote).toContainText(text)
  await expect(btn('Send')).toBeEnabled()
  await btn('Remove reply').click()
  await expect(field).toHaveValue('Keep this draft')
  // Return to this chat before the in-flight request resolves. A second
  // component must not treat the pending draft as editable or send it twice.
  let release
  const slow = new Promise((resolve) => {
    release = resolve
  })
  const held = page.waitForRequest('**/api/action')
  await page.route('**/api/action', async (route) => {
    await slow
    return route.continue()
  })
  await btn('Send').click()
  await held
  try {
    await btn('Alice', page.locator('.roster')).click()
    await field.fill('Private new draft')
    await btn('Project', page.locator('.roster')).click()
    await expect(field).toHaveValue('Keep this draft')
    await expect(field).toHaveAttribute('readonly', '', { timeout: 1000 })
    await expect(btn('Send')).toBeDisabled()
  } finally {
    release()
  }
  await expect(field).toHaveValue('')
  await expect(article).toHaveCount(6)
  await btn('Alice', page.locator('.roster')).click()
  await expect(field).toHaveValue('Private new draft')
  // A failed request offers Send again on the failed answer and in the
  // owner's menu. One press starts one new task for the same bot and model.
  const again = (root) => btn('Send again', root)
  const posts = []
  const record = (route) => {
    posts.push(route.request().postDataJSON())
    return route.continue()
  }
  const runCount = async () => (await runtime.snapshot()).runs.length
  const fail = async (data) => {
    outcome = 'fail'
    const { runId } = await runtime.action({ type: 'send', threadId: group.threadId, ...data })
    await expect
      .poll(async () => (await runtime.snapshot()).runs.find((run) => run.id === runId).status)
      .toBe('error')
    outcome = 'ok'
  }
  const question = '@Bob Check the launch numbers.'
  await fail({ text: question, model: 'gemini', requestId: 'fixture-failed' })
  await btn('Project', page.locator('.roster')).click()
  await expect(article).toHaveCount(8)
  await expect(article.nth(7).locator('.msg')).toHaveText(
    'Gemini did not return a usable answer. Send “try again” and I’ll redo this request.',
  )
  await expect(again(article.nth(7))).toBeVisible()
  await expect(again()).toHaveCount(1)
  await capture('send-again')
  await open(4)
  await expect(menu('Copy message')).toBeVisible()
  await expect(menu('Send again')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await open(6)
  await expect(menu('Send again')).toBeVisible()
  await page.keyboard.press('Escape')
  await field.fill('Unsent note')
  let runs = await runCount()
  let asked = prompts.length
  let resume
  const waiting = new Promise((resolve) => {
    resume = resolve
  })
  await page.route('**/api/action', async (route) => {
    await waiting
    return record(route)
  })
  const first = page.waitForRequest('**/api/action')
  await again().click()
  await first
  try {
    await expect(again()).toBeDisabled()
  } finally {
    resume()
  }
  await expect(article).toHaveCount(10)
  await expect(article.nth(8).locator('.msg')).toHaveText(question)
  await expect(article.nth(9).locator('.msg')).toContainText('Fixture answer via gemini.')
  await page.unroute('**/api/action')
  assert.equal(posts.length, 1)
  assert.equal(posts[0].type, 'send')
  assert.equal(posts[0].text, question)
  assert.equal(posts[0].botId, bob.botId)
  assert.equal(posts[0].model, 'gemini')
  assert.match(posts[0].requestId, /^[0-9a-f-]{36}$/)
  assert.equal(await runCount(), runs + 1)
  assert.equal(prompts.length, asked + 1)
  assert(prompts.at(-1).includes('Check the launch numbers.'))
  await expect(field).toHaveValue('Unsent note')
  await expect(again()).toHaveCount(1)
  await expect(again()).toBeEnabled()
  await expect(page.locator('.compose-error')).toHaveCount(0)
  // Several bots are reached again through the same names, with one button.
  await fail({ text: '@everyone Name one risk.', requestId: 'fixture-everyone' })
  await expect(article).toHaveCount(13)
  await expect(again()).toHaveCount(2)
  runs = await runCount()
  asked = prompts.length
  await page.route('**/api/action', record)
  await again(article.nth(12)).click()
  await expect(article).toHaveCount(16)
  await expect(article.nth(15).locator('.msg')).toContainText('Fixture answer via')
  assert.equal(posts.length, 2)
  assert.equal(posts[1].text, '@everyone Name one risk.')
  assert(!('botId' in posts[1]) && !('model' in posts[1]) && !('replyTo' in posts[1]))
  assert.notEqual(posts[1].requestId, posts[0].requestId)
  assert.equal(await runCount(), runs + 1)
  assert.equal(prompts.length, asked + 2)
  // A reply whose source left recall is handed back, never sent without it.
  await fail({ text: '@Bob Expand on that.', replyTo: answer.id, requestId: 'fixture-reply' })
  await expect(article).toHaveCount(18)
  await expect(btn('Jump to quoted message from Alice', article.nth(16))).toBeVisible()
  await runtime.action({ type: 'setRecall', runId: original.runId, excluded: true })
  await expect(btn('Jump to quoted message from Alice', article.nth(16))).toHaveCount(0)
  runs = await runCount()
  await again(article.nth(17)).click()
  await expect(page.locator('.compose-error')).toContainText('Send or clear your current message')
  await expect(field).toHaveValue('Unsent note')
  await field.fill('')
  await again(article.nth(17)).click()
  await expect(field).toHaveValue('@Bob Expand on that.')
  await expect(page.locator('.compose-error')).toContainText('cannot be repeated as it was')
  assert.equal(posts.length, 2)
  assert.equal(await runCount(), runs)
  await field.fill('')
  // A paused task keeps Resume and Stop only. Once stopped, the owner's menu
  // sends it again to this chat's bot and leaves the draft here alone.
  await btn('Alice', page.locator('.roster')).click()
  await expect(field).toHaveValue('Private new draft')
  const direct = (await runtime.snapshot()).threads.find(
    (thread) => !thread.group && thread.botIds[0] === alice.botId,
  )
  outcome = 'pause'
  await runtime.action({
    type: 'send',
    threadId: direct.id,
    text: 'Summarize the plan.',
    requestId: 'fixture-paused',
  })
  await expect(btn('Resume', article.nth(1))).toBeVisible()
  outcome = 'ok'
  await expect(again()).toHaveCount(0)
  await open(0)
  await expect(menu('Copy message')).toBeVisible()
  await expect(menu('Send again')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await btn('Stop', article.nth(1)).click()
  await expect(article.nth(1).locator('.msg')).toHaveText('Stopped.')
  await expect(again(article.nth(1))).toBeVisible()
  runs = await runCount()
  asked = prompts.length
  await open(0)
  await menu('Send again').click()
  await expect(article).toHaveCount(4)
  await expect(article.nth(3).locator('.msg')).toContainText('Fixture answer via')
  await page.unroute('**/api/action')
  assert.equal(posts.length, 4)
  assert.deepEqual([posts[2].type, posts[3].type], ['stop', 'send'])
  assert.equal(posts[3].text, 'Summarize the plan.')
  assert(!('botId' in posts[3]))
  assert.equal(await runCount(), runs + 1)
  assert.equal(prompts.length, asked + 1)
  assert(prompts.at(-1).includes('Summarize the plan.'))
  await expect(field).toHaveValue('Private new draft')
  assert.deepEqual(errors, [])
  console.log(
    'PASS: quoted replies, independent drafts, source links, model and recipient, retry without duplication, recall exclusion and removal, send again after a failed or stopped task.',
  )
} finally {
  await browser?.close()
  server.closeAllConnections()
  server.close()
  runtime.close()
}
