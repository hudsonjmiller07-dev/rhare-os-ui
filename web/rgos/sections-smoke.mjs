// Exercise the production roster with synthetic state. All state changes in
// this test must stay in these disposable browser profiles.
import { chromium, expect, webkit } from '@playwright/test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createApp } from '../../rgos/server/http.mjs'
import { PROVIDERS } from '../../rgos/server/providers.mjs'

const bots = ['Mira', 'Quinn', 'Jun', 'Avery', 'Luis', 'Nell'].map((name) => ({
  id: crypto.randomUUID(),
  name,
  instructions: '',
  order: PROVIDERS,
}))
const threads = bots.map((bot) => ({
  id: crypto.randomUUID(),
  title: bot.name,
  group: false,
  botIds: [bot.id],
  updatedAt: Date.now(),
}))
threads.splice(1, 0, {
  ...threads[0],
  id: crypto.randomUUID(),
  title: 'Launch team',
  group: true,
  botIds: bots.slice(0, 3).map((b) => b.id),
})
const runs = threads.map((thread) => ({
  id: crypto.randomUUID(),
  threadId: thread.id,
  status: 'done',
  createdAt: Date.now(),
}))
const messages = runs.map((run, i) => ({
  id: crypto.randomUUID(),
  threadId: run.threadId,
  runId: run.id,
  status: 'done',
  createdAt: run.createdAt,
  botId: threads[i].botIds[0],
  provider: 'claude',
  text: [
    '## **Final cut**\n\n[Watch now](https://example.invalid/private) with _sound_',
    '> **Approved** for Friday',
    'The budget is ready.',
    'I checked the dates.',
    'Three notes from the meeting.',
    'Review draft two.',
    'Waiting for the schedule.',
  ][i],
}))
const snapshot = {
  bots,
  threads,
  runs,
  messages,
  providers: Object.fromEntries(PROVIDERS.map((id) => [id, { ready: true }])),
}
const listeners = new Set()
const server = createApp({
  runtime: { snapshot: async () => snapshot },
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
const wk = process.env.RGOS_WEBKIT === '1'
const errors = []
const button = (root, name) => root.getByRole('button', { name, exact: true })
const nav = (p) => p.getByRole('navigation', { name: 'Chat list' })
const chat = (p, name) => button(nav(p), name)
const panel = (p) => p.getByRole('dialog')
const inPanel = (p, name) => button(panel(p), name)
const group = (p, name) => nav(p).getByRole('group', { name, exact: true })
const nameInput = (p) => panel(p).getByRole('textbox', { name: 'Section name' })
const members = (p, name) => group(p, name).locator('.chat-link')
const list = (p) =>
  nav(p)
    .locator('.chat-link')
    .evaluateAll((items) => items.map((item) => item.getAttribute('aria-label')))
const action = async (p, name, label) => {
  await chat(p, 'Chat actions for ' + name).click()
  await p.getByRole('menuitem', { name: label, exact: true }).click()
}
async function shot(p, name) {
  await p.evaluate(() => document.fonts.ready)
  assert.deepEqual(
    await p
      .locator('html,.workspace,.rail-list,.rp-popup,.rp-body,.rp-form,.rs-head,.rs-order,.rs-choices')
      .evaluateAll((els) => els.filter((el) => el.scrollWidth > el.clientWidth + 1).map((e) => e.className)),
    [],
  )
  if (process.env.RGOS_SCREENSHOTS)
    await p.screenshot({
      animations: 'disabled',
      path: join(process.env.RGOS_SCREENSHOTS, 'sections-' + name + '.png'),
    })
}
async function create(p, name, items) {
  await nameInput(p).fill(name)
  for (const item of items) await inPanel(p, item).click()
  await inPanel(p, 'Create section').click()
  await expect(group(p, name)).toBeVisible()
}
async function prepare(context) {
  context.setDefaultTimeout(6500)
  context.on('weberror', (e) => errors.push(e.error().message))
  await context.route('**/*', (r) => {
    const req = r.request()
    // Drafts are kept by default. Their key request carries no text or files.
    if (req.url() === origin + '/api/draft-recovery' && req.postData() === '{"action":"unlock"}')
      return r.continue()
    if (new URL(req.url()).origin === origin && req.method() === 'GET') return r.continue()
    errors.push('Unexpected network request or write')
    return r.abort()
  })
}
let browser
try {
  browser = wk ? await webkit.launch() : await chromium.launch({ headless: true })
  const context = await browser.newContext({
    serviceWorkers: 'block',
    reducedMotion: 'reduce',
    viewport: { width: 1230, height: 850 },
  })
  await prepare(context)
  const p = await context.newPage()
  const q = await context.newPage()
  await q.goto(origin + '/n/' + threads[2].id)
  await p.goto(origin + '/n/' + threads[0].id)
  await button(p, 'Expand sidebar').click()
  await expect(chat(p, 'Mira').locator('small')).toHaveText('Final cut Watch now with sound')
  await expect(chat(p, 'Launch team').locator('small')).toHaveText('Approved for Friday')
  await expect(p.getByRole('heading', { name: 'Final cut' })).toBeVisible()
  await chat(p, 'New section').click()
  await create(p, 'Editing', ['Mira', 'Launch team'])
  await expect(members(q, 'Editing')).toHaveCount(2)
  await action(p, 'Quinn', 'Move to section')
  await inPanel(p, 'New section').click()
  await expect(inPanel(p, 'Quinn')).toHaveAttribute('aria-pressed', 'true')
  await create(p, 'Research', ['Jun'])
  await expect(members(q, 'Research')).toHaveCount(2)
  await chat(p, 'Edit section Editing').click()
  await nameInput(p).fill('  RESEARCH  ')
  await inPanel(p, 'Save changes').click()
  await expect(panel(p).getByRole('alert')).toContainText('already exists')
  await nameInput(p).fill('Production')
  await inPanel(p, 'Save changes').click()
  await expect(members(q, 'Production')).toHaveCount(2)
  await chat(p, 'Manage sections').click()
  await inPanel(p, 'Move Research up').click()
  await expect(inPanel(p, 'Move Research up')).toBeDisabled()
  await shot(p, 'manager')
  await inPanel(p, 'Close').click()
  assert.deepEqual((await list(p)).slice(0, 4), ['Quinn', 'Jun', 'Mira', 'Launch team'])
  await action(p, 'Nell', 'Move to section')
  await inPanel(p, 'Production').click()
  await expect(members(q, 'Production')).toHaveCount(3)
  await action(p, 'Nell', 'Move to section')
  await inPanel(p, 'No section').click()
  await expect(members(q, 'Production')).toHaveCount(2)
  await action(p, 'Avery', 'Pin chat')
  await action(p, 'Mira', 'Pin chat')
  await expect(members(p, 'Pinned chats')).toHaveCount(2)
  await expect(members(q, 'Production')).toHaveCount(1)
  await action(p, 'Mira', 'Unpin chat')
  await expect(members(q, 'Production')).toHaveCount(2)
  await action(p, 'Launch team', 'Hide from sidebar')
  await expect(members(q, 'Production')).toHaveCount(1)
  await chat(p, 'Hidden chats').click()
  await inPanel(p, 'Unhide Launch team').click()
  await expect(members(q, 'Production')).toHaveCount(2)
  await chat(p, 'Collapse Research').click()
  await expect(chat(q, 'Expand Research')).toBeVisible()
  await expect(chat(q, 'Quinn')).toHaveCount(0)
  await p.reload()
  await expect(chat(p, 'Expand Research')).toBeVisible()
  await shot(p, 'expanded')
  await shot(q, 'compact')
  await p.keyboard.press('Control+1')
  await expect(p.locator('.who strong')).toHaveText('Avery')
  await p.keyboard.press('Control+k')
  await p.getByLabel('Search chats').fill('Quinn')
  await p.getByRole('option', { name: /^Quinn/ }).click()
  await expect(p.locator('.who strong')).toHaveText('Quinn')
  await expect(chat(p, 'Expand Research')).toHaveAccessibleDescription(/Current chat/)
  const incoming = { ...runs[3], id: crypto.randomUUID(), status: 'paused', createdAt: Date.now() }
  runs.push(incoming)
  messages.push({
    ...messages[3],
    id: crypto.randomUUID(),
    runId: incoming.id,
    createdAt: incoming.createdAt,
    status: 'paused',
    text: 'Check connections.',
  })
  await expect.poll(() => listeners.size).toBe(2)
  for (const fn of listeners) fn()
  await expect(chat(p, 'Expand Research')).toHaveAccessibleDescription(/Paused tasks/)
  await chat(q, 'Expand Research').click()
  await expect(chat(p, 'Jun').locator('.paused')).toBeVisible()
  await chat(p, 'Edit section Production').click()
  await inPanel(p, 'Remove section').click()
  await inPanel(p, 'Cancel').click()
  await inPanel(p, 'Remove section').click()
  // This confirmation must not remove a section renamed in another tab.
  await chat(q, 'Manage sections').click()
  await inPanel(q, 'Edit section Production').click()
  await nameInput(q).fill('Post production')
  await inPanel(q, 'Save changes').click()
  await expect(group(q, 'Post production')).toBeVisible()
  await inPanel(p, 'Remove section').click()
  await expect(panel(p).getByRole('alert')).toContainText('another tab')
  await inPanel(p, 'Close').click()
  await chat(p, 'Edit section Post production').click()
  await inPanel(p, 'Remove section').click()
  await inPanel(p, 'Remove section').click()
  await expect(group(q, 'Post production')).toHaveCount(0)
  await expect(members(p, 'Other chats')).toHaveCount(4)
  assert.equal(new Set(await list(p)).size, threads.length)
  const stored = await p.evaluate(() => localStorage.getItem('rgos.sections.v1'))
  for (const value of ['Final cut', 'Mira', 'Avery', 'Launch team', 'example.invalid'])
    assert(!stored.includes(value))
  await context.close()
  const phone = await browser.newContext({
    serviceWorkers: 'block',
    hasTouch: true,
    isMobile: true,
    viewport: { width: 375, height: 778 },
    colorScheme: 'light',
  })
  await prepare(phone)
  const m = await phone.newPage()
  await m.goto(origin)
  await expect(chat(m, 'New section')).toBeVisible()
  await chat(m, 'New section').tap()
  await create(m, 'Design', ['Mira', 'Launch team'])
  await chat(m, 'Edit section Design').tap()
  await nameInput(m).fill('An extra long section name for narrow phones')
  await panel(m).getByRole('searchbox').fill('Jun')
  await inPanel(m, 'Jun').tap()
  await shot(m, 'phone-edit')
  await inPanel(m, 'Save changes').tap()
  await expect(members(m, 'An extra long section name for narrow phones')).toHaveCount(3)
  await shot(m, 'phone')
  await m.setViewportSize({ width: 320, height: 568 })
  await chat(m, 'Manage sections').tap()
  await shot(m, 'small')
  await inPanel(m, 'Close').tap()
  await chat(m, 'Collapse An extra long section name for narrow phones').tap()
  await expect(chat(m, 'Jun')).toHaveCount(0)
  await m.reload()
  await expect(chat(m, 'Expand An extra long section name for narrow phones')).toBeVisible()
  await chat(m, 'Expand An extra long section name for narrow phones').tap()
  await chat(m, 'Jun').tap()
  await expect(m.locator('.who strong')).toHaveText('Jun')
  await phone.close()
  assert.deepEqual(errors, [])
  console.log(
    'PASS: ' +
      (wk ? 'WebKit' : 'Chrome') +
      ' sections, reorder, pin/hide, cross-tab conflicts, collapsed status and search, plain previews, mobile and offline isolation.',
  )
} finally {
  await browser?.close()
  server.closeAllConnections()
  server.close()
}
