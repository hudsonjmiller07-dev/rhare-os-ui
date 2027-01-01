// Real production UI, HTTP, task worker and SSE, with deterministic provider responses.
import { chromium, webkit, expect } from '@playwright/test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { createApp } from '../../rgos/server/http.mjs'
import { createRuntime } from '../../rgos/server/runtime.mjs'
import { PROVIDERS, runWithFallback } from '../../rgos/server/providers.mjs'

const listeners = new Set()
const gates = [Promise.withResolvers(), Promise.withResolvers(), Promise.withResolvers()]
const tasks = []
const fixture = JSON.stringify({
  text: 'Two choices will help me shape the edit.',
  questions: [
    { question: 'Where will you post the video?', options: ['Instagram Reels', 'YouTube', 'LinkedIn'] },
    { question: 'How should the opening feel?', options: ['Fast and playful', 'Quiet and cinematic'] },
  ],
})
const runtime = createRuntime({
  path: ':memory:',
  memoryOptions: { env: {} },
  availability: async () => Object.fromEntries(PROVIDERS.map((id) => [id, { ready: true }])),
  onChange: () => listeners.forEach((fn) => fn()),
  runWithFallback: (order, prompt, hooks) =>
    runWithFallback(order, prompt, {
      ...hooks,
      run: async (provider, text) => {
        const task = text.split('Current task: ').at(-1)
        tasks.push(task)
        if (task.startsWith('My answers')) return gates[0].promise
        if (task === 'Edit the teaser') return fixture
        if (task === 'Make a second cut') return gates[2].promise
        if (task === 'Final pass') return gates[1].promise
        return 'Okay'
      },
    }),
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
const wk = !!process.env.RGOS_WEBKIT
let browser
try {
  const { threadId } = await runtime.action({ type: 'createBot', name: 'Nova', order: ['claude', 'gemini'] })
  browser = await (wk ? webkit.launch() : chromium.launch({ headless: true }))
  const page = await browser.newPage({
    viewport: { width: 1260, height: 820 },
    serviceWorkers: 'block',
    hasTouch: true,
  })
  page.setDefaultTimeout(7500)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.route('**/*', (r) => (new URL(r.request().url()).origin === origin ? r.continue() : r.abort()))
  const button = (name) => page.getByRole('button', { name, exact: true })
  const composer = page.getByRole('textbox', { name: 'Message', exact: true })
  const dialog = page.getByRole('dialog', { name: 'Questions from Nova' })
  const snap = async (name) => {
    await page.evaluate(() => document.fonts.ready)
    if (process.env.RGOS_SCREENSHOTS)
      await page.screenshot({
        animations: 'disabled',
        path: process.env.RGOS_SCREENSHOTS + '/' + (wk ? 'wk-' : 'chrome-') + name + '.png',
      })
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(
      1,
    )
  }
  const send = async (text) => {
    await composer.fill(text)
    await button('Send').click()
  }
  await page.goto(origin + '/n/' + threadId)
  await expect(button('Call Nova')).toBeVisible()
  await expect(button('Record voice message')).toBeVisible()
  const sizes = [
    [320, 568],
    [375, 667],
    [390, 844],
    [430, 932],
    [479, 660],
    [480, 660],
    [568, 320],
    [667, 375],
    [740, 360],
    [768, 1024],
    [820, 560],
    [1024, 768],
    [1440, 900],
    [1260, 820],
  ]
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height })
    await expect(button('Call Nova')).toBeInViewport()
    const layout = await page.locator('.composer').evaluate((el) => {
      const controls = [...el.querySelectorAll('button,textarea')].map((node) => node.getBoundingClientRect())
      const input = el.querySelector('textarea').getBoundingClientRect()
      return {
        input: input.width,
        overflow: el.scrollWidth - el.clientWidth,
        clipped: controls.some(
          (c) => c.top < 0 || c.left < 0 || c.right > innerWidth + 1 || c.bottom > innerHeight + 1,
        ),
        overlap: controls.some((c, i) =>
          controls
            .slice(i + 1)
            .some(
              (d) =>
                Math.min(c.right, d.right) - Math.max(c.left, d.left) > 1 &&
                Math.min(c.bottom, d.bottom) - Math.max(c.top, d.top) > 1,
            ),
        ),
      }
    })
    assert.ok(
      layout.input >= 120 && layout.overflow <= 1 && !layout.clipped && !layout.overlap,
      JSON.stringify({ width, height, layout }),
    )
  }
  await send('Edit the teaser')
  await expect(dialog).toBeVisible()
  await expect(button('Send answers')).toBeDisabled()
  await page.getByRole('radio', { name: 'YouTube' }).check()
  await page.getByRole('radio', { name: 'Something else' }).last().check()
  await expect(button('Send answers')).toBeDisabled()
  await page
    .getByRole('textbox', { name: 'Your answer to question 2' })
    .fill('Start with a close-up of the ocean.')
  await expect(button('Send answers')).toBeEnabled()
  await snap('questions-desktop')
  await button('Later').click()
  await expect(dialog).toHaveCount(0)
  await composer.fill('Keep this draft')
  await page.setViewportSize({ width: 375, height: 734 })
  await button('Answer 2 questions').click()
  await expect(page.getByRole('radio', { name: 'YouTube' })).toBeChecked()
  await expect(page.getByRole('textbox', { name: 'Your answer to question 2' })).toHaveValue(
    'Start with a close-up of the ocean.',
  )
  await snap('questions-phone')
  await page.setViewportSize({ width: 320, height: 568 })
  await expect(button('Send answers')).toBeInViewport()
  const last = page.getByRole('textbox', { name: 'Your answer to question 2' })
  await last.scrollIntoViewIfNeeded()
  await expect(last).toBeInViewport({ ratio: 0.9 })
  await page.setViewportSize({ width: 620, height: 320 })
  await expect(button('Send answers')).toBeInViewport()
  await button('Send answers').click()
  await expect(dialog).toHaveCount(0)
  await page.setViewportSize({ width: 375, height: 734 })
  await expect(composer).toHaveValue('Keep this draft')
  await expect(button('View task activity')).toHaveAccessibleDescription(/Preparing an answer/)
  await expect(button('View answers')).toBeVisible()
  assert.deepEqual(tasks, [
    'Edit the teaser',
    'My answers\n1. YouTube\n2. Start with a close-up of the ocean.',
  ])
  gates[0].resolve(
    JSON.stringify({ text: 'Outline ready', steps: [{ task: 'Final pass', model: 'gemini' }] }),
  )
  await expect(button('View task activity')).toHaveAccessibleDescription(/Step 2 of 2 · Finishing the answer/)
  await snap('progress-phone')
  gates[1].resolve('Here is the edit plan.')
  await expect(page.getByRole('log').getByText('Here is the edit plan.')).toBeVisible()
  await expect(page.locator('.live-task')).toHaveCount(0)
  await button('View answers').click()
  await expect(page.locator('article[aria-current=location]')).toContainText('YouTube')
  await page.goto(origin + '/n/' + threadId)
  await expect(button('View answers')).toBeVisible()
  await expect(dialog).toHaveCount(0)
  // The saved draft comes back a moment after the page does.
  await expect(composer).toHaveValue('Keep this draft')
  await send('Make a second cut')
  await composer.fill('Working in the composer')
  gates[2].resolve(fixture)
  await expect(button('Answer 2 questions')).toBeVisible()
  await expect(dialog).toHaveCount(0)
  await expect(composer).toHaveValue('Working in the composer')
  await button('Answer 2 questions').click()
  await expect(dialog).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  // A waiting service worker should never reload unfinished work on a single tap.
  await page.addInitScript(() => {
    const worker = new EventTarget()
    worker.getRegistration = async () => ({ waiting: {} })
    worker.register = async () => {
      throw Error('mock registration')
    }
    Object.defineProperty(navigator, 'serviceWorker', { value: worker, configurable: true })
  })
  const fresh = await runtime.action({ type: 'createBot', name: 'River', order: ['claude'] })
  await page.goto(origin + '/n/' + fresh.threadId)
  await composer.fill('A local draft before updating')
  await button('Update available').click()
  const update = page.getByRole('dialog', { name: 'Update RGOS?' })
  await expect(update).toContainText('unfinished work')
  await button('Keep working').click()
  await expect(composer).toHaveValue('A local draft before updating')
  assert.deepEqual(errors, [])
  console.log(
    'PASS ' +
      (wk ? 'WebKit' : 'Chrome') +
      ' questions, custom input, pending answers, task steps, preserved drafts, update guard, links and 14 viewport sizes.',
  )
} finally {
  await browser?.close()
  runtime.close()
  server.closeAllConnections()
  server.close()
}
