// Big files: parts with a byte bar, a lost part, a server that is elsewhere, a
// pause, cancel, the refusals, drafts and deleting. The upload routes are a
// fake answering in the browser; files are generated and nothing leaves.
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { mkdtempSync, rmSync, truncateSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { chromium, webkit, expect } from '@playwright/test'
import { createApp } from '../../rgos/server/http.mjs'
import { createRuntime } from '../../rgos/server/runtime.mjs'

const MIB = 1024 ** 2
const directory = mkdtempSync(join(tmpdir(), 'rgos-big-upload-'))
const made = (name, size, bytes) => {
  const path = join(directory, name)
  writeFileSync(path, bytes || '')
  if (!bytes) truncateSync(path, size)
  return path
}
const content = randomBytes(28 * MIB)
const big = made('big.bin', content.length, content)
const sha = (data) => createHash('sha256').update(data).digest('hex')

// What the runtime needs of the attachment store, for files the fake finished.
const files = new Map()
const attachments = {
  init() {},
  close() {},
  drop() {},
  bind: (ids, messageId) => ids.forEach((id) => (files.get(id).messageId = messageId)),
  list: (messageId) =>
    [...files.values()].filter((f) => f.messageId === messageId).map(({ messageId: _, ...file }) => file),
  listFor: () => [],
  byMessage() {
    const all = new Map()
    for (const { messageId } of files.values()) if (messageId) all.set(messageId, this.list(messageId))
    return all
  },
}
const listeners = new Set()
const runtime = createRuntime({
  path: join(directory, 'fixture.sqlite'),
  attachments,
  availability: async () => ({ claude: { ready: true } }),
  runWithFallback: async () => ({ text: 'Got it.', provider: 'claude' }),
  onChange: () => listeners.forEach((fn) => fn()),
})
const server = createApp({
  runtime,
  attachments,
  push: { publicKey: null },
  subscribe: (fn) => (listeners.add(fn), () => listeners.delete(fn)),
  dist: process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url)),
})

// The four upload routes. `next` scripts what happens to one PUT.
const uploads = new Map()
let next = () => undefined,
  refuse
const log = []
async function fake(route) {
  const request = route.request()
  const url = new URL(request.url())
  const id = url.pathname.split('/')[3]
  const method = request.method()
  const json = (status, body) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
  expect(request.headers()['x-csrf-token'] || method === 'GET').toBeTruthy()
  if (method === 'POST') {
    if (refuse) return json(...refuse)
    const { name, size, type } = request.postDataJSON()
    const made = randomUUID()
    uploads.set(made, { name, size, type, parts: [], have: 0 })
    log.push('POST ' + name)
    return json(200, { id: made, have: 0, part: MIB })
  }
  const upload = uploads.get(id)
  if (!upload) return json(404, { message: 'Unknown upload.' })
  if (method === 'GET') {
    log.push('GET ' + upload.have)
    return json(200, { id, size: upload.size, have: upload.have })
  }
  if (method === 'DELETE') {
    log.push('DELETE')
    uploads.delete(id)
    return json(200, {})
  }
  const at = Number(url.searchParams.get('at'))
  const bytes = request.postDataBuffer() || Buffer.alloc(0)
  log.push('PUT ' + at / MIB)
  const scripted = await next(at / MIB, upload)
  if (scripted === 'drop') return route.abort('connectionreset')
  if (scripted) return json(...scripted)
  if (at !== upload.have) return json(409, { have: upload.have, message: 'Not there.' })
  if (request.headers()['x-rgos-part-sha256'] !== sha(bytes)) return json(422, { message: 'Damaged part.' })
  upload.parts.push(bytes)
  upload.have += bytes.length
  if (upload.have < upload.size) return json(200, { have: upload.have })
  upload.sha = sha(Buffer.concat(upload.parts))
  const attachment = { id: randomUUID(), name: upload.name, type: 'application/octet-stream', size: upload.size }
  files.set(attachment.id, { ...attachment })
  return json(200, { have: upload.have, attachment })
}

let browser
try {
  const { threadId } = await runtime.action({ type: 'createBot', name: 'Test', order: ['claude'] })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  browser = await (process.env.RGOS_WEBKIT === '1' ? webkit : chromium).launch({ headless: true })
  const page = await browser.newPage({ serviceWorkers: 'block' })
  page.setDefaultTimeout(8000)
  await page.route('**/*', (route) =>
    new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
  )
  await page.route('**/api/uploads**', (route) => fake(route).catch(() => {}))
  await page.route('**/api/attachments/*', (route) => {
    if (route.request().method() !== 'DELETE') return route.continue()
    const id = new URL(route.request().url()).pathname.split('/').pop()
    log.push('DELETE FILE')
    files.get(id).deleted = true
    return route.fulfill({ contentType: 'application/json', body: '{}' })
  })
  await page.goto(origin + '/n/' + threadId)
  const field = page.getByRole('textbox', { name: 'Message', exact: true })
  const send = page.getByRole('button', { name: 'Send', exact: true })
  const picker = page.locator('input[aria-label="Choose attachments"]')
  const bar = page.getByRole('progressbar', { name: 'Uploading big.bin' })
  const remove = page.getByRole('button', { name: 'Remove big.bin' })
  await expect(field).toBeVisible()
  const leaving = () =>
    page.evaluate(() => !window.dispatchEvent(new Event('beforeunload', { cancelable: true })))
  const sentFiles = () => [...files.values()].filter((f) => f.messageId).length

  // A lost part, a damaged one and a server that is elsewhere, all in one file.
  let release
  const held = new Promise((resolve) => (release = resolve))
  const seen = new Set()
  next = async (part, upload) => {
    const first = (key) => !seen.has(key) && !!seen.add(key)
    if (part === 3) await held
    if (part === 5 && first('drop')) return 'drop'
    if (part === 7 && first('hash')) return [422, { message: 'Damaged part.' }]
    if (part === 9 && first('behind')) {
      upload.parts.pop()
      upload.have -= MIB
      return [409, { have: upload.have, message: 'Not there.' }]
    }
  }
  await picker.setInputFiles(big)
  await expect(remove).toBeVisible()
  expect(await leaving()).toBe(false)
  await send.click()
  await expect(bar).toHaveAttribute('aria-valuenow', '10')
  await expect(page.getByText('10% · 3.0 of 28.0 MB')).toBeVisible()
  await expect(send).toHaveCount(0).catch(() => expect(send).toBeDisabled())
  expect(await leaving()).toBe(true)
  release()
  await expect.poll(() => sentFiles(), { timeout: 30000 }).toBe(1)
  await expect(page.getByRole('link', { name: 'Download big.bin' })).toBeVisible()
  expect(await leaving()).toBe(false)
  const [done] = uploads.values()
  expect(done.sha).toBe(sha(content))
  const puts = (part) => log.filter((line) => line === 'PUT ' + part).length
  expect([puts(5), puts(7), puts(8), puts(9)]).toEqual([2, 2, 2, 2])

  // The connection stays down: paused, then Retry asks where the server was.
  uploads.clear()
  log.length = 0
  let down = true
  next = (part) => (down && part === 2 ? 'drop' : undefined)
  await picker.setInputFiles(big)
  await send.click()
  await expect(page.getByText('Upload paused')).toBeVisible({ timeout: 25000 })
  expect(await leaving()).toBe(true)
  down = false
  const before = log.length
  await page.getByRole('button', { name: 'Retry', exact: true }).click()
  await expect.poll(() => sentFiles(), { timeout: 30000 }).toBe(2)
  expect(log.slice(before, before + 2)).toEqual(['GET ' + 2 * MIB, 'PUT 2'])

  // Cancel drops the parts and hands the message back.
  uploads.clear()
  log.length = 0
  let free
  const stuck = new Promise((resolve) => (free = resolve))
  next = async (part) => {
    if (part === 2) await stuck
  }
  await picker.setInputFiles(big)
  await send.click()
  await page.getByRole('button', { name: 'Cancel upload of big.bin' }).click()
  await expect.poll(() => log.includes('DELETE')).toBe(true)
  await expect(page.getByText('Upload cancelled.').first()).toBeVisible()
  await expect(remove).toBeVisible()
  expect(await leaving()).toBe(false)
  free()
  await remove.click()

  // Refusals, each in plain words.
  next = () => undefined
  for (const [status, message] of [
    [507, 'The server is nearly full. Delete some big files first.'],
    [413, 'That file is too big.'],
  ]) {
    refuse = [status, { message }]
    await picker.setInputFiles(big)
    await send.click()
    await expect(page.getByText(message).first()).toBeVisible()
    await remove.click()
  }
  // The X frees what an unsent file holds: one that failed part way, then one
  // that went up whole but whose message did not go.
  refuse = [503, { message: 'Unfinished uploads are holding the space. Cancel them or try again in half an hour.' }]
  await picker.setInputFiles(big)
  await send.click()
  await expect(page.getByText(refuse[1].message).first()).toBeVisible()
  await remove.click()
  refuse = undefined
  for (const whole of [false, true]) {
    uploads.clear()
    log.length = 0
    next = (part) => (!whole && part === 2 ? [413, { message: 'Too big, stop.' }] : undefined)
    if (whole)
      await page.route('**/api/action', (route) => route.fulfill({ status: 500, json: { error: 'No luck.' } }), {
        times: 1,
      })
    await picker.setInputFiles(big)
    await send.click()
    await expect(page.getByText(whole ? 'No luck.' : 'Too big, stop.').first()).toBeVisible({ timeout: 30000 })
    expect(log).not.toContain('DELETE')
    await remove.click()
    await expect.poll(() => log.includes('DELETE')).toBe(true)
  }
  next = () => undefined
  // Small and big together: one part fails, then he cancels. What the server
  // already has is not sent again.
  const posts = []
  await page.route('**/api/attachments', (route) => {
    const name = decodeURIComponent(route.request().headers()['x-rgos-name'])
    posts.push(name)
    const file = { id: randomUUID(), name, type: 'text/plain', size: 5 }
    files.set(file.id, { ...file })
    return route.fulfill({ status: 201, json: file })
  })
  const notes = ['one.txt', 'two.txt'].map((name) => made(name, 5, Buffer.from('notes')))
  const had = sentFiles()
  uploads.clear()
  let failing = 'refused',
    open
  const hung = new Promise((resolve) => (open = resolve))
  next = async (part) => {
    if (part !== 2) return
    if (failing === 'refused') return [413, { message: 'Too big, stop.' }]
    if (failing === 'cancelled') await hung
  }
  await picker.setInputFiles([notes[0], big, notes[1]])
  await send.click()
  await expect(page.getByText('Too big, stop.').first()).toBeVisible()
  await expect(remove).toBeVisible()
  failing = 'cancelled'
  await send.click()
  await page.getByRole('button', { name: 'Cancel upload of big.bin' }).click()
  await expect(page.getByText('Upload cancelled.').first()).toBeVisible()
  await expect(remove).toBeVisible()
  open()
  failing = ''
  await send.click()
  await expect.poll(() => sentFiles(), { timeout: 30000 }).toBe(had + 3)
  expect(posts.sort()).toEqual(['one.txt', 'two.txt'])

  await picker.setInputFiles(made('over.bin', 4 * 1024 * MIB + 1))
  await expect(page.getByText('Choose files up to 4 GB each.')).toBeVisible()
  await picker.setInputFiles(['a', 'b', 'c'].map((name) => made(name + '.bin', 3 * 1024 * MIB)))
  await expect(page.getByText('Choose files totaling up to 8 GB a message.')).toBeVisible()

  // A big file is not saved with a draft, and the restored draft says so.
  await field.fill('look at this')
  await picker.setInputFiles(made('huge.bin', 101 * MIB))
  await expect(page.getByText('Draft saved on this device')).toBeVisible()
  await page.reload()
  await expect(field).toHaveValue('look at this')
  await expect(page.getByText('Choose huge.bin (101.0 MB) again.')).toBeVisible()
  await expect(send).toBeDisabled()
  await page.getByRole('button', { name: 'Send without it' }).click()
  await expect(send).toBeEnabled()
  await field.fill('')

  // A sent file over 100 MB: not in backups, deleted after one confirm.
  await picker.setInputFiles(join(directory, 'huge.bin'))
  await send.click()
  await expect.poll(() => sentFiles(), { timeout: 60000 }).toBe(had + 4)
  await page.getByRole('button', { name: 'Open huge.bin in chat files' }).click()
  const dialog = page.getByRole('dialog', { name: 'Chat files' })
  await expect(dialog.getByText('Not in backups')).toBeVisible()
  await dialog.getByRole('button', { name: 'Delete huge.bin' }).click()
  expect(log).not.toContain('DELETE FILE')
  await dialog.getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(dialog.getByText('This file was deleted.')).toBeVisible()
  await expect(dialog.getByRole('link', { name: 'Download' })).toHaveCount(0)
  expect(log).toContain('DELETE FILE')
  console.log('PASS big upload in parts, lost and damaged parts, 409, pause, cancel, refusals, draft, delete')
} finally {
  await browser?.close()
  server.closeAllConnections()
  server.close()
  runtime.close()
  rmSync(directory, { recursive: true, force: true })
}
