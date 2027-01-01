// Disposable worker, simulated providers and two real tabs. No owner data.
import { chromium, expect, webkit } from '@playwright/test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createApp } from '../../rgos/server/http.mjs'
import { createRuntime } from '../../rgos/server/runtime.mjs'
import { createAttachments } from '../../rgos/server/attachments.mjs'
import { PROVIDERS } from '../../rgos/server/providers.mjs'

const directory = mkdtempSync(join(tmpdir(), 'rgos-drafts-'))
const listeners = new Set()
const storage = { status: () => ({ state: 'ok', freeBytes: 10 * 1024 ** 3 }) }
const attachments = createAttachments({ directory, storage })
const runtime = createRuntime({
  path: join(directory, 'fixture.sqlite'),
  attachments,
  memoryOptions: { env: {} },
  availability: async () => Object.fromEntries(PROVIDERS.map((id) => [id, { ready: true }])),
  runWithFallback: async ([provider]) => ({
    provider,
    text: 'Fixture answer via ' + provider + '.',
    attempts: [],
  }),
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
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
const wk = process.env.RGOS_WEBKIT === '1'
let browser
try {
  const alice = await runtime.action({ type: 'createBot', name: 'Alice', order: PROVIDERS })
  const bob = await runtime.action({ type: 'createBot', name: 'Bob', order: PROVIDERS })
  const team = await runtime.action({
    type: 'createGroup',
    title: 'Launch notes',
    botIds: [alice.botId, bob.botId],
  })
  const url = origin + '/n/' + team.threadId
  await runtime.action({
    type: 'send',
    threadId: team.threadId,
    text: 'How did the shoot go?',
    requestId: 'fixture-1',
  })
  await expect.poll(async () => (await runtime.snapshot()).runs[0]?.status).toBe('done')
  const answer = (await runtime.snapshot()).messages[1]
  browser = await (wk ? webkit.launch() : chromium.launch({ headless: true }))
  const context = await browser.newContext({
    serviceWorkers: 'block',
    viewport: { width: 375, height: 760 },
    hasTouch: true,
    isMobile: true,
  })
  context.setDefaultTimeout(7500)
  await context.route('**/*', (r) =>
    new URL(r.request().url()).origin === origin ? r.continue() : r.abort(),
  )
  const errors = [],
    sends = [],
    checks = []
  let uploads = 0
  context.on('weberror', (err) => errors.push(err.error().message))
  context.on('request', (req) => {
    if (req.method() !== 'POST') return
    const path = new URL(req.url()).pathname
    if (path === '/api/draft-recovery') checks.push(req.postDataJSON())
    if (path === '/api/action') sends.push(req.postDataJSON())
    if (path === '/api/attachments') uploads++
  })
  const page = await context.newPage()
  const button = (name, root = page) => root.getByRole('button', { name, exact: true })
  const menu = (name) => page.getByRole('menuitem', { name, exact: true })
  const fieldOn = (p) => p.getByRole('textbox', { name: 'Message', exact: true })
  const field = fieldOn(page)
  // Fast saves keep the last status on screen. Wait for the current write as well.
  const saved = (p = page) =>
    expect(p.locator('.dr-saved[aria-busy="false"]')).toHaveText('Draft saved on this device')
  const toggle = page.getByRole('switch', { name: 'Keep drafts on this device' })
  const chip = (p = page) => p.locator('.dr-open')
  const choice = () => page.evaluate(() => localStorage.getItem('rgos.keep-drafts.v1'))
  const settings = async () => {
    await button('Chat tools').click()
    await menu('Settings').click()
    await expect(toggle).toBeVisible()
  }
  const capture = async (name) => {
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
    if (process.env.RGOS_SCREENSHOTS)
      await page.screenshot({
        animations: 'disabled',
        path: join(process.env.RGOS_SCREENSHOTS, 'draft-' + name + '.png'),
      })
  }
  const inventory = () =>
    page.evaluate(async () => {
      const open = indexedDB.open('rgos.drafts.v1')
      const db = await new Promise((resolve, reject) => {
        open.onsuccess = () => resolve(open.result)
        open.onerror = reject
      })
      const tx = db.transaction(['drafts', 'files'])
      const [rows, files] = await Promise.all(
        ['drafts', 'files'].map(
          (name) =>
            new Promise((resolve, reject) => {
              const request = tx.objectStore(name).getAll()
              request.onsuccess = () => resolve(request.result)
              request.onerror = reject
            }),
        ),
      )
      db.close()
      const records = [...rows, ...files]
      return {
        count: rows.length,
        parts: files.length,
        ivs: records.map((r) => [...r.iv].join(',')),
        raw:
          JSON.stringify([localStorage, records]) +
          records.map((r) => new TextDecoder().decode(r.data)).join(''),
      }
    })
  const count = async (rows, parts = 0) =>
    expect
      .poll(async () => {
        const result = await inventory()
        return [result.count, result.parts]
      })
      .toEqual([rows, parts])
  // Nothing is switched on. Typed text is back after a reload, and putting
  // it back must not take focus or open a phone keyboard.
  await page.goto(url)
  assert.equal(await choice(), null)
  const first = 'Typed before leaving'
  await field.fill(first)
  await saved()
  await page.reload()
  await expect(field).toHaveValue(first)
  await expect(field).not.toBeFocused()
  await expect(chip()).toHaveCount(0)
  assert.equal(await choice(), null)
  assert.deepEqual(checks, [{ action: 'unlock' }, { action: 'unlock' }])
  await settings()
  await expect(toggle).toBeChecked()
  await expect(page.getByText('1 of 40 drafts')).toBeVisible()
  await expect(page.getByRole('dialog')).not.toContainText(/switch on|turn on|enable/i)
  await capture('settings')
  await page.keyboard.press('Escape')
  // A reload right after emptying the box comes before the slow browser store
  // has erased the copy. The old text must not be back. What was typed since stays.
  const keeper = await context.newPage()
  await keeper.route('**/blank', (r) => r.fulfill({ contentType: 'text/html', body: '<title>Blank</title>' }))
  await keeper.goto(origin + '/blank')
  const busy = () =>
    keeper.evaluate(async () => {
      const open = indexedDB.open('rgos.drafts.v1')
      await new Promise((resolve) => (open.onsuccess = resolve))
      const tx = open.result.transaction(['drafts', 'files'], 'readwrite')
      let on = true
      await new Promise((resolve) => {
        const turn = () => {
          resolve()
          if (on) tx.objectStore('drafts').count().onsuccess = turn
        }
        tx.objectStore('drafts').count().onsuccess = turn
      })
      window.free = () =>
        new Promise((resolve) => {
          tx.oncomplete = () => resolve(open.result.close())
          on = false
        })
    })
  const free = () => keeper.evaluate(() => window.free())
  const marks = () =>
    page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith('rgos.draft-emptied')).length)
  await busy()
  await field.fill('')
  await page.reload()
  await expect(field).toBeVisible()
  await free()
  await count(0)
  await page.waitForTimeout(400)
  await expect(field).toHaveValue('')
  await expect(chip()).toHaveCount(0)
  assert.equal(await marks(), 0)
  await field.fill(first)
  await saved()
  await busy()
  await field.fill('')
  const since = 'Typed after emptying'
  await field.fill(since)
  await free()
  await saved()
  assert.equal(await marks(), 0)
  await page.reload()
  await expect(field).toHaveValue(since)
  await keeper.close()
  await field.fill('')
  await count(0)
  await expect.poll(marks).toBe(0)
  checks.length = 0
  await button('Message actions', page.getByRole('article').nth(1)).press('Enter')
  await menu('Reply').click()
  await button('Reply to').click()
  await menu('Bob').click()
  await button('Model for this message').click()
  await menu('Gemini').click()
  const note = 'Private timeline • 13'
  const file = {
    name: 'unreleased-takes.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('Private scene markers | blue, gold, rose'),
  }
  await page.locator('input[aria-label="Choose attachments"]').setInputFiles(file)
  await saved()
  const original = await inventory()
  await context.setOffline(true)
  await field.fill(note)
  await saved()
  const stored = await inventory()
  assert.equal(stored.count, 1)
  assert.equal(stored.parts, 1)
  assert.notEqual(stored.ivs[0], original.ivs[0])
  assert.equal(stored.ivs[1], original.ivs[1])
  assert.notEqual(stored.ivs[0], stored.ivs[1])
  for (const value of [note, file.name, file.buffer.toString()]) assert(!stored.raw.includes(value))
  assert.equal(uploads, 0)
  assert.deepEqual(checks, [])
  await context.setOffline(false)
  await page.reload()
  await expect(field).toHaveValue(note)
  await expect(page.getByRole('group', { name: 'Reply reference' })).toContainText(answer.text)
  await expect(page.getByText(file.name, { exact: true })).toBeVisible()
  await saved()
  await expect(chip()).toHaveCount(0)
  await capture('restored')
  assert.equal(sends.length + uploads, 0)
  await button('Send').click()
  await expect(field).toHaveValue('')
  await count(0)
  // A message that was sent stays sent. It is not in the composer again.
  await page.reload()
  await expect(page.getByRole('article').filter({ hasText: note })).toHaveCount(1)
  await expect(field).toHaveValue('')
  await expect(page.locator('.dr-strip')).toHaveCount(0)
  assert.equal(uploads, 1)
  assert.equal(sends.length, 1)
  assert.equal(sends[0].replyTo, answer.id)
  assert.equal(sends[0].botId, bob.botId)
  assert.equal(sends[0].model, 'gemini')
  const contents = await fetch(origin + '/api/attachments/' + sends[0].attachmentIds[0] + '?download=1')
  assert.equal(contents.status, 200)
  assert.deepEqual(Buffer.from(await contents.arrayBuffer()), file.buffer)
  // Cold launch with a slow key request. Keyboard submission must stay
  // blocked while typing works. Unlocking must never send the text for us.
  const gate = Promise.withResolvers()
  await page.route('**/api/draft-recovery', (r) => gate.promise.then(() => r.continue()), { times: 1 })
  const lost = 'Confirmation lost in transit'
  try {
    await page.reload()
    await field.fill('Confirmation lost')
    await expect(page.getByText('Opening drafts…')).toBeVisible()
    await expect(button('Send')).toBeDisabled()
    await field.press('Control+Enter')
    await field.pressSequentially(' in transit')
    await expect(field).toHaveValue(lost)
    await expect(page.locator('.compose-error')).toHaveCount(0)
    assert.equal(sends.length, 1)
  } finally {
    gate.resolve()
  }
  await saved()
  await expect(button('Send')).toBeEnabled()
  await expect(field).toHaveValue(lost)
  await expect(page.locator('.compose-error')).toHaveCount(0)
  assert.equal(sends.length, 1)
  await page.route(
    '**/api/action',
    async (r) => {
      const res = await r.fetch()
      assert(res.ok())
      await r.abort()
    },
    { times: 1 },
  )
  await button('Send').click()
  await expect(page.locator('.compose-error')).toBeVisible()
  await saved()
  // The worker has the message. The receipt check keeps it out of the composer.
  await page.reload()
  await expect(page.getByText('Already sent. Check this chat for the original message.')).toBeVisible()
  await expect(field).toHaveValue('')
  await count(0)
  assert.equal((await runtime.snapshot()).messages.filter((m) => m.text === lost).length, 1)
  assert.equal(sends.length, 2)
  const retry = 'Did not reach the Mac'
  await field.fill(retry)
  await page.route('**/api/action', (r) => r.abort(), { times: 1 })
  await button('Send').click()
  await expect(page.locator('.compose-error')).toBeVisible()
  await saved()
  await page.reload()
  await expect(field).toHaveValue(retry)
  assert.equal(sends.length, 3)
  await button('Send').click()
  await expect(field).toHaveValue('')
  await count(0)
  assert.equal(sends.length, 4)
  assert.deepEqual(sends[2], sends[3])
  assert.deepEqual(
    checks.filter((r) => r.action === 'check'),
    [1, 2].map((i) => ({ action: 'check', threadId: team.threadId, requestId: sends[i].requestId })),
  )
  await page.reload()
  await expect(field).toHaveValue('')
  // A copy that another open tab is editing is offered, never taken.
  // A confirmation is bound to one revision, not every future edit of a row.
  const other = await context.newPage()
  await field.fill('Version one')
  await saved()
  await other.goto(url)
  await expect(chip(other)).toHaveText('Saved draft')
  await expect(fieldOn(other)).toHaveValue('')
  await button('Saved draft', other).click()
  await button('Discard saved copy', other).click()
  await expect(button('Discard draft', other)).toBeVisible()
  await field.fill('Version two')
  await saved()
  await expect(button('Discard draft', other)).toHaveCount(0)
  await button('Restore', other).click()
  await expect(fieldOn(other)).toHaveValue('Version two')
  await field.fill('An independent change')
  await saved()
  await count(2)
  await expect(button('Saved draft')).toBeVisible()
  await button('Send').click()
  await expect(field).toHaveValue('')
  await count(1)
  await expect(fieldOn(other)).toHaveValue('Version two')
  // Two saved copies are a choice for the owner. Neither is picked for them.
  await field.fill('A second copy')
  await saved()
  await count(2)
  await other.close()
  await page.reload()
  await expect(chip()).toHaveText('2 saved drafts')
  await expect(field).toHaveValue('')
  await chip().click()
  await expect(page.getByText('Text only', { exact: true })).toHaveCount(2)
  await capture('library')
  await button('Discard saved copy').first().click()
  await button('Keep').click()
  await count(2)
  await button('Discard saved copy').first().click()
  await button('Discard draft').click()
  await count(1)
  await expect(chip()).toHaveText('Saved draft')
  await expect(field).toHaveValue('')
  await chip().click()
  await button('Restore').click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(field).toHaveValue('Version two')
  await expect(field).toBeFocused()
  await expect(button('Draft restored. Review before sending.')).toBeVisible()
  await field.fill('')
  await count(0)
  await page.reload()
  // A restored draft keeps its original routing, even if a bot's allowed
  // providers have changed. Sending must wait for an explicit replacement.
  await button('Reply to').click()
  await menu('Bob').click()
  await button('Model for this message').click()
  await menu('Gemini').click()
  await field.fill('Wait for a model selection')
  await saved()
  await runtime.action({ type: 'updateBot', botId: bob.botId, name: 'Bob', order: ['claude'] })
  await page.reload()
  await expect(field).toHaveValue('Wait for a model selection')
  await expect(button('Send')).toBeDisabled()
  await expect(page.getByText(/model is no longer allowed/)).toBeVisible()
  await button('Model for this message').click()
  await menu('Claude').click()
  await expect(button('Send')).toBeEnabled()
  await field.fill('')
  await count(0)
  await page.reload()
  // Leaving the chat while a copy is being decrypted must not consume it or
  // put its text in another chat. Coming back finds it in the composer.
  await field.fill('Read this after navigation')
  await saved()
  await page.addInitScript(() => {
    if (sessionStorage.getItem('test.slow-read') !== '1') return
    sessionStorage.removeItem('test.slow-read')
    const subtle = crypto.subtle
    const decrypt = subtle.decrypt.bind(subtle)
    subtle.decrypt = async (...args) => {
      subtle.decrypt = decrypt
      await new Promise((resolve) => {
        window.resumeTestRead = resolve
      })
      return decrypt(...args)
    }
  })
  await page.evaluate(() => sessionStorage.setItem('test.slow-read', '1'))
  await page.reload()
  await page.waitForFunction(() => !!window.resumeTestRead)
  await expect(page.getByText('Opening draft…')).toBeVisible()
  await expect(field).toHaveValue('')
  await button('Conversations').click()
  await button('Alice', page.locator('.roster')).click()
  await expect(page).toHaveURL(origin + '/n/' + alice.threadId)
  await page.evaluate(() => window.resumeTestRead())
  await expect(field).toHaveValue('')
  await count(1)
  await button('Conversations').click()
  await button('Launch notes', page.locator('.roster')).click()
  await expect(page).toHaveURL(url)
  await expect(field).toHaveValue('Read this after navigation')
  // Leaving and returning in the same window keeps the text as well.
  await button('Conversations').click()
  await button('Alice', page.locator('.roster')).click()
  await expect(field).toHaveValue('')
  await button('Conversations').click()
  await button('Launch notes', page.locator('.roster')).click()
  await expect(field).toHaveValue('Read this after navigation')
  await field.fill('')
  await count(0)
  await page.reload()
  // An incomplete record must never be presented as valid content.
  await field.fill('Damaged copy')
  await saved()
  await page.evaluate(async () => {
    const open = indexedDB.open('rgos.drafts.v1')
    const db = await new Promise((resolve, reject) => {
      open.onsuccess = () => resolve(open.result)
      open.onerror = reject
    })
    const tx = db.transaction(['drafts'], 'readwrite')
    const drafts = tx.objectStore('drafts')
    const any = drafts.openCursor()
    any.onsuccess = () => {
      const cursor = any.result
      cursor.update({ ...cursor.value, data: new ArrayBuffer(0) })
    }
    await new Promise((resolve, reject) => {
      tx.oncomplete = resolve
      tx.onabort = reject
    })
    db.close()
  })
  await page.reload()
  await expect(chip()).toHaveText('Saved draft')
  await expect(field).toHaveValue('')
  await chip().click()
  await button('Restore').click()
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText('damaged')
  await button('Discard saved copy').click()
  await button('Discard draft').click()
  await count(0)
  await expect(field).toHaveValue('')
  await field.fill('Open composer remains')
  await saved()
  await settings()
  await toggle.click()
  await button('Turn off and erase').click()
  await expect(toggle).not.toBeChecked()
  await count(0)
  await page.keyboard.press('Escape')
  await expect(field).toHaveValue('Open composer remains')
  // Opting out is remembered and stores nothing. Opting back in needs no reload.
  await field.fill('Typed after opting out')
  await expect(page.locator('.dr-strip')).toHaveCount(0)
  await page.reload()
  await expect(field).toHaveValue('')
  assert.equal(await choice(), 'off')
  await count(0)
  await settings()
  await expect(toggle).not.toBeChecked()
  await toggle.click()
  await expect(page.getByText('0 of 40 drafts')).toBeVisible()
  await page.keyboard.press('Escape')
  await field.fill('Kept again')
  await saved()
  await page.reload()
  await expect(field).toHaveValue('Kept again')
  assert(!(await inventory()).raw.includes('Kept again'))
  assert.deepEqual(errors, [])
  console.log(
    'PASS (' +
      (wk ? 'WebKit' : 'Chrome') +
      '): on by default, text back after reload without focus, offline drafts, encrypted attachment round trip, reply routing, typing during unlock, sent message stays sent, lost send receipts, safe retry, copy held by another tab, two copies not picked, changed permissions, navigation, damaged copy, discard, opt-out and opt-in.',
  )
} finally {
  await browser?.close()
  server.closeAllConnections()
  server.close()
  runtime.close()
  attachments.close()
  rmSync(directory, { recursive: true, force: true })
}
