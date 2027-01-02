// The plan usage rings in the sidebar and the Usage page in Settings, which
// share one reading. Made-up plans and a loopback port. No account is touched.
//   RGOS_TEST_DIST=/built/app node web/rgos/usage-rings-smoke.mjs
import { chromium, expect as strict } from '@playwright/test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createApp } from '../../rgos/server/http.mjs'
import { PROVIDERS } from '../../rgos/server/providers.mjs'
import { createRuntime } from '../../rgos/server/runtime.mjs'

const expect = strict.configure({ timeout: 8000 })
const HOUR = 3600000
let on, gate, broken, samples
const reads = []
const errors = []
const runtime = createRuntime({
  path: ':memory:',
  memoryOptions: { env: {} },
  availability: async () => Object.fromEntries(PROVIDERS.map((id) => [id, { ready: on.has(id) }])),
  runWithFallback: () => assert.fail('No model is asked'),
})
const row = (label, usedPercent, windowMinutes, hours) => ({ label, usedPercent, windowMinutes, resetsAt: Date.now() + hours * HOUR })
const subscriptions = {
  status: () => ({
    canLaunch: false,
    providers: PROVIDERS.map((id) => ({ id, client: id, installed: on.has(id), enabled: on.has(id), managed: true, model: '', needsModel: false, installUrl: 'https://example.invalid/' })),
  }),
  async usage(id, refresh) {
    reads.push(id + (refresh ? ' again' : ''))
    await gate?.promise
    if (broken) throw Error('PRIVATE_DIAGNOSTIC')
    const windows = samples?.[id] ?? {
      claude: [row('5 hours', refresh ? 55 : 42, 300, 3.2), row('Weekly', 18, 10080, 80), row('Weekly · Opus', 97, 10080, 80)],
      chatgpt: [row('5 hours', 95, 300, 1.1), row('Weekly', 61, 10080, 50)],
      gemini: [],
      grok: [{ label: 'Monthly', usedPercent: 74, resetsAt: Date.now() + 480 * HOUR }],
    }[id]
    return { checkedAt: Date.now(), windows }
  },
}
const server = createApp({
  runtime, subscriptions, subscribe: () => () => {}, push: { publicKey: null },
  dist: process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url)),
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
on = new Set()
runtime.saveOwner({ name: 'Casey Morgan' })
for (const name of ['Atlas', 'Robin', 'Everett', 'Quinn', 'Alex', 'Drafts', 'Summer', 'Reader', 'Alina', 'Jules', 'Avery', 'Sam', 'Nova', 'Evan', 'Sage', 'Luna', 'Atlas Studio', 'Luca'])
  await runtime.action({ type: 'createBot', name, order: PROVIDERS })
const bot = await runtime.action({ type: 'createBot', name: 'River', order: PROVIDERS })

let browser
async function check(phone) {
  const size = phone ? 'phone' : 'mac'
  const context = await browser.newContext({
    viewport: phone ? { width: 402, height: 874 } : { width: 1280, height: 860 },
    isMobile: phone, hasTouch: phone, colorScheme: 'dark', locale: 'en-US', serviceWorkers: 'block', reducedMotion: 'reduce',
  })
  await context.route('**/*', (route) => (new URL(route.request().url()).origin === origin ? route.continue() : route.abort()))
  const page = await context.newPage()
  page.on('pageerror', (error) => errors.push(error.message))
  const plans = page.locator('.usage-rings .ur-plan')
  const ring = (name) => page.getByRole('button', { name: new RegExp('^' + name + ' plan: ') })
  const open = async (...ids) => {
    on = new Set(ids)
    reads.length = 0
    await page.goto('about:blank')
    await page.goto(origin + '/n/' + bot.threadId)
    if (phone) await page.getByRole('button', { name: 'Conversations', exact: true }).tap()
    await expect(page.locator('.sb-profile')).toBeInViewport()
  }
  const press = (target) => (phone ? target.tap() : target.click())
  // The share of each ring that is filled, outer ring first, as drawn.
  const drawn = (name) => ring(name).locator('.ur-fill').evaluateAll((all) =>
    all.map((el) => [+el.getAttribute('r') > 15 ? 'outer' : 'inner', parseFloat(el.getAttribute('stroke-dasharray')), el.hasAttribute('data-full'), getComputedStyle(el).transitionDuration]))

  // Nothing connected: nothing shown, nothing read.
  await open()
  await expect(plans).toHaveCount(0)
  await expect(page.locator('.usage-rings')).toHaveCount(0)
  assert.deepEqual(reads, [])

  // The list never waits for a reading.
  gate = Promise.withResolvers()
  await open('chatgpt', 'claude')
  await expect(page.locator('.roster').getByText('River', { exact: true })).toBeVisible()
  await expect(ring('Claude')).toHaveAccessibleName('Claude plan: checking usage')
  await expect(ring('Claude').locator('.ur-track')).toHaveCount(2)
  await expect(ring('Claude').locator('.ur-fill')).toHaveCount(0)
  gate.resolve()
  gate = undefined
  await expect(ring('Claude')).toHaveAccessibleName('Claude plan: 42% of 5 hours used, 18% of the week')
  await expect(ring('ChatGPT')).toHaveAccessibleName('ChatGPT plan: 95% of 5 hours used, 61% of the week')
  assert.match(await plans.first().getAttribute('aria-label'), /^ChatGPT/, 'ChatGPT before Claude')
  assert.deepEqual(await drawn('Claude'), [['outer', 18, false, '0s'], ['inner', 42, false, '0s']])
  assert.deepEqual(await drawn('ChatGPT'), [['outer', 61, false, '0s'], ['inner', 95, true, '0s']])
  const colors = await ring('ChatGPT').locator('.ur-fill').evaluateAll((all) => all.map((el) => getComputedStyle(el).stroke))
  assert.notEqual(colors[0], colors[1], 'Nearly used up has a color of its own')
  assert.deepEqual(reads.toSorted(), ['chatgpt', 'claude'])

  const shot = async (name, mode = size) => {
    if (!process.env.RGOS_SHOTS) return
    await mkdir(process.env.RGOS_SHOTS, { recursive: true })
    await page.screenshot({ path: join(process.env.RGOS_SHOTS, name + '-' + mode + '.png'), animations: 'disabled' })
  }
  // The conversation list owns its scroll. The footer never overlaps it.
  const layout = async () => {
    const found = await page.evaluate(() => {
      const box = (el) => el.getBoundingClientRect().toJSON()
      const name = document.querySelector('.sb-profile > span:last-child')
      const foot = document.querySelector('.sb-foot')
      const list = document.querySelector('.rail-list')
      const buttons = [...foot.querySelectorAll('button')].filter((el) => el.offsetWidth)
      const before = box(foot)
      const start = list.scrollTop
      list.scrollTop = list.scrollHeight
      const end = list.scrollTop
      const after = box(foot)
      list.scrollTop = start
      return {
        controls: buttons.map(box),
        rings: buttons.filter((el) => el.matches('.ur-plan')).map(box),
        names: buttons.map((el) => el.getAttribute('aria-label')),
        narrow: !document.querySelector('.workspace.expanded'),
        list: box(list),
        fade: getComputedStyle(list).maskImage,
        scroll: end > 0 && before.y === after.y,
        ellipsis: getComputedStyle(name).textOverflow === 'ellipsis',
        wide: document.documentElement.scrollWidth - innerWidth,
      }
    })
    const { rings, controls, narrow, names } = found
    assert.equal(rings.length, on.size === 4 ? 2 : on.size)
    const owner = names.findIndex((item) => /, (settings|profile menu)$/.test(item))
    assert.ok(owner >= 0)
    assert.equal(names[owner + 1], 'Connect apps')
    if (on.size > 1) {
      assert.match(names[owner + 2], /^ChatGPT plan:/)
      assert.match(names[owner + 3], /^Claude plan:/)
    }
    if (on.size === 4) assert.equal(names[owner + 4], 'Usage for 2 more plans')
    if (names.some((item) => /update/i.test(item))) assert.match(names.at(-1), /update/i)
    const size = page.viewportSize()
    assert.ok(found.wide <= 0 && found.ellipsis, 'Profile names should ellipsize')
    assert.ok(found.scroll && found.fade !== 'none', 'List scroll/fade is missing')
    for (const [i, a] of controls.entries()) {
      assert.ok(a.left >= 0 && a.right <= found.list.right + 1 && a.bottom <= size.height, 'A button is clipped')
      assert.ok(a.top >= found.list.bottom - 0.5, 'Something covers the list')
      if (i >= owner) assert.ok(Math.abs(a.height - controls[owner].height) < 1, 'Different control heights')
      if (!i) continue
      const b = controls[i - 1]
      if (narrow) {
        assert.ok(a.top >= b.bottom - 0.5, 'Buttons overlap in the column')
        assert.ok(Math.abs(a.left + a.width / 2 - b.left - b.width / 2) < 1, 'Column is off center')
      } else {
        assert.ok(a.left >= b.right - 0.5, 'Buttons overlap in the row')
        assert.ok(Math.abs(a.top + a.height / 2 - b.top - b.height / 2) < 1, 'Row is off center')
      }
    }
    return found
  }
  const two = await layout()
  await shot('sidebar-2')
  const toggle = async (narrow) => {
    await page.keyboard.press('ControlOrMeta+b')
    await expect(page.locator('.workspace.expanded')).toHaveCount(narrow ? 0 : 1)
  }
  const checkColumns = async (capture = false) => {
    await layout()
    if (capture) await shot('sidebar-4')
    if (!phone) {
      await toggle(true)
      await layout()
      if (capture) await shot('sidebar-4', 'compact')
      await toggle(false)
    }
  }

  if (!phone) {
    const card = page.locator('.ur-card')
    await ring('ChatGPT').hover()
    await expect(card).toBeVisible()
    assert.ok((await card.boundingBox()).x > two.rings[0].right, 'The card opens to the right')
    await expect(card).toHaveText('ChatGPT5-hour limit95% usedResets in 1 hr 6 minWeekly limit61% used' + (await card.locator('small').last().innerText()))
    await expect(card.locator('small').last()).toHaveText(/^Resets \w{3} \d/)
    await expect(page.locator('.hover-label')).toHaveCount(0)
    await page.mouse.move(700, 300)
    await expect(card).toHaveCount(0)
    // The keyboard gets the same card.
    await page.locator('.sb-profile').focus()
    await page.keyboard.press('Tab')
    await page.keyboard.press('Tab')
    await expect(ring('ChatGPT')).toBeFocused()
    await expect(card).toContainText('ChatGPT')
    await page.mouse.click(700, 300)
    // Narrow sidebar: one below the other, inside it.
    await toggle(true)
    await expect(plans).toHaveCount(2)
    const narrow = await layout()
    await shot('sidebar-2', 'compact')
    assert.ok(narrow.rings.every((one) => one.left >= 0 && one.right <= 88))
    await ring('Claude').hover()
    await expect(card).toContainText('Weekly · Opus97% used')
    await page.mouse.move(700, 300)
    await toggle(false)
  }

  // A press opens the same reading in Settings, without asking again.
  await press(ring('Claude'))
  const dialog = page.getByRole('dialog', { name: 'Usage', exact: true })
  const plan = (name) => dialog.getByRole('region', { name: name + ' usage', exact: true })
  await expect(plan('Claude').getByRole('progressbar')).toHaveCount(3)
  await expect(plan('ChatGPT').getByRole('progressbar')).toHaveCount(2)
  await expect(plan('Claude').getByRole('heading')).toHaveText('Claude')
  await expect(dialog.locator('.pu-section > .rp-card')).toHaveCount(2)
  await expect(plan('Claude').locator('.pu-meter[data-full]')).toHaveCount(1)
  await expect(plan('ChatGPT').locator('time').first()).toHaveText('Resets in 1 hr 6 min')
  const page1 = await plan('Claude').evaluate((el) => {
    const middle = (node) => { const { top, bottom } = node.getBoundingClientRect(); return (top + bottom) / 2 }
    const meter = el.querySelector('.pu-meter')
    return {
      tilt: Math.abs(middle(el.querySelector('.provider-logo')) - middle(el.querySelector('h3'))),
      bar: meter.querySelector('.pu-track').offsetWidth / meter.offsetWidth,
      wide: el.parentElement.scrollWidth - el.parentElement.clientWidth,
      small: [...el.querySelectorAll('.pu-top > :is(a, button)')].map((node) => node.offsetHeight),
    }
  })
  assert.ok(page1.tilt < 1, 'The name is not level with its logo: ' + page1.tilt)
  assert.ok(page1.wide <= 0)
  if (phone) assert.ok(page1.bar > 0.99 && page1.small.every((height) => height >= 44), JSON.stringify(page1))
  assert.deepEqual(reads.toSorted(), ['chatgpt', 'claude'], 'Settings asked again')
  // Refreshing there also moves the ring.
  await press(plan('Claude').getByRole('button', { name: 'Refresh Claude usage' }))
  await expect(plan('Claude').getByRole('progressbar').first()).toHaveAttribute('aria-valuenow', '55')
  await expect(page.locator('.ur-plan:has(.provider-logo.claude)')).toHaveAttribute('aria-label', 'Claude plan: 55% of 5 hours used, 18% of the week')
  assert.deepEqual(reads.toSorted(), ['chatgpt', 'claude', 'claude again'])
  // Coming back to the app does not ask early either.
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await page.waitForTimeout(300)
  assert.equal(reads.length, 3)

  // All four. Gemini has no reading, and Grok only a monthly window.
  await open('claude', 'chatgpt', 'gemini', 'grok')
  await expect(plans.nth(2)).toHaveAttribute('aria-label', 'Gemini plan: no usage reported')
  await expect(plans.nth(2).locator('.ur-track')).toHaveCount(2)
  await expect(plans.nth(2).locator('.ur-fill')).toHaveCount(0)
  await expect(plans.nth(3)).toHaveAttribute('aria-label', 'Grok plan: 74% of the month used')
  await expect(page.locator('.ur-more')).toHaveText('+2')
  await checkColumns(true)
  // An update and the overflow button share the footer. Keep the cloud
  // after the rings, including in the compact column and on a small phone.
  const asset = '/assets/check-footer.js'
  const release = url => url.origin === origin &&
    (url.pathname === asset || url.pathname === '/api/update' || (url.pathname === '/' && url.searchParams.has('fresh')))
  await page.route(release, route => {
    const { pathname } = new URL(route.request().url())
    if (pathname === asset) return route.fulfill({ contentType: 'application/javascript', body: '// ready' })
    if (pathname === '/api/update') return route.fulfill({ json: { release: asset, requested: false } })
    return route.fulfill({ contentType: 'text/html', body: '<script type="module" src="' + asset + '"></script>' })
  })
  const cloud = page.locator('.sb-foot .up-icon')
  await expect.poll(async () => {
    await page.evaluate(() => window.dispatchEvent(new Event('online')))
    return cloud.isVisible()
  }).toBe(true)
  const checkCloud = async () => {
    await expect(cloud).toHaveCSS('background-color', 'rgb(64, 136, 236)')
    await expect(cloud).toHaveCSS('border-radius', '50%')
    await expect(page.locator('.sb-profile .up-dot')).toBeVisible()
    await layout()
  }
  await checkCloud()
  if (!phone) {
    await toggle(true)
    await checkCloud()
    await toggle(false)
  }
  const original = page.viewportSize()
  await page.setViewportSize(phone ? { width: 320, height: 568 } : { width: 720, height: 520 })
  await checkColumns()
  await page.setViewportSize(original)
  await page.unroute(release)
  await press(page.locator('.ur-more'))
  await expect(plan('Grok').getByRole('progressbar')).toHaveAttribute('aria-valuenow', '74')
  await expect(plan('Gemini').getByRole('progressbar')).toHaveCount(0)
  await expect(dialog.locator('.pu-plan')).toHaveCount(4)
  await open('claude', 'chatgpt', 'gemini')
  await expect(plans).toHaveCount(3)
  await checkColumns()

  // The profile row and phone Settings use the same per-plan readings.
  const summary = phone ? page.locator('.rg-phone-settings [data-tab="Usage"]') : page.getByRole('menuitem', { name: /^Usage/ })
  const entries = summary.locator('.ur-entry')
  const menu = async (...ids) => {
    await open(...ids)
    await press(page.locator('.sb-profile'))
    await expect(summary).toBeInViewport()
    await expect(entries).toHaveCount(ids.length)
  }
  const checkFit = async () => {
    assert.ok(await summary.evaluate((el) => {
      const { left, right } = el.getBoundingClientRect()
      return el.scrollWidth <= el.clientWidth + 1 && [...el.querySelectorAll('.ur-entry')].every((entry) => {
        const r = entry.getBoundingClientRect()
        return r.left >= left && r.right <= right && entry.scrollWidth <= entry.clientWidth + 1
      })
    }), 'A usage figure runs off the row')
  }
  await menu()
  await expect(summary).toHaveText('Usage')
  assert.deepEqual(reads, [])
  samples = {
    claude: [row('5 hours', 12, 300, 3), row('Weekly', 8, 10080, 60), row('Weekly · Opus', 97, 10080, 60)],
    chatgpt: [row('5 hours', 40, 300, 2), row('Weekly', 69, 10080, 45)],
    grok: [{ label: 'Monthly', usedPercent: 0 }],
  }
  gate = Promise.withResolvers()
  await menu('chatgpt', 'claude')
  await expect(entries).toHaveText(['— not available', '— not available'])
  gate.resolve()
  gate = undefined
  await expect(entries).toHaveText(['69%', '12%'])
  await expect(entries.last()).toHaveAccessibleName('Claude 12% of 5 hours used')
  await expect(entries.first()).toHaveAccessibleName('ChatGPT 69% of the week used')
  await expect(entries.last().locator('.provider-logo.claude')).toBeVisible()
  await expect(entries.first().locator('.provider-logo.chatgpt')).toBeVisible()
  await expect(entries.first().locator('.ur-fill')).toHaveCount(2)
  await checkFit()
  await shot('usage')
  await press(entries.first())
  await expect(plan('ChatGPT').getByRole('progressbar').last()).toHaveAttribute('aria-valuenow', '69')
  await expect(plan('Claude').getByRole('progressbar').last()).toHaveAttribute('aria-valuenow', '97')
  assert.deepEqual(reads.toSorted(), ['chatgpt', 'claude'], 'Summary and details must share the original readings')

  await menu('chatgpt')
  await expect(entries).toHaveText(['ChatGPT 69% used'])
  assert.deepEqual(reads, ['chatgpt'])
  await checkFit()
  await menu('chatgpt', 'claude', 'gemini', 'grok')
  await expect(entries).toHaveText(['69%', '12%', '— not available', '0%'])
  await expect(entries.nth(2)).toHaveAccessibleName('Gemini usage not available')
  await checkFit()
  await shot('usage-all')
  if (phone) {
    await page.setViewportSize({ width: 320, height: 568 })
    await checkFit()
    await page.setViewportSize(original)
  }
  samples = undefined

  // A failed read says so, and never shows a made-up number.
  broken = true
  await context.route('**/api/subscriptions/usage', (route) => route.fulfill({ status: 503, json: { error: 'PRIVATE_DIAGNOSTIC' } }))
  await open('claude')
  await expect(ring('Claude')).toHaveAccessibleName('Claude plan: couldn’t check usage')
  await expect(ring('Claude').locator('.ur-fill')).toHaveCount(0)
  await expect(page.locator('body')).not.toContainText('PRIVATE_')
  await checkColumns()
  await press(page.locator('.sb-profile'))
  await expect(entries).toHaveText(['Claude — not available'])
  await checkFit()
  broken = false
  await context.close()
  console.log('PASS usage rings and Settings,', size)
}

try {
  browser = await chromium.launch({ headless: true, channel: 'chrome' })
  await check(false)
  await check(true)
  assert.deepEqual(errors, [])
} finally {
  gate?.resolve()
  await browser?.close()
  server.closeAllConnections()
  server.close()
  runtime.close()
}
