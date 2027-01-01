// A real loopback producer delivers events to a disposable worker. The
// browser only acts as the owner. No system clipboard, account or provider.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium, expect, webkit } from '@playwright/test'
import { createApp } from '../../rgos/server/http.mjs'
import { createRuntime } from '../../rgos/server/runtime.mjs'
import { PROVIDERS } from '../../rgos/server/providers.mjs'
import { openStorage } from '../../rgos/server/storage.mjs'

const wk = process.env.RGOS_WEBKIT === '1'
const event = 'order.created'
const prompt = 'Give me a one-line update on the order.'
const title = 'New orders'
const draft = 'Private unsent notes'
const changes = new Set()
const calls = []
const events = []
const directory = mkdtempSync(join(tmpdir(), 'rgos-webhook-'))
const storage = openStorage({ directory, statfs: () => ({ bavail: 8, bsize: 1024 ** 3 }) })
let clock = Date.now()
const runtime = createRuntime({
  path: join(directory, 'chat.sqlite'),
  memoryOptions: { env: {} },
  routineOptions: { now: () => clock },
  availability: async () => Object.fromEntries(PROVIDERS.map((id) => [id, { ready: true }])),
  async runWithFallback(order, input) {
    calls.push({ order, input })
    return { provider: order[0], text: 'Order update ' + calls.length, attempts: [] }
  },
  onChange(change) {
    events.push(change)
    changes.forEach((fn) => fn(change))
  },
})
const server = createApp({
  runtime: storage.protect(runtime),
  subscribe(fn) {
    changes.add(fn)
    return () => changes.delete(fn)
  },
  push: { publicKey: null },
  dist: process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url)),
})

// No cookies, browser headers, CSRF token or redirects. Exercise only the
// expected local endpoint, even if a future regression changes the displayed URL.
function publish(url, key, id, name = event) {
  const body = JSON.stringify({ event: name, id, text: 'Sample order ' + id })
  return new Promise((resolve, reject) => {
    const req = request(
      url,
      {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
        timeout: 5000,
      },
      (res) => {
        res.on('error', reject)
        res.on('end', () => resolve(res.statusCode))
        res.resume()
      },
    )
    req.on('timeout', () => req.destroy(Error('Event timed out')))
    req.on('error', reject)
    req.end(body)
  })
}

let browser
try {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  browser = await (wk ? webkit : chromium).launch({ headless: true })
  for (const mobile of [false, true]) {
    const { threadId } = await runtime.action({
      type: 'createBot',
      name: mobile ? 'Allie' : 'Rae',
      order: ['claude'],
    })
    const routine = async () => (await runtime.snapshot()).routines.find((r) => r.threadId === threadId)
    const initial = calls.length
    const theme = mobile ? 'dark' : 'light'
    const page = await browser.newPage({
      viewport: mobile ? { width: 320, height: 568 } : { width: 1366, height: 860 },
      isMobile: mobile,
      hasTouch: mobile,
      colorScheme: theme,
      reducedMotion: 'reduce',
      serviceWorkers: 'block',
    })
    const network = []
    const secrets = []
    const faults = []
    page.setDefaultTimeout(6500)
    page.on('pageerror', () => faults.push('Page error'))
    await page.route('**/*', (route) => {
      const req = route.request()
      if (new URL(req.url()).origin !== origin) {
        faults.push('Unexpected off-origin request')
        return route.abort()
      }
      network.push([req.url(), req.headers(), req.postData()])
      return route.continue()
    })
    await page.addInitScript((theme) => {
      localStorage.setItem('rgos.preferences.v1', JSON.stringify({ theme }))
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          async writeText(text) {
            window.lastCopy = text
          },
        },
      })
    }, theme)

    const dialog = page.getByRole('dialog')
    const button = (name, parent = dialog) => parent.getByRole('button', { name, exact: true })
    const field = (name) => dialog.getByLabel(name, { exact: true })
    const instructions = dialog.getByRole('textbox', { name: 'Instructions', exact: true })
    const click = (target) => (mobile ? target.tap() : target.click())
    const composer = page.getByRole('textbox', { name: 'Message', exact: true })
    const card = dialog.getByRole('region', { name: title, exact: true })
    const active = dialog.getByRole('switch', { name: title, exact: true })
    const approve = dialog.getByRole('checkbox', { name: /Approve incoming events/ })
    const save = button('Save webhook')
    const open = async () => {
      await click(button('Chat tools', page))
      await click(page.getByRole('menuitem', { name: 'Routines', exact: true }))
      await expect(dialog).toHaveAccessibleName('Routines')
    }
    const copy = async (name) => {
      await page.evaluate(() => {
        window.lastCopy = undefined
      })
      await click(button(name))
      await page.waitForFunction(() => typeof window.lastCopy === 'string')
      return page.evaluate(() => window.lastCopy)
    }

    // Inspect credential exposure without printing keys in a failing assertion.
    async function privateState() {
      const device = await page.evaluate(() => [
        location.href,
        Object.entries(localStorage),
        Object.entries(sessionStorage),
        document.body.innerText,
        ...Array.from(document.querySelectorAll('input, textarea'), (el) => el.value),
      ])
      const state = JSON.stringify([device, events, network, calls, await runtime.snapshot()])
      assert(!secrets.some((s) => state.includes(s)), 'Webhook key leaked outside explicit reveal or copy')
    }

    async function capture(stage) {
      await privateState()
      const fits = await dialog.evaluate((node) => {
        const boxes = [
          node,
          ...node.querySelectorAll('.rp-body, .rp-card, .rp-form, button, input, textarea'),
        ]
        return boxes.every((el) => {
          const box = el.getBoundingClientRect()
          if (!box.width) return true
          const field = el.matches('input, textarea')
          return box.x >= -1 && box.right <= innerWidth + 1 && (field || el.scrollWidth <= el.clientWidth + 1)
        })
      })
      assert(fits, stage + ' clipped horizontally')
      if (process.env.RGOS_SCREENSHOTS)
        await page.screenshot({
          animations: 'disabled',
          path: process.env.RGOS_SCREENSHOTS + '/webhook-' + stage + (mobile ? '-phone.png' : '-desktop.png'),
        })
    }

    async function issue(replace) {
      await click(button(replace ? 'Replace key' : 'Create key'))
      const confirm = button(replace ? 'Confirm replacement' : 'Confirm creation')
      await expect(confirm).toBeVisible()
      await expect(button('Show key')).toHaveCount(0)
      const pending = page.waitForResponse(origin + '/api/routines/key')
      await click(confirm)
      const res = await pending
      assert.equal(res.status(), 200)
      assert.match(res.headers()['cache-control'], /no-store/)
      const { key } = await res.json()
      assert(typeof key === 'string' && /^rgwh_[A-Za-z0-9_-]{43}$/.test(key) && !secrets.includes(key))
      secrets.push(key)
      await expect(button('Show key')).toBeVisible()
      await capture(replace ? 'replaced' : 'created')
      assert((await copy('Copy webhook key')) === key)
      assert((await copy('Copy authorization header')) === 'Bearer ' + key)
      await click(button('Show key'))
      assert((await field('Webhook key').inputValue()) === key)
      assert((await field('Authorization header').inputValue()) === 'Bearer ' + key)
      await click(button('Hide key'))
      await privateState()
      return key
    }

    await page.goto(origin + '/n/' + threadId)
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
    await click(button('Chat tools', page))
    await click(page.getByRole('menuitem', { name: 'Settings', exact: true }))
    await expect(dialog.getByRole('switch', { name: 'Keep drafts on this device' })).toBeChecked()
    await expect(dialog.getByText('0 of 40 drafts')).toBeVisible()
    await page.keyboard.press('Escape')
    await composer.fill(draft)
    await expect(page.getByText('Draft saved on this device', { exact: true })).toBeVisible()
    await open()
    await click(button('New webhook'))
    await expect(save).toBeDisabled()
    await field('Name').fill(title)
    await instructions.fill(prompt)
    await field('Event name').fill('bad event')
    await expect(save).toBeDisabled()
    await field('Event name').fill('order.sent')
    await click(approve)
    await expect(save).toBeEnabled()
    await field('Event name').fill(event)
    await expect(approve).not.toBeChecked()
    await expect(save).toBeDisabled()
    await click(approve)
    assert.equal(await routine(), undefined)
    await capture('review')
    await click(save)
    await expect(dialog).toHaveAccessibleName('Webhook')
    const created = await routine()
    assert.equal(created.webhook.configured, false)
    assert.equal(created.webhook.event, event)
    const url = origin + '/api/hooks/' + created.id
    assert((await field('Webhook URL').inputValue()) === url)
    assert((await copy('Copy webhook URL')) === url)
    const example = dialog.locator('summary').filter({ hasText: 'Example request' })
    await click(example)
    assert.equal(JSON.parse(await dialog.locator('pre').innerText()).event, event)
    await capture('details')
    await click(example)
    const guide = dialog.locator('summary').filter({ hasText: 'Composio events' })
    await click(guide)
    await expect(dialog.getByText(/Match the event name to the exact trigger slug/)).toBeVisible()
    await click(guide)
    await click(button('Create key'))
    await click(button('Cancel'))
    assert(!(await routine()).webhook.configured)
    const first = await issue(false)
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect(composer).toHaveValue(draft)
    await privateState()

    assert.equal(await publish(url, 'rgwh_' + 'x'.repeat(43), 'wrong'), 401)
    assert.equal(await publish(url, first, 'filtered', 'order.sent'), 200)
    assert.equal(calls.length, initial)
    assert.equal(await publish(url, first, 'external-1'), 202)
    assert.equal(await publish(url, first, 'external-1'), 200)
    const answer = 'Order update ' + (initial + 1)
    await expect(page.getByRole('log')).toContainText(answer)
    await expect(composer).toHaveValue(draft)
    assert.equal(calls.length, initial + 1)
    assert.deepEqual(calls[initial].order, ['claude'])
    const input = calls[initial].input
    assert(input.includes(prompt) && input.includes('Sample order external-1') && !input.includes(draft))
    assert.equal(await publish(url, first, 'throttled'), 429)
    const saved = await routine()
    assert.equal(saved.history.length, 1)
    assert.equal(saved.history[0].event, true)
    await open()
    await expect(card).toContainText('Last · Completed')
    await click(card.locator('summary'))
    await expect(card).toContainText('Webhook ·')
    await capture('history')
    await click(button('View reply', card))
    await expect(page.locator('article[aria-current=location]')).toContainText(answer)
    await expect(composer).toHaveValue(draft)
    await privateState()
    await page.reload()
    await expect(composer).toHaveValue(draft)
    await privateState()
    await open()
    await expect(card).toContainText('Last · Completed')
    await click(active)
    await expect(active).not.toBeChecked()
    clock += 61000
    assert.equal(await publish(url, first, 'external-2'), 409)
    await click(button('Edit ' + title))
    await expect(button('Replace key')).toBeVisible()
    await expect(field('Webhook key')).toHaveCount(0)
    await expect(button('Copy webhook key')).toHaveCount(0)
    await privateState()
    await click(button('Edit webhook'))
    await expect(dialog).toHaveAccessibleName('Edit webhook')
    await expect(approve).not.toBeChecked()
    const changed = 'List the order number and its status.'
    await expect(instructions).toHaveValue(prompt)
    await instructions.fill(changed)
    await expect(save).toBeDisabled()
    await click(approve)
    await click(save)
    await expect(dialog).toHaveAccessibleName('Webhook')
    const second = await issue(true)
    assert((await routine()).paused)
    await click(button('Routines'))
    await click(active)
    await expect(active).toBeChecked()
    assert.equal(await publish(url, first, 'old-key'), 401)
    assert.equal(await publish(url, second, 'external-1'), 200)
    assert.equal(await publish(url, second, 'external-2'), 202)
    await expect.poll(async () => (await routine()).history.filter((r) => r.status === 'done').length).toBe(2)
    assert.equal(calls.length, initial + 2)
    assert(calls.at(-1).input.includes(changed))
    await click(button('Edit ' + title))
    await click(button('Remove webhook'))
    await expect(button('Confirm removal')).toBeVisible()
    assert((await routine()).webhook.configured)
    await click(button('Confirm removal'))
    await expect(dialog).toHaveAccessibleName('Routines')
    await expect(card).toHaveCount(0)
    assert.equal(await routine(), undefined)
    clock += 61000
    assert.equal(await publish(url, second, 'external-3'), 401)
    await click(button('Close'))
    await expect(page.getByRole('log')).toContainText(answer)
    await expect(page.getByRole('log')).toContainText('Order update ' + (initial + 2))
    await expect(composer).toHaveValue(draft)
    await privateState()
    assert.equal(calls.length, initial + 2)
    assert.deepEqual(faults, [])
    await page.close()
  }
  console.log(
    'PASS  Webhook approval, private key, real loopback delivery, filter, retry, history, drafts, pause, edit, rotation and removal at 320px and desktop in ' +
      (wk ? 'WebKit' : 'headless Chromium'),
  )
} finally {
  await browser?.close()
  server.closeAllConnections()
  server.close()
  runtime.close()
  storage.close()
  rmSync(directory, { recursive: true, force: true })
}
