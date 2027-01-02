// Isolated host, in-memory profiles and two disposable browser contexts.
// No model, account, machine, monitoring service or owner credentials.
import { chromium, expect, webkit } from '@playwright/test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { join } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { createApp } from '../../rgos/server/http.mjs'
import { createRuntime } from '../../rgos/server/runtime.mjs'
import { PROVIDERS } from '../../rgos/server/providers.mjs'

const listeners = new Set()
const errors = []
const writes = []
const runtime = createRuntime({
  path: ':memory:',
  memoryOptions: { env: {} },
  availability: async () => Object.fromEntries(PROVIDERS.map((id) => [id, { ready: false }])),
  runWithFallback: async () => errors.push('Unexpected provider request'),
  onChange: () => listeners.forEach((fn) => fn()),
})
const server = createApp({
  runtime,
  push: { publicKey: null },
  subscribe(listener) {
    listeners.add(listener)
    return () => listeners.delete(listener)
  },
  dist: process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url)),
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
const wk = process.env.RGOS_WEBKIT === '1'
const button = (root, name) => root.getByRole('button', { name, exact: true })
const field = (root, name) => root.getByRole('textbox', { name, exact: true })
const box = (root, name) => root.getByRole('checkbox', { name })
const share = (root) => box(root, 'Share role title with eligible bots')
const dialog = (page, name) => page.getByRole('dialog', { name, exact: true })
const ownerBrief = 'Always retain the owner’s exact words.'
const previous = 'Planning lead'
const order = ['gemini', 'claude']
async function bot(id) {
  return (await runtime.snapshot()).bots.find((b) => b.id === id)
}
async function capture(page, label) {
  await page.evaluate(() => document.fonts.ready)
  const overflow = await page
    .locator('.rp-body,.rp-popup,.sr-launch,.sr-options,.sr-check,.sr-options button,.sr-content')
    .evaluateAll((nodes) =>
      nodes
        .filter(
          (el) =>
            el.clientWidth &&
            (el.scrollWidth > el.clientWidth + 1 || el.getBoundingClientRect().right > innerWidth + 1),
        )
        .map((el) => el.className),
    )
  assert.deepEqual(overflow, [], label)
  if (process.env.RGOS_SCREENSHOTS)
    await page.screenshot({
      animations: 'disabled',
      path: join(process.env.RGOS_SCREENSHOTS, 'roles-' + label + (wk ? '-wk' : '') + '.png'),
    })
}
let browser
try {
  browser = wk ? await webkit.launch() : await chromium.launch({ headless: true })
  for (const mobile of [false, true]) {
    const suffix = mobile ? 'mobile' : 'desktop'
    const name = mobile ? 'Rae' : 'Kay'
    const seed = await runtime.action({
      type: 'createBot',
      name,
      order,
      roleTitle: previous,
      instructions: ownerBrief,
      appearance: { confirmed: true, version: null, color: '#5855ba', shape: 'Rounded', icon: 'Moon' },
    })
    const original = await bot(seed.botId)
    const initialWrites = writes.length
    const context = await browser.newContext({
      viewport: mobile ? { width: 320, height: 620 } : { width: 1360, height: 880 },
      hasTouch: mobile,
      isMobile: mobile,
      reducedMotion: 'reduce',
      serviceWorkers: 'block',
    })
    context.setDefaultTimeout(6000)
    context.on('weberror', (event) => errors.push(event.error().message))
    await context.route('**/*', (route) => {
      const req = route.request()
      const url = new URL(req.url())
      // Drafts are kept by default. Their key request carries no text or files.
      if (req.url() === origin + '/api/draft-recovery' && req.postData() === '{"action":"unlock"}')
        return route.continue()
      if (url.origin === origin) {
        if (req.method() === 'GET') return route.continue()
        if (url.pathname === '/api/action' && ['updateBot', 'createBot'].includes(req.postDataJSON().type)) {
          writes.push(req.postDataJSON())
          return route.continue()
        }
      }
      errors.push('Unexpected network request')
      return route.abort()
    })
    if (mobile)
      await context.addInitScript((host) => {
        if (location.origin === host)
          localStorage.setItem('rgos.preferences.v1', JSON.stringify({ theme: 'light' }))
      }, origin)
    const page = await context.newPage()
    const activate = (locator) => (mobile ? locator.tap() : locator.press('Enter'))
    const open = () => activate(page.locator('.who-avatar'))
    const panel = dialog(page, 'Bot settings')
    const presets = dialog(page, 'Role presets')
    const picker = async (parent = panel) => {
      await activate(button(parent, 'Choose a role'))
      await expect(button(presets, 'CEO')).toBeVisible()
    }
    const select = (title) => activate(button(presets, title))
    const save = async () => {
      await activate(button(panel, 'Save changes'))
      await expect(panel).toHaveCount(0)
    }
    const brief = (root) => root.getByRole('textbox', { name: /Instructions/ })
    const title = (root) => field(root, 'Role title')
    await page.goto(origin + '/n/' + seed.threadId)
    await open()
    await expect(share(panel)).not.toBeChecked()
    await expect(share(panel)).toHaveAccessibleDescription(/model prompts.*no permissions/)
    await picker()
    await capture(page, suffix + '-library')
    const roles = [
      'CEO',
      'CMO',
      'CTO',
      'COO',
      'CFO',
      'Chief of staff',
      'Content strategist',
      'Producer',
      'Editor',
      'Researcher',
      'Writer',
      'Analyst',
    ]
    for (const role of roles) await expect(button(presets, role)).toHaveCount(1)
    if (!mobile) {
      const seen = new Set()
      for (const role of roles) {
        await select(role)
        const brief = await presets.locator('.sr-brief').innerText()
        assert(brief.length > 150)
        assert(!seen.has(brief))
        seen.add(brief)
        await select('All roles')
        await expect(button(presets, role)).toBeFocused()
      }
    }
    await select('COO')
    await expect(box(presets, /Keep current title/)).toBeChecked()
    await expect(box(presets, 'Replace current instructions')).not.toBeChecked()
    await capture(page, suffix + '-review')
    await page.keyboard.press('Escape')
    await expect(presets).toHaveCount(0)
    await expect(brief(panel)).toHaveValue(ownerBrief)
    await expect(title(panel)).toHaveValue(previous)
    await picker()
    await select('CEO')
    const ceo = await presets.locator('.sr-brief').innerText()
    await select('Use role')
    await expect(brief(panel)).toHaveValue(ownerBrief + '\n\n' + ceo)
    await expect(title(panel)).toHaveValue(previous)
    await expect(share(panel)).not.toBeChecked()
    await picker()
    await select('CEO')
    await select('Use role')
    await expect(brief(panel)).toHaveValue(ownerBrief + '\n\n' + ceo)
    const long = 'A'.repeat(4950)
    await brief(panel).fill(long)
    await expect(brief(panel)).toHaveValue(long)
    await picker()
    await select('CTO')
    await expect(button(presets, 'Use role')).toBeDisabled()
    await expect(presets.getByRole('alert')).toContainText('5,000')
    await box(presets, /Keep current title/).uncheck()
    await box(presets, 'Replace current instructions').check()
    const cto = await presets.locator('.sr-brief').innerText()
    await select('Replace instructions')
    await expect(title(panel)).toHaveValue('CTO')
    await expect(brief(panel)).toHaveValue(cto)
    await expect(share(panel)).toBeChecked()
    await expect(field(panel, 'Bot name')).toHaveValue(name)
    await share(panel).uncheck()
    await capture(page, suffix + '-consent')
    assert.equal(writes.length, initialWrites)
    await save()
    assert.equal(writes.at(-1).expectedRoleTitle, previous)
    assert.equal(writes.at(-1).roleShared, false)
    const updated = await bot(seed.botId)
    assert.equal(updated.roleTitle, 'CTO')
    assert(!updated.roleShared)
    assert.deepEqual(updated.order, order)
    assert.deepEqual(updated.appearance, original.appearance)
    await open()
    await share(panel).check()
    await save()
    assert.equal(writes.at(-1).expectedRoleTitle, 'CTO')
    assert.equal((await bot(seed.botId)).roleShared, true)
    await open()
    await title(panel).clear()
    await save()
    const cleared = await bot(seed.botId)
    assert(!cleared.roleTitle && !cleared.roleShared)
    assert.equal(cleared.instructions, cto)
    // An avatar-only save in the first tab used to silently undo the model
    // restriction and instructions saved in the second tab during editing.
    await open()
    await activate(button(panel, 'Teal'))
    const second = await context.newPage()
    await second.goto(origin + '/n/' + seed.threadId)
    await activate(second.locator('.who-avatar'))
    const fresh = dialog(second, 'Bot settings')
    await activate(fresh.getByRole('switch', { name: 'Disable Gemini' }))
    await brief(fresh).fill('Use only the reviewed source.')
    await field(fresh, 'Bot name').fill(name + ' II')
    await title(fresh).fill('Research lead')
    await expect(share(fresh)).toBeChecked()
    await activate(button(fresh, 'Save changes'))
    await expect(fresh).toHaveCount(0)
    const latest = await bot(seed.botId)
    assert.deepEqual(latest.order, ['claude'])
    assert.equal(latest.roleShared, true)
    assert.equal(latest.instructions, 'Use only the reviewed source.')
    assert.equal(Object.hasOwn(writes.at(-1).expectedProfile, 'instructions'), false)
    assert.match(writes.at(-1).expectedProfile.instructionsHash, /^[a-f0-9]{64}$/)
    await second.close()
    await page.bringToFront()
    await expect(page.locator('#details-toggle')).toHaveAttribute('title', name + ' II')
    await activate(button(panel, 'Save changes'))
    await expect(panel.getByRole('alert')).toContainText('profile changed')
    await expect(button(panel, 'Teal')).toHaveAttribute('aria-pressed', 'true')
    await expect(brief(panel)).toHaveValue(cto)
    assert.deepEqual(writes.at(-1).expectedProfile.order, order)
    assert.equal(writes.at(-1).expectedProfile.roleShared, false)
    assert.deepEqual(await bot(seed.botId), latest)
    await activate(button(panel, 'Close'))
    await expect(panel).toHaveCount(0)
    await open()
    await expect(share(panel)).toBeChecked()
    await expect(brief(panel)).toHaveValue(latest.instructions)
    await expect(panel.getByRole('switch', { name: 'Enable Gemini' })).not.toBeChecked()
    await activate(button(panel, 'Teal'))
    await save()
    const recovered = await bot(seed.botId)
    assert.equal(recovered.appearance.color, '#096e66')
    assert.deepEqual(recovered.order, ['claude'])
    await page.keyboard.press('Control+n')
    const create = dialog(page, 'New bot')
    await picker(create)
    await select('Custom')
    await expect(title(create)).toBeFocused()
    await field(create, 'Bot name').fill('Creator ' + suffix)
    await activate(button(create, 'Teal'))
    await picker(create)
    await select('Content strategist')
    await select('Use role')
    await expect(share(create)).toBeChecked()
    await expect(title(create)).toHaveValue('Content strategist')
    await expect(button(create, 'Teal')).toHaveAttribute('aria-pressed', 'true')
    await expect(brief(create)).toHaveValue(/editorial plan/)
    await activate(button(create, 'Create bot'))
    await expect(create).toHaveCount(0)
    const added = (await runtime.snapshot()).bots.find((b) => b.name === 'Creator ' + suffix)
    assert.equal(added.roleShared, true)
    assert.equal(added.roleTitle, 'Content strategist')
    assert.equal(added.appearance.color, '#096e66')
    assert.equal(Object.hasOwn(writes.at(-1), 'expectedRoleTitle'), false)
    assert.equal(Object.hasOwn(writes.at(-1), 'expectedProfile'), false)
    await context.close()
  }
  assert.deepEqual(errors, [])
  console.log(
    'PASS ' +
      (wk ? 'WebKit' : 'Chrome') +
      ' specialist roles, consent, custom title and two-tab profile conflict recovery on desktop and phone.',
  )
} finally {
  await browser?.close()
  server.closeAllConnections()
  server.close()
  runtime.close()
}
