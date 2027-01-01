// Test both sides of the avatar draft boundary with disposable browser profiles.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { join } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { chromium, devices, expect, webkit } from '@playwright/test'
import { createApp } from '../../rgos/server/http.mjs'
import { createRuntime } from '../../rgos/server/runtime.mjs'

const faces = [
  'Round',
  'Cloud',
  'Square',
  'Spark',
  'Clover',
  'Drop',
  'Star',
  'Egg',
  'Pill',
  'Triangle',
  'Arch',
  'Sun',
  'Hex',
  'Frost',
]
const colors = [
  'White',
  'Brown',
  'Red',
  'Orange',
  'Amber',
  'Green',
  'Teal',
  'Blue',
  'Purple',
  'Pink',
  'Gray',
]
const wk = process.env.RGOS_WEBKIT === '1'
const errors = []
const writes = []
const runtime = createRuntime({
  path: ':memory:',
  memoryOptions: { env: {} },
  availability: async () => ({ chatgpt: { ready: true } }),
  runWithFallback: async () => {
    errors.push('Unexpected provider call')
    throw Error()
  },
})
const server = createApp({
  runtime,
  dist: process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url)),
  push: { publicKey: null },
  subscribe: () => () => {},
  visuals: {
    status: async () => ({ styles: ['illustration'], video: false }),
    image: async () => {
      errors.push('Unexpected generation')
      throw Error()
    },
  },
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
let browser
try {
  browser = wk
    ? await webkit.launch({ headless: true })
    : await chromium.launch({ headless: true })
  async function profile(phone, url) {
    const page = await browser.newPage({
      ...(phone && wk ? { userAgent: devices['iPhone 13'].userAgent } : {}),
      viewport: phone ? { width: 320, height: 640 } : { width: 1360, height: 900 },
      isMobile: phone,
      hasTouch: phone,
      colorScheme: phone ? 'dark' : 'light',
      serviceWorkers: 'block',
    })
    page.setDefaultTimeout(8000)
    page.on('pageerror', (error) => errors.push(error.message))
    await page.context().route('**/*', (route) => {
      const request = route.request()
      const { origin: host, pathname } = new URL(request.url())
      if (host !== origin || pathname === '/api/avatar' || pathname === '/api/visuals/image') {
        errors.push('Unexpected network request')
        return route.abort()
      }
      if (request.method() === 'POST' && pathname === '/api/action')
        writes.push(request.postDataJSON().type)
      return route.continue()
    })
    await page.addInitScript(() => {
      if (!localStorage.getItem('rgos.preferences.v1'))
        localStorage.setItem('rgos.preferences.v1', JSON.stringify({ theme: 'system' }))
    })
    await page.goto(url)
    const button = (name, scope = page) => scope.getByRole('button', { name, exact: true })
    const click = (name, scope) => (phone ? button(name, scope).tap() : button(name, scope).click())
    const palette = page.getByRole('group', { name: 'Bot palette', exact: true })
    const shapes = page.getByRole('group', { name: 'Bot shape', exact: true })
    const edit = () => click('Bot settings', page.locator('.who'))
    const portrait = page.locator('.who-avatar .avatar')
    const draft = button('Edit avatar').locator('.avatar')
    async function shot(name) {
      await page.evaluate(() => document.fonts.ready)
      // The outer form's sticky Save button can obscure the picker even
      // when Playwright reports its individual controls as visible.
      await expect
        .poll(() =>
          page.locator('.bp-picker').evaluate((picker) => {
            const form = picker.closest('form')
            const body = picker.closest('.rp-body').getBoundingClientRect()
            const bottom = Math.min(
              body.bottom,
              form.querySelector('.rp-submit').getBoundingClientRect().top,
            )
            return [...picker.querySelectorAll('.bp-preview,button')].every((node) => {
              const rect = node.getBoundingClientRect()
              return rect.top >= body.top - 1 && rect.bottom <= bottom + 1
            })
          }),
        )
        .toBeTruthy()
      await expect
        .poll(() =>
          page.evaluate(() =>
            [
              ...document.querySelectorAll(
                'html,.rp-body,[role=dialog],[aria-label="Bot shape"],[aria-label="Bot palette"]',
              ),
            ].every((node) => node.scrollWidth <= node.clientWidth + 1),
          ),
        )
        .toBeTruthy()
      if (process.env.RGOS_SCREENSHOTS)
        await page.screenshot({
          path: join(process.env.RGOS_SCREENSHOTS, name + '.png'),
          animations: 'disabled',
        })
    }
    async function open() {
      await click('Edit avatar')
      await expect(shapes).toBeVisible()
      await expect(shapes.getByRole('button')).toHaveCount(faces.length)
      await expect(palette.getByRole('button')).toHaveCount(colors.length)
      for (const label of ['Bot', 'Generate', 'Upload', 'Reset', 'Cancel', 'Set avatar', 'More styles'])
        await expect(button(label)).toBeVisible()
    }
    async function choose(name, group) {
      await click(name, group)
      await expect(button(name, group)).toHaveAttribute('aria-pressed', 'true')
      await expect(group.locator('button[aria-pressed=true]')).toHaveCount(1)
    }
    return { page, button, click, shapes, palette, portrait, draft, open, choose, shot, edit }
  }

  const desktop = await profile(false, origin)
  await desktop.click('New bot')
  await desktop.page.getByLabel('Bot name').fill('Luna')
  await desktop.open()
  await desktop.click('Bot')
  for (const name of faces) await desktop.choose(name, desktop.shapes)
  const outlines = await desktop.shapes
    .locator('button svg[viewBox="0 0 40 40"] path[fill]')
    .evaluateAll((paths) =>
      paths.map((path) => {
        const { width, height } = path.getBBox()
        return width > 20 && height > 20 ? path.getAttribute('d') : null
      }),
    )
  assert.equal(outlines.length, faces.length)
  assert.ok(outlines.every(Boolean))
  assert.equal(new Set(outlines).size, faces.length)
  for (const name of colors) await desktop.choose(name, desktop.palette)
  await desktop.choose('Square', desktop.shapes)
  await desktop.choose('Blue', desktop.palette)
  await desktop.shot('bot-picker-desktop')
  await desktop.click('Create bot')
  await expect(desktop.button('Set avatar')).toBeFocused()
  assert.deepEqual(writes, [])
  await desktop.click('Set avatar')
  await expect(desktop.shapes).toHaveCount(0)
  await expect(desktop.draft).toHaveAttribute('data-glyph', 'BotSquare')
  assert.equal((await runtime.snapshot()).bots.length, 0)
  assert.deepEqual(writes, [])
  await desktop.open()
  await desktop.choose('Drop', desktop.shapes)
  await desktop.click('Cancel')
  await expect(desktop.draft).toHaveAttribute('data-glyph', 'BotSquare')
  await desktop.click('Create bot')
  await expect(desktop.portrait).toHaveAttribute('data-glyph', 'BotSquare')
  await expect(desktop.portrait.locator('path[fill]')).toHaveAttribute('fill', '#1e87fc')
  const state = await runtime.snapshot()
  assert.equal(state.bots.length, 1)
  const { appearance } = state.bots[0]
  assert.equal(appearance.icon, 'BotSquare')
  assert.equal(appearance.color, '#1e87fc')
  assert.equal(appearance.shape, 'Circle')
  assert.ok(!appearance.photo)
  assert.deepEqual(writes, ['createBot'])
  await desktop.page.waitForURL(/\/n\/[\w-]+$/)
  const chat = desktop.page.url()
  await desktop.page.close()

  // A second profile reads the saved glyph from the worker, without any
  // local appearance record left over from the bot creation form.
  const mobile = await profile(true, chat)
  await expect(mobile.portrait).toHaveAttribute('data-glyph', 'BotSquare')
  await mobile.edit()
  await mobile.open()
  await expect(mobile.button('Square', mobile.shapes)).toHaveAttribute('aria-pressed', 'true')
  await expect(mobile.button('Blue', mobile.palette)).toHaveAttribute('aria-pressed', 'true')
  await mobile.choose('Cloud', mobile.shapes)
  await mobile.choose('Teal', mobile.palette)
  await mobile.shot('bot-picker-phone')
  await mobile.button('Cloud', mobile.shapes).press('Escape')
  await expect(mobile.shapes).toHaveCount(0)
  await expect(mobile.draft).toHaveAttribute('data-glyph', 'BotSquare')
  await mobile.open()
  await mobile.choose('Frost', mobile.shapes)
  await mobile.choose('Purple', mobile.palette)
  await mobile.click('Set avatar')
  await expect(mobile.draft).toHaveAttribute('data-glyph', 'BotFrost')
  assert.deepEqual((await runtime.snapshot()).bots[0].appearance, appearance)
  await mobile.click('Save changes')
  await expect(mobile.portrait).toHaveAttribute('data-glyph', 'BotFrost')
  await mobile.page.reload()
  await expect(mobile.portrait).toHaveAttribute('data-glyph', 'BotFrost')
  await expect(mobile.portrait.locator('path[fill]')).toHaveAttribute('fill', '#925dfc')
  const saved = (await runtime.snapshot()).bots[0].appearance
  assert.equal(saved.icon, 'BotFrost')
  assert.equal(saved.color, '#925dfc')

  await mobile.edit()
  await mobile.open()
  await mobile.click('Reset')
  await mobile.click('Cancel')
  await expect(mobile.draft).toHaveAttribute('data-glyph', 'BotFrost')
  await mobile.open()
  await mobile.click('Reset')
  await mobile.click('Set avatar')
  await expect(mobile.draft).toHaveText('L')
  assert.deepEqual((await runtime.snapshot()).bots[0].appearance, saved)
  await mobile.click('Save changes')
  await expect(mobile.portrait).toHaveText('L')
  await mobile.page.reload()
  await expect(mobile.portrait).toHaveText('L')
  assert.equal((await runtime.snapshot()).bots[0].appearance?.icon, undefined)

  for (const [label, tab] of [
    ['Generate', 'AI image'],
    ['Upload', 'Photo'],
    ['More styles', 'Initials'],
  ]) {
    await mobile.edit()
    await mobile.open()
    await mobile.click(label)
    const modes = mobile.page.getByRole('group', { name: 'Avatar style' })
    await expect(mobile.button(tab, modes)).toHaveAttribute('aria-pressed', 'true')
    if (label === 'Generate') await expect(mobile.page.getByLabel('Describe your avatar')).toBeVisible()
    if (label === 'Upload') await expect(mobile.button('Choose photo')).toBeVisible()
    await mobile.click('Close')
    await expect(mobile.page.getByRole('dialog')).toHaveCount(0)
  }
  assert.deepEqual(writes, ['createBot', 'updateBot', 'updateBot'])
  assert.equal((await runtime.snapshot()).runs.length, 0)
  assert.deepEqual(errors, [])
  console.log(
    'PASS',
    wk ? 'WebKit' : 'Chrome',
    'bot picker, 14 shapes, 11 colors, cancel, reset, save, reload, advanced entry points and independent phone profile.',
  )
} finally {
  await browser?.close()
  server.close()
  server.closeAllConnections()
  runtime.close()
}
