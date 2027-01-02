// The secure Vault box inside a chat, on a branded build, a temporary server
// and made-up secrets. No model runs and nothing leaves this computer.
//   RGOS_TEST_DIST=/path/to/branded/dist node web/rgos/vault-box-smoke.mjs
// RGOS_TEST_OUTPUT=/folder keeps pictures. RGOS_TEST_SIZE=mac|phone picks one.
import { chromium, expect as strict } from '@playwright/test'
import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { workspaceApps } from '../../rgos/server/composio-project.mjs'
import { createApp } from '../../rgos/server/http.mjs'
import { PROVIDERS } from '../../rgos/server/providers.mjs'
import { createRuntime } from '../../rgos/server/runtime.mjs'
import { openStorage } from '../../rgos/server/storage.mjs'
import { createVault } from '../../rgos/server/vault.mjs'

const expect = strict.configure({ timeout: 10000 })
const dist = process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url))
const output = process.env.RGOS_TEST_OUTPUT
if (output) mkdirSync(output, { recursive: true })
const sizes = {
  mac: { viewport: { width: 1200, height: 800 } },
  phone: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
}
process.umask(0o077)
const root = mkdtempSync(join(tmpdir(), 'rgos-vault-box-'))
const mark = 'Zq' + randomBytes(7).toString('hex')
let count = 0
const planted = []
// Every made-up secret carries the same unique mark, whatever its shape.
const secret = (before = 'plain-') => {
  const value = before + mark + 'n' + ++count
  planted.push(value)
  return value
}

async function serve(name, withVault = true) {
  const directory = join(root, name)
  mkdirSync(directory)
  const storage = openStorage({ directory })
  const vault = withVault ? createVault({ directory, key: randomBytes(32) }) : undefined
  const outside = []
  const integrations = workspaceApps({
    vault,
    env: {},
    fetcher: async (url) => {
      outside.push(String(url))
      throw Error('No outside calls in this test')
    },
  })
  const listeners = new Set()
  const replies = []
  const prompts = []
  const runtime = createRuntime({
    path: join(directory, 'chat.sqlite'),
    memoryOptions: { env: {} },
    availability: async () => Object.fromEntries(PROVIDERS.map((id) => [id, { ready: true }])),
    vaultContext: vault && integrations.context,
    containsSecret: vault?.containsSecret,
    vaultHas: vault?.has,
    appConnected: async () => false,
    onChange: () => listeners.forEach((fn) => fn()),
    runWithFallback: async ([provider], prompt) => {
      prompts.push(prompt)
      return { provider, text: JSON.stringify(replies.shift() ?? { text: 'Thanks, that worked.' }) }
    },
  })
  const server = createApp({
    runtime: storage.protect(runtime),
    vault,
    integrations,
    push: { publicKey: null },
    subscribe: (fn) => {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    dist,
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const ask = async (bot, text, reply) => {
    replies.push(reply)
    await runtime.action({ type: 'send', threadId: bot.threadId, text, requestId: randomUUID() })
    for (let i = 0; i < 400; i++) {
      if ((await runtime.snapshot()).runs.every((run) => run.status !== 'working')) return
      await new Promise((resolve) => setTimeout(resolve, 25))
    }
    assert.fail('The made-up reply never finished')
  }
  return {
    origin: 'http://127.0.0.1:' + server.address().port,
    runtime,
    vault,
    prompts,
    outside,
    ask,
    bot: (name) => runtime.action({ type: 'createBot', name, order: ['claude'] }),
    entries: () => vault.action({ action: 'list' }),
    close() {
      server.closeAllConnections()
      server.close()
      runtime.close()
      storage.close?.()
    },
  }
}

/** Watches everything one browser window sends, stores, prints and shows. */
async function open(browser, app, size, scheme) {
  const context = await browser.newContext({ ...sizes[size], colorScheme: scheme, reducedMotion: 'no-preference' })
  const sent = []
  const printed = []
  await context.addInitScript((theme) => {
    const key = 'rgos.preferences.v1'
    // The light runs also draw the message preview, which must not show a key.
    localStorage[key] ??= JSON.stringify({ theme, previewMarkdown: theme === 'light' })
    // Saved drafts are encrypted, so look at what goes in.
    window.sealed = []
    // A closing dialog leaves a moving copy behind. Its fields must be empty.
    window.leftover = []
    window.jumped = 0
    addEventListener('scroll', () => (window.jumped = Math.max(window.jumped, scrollY)))
    new MutationObserver((records) => {
      for (const { addedNodes } of records)
        for (const node of addedNodes)
          if (node instanceof Element)
            for (const el of node.matches('.sheet-exit') ? node.querySelectorAll('.vb-secret input, input[name=value]') : [])
              window.leftover.push(el.value)
    }).observe(document, { childList: true, subtree: true })
    const encrypt = crypto.subtle.encrypt.bind(crypto.subtle)
    crypto.subtle.encrypt = (algorithm, key, data) => {
      window.sealed.push(new TextDecoder().decode(data))
      return encrypt(algorithm, key, data)
    }
  }, scheme)
  context.on('request', (r) =>
    sent.push({ url: r.url(), method: r.method(), body: r.postData() ?? '', headers: JSON.stringify(r.headers()) }),
  )
  const page = await context.newPage()
  page.setDefaultTimeout(10000)
  page.on('console', (m) => printed.push(m.text()))
  page.on('pageerror', (e) => printed.push('PAGE ERROR ' + e.message))
  const box = page.locator('.vb-dialog[role="dialog"]')
  // Behind an open dialog it has no role, but its text still counts.
  const composer = page.locator('.composer textarea[aria-label="Message"]')
  const view = {
    context,
    page,
    sent,
    printed,
    box,
    composer,
    ask: page.locator('.vb-ask'),
    button: (name, within = page) => within.getByRole('button', { name, exact: true }),
    key: (within = box) => within.locator('.vb-secret input'),
    saves: () => sent.filter((r) => r.url.endsWith('/api/vault') && r.body.includes('"save"')),
    async go(thread) {
      await page.goto(app.origin + '/n/' + thread)
      await expect(composer).toBeVisible()
    },
    paste: (text) =>
      composer.evaluate((el, s) => {
        el.focus()
        const clipboardData = new DataTransfer()
        clipboardData.setData('text/plain', s)
        return !el.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData }))
      }, text),
    // A phone's keyboard shortens the page.
    async keyboard(open) {
      await page.setViewportSize({ width: 390, height: open ? 508 : 844 })
      await page.waitForTimeout(250)
    },
    /** Opens a bot's card. The form is a dialog of its own. */
    async open(card = page.locator('.vb-ask').last()) {
      await card.getByRole('button', { name: 'Open secure form' }).click()
      await expect(box).toBeVisible()
    },
    close: () => box.getByRole('button', { name: 'Close', exact: true }).click(),
    async picture(name) {
      const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
      assert.ok(wide <= 1, name + ' scrolls sideways')
      if (output)
        await page.screenshot({ path: join(output, [name, size, scheme].join('-') + '.png'), animations: 'disabled' })
    },
    /** The mark may be in a password field and in a save. Nowhere else.
     * A closed form gives a paste back to the message box, so then there too. */
    async clean(step, restored = false) {
      for (const r of sent) {
        assert.ok(!r.url.includes(mark), step + ': in an address')
        assert.ok(!r.headers.includes(mark), step + ': in a header')
        if (r.body.includes(mark))
          assert.equal(r.method + new URL(r.url).pathname, 'POST/api/vault', step + ': sent somewhere else')
      }
      assert.ok(!printed.join('\n').includes(mark), step + ': printed')
      const places = await page.evaluate(async (mark) => {
        const found = []
        const has = (name, value) => {
          if (typeof value === 'string' ? value.includes(mark) : JSON.stringify(value ?? '')?.includes(mark))
            found.push(name)
        }
        has('localStorage', { ...localStorage })
        has('sessionStorage', { ...sessionStorage })
        has('address', location.href + JSON.stringify(history.state))
        has('page', document.documentElement.outerHTML)
        has('text', document.body.innerText)
        has('title', document.title)
        for (const text of window.sealed) has('draft', text)
        for (const text of window.leftover) if (text) found.push('closing copy')
        for (const { name } of await indexedDB.databases()) {
          const db = await new Promise((done, fail) => {
            const r = indexedDB.open(name)
            r.onsuccess = () => done(r.result)
            r.onerror = fail
          })
          for (const store of db.objectStoreNames) {
            const rows = await new Promise((done, fail) => {
              const r = db.transaction(store).objectStore(store).getAll()
              r.onsuccess = () => done(r.result)
              r.onerror = fail
            })
            has('IndexedDB ' + name, rows)
          }
          db.close()
        }
        for (const name of await caches.keys()) {
          const cache = await caches.open(name)
          for (const r of await cache.keys()) {
            has('cache', r.url)
            if (/api|\/n\//.test(r.url)) has('cache', await (await cache.match(r)).clone().text())
          }
        }
        // React keeps component state on the page's own elements.
        const host = document.getElementById('root')
        // The screen as it is now, not the one drawn before it.
        const start = host[Object.keys(host).find((key) => key.startsWith('__reactContainer'))].stateNode.current
        const seen = new Set()
        const look = (value, depth) => {
          if (typeof value === 'string') return value.includes(mark)
          if (!value || typeof value !== 'object' || depth > 7 || seen.has(value)) return false
          if (value instanceof Node || value === window) return false
          seen.add(value)
          const inside = value instanceof Map ? [...value.entries()] : Object.values(value)
          return inside.some((item) => look(item, depth + 1))
        }
        const queue = [start]
        while (queue.length) {
          const fiber = queue.pop()
          let hook = fiber.memoizedState
          for (let i = 0; hook && i < 400; i++, hook = hook.next)
            if (look(hook.memoizedState ?? hook, 0)) found.push('component state')
          if (look(fiber.memoizedProps, 5)) found.push('component props')
          if (fiber.sibling) queue.push(fiber.sibling)
          if (fiber.child) queue.push(fiber.child)
        }
        return [...new Set(found)]
      }, mark)
      const shown = ['page', 'text', 'component state', 'component props']
      assert.deepEqual(places.filter((place) => !restored || !shown.includes(place)), [], step)
      const fields = await page.evaluate(
        (mark) =>
          [...document.querySelectorAll('input,textarea')]
            .filter((el) => el.value.includes(mark))
            .map((el) => el.closest('.vb-secret') ? 'secret' : el.closest('.composer') ? 'composer' : el.outerHTML.slice(0, 80)),
        mark,
      )
      assert.ok(fields.every((f) => f === 'secret' || (restored && f === 'composer')), step + ': in another field ' + fields)
      return fields.length
    },
  }
  return view
}

/** From a name in a bot's message to the Vault page, and an entry's details. */
async function vaultPage(v, app, mara, size) {
  const { page } = v
  const log = page.getByRole('log')
  const ok = () => true
  for (let i = 0; i < 22; i++)
    await app.vault.action(
      { action: 'save', kind: 'env', label: 'Fern key ' + (i + 10), fields: { variable: 'FERN_KEY_' + (i + 10) }, value: secret() }, ok)
  await app.vault.action(
    { action: 'save', kind: 'login', label: 'fern.example.com', fields: { site: 'fern.example.com', username: 'owner@example.com' }, value: secret('pw-') }, ok)
  // Only names that are really in this Vault become buttons, however they are
  // written. A bot can't make one with markup.
  await app.ask(mara, 'Is it saved?', {
    text: 'Got it, STRIPE_API_KEY is saved in your Vault. So is `STRIPE_API_KEY`, but not MADE_UP_KEY, `OTHER_KEY`, MY_STRIPE_API_KEY, [lock] FAKE_KEY or <button class="vb-name">FAKE_KEY</button>.',
  })
  const said = log.locator('.theirs').last()
  await expect(said).toContainText('MADE_UP_KEY')
  // The list is read again after a reload, so nothing old is trusted.
  await page.reload()
  const names = said.locator('.vb-name')
  await expect(names).toHaveCount(2)
  await expect(names.locator('svg.lucide-key')).toHaveCount(2)
  assert.deepEqual(await names.allTextContents(), ['STRIPE_API_KEY', 'STRIPE_API_KEY'])
  assert.deepEqual(await page.locator('.mine .vb-name').count(), 0)
  await page.waitForTimeout(400)
  await v.picture('named')
  await names.first().click()
  const dialog = page.locator('.rp-settings[role="dialog"]')
  const row = page.locator('.vt-items button').filter({ hasText: 'STRIPE_API_KEY' })
  await expect(row).toBeFocused()
  await expect(row).toBeInViewport({ ratio: 1 })
  assert.equal(await page.evaluate(() => window.jumped), 0, 'The whole page moved')
  await page.waitForTimeout(350)
  await v.picture('vault-list')
  const heights = await page.locator('.vt-items button').evaluateAll((all) => [...new Set(all.map((b) => b.offsetHeight))])
  if (size === 'mac') assert.deepEqual(heights, [54])
  await row.click()
  const details = page.locator('.vb-dialog[role="dialog"]')
  await expect(details.getByRole('heading')).toHaveText('Stripe API key')
  assert.deepEqual(await details.locator('dl > div').evaluateAll((all) => all.map((el) => [...el.children].map((c) => c.textContent))), [
    ['Variable', 'STRIPE_API_KEY'],
    ['Label', 'Stripe API key'],
    ['Value', '•'.repeat(14)],
    ['Hints', 'For the store only'],
  ])
  await expect(details.getByRole('button', { name: /show|reveal|copy/i })).toHaveCount(0)
  await page.waitForTimeout(350)
  await v.picture('vault-details')
  const small = await details.evaluate((el, least) =>
    [...el.querySelectorAll('button')].map((b) => [b.textContent || b.ariaLabel, b.offsetHeight]).filter(([, h]) => h < least), size === 'phone' ? 44 : 32)
  assert.deepEqual(small, [])
  // Remove asks first, and can be called off.
  const count = (await app.entries()).length
  await v.button('Remove', details).click()
  await expect(details).toContainText('Remove this entry for all agents? This cannot be undone.')
  await page.waitForTimeout(100)
  assert.ok(await details.evaluate((el) => el.contains(document.activeElement)), 'The focus left the dialog')
  await v.picture('vault-remove')
  await v.button('Cancel', details).click()
  assert.equal((await app.entries()).length, count)
  // Edit starts with an empty secret. A stray click keeps what was typed.
  await v.button('Edit', details).click()
  const value = details.locator('input[name="value"]')
  await expect(value).toHaveValue('')
  await expect(value).toHaveAttribute('type', 'password')
  await expect(details.getByLabel('When to use')).toHaveValue('For the store only')
  await page.waitForTimeout(100)
  await v.picture('vault-edit')
  await value.fill(secret())
  await page.mouse.click(4, 4)
  await expect(value).not.toHaveValue('')
  await page.evaluate(() => (window.parked = document.querySelector('.vb-dialog input[name="value"]')))
  await v.close()
  await expect(details).toHaveCount(0)
  assert.equal(await page.evaluate(() => window.parked.value), '')
  await v.clean('closed an edit')
  // Really removed: the name in the chat is plain text at once.
  const [stripe] = (await app.entries()).filter((e) => e.label === 'Stripe API key')
  assert.equal(stripe.revision, 1)
  await page.locator('.vt-items button').filter({ hasText: 'Fern key 10' }).click()
  await v.button('Remove', details).click()
  await v.button('Confirm removal', details).click()
  await expect(details).toHaveCount(0)
  await expect(page.getByText('Entry removed.')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(names).toHaveCount(2)
  await app.ask(mara, 'And that one?', { text: 'FERN_KEY_10 is gone and FERN_KEY_11 is not.' })
  await expect(said.locator('.vb-name')).toHaveText(['FERN_KEY_11'])
  for (const e of await app.entries())
    if (/fern/i.test(e.label)) await app.vault.action({ action: 'remove', id: e.id, revision: e.revision }, ok)
  await v.clean('Vault page')
}

async function requests(browser, size, scheme) {
  const app = await serve('asked-' + size)
  const mara = await app.bot('Mara')
  const reply = {
    text: 'I can finish the store setup once your Stripe key is in the Vault.',
    vaultRequest: { kind: 'env', label: 'Stripe API key', variable: 'STRIPE_API_KEY' },
  }
  for (let i = 0; i < 5; i++) await app.ask(mara, 'Note ' + i, { text: 'Noted, number ' + i + '. '.repeat(3) })
  await app.ask(mara, 'Set up my store', reply)
  const v = await open(browser, app, size, scheme)
  const { page, ask, box } = v
  await v.go(mara.threadId)
  await expect(ask).toHaveText(/^Save Stripe API key to your VaultVault · Opens a secure formOpen$/)
  await expect(ask.locator('.vb-tile svg.lucide-key')).toBeVisible()
  // The card sits above the bot's words. Nothing opens by itself.
  const order = await ask.evaluate((el) => el.nextElementSibling?.tagName)
  assert.equal(order, 'ARTICLE')
  await expect(box).toHaveCount(0)
  await expect(page.locator('.vb input')).toHaveCount(0)
  await v.picture('asked')
  if (size === 'mac') {
    const { width, height } = await ask.boundingBox()
    assert.deepEqual([width, height], [440, 72])
  }

  await v.open(ask)
  await expect(box.getByRole('heading')).toHaveText('Save Stripe API key to your Vault')
  await expect(box).toContainText('Mara is asking. Goes straight to your Vault.')
  await expect(box.getByLabel('Name', { exact: true })).toHaveCount(0)
  const variable = box.getByLabel('Environment variable name')
  await expect(variable).toHaveValue('STRIPE_API_KEY')
  await expect(variable).toHaveAttribute('readonly', '')
  const key = v.key(box)
  await expect(key).toBeFocused()
  assert.deepEqual(
    await key.evaluate((el) => [el.type, el.autocomplete, el.spellcheck, el.autocapitalize, el.getAttribute('autocorrect')]),
    ['password', 'off', false, 'none', 'off'],
  )
  assert.ok((await key.evaluate((el) => parseFloat(getComputedStyle(el).fontSize))) >= 16)
  const small = await box.evaluate((el, phone) =>
    [...el.querySelectorAll('button')]
      .map((b) => [b.textContent || b.ariaLabel, b.offsetHeight])
      .filter(([, h]) => h < (phone ? 44 : 32)), size === 'phone')
  assert.deepEqual(small, [])
  await page.waitForTimeout(300)
  assert.equal(await page.evaluate(() => window.jumped), 0, 'The whole page moved')
  // Submit waits for a key. Then hidden and shown.
  const submit = v.button('Submit', box)
  await expect(submit).toBeDisabled()
  await page.waitForTimeout(300)
  await v.picture('form')
  await key.press('Enter')
  await key.fill('   ')
  await expect(submit).toBeDisabled()
  assert.equal(v.saves().length, 0)
  const first = secret()
  await key.fill(first)
  await expect(submit).toBeEnabled()
  await v.button('Show key', box).click()
  await expect(key).toHaveAttribute('type', 'text')
  await v.button('Hide key', box).click()
  await expect(key).toHaveAttribute('type', 'password')
  assert.equal(await v.clean('typed into a form'), 1)
  await v.picture('filled')
  // A stray click beside the form loses nothing and says what to do.
  await page.mouse.click(5, 5)
  await expect(box.getByRole('status')).toContainText('Nothing is saved yet.')
  await expect(key).toHaveValue(first)
  await v.picture('outside')
  // Offline, then a server that answers with an error. The value stays.
  await v.context.setOffline(true)
  await submit.click()
  await expect(box.getByRole('alert')).toContainText('You’re offline')
  await expect(key).toHaveValue(first)
  await v.picture('offline')
  await v.context.setOffline(false)
  await page.route('**/api/vault', (route) =>
    route.fulfill({ status: 400, json: { error: 'Vault unavailable. Check access and try again.' } }))
  await submit.click()
  await expect(box.getByRole('alert')).toContainText('Vault unavailable')
  await expect(key).toHaveValue(first)
  await page.unroute('**/api/vault')
  // Escape and Close clear it, even while it is shown, and the card stays.
  for (const leave of [() => key.press('Escape'), () => v.close()]) {
    await v.button('Show key', box).click()
    await page.evaluate(() => (window.parked = document.querySelector('.vb-secret input')))
    await leave()
    await expect(box).toHaveCount(0)
    assert.equal(await page.evaluate(() => window.parked.value), '')
    await v.clean('closed')
    await expect(ask).toHaveText(/Vault · Opens a secure formOpen$/)
    await v.open(ask)
    await expect(key).toHaveValue('')
    await expect(key).toHaveAttribute('type', 'password')
    await key.fill(first)
  }
  assert.ok(await page.evaluate(() => window.leftover.length > 0), 'The closing copy was never checked')
  // Empty, a click beside it simply closes it.
  await key.fill('')
  await page.mouse.click(5, 5)
  await expect(box).toHaveCount(0)
  await v.open(ask)
  // The keyboard covers the lower part of a phone. Submit stays in view.
  if (size === 'phone') {
    await key.focus()
    await v.keyboard(true)
    const save = await submit.boundingBox()
    assert.ok(save.y > 0 && save.y + save.height <= 508, 'Submit is behind the keyboard')
    // Even on a small screen, with a password row above the keyboard.
    for (const height of [508, 420]) {
      await page.setViewportSize({ width: 390, height })
      await page.waitForTimeout(250)
      const whole = await key.evaluate((el) => {
        const box = el.getBoundingClientRect()
        return [box.top + 2, box.bottom - 2].every((y) => document.elementFromPoint(box.left + 40, y) === el)
      })
      assert.ok(whole, 'The key field is covered at ' + height)
    }
    // Pressing Show keeps the cursor in the field, so nothing moves.
    await v.button('Show key', box).tap()
    await expect(key).toBeFocused()
    await v.button('Hide key', box).tap()
    await expect(key).toBeFocused()
    await v.keyboard(true)
    await v.picture('keyboard')
    await v.keyboard(false)
  }
  // "When to use" is for bots to read, so a key there is refused.
  const when = box.getByLabel(/^When to use/)
  await key.fill(first)
  await when.fill('For the store. ' + first)
  await submit.click()
  await expect(box.getByRole('alert')).toContainText('Keep keys and passwords out of “When to use”')
  await expect(when).toBeFocused()
  await when.fill('For the store only')
  // A quick double press saves once, and the bot carries on once. The card
  // keeps its size and place.
  const sizeOf = () => ask.evaluate((el) => [el.offsetWidth, el.offsetHeight, el.querySelector('strong').offsetHeight])
  const cardSize = await sizeOf()
  const before = v.saves().length
  await submit.dblclick()
  await expect(box).toHaveCount(0)
  await expect(ask).toHaveText(/^Save Stripe API key to your VaultVault · Secure formSubmitted$/)
  await expect(ask.getByRole('button')).toHaveCount(0)
  assert.deepEqual(await sizeOf(), cardSize)
  assert.equal(v.saves().length, before + 1)
  await expect(page.getByRole('log').getByText('Thanks, that worked.')).toBeVisible()
  const told = () => v.sent.filter((r) => r.body.includes('"vaultSaved"'))
  assert.equal(told().length, 1)
  // The bot carries on by itself. The owner said nothing, so nothing is shown.
  await expect(page.getByText('Saved “Stripe API key” in Vault.')).toHaveCount(0)
  await expect(page.locator('.sent-quote')).toHaveCount(0)
  const spaces = await ask.evaluate((el) => {
    const [asked, next] = [el.closest('.turn'), [...document.querySelectorAll('.turn')].at(-1)]
    return next.getBoundingClientRect().top - asked.getBoundingClientRect().bottom
  })
  assert.ok(spaces < 60, 'A gap of ' + spaces + ' was left behind')
  const kept = (await app.runtime.snapshot()).messages.filter((m) => m.text === 'Saved “Stripe API key” in Vault.')
  assert.equal(kept.length, 1, 'The record is gone')
  await expect(v.composer).toHaveValue('')
  assert.equal(await v.clean('saved from a card'), 0)
  await v.picture('saved')
  await page.reload()
  await expect(ask).toContainText('Submitted')
  await expect(ask.locator('input')).toHaveCount(0)
  await v.clean('reloaded')
  assert.deepEqual((await app.entries()).map((e) => [e.kind, e.label, e.fields.variable]), [
    ['env', 'Stripe API key', 'STRIPE_API_KEY'],
  ])
  assert.equal((await app.entries())[0].fields.note, 'For the store only')

  await vaultPage(v, app, mara, size)

  // Naming a variable that is in use, or one of RGOS's own, shows no box.
  const cards = await ask.count()
  await app.ask(mara, 'Again', reply)
  await app.ask(mara, 'Weather', {
    text: 'I need the weather key.',
    vaultRequest: { kind: 'env', label: 'Weather key', variable: 'COMPOSIO_API_KEY' },
  })
  await expect(page.getByRole('log').getByText('I need the weather key.')).toBeVisible()
  await expect(ask).toHaveCount(cards)
  // The same name without it: an entry with a variable can only be kept.
  await app.ask(mara, 'Check it', { ...reply, vaultRequest: { kind: 'env', label: 'Stripe API key' } })
  await expect(ask).toHaveCount(cards + 1)
  await v.open()
  await v.key().fill(secret())
  await v.key().press('Enter')
  await expect(box).toContainText('“Stripe API key” (STRIPE_API_KEY) is already in your Vault. To change it, open the Vault.')
  await expect(v.button('Replace it', box)).toHaveCount(0)
  await v.picture('locked')
  await v.button('Keep the old one', box).click()
  await expect(ask.last()).toContainText('Submitted')
  await expect(page.getByRole('log').getByText('Thanks, that worked.')).toHaveCount(2)
  assert.equal((await app.entries())[0].revision, 1)
  assert.ok(app.vault.containsSecret(first))
  // The variable was taken after the bot asked. Nothing can be replaced.
  await app.ask(mara, 'Weather again', {
    ...reply,
    vaultRequest: { kind: 'env', label: 'Weather key', variable: 'WEATHER_KEY' },
  })
  const late = ask.last()
  await v.open()
  await expect(box.getByLabel('Environment variable name')).toHaveValue('WEATHER_KEY')
  await app.vault.action(
    { action: 'save', kind: 'env', label: 'Forecast', fields: { variable: 'WEATHER_KEY' }, value: secret() }, () => true)
  await v.key().fill(secret())
  await v.key().press('Enter')
  await expect(box).toContainText('“Forecast” (WEATHER_KEY) is already in your Vault. This request can’t change it.')
  await expect(v.button('Replace it', box)).toHaveCount(0)
  await v.button('Go back', box).click()
  await v.close()
  await expect(late).toContainText('Opens a secure form')
  const forecast = (await app.entries()).find((e) => e.label === 'Forecast')
  assert.equal(forecast.revision, 1)
  await app.vault.action({ action: 'remove', id: forecast.id, revision: 1 }, () => true)
  // A long name stays on its own line.
  await app.ask(mara, 'Long', { ...reply, vaultRequest: { kind: 'env', label: 'Wide name '.repeat(8).trim() } })
  await expect(ask.last()).toContainText('Wide name')
  // Our own words around it stay in view, on the card and in the dialog.
  const within = (root) =>
    root.locator('.vb-save').first().evaluate((el) => {
      const [box, name] = [el, el.querySelector('bdi')].map((e) => e.getBoundingClientRect())
      const range = document.createRange()
      range.selectNodeContents(el.lastChild)
      const after = range.getBoundingClientRect()
      const limit = el.closest('.vb-copy, .vb-title').getBoundingClientRect().right + 1
      return [name.height < 30, name.right <= limit, after.right <= limit, after.width > 50, getComputedStyle(el.querySelector('bdi')).overflow]
    })
  assert.deepEqual(await within(ask.last()), [true, true, true, true, 'hidden'])
  await v.open()
  assert.deepEqual(await within(box), [true, true, true, true, 'hidden'])
  await page.waitForTimeout(300)
  await v.picture('long-name')
  await v.close()
  // From here on the entry has only a name.
  const [plain] = await app.entries()
  await app.vault.action({ action: 'remove', id: plain.id, revision: 1 }, () => true)
  await app.vault.action({ action: 'save', kind: 'env', label: 'Stripe API key', value: first }, () => true)
  reply.vaultRequest = { kind: 'env', label: 'Stripe API key' }

  // Asked again for the same thing: keep it, or replace it in a second step.
  await app.ask(mara, 'Again please', reply)
  const again = ask.last()
  await expect(again).toContainText('Stripe API key')
  const newer = secret()
  await v.open()
  await v.key().fill(newer)
  await v.key().press('Enter')
  await expect(box).toContainText('“Stripe API key” is already in your Vault. Replace it with this one?')
  await expect(v.button('Keep the old one', box)).toBeFocused()
  assert.equal((await app.entries())[0].revision, 1)
  assert.equal(app.vault.containsSecret(newer), false)
  await v.picture('replace')
  // Someone edits it meanwhile. The owner has to look and choose again.
  const [row] = await app.entries()
  await app.vault.action(
    { action: 'save', id: row.id, revision: 1, kind: 'env', label: row.label, fields: row.fields }, () => true)
  await v.button('Replace it', box).click()
  await expect(box).toContainText('That item just changed. Choose again.')
  assert.equal(app.vault.containsSecret(newer), false)
  await v.button('Replace it', box).click()
  await expect(again).toContainText('Submitted')
  assert.ok(app.vault.containsSecret(newer) && !app.vault.containsSecret(first))
  assert.equal((await app.entries()).length, 1)
  await expect(page.getByRole('log').getByText('Thanks, that worked.')).toHaveCount(3)
  // Keeping the old one counts as saved and changes nothing.
  await app.ask(mara, 'And again', reply)
  const third = ask.last()
  await v.open()
  await v.key().fill(secret())
  await v.button('Submit', box).click()
  await v.button('Keep the old one', box).click()
  await expect(third).toContainText('Submitted')
  await expect(page.getByRole('log').getByText('Thanks, that worked.')).toHaveCount(4)
  assert.equal((await app.entries())[0].revision, 3)
  assert.ok(app.vault.containsSecret(newer))
  await v.clean('replaced and kept')

  // A login. Saving works but telling the bot fails, then a second try works.
  await app.ask(mara, 'Check the portal', {
    text: 'I need the portal login saved first.',
    vaultRequest: { kind: 'login', label: 'Example portal', site: 'portal.example.com' },
  })
  const login = ask.last()
  await v.open()
  await expect(box.getByLabel('Website')).toHaveValue('portal.example.com')
  await v.key(box).fill(secret('pw-'))
  await v.button('Submit', box).click()
  await expect(box.getByRole('alert')).toHaveText('Add your username or email.')
  await expect(box.getByLabel('Username or email')).toBeFocused()
  await box.getByLabel('Username or email').fill('owner@example.com')
  await v.picture('login-form')
  let cut = true
  await page.route('**/api/action', (route) => (cut ? route.abort() : route.continue()))
  await v.button('Submit', box).click()
  await expect(login).toContainText('Mara doesn’t know yet.')
  await expect(login).toContainText('Submitted')
  await v.picture('untold')
  cut = false
  await v.button('Try again', login).click()
  await expect(page.getByText('Saved “Example portal” in Vault.')).toHaveCount(0)
  await expect(login.getByRole('alert')).toHaveCount(0)
  await v.clean('login saved')
  // Older requests rest as one line and never open by themselves.
  await app.ask(mara, 'One more', { ...reply, vaultRequest: { kind: 'env', label: 'Spare key' } })
  await app.ask(mara, 'Never mind', { text: 'No problem.' })
  await page.reload()
  await expect(ask.last()).toContainText('Vault · Opens a secure form')
  await expect(page.locator('.vb input')).toHaveCount(0)

  const everything = JSON.stringify(await app.runtime.snapshot()) + app.prompts.join('\n')
  assert.ok(!everything.includes(mark), 'A bot or the chat history received a secret')
  assert.deepEqual(app.outside, [])
  assert.deepEqual(v.printed.filter((t) => t.startsWith('PAGE ERROR')), [])
  await v.context.close()
  app.close()
}

async function owner(browser, size, scheme) {
  const app = await serve('owner-' + size)
  const mara = await app.bot('Mara')
  await app.bot('Nova')
  for (let i = 0; i < 9; i++) await app.ask(mara, 'Note ' + i, { text: ('Line ' + i + '. ').repeat(40) })
  const v = await open(browser, app, size, scheme)
  const { page, box, composer } = v
  await v.go(mara.threadId)
  const stream = page.locator('.stream')
  const gap = () => stream.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop)
  await page.waitForTimeout(400) // Earlier rows finish loading.
  assert.ok((await gap()) <= 1)

  // Pasted: a key with a sentence around it.
  const github = secret('ghp_')
  assert.equal(await v.paste('Here is my GitHub token: ' + github + '\n\nPlease list my projects.'), true)
  await expect(v.key()).toHaveValue(github)
  await expect(v.key()).toHaveAttribute('type', 'password')
  await expect(box.getByLabel('Name')).toHaveValue('GitHub token')
  const words = 'Here is my GitHub token:\n\nPlease list my projects.'
  await expect(composer).toHaveValue(words)
  assert.equal(v.saves().length, 0, 'Saved without the owner pressing Save')
  await expect.poll(gap).toBeLessThanOrEqual(1)
  assert.equal(await v.clean('pasted'), 1)
  await v.picture('pasted')
  await box.getByLabel('Name').fill('Work GitHub')
  await v.button('Submit', box).dblclick()
  await expect(page.locator('.vb-receipt')).toContainText('Work GitHub')
  await v.picture('receipt')
  await expect(composer).toHaveValue(words)
  assert.equal(v.saves().length, 1)
  await v.clean('pasted and saved')
  assert.equal((await app.entries())[0].label, 'Work GitHub')
  // The harmless words are the draft that comes back.
  await expect.poll(() => page.evaluate(() => window.sealed.at(-1) ?? '')).toContain('Please list my projects.')
  await page.reload()
  await expect(composer).toHaveValue(words)
  await expect(page.locator('.vb')).toHaveCount(0)

  // Pasted while reading earlier messages: the place doesn't move.
  await composer.fill('')
  await page.waitForTimeout(600)
  await stream.evaluate((el) => el.scrollTo(0, el.scrollHeight - el.clientHeight - 300))
  await page.waitForTimeout(400)
  assert.ok((await gap()) > 200)
  const place = () =>
    stream.evaluate((el) => {
      const row = [...el.querySelectorAll('.turn')].find((t) => t.textContent.includes('Note 7'))
      return Math.round(row.getBoundingClientRect().top)
    })
  const top = await place()
  const other = secret('ghp_')
  await v.paste(other)
  await expect(v.key()).toHaveValue(other)
  await page.waitForTimeout(200)
  assert.equal(await page.evaluate(() => window.jumped), 0, 'The whole page moved')
  assert.ok(Math.abs((await place()) - top) <= 1, 'The chat jumped from ' + top + ' to ' + (await place()))
  // The name is taken. Another name works without touching the first entry.
  await box.getByLabel('Name').fill('work github')
  await v.key().press('Enter')
  await expect(box).toContainText('“Work GitHub” is already in your Vault')
  await v.picture('own-replace')
  await v.button('Use another name', box).click()
  await expect(box.getByLabel('Name')).toBeFocused()
  await box.getByLabel('Name').fill('Second GitHub')
  await v.key().press('Enter')
  await expect(page.locator('.vb-receipt')).toContainText('Second GitHub')
  assert.deepEqual((await app.entries()).map((e) => [e.label, e.revision]), [
    ['Work GitHub', 1],
    ['Second GitHub', 1],
  ])
  // Replacing keeps the entry and changes only its value.
  const swap = secret('ghp_')
  await v.paste(swap)
  await box.getByLabel('Name').fill('Second GitHub')
  await v.key().press('Enter')
  await v.button('Replace it', box).click()
  await expect(page.locator('.vb-receipt')).toBeVisible()
  assert.ok(app.vault.containsSecret(swap) && !app.vault.containsSecret(other))
  assert.equal((await app.entries()).length, 2)
  await v.clean('replaced')

  // Typed by hand: never in the draft, not even half of it.
  const typed = secret('sk-proj-')
  await composer.fill('')
  await composer.pressSequentially('Use this ' + typed, { delay: 4 })
  await page.waitForTimeout(700)
  assert.ok(!(await page.evaluate((m) => window.sealed.some((t) => t.includes('sk-') || t.includes(m)), mark.slice(0, 5))))
  assert.ok(!(await page.evaluate((m) => document.body.innerText.includes(m), mark)), 'Typed key shown on the page')
  await v.button('Send', page).click()
  await expect(v.key()).toHaveValue(typed)
  await expect(composer).toHaveValue('Use this ')
  await expect(box.getByLabel('Name')).toHaveValue('OpenAI API key')
  await v.clean('typed')
  await v.close()
  await expect(box).toHaveCount(0)
  await v.clean('cancelled', true)
  await expect(composer).toHaveValue('Use this ' + typed)

  // Punctuation is part of a secret. After Close the message is as it was,
  // and Enter sends none of it.
  const enter = () => composer.press(size === 'mac' ? 'Enter' : 'Control+Enter')
  const bits = () => page.evaluate((m) => window.sealed.some((t) => t.includes(m) || t.includes('sk-abcd')), mark)
  for (const join of ['!', '#'])
    for (const put of [(text) => v.paste(text), (text) => composer.fill(text)]) {
      await composer.fill('')
      const text = 'my password is ' + secret('sk-abcdefghijkl' + join)
      await put(text)
      await expect(v.key()).toHaveValue(planted.at(-1))
      await expect(composer).toHaveValue('')
      await v.close()
      await expect(composer).toHaveValue(text)
      await composer.focus()
      await enter()
      await expect(v.key()).toHaveValue(planted.at(-1))
      await v.close()
      await v.clean('declined ' + join, true)
      assert.ok(!v.sent.some((r) => r.body.includes('sk-abcd')) && !(await bits()))
    }
  for (const [text, words] of [
    ['Shop first. ONE_KEY=' + secret('sk-abcdefghijkl!') + ' is for the shop', 'Shop first. ONE_KEY= is for the shop'],
    ['Use "' + secret('sk-abcdefghijkl#') + '" for the shop', 'Use " for the shop'],
    ['Open postgres://bob:p@' + secret('ss!') + '@db.example.com/x please', 'Open  please'],
    ['SHOP_KEY=' + secret('abc#') + '\nplease use it', 'SHOP_KEY=\nplease use it'],
  ]) {
    await composer.fill('')
    await v.paste(text)
    await expect(box).toBeVisible()
    await expect(composer).toHaveValue(words)
    await v.clean('taken out of a sentence')
    await v.close()
    await expect(composer).toHaveValue(text)
    await v.clean('declined in a sentence', true)
  }
  // Where the end isn't clear, nothing is sent and no part of it is stored.
  for (const text of [
    'sk-abcdefghijkl\n' + secret('mnop!') + '\nthat is it',
    'use "sk-abcdefghijkl ' + secret('mnop') + '" today',
    'my password is hunter2\n' + secret('mnop#'),
    'postgres://bob:pa\n' + secret('ss!') + '@db.example.com/x',
  ]) {
    await composer.fill('')
    await composer.fill(text)
    await expect(composer).toHaveValue('')
    await v.clean('unclear end')
    await v.close()
    await expect(v.button('Send', page)).toBeDisabled()
    await enter()
    await expect(composer).toHaveValue(text)
    await page.waitForTimeout(500)
    assert.ok(!(await bits()))
    await page.reload()
    await expect(composer).toBeVisible()
    await v.clean('held back')
  }
  const sends = () => v.sent.filter((r) => r.body.includes('"type":"send"')).length
  // Nor can a held value with a comma or full stop typed right after it, or
  // the first of two.
  for (const second of [false, true]) {
    await composer.fill('my password ')
    const first = secret('sunshine')
    await v.paste(first)
    await v.close()
    await composer.press('End')
    await composer.pressSequentially(second ? ' and my token ' : ', then')
    if (second) {
      await v.paste(secret('moonlight'))
      await v.close()
    }
    await page.waitForTimeout(700) // The draft is written.
    assert.ok(!(await page.evaluate((m) => window.sealed.some((t) => t.includes(m)), first)), 'It is in a draft')
    const count = sends()
    await composer.focus()
    await enter()
    // With two of them, Send stays off instead of asking again.
    if (!second) {
      await expect(box).toBeVisible()
      await v.close()
    } else await page.waitForTimeout(300)
    assert.equal(sends(), count, 'It was sent')
    assert.ok((await composer.inputValue()).includes(first))
    await composer.fill('')
  }
  // Plain words caught only by "password " before them can't slip out either.
  await composer.fill('my password ')
  await v.paste('correct horse ' + secret('battery'))
  await expect(box).toBeVisible()
  await v.close()
  await expect(composer).toHaveValue('my password correct horse ' + planted.at(-1))
  await enter()
  await expect(v.key()).toHaveValue('correct horse ' + planted.at(-1))
  await v.close()
  await page.waitForTimeout(700)
  await v.clean('declined passphrase', true)

  // An address, an ID in a link and a commit survive a restart.
  const id = '1AbCdEfGhIjKlMnOpQrStUvWxYz0123456'
  for (const word of ['https://drive.google.com/drive/folders/' + id, '9fceb02d0ae598e95dc970b74767f19372d61af8']) {
    await composer.fill('')
    await composer.fill('Look at ' + word)
    await page.waitForTimeout(600)
    await page.reload()
    await expect(composer).toHaveValue('Look at ' + word)
  }
  // The answer to a send gets lost. Sending again is the same message.
  const copies = async (text) => (await app.runtime.snapshot()).messages.filter((m) => m.text === text).length
  for (const [text, restart] of [
    ['Look in folder ' + id, false],
    ['Look once more in folder ' + id, true],
  ]) {
    await composer.fill('')
    await composer.fill(text)
    let lost = 0
    await page.route('**/api/action', async (route) => {
      if (!route.request().postData().includes(id) || lost++) return route.continue()
      await route.fetch()
      await route.abort()
    })
    await v.button('Send', page).click()
    await expect.poll(() => lost).toBe(1)
    await expect(v.button('Send', page)).toBeEnabled()
    await expect(composer).toHaveValue(text)
    await page.waitForTimeout(600)
    if (restart) await page.reload()
    await page.waitForTimeout(600)
    // After a restart the app may already know that it arrived.
    if ((await composer.inputValue()) === text) await v.button('Send', page).click()
    else assert.ok(restart)
    await expect(composer).toHaveValue('')
    await page.waitForTimeout(300)
    assert.equal(await copies(text), 1, 'The message went out twice')
    await page.unroute('**/api/action')
  }

  // A password in a sentence becomes a login, with a hint about extra words.
  const password = secret('pw-')
  // Inserted in one go without a paste event, as a phone keyboard can do.
  await composer.fill('My portal.example.com password is ' + password + ' thanks')
  await expect(v.key()).toHaveValue(password + ' thanks')
  await expect(box.getByLabel('Website')).toHaveValue('portal.example.com')
  await v.picture('sentence')
  await expect(composer).toHaveValue('')
  await expect(box).toContainText('This has spaces in it. Check that it’s only the password')
  await v.key().fill(password)
  await box.getByLabel('Username or email').fill('owner@example.com')
  await v.button('Submit', box).click()
  await expect(page.locator('.vb-receipt')).toContainText('portal.example.com')
  await v.clean('password saved')

  // Everyday links and words about a password are only messages, whether
  // pasted, typed or put in by a phone's keyboard.
  const sending = async (text, start) => {
    await composer.fill('')
    await start(text)
    await expect(composer).toHaveValue(text)
    await expect(box).toHaveCount(0)
    const count = sends()
    await v.button('Send', page).click()
    await expect(composer).toHaveValue('')
    await expect.poll(sends).toBe(count + 1)
    await expect.poll(async () => (await app.runtime.snapshot()).runs.every((run) => run.status !== 'working')).toBe(true)
  }
  // The browser itself types an ordinary paste. Ours only stays out of its way.
  const pasteIn = async (text) => {
    assert.equal(await v.paste(text), false, 'Held back an ordinary paste')
    await page.keyboard.insertText(text)
  }
  for (const text of [
    'Join https://us02web.zoom.us/j/81234567890?pwd=aBcDeFgH12345678 at 3',
    'It says the password is wrong when I sign in',
    'Hello Mara, my new password is not working today',
    'Shopify says the password is wrong',
    'The password is wrong on Shopify',
    'The private key is lost',
  ])
    for (const start of [pasteIn, (t) => composer.fill(t), (t) => composer.pressSequentially(t)]) await sending(text, start)
  await composer.fill('Reset it here, not with my old password ')
  assert.equal(await v.paste('https://example.com/reset'), false)

  // A real one opens the form with none of it left behind. Closing puts the
  // message back to the letter, where it still can't be sent or stored.
  const phrase = 'correct horse ' + mark + ' battery staple'
  const putBack = async (text, value, leave) => {
    await expect(v.key()).toHaveValue(value)
    assert.ok(!/horse|staple/.test(await composer.inputValue()), 'Part of it is readable behind the form')
    assert.equal(await v.clean('held back'), 1)
    await leave()
    await expect(box).toHaveCount(0)
    await expect(composer).toHaveValue(text)
    await page.waitForTimeout(700) // The draft is written.
    await v.clean('put back', true)
    assert.ok(!/horse|staple/.test(await page.evaluate(() => window.sealed.join())), 'Part of it is in a draft')
  }
  for (const [before, added, after, value, again = value] of [
    ['', 'password: ' + phrase, '', phrase],
    ['', 'password is ' + phrase, '', phrase],
    ['My password is ', phrase, '', phrase],
    ['For the shop, my password ', phrase, '', phrase],
    ['Please ', 'use  ' + secret('ghp_') + ' today', ' and thanks', planted.at(-1)],
    ['', 'https://example.com/a?api_key=' + secret('k') + '&page=2', '', 'https://example.com/a?api_key=' + planted.at(-1) + '&page=2'],
    ['', 'My password is ' + secret('pw-') + '. Please log in to the portal for me', '', planted.at(-1)],
  ])
    for (const how of ['paste', 'insert']) {
      // A phone's keyboard gives no sign of its own after "my password".
      if (how === 'insert' && before.startsWith('For the shop')) continue
      await composer.fill('')
      if (before + after) await composer.pressSequentially(before + after)
      await composer.evaluate((el, at) => el.setSelectionRange(at, at), before.length)
      const count = sends()
      if (how === 'paste') assert.equal(await v.paste(added), true, 'Not held back')
      else await page.keyboard.insertText(added)
      await putBack(before + added + after, value, () => v.key().press('Escape'))
      // Send asks again. It never lets it through.
      await v.button('Send', page).click()
      await putBack(before + added + after, again, v.close)
      assert.equal(sends(), count, 'It was sent')
    }
  await composer.fill('')

  // Every way of writing it that the check knows opens the form filled in.
  for (const [before, after = '', name, filled] of [
    ['pwd: '],
    ['pw: '],
    ['my pass is '],
    ['bob@shop.example / ', '', 'Username or email', 'bob@shop.example'],
    ['passphrase: '],
    ['secret key: '],
    ['the password for the shop is ', '', 'Website', 'shop'],
    ['Password '],
    ['**Password**: '],
    ['**Password:** '],
    ["STRIPE_API_KEY: '", "'", 'Name', 'STRIPE_API_KEY'],
    ['The password is wrong. It was '],
    ["password's "],
    ['credentials: bob / ', '', 'Username or email', 'bob'],
    ['Shop password\n'],
  ])
    for (const how of ['paste', 'insert']) {
      const value = secret('pw-')
      const text = before + value + after
      await composer.fill('')
      const count = sends()
      if (how === 'paste') assert.equal(await v.paste(text), true, 'Not held back: ' + before)
      else await page.keyboard.insertText(text)
      await expect(v.key()).toHaveValue(value)
      await expect(v.key()).toHaveAttribute('type', 'password')
      if (name) await expect(box.getByLabel(name, { exact: true })).toHaveValue(filled)
      await v.clean('form for ' + before)
      await v.key().press('Escape')
      await expect(composer).toHaveValue(text)
      await v.button('Send', page).click()
      await expect(v.key()).toHaveValue(value)
      await v.close()
      assert.equal(sends(), count, 'It was sent')
    }
  // An unseen character inside a key hides nothing.
  const [start, end] = [secret('sk-').slice(0, 9), planted.at(-1).slice(9)]
  await composer.fill('')
  assert.equal(await v.paste('use ' + start + '\u200b' + end + ' today'), true)
  await expect(v.key()).toHaveValue(start + end)
  await v.close()
  await composer.fill('')

  // An introduction alone has done its job once the password is saved.
  await composer.fill('')
  await composer.fill('My password is ' + secret('pw-'))
  await box.getByLabel('Website').fill('second.example.com')
  await box.getByLabel('Username or email').fill('owner@example.com')
  await v.button('Submit', box).click()
  await expect(page.locator('.vb-receipt')).toContainText('second.example.com')
  await expect(composer).toHaveValue('')

  // Several secrets in a long message: every character stays, nothing is sent
  // and only the harmless words are stored. First inserted without a paste.
  const actions = () => v.sent.filter((r) => r.url.endsWith('/api/action')).length
  const long = 'Before all this, a long thought. '.repeat(6)
  const inserted = long + '\nONE_KEY=' + secret('a') + '\nmiddle words\nTWO_KEY=' + secret('b') + '\nand the end.'
  // Then typed by hand and sent.
  const byHand = 'First ' + secret('ghp_') + ' and then ' + secret('ghp_') + ' please'
  const already = actions()
  for (const [text, start, stored] of [
    [inserted, () => composer.fill(inserted), ['Before all this', 'middle words', 'and the end.']],
    [byHand, () => composer.pressSequentially(byHand, { delay: 3 }), ['First ', ' and then ', ' please']],
  ]) {
    await composer.fill('')
    await start()
    if (text === inserted) {
      await expect(box).toContainText('There may be more than one key or password here.')
      await expect(composer).toHaveValue('')
      await v.clean('several held back')
      await v.close()
    }
    await expect(page.locator('.reply-missing')).toContainText('more than one key or password here')
    await expect(composer).toHaveValue(text)
    await expect(v.button('Send', page)).toBeDisabled()
    await composer.press(size === 'mac' ? 'Enter' : 'Control+Enter')
    await expect(composer).toHaveValue(text)
    await expect(box).toHaveCount(0)
    assert.equal(actions(), already, 'Something was sent')
    await expect
      .poll(() => page.evaluate((all) => all.every((t) => (window.sealed.at(-1) ?? '').includes(t)), stored))
      .toBe(true)
    if (text === inserted) await v.picture('several')
    await page.waitForTimeout(500) // The encrypted copy reaches the disk.
    // The app restarts: the words are back, the secrets are not.
    await page.reload()
    await expect(composer).toHaveValue(new RegExp(stored.at(-1).trim()))
    for (const part of stored) assert.ok((await composer.inputValue()).includes(part))
    await v.clean('restarted with several')
  }

  // Pasting more than one: all of it waits in the field, and comes back whole.
  await composer.fill('')
  const both = 'ONE_KEY=' + secret('a') + '\nAnother login follows\nTWO_KEY=' + secret('b')
  assert.equal(await v.paste(both), true)
  await expect(box).toContainText('There may be more than one key or password here.')
  await expect(composer).toHaveValue('')
  await box.getByLabel('Name').fill('Both')
  const savedBefore = v.saves().length
  await v.button('Submit', box).click()
  await expect(box.getByRole('alert')).toContainText('more than one line')
  assert.equal(v.saves().length, savedBefore)
  await v.clean('several')
  await v.picture('several-form')
  await v.key().press('Escape')
  await expect(box).toHaveCount(0)
  await expect(composer).toHaveValue(both)
  await expect(v.button('Send', page)).toBeDisabled()
  await composer.fill('')

  // From the plus menu, by keyboard on a Mac.
  await v.button('More actions').click()
  await page.getByRole('menuitem', { name: 'Add to Vault' }).click()
  await expect(box).toContainText('Goes straight to your Vault.')
  await expect(box.getByLabel('Name')).toBeFocused()
  await v.picture('menu')
  await v.button('Login', box).click()
  await expect(box.getByLabel('Website')).toBeVisible()
  await v.picture('menu-login')
  if (size === 'phone') {
    await box.getByLabel('Website').focus()
    await v.keyboard(true)
    const save = await v.button('Submit', box).boundingBox()
    assert.ok(save.y > 0 && save.y + save.height <= 508, 'Submit is behind the keyboard')
    await v.picture('menu-keyboard')
    await v.keyboard(false)
  }
  await v.button('Key', box).click()
  await box.getByLabel('Name').fill('Parked key')
  await v.key().fill(secret())
  assert.equal(await v.clean('menu'), 1)

  // Switching chats closes it and forgets the value. Coming back is clean.
  const go = async (name) => {
    // A notification or a shortcut can switch chats while the form is open.
    if (size === 'phone') await page.locator('button[aria-label="Conversations"]').evaluate((el) => el.click())
    await page.locator('.rail button, aside button').filter({ hasText: name }).first().evaluate((el) => el.click())
  }
  await page.evaluate(() => (window.parked = document.querySelector('.vb-secret input')))
  await go('Nova')
  await expect(composer).toHaveAttribute('placeholder', /Nova/)
  await expect(page.locator('.vb')).toHaveCount(0)
  assert.equal(await page.evaluate(() => window.parked.value), '')
  await go('Mara')
  await expect(composer).toHaveAttribute('placeholder', /Mara/)
  await expect(page.locator('.vb')).toHaveCount(0)
  assert.equal(await v.clean('switched'), 0)

  // The connect card needs the Composio key: a new one, then an older entry
  // that was saved without permission to connect apps.
  await app.ask(mara, 'Read my mail', { text: 'Connect Gmail and I’ll look.', connectRequest: 'gmail' })
  const connect = page.locator('.connect-card')
  await expect(connect).toBeVisible()
  await v.button('Add key for Composio', connect).click()
  await expect(box.getByLabel('Name')).toHaveValue('Composio API key')
  await expect(box).toContainText('connect apps through Composio')
  await v.picture('composio')
  await v.key().fill(secret('ak_'))
  await v.button('Submit', box).click()
  await expect(page.locator('.vb-receipt')).toContainText('Composio API key')
  const composio = async () => (await app.entries()).filter((e) => e.fields.variable === 'COMPOSIO_API_KEY')
  assert.deepEqual((await composio()).map((e) => [e.kind, e.project, e.revision]), [['env', true, 1]])
  await expect(v.button('Connect Gmail', connect)).toBeVisible()
  const [old] = await composio()
  await app.vault.action({ action: 'remove', id: old.id, revision: 1 }, () => true)
  await app.vault.action(
    { action: 'save', kind: 'env', label: 'COMPOSIO_API_KEY', fields: { variable: 'COMPOSIO_API_KEY' }, value: secret('ak_') },
    () => true)
  await page.reload()
  await v.button('Add key for Composio', connect).click()
  await expect(box).toContainText('Use it to connect your apps?')
  await v.picture('composio-reuse')
  await v.button('Use it', box).click()
  await expect(page.locator('.vb-receipt')).toBeVisible()
  assert.deepEqual((await composio()).map((e) => [e.label, e.project, e.revision]), [['COMPOSIO_API_KEY', true, 2]])
  await expect(v.button('Connect Gmail', connect)).toBeVisible()
  // Same start, but the owner types a new key before replacing.
  const [flagged] = await composio()
  await app.vault.action(
    { action: 'save', id: flagged.id, revision: 2, kind: 'env', label: flagged.label, fields: flagged.fields, project: false },
    () => true)
  await page.reload()
  await v.button('Add key for Composio', connect).click()
  await v.button('Enter a new one', box).click()
  const fresh = secret('ak_')
  await v.key().fill(fresh)
  await v.button('Submit', box).click()
  await v.button('Replace it', box).click()
  await expect(page.locator('.vb-receipt')).toBeVisible()
  assert.deepEqual((await composio()).map((e) => [e.project, e.revision]), [[true, 4]])
  assert.ok(app.vault.containsSecret(fresh))
  await v.clean('composio')

  const everything = JSON.stringify(await app.runtime.snapshot()) + app.prompts.join('\n')
  assert.ok(!everything.includes(mark), 'A bot or the chat history received a secret')
  assert.deepEqual(app.outside, [])
  assert.deepEqual(v.printed.filter((t) => t.startsWith('PAGE ERROR')), [])
  await v.context.close()
  app.close()
}

async function icons(browser, size, scheme) {
  const app = await serve('icons-' + size)
  const mara = await app.bot('Mara')
  const v = await open(browser, app, size, scheme)
  const { page } = v
  await v.go(mara.threadId)
  if (size === 'phone') {
    await v.button('Conversations').tap()
    await v.button('You, settings').tap()
  } else {
    await v.button('You, profile menu').click()
    await page.getByRole('menuitem', { name: /^Settings/ }).click()
  }
  const nav = page.getByRole('navigation', { name: 'Settings', exact: true })
  const tab = size === 'phone' ? nav.locator('[data-tab="Vault"]') : v.button('Vault', nav)
  await expect(tab.locator('svg.lucide-key')).toBeVisible()
  await v.picture('vault-tab')
  if (size === 'mac') {
    await v.button('Find settings', nav).click()
    await page.getByRole('searchbox', { name: 'Find a setting' }).fill('vault')
    const result = page.locator('[data-destination="Vault"]')
    await expect(result.locator('svg.lucide-key')).toBeVisible()
    await v.picture('vault-search')
    await result.click()
  } else await tab.tap()
  await expect(page.locator('.vt-empty svg.lucide-key')).toBeVisible()
  await v.picture('vault-empty')
  await v.context.close()
  app.close()
}

async function turnedOff(browser, size, scheme) {
  const app = await serve('off-' + size, false)
  const mara = await app.bot('Mara')
  const v = await open(browser, app, size, scheme)
  await v.go(mara.threadId)
  assert.equal(await v.paste('Use ' + secret('ghp_') + ' today'), true)
  await expect(v.box).toContainText('The Vault is turned off')
  await expect(v.box.locator('input')).toHaveCount(0)
  await v.clean('vault off', true)
  await v.picture('off')
  await v.button('Close', v.box).click()
  await expect(v.box).toHaveCount(0)
  await v.button('More actions').click()
  await expect(v.page.getByRole('menuitem', { name: /^(Attach files|Choose file)$/ })).toBeVisible()
  await expect(v.page.getByRole('menuitem', { name: 'Add to Vault' })).toHaveCount(0)
  await v.context.close()
  app.close()
}

let browser
let failed = false
try {
  browser = await chromium.launch({ headless: true, channel: 'chrome' })
  for (const [size, scheme] of [
    ['mac', 'dark'],
    ['phone', 'light'],
    ['mac', 'light'],
    ['phone', 'dark'],
  ]) {
    if (process.env.RGOS_TEST_SIZE && process.env.RGOS_TEST_SIZE !== size) continue
    for (const check of [icons, requests, owner, turnedOff]) {
      if (process.env.RGOS_TEST_ONLY && !new RegExp(process.env.RGOS_TEST_ONLY).test(check.name)) continue
      const pages = () => browser.contexts().flatMap((c) => c.pages())
      try {
        await check(browser, size, scheme)
        console.log('PASS', check.name, size, scheme)
      } catch (error) {
        failed = true
        console.log('FAIL', check.name, size, scheme, String(error.stack).replaceAll(mark, '<mark>').slice(0, 1800))
        if (output)
          for (const page of pages())
            await page.screenshot({ path: join(output, ['FAIL', check.name, size, scheme].join('-') + '.png') }).catch(() => {})
      }
      for (const context of browser.contexts()) await context.close()
      rmSync(root, { recursive: true, force: true })
      mkdirSync(root)
    }
  }
} finally {
  await browser?.close()
  rmSync(root, { recursive: true, force: true })
}
console.log(failed ? 'FAIL vault box' : 'PASS vault box: ' + planted.length + ' made-up secrets, only ever sent to /api/vault')
process.exit(failed ? 1 : 0)
