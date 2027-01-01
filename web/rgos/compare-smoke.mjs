// Production chat, real scheduling, device draft storage and synthetic providers.
import { chromium, webkit, expect } from '@playwright/test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { createApp } from '../../rgos/server/http.mjs'
import { createRuntime } from '../../rgos/server/runtime.mjs'
import { runWithFallback } from '../../rgos/server/providers.mjs'
const wk = process.env.RGOS_WEBKIT === '1'
const order = ['claude', 'chatgpt', 'gemini', 'grok']
const gate = Promise.withResolvers()
const calls = [],
  listeners = new Set()
const titles = {
  claude: 'Start with the cut',
  chatgpt: 'Show the process',
  gemini: 'Make the result measurable',
  grok: 'Let the audience choose',
}
const suggestions = {
  claude:
    'Use the first frame to show the final edit. Cut back to the raw clip.\n\n- Keep both shots in the same frame.\n- Label the transition once.\n- Leave room for captions.\n\n[Shot list](https://example.org/shot-list)',
  chatgpt:
    'Record the editor moving a title into place, then play the result full screen.\n\n**Opening line**\n\n“Here’s what changed in twelve seconds.”\n\nEnd on a clean loop.',
  gemini:
    'Compare the original and edited clip at the same timecode.\n\n| Shot | Time |\n| --- | --- |\n| Original | 3 s |\n| Timeline | 4 s |\n| Final | 5 s |\n\nTrack how many viewers reach the final frame.',
  grok: 'Open on a split screen, with two color grades of the same shot.\n\n> Which one feels like morning?\n\nHold for a beat before revealing the grade the team picked.',
}
let limited = true
const runtime = createRuntime({
  path: ':memory:',
  memoryOptions: { env: {} },
  availability: async () => Object.fromEntries(order.map((id) => [id, { ready: true }])),
  runWithFallback: (models, text, hooks) =>
    runWithFallback(models, text, {
      ...hooks,
      run: async (id, prompt) => {
        const final = prompt.includes('Combine the independent answers in Returned work')
        const mobile = prompt.endsWith('Current task: Second concept')
        calls.push([id, final])
        if (!mobile && id === 'claude') await gate.promise
        if (mobile && id === 'chatgpt' && limited) throw Object.assign(Error(), { code: 'quota' })
        if (final)
          return '## A twelve-second launch film\n\nOpen with the finished shot, reveal the timeline, then loop the final frame.'
        return '### ' + titles[id] + '\n\n' + suggestions[id]
      },
    }),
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
  const owner = await runtime.action({ type: 'createBot', name: 'Mira', order })
  const other = await runtime.action({ type: 'createBot', name: 'Theo', order: ['claude', 'chatgpt'] })
  const team = await runtime.action({
    type: 'createGroup',
    title: 'Film crew',
    botIds: [owner.botId, other.botId],
  })
  browser = await (wk ? webkit.launch() : chromium.launch({ headless: true }))
  const page = await browser.newPage({
    viewport: { width: 1440, height: 840 },
    hasTouch: true,
    serviceWorkers: 'block',
  })
  const errors = [],
    sends = []
  page.setDefaultTimeout(7500)
  page.on('pageerror', (e) => errors.push(e.message))
  await page.addInitScript(() =>
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: async (text) => {
          window.copied = text
        },
      },
    }),
  )
  await page.context().route('**/*', (r) => {
    const req = r.request(),
      url = new URL(req.url())
    if (url.origin !== origin) return r.abort()
    if (url.pathname === '/api/action') sends.push(req.postDataJSON())
    return r.continue()
  })
  const btn = (name, root = page) => root.getByRole('button', { name, exact: true })
  const menu = (name) => page.getByRole('menuitem', { name, exact: true })
  const check = (name) => page.getByRole('checkbox', { name, exact: true })
  const field = page.getByRole('textbox', { name: 'Message', exact: true })
  const review = page.getByRole('dialog', { name: 'Compare answers' })
  const setup = page.getByRole('dialog', { name: 'Compare models' })
  const select = review.getByRole('combobox', { name: 'View answer' })
  const open = async () => {
    await btn('Model for this message').click()
    await menu('Compare models').click()
    await expect(setup).toBeVisible()
  }
  const capture = async (name) => {
    await page.evaluate(() => document.fonts.ready)
    const overflow = await page.evaluate(() =>
      Array.from(
        document.querySelectorAll('html,.composer,.cmp-gallery,.cmp-header,.cmp-draft,.rp-body,.cmp-card'),
      )
        .filter((el) => el.scrollWidth > el.clientWidth + 2)
        .map((el) => el.className || el.tagName),
    )
    assert.deepEqual(overflow, [])
    if (process.env.RGOS_SCREENSHOTS)
      await page.screenshot({
        animations: 'disabled',
        path: process.env.RGOS_SCREENSHOTS + '/compare-' + name + '.png',
      })
  }
  const url = origin + '/n/' + owner.threadId
  await page.goto(url)
  await btn('Chat tools').click()
  await menu('Settings').click()
  await expect(page.getByRole('switch', { name: 'Keep drafts on this device' })).toBeChecked()
  await expect(page.getByText('0 of 40 drafts')).toBeVisible()
  await page.keyboard.press('Escape')
  await open()
  await check('ChatGPT').uncheck()
  await expect(btn('Select models')).toBeDisabled()
  await check('ChatGPT').check()
  await check('Gemini').check()
  await check('Grok').check()
  await setup.getByRole('combobox').selectOption('gemini')
  await capture('setup')
  await btn('Use 4 models + synthesis').click()
  const question = 'What is the strongest opening for our twelve-second launch film?'
  await field.fill(question)
  await expect(page.getByText('Draft saved on this device', { exact: true })).toBeVisible()
  await page.reload()
  await expect(field).toHaveValue(question)
  await expect(btn('Edit model comparison')).toContainText('Gemini')
  await btn('Edit model comparison').click()
  await expect(setup.getByRole('combobox')).toHaveValue('gemini')
  await btn('Close', setup).click()
  await btn('Send').click()
  await expect(field).toHaveValue('')
  await expect(btn('Edit model comparison')).toHaveCount(0)
  await btn('Compare answers').click()
  await expect(review).toContainText('Waiting for Claude')
  await expect(review.locator('.cmp-card:visible')).toHaveCount(4)
  assert.equal(calls.length, 4)
  gate.resolve()
  await expect(btn('Synthesis', review)).toBeVisible()
  await expect(review.getByRole('status').first()).toHaveText('Ready')
  assert.deepEqual(calls, [...order.map((id) => [id, false]), ['gemini', true]])
  await capture('desktop')
  await btn('Copy Claude', review).click()
  await expect(review.getByText('Copied', { exact: true })).toBeVisible()
  assert.match(await page.evaluate(() => window.copied), /Start with the cut/)
  await review.getByText('Shot list', { exact: true }).click()
  const leaving = page.getByRole('dialog', { name: 'Open external link?' })
  await expect(leaving).toContainText('example.org')
  await btn('Close', leaving).click()
  await btn('Synthesis', review).click()
  await expect(review.locator('.cmp-card:visible')).toHaveCount(1)
  await expect(review).toContainText('A twelve-second launch film')
  await btn('All answers', review).click()
  await btn('Edit Grok in canvas', review).click()
  const canvas = page.getByRole('dialog', { name: 'Writing canvas' })
  await expect(canvas).toBeVisible()
  await btn('Close canvas', canvas).click()
  await btn('Compare answers').click()
  for (const [width, height] of [
    [768, 375],
    [320, 568],
    [390, 844],
  ]) {
    await page.setViewportSize({ width, height })
    await expect(select).toBeVisible()
    await select.selectOption('2')
    await expect(review.locator('.cmp-card:visible')).toHaveCount(1)
    await expect(review.locator('.cmp-card:visible')).toContainText(titles.gemini)
    await capture('phone-' + width)
  }
  await select.selectOption('4')
  await expect(review.locator('.cmp-card:visible')).toContainText('A twelve-second launch film')
  await btn('Show Synthesis · Gemini in chat', review).tap()
  await expect(page.locator('article[aria-current=location]')).toContainText('A twelve-second launch film')
  await page.goto(origin + '/n/' + team.threadId)
  await btn('Model for this message').tap()
  await expect(menu('Auto')).toBeVisible()
  await expect(menu('Compare models')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await btn('Reply to').tap()
  await menu('Theo').tap()
  await open()
  await btn('Use 2 models').tap()
  await btn('Remove model comparison').tap()
  await expect(btn('Edit model comparison')).toHaveCount(0)
  await open()
  await btn('Use 2 models').tap()
  await field.fill('Second concept')
  await capture('group')
  await btn('Send').tap()
  await expect(btn('Resume')).toBeVisible()
  await btn('Compare answers').tap()
  await select.selectOption('1')
  await expect(review.locator('.cmp-card:visible')).toContainText('Usage limit reached')
  await btn('Close', review).tap()
  limited = false
  await btn('Resume').tap()
  await expect(btn('Resume')).toHaveCount(0)
  await expect(page.getByRole('heading', { name: titles.chatgpt, exact: true })).toBeVisible()
  await expect(btn('Open page · ' + titles.chatgpt)).toHaveCount(0)
  assert.deepEqual(calls.slice(5), [
    ['claude', false],
    ['chatgpt', false],
    ['chatgpt', false],
  ])
  assert.equal(sends.filter((payload) => payload.type === 'compare').length, 2)
  assert.deepEqual(sends[0].comparison, { models: order, writer: 'gemini' })
  assert.equal(sends[1].botId, other.botId)
  assert.deepEqual(errors, [])
  console.log(
    'PASS ' +
      (wk ? 'WebKit' : 'Chrome') +
      ' model comparison, live independent answers, single synthesis, draft recovery, group targeting, review, external link confirmation, canvas, narrow layouts, quota and manual resume.',
  )
} finally {
  gate.resolve()
  await browser?.close()
  server.closeAllConnections()
  server.close()
  runtime.close()
}
