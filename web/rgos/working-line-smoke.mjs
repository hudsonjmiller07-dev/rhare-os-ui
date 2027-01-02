// Run against a branded build. In-memory worker, gated stand-ins, no model or external requests.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium, expect as check } from '@playwright/test'
import { createApp } from '../../rgos/server/http.mjs'
import { createRuntime } from '../../rgos/server/runtime.mjs'

const expect = check.configure({ timeout: 10000 })
const listeners = new Set()
const turns = []
const errors = []
const shots = process.env.RGOS_SHOTS
const runtime = createRuntime({
  path: ':memory:',
  memoryOptions: { env: {} },
  agentTurns: true,
  availability: async () => ({ claude: { ready: true } }),
  onChange: event => listeners.forEach(fn => fn(event)),
  runWithFallback: async ([provider], _, hooks) => {
    hooks.onStart(provider)
    const gate = Promise.withResolvers()
    turns.push({
      web: name => hooks.tools.onEvent({ type: 'tool', name, provider }),
      write: text => hooks.onPartial(provider, text),
      finish: text => gate.resolve({ provider, text: JSON.stringify({ text }), attempts: [] }),
    })
    return gate.promise
  },
})
const sent = Promise.withResolvers()
const server = createApp({
  runtime: {
    ...runtime,
    action: async data => {
      if (data.type === 'send') await sent.promise
      return runtime.action(data)
    },
  },
  push: { publicKey: null },
  subscribe: fn => (listeners.add(fn), () => listeners.delete(fn)),
  dist: process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url)),
})
let browser
try {
  const bot = name => runtime.action({ type: 'createBot', name, order: ['claude'] })
  const a = await bot('Atlas')
  const b = await bot('Juno')
  const crew = await runtime.action({ type: 'createGroup', title: 'Studio', botIds: [a.botId, b.botId] })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  browser = await chromium.launch()
  const pages = []
  const view = async (name, width, height) => {
    const page = await browser.newPage({
      viewport: { width, height }, colorScheme: 'dark', serviceWorkers: 'block',
      isMobile: name === 'phone', hasTouch: name === 'phone',
    })
    page.setDefaultTimeout(10000)
    page.on('pageerror', err => errors.push(err.message))
    await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
    await page.goto(origin + '/n/' + a.threadId)
    const log = page.getByRole('log')
    const line = log.getByRole('button', { name: 'View task activity' })
    const words = line.locator('.task-words')
    const send = async text => {
      await page.getByRole('textbox', { name: 'Message', exact: true }).fill(text)
      await page.getByRole('button', { name: 'Send', exact: true }).click()
    }
    const picture = async stage => {
      await expect(line.first()).toBeInViewport()
      await expect(log.locator('.task-pulse,.at-work-dots')).toHaveCount(0)
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1 &&
        [...document.querySelectorAll('.task-words')].every(el => el.scrollWidth <= el.clientWidth + 1)))
      if (shots) {
        await page.evaluate(async () => {
          await document.fonts.ready
          for (const text of document.querySelectorAll('.task-words')) {
            const sweep = text.getAnimations()[0]
            if (sweep) {
              sweep.pause()
              sweep.currentTime = 880
            }
          }
        })
        await page.screenshot({ path: join(shots, 'working-' + stage + '-' + name + '.png') })
        await page.evaluate(() => document.querySelectorAll('.task-words').forEach(el => el.getAnimations()[0]?.play()))
      }
    }
    const result = { page, line, words, log, picture, send }
    pages.push(result)
    return result
  }
  const mac = await view('mac', 1280, 800)
  await mac.send('Can you check the weekend forecast for our outdoor shoot?')
  // The server is still waiting for the request.
  await expect(mac.words).toHaveText('Handling it')
  assert.equal(turns.length, 0)
  const original = await mac.words.evaluateHandle(el => el)
  sent.resolve()
  await expect.poll(() => turns.length).toBe(1)
  await expect(mac.line).toHaveAttribute('aria-description', /Claude/)
  const phone = await view('phone', 390, 844)
  for (const { words, picture, line } of pages) {
    await expect(words).toHaveText('Handling it')
    await expect(line.locator('.at-work .avatar')).toHaveCSS('width', '26px')
    await expect(words).toHaveCSS('animation-name', 'task-sweep')
    await picture('handling')
  }
  turns[0].web('web_search')
  for (const { words, log } of pages) {
    await expect(words).toHaveText('Searching the web')
    await expect(log.locator('.task-announcement')).toHaveAttribute('aria-live', 'polite')
    await expect(log.locator('.task-announcement')).toContainText('Searching the web')
  }
  await phone.page.reload()
  await expect(phone.words).toHaveText('Searching the web')
  await mac.send('Please include Sunday afternoon.')
  await expect(mac.log).toContainText('Please include Sunday afternoon.')
  await expect(mac.words).toHaveText('Searching the web')
  assert(await mac.words.evaluate((el, before) => el === before, original), 'the working line restarted')
  await original.dispose()
  await phone.page.emulateMedia({ reducedMotion: 'reduce' })
  turns[0].web('web_fetch')
  for (const { page, line, words } of pages) {
    await expect(words).toHaveText('Reading a web page')
    if (page === phone.page) await expect(words).toHaveCSS('animation-name', 'none')
    await line.click()
    const panel = page.getByRole('dialog')
    await expect(panel.locator('.action-trail')).toContainText('Searched the web')
    await expect(panel.locator('.action-trail ol')).toBeVisible()
    await panel.getByRole('button', { name: 'Close', exact: true }).click()
  }
  turns[0].write('{"doing":"Private model wording","text":"Unfinished draft')
  for (const { words, log } of pages) {
    await expect(words).toHaveText('Putting it together')
    await expect(log).not.toContainText(/Private model wording|Unfinished draft/)
  }
  await phone.page.reload()
  await expect(phone.words).toHaveText('Putting it together')
  turns[0].finish('Saturday morning looks best.')
  await expect(mac.log).toContainText('Saturday morning looks best.')
  // Stop a separate queued follow-up if the provider did not collect it.
  for (const run of (await runtime.snapshot()).runs) {
    if (run.status === 'working') await runtime.action({ type: 'stop', runId: run.id })
  }
  await expect(mac.line).toHaveCount(0)
  await phone.page.emulateMedia({ reducedMotion: 'no-preference' })
  for (const { page } of pages) await page.goto(origin + '/n/' + crew.threadId)
  const before = turns.length
  await mac.send('@everyone Find two nearby locations for the photo shoot.')
  await expect.poll(() => turns.length).toBe(before + 2)
  turns[before].web('web_search')
  turns[before + 1].web('web_fetch')
  for (const { line, words, picture } of pages) {
    await expect(line).toHaveCount(2)
    await expect(words.filter({ hasText: 'Searching the web' })).toHaveCount(1)
    await expect(words.filter({ hasText: 'Reading a web page' })).toHaveCount(1)
    const names = await line.evaluateAll(rows => rows.map(row => row.getAttribute('aria-description').split(' · ')[0]))
    assert.deepEqual(names.sort(), ['Atlas', 'Juno'])
    await picture('group')
  }
  turns[before].finish('Try the waterfront.')
  turns[before + 1].finish('The park is open too.')
  for (const { line } of pages) await expect(line).toHaveCount(0)
  assert.deepEqual(errors, [])
  console.log('PASS working line, Mac and phone')
} finally {
  sent.resolve()
  for (const turn of turns) turn.finish('Finished.')
  await browser?.close()
  server.closeAllConnections()
  server.close()
  runtime.close()
}
