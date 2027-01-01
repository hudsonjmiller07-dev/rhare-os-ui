import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { chromium, expect, webkit } from '@playwright/test'
import { createApp } from '../../rgos/server/http.mjs'
import { createRuntime } from '../../rgos/server/runtime.mjs'

import { createAttachments } from '../../rgos/server/attachments.mjs'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'

const directory = mkdtempSync(join(tmpdir(), 'rgos-avatar-'))
const storage = { status: () => ({ state: 'ok', freeBytes: 10 * 1024 ** 3 }) }
const attachments = createAttachments({ directory, storage })
const listeners = new Set()
const runtime = createRuntime({
  path: join(directory, 'fixture.sqlite'),
  attachments,
  availability: async () => ({}),
  runWithFallback: async () => {
    throw Error('No provider connected')
  },
  onChange: () => listeners.forEach((fn) => fn()),
})
const server = createApp({
  runtime,
  attachments,
  push: { publicKey: null },
  subscribe(fn) {
    listeners.add(fn)
    return () => listeners.delete(fn)
  },
  dist: process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url)),
})
let browser
try {
  const make = (name) => runtime.action({ type: 'createBot', name, order: ['claude'] })
  const lead = await make('Coordinator')
  await make('Creative Studio')
  await make('Content Strategist')
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  browser = await (process.env.RGOS_WEBKIT === '1' ? webkit : chromium).launch({ headless: true })
  const page = await browser.newPage({ serviceWorkers: 'block' })
  await page.route('**/*', (route) =>
    new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
  )
  await page.goto(origin + '/n/' + lead.threadId)
  const field = page.getByRole('textbox', { name: 'Message', exact: true })
  const review = page.locator('.chat-avatar')
  const ask = async (text) => {
    await field.fill(text)
    await field.press('Enter')
    await expect(review).toBeVisible()
    assert(await review.evaluate((el) => el.clientWidth >= 200 && el.scrollWidth <= el.clientWidth))
  }
  await ask('Can you change all the bot profile pictures to initials?')
  const label = page.getByLabel('Initials for Content Strategist')
  await expect(label).toHaveValue('CST')
  await label.fill('ct')
  await review.getByText('Apply all (3)').click()
  await expect(page.getByRole('log', { name: 'Messages' }).getByText('Updated 3 bot profile pictures to initials.')).toBeVisible()
  await page.setViewportSize({ width: 390, height: 800 })
  await page.reload()
  await expect(page.getByRole('log', { name: 'Messages' }).getByText('Updated 3 bot profile pictures to initials.')).toBeVisible()
  const get = async (name) => (await runtime.snapshot()).bots.find((b) => b.name === name).appearance
  assert.equal((await get('Content Strategist')).letters, 'CT')
  await ask('Set your avatar to ABC')
  await review.getByText('Cancel').click()
  await expect(page.getByRole('log', { name: 'Messages' }).getByText('No profile pictures changed.')).toBeVisible()
  assert.equal((await get('Coordinator')).letters, 'C')
  const png = fileURLToPath(new URL('./public/icon-192.png', import.meta.url))
  await page.getByLabel('Choose attachments').setInputFiles(png)
  await expect(page.getByRole('button', { name: 'Remove icon-192.png' })).toBeVisible()
  await ask('Use this as Coordinator’s profile picture')
  await expect(review.locator('.av-frame img')).toBeVisible()
  await review.getByText('Apply picture').click()
  await expect(page.getByRole('log', { name: 'Messages' }).getByText('Updated the profile picture for Coordinator.')).toBeVisible()
  assert.ok((await get('Coordinator')).photo)
  await ask('Change Creative Studio’s avatar')
  await review.locator('input[type=file]').setInputFiles(png)
  await expect(review.locator('.av-frame img')).toBeVisible()
  await review.getByText('Apply picture').click()
  await expect(page.getByRole('log', { name: 'Messages' }).getByText('Updated the profile picture for Creative Studio.')).toBeVisible()
  assert.ok((await get('Creative Studio')).photo)
  console.log('PASS chat pictures · desktop, phone, initials, edit, reload, cancel, attachment and chooser')
} finally {
  await browser?.close()
  server.closeAllConnections()
  server.close()
  runtime.close()
  rmSync(directory, { recursive: true, force: true })
}
