// Unsent messages survive a real restart of a hosted worker. A disposable
// worker process, a made-up identity proxy and installed Chrome. No owner data.
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { generateKeyPairSync, randomBytes, sign } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:https'
import { createServer as reserve } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const team = 'demo.cloudflareaccess.com'
const audience = 'a'.repeat(64)
if (process.argv[2] === '--worker') await worker()
else await test()

async function worker() {
  const { dir, port, secret, email, proxy, dist } = JSON.parse(process.env.FIXTURE)
  const { createApp } = await import('../../rgos/server/http.mjs')
  const { createAccess } = await import('../../rgos/server/access.mjs')
  const { createRuntime } = await import('../../rgos/server/runtime.mjs')
  const { createAttachments } = await import('../../rgos/server/attachments.mjs')
  const { PROVIDERS } = await import('../../rgos/server/providers.mjs')
  const listeners = new Set()
  const attachments = createAttachments({
    directory: dir,
    storage: { status: () => ({ state: 'ok', freeBytes: 10 * 1024 ** 3 }) },
  })
  const runtime = createRuntime({
    path: join(dir, 'chat.sqlite'),
    attachments,
    memoryOptions: { env: {} },
    availability: async () => Object.fromEntries(PROVIDERS.map((id) => [id, { ready: true }])),
    runWithFallback: async ([provider]) => ({ provider, text: 'Fixture answer.', attempts: [] }),
    onChange: () => listeners.forEach((fn) => fn()),
  })
  if (!(await runtime.snapshot()).bots.length)
    for (const name of ['Alice', 'Bob', 'Cara']) await runtime.action({ type: 'createBot', name, order: PROVIDERS })
  const server = createServer({ key: readFileSync(join(dir, 'key.pem')), cert: readFileSync(join(dir, 'cert.pem')) })
  const load = async () => JSON.parse(readFileSync(join(dir, 'jwks.json'), 'utf8'))
  createApp({
    server,
    origin: 'https://127.0.0.1:' + port,
    secret,
    endedLogins: join(dir, 'ended-logins.json'),
    access: proxy ? createAccess({ team, audience, email }, { path: join(dir, 'signed-out.json'), load }) : undefined,
    runtime,
    attachments,
    push: { publicKey: null },
    subscribe(fn) {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    dist,
  })
  server.listen(port, '127.0.0.1', () => console.log('ready'))
  process.once('SIGTERM', () => {
    server.close()
    server.closeAllConnections()
    runtime.close()
    attachments.close()
    process.exit(0)
  })
}

async function test() {
  const { chromium, expect } = await import('@playwright/test')
  const dir = mkdtempSync(join(tmpdir(), 'rgos-restart-'))
  const at = (name) => join(dir, name)
  const subject = ['-days', '1', '-keyout', at('key.pem'), '-out', at('cert.pem'), '-subj', '/CN=localhost']
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', ...subject], { stdio: 'ignore' })
  const signer = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const jwk = { ...signer.publicKey.export({ format: 'jwk' }), kid: 'one' }
  writeFileSync(at('jwks.json'), JSON.stringify({ keys: [jwk] }))
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url')
  function assertion(email) {
    const now = Math.floor(Date.now() / 1000)
    const claims = { iss: 'https://' + team, aud: [audience], type: 'app', email, iat: now - 10, exp: now + 36000 }
    const body = encode({ alg: 'RS256', kid: 'one' }) + '.' + encode({ ...claims, nonce: randomBytes(8).toString('hex') })
    return { 'cf-access-jwt-assertion': body + '.' + sign('RSA-SHA256', Buffer.from(body), signer.privateKey).toString('base64url') }
  }
  const probe = reserve().listen(0, '127.0.0.1')
  await once(probe, 'listening')
  const port = probe.address().port
  probe.close()
  await once(probe, 'close')
  const origin = 'https://127.0.0.1:' + port
  const owner = 'owner@example.test'
  const settings = {
    dir,
    port,
    secret: randomBytes(32).toString('hex'),
    email: owner,
    proxy: true,
    dist: process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url)),
  }
  let child, browser
  async function start(change = {}) {
    Object.assign(settings, change)
    child = spawn(process.execPath, [fileURLToPath(import.meta.url), '--worker'], {
      env: { PATH: process.env.PATH, FIXTURE: JSON.stringify(settings) },
      stdio: ['ignore', 'pipe', 'inherit'],
    })
    const result = await Promise.race([once(child.stdout, 'data'), once(child, 'exit')])
    assert.equal(String(result[0]).trim(), 'ready')
  }
  async function stop() {
    if (!child) return
    const gone = once(child, 'exit')
    child.kill('SIGTERM')
    child = undefined
    await gone
  }
  const errors = []
  const secrets = new Set()
  const leaks = []
  async function device(headers) {
    const context = await browser.newContext({
      serviceWorkers: 'block',
      ignoreHTTPSErrors: true,
      viewport: { width: 1100, height: 760 },
      ...(headers && { extraHTTPHeaders: headers }),
    })
    context.setDefaultTimeout(9000)
    context.on('weberror', (e) => errors.push(e.error().message))
    context.on('response', async (response) => {
      const path = new URL(response.url()).pathname
      if (!path.startsWith('/api/') || path === '/api/events') return
      const text = await response.text().catch(() => '')
      if (path === '/api/draft-recovery' && text.includes('"key"')) secrets.add(JSON.parse(text).key)
      else leaks.push(text)
    })
    return context
  }
  const field = (page) => page.getByRole('textbox', { name: 'Message', exact: true })
  const chat = async (page, name) => {
    await page.locator('.roster').getByRole('button', { name: new RegExp('^' + name) }).first().click()
    await expect.poll(() => page.evaluate(() => location.pathname)).toMatch(/^\/n\//)
    await page.waitForTimeout(150)
  }
  const saved = (page) =>
    expect(page.locator('.dr-saved[aria-busy="false"]')).toHaveText('Draft saved on this device')
  const calm = async (page) => {
    await expect(page.locator('.dr-strip [role=alert]')).toHaveCount(0)
    await expect(page.locator('.dr-open')).toHaveCount(0)
  }
  const rows = (page) =>
    page.evaluate(async () => {
      const open = indexedDB.open('rgos.drafts.v1')
      const db = await new Promise((resolve, reject) => {
        open.onsuccess = () => resolve(open.result)
        open.onerror = reject
      })
      const read = (name) =>
        new Promise((resolve) => {
          const all = db.transaction(name).objectStore(name).getAll()
          all.onsuccess = () => resolve(all.result)
        })
      const found = [await read('drafts'), await read('files')]
      db.close()
      return { count: found[0].length, files: found[1].length, scopes: [...new Set(found[0].map((r) => r.scope))] }
    })
  const count = (page, drafts, files = 0) =>
    expect.poll(async () => { const r = await rows(page); return [r.count, r.files] }).toEqual([drafts, files])
  // The page notices by itself. The event only spares the test a wait.
  async function reconnected(page, before) {
    await expect
      .poll(
        async () => {
          await page.evaluate(() => window.dispatchEvent(new Event('online')))
          return page.evaluate(async () => (await (await fetch('/api/state')).json()).csrf)
        },
        { timeout: 20000 },
      )
      .not.toBe(before)
    await expect(page.locator('.connection')).toHaveCount(0)
    await page.waitForTimeout(600)
  }
  const csrf = (page) => page.evaluate(async () => (await (await fetch('/api/state')).json()).csrf)
  const signOutOthers = (from) =>
    from.evaluate(async () => {
      const { csrf } = await (await fetch('/api/state')).json()
      const { sessions } = await (await fetch('/api/sessions')).json()
      const ids = sessions.filter((s) => !s.current).map((s) => s.id)
      const headers = { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf }
      const body = JSON.stringify({ confirmed: true, ids })
      const response = await fetch('/api/sessions/revoke', { method: 'POST', headers, body })
      if (!response.ok) throw Error(await response.text())
    })
  const sent = (page, text) =>
    page.evaluate(async (text) => (await (await fetch('/api/state')).json()).messages.filter((m) => m.text === text).length, text)
  const file = { name: 'take.txt', mimeType: 'text/plain', buffer: Buffer.from('Made-up scene notes') }
  const attach = (page) => page.locator('input[aria-label="Choose attachments"]').setInputFiles(file)

  try {
    browser = await chromium.launch({ channel: 'chrome', headless: true })
    await start()
    const context = await device(assertion(owner))
    const page = await context.newPage()
    await page.goto(origin)

    // An open draft, one in a closed chat and one with an attachment. The
    // second pass also changes the key, as a restored or replaced worker does.
    for (const change of [{}, { secret: randomBytes(32).toString('hex') }]) {
      const closed = 'Closed chat ' + Object.keys(change).length
      await chat(page, 'Alice')
      await field(page).fill(closed)
      await saved(page)
      await chat(page, 'Bob')
      await field(page).fill('With a file')
      if (!change.secret) await attach(page)
      await saved(page)
      await chat(page, 'Cara')
      await field(page).fill('Open draft')
      await saved(page)
      await count(page, 3, 1)
      const { scopes } = await rows(page)
      const token = await csrf(page)
      await stop()
      // Offline during the restart. Typing goes on and is saved.
      await field(page).fill('Open draft, typed offline')
      await saved(page)
      await start(change)
      await reconnected(page, token)
      await expect(field(page)).toHaveValue('Open draft, typed offline')
      await calm(page)
      await count(page, 3, 1)
      const after = await rows(page)
      assert.equal(after.scopes.length, 1)
      assert.equal(after.scopes[0] === scopes[0], !change.secret)
      await field(page).fill('Open draft, edited after')
      await saved(page)
      await calm(page)
      await page.reload()
      await expect(field(page)).toHaveValue('Open draft, edited after')
      await chat(page, 'Alice')
      await expect(field(page)).toHaveValue(closed)
      await calm(page)
      await chat(page, 'Bob')
      await expect(field(page)).toHaveValue('With a file')
      await expect(page.getByText(file.name, { exact: true })).toBeVisible()
      await calm(page)
    }
    await page.getByRole('button', { name: 'Send', exact: true }).click()
    await expect(field(page)).toHaveValue('')
    await count(page, 2)
    await expect.poll(() => sent(page, 'With a file')).toBe(1)
    const attachment = await page.evaluate(async () => {
      const { messages } = await (await fetch('/api/state')).json()
      const { id } = messages.find((m) => m.attachments?.length).attachments[0]
      return (await fetch('/api/attachments/' + id + '?download=1')).text()
    })
    assert.equal(attachment, file.buffer.toString())

    // Two tabs, each editing its own chat, through both kinds of restart.
    const other = await context.newPage()
    await other.goto(origin)
    for (const change of [{}, { secret: randomBytes(32).toString('hex') }]) {
      const n = Object.keys(change).length
      await chat(page, 'Alice')
      await field(page).fill('First tab ' + n)
      await saved(page)
      await chat(other, 'Bob')
      await field(other).fill('Second tab ' + n)
      await saved(other)
      const tokens = [await csrf(page), await csrf(other)]
      await stop()
      await start(change)
      // One tab comes back while the other has not noticed yet.
      await reconnected(page, tokens[0])
      await calm(page)
      await field(other).fill('Second tab, edited ' + n)
      await reconnected(other, tokens[1])
      for (const tab of [page, other]) await calm(tab)
      await expect(field(page)).toHaveValue('First tab ' + n)
      await expect(field(other)).toHaveValue('Second tab, edited ' + n)
      await field(page).fill('First tab, edited ' + n)
      for (const tab of [page, other]) {
        await saved(tab)
        await calm(tab)
      }
      await count(page, 3)
      assert.equal((await rows(page)).scopes.length, 1)
    }
    await other.close()
    await page.reload()
    await expect(field(page)).toHaveValue('First tab, edited 1')
    await chat(page, 'Bob')
    await expect(field(page)).toHaveValue('Second tab, edited 1')

    // The answer to a send is lost, then the worker restarts with a new key.
    const once_ = 'Only once'
    await field(page).fill(once_)
    await page.route('**/api/action', async (r) => { await r.fetch(); await r.abort() }, { times: 1 })
    await page.getByRole('button', { name: 'Send', exact: true }).click()
    await expect(page.locator('.compose-error')).toBeVisible()
    await saved(page)
    let token = await csrf(page)
    await stop()
    await start({ secret: randomBytes(32).toString('hex') })
    await reconnected(page, token)
    await expect(field(page)).toHaveValue(once_)
    await page.getByRole('button', { name: 'Send', exact: true }).click()
    await expect(field(page)).toHaveValue('')
    // The box is free before the server has the message.
    await expect.poll(() => sent(page, once_)).toBe(1)
    await count(page, 2)

    // A send still on its way when the worker goes down never runs twice either.
    const waiting = 'Sent into a restart'
    await field(page).fill(waiting)
    const arrived = Promise.withResolvers(), release = Promise.withResolvers()
    await page.route('**/api/action', async (r) => { arrived.resolve(); await release.promise; await r.continue().catch(() => {}) }, { times: 1 })
    await page.getByRole('button', { name: 'Send', exact: true }).click()
    await arrived.promise
    token = await csrf(page)
    await stop()
    await start({ secret: randomBytes(32).toString('hex') })
    await reconnected(page, token)
    release.resolve()
    await expect(page.locator('.compose-error')).toBeVisible()
    await expect(field(page)).toHaveValue(waiting)
    await page.getByRole('button', { name: 'Send', exact: true }).click()
    await expect(field(page)).toHaveValue('')
    // The box is free before the server has the message.
    await expect.poll(() => sent(page, waiting)).toBe(1)
    await count(page, 2)

    // The identity check itself is down right after a restart. The page asks
    // for a sign-in, and that alone must not erase anything.
    await stop()
    renameSync(at('jwks.json'), at('away.json'))
    await start()
    await page.reload()
    await expect(page.getByLabel('Owner key')).toBeVisible()
    await page.waitForTimeout(500)
    await count(page, 2)
    await stop()
    renameSync(at('away.json'), at('jwks.json'))
    await start()
    await page.reload()
    await chat(page, 'Alice')
    await expect(field(page)).toHaveValue('First tab, edited 1')

    // Another identity on the same browser gets neither the key nor the text.
    token = await csrf(page)
    const mine = (await rows(page)).scopes
    const known = new Set(secrets)
    await stop()
    await start({ email: 'other@example.test' })
    await context.setExtraHTTPHeaders(assertion('other@example.test'))
    const reloaded = page.waitForEvent('load')
    await page.evaluate(() => window.dispatchEvent(new Event('online')))
    await reloaded
    await expect(field(page)).toBeVisible()
    for (const name of ['Alice', 'Bob', 'Cara']) {
      await chat(page, name)
      await page.waitForTimeout(300)
      await expect(field(page)).toHaveValue('')
      await calm(page)
    }
    const theirs = [...secrets].filter((key) => !known.has(key))
    assert.equal(theirs.length, 1)
    assert.deepEqual((await rows(page)).scopes, mine)
    await stop()
    await start({ email: owner })
    const identity = assertion(owner)
    await context.setExtraHTTPHeaders(identity)
    await page.goto(origin)
    await chat(page, 'Alice')
    await expect(field(page)).toHaveValue('First tab, edited 1')

    // Signed out from another device, then this browser finds out.
    const remote = await device(assertion(owner))
    const elsewhere = await remote.newPage()
    await elsewhere.goto(origin)
    await expect(field(elsewhere)).toBeVisible()
    assert.equal((await rows(page)).count, 2)
    await signOutOthers(elsewhere)
    await expect(page.getByLabel('Owner key')).toBeVisible()
    await count(page, 0)
    // It stays signed out after a restart, and a new login finds nothing.
    await stop()
    await start()
    await page.reload()
    await page.getByLabel('Owner key').fill(settings.secret)
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    await chat(page, 'Alice')
    await expect(field(page)).toHaveValue('')

    // The ordinary sign-out in Settings clears this browser as well.
    await field(page).fill('Gone after signing out')
    await saved(page)
    // The proxy still refuses this device, but its owner came back with the
    // key. A restart asks for the key again and must keep the new draft.
    await stop()
    await start()
    await expect(page.getByLabel('Owner key')).toBeVisible({ timeout: 20000 })
    await page.waitForTimeout(500)
    await count(page, 1)
    await page.getByLabel('Owner key').fill(settings.secret)
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    await chat(page, 'Alice')
    await expect(field(page)).toHaveValue('Gone after signing out')
    await page.keyboard.press('ControlOrMeta+,')
    await page.getByRole('dialog').getByRole('button', { name: 'Account', exact: true }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Sign out', exact: true }).last().click()
    await page.getByRole('button', { name: 'Confirm sign out', exact: true }).click()
    await expect(page.getByLabel('Owner key')).toBeVisible()
    await count(page, 0)

    // Without an identity proxy the owner types the key again after a restart.
    await stop()
    await start({ proxy: false })
    const plain = await device()
    const simple = await plain.newPage()
    const login = async () => {
      await simple.getByLabel('Owner key').fill(settings.secret)
      await simple.getByRole('button', { name: 'Sign in', exact: true }).click()
    }
    await simple.goto(origin)
    await login()
    await chat(simple, 'Alice')
    await field(simple).fill('Kept behind the sign-in')
    await saved(simple)
    await stop()
    await start()
    await expect(simple.getByLabel('Owner key')).toBeVisible({ timeout: 20000 })
    await simple.waitForTimeout(500)
    await count(simple, 1)
    await login()
    await chat(simple, 'Alice')
    await expect(field(simple)).toHaveValue('Kept behind the sign-in')
    await count(simple, 1)

    // Signed out from another device while offline. The worker restarts before
    // this browser is back, and its copies are still erased.
    const second = await (await device()).newPage()
    await second.goto(origin)
    await second.getByLabel('Owner key').fill(settings.secret)
    await second.getByRole('button', { name: 'Sign in', exact: true }).click()
    await expect(field(second)).toBeVisible()
    await plain.setOffline(true)
    await signOutOthers(second)
    await stop()
    await start()
    await count(simple, 1)
    await plain.setOffline(false)
    await expect(simple.getByLabel('Owner key')).toBeVisible({ timeout: 20000 })
    await count(simple, 0)

    assert.deepEqual(errors, [])
    await stop()
    const stored = readFileSync(at('chat.sqlite'))
    for (const key of secrets) {
      assert(!leaks.some((text) => text.includes(key)), 'A draft key left its own endpoint.')
      assert(!stored.includes(key), 'A draft key was written to the chat database.')
    }
    console.log(
      'PASS (Chrome): drafts through real restarts with the same and a new key: open, closed chat, attachment, offline edits, two tabs, lost and interrupted sends run once, identity check down, another identity, remote and local sign-out, a remote sign-out seen only after a restart, owner key login.',
    )
  } finally {
    await browser?.close()
    await stop()
    rmSync(dir, { recursive: true, force: true })
  }
}
