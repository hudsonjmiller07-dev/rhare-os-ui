// Exercise local profile changes on an empty, disposable production server.
import { chromium, devices, expect, webkit } from '@playwright/test'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import { createRuntime } from '../../rgos/server/runtime.mjs'
import { createApp } from '../../rgos/server/http.mjs'
import { PROVIDERS } from '../../rgos/server/providers.mjs'
import { createAvatar } from '../../rgos/server/avatar.mjs'
import { avatarPairing } from './avatar-paired.mjs'
import { avatarImages } from './avatar-image-smoke.mjs'

const prompts = []
const designs = []
const cancelled = Promise.withResolvers()
const listeners = new Set()
const runtime = createRuntime({
  path: ':memory:',
  availability: async () => Object.fromEntries(PROVIDERS.map((id) => [id, { ready: true }])),
  runWithFallback: async ([provider], prompt) => {
    prompts.push(prompt)
    return { provider, text: 'Received.' }
  },
  memoryOptions: { env: {} },
  onChange: () => listeners.forEach((notify) => notify()),
})
const services = {
  runtime,
  dist: process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url)),
  subscribe(fn) {
    listeners.add(fn)
    return () => listeners.delete(fn)
  },
}
const server = createApp({
  ...services,
  designAvatar: createAvatar({
    runtime,
    runWithFallback: async (order, text, { signal }) => {
      designs.push({ order, text })
      if (text.includes('slow design'))
        await new Promise((resolve) => {
          signal.addEventListener(
            'abort',
            () => {
              cancelled.resolve()
              resolve()
            },
            { once: true },
          )
        })
      if (text.includes('A sunny gardener'))
        return {
          provider: order[0],
          text: JSON.stringify({
            palette: 'aurora',
            shell: 'frog',
            eyes: 'rings',
            crown: 'sprout',
            mouth: 'smile',
            badge: 'code',
            pattern: 'stars',
          }),
        }
      return {
        provider: order[0],
        text: text.includes('invalid reply')
          ? '<svg/>'
          : JSON.stringify({
              palette: 'lemon',
              shell: 'capsule',
              eyes: 'wink',
              crown: 'sprout',
              mouth: 'smile',
              badge: 'heart',
              pattern: 'sparkles',
            }),
      }
    },
  }),
  push: { publicKey: null },
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
let browser
try {
  const useWebKit = process.env.RGOS_WEBKIT === '1'
  browser = useWebKit
    ? await webkit.launch({ headless: true })
    : await chromium.launch({ headless: true })
  const page = await browser.newPage({
    ...(useWebKit ? { userAgent: devices['iPhone 13'].userAgent } : {}),
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    serviceWorkers: 'block',
  })
  page.setDefaultTimeout(5000)
  const errors = [],
    submissions = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.context().route('**/*', (route) => {
    if (new URL(route.request().url()).origin === origin) return route.continue()
    errors.push('Unexpected external request')
    return route.abort()
  })
  page.on('request', (r) => {
    if (r.method() === 'POST') submissions.push(r.postData())
  })
  const button = (name) => page.getByRole('button', { name, exact: true })
  const sync = page.getByRole('switch', { name: 'Sync avatar' })
  const prompt = page.getByLabel('Describe your robot')
  const provider = page.getByLabel('Avatar subscription')
  const preview = page.getByAltText('Robot avatar preview')
  const portrait = page.locator('.who .avatar')
  async function check(name) {
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    )
    assert.ok(
      await page.locator('.rp-submit button').evaluate((button) => {
        const box = button.getBoundingClientRect()
        return button.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2))
      }),
      name + ' submit inaccessible',
    )
    if (process.env.RGOS_SCREENSHOTS)
      await page.screenshot({
        path: process.env.RGOS_SCREENSHOTS + '/' + name + '.png',
        animations: 'disabled',
        clip: { x: 0, y: 0, ...page.viewportSize() },
      })
    assert.equal(await page.locator('.rp-body').evaluate((el) => el.scrollWidth <= el.clientWidth), true)
  }
  await page.goto(origin)
  await button('New bot').tap()
  await page.getByLabel('Bot name').fill('Media Buyer')
  await button('Edit avatar').tap()
  await button('More styles').tap()
  await button('Design avatar').tap()
  await check('avatar-presets')
  const starters = page.getByRole('group', { name: 'Local robots' }).locator('img')
  assert.equal(new Set(await starters.evaluateAll((images) => images.map((i) => i.src))).size, 10)
  await button('Customize Flux').tap()
  await expect(page.getByLabel('Robot head')).toHaveValue('armor')
  await expect(page.getByLabel('Robot eyes')).toHaveValue('visor')
  await expect(page.getByRole('group', { name: 'Avatar shape' }).locator('img')).toHaveCount(12)
  await button('Octagon').tap()
  await expect(button('Octagon')).toHaveAttribute('aria-pressed', 'true')
  assert.match(await preview.evaluate((el) => el.style.clipPath), /^polygon/)
  await check('avatar-flux')
  await button('Create bot').tap()
  await expect(button('Use avatar')).toBeFocused()
  await expect(page.locator('#av-decision')).toBeInViewport()
  assert.equal((await runtime.snapshot()).bots.length, 0)
  await button('Undo robot change').click()
  await expect(button('Circle')).toHaveAttribute('aria-pressed', 'true')
  await button('Redo robot change').click()
  await expect(button('Octagon')).toHaveAttribute('aria-pressed', 'true')
  await button('Discard').tap()
  await expect(button('Circle')).toHaveAttribute('aria-pressed', 'true')
  await expect(button('Customize Flux')).toBeFocused()
  await button('Surprise me').tap()
  const random = await preview.getAttribute('src')
  await button('Shuffle robot').tap()
  assert.notEqual(await preview.getAttribute('src'), random)
  await button('Shuffle robot').press('Control+z')
  await expect(preview).toHaveAttribute('src', random)
  await button('Discard').tap()
  await button('Customize Luna').tap()
  await preview.waitFor()
  for (const [part, choice] of Object.entries({
    color: 'jade',
    head: 'bear',
    eyes: 'curious',
    accessory: 'tiara',
    mouth: 'grin',
    badge: 'plus',
    backdrop: 'grid',
  })) {
    const before = await preview.getAttribute('src')
    await page.getByLabel('Robot ' + part, { exact: true }).selectOption(choice)
    assert.notEqual(await preview.getAttribute('src'), before, part)
  }
  await check('avatar-custom')
  await button('Discard').tap()
  assert.equal(designs.length, 0)
  await button('Try an idea').tap()
  await expect(prompt).toHaveValue(/graphite pilot/)
  await expect(prompt).toBeFocused()
  await prompt.fill('A sunny gardener')
  await expect(button('Try an idea')).toBeDisabled()
  assert.equal(await button('Design robot').isDisabled(), true)
  assert.equal(designs.length, 0)
  await provider.selectOption('chatgpt')
  await button('Design robot').tap()
  await preview.waitFor()
  await check('avatar-robot-mobile')
  await expect(page.getByLabel('Robot head')).toHaveValue('frog')
  await expect(page.getByLabel('Robot color')).toHaveValue('aurora')
  const originalDesign = await preview.getAttribute('src')
  await button('Local variation 1').tap()
  const variant = await preview.getAttribute('src')
  assert.notEqual(variant, originalDesign)
  await button('Local variation 2').tap()
  assert.notEqual(await preview.getAttribute('src'), variant)
  assert.notEqual(await preview.getAttribute('src'), originalDesign)
  await button('Original design').tap()
  await expect(preview).toHaveAttribute('src', originalDesign)
  assert.equal(designs.length, 1)
  await button('Discard').tap()
  await expect(prompt).toHaveValue('A sunny gardener')
  assert.equal(designs.length, 1)
  assert.deepEqual(designs[0].order, ['chatgpt'])
  assert.ok(designs[0].text.includes('A sunny gardener'))
  assert.doesNotMatch(designs[0].text, /Media Buyer/)
  await button('Purple').tap()
  await button('Icon').tap()
  await button('Rounded').tap()
  await button('Bloom').tap()
  await check('avatar-mobile')
  assert.equal(await sync.isChecked(), true)
  await sync.tap()
  await button('Create bot').tap()
  await portrait.locator('svg').waitFor()
  assert.equal(await portrait.evaluate((el) => el.style.borderRadius), '50%')
  await page.reload()
  await portrait.locator('svg').waitFor()
  const prefs = () => page.evaluate(() => JSON.parse(localStorage.getItem('rgos.preferences.v1')))
  const id = (await runtime.snapshot()).bots[0].id
  assert.equal((await runtime.snapshot()).bots[0].appearance, undefined)
  assert.equal((await prefs()).avatars[id].icon, 'Bloom')
  assert.equal((await prefs()).colors[id], '#763ded')
  await page.locator('.who-avatar').click()
  assert.equal(await sync.isChecked(), false)
  await button('Edit avatar').click()
  await button('More styles').click()
  for (const symbol of [
    'Orbit',
    'Bloom',
    'Pilot',
    'Signal',
    'Prism',
    'Nova',
    'Peak',
    'Sail',
    'Scout',
    'Pixel',
    'Echo',
    'Owl',
    'Moon',
    'Sunbeam',
    'Comet',
    'Bolt',
    'Sprout',
    'Heart',
    'Waves',
    'Compass',
    'Rover',
    'Beacon',
    'Lens',
    'Byte',
    'Dash',
  ]) {
    await button(symbol).click()
    assert.equal(await button(symbol).getAttribute('aria-pressed'), 'true')
    assert(
      await button(symbol)
        .locator('svg')
        .evaluate((svg) => svg.getBBox().width > 0),
    )
  }
  const outlines = new Set()
  for (const shape of [
    'Circle',
    'Rounded',
    'Hexagon',
    'Arch',
    'Crest',
    'Flower',
    'Tile',
    'Octagon',
    'Leaf',
    'Pebble',
    'Bubble',
    'Burst',
  ]) {
    await button(shape).click()
    outlines.add(
      await page.locator('.av-toggle .avatar').evaluate((el) => el.style.borderRadius + el.style.clipPath),
    )
  }
  assert.equal(outlines.size, 12)
  await page.setViewportSize({ width: 320, height: 620 })
  await check('avatar-emblems-small')
  assert(await button('Flower').evaluate((el) => el.getBoundingClientRect().width >= 36))
  await page.setViewportSize({ width: 390, height: 844 })
  await button('Hexagon').click()
  await button('Photo').click()
  const file = page.locator('.av-upload input[type=file]:not([capture])')
  await file.setInputFiles({
    name: 'untrusted.svg',
    mimeType: 'image/svg+xml',
    buffer: Buffer.from('<svg/>'),
  })
  await page.getByRole('alert').filter({ hasText: /10 MB/ }).waitFor()
  await file.setInputFiles({
    name: 'markup.jpg',
    mimeType: 'image/jpeg',
    buffer: Buffer.from('<svg width="60" height="60"/>'),
  })
  await page
    .getByRole('alert')
    .filter({ hasText: /open that image/ })
    .waitFor()
  await file.setInputFiles({
    name: 'invalid.jpg',
    mimeType: 'image/jpeg',
    buffer: Buffer.from('not an image'),
  })
  await page
    .getByRole('alert')
    .filter({ hasText: /open that image/ })
    .waitFor()
  const pattern = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 480
    canvas.height = 240
    const context = canvas.getContext('2d')
    const gradient = context.createLinearGradient(0, 0, 480, 240)
    gradient.addColorStop(0, '#e26d0c')
    gradient.addColorStop(1, '#4521f4')
    context.fillStyle = gradient
    context.fillRect(0, 0, 480, 240)
    context.fillStyle = '#fff'
    context.fillRect(202, 82, 76, 76)
    return canvas.toDataURL().split(',')[1]
  })
  // An oversized header must be rejected before the browser allocates pixels.
  await page.evaluate(() => {
    const decode = window.createImageBitmap.bind(window)
    window.decodedPhotos = []
    window.createImageBitmap = (input, ...options) => {
      if (input instanceof File) window.decodedPhotos.push(input.name)
      return decode(input, ...options)
    }
  })
  await file.evaluate((input) => {
    const files = new DataTransfer()
    files.items.add(new File([new Uint8Array(10 * 1024 ** 2 + 1)], 'large.png', { type: 'image/png' }))
    input.files = files.files
    input.dispatchEvent(new Event('change', { bubbles: true }))
  })
  await expect(page.getByRole('alert')).toContainText('10 MB')
  const oversized = Buffer.from(pattern, 'base64')
  oversized.writeUInt32BE(6000, 16)
  oversized.writeUInt32BE(4001, 20)
  await file.setInputFiles({ name: 'oversized.png', mimeType: 'image/png', buffer: oversized })
  await expect(page.getByRole('alert')).toContainText('24 megapixels')
  assert.deepEqual(await page.evaluate(() => window.decodedPhotos), [])
  const requestedPhoto = page.waitForEvent('filechooser')
  await button('Take photo').tap()
  const capture = await requestedPhoto
  assert.equal(await capture.element().getAttribute('capture'), 'user')
  await capture.setFiles({
    name: 'private-photo-2026.png',
    mimeType: 'image/png',
    buffer: Buffer.from(pattern, 'base64'),
  })
  const crop = page.locator('.av-frame')
  const photo = () => crop.locator('img').getAttribute('src')
  await crop.waitFor()
  const original = await photo()
  assert.deepEqual(await page.evaluate(() => window.decodedPhotos), ['private-photo-2026.png'])
  await page.getByLabel('Photo zoom').press('ArrowRight')
  assert.notEqual(await photo(), original)
  await button('Reset crop').click()
  assert.equal(await photo(), original)
  await crop.press('ArrowRight')
  assert.notEqual(await photo(), original)
  const currentCrop = await photo()
  await button('Icon').click()
  assert.equal(await button('Dash').getAttribute('aria-pressed'), 'true')
  await button('Photo').click()
  assert.equal(await photo(), currentCrop)
  assert.equal(await sync.isChecked(), false)
  await check('avatar-photo')
  await page.setViewportSize({ width: 320, height: 620 })
  await check('avatar-small')
  await page.setViewportSize({ width: 1280, height: 850 })
  await check('avatar-desktop')
  const beforeDrag = await photo()
  const box = await crop.boundingBox()
  await page.mouse.move(box.x + 50, box.y + 50)
  await page.mouse.down()
  await page.mouse.move(box.x + 65, box.y + 50, { steps: 3 })
  await page.mouse.up()
  assert.notEqual(await photo(), beforeDrag)
  const selected = await photo()
  await button('Save changes').click()
  await portrait.locator('img').waitFor()
  await page.reload()
  const saved = portrait.locator('img')
  await saved.waitFor()
  assert.equal(await saved.getAttribute('src'), selected)
  assert.deepEqual(await saved.evaluate((img) => [img.naturalWidth, img.naturalHeight]), [160, 160])
  assert.ok(selected.length <= 48 * 1024)
  await page.getByLabel('Message', { exact: true }).fill('Review')
  await button('Send').click()
  await page.getByRole('log').getByText('Received.').waitFor()
  assert.equal(prompts.length, 1)
  assert.doesNotMatch(
    JSON.stringify([await runtime.snapshot(), prompts, submissions]),
    /data:image|private-photo|avatars/,
  )
  await page.locator('.who-avatar').click()
  await button('Edit avatar').click()
  await button('More styles').click()
  await button('Remove photo').click()
  await button('Circle').click()
  await button('Close').click()
  assert.equal(await saved.getAttribute('src'), selected)
  await page.locator('.who-avatar').click()
  await button('Edit avatar').click()
  await button('More styles').click()
  await button('Remove photo').click()
  await button('Circle').click()
  await button('Save changes').click()
  await portrait
    .getByText('MB')
    .or(portrait.filter({ hasText: 'MB' }))
    .first()
    .waitFor()
  assert.equal((await prefs()).avatars[id].photo, undefined)
  await page.locator('.who-avatar').click()
  await button('Edit avatar').click()
  await button('More styles').click()
  await button('Design avatar').click()
  await page.getByRole('switch', { name: 'Disable Claude' }).click()
  assert.equal(await provider.locator('option[value="claude"]').count(), 0)
  await provider.selectOption('gemini')
  await prompt.fill('invalid reply')
  await button('Design robot').click()
  await page
    .getByRole('alert')
    .filter({ hasText: /incomplete/ })
    .waitFor()
  await prompt.fill('slow design')
  const requested = page.waitForRequest(origin + '/api/avatar')
  await button('Design robot').click()
  await requested
  await button('Cancel').click()
  await Promise.race([
    cancelled.promise,
    new Promise((_, reject) =>
      setTimeout(() => reject(Error('Design request was not cancelled')), 3000).unref(),
    ),
  ])
  await page.setViewportSize({ width: 320, height: 620 })
  await prompt.fill('little robot with a green sprout')
  await check('avatar-prompt-small')
  await button('Design robot').tap()
  await preview.waitFor()
  await check('avatar-preview-small')
  assert(
    await preview.evaluate((el) => {
      const box = el.getBoundingClientRect()
      return document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2) === el
    }),
    'small phone preview should scroll into view',
  )
  await page.setViewportSize({ width: 1280, height: 850 })
  await check('avatar-preview-desktop')
  let generated = await preview.getAttribute('src')
  assert.match(generated, /^data:image\/jpeg;base64,/)
  assert.equal((await prefs()).avatars[id].photo, undefined)
  await button('Save changes').click()
  await expect(button('Use avatar')).toBeFocused()
  assert.equal((await prefs()).avatars[id].photo, undefined)
  await button('Use avatar').click()
  await button('Icon').click()
  await sync.click()
  await expect(sync).toBeChecked()
  await button('Design avatar').click()
  await expect(button('Edit current robot')).toBeVisible()
  await expect(page.locator('.av-toggle .avatar img')).toHaveAttribute('src', generated)
  assert.equal(await sync.isChecked(), false)
  assert.equal((await prefs()).avatars[id].photo, undefined)
  await button('Save changes').click()
  await saved.waitFor()
  await page.reload()
  await saved.waitFor()
  assert.equal(await saved.getAttribute('src'), generated)
  assert.equal((await prefs()).avatars[id].photo, generated)
  const originalParts = {
    palette: 'lemon',
    shell: 'capsule',
    eyes: 'wink',
    crown: 'sprout',
    mouth: 'smile',
    badge: 'heart',
    pattern: 'sparkles',
  }
  assert.deepEqual((await prefs()).avatars[id].robot, originalParts)
  const reopenRobot = async () => {
    await page.locator('.who-avatar').click()
    await button('Edit avatar').click()
    await button('More styles').click()
    await expect(button('Design avatar')).toHaveAttribute('aria-pressed', 'true')
    await expect(prompt).toHaveValue('')
    await button('Edit current robot').click()
    await expect(preview).toBeVisible()
  }
  await reopenRobot()
  await expect(page.getByLabel('Robot eyes')).toHaveValue('wink')
  await expect(page.getByLabel('Robot color')).toHaveValue('lemon')
  await expect(preview).toHaveAttribute('src', generated)
  await page.getByLabel('Robot eyes').selectOption('heart')
  await button('Discard').click()
  await button('Edit current robot').click()
  await expect(page.getByLabel('Robot eyes')).toHaveValue('wink')
  await page.getByLabel('Robot eyes').selectOption('focused')
  await check('avatar-reopened')
  const adjusted = await preview.getAttribute('src')
  assert.notEqual(adjusted, generated)
  await button('Use avatar').click()
  assert.deepEqual((await prefs()).avatars[id].robot, originalParts)
  await button('Save changes').click()
  await expect(saved).toHaveAttribute('src', adjusted)
  generated = adjusted
  await page.reload()
  await reopenRobot()
  await expect(page.getByLabel('Robot eyes')).toHaveValue('focused')
  await button('Close').click()
  assert.deepEqual((await prefs()).avatars[id].robot, { ...originalParts, eyes: 'focused' })
  assert.equal(designs.length, 4)
  assert.deepEqual(
    designs.slice(1).map((d) => d.order),
    [['gemini'], ['gemini'], ['gemini']],
  )
  assert.doesNotMatch(JSON.stringify(designs), /data:image|private-photo|Media Buyer|Review|Received/)
  assert.doesNotMatch(
    JSON.stringify([await runtime.snapshot(), prompts, submissions]),
    /data:image|private-photo|pixels|appearance/,
  )
  assert.doesNotMatch(JSON.stringify(await prefs()), /sunny gardener|green sprout/)
  await avatarPairing({ ...services, desktop: page, generated, pattern, submissions })
  assert.equal(designs.length, 4, 'tuning a saved design must not call a model')
  // Unrecognized metadata never upgrades a photo into an editable robot.
  await page.evaluate(
    ({ id, generated, originalParts }) => {
      const prefs = JSON.parse(localStorage.getItem('rgos.preferences.v1'))
      prefs.avatars[id] = {
        shape: 'Circle',
        photo: generated,
        robot: { ...originalParts, prompt: 'Unrecognized description' },
      }
      localStorage.setItem('rgos.preferences.v1', JSON.stringify(prefs))
    },
    { id, generated, originalParts },
  )
  await page.reload()
  await expect(saved).toHaveAttribute('src', generated)
  await page.locator('.who-avatar').click()
  await button('Edit avatar').click()
  await button('More styles').click()
  await expect(button('Photo')).toHaveAttribute('aria-pressed', 'true')
  await button('Design avatar').click()
  await expect(button('Customize Luna')).toBeVisible()
  await expect(button('Edit current robot')).toHaveCount(0)
  await button('Customize Luna').click()
  await button('Use avatar').click()
  await button('Save changes').click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  assert.equal((await prefs()).avatars[id].robot.shell, 'headset')
  assert.doesNotMatch(JSON.stringify(await prefs()), /Unrecognized description/)
  assert.equal(designs.length, 4)
  assert.deepEqual(errors, [])
  await avatarImages(browser, services.dist)
  console.log(
    'Avatar checks passed for icons, shapes, photos, robot design, preview, cancel, reload and privacy.',
  )
} finally {
  await browser?.close()
  server.close()
  server.closeAllConnections()
  runtime.close()
}
