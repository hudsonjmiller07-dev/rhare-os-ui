// In-memory transcript and one deterministic offline model reply. No provider,
// desktop account, microphone, notifications or real clipboard is used.
import { chromium, expect, webkit } from '@playwright/test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import process from 'node:process'
import { createApp } from '../../rgos/server/http.mjs'
import { createRuntime } from '../../rgos/server/runtime.mjs'
import { PROVIDERS } from '../../rgos/server/providers.mjs'

let calls = 0
const listeners = new Set()
const runtime = createRuntime({
  path: ':memory:',
  memoryOptions: { env: {} },
  availability: async () =>
    Object.fromEntries(PROVIDERS.map((id) => [id, { ready: true, reason: 'Fixture' }])),
  runWithFallback: async ([provider]) => {
    calls++
    return { provider, text: JSON.stringify({ text: 'I checked the labels.', reaction: '👀' }) }
  },
  onChange() {
    for (const callback of listeners) callback()
  },
})
const server = createApp({
  runtime,
  subscribe(listener) {
    listeners.add(listener)
    return () => listeners.delete(listener)
  },
  push: { publicKey: null },
  dist: process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url)),
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
const wk = process.env.RGOS_WEBKIT === '1'
const button = (root, name) => root.getByRole('button', { name, exact: true })
const dialog = (page) => page.getByRole('dialog', { name: 'React to message', exact: true })
const mine = (page) => page.locator('article.mine')
const theirs = (page) => page.locator('article.theirs')
const custom = (page) => dialog(page).getByRole('textbox', { name: 'Custom emoji' })
const errors = []
const actions = []
let failNext = false
let browser
async function profile(mobile) {
  const context = await browser.newContext({
    serviceWorkers: 'block',
    hasTouch: mobile,
    isMobile: mobile,
    colorScheme: mobile ? 'light' : 'dark',
    viewport: mobile ? { width: 320, height: 640 } : { width: 1280, height: 800 },
  })
  context.setDefaultTimeout(6500)
  if (mobile)
    await context.addInitScript((host) => {
      if (location.origin === host)
        localStorage.setItem('rgos.preferences.v1', JSON.stringify({ theme: 'light' }))
    }, origin)
  await context.route('**/*', (route) => {
    const req = route.request(),
      url = new URL(req.url())
    // Drafts are kept by default. Their key request carries no text or files.
    if (req.url() === origin + '/api/draft-recovery' && req.postData() === '{"action":"unlock"}')
      return route.continue()
    if (url.origin === origin) {
      if (req.method() === 'GET') return route.continue()
      if (url.pathname === '/api/action') {
        const payload = req.postDataJSON()
        // Opening a chat reports the replies it showed.
        if (payload.type === 'readReplies') return route.continue()
        if (payload.type === 'react') {
          actions.push(payload)
          if (failNext) {
            failNext = false
            return route.fulfill({ status: 409, json: { error: 'Temporary test failure.' } })
          }
          return route.continue()
        }
      }
    }
    errors.push('Unexpected network access or write')
    return route.abort()
  })
  context.on('weberror', (e) => errors.push(e.error().message))
  return context.newPage()
}
async function capture(page, label) {
  await page.evaluate(() => document.fonts.ready)
  const bad = await page
    .locator('.rp-popup,.rp-body,.rx-strip,.rx-grid,.rx-custom,.rx-list,.bubble')
    .evaluateAll((nodes) =>
      nodes
        .filter((el) => {
          const box = el.getBoundingClientRect()
          if (box.left < -1 || box.right > innerWidth + 1) return true
          // On touch the reactions have a larger invisible tap area, which counts
          // in scrollWidth. Measure the reactions themselves.
          if (el.matches('.rx-strip'))
            return [...el.querySelectorAll('*')].some((part) => {
              const own = part.getBoundingClientRect()
              return own.width > 0 && (own.left < box.left - 1 || own.right > box.right + 1)
            })
          // They may sit on the bubble's corner, partly outside it.
          const strip = el.querySelector('.rx-strip')
          if (strip) strip.style.display = 'none'
          const wide = el.scrollWidth > el.clientWidth + 1
          if (strip) strip.style.display = ''
          return wide
        })
        .map((el) => el.className),
    )
  assert.deepEqual(bad, [], label)
  if (process.env.RGOS_SCREENSHOTS)
    await page.screenshot({
      path: join(process.env.RGOS_SCREENSHOTS, 'reactions-' + label + (wk ? '-wk' : '') + '.png'),
      animations: 'disabled',
    })
}
async function picker(page, row, byKeys = false) {
  const trigger = button(row, 'Message actions')
  const react = page.getByRole('menuitem', { name: 'React', exact: true })
  if (byKeys) {
    await trigger.press('Enter')
    await react.press('Enter')
  } else {
    await trigger.press('Enter')
    await react.tap()
  }
  await expect(dialog(page)).toBeVisible()
  return dialog(page)
}
try {
  const { botId, threadId } = await runtime.action({ type: 'createBot', name: 'Lin', order: ['claude'] })
  const { runId } = await runtime.action({
    type: 'send',
    threadId,
    text: 'Check the labels.',
    requestId: randomUUID(),
  })
  await expect.poll(() => runtime.taskDetails(runId).status).toBe('done')
  const { messages } = await runtime.snapshot()
  const original = messages.find((m) => !m.botId)
  const reply = messages.find((m) => m.botId)
  assert.deepEqual(original.reactions, [{ botId, emoji: '👀' }])
  browser = wk ? await webkit.launch() : await chromium.launch({ headless: true })
  const desktop = await profile(false)
  const phone = await profile(true)
  const url = origin + '/n/' + threadId
  for (const page of [desktop, phone]) {
    await page.goto(url)
    await expect(button(mine(page), 'Add 👀 reaction')).toHaveAccessibleDescription('Lin')
  }
  await button(mine(desktop), 'Add 👀 reaction').click()
  await expect(button(mine(phone), 'Remove 👀 reaction')).toHaveAccessibleDescription('Lin, You')
  await expect(button(mine(desktop), 'Remove 👀 reaction')).toContainText('2')
  assert.deepEqual(actions[0], { type: 'react', messageId: original.id, emoji: '👀', active: true })
  const panel = await picker(desktop, mine(desktop), true)
  await expect(panel.getByRole('group', { name: 'Who reacted' })).toContainText('Lin, You')
  await capture(desktop, 'desktop')
  await desktop.keyboard.press('Escape')
  await expect(panel).toHaveCount(0)
  await expect(button(mine(desktop), 'Message actions')).toBeFocused()
  await button(mine(phone), 'Remove 👀 reaction').tap()
  await expect(button(mine(desktop), 'Add 👀 reaction')).toHaveAccessibleDescription('Lin')
  assert.deepEqual(actions[1], { ...actions[0], active: false })

  const phonePanel = await picker(phone, theirs(phone))
  for (const text of ['abc', '1', '👍🏼💡']) {
    await custom(phone).fill(text)
    await expect(button(phonePanel, 'Add')).toBeDisabled()
    await expect(phonePanel.getByRole('alert')).toHaveText('Enter one emoji.')
  }
  const complex = '👩🏽‍💻'
  await custom(phone).fill(complex)
  await capture(phone, 'picker')
  assert.equal(actions.length, 2)
  failNext = true
  await button(phonePanel, 'Add').tap()
  await expect(phonePanel.getByRole('alert')).toHaveText('Temporary test failure.')
  await expect(custom(phone)).toHaveValue(complex)
  await button(phonePanel, 'Add').tap()
  await expect(phonePanel).toHaveCount(0)
  assert.deepEqual(actions[3], { type: 'react', messageId: reply.id, emoji: complex, active: true })
  assert.deepEqual(actions[2], actions[3])
  await expect(button(theirs(desktop), 'Remove ' + complex + ' reaction')).toHaveAccessibleDescription('You')
  await phone.reload()
  await expect(button(theirs(phone), 'Remove ' + complex + ' reaction')).toBeVisible()
  await picker(phone, theirs(phone))
  await button(phonePanel, 'Add ❤️ reaction').tap()
  await expect(button(theirs(desktop), 'Remove ❤️ reaction')).toBeVisible()
  await capture(phone, 'inline')
  await picker(phone, theirs(phone))
  await custom(phone).fill(complex)
  await button(phonePanel, 'Remove').tap()
  await expect(button(theirs(desktop), 'Remove ' + complex + ' reaction')).toHaveCount(0)

  // Distinct reaction cap applies to the owner alone. Verify wrap, scrolling,
  // and recovery when the owner removes a reaction at the limit.
  for (const emoji of [...'😀😁😂😃😄😅😆😉😊😋😎😍😘😗😙😚🙂🤗🤔'])
    await runtime.action({ type: 'react', messageId: reply.id, emoji, active: true })
  await expect(theirs(phone).locator('.rx-strip button')).toHaveCount(20)
  await capture(phone, 'full')
  await picker(phone, theirs(phone))
  await expect(phonePanel.getByText(/You have 20 reactions/)).toBeVisible()
  await expect(button(phonePanel, 'Add 👍 reaction')).toBeDisabled()
  await button(phonePanel.getByRole('group', { name: 'Who reacted' }), 'Remove 🤔 reaction').tap()
  await expect(theirs(phone).locator('.rx-strip button')).toHaveCount(19)
  assert.equal(calls, 1)
  assert.equal((await runtime.snapshot()).messages.length, 2)
  assert.deepEqual(errors, [])
  console.log(
    'PASS: ' +
      (wk ? 'WebKit' : 'Chrome') +
      ' owner and bot reactions, cross-device updates, retry, custom emoji, removal and 320px layout.',
  )
} finally {
  await browser?.close()
  server.closeAllConnections()
  server.close()
  runtime.close()
}
