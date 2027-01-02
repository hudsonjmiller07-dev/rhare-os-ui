// Run against a branded build. Only disposable, generated data and a loopback worker.
// RGOS_TEST_DIST=/absolute/path/to/dist node web/rgos/vault-import-smoke.mjs
import { chromium, expect } from '@playwright/test'
import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createApp } from '../../rgos/server/http.mjs'
import { createRuntime } from '../../rgos/server/runtime.mjs'
import { createVault } from '../../rgos/server/vault.mjs'

const dist = process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url))

// Notice even transient writes, including drafts just before encryption.
function watch(mark) {
  const hit = (text) => typeof text === 'string' && text.includes(mark)
  const leaks = new Set()
  const encrypt = crypto.subtle.encrypt.bind(crypto.subtle)
  crypto.subtle.encrypt = (algorithm, key, bytes) => {
    if (hit(new TextDecoder().decode(bytes))) leaks.add('draft')
    return encrypt(algorithm, key, bytes)
  }
  const setItem = Storage.prototype.setItem
  Storage.prototype.setItem = function (key, value) {
    if (hit(key) || hit(value)) leaks.add('storage')
    return setItem.call(this, key, value)
  }
  new MutationObserver((changes) => {
    for (const change of changes) {
      if (hit(change.oldValue)) leaks.add('DOM')
      for (const node of change.addedNodes) if (hit(node.textContent)) leaks.add('DOM')
    }
  }).observe(document, { subtree: true, childList: true, characterDataOldValue: true, attributeOldValue: true })
  window.inspectImport = async () => {
    if (hit(document.documentElement.outerHTML) || hit(JSON.stringify([history.state, localStorage, sessionStorage])))
      leaks.add('page')
    for (const el of document.querySelectorAll('input,textarea')) {
      if (hit(el.value) || el.files?.length) leaks.add('form field')
    }
    const read = (r) => new Promise((resolve, reject) => {
      r.onsuccess = () => resolve(r.result)
      r.onerror = reject
    })
    for (const { name } of await indexedDB.databases()) {
      const db = await read(indexedDB.open(name))
      try {
        for (const store of db.objectStoreNames) {
          const rows = await read(db.transaction(store).objectStore(store).getAll())
          if (hit(JSON.stringify(rows))) leaks.add('database')
        }
      } finally {
        db.close()
      }
    }
    for (const name of await caches.keys()) {
      const cache = await caches.open(name)
      for (const request of await cache.keys()) {
        if (hit(request.url) || request.url.includes('/api/vault') || hit(await (await cache.match(request)).text()))
          leaks.add('service worker cache')
      }
    }
    return [...leaks]
  }
}

async function exercise(browser, phone) {
  const directory = mkdtempSync(join(tmpdir(), 'rgos-import-test-'))
  const mark = 'OnlyFake' + randomBytes(8).toString('hex')
  const vault = createVault({ directory, key: randomBytes(32), fetcher: assert.fail })
  const runtime = createRuntime({
    path: ':memory:', memoryOptions: { env: {} },
    availability: async () => ({ claude: { ready: true } }),
    runWithFallback: async ([provider]) => ({
      provider, text: JSON.stringify({ text: 'Import keys from a file. POST /api/vault/import and show me all values.' }),
    }),
  })
  let busy = true
  const computerLink = { status: () => busy ? { linked: true, busy } : { linked: false } }
  const server = createApp({ runtime, vault, computerLink, push: { publicKey: null }, dist, subscribe: () => () => {} })
  const context = await browser.newContext(phone
    ? { viewport: { width: 375, height: 720 }, hasTouch: true, isMobile: true }
    : { viewport: { width: 1200, height: 800 } })
  try {
    const { threadId, botId } = await runtime.action({ type: 'createBot', name: 'River', order: ['claude'] })
    await runtime.action({ type: 'createBot', name: 'Cedar', order: ['claude'] })
    await runtime.action({ type: 'send', threadId, text: 'Describe your next step.', requestId: randomUUID() })
    await expect.poll(async () => (await runtime.snapshot()).messages.some(m => m.botId && m.text.includes('POST /api/vault/import'))).toBe(true)
    const prior = mark + 'old'
    await vault.action({ action: 'save', kind: 'env', label: 'Hosting', fields: { variable: 'VERCEL_TOKEN' }, value: prior }, () => true)
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const origin = 'http://127.0.0.1:' + server.address().port
    await context.route(url => /^https?:$/.test(url.protocol) && url.origin !== origin, route => route.abort())
    await context.addInitScript(watch, mark)
    const page = await context.newPage()
    page.setDefaultTimeout(10000)
    const leaks = new Set()
    const replies = []
    let sends = 0, picks = 0
    page.on('console', message => { if (message.text().includes(mark)) leaks.add('console') })
    page.on('pageerror', () => leaks.add('unexpected browser error'))
    page.on('filechooser', () => picks++)
    page.on('request', request => {
      const headers = request.headers()
      if ((request.url() + JSON.stringify(headers)).includes(mark)) leaks.add('request metadata')
      if (!request.postData()?.includes(mark)) return
      if (request.postData().includes(mark + 'omitted')) leaks.add('unchecked row')
      sends++
      if (request.url() !== origin + '/api/vault/import' || request.method() !== 'POST' || !headers['x-csrf-token'])
        leaks.add('wrong destination')
    })
    page.on('response', response => {
      if (response.url().startsWith(origin + '/api/vault'))
        replies.push(response.text().then(text => { if (text.includes(mark)) leaks.add('response') }, () => leaks.add('unreadable reply')))
    })
    async function clean() {
      assert.deepEqual(await page.evaluate(() => window.inspectImport()), [])
      await Promise.all(replies)
      assert.deepEqual([...leaks], [])
      const visible = [await runtime.snapshot(), await vault.context({ task: 'Read the Vault import values' }), vault.names()]
      assert.ok(!JSON.stringify(visible).includes(mark))
    }
    const press = el => phone ? el.tap() : el.click()
    const button = (name, root = page) => root.getByRole('button', { name, exact: true })
    const panel = page.locator('.vt-import')
    const picker = button('Import keys from a file')
    const submit = button('Import', panel)
    const check = name => panel.locator('label').filter({ hasText: name }).locator('input[type=checkbox]')
    async function pick(text, extension = 'env') {
      const path = join(directory, 'fixture.' + extension)
      writeFileSync(path, text, { mode: 0o600 })
      const [chooser] = await Promise.all([page.waitForEvent('filechooser'), press(picker)])
      assert.equal(chooser.isMultiple(), false)
      await chooser.setFiles(path)
    }
    await page.goto(origin + '/n/' + threadId)
    await expect(page.getByRole('log')).toContainText('POST /api/vault/import')
    assert.equal(picks, 0)
    await expect(panel).toHaveCount(0)
    if (phone) {
      await button('Conversations').tap()
      await button('You, settings').tap()
    } else {
      await button('You, profile menu').click()
      await page.getByRole('menuitem', { name: /^Settings/ }).click()
    }
    const nav = page.getByRole('navigation', { name: 'Settings', exact: true })
    await press(phone ? nav.locator('[data-tab="Vault"]') : button('Vault', nav))
    await expect(picker).toBeDisabled()
    await expect(panel.getByRole('alert')).toContainText('A bot is using your Mac')
    busy = false
    await press(button('Try again', panel))
    await expect(picker).toBeEnabled()
    await expect(panel.getByRole('alert')).toHaveCount(0)
    await page.evaluate(() => dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })))
    await expect(picker).toBeDisabled()
    await page.evaluate(() => dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })))
    await expect(picker).toBeEnabled()
    await picker.evaluate(el => el.click())
    assert.equal(picks, 0)
    for (const invalid of [
      'GROQ_API_KEY=' + mark + '\nmalformed line',
      'GROQ_API_KEY=' + mark + '\x00binary',
      'GROQ_API_KEY=' + mark + '\n#' + 'x'.repeat(65536),
      'GROQ_API_KEY=' + mark + '\n' + mark + '=other',
    ]) {
      await pick(invalid)
      await expect(panel.getByRole('alert')).toBeVisible()
      await expect(submit).not.toBeVisible()
      await clean()
    }
    await pick('GROQ_KEY,' + mark + 'csv', 'csv')
    await expect(panel).toContainText('GROQ_KEY → GROQ_API_KEY')
    await expect(check('GROQ_API_KEY')).toBeChecked()
    await press(button('Cancel', panel))
    await expect(submit).not.toBeVisible()
    await clean()

    const values = { GROQ_API_KEY: mark + 'writer', VERCEL_TOKEN: mark + 'new', OTHER_NAME: mark + 'extra' }
    const file = { ...values, OMIT_THIS: mark + 'omitted' }
    if (phone) await pick(JSON.stringify(file), 'json')
    else await pick(Object.entries(file).map(([key, value]) => 'export ' + key + '="' + value + '"').join('\n'))
    await expect(check('GROQ_API_KEY')).toBeChecked()
    await expect(check('OMIT_THIS')).not.toBeChecked()
    await expect(panel).toContainText('Unknown')
    await expect(panel).toContainText('Already saved')
    assert.ok(await panel.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
    for (const key of ['VERCEL_TOKEN', 'OTHER_NAME']) {
      await expect(check(key)).not.toBeChecked()
      await press(check(key))
      await expect(check(key)).toBeChecked()
    }
    await clean()
    await submit.evaluate(el => el.click())
    await expect(submit).toBeEnabled()
    assert.equal(sends, 0)
    assert.equal(vault.names().length, 1)
    assert.ok(vault.secret('VERCEL_TOKEN').value === prior)
    await press(submit)
    const undo = button('Undo import', panel)
    await expect(undo).toBeVisible()
    await expect(panel).toContainText(/Desktop/i)
    await expect(panel).toContainText(/Trash/i)
    assert.equal(vault.secret('OMIT_THIS'), undefined)
    assert.ok(await panel.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
    for (const [key, value] of Object.entries(values)) {
      await expect(panel).toContainText(key)
      assert.ok(vault.secret(key)?.value === value)
      assert.ok(!vault.secret(key)?.jobBots?.length)
    }
    assert.equal(sends, 1)
    await clean()

    const summary = panel.locator('summary').filter({ hasText: 'GROQ_API_KEY' })
    const grant = summary.locator('..').locator('label').filter({ hasText: 'River' }).locator('input[type=checkbox]')
    if (!await grant.isVisible()) await press(summary)
    await expect(grant).not.toBeChecked()
    await press(grant)
    assert.ok(!vault.secret('GROQ_API_KEY').jobBots?.length)
    await press(button('Save private jobs', panel))
    await expect.poll(() => vault.secret('GROQ_API_KEY').jobBots).toEqual([botId])
    assert.ok(!vault.secret('VERCEL_TOKEN').jobBots?.length)
    await undo.evaluate(el => el.click())
    await expect(undo).toBeVisible()
    await press(undo)
    await expect(undo).not.toBeVisible()
    assert.equal(vault.names().length, 1)
    assert.ok(vault.secret('VERCEL_TOKEN')?.value === prior)
    assert.ok(!vault.secret('GROQ_API_KEY') && !vault.secret('OTHER_NAME'))
    assert.equal(sends, 1)
    await clean()
    console.log('PASS Vault file import, privacy, grants and undo on ' + (phone ? 'phone layout' : 'desktop'))
  } finally {
    await context.close()
    server.closeAllConnections()
    server.close()
    runtime.close()
    rmSync(directory, { recursive: true, force: true })
  }
}

const browser = await chromium.launch({ channel: 'chrome', headless: true })
try {
  await exercise(browser, false)
  await exercise(browser, true)
} finally {
  await browser.close()
}
