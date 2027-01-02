// Runs the production build with a disposable, offline provider and in-memory chat.
import { chromium, expect } from '@playwright/test'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { createApp } from '../../rgos/server/http.mjs'
import { createRuntime } from '../../rgos/server/runtime.mjs'
import { runWithFallback, PROVIDERS } from '../../rgos/server/providers.mjs'

delete process.env.RGOS_OE_URL
delete process.env.RGOS_OE_THREADS
const listeners = new Set()
let online = false
const sequence = []
const runtime = createRuntime({
  path: ':memory:',
  availability: async () =>
    Object.fromEntries(PROVIDERS.map((id) => [id, { ready: online, reason: 'Browser test' }])),
  runWithFallback: (order, prompt, opts) =>
    runWithFallback(order, prompt, {
      ...opts,
      run: async (id) => {
        if (prompt.endsWith('Current task: Decline this test.'))
          throw Object.assign(Error(), { code: 'denied' })
        if (online && prompt.includes('Run four reviews.')) {
          sequence.push(id)
          if (id === 'claude')
            return JSON.stringify({
              text: 'Initial draft',
              steps: [
                { model: 'gemini', task: 'Check the totals.' },
                { model: 'grok', task: 'Critique.' },
                { model: 'chatgpt', task: 'Send one draft.' },
              ],
            })
          return JSON.stringify({ text: id === 'chatgpt' ? 'Single reviewed answer.' : 'Review by ' + id })
        }
        if (!online || id === 'claude') throw Object.assign(new Error(), { code: 'quota' })
        return JSON.stringify({ text: 'Test reply via ' + id })
      },
    }),
  onChange() {
    for (const fn of listeners) fn()
  },
})
const server = createApp({
  runtime,
  push: { publicKey: null },
  computer: () => ({configured:true,host:'Hetzner',name:'Test',memory:1000,available:500,cores:1,os:'Linux',uptime:60}),
  subscriptions: {
    status: async () => ({
      canLaunch: false,
      providers: PROVIDERS.map((id) => ({
        id,
        client: id,
        installed: online,
        enabled: online,
        managed: true,
        model: '',
        needsModel: false,
        installUrl: 'https://example.invalid/',
      })),
    }),
  },
  dist: process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url)),
  subscribe(fn) {
    listeners.add(fn)
    return () => listeners.delete(fn)
  },
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const url = 'http://127.0.0.1:' + server.address().port
let browser
try {
  browser = await chromium.launch({ headless: true })
  const p = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
  p.setDefaultTimeout(6000)
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text().slice(0, 200))
  })
  const btn = (name) => p.getByRole('button', { name, exact: true })
  const sidebar = (name) => p.locator('.roster').getByRole('button', { name, exact: true })
  const menuItem = (name) => p.getByRole('menuitem', { name, exact: true })
  const chatTitle = (name) => p.locator('.who strong').filter({ hasText: name })
  async function portrait() {
    assert(await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
  }
  async function screenshot(name) {
    if (process.env.RGOS_SCREENSHOTS)
      await p.screenshot({ animations: 'disabled', path: process.env.RGOS_SCREENSHOTS + '/' + name + '.png' })
  }
  async function bot(name) {
    await btn('New bot').click()
    await p.getByPlaceholder('Researcher').fill(name)
    await p
      .getByPlaceholder('What should this bot always know or do?')
      .fill('Review reports and compare sources.')
    await btn('Create bot').click()
    await chatTitle(name).waitFor()
    await portrait()
  }
  await p.goto(url)
  await p.getByText('Create your first bot').waitFor()
  await screenshot('welcome')
  assert.equal(
    await p.evaluate(() =>
      Promise.race([
        navigator.serviceWorker.ready.then((reg) => !!reg.active),
        new Promise((resolve) => setTimeout(() => resolve(false), 6000)),
      ]),
    ),
    true,
  )
  const manifest = await p.evaluate(async () =>
    (await fetch(document.querySelector('link[rel=manifest]').href)).json(),
  )
  assert.equal(manifest.name, 'RGOS')
  assert.equal(manifest.display, 'standalone')
  await bot('Analyst')
  await p.getByLabel('Message', { exact: true }).fill('Check the weekly totals.')
  await btn('Send').click()
  await btn('Resume').waitFor()
  await screenshot('paused')
  online = true
  await btn('Resume').click()
  await p
    .getByRole('log')
    .getByText(/Test reply via gemini/)
    .waitFor()
  // Resume succeeded on Gemini only. Simulate the owner clearing the
  // other two restored accounts before requesting work on those routes.
  const { providers } = await runtime.snapshot()
  assert.equal(providers.gemini.quotaHold, undefined)
  assert.ok(providers.claude.quotaHold)
  for (const id of ['grok', 'chatgpt']) runtime.releaseAllowance(id, providers[id].quotaHold.since)
  await btn('Bot settings').click()
  await btn('Move Grok up').click()
  await btn('Move Grok up').click()
  await screenshot('bot-editor')
  await btn('Save changes').click()
  await btn('Model for this message').filter({ hasText: 'Grok' }).waitFor()
  await btn('Conversations').click()
  await btn('New conversation').click()
  await bot('Writer')
  await btn('Conversations').click()
  await btn('New conversation').click()
  await btn('New group').click()
  await p.getByLabel('Group name').fill('Friday review')
  const group = p.getByRole('dialog', { name: 'New group' })
  await group.getByRole('button', { name: 'Analyst', exact: true }).click()
  await group.getByRole('button', { name: 'Writer', exact: true }).click()
  await btn('Create group').click()
  await chatTitle('Friday review').waitFor()
  await p.getByLabel('Message', { exact: true }).fill('@everyone compare')
  await btn('Send').click()
  await p
    .getByRole('log')
    .getByText(/Test reply via gemini/)
    .waitFor()
  await p
    .getByRole('log')
    .getByText(/Test reply via grok/)
    .waitFor()
  await screenshot('group')
  await btn('Reply to').click()
  await menuItem('Writer').click()
  await btn('Model for this message').click()
  await menuItem('ChatGPT').waitFor()
  await screenshot('model-menu')
  await menuItem('ChatGPT').click()
  await p.getByLabel('Message', { exact: true }).fill('Double-check the conclusion.')
  await btn('Send').click()
  await p
    .getByRole('log')
    .getByText(/Test reply via chatgpt/)
    .waitFor()
  await p.reload()
  await p
    .getByRole('log')
    .getByText(/Test reply via chatgpt/)
    .waitFor()
  await portrait()
  await btn('Shared computer').click()
  await p.getByRole('heading', { name: 'Computer', exact: true }).waitFor()
  await p.getByRole('heading', { name: 'Hetzner · Test', exact: true }).waitFor()
  await p.keyboard.press('Escape')
  await p.setViewportSize({ width: 1280, height: 780 })
  await p.locator('.chat-link').first().waitFor()
  await sidebar('Search').click()
  const search = p.getByRole('combobox', { name: 'Search chats' })
  await search.press('ArrowDown')
  assert.equal(await search.getAttribute('aria-activedescendant'), 'result-1')
  await search.press('ArrowUp')
  assert.equal(await search.getAttribute('aria-activedescendant'), 'result-0')
  await search.fill('weekly totals')
  await p.getByRole('option', { name: /Analyst.*weekly totals/i, selected: true }).waitFor()
  await screenshot('search')
  await search.press('Enter')
  await chatTitle('Analyst').waitFor()
  const focused = p.locator('article[aria-current="location"]')
  await focused.getByText('weekly totals', { exact: true }).waitFor()
  assert.match(p.url(), /\/n\/[\w-]+#m-[\w-]+$/)
  // Don't replace the owner's clipboard during an automated browser check.
  await p.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: async (text) => (window.copied = text) },
    })
  })
  await focused.getByRole('button', { name: 'Message actions' }).press('Enter')
  await menuItem('Copy private message link').click()
  const weeklyLink = await p.evaluate(() => window.copied)
  assert.equal(weeklyLink, p.url())
  await p.reload()
  await focused.getByText('Check the weekly totals.').waitFor()
  await p
    .getByRole('log')
    .getByText(/Test reply via gemini/)
    .waitFor()
  await p.keyboard.press('Control+k')
  await search.waitFor()
  await p.keyboard.press('Escape')
  await search.waitFor({ state: 'hidden' })
  await sidebar('Friday review').click()
  await chatTitle('Friday review').waitFor()
  await screenshot('desktop')
  const compose = p.getByLabel('Message', { exact: true })
  await compose.fill('Return to this draft')
  await sidebar('Writer').click()
  await chatTitle('Writer').waitFor()
  assert.equal(await compose.inputValue(), '')
  await sidebar('Friday review').click()
  await chatTitle('Friday review').waitFor()
  assert.equal(await compose.inputValue(), 'Return to this draft')
  await sidebar('Writer').click()
  await chatTitle('Writer').waitFor()
  // The group skipped Claude. Its hold survives other models' successes.
  assert.deepEqual((await runtime.snapshot()).providers.claude.quotaHold, providers.claude.quotaHold)
  runtime.releaseAllowance('claude', providers.claude.quotaHold.since)
  await compose.fill('Run four reviews.')
  await btn('Send').click()
  await p.getByRole('log').getByText('Single reviewed answer.').waitFor()
  await p.getByText('Claude → Gemini → Grok → ChatGPT').waitFor()
  assert.equal(await p.getByRole('log').locator('article.theirs').count(), 1)
  assert.deepEqual(sequence, ['claude', 'gemini', 'grok', 'chatgpt'])
  await sidebar('Settings').click()
  await p.getByText('Install on iPhone').waitFor()
  await screenshot('settings')
  await portrait()
  await p.keyboard.press('Escape')
  // Exercise message pagination and the same-chat jump with a long conversation.
  const analyst = (await runtime.snapshot()).threads.find((t) => t.title === 'Analyst')
  const needle = '[Weekly] $12.50?'
  for (let i = 0; i < 32; i++) {
    const prefix = i === 0 ? 'Long memo\n'.repeat(90) : ''
    await runtime.action({
      type: 'send',
      threadId: analyst.id,
      text: prefix + needle + ' Record ' + i,
      requestId: 'search-' + i,
    })
  }
  await sidebar('Analyst').click()
  const newest = p.getByRole('log').getByText(needle + ' Record 31', { exact: true })
  await newest.waitFor()
  await compose.fill('Keep this draft')
  await p.keyboard.press('Control+k')
  await search.fill(needle.toLowerCase())
  await p.getByRole('option', { name: 'Show more messages' }).click()
  await p.getByRole('option', { name: /Record 0$/ }).click()
  const highlighted = focused.locator('.msg mark')
  await highlighted.waitFor()
  assert.equal(await highlighted.innerText(), needle)
  const rect = await highlighted.boundingBox()
  assert(rect && rect.y > 70 && rect.y < 650, 'the match should appear between the header and composer')
  assert.equal(await compose.inputValue(), 'Keep this draft')
  await screenshot('message-match')
  await btn('Jump to latest').click()
  await focused.waitFor({ state: 'detached' })
  // Queued replies can follow Record 31. Jump to latest must reveal the final row.
  await expect(p.getByRole('log').locator('article').last()).toBeInViewport()
  await p.goBack()
  await focused.getByText(/Record 0$/).waitFor()
  await p.setViewportSize({ width: 375, height: 720 })
  await btn('Conversations').tap()
  await p.locator('.rail-search').tap()
  await search.fill(needle)
  await screenshot('message-search-mobile')
  await p.getByRole('option', { name: /Record 19$/ }).tap()
  await focused.locator('.msg').filter({ hasText: 'Record 19' }).waitFor()
  await portrait()
  await screenshot('message-match-mobile')
  await p.goto(weeklyLink)
  await focused.getByText('Check the weekly totals.').waitFor()
  await p.goto(weeklyLink.split('#')[0] + '#m-missing')
  await p.getByText('This message is no longer available.').waitFor()
  await btn('Dismiss').tap()
  await p.getByText('This message is no longer available.').waitFor({ state: 'hidden' })
  // Chat placement stays on this device, independent of the order of new messages.
  const manage = (name) => sidebar('Chat actions for ' + name)
  await btn('Conversations').tap()
  await manage('Writer').tap()
  await menuItem('Pin chat').tap()
  await p.reload()
  await sidebar('Writer').locator('.pinned').waitFor()
  const firstChat = p.locator('.chat-link').first()
  assert.equal(await firstChat.getAttribute('aria-label'), 'Writer')
  await p.keyboard.press('Control+1')
  await chatTitle('Writer').waitFor()
  await compose.fill('Decline this test.')
  await btn('Send').tap()
  await btn('Conversations').tap()
  await sidebar('Writer').locator('.failed').waitFor()
  online = false
  await runtime.action({ type: 'send', threadId: analyst.id, text: 'Paused test.', requestId: 'pause' })
  await sidebar('Analyst').locator('.paused').waitFor()
  await sidebar('Analyst').locator('time').waitFor()
  assert.equal(await firstChat.getAttribute('aria-label'), 'Writer')
  await screenshot('roster-phone')
  await manage('Analyst').tap()
  await menuItem('Hide from sidebar').waitFor()
  await screenshot('roster-actions')
  await menuItem('Hide from sidebar').tap()
  await sidebar('Analyst').waitFor({ state: 'detached' })
  await p.reload()
  await sidebar('Hidden chats').waitFor()
  assert.equal(await sidebar('Analyst').count(), 0)
  await p.locator('.rail-search').tap()
  await search.fill('Analyst')
  await p.getByRole('option', { name: 'Analyst', exact: true }).tap()
  await chatTitle('Analyst').waitFor()
  await p.goto(weeklyLink)
  await focused.getByText('Check the weekly totals.').waitFor()
  await p.setViewportSize({ width: 1280, height: 780 })
  await sidebar('Writer').click({ button: 'right' })
  await menuItem('Unpin chat').click()
  await sidebar('Writer').locator('.pinned').waitFor({ state: 'detached' })
  await sidebar('Expand sidebar').click()
  await sidebar('Hidden chats').click()
  await btn('Unhide Analyst').click()
  await sidebar('Analyst').locator('.paused').waitFor()
  await screenshot('roster-desktop')
  for (const name of ['Writer', 'Friday review', 'Analyst']) {
    await manage(name).press('Enter')
    await menuItem('Hide from sidebar').click()
    // The closed menu hands the keyboard to the hidden chats. A key pressed
    // before that would land there.
    await p.locator('#roster-hidden:focus').waitFor()
  }
  await p.getByText('All chats are hidden').waitFor()
  await p.reload()
  await btn('Show hidden chats').click()
  await screenshot('roster-hidden')
  await btn('Unhide Analyst').click()
  await btn('Close').click()
  await chatTitle('Analyst').waitFor()
  await btn('Resume').waitFor()
  assert.equal((await runtime.snapshot()).threads.length, 3)
  assert.deepEqual(errors, [])
  console.log(
    'PASS: app manifest, registered service worker, bot creation, quota pause/resume, fallback order, groups, overrides, four-model task, drafts, private message links, keyboard and touch search, pinned and hidden chats, status indicators, computer, settings and layout.',
  )
} finally {
  await browser?.close()
  server.closeAllConnections()
  server.close()
  runtime.close()
}
