// A message sent while a bot works: it says it waits, then that it was seen,
// never gets a reply row or a task of its own, and the one reply sits below it.
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { chromium, webkit, expect } from '@playwright/test'
import { createApp } from '../../rgos/server/http.mjs'
import { createRuntime } from '../../rgos/server/runtime.mjs'

const runtime = createRuntime({
  path: ':memory:',
  availability: async () => ({ claude: { ready: true } }),
  runWithFallback: async () => ({ text: 'Unused', provider: 'claude' }),
})
const { threadId } = await runtime.action({ type: 'createBot', name: 'Nova', order: ['claude'] })
const base = await runtime.snapshot()
delete base.cursor
const botId = base.bots[0].id
const start = Date.now() - 5000

const run = (id, status, extra) => ({ id, threadId, createdAt: start, status, ...extra })
const row = (id, runId, after, text, extra) => ({
  id,
  threadId,
  runId,
  createdAt: start + after,
  botId: null,
  provider: null,
  status: 'done',
  text,
  ...extra,
})
const bot = { botId, provider: 'claude' }
const first = row('m1', 'r1', 0, 'draft the email to the landlord')
const working = row('a1', 'r1', 1, '', { ...bot, status: 'working', progress: { started: start } })
const second = (steer) => row('m2', 'r2', 1000, 'dont fucking send it yet', { steer })
const states = {
  waiting: {
    runs: [run('r1', 'working'), run('r2', 'working', { queued: true })],
    messages: [first, working, second('waiting'), row('a2', 'r2', 1001, '', { ...bot, status: 'working', queued: true })],
  },
  seen: {
    runs: [run('r1', 'working'), run('r2', 'done')],
    messages: [first, working, second('seen'), row('a2', 'r2', 1001, '', bot)],
  },
  answered: {
    runs: [run('r1', 'done'), run('r2', 'done')],
    messages: [
      first,
      row('a1', 'r1', 1, 'Drafted. I have not sent it.', { ...bot, answeredAt: start + 2000 }),
      second('seen'),
    ],
  },
}
let now = 'waiting'
// What the server does with a stopped run, for the state on screen.
function stop(id) {
  const { runs, messages } = states[now]
  states[now] = {
    runs: runs.map((r) => (r.id === id ? { ...r, status: 'stopped', queued: undefined } : r)),
    messages: messages.map(({ steer, ...m }) => ({
      ...m,
      ...(steer && m.runId !== id && { steer }),
      ...(m.runId === id && m.status === 'working' && { status: 'stopped', text: 'Stopped.', queued: undefined }),
    })),
  }
}
const actions = []
const listeners = new Set()
const server = createApp({
  runtime: {
    ...runtime,
    taskDetails: (id) => ({
      id,
      status: 'working',
      threadId,
      owner: 'm1',
      replyTo: null,
      targets: [],
      versions: [],
      stages: [],
    }),
    snapshot: async () => ({ ...(await runtime.snapshot()), cursor: undefined, ...states[now] }),
    action: async (payload) => {
      actions.push(payload)
      stop(payload.runId)
      return { type: 'run', runId: payload.runId, status: 'stopped' }
    },
  },
  push: { publicKey: null },
  subscribe: (changed) => {
    listeners.add(changed)
    return () => listeners.delete(changed)
  },
  dist: process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url)),
})
const move = (state) => {
  now = state
  for (const changed of listeners) changed({ type: 'run' })
}
let browser
try {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  const engine = process.env.RGOS_WEBKIT === '1' ? webkit : chromium
  browser = await engine.launch({ headless: true })
  const page = await browser.newPage({ serviceWorkers: 'block' })
  page.setDefaultTimeout(8000)
  await page.route('**/*', (route) =>
    new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
  )
  await page.goto(origin + '/n/' + threadId)
  const log = page.getByRole('log')
  const line = log.locator('.steer-status')
  const activity = log.getByRole('button', { name: 'View task activity' })
  const says = line.getByRole('status')
  const cancel = line.getByRole('button', { name: 'Cancel this message' })
  await expect(says).toHaveText('Nova will see this at its next step')
  // The highlight must keep its phase when only the label or count changes.
  const highlight = activity.locator('.task-words')
  working.progress.doing = 'Working'
  // The neutral caption lasts 1.8 seconds from the start of the run, so a
  // slow page load must not use it up before this check begins.
  working.progress.started = Date.now()
  move('waiting')
  await expect(highlight).toHaveText('Handling it')
  await expect.poll(() => highlight.evaluate((el) => getComputedStyle(el).animationName)).toBe('task-sweep')
  const sweep = await highlight.evaluateHandle((el) => el.getAnimations()[0])
  working.progress.phase = 'memory'
  working.progress.steps = 2
  move('waiting')
  await expect(highlight).toHaveText('Reading saved notes')
  expect(await highlight.evaluate((el, before) => el.getAnimations()[0] === before, sweep)).toBe(true)
  await sweep.dispose()
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect.poll(() => highlight.evaluate((el) => el.getAnimations().length)).toBe(0)
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  delete working.progress.phase
  delete working.progress.doing
  delete working.progress.steps
  move('waiting')
  const original = states.waiting
  const stops = () => actions.filter((a) => a.type === 'stop').map((a) => a.runId)
  const reset = async () => {
    actions.length = 0
    states.waiting = original
    move('waiting')
    await expect(cancel).toBeVisible()
    await expect(activity).toHaveCount(1)
  }

  // Cancel stops only the waiting message, which then reads as stopped.
  await cancel.click()
  await expect.poll(stops).toEqual(['r2'])
  await expect(line).toHaveCount(0)
  await expect(log.locator('article.theirs', { hasText: 'Stopped.' })).toHaveCount(1)
  await expect(activity).toHaveCount(1)
  await reset()

  // Stop on the running task stops the waiting message first.
  await activity.click()
  // Wait for the lazy activity panel. The composer also has a Stop task
  // button, but the dialog covers it once the module finishes loading.
  await page.getByRole('dialog').getByRole('button', { name: 'Stop task', exact: true }).click()
  await expect.poll(stops).toEqual(['r2', 'r1'])
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await reset()
  // One bot at work, and nothing queued behind it.
  await expect(activity).toHaveCount(1)
  await expect(log).not.toContainText('Queued')

  // Typed "stop" goes to the turn that is running, without asking which.
  const field = page.getByRole('textbox', { name: 'Message', exact: true })
  await field.fill('stop')
  await field.press('Enter')
  await expect.poll(stops).toEqual(['r2', 'r1'])
  await expect(page.getByRole('dialog')).toHaveCount(0)

  states.waiting = original
  move('seen')
  await expect(says).toHaveText('Seen while working')
  await expect(cancel).toHaveCount(0)
  await expect(activity).toHaveCount(1)
  // Its own empty reply is not drawn.
  await expect(log.locator('article.theirs')).toHaveCount(1)

  move('answered')
  await expect(log).toContainText('Drafted. I have not sent it.')
  await expect(activity).toHaveCount(0)
  await expect(says).toHaveText('Seen while working')
  await expect(log.locator('article.theirs')).toHaveCount(1)
  expect(await log.locator('article').evaluateAll((rows) => rows.map((r) => r.classList.contains('mine')))).toEqual([
    true,
    true,
    false,
  ])
  // On his side of the chat, just under his message.
  const message = await log.locator('article.mine .bubble').last().boundingBox()
  const note = await line.boundingBox()
  expect(note.y).toBeGreaterThanOrEqual(message.y + message.height - 1)
  const words = await line.evaluate((el) => {
    const range = document.createRange()
    range.selectNodeContents(el)
    return range.getBoundingClientRect().right
  })
  expect(Math.abs(words - (message.x + message.width))).toBeLessThan(4)
  if (process.env.RGOS_SHOT) await page.screenshot({ path: process.env.RGOS_SHOT })
  console.log('PASS a message to a working bot shows waiting then seen, one task, cancel, stop takes the waiting message too, one reply below')
} finally {
  await browser?.close()
  server.closeAllConnections()
  server.close()
  runtime.close()
}
