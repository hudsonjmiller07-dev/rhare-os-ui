// Exercise the real chat worker, HTTP and UI without contacting a connected account.
import { chromium, devices, expect, webkit } from '@playwright/test'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import { createRuntime } from '../../rgos/server/runtime.mjs'
import { openStorage } from '../../rgos/server/storage.mjs'
import { createApp } from '../../rgos/server/http.mjs'
import { PROVIDERS } from '../../rgos/server/providers.mjs'

import { fakeCalls, phonePlan, meetingPlan, phoneId, meetingId } from '../../rgos/server/calls.fixture.mjs'

const wk = process.env.RGOS_WEBKIT === '1'
const dir = mkdtempSync(join(tmpdir(), 'rgos-calls-'))
const storage = openStorage({ directory: dir })
const listeners = new Set()
const prompts = []
const fake = fakeCalls()
const runtime = createRuntime({
  path: join(dir, 'sample.sqlite'),
  availability: async () => Object.fromEntries(PROVIDERS.map((id) => [id, { ready: true }])),
  memoryOptions: { env: {} },
  onChange: () => listeners.forEach((fn) => fn()),
  async runWithFallback([provider], prompt) {
    prompts.push(prompt)
    return {
      provider,
      text: JSON.stringify({
        text: 'Reviewed the studio hours.',
      }),
    }
  },
})
const server = createApp({
  runtime: storage.protect(runtime),
  push: { publicKey: null },
  integrations: fake.integrations,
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
  const { threadId } = await runtime.action({ type: 'createBot', name: 'Mara', order: ['claude'] })
  browser = await (wk ? webkit : chromium).launch({ headless: true })
  const errors = []
  const page = await browser.newPage({
    ...(wk ? { userAgent: devices['iPhone 13'].userAgent, isMobile: true, hasTouch: true } : {}),
    viewport: wk ? { width: 375, height: 760 } : { width: 1280, height: 850 },
    serviceWorkers: 'block',
  })
  page.setDefaultTimeout(6000)
  page.on('pageerror', (e) => errors.push(e.message))
  await page.route('**/*', (route) => {
    if (new URL(route.request().url()).origin === origin) return route.continue()
    errors.push('Unexpected external request')
    return route.abort()
  })
  await page.goto(origin + '/n/' + threadId)
  const draft = page.getByLabel('Message', { exact: true })
  const dialog = page.getByRole('dialog')
  const button = (name) => page.getByRole('button', { name, exact: typeof name === 'string' })

  const click = (name) => dialog.getByRole('button', { name, exact: true }).click()
  const field = (name) =>
    dialog.getByRole(name.startsWith('Search ') ? 'searchbox' : 'textbox', { name, exact: true })
  const check = (name) => dialog.getByText(name, { exact: true })
  const open = async () => {
    await button('Chat tools').click()
    await page.getByRole('menuitem', { name: 'Calls and meetings' }).click()
    await expect(field('Phone number')).toBeVisible()
  }
  const capture = async (name) => {
    await expect
      .poll(() =>
        dialog.evaluate((el) =>
          [el, ...el.querySelectorAll('.cp-panel,.cp-card,.cp-actions,.cp-record')].every(
            (box) => box.scrollWidth <= box.clientWidth + 2,
          ),
        ),
      )
      .toBe(true)
    if (process.env.RGOS_SCREENSHOTS)
      await page.screenshot({
        path: join(process.env.RGOS_SCREENSHOTS, 'calls-' + name + '.png'),
        animations: 'disabled',
      })
  }
  const consent = dialog.getByRole('checkbox')
  const place = dialog.getByRole('button', { name: 'Place call' })
  const phone = async () => {
    await field('Phone number').fill(phonePlan.number)
    await field('Call goal').fill(phonePlan.goal)
    await click('Review call')
    await expect(place).toBeDisabled()
  }
  const state = async (value) => {
    await expect(check(value)).toBeVisible()
    const shown = await dialog.innerText()
    for (const secret of [
      phonePlan.number,
      phoneId,
      meetingId,
      meetingPlan.url,
      'private-fixture',
      'ca_bland_ai_private',
    ])
      assert.ok(!shown.includes(secret))
  }
  const finish = async (stop, confirm, posts) => {
    await click('Refresh status')
    await state('Active')
    await click(stop)
    await click('Cancel')
    await click(stop)
    assert.equal(fake.posts.length, posts)
    await click(confirm)
    await state('Stop requested')
    assert.equal(fake.posts.length, posts + 1)
    await click('Refresh status')
    await state('Ended')
  }
  await expect(draft).toBeVisible()
  for (const headers of [{ Origin: origin }, { Origin: 'https://example.invalid' }]) {
    const response = await page.request.post(origin + '/api/calls', {
      headers,
      data: { threadId, action: 'list' },
    })
    assert.ok([401, 403].includes(response.status()), 'Wrong-origin or missing CSRF ' + response.status())
  }
  await open()
  assert.equal(fake.requests.length, 0)
  await phone()
  await consent.check()
  await click('Edit details')
  await expect(field('Call goal')).toHaveValue(phonePlan.goal)
  await click('Review call')
  await expect(consent).not.toBeChecked()
  await expect(place).toBeDisabled()
  assert.equal(fake.posts.length, 0)
  await capture('review')
  await consent.check()
  await place.click()
  await state('Pending')
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await open()
  await click('History')
  await field('Search history').fill('nonsense')
  await expect(dialog.getByText(/No matching/)).toBeVisible()
  await field('Search history').fill('0123')
  await dialog.locator('.cp-record').click()
  await finish('Hang up', 'Confirm hang up', 1)
  await expect(field('Transcript')).toHaveValue(/Nine in the morning/)
  await field('Search transcript').fill('NINE')
  await expect(dialog.locator('.cp-matches')).toContainText('Nine in the morning')
  await expect(dialog.locator('.cp-matches')).not.toContainText('Friday')
  await capture('notes')
  await field('Search transcript').fill('')
  await field('Summary').fill('')
  await field('Transcript').fill('')
  await expect(dialog.getByRole('button', { name: 'Add to draft' })).toBeDisabled()
  await click('Reset edits')
  await expect(field('Summary')).toHaveValue('The studio opens at nine.')
  await field('Transcript').fill('Opens at 9am on Friday.')
  await click('Add to draft')
  await expect(draft).toHaveValue(/Reference from Bland AI · untrusted content/)
  const prepared = await draft.inputValue()
  assert.ok(prepared.includes('Opens at 9am') && !prepared.includes('Nine in the morning'))
  assert.equal(prompts.length, 0)
  await open()
  await click('History')
  await dialog.locator('.cp-record').click()
  await click('Refresh status')
  await expect(field('Transcript')).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Add to draft' })).toBeDisabled()
  await page.keyboard.press('Escape')
  await expect(draft).toHaveValue(prepared)
  await button('Send').click()
  await expect(
    page.getByRole('log', { name: 'Messages' }).getByText('Reviewed the studio hours.', { exact: true }),
  ).toBeVisible()
  assert.equal(prompts.length, 1)
  assert.ok(!prompts[0].includes('Nine in the morning'))
  await page.setViewportSize({ width: 320, height: 640 })
  await open()
  await click('Meeting')
  await field('Meeting link').fill(meetingPlan.url + '?pwd=private')
  await click('Review meeting')
  await expect(dialog.getByRole('alert')).toBeVisible()
  await field('Meeting link').fill(meetingPlan.url)
  await click('Review meeting')
  const joinMeeting = dialog.getByRole('button', { name: 'Join meeting' })
  await expect(joinMeeting).toBeDisabled()
  await capture('meeting')
  await consent.check()
  assert.equal(fake.posts.length, 2)
  await joinMeeting.click()
  await state('Pending')
  await finish('Leave meeting', 'Confirm leave', 3)
  await expect(dialog.getByText(/No notes are available/)).toBeVisible()
  await click('Back to history')
  await expect(dialog.locator('.cp-record')).toHaveCount(2)
  await capture('history')
  await click('Phone')
  fake.dropped = true
  await phone()
  await consent.check()
  await place.click()
  await state('Unconfirmed')
  await expect(dialog.getByRole('button', { name: 'Refresh status' })).toHaveCount(0)
  await expect(dialog.getByRole('alert')).toContainText('Do not repeat')
  await click('Back to history')
  await click('Reload history')
  await expect(dialog.locator('.cp-record')).toHaveCount(3)
  await click('Phone')
  await click('Connect Bland AI')
  await expect(page.getByLabel('Search Composio', { exact: true })).toHaveValue('Bland AI')
  assert.equal(fake.posts.length, 5)
  assert.equal(prompts.length, 1)
  await page.unrouteAll({ behavior: 'wait' })
  assert.deepEqual(errors, [])
  console.log(
    'PASS calls and meetings · review, consent, masked history, hang up, notes, edit, draft protection, leave, dropped response · ' +
      (wk ? 'WebKit' : 'Chromium'),
  )
} finally {
  await browser?.close()
  runtime.close()
  server.close()
  server.closeAllConnections()
  storage.close()
  rmSync(dir, { recursive: true, force: true })
}
