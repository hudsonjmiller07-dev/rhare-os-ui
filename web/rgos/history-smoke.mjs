// Production UI, a disposable chat database and a fresh offline browser profile.
import { chromium, webkit } from '@playwright/test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import { createApp } from '../../rgos/server/http.mjs'
import { createRuntime } from '../../rgos/server/runtime.mjs'
import { PROVIDERS } from '../../rgos/server/providers.mjs'

const directory = mkdtempSync(join(tmpdir(), 'rgos-history-'))
const path = join(directory, 'chat.sqlite')
const listeners = new Set()
const prompts = []
const open = () =>
  createRuntime({
    path,
    memoryOptions: { env: {} },
    availability: async () =>
      Object.fromEntries(PROVIDERS.map((id) => [id, { ready: true, reason: 'Offline fixture' }])),
    runWithFallback: async (order, prompt) => {
      prompts.push({ order, prompt })
      return { provider: order[0], text: 'Completed request ' + prompts.length }
    },
    onChange: () => listeners.forEach((fn) => fn()),
  })

// Populate completed turns directly before opening the real worker so this
// check never waits for thousands of simulated inference and recall passes.
const history = []
const needle = 'Ibis renewal'
const marker = 'Linden-0428'
const turnCount = 1100
const middle = 430
const order = ['claude', 'chatgpt']
function populate({ botId, threadId }) {
  const db = new DatabaseSync(path)
  try {
    const run = db.prepare("INSERT INTO runs VALUES(?,?,?,NULL,NULL,'done',?)")
    const message = db.prepare("INSERT INTO messages VALUES(?,?,?,?,?,?,'done',?)")
    const job = db.prepare("INSERT INTO jobs VALUES(?,?,NULL,?,?,NULL,0,'done',0)")
    const permission = db.prepare('INSERT INTO job_permissions VALUES(?,?,?)')
    db.exec('BEGIN IMMEDIATE')
    for (let i = 0; i < turnCount; i++) {
      const at = Date.UTC(2024, 1, 1) + i * 60000
      const request =
        'Request ' +
        i +
        '. ' +
        (i === middle ? needle + ' is filed as ' + marker + '.' : 'Review the incoming report.')
      const answer = 'Report ' + i + '. ' + 'Forecast and actuals are within range. '.repeat(6).trim()
      const runId = randomUUID(),
        owner = randomUUID(),
        reply = randomUUID(),
        jobId = randomUUID()
      run.run(runId, threadId, randomUUID(), at)
      message.run(owner, threadId, runId, null, request, null, at)
      message.run(reply, threadId, runId, botId, answer, 'claude', at + 1000)
      job.run(jobId, runId, reply, request)
      permission.run(jobId, botId, JSON.stringify(order))
      history.push({ id: owner, text: request }, { id: reply, text: answer })
    }
    db.exec('COMMIT')
  } finally {
    db.close()
  }
}

let browser, server, runtime
try {
  runtime = open()
  const archive = await runtime.action({ type: 'createBot', name: 'Archive', order })
  await runtime.action({ type: 'createBot', name: 'Reviewer', order: ['gemini'] })
  runtime.close()
  populate(archive)
  runtime = open()
  server = createApp({
    runtime,
    push: { publicKey: null },
    dist: process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url)),
    subscribe(fn) {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  const thread = origin + '/n/' + archive.threadId
  const wk = process.env.RGOS_WEBKIT === '1'
  browser = await (wk ? webkit : chromium).launch({ headless: true })
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, hasTouch: true })
  page.setDefaultTimeout(8000)
  const errors = [],
    responses = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('response', (r) => {
    if (new URL(r.url()).pathname === '/api/state')
      responses.push(
        r
          .body()
          .then((body) => ({ response: r, body }))
          .catch((error) => errors.push(error.message)),
      )
  })
  const log = page.getByRole('log')
  const button = (name) => page.getByRole('button', { name, exact: true })
  const menu = (name) => page.getByRole('menuitem', { name, exact: true })
  const sidebar = (name) => page.locator('.roster').getByRole('button', { name, exact: true })
  const compose = page.getByLabel('Message', { exact: true })
  const focused = page.locator('article[aria-current="location"]')
  const latest = log.getByText(history.at(-1).text, { exact: true })
  const visible = async (locator) => {
    await locator.waitFor()
    const box = await locator.boundingBox()
    const view = await page.locator('.stream').boundingBox()
    assert.ok(
      box && view && box.y + box.height > view.y && box.y < view.y + view.height,
      'message is outside scroll area',
    )
  }
  const range = async () => {
    const text = await log.locator('article .msg').allTextContents()
    const first = history.findIndex((row) => row.text === text[0])
    assert.ok(first >= 0 && text.length < history.length / 2, 'the entire archive was mounted')
    assert.deepEqual(
      text,
      history.slice(first, first + text.length).map((row) => row.text),
      'missing or duplicated rows',
    )
    return { first, end: first + text.length }
  }
  const start = performance.now()
  await page.goto(thread)
  await visible(latest)
  const initialMs = Math.round(performance.now() - start)
  const current = await range()
  assert.equal(current.end, history.length)
  await button('Earlier messages').click()
  const previous = await range()
  assert.ok(previous.first < current.first && previous.end === current.end)

  const question = 'Show the Ibis renewal reference.'
  await compose.fill(question)
  await button('Model for this message').click()
  await menu('Claude').waitFor()
  assert.equal(await menu('Gemini').count(), 0)
  await menu('ChatGPT').click()
  const searchStart = performance.now()
  await page.keyboard.press('Control+k')
  const search = page.getByRole('combobox', { name: 'Search chats' })
  await search.fill(needle)
  await page.getByRole('option', { name: /Ibis renewal/ }).click()
  await visible(focused.locator('mark'))
  const searchMs = Math.round(performance.now() - searchStart)
  const link = thread + '#m-' + history[middle * 2].id
  assert.equal(page.url(), link)
  const target = await range()
  assert.ok(target.first > 0 && target.end < history.length)
  await button('Earlier messages').click()
  const older = await range()
  assert.ok(older.first < target.first && older.end === target.end)
  await button('Later messages').click()
  const newer = await range()
  assert.ok(newer.first === older.first && newer.end > older.end)
  await button('Jump to latest').click()
  await visible(latest)
  await page.goBack()
  await visible(focused)
  assert.equal(page.url(), link)
  assert.equal(await compose.inputValue(), question)

  await focused.getByRole('button', { name: 'Message actions' }).press('Enter')
  await menu('Exclude exchange from recall').click()
  await button('Restore').waitFor()
  await sidebar('Reviewer').click()
  await page.locator('.who strong').getByText('Reviewer').waitFor()
  assert.equal(await compose.inputValue(), '')
  await button('Model for this message').click()
  await menu('Gemini').waitFor()
  assert.equal(await menu('ChatGPT').count(), 0)
  await page.keyboard.press('Escape')
  await compose.fill('Independent review')
  await button('Send').click()
  await log.getByText('Completed request 1').waitFor()
  assert.deepEqual(prompts[0].order, ['gemini'])
  assert.doesNotMatch(prompts[0].prompt, /Ibis renewal|Linden-0428/)
  await compose.fill('Reviewer private draft')
  await sidebar('Archive').click()
  await visible(latest)
  assert.equal(await compose.inputValue(), question)
  await button('Model for this message').filter({ hasText: 'ChatGPT' }).waitFor()
  await button('Send').click()
  await log.getByText('Completed request 2').waitFor()
  assert.equal(prompts[1].order[0], 'chatgpt')
  assert.ok(!prompts[1].prompt.includes(marker))
  await sidebar('Reviewer').click()
  await page.locator('.who strong').getByText('Reviewer').waitFor()
  assert.equal(await compose.inputValue(), 'Reviewer private draft')
  await sidebar('Archive').click()
  await log.getByText('Completed request 2').waitFor()

  // Open a distant message on a phone. New work in the same chat should
  // update the jump button without pulling the reader off the older record.
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(link)
  await page.reload()
  await visible(focused)
  await button('Restore').tap()
  await button('Restore').waitFor({ state: 'detached' })
  await runtime.action({ type: 'send', threadId: archive.threadId, text: question, requestId: randomUUID() })
  await button('New messages').waitFor()
  await visible(focused)
  await button('New messages').tap()
  await visible(log.getByText('Completed request 3'))
  assert.ok(prompts[2].prompt.includes(marker))
  await button('Earlier messages in context').last().tap()
  await page.getByRole('menuitem', { name: /Linden-0428/ }).tap()
  await visible(focused)
  assert.equal(page.url(), link)
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))

  // Export must include offscreen rows exactly once and in original order.
  await button('Chat tools').tap()
  const pendingDownload = page.waitForEvent('download')
  await menu('Export conversation').tap()
  const download = await pendingDownload
  let exported = ''
  const stream = await download.createReadStream()
  stream.setEncoding('utf8')
  for await (const part of stream) exported += part
  assert.deepEqual(
    exported.split('\n').filter((line) => /^(Request|Report) \d+\./.test(line)),
    history.map((row) => row.text),
  )
  assert.ok(exported.includes('Completed request 3') && !exported.includes('Independent review'))

  const full = [],
    changes = []
  const settled = await Promise.all(responses)
  assert.deepEqual(errors, [])
  for (const { response, body } of settled) {
    assert.equal(response.status(), 200)
    const data = JSON.parse(body)
    assert.ok(data.cursor)
    if (new URL(response.url()).searchParams.has('since')) {
      assert.equal(data.delta, true)
      changes.push(body.length)
    } else full.push(body.length)
  }
  assert.ok(full.length && changes.length)
  assert.ok(Math.max(...changes) < Math.min(...full) / 10, 'a refresh resent historical messages')
  console.log(
    'PASS large history, paging, search, direct links, permissions, drafts, recall, export and delta refreshes.',
    {
      messages: history.length,
      initialMs,
      searchMs,
      fullBytes: full[0],
      largestDeltaBytes: Math.max(...changes),
    },
  )
} finally {
  await browser?.close()
  server?.closeAllConnections()
  server?.close()
  runtime?.close()
  rmSync(directory, { recursive: true, force: true })
}
