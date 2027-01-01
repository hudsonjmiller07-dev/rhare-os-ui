// Production UI and worker, isolated conversations and synthetic bot replies.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { chromium, expect, webkit } from '@playwright/test'
import { createApp } from '../../rgos/server/http.mjs'
import { createRuntime } from '../../rgos/server/runtime.mjs'
import { PROVIDERS } from '../../rgos/server/providers.mjs'

const wizard = {
  text: 'A few choices will help me shape the story.',
  questions: [
    {
      question: 'Which scenes should open the film?',
      multiSelect: true,
      allowFreeText: false,
      options: [
        { label: 'Dawn', recommended: true, description: 'Soft light and a calm start.' },
        'Street market',
        'Old town',
        'The pier',
        'Sunset',
        { label: 'Storm', danger: true, description: 'Includes flashing lights.' },
      ],
    },
    { question: 'Keep the original music?', allowFreeText: false, options: ['Keep it'], allowSkip: true },
    { question: 'Any other details?', options: ['Short credits', 'A quiet ending'], multiSelect: true },
  ],
}
const single = {
  text: 'One detail before I start.',
  questions: [{ question: 'What format?', options: ['Poster', 'Short film'] }],
}
const tasks = []
const listeners = new Set()
const runtime = createRuntime({
  path: ':memory:',
  memoryOptions: { env: {} },
  availability: async () => Object.fromEntries(PROVIDERS.map((id) => [id, { ready: true }])),
  onChange: () => listeners.forEach((fn) => fn()),
  runWithFallback: async ([provider], prompt) => {
    const task = prompt.split('Current task: ').at(-1)
    tasks.push(task)
    const id = prompt.match(/Question card: \{"id":"([^"]+)"/)?.[1]
    const reply =
      task === 'Edit the opening'
        ? wizard
        : task === 'Start a project'
          ? single
          : task === 'An illustrated booklet would be best.'
            ? { text: 'Booklet draft ready.', answeredQuestionId: id }
            : { text: 'Ready for the next step.' }
    return { provider, text: JSON.stringify(reply) }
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
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
const wk = !!process.env.RGOS_WEBKIT
let browser
try {
  const { threadId } = await runtime.action({ type: 'createBot', name: 'Rae', order: ['claude'] })
  browser = await (wk ? webkit.launch() : chromium.launch({ headless: true }))
  const page = await browser.newPage({
    viewport: { width: 1280, height: 860 },
    serviceWorkers: 'block',
    hasTouch: true,
  })
  page.setDefaultTimeout(7000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.route('**/*', (r) => (new URL(r.request().url()).origin === origin ? r.continue() : r.abort()))
  const button = (name) => page.getByRole('button', { name, exact: true })
  const composer = page.getByRole('textbox', { name: 'Message', exact: true })
  const form = page.getByRole('dialog', { name: 'Questions from Rae' })
  const reminder = page.getByRole('button', { name: /Still needs an answer/ })
  const box = (name) => form.getByRole('checkbox', { name, exact: true })
  const send = async (text) => {
    await composer.fill(text)
    await button('Send').click()
    // Auto-opened questions correctly hide the composer from the accessibility tree.
    await expect(page.locator('textarea[aria-label="Message"]')).toHaveValue('')
  }
  const snap = async (name) => {
    await page.evaluate(() => document.fonts.ready)
    if (process.env.RGOS_SCREENSHOTS)
      await page.screenshot({
        animations: 'disabled',
        path: process.env.RGOS_SCREENSHOTS + '/' + (wk ? 'wk-' : 'chrome-') + name + '.png',
      })
    assert.ok(
      await page.evaluate(() =>
        [
          document.documentElement,
          ...document.querySelectorAll('.qa-body,.qa-footer,.qa-answered,.rg-reminder'),
        ].every((e) => e.scrollWidth <= e.clientWidth + 1),
      ),
      'Horizontal overflow at ' + name,
    )
  }
  await page.goto(origin + '/n/' + threadId)
  await send('Edit the opening')
  await expect(form).toContainText('Step 1 of 3')
  await expect(form.getByRole('checkbox')).toHaveCount(6)
  await expect(form.locator('input:checked')).toHaveCount(0)
  await expect(box('Dawn')).toHaveAccessibleDescription(/Recommended.*Soft light/)
  await expect(box('Storm')).toHaveAccessibleDescription(/Caution.*flashing lights/)
  await expect(button('Next')).toBeDisabled()
  await expect(button('Skip')).toHaveCount(0)
  await box('Storm').check()
  await box('Dawn').check()
  await snap('card-desktop')
  await button('Next').click()
  await expect(form).toContainText('Step 2 of 3')
  await expect(button('Next')).toBeDisabled()
  await expect(form.getByRole('radio')).toHaveCount(1)
  await button('Skip').click()
  await button('Back').click()
  await expect(box('Storm')).toBeChecked()
  await box('Storm').uncheck()
  await box('The pier').check()
  await button('Next').click()
  await expect(button('Skip')).toHaveAttribute('aria-pressed', 'true')
  await button('Next').click()
  await expect(form).toContainText('Step 3 of 3')
  await expect(button('Send answers')).toBeDisabled()
  await page.keyboard.press('Escape')
  await expect(form).toHaveCount(0)
  assert.equal(tasks.length, 1)

  await page.setViewportSize({ width: 320, height: 620 })
  await send('What day is it?')
  await expect(reminder).toBeInViewport()
  await expect(button('Answer 3 questions')).toBeVisible()
  await snap('card-reminder-phone')
  await composer.fill('End with the tide coming in.')
  await reminder.tap()
  await expect(form).toContainText('Step 3 of 3')
  await expect(form).toContainText('Dawn · The pier')
  await expect(form).toContainText('Skipped')
  await box('Short credits').check()
  await button('Use my draft').tap()
  const custom = form.getByRole('textbox', { name: 'Your answer to question 3' })
  await expect(custom).toHaveValue('End with the tide coming in.')
  await custom.fill('Focus on the waves.')
  await custom.blur()
  await expect(button('Send answers')).toBeInViewport()
  await snap('card-phone')
  await page.setViewportSize({ width: 568, height: 320 })
  await expect(button('Send answers')).toBeInViewport()
  await button('Send answers').tap()
  await expect(form).toHaveCount(0)
  await expect(reminder).toHaveCount(0)
  await expect(composer).toHaveValue('End with the tide coming in.')
  await page.setViewportSize({ width: 375, height: 746 })
  const summary = page.locator('.qa-answered')
  await expect(summary).toContainText('Short credits · Focus on the waves.')
  await expect(summary).toContainText('Skipped')
  await expect(summary.locator('input,textarea')).toHaveCount(0)
  assert.deepEqual(tasks, [
    'Edit the opening',
    'What day is it?',
    'My answers\n1. Dawn · The pier\n2. Skipped\n3. Short credits · Focus on the waves.',
  ])
  await page.reload()
  await expect(button('View answers')).toBeVisible()
  await expect(form).toHaveCount(0)
  // The saved draft returns first. Typing before that keeps both, as it should.
  await expect(composer).toHaveValue('End with the tide coming in.')
  await snap('card-summary-phone')

  for (const answer of ['I’d go with the second one.', 'An illustrated booklet would be best.']) {
    await send('Start a project')
    await expect(form).toBeVisible()
    await button('Later').click()
    await send(answer)
    await expect(summary.last()).toContainText(answer)
    await expect(reminder).toHaveCount(0)
    await expect(button('Answer 1 question')).toHaveCount(0)
  }
  await expect(page.getByRole('log').getByText('Booklet draft ready.')).toBeVisible()
  assert.equal(tasks.length, 7)
  assert.deepEqual(errors, [])
  console.log(
    'PASS ' +
      (wk ? 'WebKit' : 'Chrome') +
      ' multiselect, hints, skip, wizard, draft, reminders, normal chat answers and reload.',
  )
} finally {
  await browser?.close()
  runtime.close()
  server.closeAllConnections()
  server.close()
}
