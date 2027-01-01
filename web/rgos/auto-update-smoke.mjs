// Rhare OS updates itself: a disposable worker, made-up chats and a copy of the
// built app renamed into a "second version". No owner data and no network.
import { chromium, expect as strict } from '@playwright/test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { generateKeyPairSync, randomBytes, sign } from 'node:crypto'
import { once } from 'node:events'
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:https'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createAccess } from '../../rgos/server/access.mjs'
import { createApp } from '../../rgos/server/http.mjs'
import { createRuntime } from '../../rgos/server/runtime.mjs'
import { PROVIDERS } from '../../rgos/server/providers.mjs'

const directory = mkdtempSync(join(tmpdir(), 'rhare-update-'))
const source = process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url))
const dist = join(directory, 'dist')
cpSync(source, dist, { recursive: true })
const html = () => readFileSync(join(dist, 'index.html'), 'utf8')
const entry = () => /src="\/assets\/([^"]+\.js)"/.exec(html())[1]
assert(html().includes('Rhare OS'), 'Build with branding on before this test.')

// A real build renames every script that reaches the changed one, and the old
// names are gone from the server. Do the same to a copy of the finished build.
let version = 1
function deploy() {
  const label = '.v' + ++version + '.js'
  const assets = join(dist, 'assets')
  const names = new Map(
    readdirSync(assets)
      .filter((name) => name.endsWith('.js'))
      .map((name) => [name, name.replace(/(\.v\d+)?\.js$/, label)]),
  )
  for (const [before, after] of names) renameSync(join(assets, before), join(assets, after))
  for (const file of ['index.html', 'sw.js', ...[...names.values()].map((name) => 'assets/' + name)]) {
    const text = readFileSync(join(dist, file), 'utf8')
    let next = text.replace(/[\w.-]+\.js\b/g, (name) => names.get(name) ?? name)
    // The offline copy of the page has a revision that must change with it.
    if (file === 'sw.js') next = next.replace(/[0-9a-f]{32}/g, (id) => id.slice(0, 31) + (version % 10))
    if (next !== text) writeFileSync(join(dist, file), next)
  }
  assert(entry().endsWith(label))
  return entry()
}

// Other work on the same Mac can slow a page down.
const expect = strict.configure({ timeout: 15000 })
const listeners = new Set()
let hold
const runtime = createRuntime({
  path: join(directory, 'fixture.sqlite'),
  memoryOptions: { env: {} },
  availability: async () => Object.fromEntries(PROVIDERS.map((id) => [id, { ready: true }])),
  runWithFallback: async ([provider]) => {
    await hold?.promise
    return { provider, attempts: [], text: 'Sample answer.\n\n' + 'A made-up line of text. '.repeat(40) }
  },
  onChange: () => listeners.forEach((fn) => fn()),
})
const server = createApp({
  runtime,
  push: { publicKey: null },
  subscribe(fn) {
    listeners.add(fn)
    return () => listeners.delete(fn)
  },
  dist,
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
let browser
try {
  const { threadId } = await runtime.action({ type: 'createBot', name: 'Atlas', order: PROVIDERS })
  const send = async (n, wait = true) => {
    await runtime.action({ type: 'send', threadId, text: 'Question ' + n, requestId: 'fixture-' + n })
    if (wait) await expect.poll(async () => (await runtime.snapshot()).runs.every((r) => r.status === 'done')).toBe(true)
  }
  for (let n = 1; n <= 8; n++) await send(n)
  browser = await chromium.launch({ channel: 'chrome', headless: true })
  const errors = []
  const shots = process.env.RGOS_SCREENSHOTS
  if (shots) mkdirSync(shots, { recursive: true })
  const shot = async (page, name) => shots && page.screenshot({ path: join(shots, name + '.png') })

  async function open(serviceWorkers, { theme = 'dark', base = origin, id = threadId, ...options } = {}) {
    const context = await browser.newContext({ serviceWorkers, viewport: { width: 1000, height: 700 }, ...options })
    context.setDefaultTimeout(8000)
    context.on('weberror', (e) => errors.push(e.error().message))
    const page = await context.newPage()
    let loads = 0
    page.on('domcontentloaded', () => loads++)
    // Lets a test put the window in the background without real windows.
    await page.addInitScript((theme) => {
      localStorage['rgos.preferences.v1'] ??= JSON.stringify({ theme })
      let state = 'visible'
      Object.defineProperty(document, 'visibilityState', { get: () => state })
      Object.defineProperty(document, 'hidden', { get: () => state === 'hidden' })
      window.show = (value) => {
        state = value ? 'visible' : 'hidden'
        document.dispatchEvent(new Event('visibilitychange'))
      }
    }, theme)
    await page.goto(base + '/n/' + id)
    const field = page.getByRole('textbox', { name: 'Message', exact: true })
    await expect(field).toBeVisible()
    return {
      context,
      page,
      field,
      loads: () => loads,
      button: page.locator('.up-icon'),
      ready: page.getByRole('button', { name: 'Update ready', exact: true }),
      note: page.locator('.up-note'),
      look: () => page.evaluate(() => window.dispatchEvent(new Event('online'))),
      // Asking in the middle of the reload itself just means ask again.
      running: () =>
        page.evaluate(() => document.querySelector('script[type=module]').src.split('/').pop()).catch(() => ''),
      stays: async (ms = 5500) => {
        const n = loads
        await page.waitForTimeout(ms)
        assert.equal(loads, n, 'The window reloaded while it was busy.')
      },
    }
  }
  const scroll = (page) =>
    page.evaluate(() => {
      const stream = document.querySelector('.stream')
      const top = stream.getBoundingClientRect().top
      const turns = [...stream.querySelectorAll('.turn')]
      const turn = turns.find((t) => t.getBoundingClientRect().bottom > top)
      // Counted from the latest message, as older ones load in above at any time.
      return { index: turns.length - turns.indexOf(turn), offset: Math.round(turn.getBoundingClientRect().top - top) }
    })
  const wait = { timeout: 25000 }

  // 0. The finished page itself, opened fresh twice: no extra reload, no cloud.
  //    The same with its tags moved, and with an answer that makes no sense.
  for (const workers of ['block', 'allow'])
    for (let visit = 1; visit <= 2; visit++) {
      const w = await open(workers)
      for (let i = 0; i < 3; i++) {
        await w.look()
        await w.stays(3500)
      }
      await expect(w.button).toHaveCount(0)
      if (workers === 'block' && visit === 2) {
        const sheet = /<link rel="stylesheet"[^>]*>/.exec(html())[0]
        const plain = html().replace(sheet, '')
        for (const body of [
          plain,
          plain.replace('</head>', sheet + '</head>'),
          plain.replace('</body>', sheet + '</body>'),
          html().replace(/<script type="module"[^>]*><\/script>/, ''),
          '<!doctype html><title>Sign in</title><script src="/assets/other.js"></script>',
          '{}',
        ]) {
          await w.page.route('**/?fresh=*', (r) => r.fulfill({ contentType: 'text/html', body }))
          await w.look()
          await w.stays(3500)
          await expect(w.button).toHaveCount(0)
          await w.page.unroute('**/?fresh=*')
        }
      }
      assert.equal(w.loads(), 1)
      await w.context.close()
    }
  console.log('ok a fresh page stays put')

  // The first paint does not wait for the stylesheet, and the app never shows without it.
  for (const theme of ['dark', 'light']) {
    const context = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 1000, height: 700 } })
    const page = await context.newPage()
    await page.addInitScript((theme) => {
      localStorage['rgos.preferences.v1'] = JSON.stringify({ theme })
      window.drawn = []
      new MutationObserver(() => {
        if (window.drawn.length || !document.querySelector('#root > :not(svg)')) return
        const sheets = [...document.styleSheets].filter((s) => s.href?.includes('/assets/'))
        window.drawn.push(sheets.length > 0 && sheets.every((s) => s.cssRules.length > 0), performance.now())
      }).observe(document, { childList: true, subtree: true })
    }, theme)
    await page.route('**/assets/index-*.css', async (r) => {
      await new Promise((done) => setTimeout(done, 1500))
      await r.continue()
    })
    await page.goto(origin + '/n/' + threadId, { waitUntil: 'commit' })
    await expect(page.locator('.workspace')).toBeVisible()
    const seen = await page.evaluate(() => ({
      drawn: window.drawn,
      paint: performance.getEntriesByName('first-paint')[0]?.startTime,
    }))
    console.log('  first paint', theme, Math.round(seen.paint), 'ms, app', Math.round(seen.drawn[1]), 'ms, stylesheet held 1500 ms')
    assert.equal(seen.drawn[0], true, 'The app drew without its stylesheet.')
    await context.close()
  }

  // 1. Nothing going on (no service worker, as in the Mac window): it reloads
  //    by itself, once, and keeps the chat and the reader's place.
  {
    const w = await open('block')
    await w.page.locator('.stream').hover()
    await w.page.mouse.wheel(0, -900)
    await w.page.waitForTimeout(400)
    const place = await scroll(w.page)
    const next = deploy()
    await w.look()
    await expect.poll(w.running, wait).toBe(next)
    await expect(w.field).toBeVisible()
    await w.page.waitForTimeout(1800)
    const after = await scroll(w.page)
    assert.equal(after.index, place.index)
    assert(Math.abs(after.offset - place.offset) <= 2, JSON.stringify({ place, after }))
    assert.equal(new URL(w.page.url()).pathname, '/n/' + threadId)
    await w.look()
    await w.stays()
    assert.equal(w.loads(), 2)
    await expect(w.button).toHaveCount(0)
    await w.context.close()
    console.log('ok idle reload, same chat and place')
  }

  // 2. Typing: it waits, offers the button, and the text survives.
  {
    const w = await open('block')
    await w.field.fill('An unfinished thought')
    const next = deploy()
    await w.look()
    for (let i = 0; i < 8; i++) {
      await w.field.press('End')
      await w.field.pressSequentially('.')
      await w.page.waitForTimeout(1000)
    }
    assert.equal(w.loads(), 1)
    await expect(w.ready).toBeVisible()
    // Then it goes ahead when the window is put away.
    await w.page.evaluate(() => window.show(false))
    await expect.poll(w.running, wait).toBe(next)
    await expect(w.field).toHaveValue('An unfinished thought........')
    await expect(w.field).toBeFocused()
    await w.context.close()
    console.log('ok waits while typing, draft and focus restored')
  }

  // 3. An open dialog and a reply in progress both hold it back.
  {
    const w = await open('block')
    await w.page.locator('body').press('ControlOrMeta+Comma')
    await expect(w.page.getByRole('dialog')).toBeVisible()
    let next = deploy()
    await w.look()
    await w.stays()
    await w.page.evaluate(() => window.show(false))
    await w.stays(1500)
    await w.page.evaluate(() => window.show(true))
    await w.page.keyboard.press('Escape')
    await expect.poll(w.running, wait).toBe(next)
    await expect(w.field).toBeVisible()
    hold = Promise.withResolvers()
    await send(9, false)
    await expect(w.page.locator('.is-typing')).toBeVisible()
    next = deploy()
    await w.look()
    await w.stays()
    await expect(w.ready).toBeVisible()
    hold.resolve()
    hold = undefined
    await expect.poll(w.running, wait).toBe(next)
    // The button does it straight away.
    await expect(w.field).toBeVisible()
    hold = Promise.withResolvers()
    await send(10, false)
    await expect(w.page.locator('.is-typing')).toBeVisible()
    next = deploy()
    await expect(async () => {
      await w.look()
      await expect(w.button).toBeVisible({ timeout: 5000 })
    }).toPass(wait)
    await w.button.click()
    await expect.poll(w.running, wait).toBe(next)
    await expect(w.page.locator('.is-typing')).toBeVisible()
    hold.resolve()
    hold = undefined
    // The reply carried on and is all there.
    await expect(w.page.locator('.is-typing')).toHaveCount(0)
    await expect(w.page.locator('.stream').getByText('Sample answer.')).toHaveCount(10)
    await w.context.close()
    console.log('ok waits for a dialog and a reply, button restarts now and the reply finishes')
  }

  // 4. A host that keeps announcing a version it never serves: one try only.
  {
    const w = await open('block')
    await w.page.route('**/?fresh=*', (r) =>
      r.fulfill({ contentType: 'text/html', body: html().replaceAll(entry(), 'index-ghost.js') }),
    )
    await w.page.route('**/assets/index-ghost.js', (r) =>
      r.fulfill({ contentType: 'text/javascript', body: 'export {}' }),
    )
    await w.look()
    await expect.poll(w.loads, wait).toBe(2)
    await expect(w.field).toBeVisible()
    await w.look()
    const again = w.page.getByRole('button', { name: 'Update didn’t finish. Try again', exact: true })
    await expect(again).toBeVisible(wait)
    await w.page.waitForTimeout(700)
    await shot(w.page, 'failed')
    await w.look()
    await w.stays(8000)
    assert.equal(w.loads(), 2)
    // Trying again is one more reload, not a loop.
    await again.click()
    await expect.poll(w.loads, wait).toBe(3)
    await expect(w.field).toBeVisible()
    await w.look()
    await expect(again).toBeVisible(wait)
    await w.stays(5000)
    // A real version after that still installs.
    await w.page.unroute('**/?fresh=*')
    const next = deploy()
    await w.look()
    await expect.poll(w.running, wait).toBe(next)
    await w.context.close()
    console.log('ok no reload loop, manual button stays')
  }

  // 5. A half-copied deploy is not opened.
  {
    const w = await open('block')
    await w.page.route('**/?fresh=*', (r) =>
      r.fulfill({ contentType: 'text/html', body: html().replaceAll(entry(), 'index-missing.js') }),
    )
    await w.look()
    await w.stays()
    assert.equal(w.loads(), 1)
    await w.context.close()
    console.log('ok ignores an incomplete deploy')
  }

  // 6. The same with a service worker, at phone size.
  {
    const w = await open('allow', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
    await w.page.evaluate(() => navigator.serviceWorker.ready)
    await w.page.reload()
    await expect.poll(() => w.page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true)
    await expect(w.field).toBeVisible()
    const before = w.loads()
    const next = deploy()
    // Asking during the check at start-up only joins that one, so ask again.
    await expect(async () => {
      await w.look()
      await expect.poll(w.running, { timeout: 5000 }).toBe(next)
    }).toPass(wait)
    await expect(w.field).toBeVisible()
    assert.equal(await w.page.evaluate(async () => !!(await navigator.serviceWorker.getRegistration()).waiting), false)
    await w.look()
    await w.stays()
    assert.equal(w.loads(), before + 1)
    await w.context.close()
    console.log('ok service worker update')
  }

  // 7. The cloud button on Mac and phone, dark and light: it moves nothing, and
  //    one press comes back to the same chat, draft and place.
  const phone = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }
  for (const [size, theme] of [['mac', 'dark'], ['mac', 'light'], ['phone', 'dark'], ['phone', 'light']]) {
    const small = size === 'phone'
    const w = await open('block', { theme, ...(small && phone) })
    const draft = 'A draft for ' + size + ' ' + theme
    await w.page.locator('.stream').evaluate((el) => (el.scrollTop -= 900))
    await w.field.evaluate((el) => el.focus({ preventScroll: true }))
    await w.page.keyboard.type(draft)
    await expect(w.page.getByText('Draft saved on this device')).toBeAttached()
    const list = w.page.getByRole('button', { name: 'Conversations', exact: true })
    if (small) await list.click()
    await w.page.waitForTimeout(500)
    const place = await scroll(w.page)
    const boxes = () =>
      w.page.evaluate(() =>
        [...document.querySelectorAll('.sb-top button, .sb-foot button, .sb-foot .owner-face, .rail-list')]
          .filter((el) => !el.matches('.up-icon, .sb-profile'))
          .map((el) => JSON.stringify([el.getAttribute('aria-label'), el.getBoundingClientRect()])),
      )
    const before = await boxes()
    // Hold back the automatic update the way typing does.
    const typing = setInterval(() => void w.page.evaluate(() => window.dispatchEvent(new Event('pointerdown'))).catch(() => {}), 500)
    const next = deploy()
    // Asking during the check at start-up only joins that one, so ask again.
    await expect(async () => {
      await w.look()
      await expect(w.ready).toBeVisible({ timeout: 8000 })
    }).toPass(wait)
    await w.page.waitForTimeout(400)
    assert.deepEqual(await boxes(), before)
    const peers = await w.page.evaluate(() => {
      const read = (el) => {
        const { width, height, y } = el.getBoundingClientRect()
        const style = getComputedStyle(el), icon = getComputedStyle(el.querySelector('svg'))
        return [width, height, y, style.color, style.backgroundColor, icon.width, icon.strokeWidth, icon.fill]
      }
      const icon = document.querySelector('.up-icon')
      return [read(icon), read(icon.parentElement.querySelector('.sb-round:not(.up-icon, .sb-search, .sb-new)'))]
    })
    assert.deepEqual(peers[0], peers[1])
    if (!small) {
      await w.button.hover()
      await expect(w.page.locator('.hover-label')).toHaveText('Update ready')
    }
    await shot(w.page, `icon-${size}-${theme}`)
    clearInterval(typing)
    // Progress shows for as long as the server takes to answer.
    await w.page.route('**/?fresh=*', async (r) => {
      await new Promise((done) => setTimeout(done, 1200))
      await r.continue()
    })
    await w.button.click()
    await expect(w.button).toHaveAttribute('aria-busy', 'true')
    await expect(w.button).toHaveAccessibleName('Updating…')
    await shot(w.page, `working-${size}-${theme}`)
    await expect.poll(w.running, wait).toBe(next)
    await expect(w.field).toHaveValue(draft)
    await w.page.waitForTimeout(1800)
    const after = await scroll(w.page)
    assert.equal(after.index, place.index)
    assert(Math.abs(after.offset - place.offset) <= 2, JSON.stringify({ place, after }))
    assert.equal(new URL(w.page.url()).pathname, '/n/' + threadId)
    await expect(w.button).toHaveCount(0)
    assert.equal(w.loads(), 2)
    if (small) {
      await expect(w.page.locator('.workspace')).toHaveClass(/drawer-open/)
      await w.page.getByRole('button', { name: 'Close chat list' }).click({ position: { x: 370, y: 400 } })
    }
    await w.field.fill('')
    await expect(w.page.getByText('Draft saved on this device')).toHaveCount(0)
    await w.context.close()
    console.log('ok cloud button', size, theme)
  }

  // 8. The profile menu has the same action. The collapsed sidebar has the button.
  {
    const w = await open('block')
    await w.page.getByRole('button', { name: 'Toggle compact sidebar' }).click()
    hold = Promise.withResolvers()
    await send(11, false)
    await expect(w.page.locator('.is-typing')).toBeVisible()
    let next = deploy()
    await w.look()
    await expect(w.ready).toBeVisible(wait)
    await w.page.waitForTimeout(400)
    await shot(w.page, 'icon-collapsed')
    await w.page.getByRole('button', { name: 'Toggle compact sidebar' }).click()
    await w.page.getByRole('button', { name: 'You, profile menu' }).click()
    const row = w.page.getByRole('menuitem', { name: 'New update available' })
    await expect(row).toBeVisible()
    await w.page.waitForTimeout(300)
    await shot(w.page, 'menu')
    await row.click()
    await expect.poll(w.running, wait).toBe(next)
    assert.equal(w.loads(), 2)
    hold.resolve()
    hold = undefined
    await expect(w.page.locator('.is-typing')).toHaveCount(0)

    // 9. No answer from the server: it says so, nothing reloads, and it works again.
    await w.page.evaluate(() => {
      const press = () => window.dispatchEvent(new Event('pointerdown'))
      press()
      window.busy = setInterval(press, 500)
    })
    next = deploy()
    await w.look()
    await expect(w.ready).toBeVisible(wait)
    await w.page.route('**/?fresh=*', (r) => r.abort())
    await w.button.click()
    await expect(w.note).toHaveText('Can’t reach the server. Try again.')
    await w.page.waitForTimeout(700)
    await shot(w.page, 'unreachable')
    await w.page.evaluate(() => clearInterval(window.busy))
    await w.stays(6000)
    await w.button.click()
    await expect(w.button).toHaveAttribute('data-phase', 'failed')
    assert.equal(w.loads(), 2)
    await w.page.unroute('**/?fresh=*')
    await w.button.click()
    await expect.poll(w.running, wait).toBe(next)
    await expect(w.field).toBeVisible()
    await w.stays()
    assert.equal(w.loads(), 3)
    await w.context.close()
    console.log('ok menu row, and an unreachable server recovers')
  }

  // 10. A file picker holds everything back until it reports, and not for good.
  {
    const w = await open('block')
    const pick = async () => {
      const chooser = w.page.waitForEvent('filechooser')
      await w.page.getByLabel('Choose attachments').evaluate((el) => el.click())
      return chooser
    }
    let chooser = await pick()
    let next = deploy()
    await w.look()
    await w.stays(12000)
    // Leaving for the camera does not count as being away.
    await w.page.evaluate(() => window.show(false))
    await w.stays(1500)
    await w.page.evaluate(() => window.show(true))
    await w.button.click()
    await expect(w.note).toHaveText('Waiting for your file')
    await w.page.waitForTimeout(700)
    await shot(w.page, 'waiting')
    // Typing after the press is not interrupted either.
    await w.field.focus()
    await chooser.setFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('Made-up notes') })
    for (let i = 0; i < 6; i++) {
      await w.page.keyboard.type('x')
      await w.page.waitForTimeout(800)
    }
    assert.equal(w.loads(), 1)
    await expect.poll(w.running, wait).toBe(next)
    await expect(w.field).toHaveValue('xxxxxx')
    await expect(w.page.locator('.file-chip')).toContainText('notes.txt')
    await w.field.fill('')
    await w.page.getByRole('button', { name: 'Remove notes.txt' }).click()
    await expect(w.page.getByText('Draft saved on this device')).toHaveCount(0)
    // Cancelled.
    chooser = await pick()
    next = deploy()
    await w.look()
    await w.stays(5000)
    await w.page.getByLabel('Choose attachments').evaluate((el) => el.dispatchEvent(new Event('cancel', { bubbles: true })))
    await expect.poll(w.running, wait).toBe(next)
    await expect(w.field).toBeVisible()
    // Closed without a word: the window has focus again.
    await pick()
    next = deploy()
    await w.look()
    await w.stays(5000)
    await w.page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect.poll(w.running, { timeout: 40000 }).toBe(next)
    await w.context.close()
    // Nothing at all: it gives up after ten minutes.
    const late = await open('block')
    await late.page.clock.install()
    await late.page.reload()
    await expect(late.field).toBeVisible()
    await late.page.waitForTimeout(3000)
    const chooser2 = late.page.waitForEvent('filechooser')
    await late.page.getByLabel('Choose attachments').evaluate((el) => el.click())
    await chooser2
    next = deploy()
    await late.look()
    await expect(late.ready).toBeVisible(wait)
    await late.page.clock.fastForward('09:00')
    await late.stays(4000)
    await late.page.clock.fastForward('01:10')
    await expect.poll(late.running, wait).toBe(next)
    await late.context.close()
    console.log('ok waits for a file picker, with a limit')
  }

  // 11. Asking whether it is safe never leaves a photo preview blank.
  {
    const w = await open('block')
    const photo = await w.page.evaluate(async () => {
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = 400
      canvas.getContext('2d').fillRect(0, 0, 400, 400)
      const blob = await new Promise((done) => canvas.toBlob(done))
      // Slow previews, and something else that asks the updater to wait.
      const draw = window.createImageBitmap
      window.createImageBitmap = async (...a) => {
        await new Promise((done) => setTimeout(done, 2500))
        return draw(...a)
      }
      window.asked = 0
      window.veto = (event) => {
        if (event.isTrusted) return
        window.asked++
        event.preventDefault()
      }
      window.addEventListener('beforeunload', window.veto)
      return [...new Uint8Array(await blob.arrayBuffer())]
    })
    const next = deploy()
    await w.look()
    await w.page.getByLabel('Choose attachments').setInputFiles(
      [1, 2, 3].map((n) => ({ name: n + '.png', mimeType: 'image/png', buffer: Buffer.from(photo) })),
    )
    await expect.poll(() => w.page.evaluate(() => window.asked), wait).toBeGreaterThan(1)
    await expect(w.page.locator('.batch-thumb canvas')).toHaveCount(3)
    await expect(w.page.locator('.batch-thumb canvas[data-ready]')).toHaveCount(3)
    await w.page.evaluate(() => window.removeEventListener('beforeunload', window.veto))
    await expect.poll(w.running, wait).toBe(next)
    await expect(w.page.locator('.batch-thumb canvas[data-ready]')).toHaveCount(3)
    await w.page.getByRole('button', { name: 'Remove all' }).click()
    await w.page.getByRole('dialog').getByRole('button', { name: /remove/i }).last().click()
    await expect(w.page.locator('.file-chip')).toHaveCount(0)
    await w.context.close()
    console.log('ok photo previews are left alone')
  }

  // 12. Old files leave the worker's cache. The version before and the offline start stay.
  {
    const w = await open('allow')
    await w.page.evaluate(() => navigator.serviceWorker.ready)
    await w.page.reload()
    await expect.poll(() => w.page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true)
    const kept = () =>
      w.page.evaluate(async () => {
        const names = (await (await caches.open('fos-assets-v1')).keys()).map((r) => new URL(r.url).pathname)
        return names.filter((name) => name.endsWith('.js')).map((name) => Number(/\.v(\d+)\.js$/.exec(name)?.[1]))
      })
    let old
    for (let n = 0; n < 4; n++) {
      // One tab stays open on the version before last, too busy to update.
      if (n === 3) {
        old = await w.context.newPage()
        await old.goto(w.page.url())
        await expect(old.getByRole('textbox', { name: 'Message', exact: true })).toBeVisible()
      }
      const next = deploy()
      // Asking during the check at start-up only joins that one, so ask again.
      await expect(async () => {
        await w.look()
        await expect.poll(w.running, { timeout: 5000 }).toBe(next)
      }).toPass(wait)
      await expect(w.field).toBeVisible()
      await expect.poll(async () => Math.min(...(await kept())), wait).toBeGreaterThanOrEqual(n ? version - 1 : 0)
      const versions = new Set(await kept())
      assert(versions.has(version), 'The updater’s own check goes through this cache.')
      if (n) assert.deepEqual([...versions].sort((a, b) => a - b), [version - 1, version])
    }
    const oldEntry = await old.evaluate(() => document.querySelector('script[type=module]').src).catch(() => '')
    assert.equal(await old.evaluate(async (url) => (await fetch(url)).ok, oldEntry), true)
    await old.close()
    await w.context.setOffline(true)
    await w.page.reload()
    await expect(w.page.locator('#root')).not.toBeEmpty()
    assert.equal(await w.running(), entry())
    await w.context.close()
    console.log('ok old cached files are removed')
  }

  // 12b. Two open tabs find the update at the same moment. Chrome can then leave
  //      the new worker waiting for good, so this repeats. Both must end on the
  //      new version, never blank and without a reload loop.
  {
    const w = await open('allow')
    await w.page.evaluate(() => navigator.serviceWorker.ready)
    await w.page.reload()
    await expect.poll(() => w.page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true)
    const script = (page) =>
      page.evaluate(() => document.querySelector('script[type=module]').src.split('/').pop()).catch(() => '')
    for (let round = 0; round < 8; round++) {
      const other = await w.context.newPage()
      let loads = 0
      other.on('domcontentloaded', () => loads++)
      await other.goto(w.page.url())
      await expect(other.getByRole('textbox', { name: 'Message', exact: true })).toBeVisible()
      const before = w.loads()
      const next = deploy()
      await expect(async () => {
        await w.look()
        await expect.poll(async () => [await w.running(), await script(other)], { timeout: 5000 }).toEqual([next, next])
      }).toPass(wait)
      await expect(w.field).toBeVisible()
      assert(w.loads() - before <= 3 && loads <= 4, JSON.stringify({ first: w.loads() - before, second: loads - 1 }))
      await other.close()
    }
    await w.context.close()
    console.log('ok two open tabs both update')
  }

  // 12c. The new worker does not take over in time. The page tries once more by
  //      itself, keeps the unsent text, and then stops and shows the button.
  for (const lost of [1, 9]) {
    const w = await open('allow')
    await w.page.evaluate(() => navigator.serviceWorker.ready)
    await w.page.addInitScript((lost) => {
      const post = ServiceWorker.prototype.postMessage
      ServiceWorker.prototype.postMessage = function (message, ...rest) {
        const n = Number(sessionStorage.lost ?? 0)
        if (message?.kind === 'skip-waiting' && n < lost) sessionStorage.lost = n + 1
        else post.call(this, message, ...rest)
      }
    }, lost)
    await w.page.reload()
    await expect.poll(() => w.page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true)
    await w.field.fill('Still here')
    await expect(w.page.locator('.dr-saved[aria-busy="false"]')).toHaveText('Draft saved on this device')
    const old = await w.running()
    const before = w.loads()
    const next = deploy()
    const ask = () => w.page.evaluate(() => (window.show(true), window.show(false))).catch(() => {})
    if (lost === 1) {
      await expect(async () => {
        await ask()
        await expect.poll(w.running, { timeout: 3000 }).toBe(next)
      }).toPass({ timeout: 40000 })
    } else {
      const again = w.page.getByRole('button', { name: 'Update didn’t finish. Try again', exact: true })
      await expect(async () => {
        await ask()
        await expect(again).toBeVisible({ timeout: 3000 })
      }).toPass({ timeout: 40000 })
      await ask()
      await w.stays(8000)
      assert.equal(await w.running(), old)
    }
    assert.equal(w.loads(), before + 2)
    await expect(w.field).toHaveValue('Still here')
    await w.context.close()
  }
  console.log('ok a worker that never takes over: one more try, no loop, draft kept')

  // 12d. The page arrives without its app: one more load, and never a loop.
  for (const times of [1, 9]) {
    const w = await open('block')
    let missing = 0
    const before = w.loads()
    await w.page.route('**/assets/' + entry(), (r) => (missing++ < times ? r.fulfill({ status: 404, body: '' }) : r.continue()))
    await w.page.reload()
    await expect.poll(w.loads, wait).toBe(before + 2)
    if (times === 1) await expect(w.field).toBeVisible()
    await w.stays(4000)
    await w.context.close()
  }
  console.log('ok a page without its app loads once more')

  // 13. An update restarts the hosted worker as well. The owner is signed in
  //     again without noticing, and the unsent message is still there.
  {
    const at = (name) => join(directory, name)
    const subject = ['-days', '1', '-keyout', at('key.pem'), '-out', at('cert.pem'), '-subj', '/CN=localhost']
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', ...subject], { stdio: 'ignore' })
    const team = 'demo.cloudflareaccess.com', audience = 'a'.repeat(64), email = 'owner@example.test'
    const signer = generateKeyPairSync('rsa', { modulusLength: 2048 })
    const jwks = { keys: [{ ...signer.publicKey.export({ format: 'jwk' }), kid: 'one' }] }
    const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url')
    const now = Math.floor(Date.now() / 1000)
    const claims = { iss: 'https://' + team, aud: [audience], type: 'app', email, iat: now - 10, exp: now + 3600, nonce: 'one' }
    const body = encode({ alg: 'RS256', kid: 'one' }) + '.' + encode(claims)
    const assertion = body + '.' + sign('RSA-SHA256', Buffer.from(body), signer.privateKey).toString('base64url')
    const secret = randomBytes(32).toString('hex')
    let port = 0
    async function start() {
      const secure = createServer({ key: readFileSync(at('key.pem')), cert: readFileSync(at('cert.pem')) })
      secure.listen(port, '127.0.0.1')
      await once(secure, 'listening')
      port = secure.address().port
      createApp({
        server: secure,
        origin: 'https://127.0.0.1:' + port,
        secret,
        access: createAccess({ team, audience, email }, { path: at('signed-out.json'), load: async () => jwks }),
        runtime,
        push: { publicKey: null },
        subscribe(fn) {
          listeners.add(fn)
          return () => listeners.delete(fn)
        },
        dist,
      })
      return async () => {
        const closed = once(secure, 'close')
        secure.close()
        secure.closeAllConnections()
        await closed
      }
    }
    let stop = await start()
    const w = await open('block', {
      base: 'https://127.0.0.1:' + port,
      ignoreHTTPSErrors: true,
      extraHTTPHeaders: { 'cf-access-jwt-assertion': assertion },
    })
    let text = ''
    for (const way of ['pressed', 'put away']) {
      await w.field.click()
      await w.page.keyboard.press('End')
      await w.page.keyboard.type(way + ' ')
      text += way + ' '
      await expect(w.page.locator('.dr-saved[aria-busy="false"]')).toHaveText('Draft saved on this device')
      const typing = setInterval(() => void w.page.evaluate(() => window.dispatchEvent(new Event('pointerdown'))).catch(() => {}), 400)
      await stop()
      const next = deploy()
      stop = await start()
      if (way === 'pressed') {
        await expect(async () => {
          await w.look()
          await expect(w.ready).toBeVisible({ timeout: 6000 })
        }).toPass(wait)
        clearInterval(typing)
        await w.button.click()
      } else {
        clearInterval(typing)
        await w.look()
        await w.page.evaluate(() => window.show(false))
      }
      await expect(async () => {
        if (await w.page.evaluate(() => document.visibilityState === 'visible')) await w.look()
        assert.equal(await w.running(), next)
      }).toPass(wait)
      await expect(w.field).toHaveValue(text)
    }
    await w.context.close()
    await stop()
    console.log('ok the draft survives an update that restarts the server')
  }
  assert.deepEqual(errors, [])
  console.log('auto-update smoke passed')
} finally {
  await browser?.close()
  server.close()
  server.closeAllConnections()
  runtime.close?.()
  rmSync(directory, { recursive: true, force: true })
}
process.exit(0)
