// Real scheduler, approval card and event stream. The in-memory worker's
// synthetic provider stops at each turn so the in-flight chat is observable.
import { chromium, expect, webkit } from '@playwright/test'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { createApp } from '../../rgos/server/http.mjs'
import { createRuntime } from '../../rgos/server/runtime.mjs'
import { pickChatTool } from './check-ui.mjs'

// Use the turn's local shim and real routine tools. No connected app or key.
async function tool({ command, args, env }, name, input) {
  const child = spawn(command, args, { env })
  const lines = createInterface({ input: child.stdout })
  try {
    async function ask(id) {
      const params = { name, arguments: input }
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params }) + '\n')
      const [line] = await once(lines, 'line', { signal: AbortSignal.timeout(5000) })
      return JSON.parse(line).result
    }
    // An ordinary card request can ask the client once to speak first.
    // Routine tools must already be usable without an opening message.
    const first = await ask(1)
    const retry = name === 'request_approval' && /^Nothing ran yet\. First call update_owner/.test(first.content[0].text)
    const result = retry ? await ask(2) : first
    expect(result.isError, result.content[0].text).toBe(false)
  } finally {
    lines.close()
    child.kill()
  }
}

let clock = Date.parse('2027-06-01T08:59:00Z')
const listeners = new Set()
const turns = []
const runtime = createRuntime({
  path: ':memory:',
  memoryOptions: { env: {} },
  routineOptions: { now: () => clock },
  agentTurns: true,
  availability: async () => ({ claude: { ready: true } }),
  onChange: () => listeners.forEach((fn) => fn()),
  async runWithFallback([provider], prompt, hooks) {
    hooks.onStart(provider)
    const { promise, resolve } = Promise.withResolvers()
    turns.push({ prompt, mcp: hooks.tools?.mcp, resolve })
    return { provider, text: JSON.stringify({ text: await promise }), attempts: [] }
  },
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

let browser
try {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  const { threadId } = await runtime.action({ type: 'createBot', name: 'Aster', order: ['claude'] })
  const prompt = 'Check when the studio pass expires.'
  const original = 'Studio pass'
  const title = 'Studio access reminders for the Brightview production and sound engineering team'
  const requestApproval = () => tool(turns.at(-1).mcp, 'request_approval', {
    summary: 'Renew the studio pass', details: 'One month for $10.',
  })
  browser = await (process.env.RGOS_WEBKIT === '1' ? webkit : chromium).launch({ headless: true })
  const page = await browser.newPage({ viewport: { width: 1250, height: 820 }, serviceWorkers: 'block' })
  const errors = []
  page.setDefaultTimeout(7000)
  page.on('pageerror', (e) => {
    // Reload may interrupt a state read in WebKit.
    if (!e.message.endsWith('/api/state due to access control checks.')) errors.push(e.message)
  })
  await page.route('**/*', (route) =>
    new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
  )
  await page.goto(origin + '/n/' + threadId)
  const field = page.locator('.composer textarea')
  const chat = page.locator('.transcript')
  const row = page.locator('#roster-chat-' + threadId)
  const labels = chat.locator('.routine-label')
  const typed = []
  const replies = []
  const receipts = []
  async function capture(stage) {
    if (process.env.RGOS_SCREENSHOTS)
      await page.screenshot({
        path: join(process.env.RGOS_SCREENSHOTS, 'quiet-' + stage + '.png'),
        animations: 'disabled',
      })
  }
  async function checkMessages() {
    await expect(field).toBeVisible()
    await expect(chat.locator('article.mine .msg')).toHaveText(typed)
    await expect(chat.locator('article.theirs .msg')).toHaveText(replies)
    await expect(chat.locator('.is-typing, .live-task, .work-update')).toHaveCount(0)
    if (!typed.includes(prompt)) await expect(chat).not.toContainText(prompt)
    await expect(labels.locator('span')).toHaveText(receipts.map((r) => r.kind))
    await expect(labels.locator('bdi')).toHaveText(receipts.map((r) => r.name))
    await expect(labels.locator('svg')).toHaveCount(receipts.length)
    // Each receipt belongs below the right answer even after a rename or reload.
    const below = await labels.evaluateAll((items) => items.map((el) => {
      const bubble = el.closest('.turn').querySelector('article.theirs .bubble')
      const box = el.getBoundingClientRect()
      if (!box.height || box.top < bubble.getBoundingClientRect().bottom - 1) return 'Misplaced receipt'
      if (box.left < -1 || box.right > innerWidth + 1 || el.scrollWidth > el.clientWidth + 1) return 'Overflow'
      if (parseFloat(getComputedStyle(el).fontSize) > 13) return 'Large receipt'
      return bubble.querySelector('.msg').textContent
    }))
    expect(below).toEqual(receipts.map((r) => r.reply))
  }
  async function checkChat() {
    await checkMessages()
    await expect(row.locator('[data-state="working"], .queued, [data-working]')).toHaveCount(0)
    await expect(row).not.toHaveAttribute('aria-description', /working|queued/i)
    await expect(row.locator('small')).toContainText(replies.at(-1))
  }
  async function finish(reply, kind, name = title) {
    replies.push(reply)
    if (kind) receipts.push({ reply, kind, name })
    turns.at(-1).resolve(reply)
    await checkChat()
  }
  let count = 0
  async function started() {
    count++
    await expect.poll(() => turns.length).toBe(count)
    return turns.at(-1)
  }
  async function send(text) {
    typed.push(text)
    await field.fill(text)
    await page.getByRole('button', { name: 'Send', exact: true }).click()
    const turn = await started()
    await expect(chat.locator('article.mine .msg')).toHaveText(typed)
    await expect(chat.locator('.live-task')).toBeVisible()
    await expect(row.locator('[data-state="working"]')).toBeVisible()
    return turn.mcp
  }

  // Ordinary text matching the internal approval instruction still has a
  // user bubble and typing indicator, including after the worker accepts it.
  await send('Approved.')
  await finish('Thanks for confirming.')

  const create = await send('Set up a daily studio pass check.')
  await tool(create, 'routine_create', { title: original, prompt, cron: '0 8 * * *', timezone: 'UTC' })
  await checkMessages()
  await expect(row.locator('[data-state="working"]')).toHaveCount(0)
  await finish('The daily check is set for eight.', 'Created routine', original)
  const { id } = (await runtime.snapshot()).routines[0]
  const update = await send('Rename the check and move it to nine.')
  await tool(update, 'routine_save', { id, title, prompt, cron: '0 9 * * *', timezone: 'UTC' })
  await checkMessages()
  await expect(row.locator('[data-state="working"]')).toHaveCount(0)
  await finish('The check now runs at nine.', 'Updated routine')
  await capture('changes')

  clock += 60_000
  await runtime.tick(runtime.action)
  const scheduled = await started()
  expect(scheduled.prompt).toContain(prompt)
  await requestApproval()
  // Loading the worker snapshot during the turn rules out checking stale
  // UI before the live state update arrives. Even the pending card waits.
  await page.reload()
  await checkChat()
  const card = chat.getByRole('region', { name: 'Approval request' })
  await expect(card).toHaveCount(0)
  await capture('running')
  await finish('The pass expires on Friday.', 'Ran routine')

  await capture('result')
  await card.getByRole('button', { name: 'Approve', exact: true }).click()
  await started()
  await expect(card.getByRole('button')).toHaveCount(0)
  await checkChat()
  await page.reload()
  await checkChat()
  await capture('approved')
  await finish('The pass is valid through July.')

  // "Run now" uses another dispatch path. Allow the recent-run guard to expire.
  clock += 120_000
  const dialog = page.getByRole('dialog')
  await pickChatTool(page, 'Routines')
  await dialog.getByRole('button', { name: 'Run now · ' + title }).click()
  await dialog.getByRole('checkbox').check()
  await dialog.getByRole('button', { name: 'Run now', exact: true }).click()
  await started()
  await expect(dialog).toHaveAccessibleName('Routines')
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await checkChat()
  await finish('The next check is in July.', 'Ran routine')
  await page.reload()
  await checkChat()
  await capture('history')

  // An approval can also come from an ordinary chat with no routine ID.
  // The owner's exact copy of the routine prompt must stay in that chat.
  await send(prompt)
  await requestApproval()
  await finish('The next renewal is optional.')
  await card.last().getByRole('button', { name: 'Approve', exact: true }).click()
  await started()
  await expect(card.getByRole('button')).toHaveCount(0)
  await page.reload()
  await checkChat()
  await finish('The new expiry date is August 31.')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.reload()
  await checkMessages()
  await labels.last().scrollIntoViewIfNeeded()
  await expect(labels.last()).toBeInViewport()
  await capture('phone')
  await page.setViewportSize({ width: 320, height: 660 })
  await checkMessages()
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true)
  expect(errors).toEqual([])
  console.log('PASS WebKit routine creation, edits, runs, approvals, typed text, sidebar and phone reload')
} finally {
  await browser?.close()
  runtime.close()
  for (const turn of turns) turn.resolve('Closed.')
  server.closeAllConnections()
  server.close()
}
