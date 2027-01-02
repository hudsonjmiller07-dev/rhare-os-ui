// Exercise the real event stream, worker, storage wrapper and production UI.
// Provider text is gated so every intermediate state is observable.
import { chromium, expect, webkit } from '@playwright/test'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import { createRuntime } from '../../rgos/server/runtime.mjs'
import { openStorage } from '../../rgos/server/storage.mjs'
import { createApp } from '../../rgos/server/http.mjs'
import { PROVIDERS, runWithFallback } from '../../rgos/server/providers.mjs'

const wk = process.env.RGOS_WEBKIT === '1'
const dir = mkdtempSync(join(tmpdir(), 'rgos-preview-'))
const storage = openStorage({ directory: dir })
const listeners = new Set()
const calls = []
const runtime = createRuntime({
  path: join(dir, 'sample.sqlite'),
  availability: async () => Object.fromEntries(PROVIDERS.map((id) => [id, { ready: true }])),
  memoryOptions: { env: {} },
  onChange: () => listeners.forEach((fn) => fn()),
  runWithFallback: (order, text, hooks) =>
    runWithFallback(order, text, {
      ...hooks,
      run: (provider, prompt, opts) => {
        const gate = Promise.withResolvers()
        calls.push({
          ...gate,
          provider,
          send: opts.onPartial,
          signal: opts.signal,
          task: prompt.split('Current task: ').at(-1),
        })
        return gate.promise
      },
    }),
})
const server = createApp({
  runtime: storage.protect(runtime),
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
  const { threadId, botId } = await runtime.action({
    type: 'createBot',
    name: 'Aster',
    order: ['claude', 'grok'],
  })
  const other = await runtime.action({ type: 'createBot', name: 'Mia', order: ['chatgpt'] })
  browser = await (wk ? webkit : chromium).launch({ headless: true })
  const errors = []
  let refreshes = 0
  async function view(id, width, height) {
    const page = await browser.newPage({
      viewport: { width, height },
      hasTouch: true,
      serviceWorkers: 'block',
    })
    page.setDefaultTimeout(7000)
    page.on('pageerror', (e) => errors.push(e.message))
    await page.route('**/*', (r) => {
      const url = new URL(r.request().url())
      if (url.origin !== origin) return r.abort()
      if (url.pathname === '/api/state') refreshes++
      return r.continue()
    })
    await page.goto(origin + '/n/' + id)
    await expect(page.locator('.composer textarea')).toBeVisible()
    return page
  }
  const desk = await view(threadId, 1280, 820)
  const phone = await view(threadId, 320, 568)
  const otherChat = await view(other.threadId, 390, 844)
  const live = desk.locator('.live-answer'),
    narrow = phone.locator('.live-answer')
  const button = (page, name) => page.getByRole('button', { name, exact: true })
  const type = (page, text) => page.locator('.composer textarea').fill(text)
  const send = async (page, text) => {
    await type(page, text)
    await button(page, 'Send').click()
    await expect(page.locator('.composer textarea')).toHaveValue('')
  }
  const until = async (n) => {
    await expect.poll(() => calls.length).toBe(n)
    return calls[n - 1]
  }
  const snap = async (page, name) => {
    await page.evaluate(() => document.fonts.ready)
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
    await expect(page.locator('.composer textarea')).toBeInViewport()
    if (process.env.RGOS_SCREENSHOTS)
      await page.screenshot({
        animations: 'disabled',
        path: join(process.env.RGOS_SCREENSHOTS, 'writing-' + name + '.png'),
      })
  }
  await send(desk, 'Draft a launch announcement for the harbor tour.')
  const first = await until(1)
  first.send('{"text":"Meet us at the pier')
  for (const page of [desk, phone]) {
    const typing = page.locator('.live-task')
    await expect(typing.locator('.avatar')).toBeVisible()
    await expect(typing.locator('.task-pulse i')).toHaveCount(0)
    await expect(typing.locator('.task-words')).toHaveText('Putting it together')
    await expect(typing.locator('small')).toHaveCount(0)
    await expect(page.locator('.live-answer')).toHaveCount(0)
    await expect(page.locator('.is-typing .bubble')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  }
  await type(phone, 'Unsent local follow-up')
  await snap(desk, 'desktop')
  await snap(phone, 'phone')
  const inspect = (page) => button(page, 'View task activity').click()
  const closeActivity = (page) =>
    page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).click()
  await inspect(desk)
  await inspect(phone)
  await expect(live).toHaveText('Meet us at the pier')
  await expect(narrow).toHaveText('Meet us at the pier')
  await expect(otherChat.locator('.live-answer')).toHaveCount(0)
  const idle = refreshes
  first.send(' at sunrise.\\n')
  await expect(live).toContainText('sunrise.')
  first.send('We’ll follow the lighthouse trail and watch the fleet come in.')
  await expect(narrow).toContainText('fleet come in.')
  assert.equal(refreshes, idle, 'a token must not trigger a workspace read')
  first.send(' <button>Unsafe</button> [link](https://example.test)","handoffs":[{"task":"internal-only"}]}')
  await expect(narrow).toContainText('<button>Unsafe</button>')
  await expect(narrow.locator('a,button')).toHaveCount(0)
  await expect(desk.locator('body')).not.toContainText('internal-only')
  await expect(phone.locator('.composer textarea')).toHaveValue('Unsent local follow-up')
  await desk.reload()
  await inspect(desk)
  await expect(live).toContainText('fleet come in.')
  first.reject(Object.assign(Error(), { code: 'transient' }))
  const second = await until(2)
  assert.equal(second.provider, 'grok')
  await expect(live).toHaveCount(0)
  second.send('{"text":"A different line')
  await expect(narrow).toHaveText('A different line')
  await closeActivity(desk)
  await expect(desk.locator('.live-task')).toHaveAccessibleDescription(/Switched to Grok/)
  second.resolve('{"text":"**Sail at dawn.** Join our harbor tour."}')
  await expect(desk.locator('article.theirs strong').filter({ hasText: 'Sail at dawn.' })).toBeVisible()
  await expect(narrow).toHaveCount(0)
  await closeActivity(phone)
  await expect(phone.locator('.composer textarea')).toHaveValue('Unsent local follow-up')
  assert.doesNotMatch(JSON.stringify(await runtime.snapshot()), /internal-only|different line|fleet come in/)
  await send(desk, 'Make a longer version')
  const next = await until(3)
  next.send('{"text":"' + 'A full sentence about our launch plans. '.repeat(75))
  await inspect(phone)
  await expect(narrow).toContainText('launch plans')
  await closeActivity(phone)
  await expect(button(phone, 'Stop task')).toBeVisible()
  await type(desk, 'stop!')
  await button(desk, 'Stop current task').click()
  await expect(narrow).toHaveCount(0)
  await expect(desk.locator('.composer textarea')).toHaveValue('')
  assert.equal(next.signal.aborted, true)
  next.send('stale')
  next.resolve('stale')
  await expect(desk.locator('article.theirs').last()).toContainText('Stopped.')
  assert.equal(calls.length, 3)
  await send(desk, 'stop')
  const plain = await until(4)
  assert.equal(plain.task, 'stop')
  plain.send('{"text":"first job')
  await expect(live).toHaveCount(0)
  // A plain follow-up joins the active turn. Reply explicitly to an earlier
  // answer so there are two independent tasks and Cancel needs a choice.
  await button(desk.locator('article.theirs').first(), 'Reply').press('Enter')
  await expect(desk.getByRole('group', { name: 'Reply reference' })).toContainText('Sail at dawn.')
  await send(desk, 'One more')
  // An independent reply has its own placeholder in the plain transcript.
  await expect(desk.locator('.live-task')).toHaveCount(2)
  await expect(desk.locator('.live-task').filter({ hasText: 'In the queue' })).toHaveCount(1)
  await expect(button(desk, 'Current tasks')).toHaveAccessibleDescription(/1 in progress · 1 queued/)
  await type(desk, 'Cancel')
  await button(desk, 'Choose task to stop').click()
  const tasks = desk.getByRole('dialog', { name: 'Current tasks' })
  await expect(tasks.getByRole('group', { name: 'Queued' })).toContainText('One more')
  await expect(tasks.getByRole('group', { name: 'In progress' })).toContainText('stop')
  assert.equal(plain.signal.aborted, false)
  await desk.keyboard.press('Escape')
  plain.resolve('First reply')
  const last = await until(5)
  last.resolve('Final reply')
  await expect(desk.locator('article.theirs').last()).toContainText('Final reply')
  await expect(desk.locator('body')).not.toContainText('stale')
  assert.equal(calls.length, 5)
  // A sequential plan reuses a single bubble. Stop must still explain that
  // all of the remaining steps would be cancelled.
  await send(desk, 'Polish the announcement in three steps')
  const prep = await until(6)
  prep.resolve(
    JSON.stringify({
      text: 'First draft',
      steps: [
        { model: 'claude', task: 'Edit' },
        { model: 'grok', task: 'Publish final text' },
      ],
    }),
  )
  const hidden = await until(7)
  await expect(desk.locator('.working')).toHaveAccessibleDescription(/Following the plan/)
  assert.equal(hidden.send, undefined)
  await type(desk, 'STOP')
  await button(desk, 'Choose task to stop').click()
  await expect(desk.getByRole('dialog', { name: 'Current tasks' })).toContainText('all its steps')
  await desk.keyboard.press('Escape')
  assert.equal(hidden.signal.aborted, false)
  hidden.resolve('Internal edit only')
  const end = await until(8)
  end.send('{"text":"Last pass')
  await inspect(phone)
  await expect(narrow).toHaveText('Last pass')
  await closeActivity(phone)
  end.resolve('{"text":"All done."}')
  await expect(desk.locator('article.theirs').last()).toContainText('All done.')
  await expect(desk.locator('article.theirs').last()).not.toContainText('Internal edit only')

  // A dismissed group question remains available, but cannot turn a later
  // Stop command into a new request to the provider.
  const group = await runtime.action({
    type: 'createGroup',
    title: 'Cove review',
    botIds: [botId, other.botId],
  })
  const room = await view(group.threadId, 375, 745)
  await send(room, 'Which account?')
  const question = await until(9)
  question.resolve(
    JSON.stringify({
      text: 'Please choose one',
      questions: [{ question: 'Which channel?', options: ['Shorts', 'Reels'] }],
    }),
  )
  await button(room, 'Later').click()
  await send(room, 'Draft a second announcement')
  const active = await until(10)
  await expect(button(room, 'Stop task')).toBeVisible()
  assert.ok((await runtime.snapshot()).messages.some((m) => m.clarification && !m.clarification.answeredBy))
  await type(room, 'Stop')
  await button(room, 'Stop current task').click()
  await expect(room.locator('article.theirs').last()).toContainText('Stopped.')
  assert.equal(active.signal.aborted, true)
  active.resolve('Late reply')
  await room.reload()
  await expect(room.locator('article.theirs').last()).toContainText('Stopped.')
  assert.equal(calls.length, 10)
  assert.deepEqual(errors, [])
  console.log(
    'PASS live drafts on two devices, reload, no cross-chat rendering, no token-triggered state reads, inert content, fallback, typed Stop, ambiguous cancellation and authoritative finish · ' +
      (wk ? 'WebKit' : 'headless Chromium'),
  )
} finally {
  await browser?.close()
  runtime.close()
  for (const call of calls) call.resolve('closed')
  server.close()
  server.closeAllConnections()
  storage.close()
  rmSync(dir, { recursive: true, force: true })
}
