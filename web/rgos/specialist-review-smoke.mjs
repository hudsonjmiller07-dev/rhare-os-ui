// Real HTTP and in-memory runtime. Only model responses are synthetic.
import { chromium, expect, webkit } from '@playwright/test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { join } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { createApp } from '../../rgos/server/http.mjs'
import { createRuntime } from '../../rgos/server/runtime.mjs'

const wk = process.env.RGOS_WEBKIT === '1'
const calls = [],
  posts = [],
  errors = [],
  listeners = new Set()
const privateText = 'Private earlier conversation'
const original = 'Do not send this original draft'
const brief = 'Plan a public launch.\nCompare the timing and budget.'
const answer = 'Launch in two stages with a budget review.'
const release = Promise.withResolvers()
const runtime = createRuntime({
  path: ':memory:',
  memoryOptions: { env: {} },
  availability: async () => ({
    claude: { ready: true },
    chatgpt: { ready: true },
    grok: { ready: false },
    gemini: { ready: true },
  }),
  onChange: () => listeners.forEach((fn) => fn()),
  runWithFallback: async (order, prompt) => {
    const provider = order[0]
    if (prompt.includes(privateText)) return { provider, text: 'Private conversation reply.', attempts: [] }
    const profile = JSON.parse(prompt.split('Your profile and pinned instructions: ')[1].split('\n')[0])
    const returned = JSON.parse(prompt.split('Returned work: ')[1].split('\n')[0])
    calls.push({ order, prompt, profile, returned })
    if (!returned.length) await release.promise
    const text = returned.length ? answer : profile.name + ' specialist answer'
    return {
      provider,
      text: JSON.stringify({ text, handoffs: [{ botId: forbidden.botId, task: 'Do not delegate this.' }] }),
      attempts: [],
    }
  },
})
const server = createApp({
  runtime,
  dist: process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url)),
  subscribe(fn) {
    listeners.add(fn)
    return () => listeners.delete(fn)
  },
  push: { publicKey: null },
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
const make = (name, roleTitle, order) =>
  runtime.action({
    type: 'createBot',
    name,
    roleTitle,
    roleShared: false,
    order,
    instructions: 'Private instructions for ' + name,
  })
const lead = await make('Ari', 'CEO', ['claude', 'chatgpt', 'grok'])
const finance = await make('Rae', 'Finance lead', ['chatgpt', 'claude', 'gemini'])
const marketing = await make('Mika', 'Marketing lead', ['claude', 'chatgpt'])
const forbidden = await make('Lou', 'Operations', ['gemini'])
await make('Iris', 'Product', ['grok'])
await make('Sky', 'Editor', ['claude'])
await make('Em', 'Strategy', ['chatgpt'])
await make('Rin', 'Specialist', ['claude', 'chatgpt'])
await make('Lee', 'Reviewer', ['claude', 'chatgpt'])
let browser
try {
  for (const member of [lead, finance, marketing]) {
    await runtime.action({
      type: 'send',
      threadId: member.threadId,
      text: privateText + ' · ' + member.botId,
      requestId: randomUUID(),
    })
  }
  await expect
    .poll(async () => (await runtime.snapshot()).runs.filter((r) => r.status === 'done').length)
    .toBe(3)
  browser = wk ? await webkit.launch() : await chromium.launch({ headless: true })
  const desktop = { width: 1280, height: 840 },
    phone = { width: 320, height: 640 }
  const page = await browser.newPage({
    viewport: desktop,
    hasTouch: true,
    isMobile: true,
    reducedMotion: 'reduce',
    serviceWorkers: 'block',
  })
  page.setDefaultTimeout(6500)
  page.on('pageerror', (e) => errors.push(e.message))
  let lost = true
  await page.context().route('**/*', async (route) => {
    const req = route.request(),
      url = new URL(req.url())
    // Drafts are kept by default. Their key request carries no text or files.
    if (req.url() === origin + '/api/draft-recovery' && req.postData() === '{"action":"unlock"}')
      return route.continue()
    if (url.origin !== origin) {
      errors.push('External request')
      return route.abort()
    }
    if (req.method() === 'POST') {
      const payload = req.postDataJSON()
      if (url.pathname !== '/api/action' || payload.type !== 'askSpecialists') {
        errors.push('Unexpected action ' + payload.type)
        return route.abort()
      }
      posts.push(payload)
      if (lost) {
        lost = false
        const response = await route.fetch()
        assert.equal(response.status(), 200)
        return route.abort()
      }
    }
    return route.continue()
  })
  const panel = page.getByRole('dialog', { name: 'Ask specialists' })
  const button = (name, root = panel) => root.getByRole('button', { name, exact: true })
  const select = (name) => panel.getByRole('checkbox', { name, exact: true })
  const text = panel.getByRole('textbox', { name: 'Brief' })
  const field = page.getByRole('textbox', { name: 'Message', exact: true })
  const choice = page.getByRole('menuitem', { name: 'Ask specialists', exact: true })
  const review = button('Review brief')
  const submit = button('Send to specialists')
  const open = async () => {
    await button('Chat tools', page).tap()
    await choice.tap()
    await expect(panel).toBeVisible()
  }
  const capture = async (name) => {
    await page.evaluate(() => document.fonts.ready)
    const overflow = await panel.evaluate((root) =>
      [
        root,
        ...root.querySelectorAll('.rp-body,.sp-card,.sp-choice,.sp-who,.sp-models,.sp-copy,button,textarea'),
      ]
        .filter(
          (el) =>
            el.scrollWidth > el.clientWidth + 1 ||
            el.getBoundingClientRect().left < -1 ||
            el.getBoundingClientRect().right > innerWidth + 1,
        )
        .map((el) => el.className),
    )
    assert.deepEqual(overflow, [], name + ' overflow')
    if (process.env.RGOS_SCREENSHOTS)
      await page.screenshot({
        animations: 'disabled',
        path: join(process.env.RGOS_SCREENSHOTS, 'specialists-' + name + (wk ? '-wk' : '') + '.png'),
      })
  }
  await page.goto(origin + '/n/' + lead.threadId)
  await field.fill('p'.repeat(4001))
  await open()
  await expect(panel.getByRole('alert')).toContainText('4,000')
  await expect(review).toBeDisabled()
  await expect(text).toHaveValue('p'.repeat(4001))
  await button('Close').tap()
  await field.fill(original)
  await open()
  await expect(text).toHaveValue(original)
  await expect(review).toBeDisabled()
  await expect(select('Lou')).toBeDisabled()
  await expect(select('Iris')).toBeDisabled()
  await expect(select('Rae')).toHaveAccessibleDescription(/Finance lead.*ChatGPT.*Claude.*Gemini/)
  await capture('desktop')
  const search = panel.getByRole('searchbox', { name: 'Find a specialist' })
  await search.fill('ＦＩＮＡＮＣＥ')
  await expect(panel.getByRole('checkbox')).toHaveCount(1)
  await select('Rae').check()
  await search.fill('')
  await select('Sky').check()
  await expect(select('Em')).toBeDisabled()
  await select('Mika').check()
  await select('Rin').check()
  await expect(select('Lee')).toBeDisabled()
  await select('Rin').uncheck()
  await select('Sky').uncheck()
  await text.fill('  ' + brief + '  ')
  await review.focus()
  await page.keyboard.press('Enter')
  await expect(submit).toBeVisible()
  await expect(panel.locator('.sp-copy')).toHaveText(brief)
  await expect(panel).toContainText('ChatGPT → Claude')
  await expect(panel).not.toContainText('Gemini')
  await expect(panel).not.toContainText(privateText)
  await capture('confirmation')
  // Simulate a model permission change from another open client.
  await runtime.action({
    type: 'updateBot',
    botId: marketing.botId,
    name: 'Mika',
    order: ['chatgpt'],
    instructions: 'Private instructions for Mika',
  })
  await expect(panel.getByRole('alert')).toContainText('changed')
  await expect(submit).toHaveCount(0)
  await button('Edit brief').tap()
  await expect(text).toHaveValue('  ' + brief + '  ')
  await review.tap()
  await expect(panel.locator('.sp-models')).toHaveText('ChatGPT')
  await button('Edit brief').tap()
  await runtime.action({
    type: 'updateBot',
    botId: marketing.botId,
    name: 'Mika',
    order: ['claude', 'chatgpt'],
    instructions: 'Private instructions for Mika',
  })
  await expect(panel.locator('.sp-models')).toContainText('Claude')
  // An instruction edit invalidates the review even when the model list and
  // visible profile fields remain the same.
  await review.tap()
  await expect(submit).toBeVisible()
  await runtime.action({
    type: 'updateBot',
    botId: marketing.botId,
    name: 'Mika',
    order: ['claude', 'chatgpt'],
    instructions: 'Private revised instructions for Mika',
  })
  await expect(panel.getByRole('alert')).toContainText('changed')
  await button('Edit brief').tap()
  await page.setViewportSize(phone)
  await panel.locator('.rp-body').evaluate((el) => (el.scrollTop = 0))
  await capture('phone')
  await review.tap()
  await expect(panel.locator('.sp-copy')).toHaveText(brief)
  await capture('phone-preview')
  assert.equal(posts.length, 0)
  assert.equal(calls.length, 0)
  await submit.scrollIntoViewIfNeeded()
  await capture('phone-approval')
  await submit.tap()
  await expect(button('Retry request')).toBeVisible()
  await expect.poll(() => calls.length).toBe(2)
  await button('Retry request').tap()
  await expect(panel).toHaveCount(0)
  await expect(field).toHaveValue(original)
  assert.equal(posts.length, 2)
  assert.deepEqual(posts[0], posts[1])
  const revisions = (await runtime.snapshot()).profileRevisions
  assert.equal(typeof revisions?.[marketing.botId], 'string')
  assert.deepEqual(posts[0], {
    type: 'askSpecialists',
    requestId: posts[0].requestId,
    confirmed: true,
    threadId: lead.threadId,
    text: brief,
    members: [
      {
        id: lead.botId,
        revision: revisions?.[lead.botId] ?? null,
        name: 'Ari',
        order: ['claude', 'chatgpt', 'grok'],
      },
      {
        id: finance.botId,
        revision: revisions?.[finance.botId] ?? null,
        name: 'Rae',
        order: ['chatgpt', 'claude', 'gemini'],
      },
      {
        id: marketing.botId,
        revision: revisions?.[marketing.botId] ?? null,
        name: 'Mika',
        order: ['claude', 'chatgpt'],
      },
    ],
  })
  assert.match(posts[0].requestId, /^[0-9a-f-]{36}$/)
  await expect(
    page
      .getByRole('log', { name: 'Messages' })
      .getByText('Review requested from Rae, Mika.', { exact: true }),
  ).toBeVisible()
  release.resolve()
  await expect(page.getByRole('log', { name: 'Messages' }).getByText(answer, { exact: true })).toBeVisible()
  const final = await runtime.snapshot()
  const groups = final.threads.filter((t) => t.group)
  assert.equal(groups.length, 0)
  await expect(page.locator('.message-route').filter({ hasText: 'Rae' })).toContainText('Message from')
  assert.equal(final.runs.length, 4)
  assert.equal(calls.length, 3)
  for (const c of calls) {
    assert.ok(!c.prompt.includes(privateText))
    assert.ok(!c.prompt.includes(original))
    assert.ok(c.prompt.endsWith('Current task: ' + brief))
    assert.deepEqual(c.order, c.profile.name === 'Rae' ? ['chatgpt', 'claude'] : ['claude', 'chatgpt'])
  }
  assert.deepEqual(
    calls.slice(0, 2).map((c) => c.returned),
    [[], []],
  )
  assert.deepEqual(
    calls[2].returned.map((r) => r.text),
    ['Rae specialist answer', 'Mika specialist answer'],
  )
  await expect(field).toHaveValue(original)
  await expect(
    page.getByRole('log', { name: 'Messages' }).getByText('Rae specialist answer', { exact: true }),
  ).toBeVisible()
  await expect(
    page.getByRole('log', { name: 'Messages' }).getByText('Mika specialist answer', { exact: true }),
  ).toBeVisible()
  await button('Chat tools', page).tap()
  await expect(page.getByRole('menu')).toBeVisible()
  await expect(choice).toBeVisible()
  assert.deepEqual(errors, [])
  console.log(
    'PASS',
    wk ? 'WebKit' : 'Chrome',
    'specialist review, 1–4 selection, permissions, live approval invalidation, parallel calls, private replies and synthesis after lost reply, preserved draft on phone and desktop.',
  )
} finally {
  release.resolve()
  await browser?.close()
  server.closeAllConnections()
  server.close()
  runtime.close()
}
