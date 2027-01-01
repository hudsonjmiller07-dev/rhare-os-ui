// Exercise the real owner-only image endpoint with the native helper replaced
// by a deterministic PNG fixture. No application window, subscriptions or accounts.
import { expect } from '@playwright/test'
import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { once } from 'node:events'
import { join } from 'node:path'
import process from 'node:process'
import { createRuntime } from '../../rgos/server/runtime.mjs'
import { createApp } from '../../rgos/server/http.mjs'

async function portraitFixture(page) {
  const source = await page.evaluate(() => {
    const c = document.createElement('canvas')
    c.width = c.height = 512
    const g = c.getContext('2d')
    const sun = g.createLinearGradient(0, 0, 260, 500)
    sun.addColorStop(0, '#ffdda3')
    sun.addColorStop(1, '#ec9643')
    g.fillStyle = sun
    g.fillRect(0, 0, 512, 512)
    function ellipse(x, y, w, h, fill, angle = 0) {
      g.beginPath()
      g.ellipse(x, y, w, h, angle, 0, 2 * Math.PI)
      g.fillStyle = fill
      g.fill()
    }
    g.translate(256, 256)
    g.rotate(-0.12)
    ellipse(0, 222, 146, 115, '#693a38')
    ellipse(0, -13, 183, 191, '#154f5d')
    ellipse(0, -10, 163, 172, '#fdc277')
    for (const side of [-1, 1]) {
      ellipse(side * 119, -99, 56, 70, '#fff1cb', side * 0.6)
      ellipse(side * 119, -99, 43, 56, '#91413b', side * 0.6)
    }
    ellipse(0, 10, 161, 155, '#bf462a')
    ellipse(0, 25, 161, 147, '#df5d31')
    for (const side of [-1, 1]) {
      ellipse(side * 83, 66, 74, 80, '#fff1cb', side * 0.65)
      ellipse(side * 60, 53, 41, 69, '#93362a', -side * 0.66)
      ellipse(side * 62, 18, 23, 26, '#311e25')
      ellipse(side * 56, 10, 7, 7, 'white')
      ellipse(side * 69, -36, 30, 16, '#fff1cb', side * 0.1)
      ellipse(side * 168, 2, 35, 79, '#122e3a', side * 0.05)
      ellipse(side * 184, 2, 30, 69, '#219390', side * 0.05)
      ellipse(side * 195, 2, 15, 46, '#45c9ba', side * 0.05)
    }
    ellipse(0, 104, 69, 59, '#fff1cb')
    ellipse(0, 63, 29, 19, '#311e25')
    ellipse(-5, 59, 8, 4, '#f09a6d')
    g.strokeStyle = '#542637'
    g.lineWidth = 6
    g.lineCap = 'round'
    g.beginPath()
    g.arc(0, 82, 23, 0.22 * Math.PI, 0.78 * Math.PI)
    g.stroke()
    return c.toDataURL('image/png').split(',')[1]
  })
  return Buffer.from(source, 'base64')
}

export async function avatarImages(browser, dist) {
  const calls = [],
    errors = [],
    actions = []
  let cancelled = false
  let png,
    statusCalls = 0,
    models = 0
  let styles = ['illustration', 'animation', 'unknown']
  const runtime = createRuntime({
    path: ':memory:',
    memoryOptions: { env: {} },
    availability: async () => ({}),
    runWithFallback: async () => {
      models++
      throw Error()
    },
  })
  const server = createApp({
    runtime,
    dist,
    push: { publicKey: null },
    subscribe() {
      return () => {}
    },
    visuals: {
      status: async (remote) => {
        statusCalls++
        return { styles: remote ? [] : styles, video: false }
      },
      image: async (data, signal) => {
        calls.push(data)
        if (data.prompt === 'Reject')
          throw Object.assign(Error('Try a different description.'), { expose: true, status: 422 })
        if (data.prompt === 'Invalid') return Buffer.from('<svg/>')
        if (data.prompt === 'Wait') {
          await once(signal, 'abort')
          cancelled = true
        }
        return png
      },
    },
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  const page = await browser.newPage({
    viewport: { width: 1280, height: 870 },
    colorScheme: 'light',
    hasTouch: true,
    serviceWorkers: 'block',
  })
  try {
    page.setDefaultTimeout(6500)
    page.on('pageerror', (e) => errors.push(e.message))
    await page.context().route('**/*', (route) => {
      const r = route.request()
      const url = new URL(r.url())
      if (url.origin !== origin || url.pathname === '/api/avatar') {
        errors.push('Unexpected network destination')
        return route.abort()
      }
      if (r.method() === 'POST' && url.pathname === '/api/action') actions.push(r.postDataJSON())
      return route.continue()
    })
    const button = (name) => page.getByRole('button', { name, exact: true })
    const editor = page.locator('.av-editor')
    const prompt = page.getByLabel('Describe your avatar')
    const style = page.getByLabel('Avatar image style')
    const frame = page.getByRole('group', { name: 'Position photo with arrow keys' })
    const preview = page.getByAltText('Generated avatar preview')
    const sync = page.getByRole('switch', { name: 'Sync avatar' })
    const portrait = page.locator('.who .avatar img')
    const generate = button('Create image')
    const zoom = page.getByLabel('Photo zoom')
    const shot = async (name) => {
      await expect
        .poll(() =>
          page.evaluate(() =>
            [...document.querySelectorAll('.rp-body,.av-editor,.av-actions,.av-modes,.av-crop')].every(
              (el) => el.scrollWidth <= el.clientWidth + 1,
            ),
          ),
        )
        .toBeTruthy()
      await editor.evaluate((el) => el.scrollIntoView({ block: 'start' }))
      if (process.env.RGOS_SCREENSHOTS)
        await page.screenshot({
          path: join(process.env.RGOS_SCREENSHOTS, name + '.png'),
          animations: 'disabled',
        })
    }
    await page.addInitScript(() => {
      if (!localStorage.getItem('rgos.preferences.v1'))
        localStorage.setItem('rgos.preferences.v1', JSON.stringify({ theme: 'system' }))
    })
    await page.goto(origin)
    png = await portraitFixture(page)
    await button('New bot').click()
    await page.getByLabel('Bot name').fill('Studio Keeper')
    await button('Edit avatar').click()
    await button('More styles').click()
    await button('Icon').click()
    await button('Bloom').click()
    assert.equal(statusCalls, 0)
    await button('AI image').click()
    await expect(style).toBeVisible()
    assert.equal(statusCalls, 1)
    await expect(style.locator('option')).toHaveText(['Illustration', '3D cartoon'])
    await expect(generate).toBeDisabled()
    await button('Try an idea').click()
    await style.selectOption('animation')
    const first = await prompt.inputValue()
    assert.match(first, /red panda/i)
    await shot('avatar-image-prompt')
    assert.equal(calls.length, 0)
    await generate.click()
    await expect(preview).toBeVisible()
    assert.deepEqual(calls, [{ prompt: first, style: 'animation', confirmed: true }])
    await button('Edit avatar').click()
    await expect(button('Edit avatar')).toHaveAttribute('aria-expanded', 'true')
    await expect(button('Use image')).toBeFocused()
    await button('Create bot').click()
    await expect(button('Use image')).toBeFocused()
    assert.equal((await runtime.snapshot()).bots.length, 0)
    await shot('avatar-image-preview')
    await button('Discard').click()
    await expect(prompt).toHaveValue(first)
    await expect(prompt).toBeFocused()
    await button('Icon').click()
    await expect(button('Bloom')).toHaveAttribute('aria-pressed', 'true')
    await button('AI image').click()
    await prompt.fill('Reject')
    await generate.click()
    await expect(editor.getByRole('alert')).toContainText('Try a different description')
    await prompt.fill('Invalid')
    await generate.click()
    await expect(editor.getByRole('alert')).toContainText('unchanged')
    await prompt.fill('Wait')
    await generate.click()
    await expect.poll(() => calls.length).toBe(4)
    await expect(button('Create bot')).toBeDisabled()
    await button('Cancel generation').click()
    await expect.poll(() => cancelled).toBe(true)
    await expect(generate).toBeEnabled()
    await prompt.fill('Character portrait')
    await generate.click()
    await expect(preview).toBeVisible()
    const full = await preview.getAttribute('src')
    await zoom.press('ArrowRight')
    await zoom.press('ArrowRight')
    const cropped = await preview.getAttribute('src')
    assert.notEqual(cropped, full)
    await frame.press('ArrowLeft')
    const panned = await preview.getAttribute('src')
    assert.notEqual(panned, cropped)
    await button('Undo image change').click()
    await expect(preview).toHaveAttribute('src', cropped)
    await button('Redo image change').click()
    await expect(preview).toHaveAttribute('src', panned)
    await button('Octagon').click()
    await button('Undo image change').click()
    await expect(button('Circle')).toHaveAttribute('aria-pressed', 'true')
    await button('Redo image change').click()
    await expect(button('Octagon')).toHaveAttribute('aria-pressed', 'true')
    await button('Use image').click()
    await expect(sync).not.toBeChecked()
    await expect(button('Photo')).toHaveAttribute('aria-pressed', 'true')
    await expect(frame.locator('img')).toHaveAttribute('src', panned)
    await button('Reset crop').click()
    await expect(frame.locator('img')).toHaveAttribute('src', full)
    await button('Create bot').click()
    await expect(portrait).toHaveAttribute('src', full)
    await page.reload()
    await expect(portrait).toHaveAttribute('src', full)
    assert.equal((await runtime.snapshot()).bots[0].appearance, undefined)
    assert.doesNotMatch(JSON.stringify(actions), /pixels|data:image|Character portrait|red panda/)
    assert.doesNotMatch(
      await page.evaluate(() => JSON.stringify(localStorage)),
      /Character portrait|red panda/,
    )
    await page.setViewportSize({ width: 320, height: 640 })
    await page.emulateMedia({ colorScheme: 'dark' })
    await page.locator('.who-avatar').tap()
    await button('Edit avatar').tap()
    await button('More styles').tap()
    styles = []
    await button('AI image').tap()
    await expect(editor).toContainText('Open RGOS on a Mac')
    await expect(generate).toHaveCount(0)
    await button('Design a robot').tap()
    await expect(button('Customize Luna')).toBeVisible()
    await button('AI image').tap()
    await expect(button('Check again')).toBeVisible()
    styles = ['sketch']
    await button('Check again').tap()
    await expect(style).toHaveValue('sketch')
    await prompt.fill('Small portrait')
    await shot('avatar-image-narrow')
    await generate.tap()
    await expect(preview).toBeVisible()
    await shot('avatar-image-narrow-preview')
    await button('Rounded').tap()
    await zoom.press('ArrowRight')
    const adjusted = await preview.getAttribute('src')
    await button('Edit avatar').tap()
    await expect(button('Use image')).toBeFocused()
    await expect(preview).toHaveAttribute('src', adjusted)
    await expect(button('Rounded')).toHaveAttribute('aria-pressed', 'true')
    await expect(button('Undo image change')).toBeEnabled()
    await button('Use image').tap()
    await expect(sync).not.toBeChecked()
    await sync.tap()
    await button('Save changes').tap()
    await expect(portrait).toHaveAttribute('src', /^\/api\/appearance\//)
    await expect.poll(() => portrait.evaluate((img) => img.naturalWidth)).toBe(96)
    const state = await runtime.snapshot()
    assert.equal(state.bots[0].appearance.shape, 'Rounded')
    assert.equal(state.bots[0].appearance.photo, true)
    assert.equal(state.bots[0].appearance.robot, undefined)
    assert.equal(state.runs.length, 0)
    await page.locator('.who-avatar').tap()
    await button('Edit avatar').tap()
    await button('More styles').tap()
    await sync.tap()
    await button('AI image').tap()
    await prompt.fill('Another portrait')
    await generate.tap()
    await expect(preview).toBeVisible()
    await button('Use synced avatar').tap()
    await expect(button('Use image')).toBeFocused()
    await expect(sync).not.toBeChecked()
    await button('Discard').tap()
    await button('Use synced avatar').tap()
    await expect(sync).toBeChecked()
    await expect(button('More styles')).toBeVisible()
    await button('Edit avatar').tap()
    await expect(button('Edit avatar')).toHaveAttribute('aria-expanded', 'false')
    assert.doesNotMatch(JSON.stringify([state, actions]), /data:image|Small portrait|red panda/)
    assert.equal(calls.length, 7)
    assert.equal(models, 0)
    assert.deepEqual(errors, [])
    console.log(
      'Avatar images passed for native style discovery, consent, crop history, errors, cancellation, private save, device sync and unsupported devices.',
    )
  } finally {
    await page.close()
    server.close()
    server.closeAllConnections()
    runtime.close()
  }
}
