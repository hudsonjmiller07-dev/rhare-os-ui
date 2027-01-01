// Pair an isolated mobile profile to the avatar fixture's existing runtime.
// The test controller acts as the approving Mac. No Tailscale or real users.
import { chromium, devices, expect, webkit } from '@playwright/test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash, X509Certificate } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:https'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { connect } from 'node:tls'
import { createApp } from '../../rgos/server/http.mjs'
import { createPairing } from '../../rgos/server/phone-host.mjs'

export async function avatarPairing({ desktop, runtime, dist, subscribe, generated, pattern, submissions }) {
  const dir = mkdtempSync(join(tmpdir(), 'rgos-avatar-'))
  let browser, server
  try {
    const key = join(dir, 'key.pem'),
      cert = join(dir, 'cert.pem')
    execFileSync(
      'openssl',
      [
        'req',
        '-x509',
        '-newkey',
        'rsa:2048',
        '-nodes',
        '-days',
        '1',
        '-keyout',
        key,
        '-out',
        cert,
        '-subj',
        '/CN=localhost',
      ],
      { stdio: 'ignore' },
    )
    const tls = { key: readFileSync(key), cert: readFileSync(cert) }
    server = createServer(tls)
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const origin = 'https://127.0.0.1:' + server.address().port
    let imageCalls = 0
    const pairing = createPairing({ signal: new AbortController().signal, clearDevices() {} })
    createApp({
      server,
      origin,
      secret: 'only-the-test-pairing-path-is-available',
      runtime,
      dist,
      subscribe,
      pairing,
      visuals: {
        status: async (remote) => ({ styles: remote ? [] : ['illustration'], video: false }),
        image: async () => {
          imageCalls++
          return Buffer.alloc(0)
        },
      },
      push: { publicKey: null, hasDevices: () => false },
    })
    const useWebKit = process.env.RGOS_WEBKIT === '1'
    const certificate = new X509Certificate(tls.cert)
    if (useWebKit) {
      // WebKit has no SPKI argument. Verify the disposable endpoint first,
      // then allow only this exact HTTPS origin in the temporary profile.
      const probe = connect({
        host: '127.0.0.1',
        port: server.address().port,
        servername: 'localhost',
        ca: tls.cert,
      })
      try {
        await once(probe, 'secureConnect')
        assert.deepEqual(probe.getPeerCertificate().raw, certificate.raw)
      } finally {
        probe.destroy()
      }
    }
    const pub = certificate.publicKey.export({ type: 'spki', format: 'der' })
    const pin = createHash('sha256').update(pub).digest('base64')
    browser = useWebKit
      ? await webkit.launch({ headless: true })
      : await chromium.launch({
          headless: true,
          args: ['--ignore-certificate-errors-spki-list=' + pin],
        })
    const phone = await browser.newPage({
      ...(useWebKit ? { userAgent: devices['iPhone 13'].userAgent, ignoreHTTPSErrors: true } : {}),
      viewport: { width: 375, height: 720 },
      isMobile: true,
      hasTouch: true,
      serviceWorkers: 'block',
    })
    const errors = []
    phone.setDefaultTimeout(7000)
    phone.on('pageerror', (err) => errors.push(err.message))
    await phone.context().route('**/*', (route) => {
      if (new URL(route.request().url()).origin === origin) return route.continue()
      errors.push('Unexpected external request')
      return route.abort()
    })
    const button = (page, name) => page.getByRole('button', { name, exact: true })
    const sync = (page) => page.getByRole('switch', { name: 'Sync avatar' })
    const portrait = (page) => page.locator('.who .avatar')
    const photo = (page) => portrait(page).locator('img')
    const edit = (page) => page.locator('.who-avatar').click()
    async function save(page) {
      await button(page, 'Save changes').click()
      await expect(page.getByRole('dialog')).toHaveCount(0)
    }
    const current = async () => (await runtime.snapshot()).bots[0].appearance
    const get = (path, credentials = 'same-origin') =>
      phone.evaluate(
        async ([path, credentials]) => {
          const res = await fetch(path, { credentials })
          return [res.status, res.headers.get('content-type'), res.headers.get('cache-control')]
        },
        [path, credentials],
      )
    await phone.goto(origin)
    await button(phone, 'Request pairing code').tap()
    const code = await phone.getByLabel('Pairing code').innerText()
    pairing.approve(code.replace(/\D/g, ''))
    await button(phone, 'Media Buyer').tap()
    await expect(portrait(phone)).toHaveText('MB')
    // A saved local robot survives both an unrelated edit and cancelled consent.
    await edit(desktop)
    await expect(sync(desktop)).not.toBeChecked()
    await desktop.getByPlaceholder(/What should this bot/).fill('Review the numbers')
    await save(desktop)
    await edit(desktop)
    await sync(desktop).click()
    await button(desktop, 'Close').click()
    assert.equal(await current(), undefined)
    await expect(photo(desktop)).toHaveAttribute('src', generated)
    assert(!submissions.some((row) => row.includes('"pixels"')))
    await edit(desktop)
    await sync(desktop).click()
    await save(desktop)
    const shared = await current()
    assert.equal(shared.robot.eyes, 'focused')
    assert.doesNotMatch(JSON.stringify(shared), /prompt|green sprout|sunny gardener/)
    const url = '/api/appearance/' + shared.version
    for (const page of [desktop, phone]) {
      await expect(photo(page)).toHaveAttribute('src', url)
      await expect.poll(() => photo(page).evaluate((img) => img.naturalWidth)).toBe(96)
      assert(
        !(await page.evaluate(() => localStorage.getItem('rgos.preferences.v1')?.includes('data:image'))),
      )
    }
    assert.deepEqual(await get(url), [200, 'image/png', 'no-store'])
    assert.equal((await get(url, 'omit'))[0], 401)
    assert.equal((await get('/api/appearance/not-a-version'))[0], 404)
    assert.equal(submissions.filter((row) => row.includes('"pixels"')).length, 1)
    assert(!submissions.some((row) => row.includes('data:image')))
    // An edit from the paired device wins over a stale preview on the Mac.
    await edit(desktop)
    await button(desktop, 'Teal').click()
    await edit(phone)
    await button(phone, 'Edit avatar').tap()
    await button(phone, 'More styles').tap()
    // A paired browser can use a synced portrait but cannot open a local
    // Mac generation window, even by posting a confirmed request itself.
    await button(phone, 'AI image').tap()
    await expect(phone.locator('.av-editor')).toContainText('Open RGOS on a Mac')
    await expect(button(phone, 'Create image')).toHaveCount(0)
    assert.equal(
      await phone.evaluate(async () => {
        const { csrf } = await (await fetch('/api/state')).json()
        return (
          await fetch('/api/visuals/image', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
            body: JSON.stringify({ style: 'illustration', prompt: 'A kingfisher', confirmed: true }),
          })
        ).status
      }),
      403,
    )
    assert.equal(imageCalls, 0)
    await button(phone, 'Design avatar').tap()
    await button(phone, 'Hexagon').tap()
    await button(phone, 'Red').tap()
    await save(phone)
    let changed = await current()
    assert.deepEqual(changed.robot, shared.robot)
    assert.equal(changed.photo, true)
    assert.equal(changed.shape, 'Hexagon')
    assert.equal(changed.color, '#d72038')
    assert.equal((await get(url))[0], 404)
    await button(desktop, 'Save changes').click()
    await expect(desktop.getByRole('alert')).toContainText('synced avatar changed')
    await button(desktop, 'Close').click()
    await expect(photo(desktop)).toHaveAttribute('src', '/api/appearance/' + changed.version)
    await expect(portrait(desktop)).toHaveCSS('background-color', 'rgb(215, 32, 56)')
    await expect(portrait(desktop)).toHaveCSS('border-radius', '50%')
    // Resume a saved design with no provider available on this paired server.
    const id = (await runtime.snapshot()).bots[0].id
    const local = () =>
      phone.evaluate((id) => JSON.parse(localStorage.getItem('rgos.preferences.v1'))?.avatars[id], id)
    await phone.setViewportSize({ width: 320, height: 620 })
    await phone.reload()
    await edit(phone)
    await button(phone, 'Edit avatar').tap()
    await button(phone, 'More styles').tap()
    await button(phone, 'Edit current robot').tap()
    await expect(phone.getByLabel('Robot eyes')).toHaveValue('focused')
    await expect(phone.getByLabel('Robot accessory')).toHaveValue('sprout')
    await phone.getByLabel('Robot head').selectOption('bunny')
    await phone.getByLabel('Robot color').selectOption('iris')
    await button(phone, 'Leaf').tap()
    await button(phone, 'Use avatar').tap()
    await expect(sync(phone)).not.toBeChecked()
    await expect(phone.getByLabel('Describe your robot')).toHaveValue('')
    assert.equal(await phone.locator('.rp-body').evaluate((el) => el.scrollWidth <= el.clientWidth), true)
    await sync(phone).tap()
    await save(phone)
    const updated = await current()
    assert.deepEqual(updated.robot, { ...changed.robot, shell: 'bunny', palette: 'iris' })
    assert.equal(updated.shape, 'Leaf')
    assert.equal((await get('/api/appearance/' + changed.version))[0], 404)
    changed = updated
    await expect(photo(desktop)).toHaveAttribute('src', '/api/appearance/' + changed.version)
    await edit(desktop)
    await button(desktop, 'Edit avatar').click()
    await button(desktop, 'More styles').click()
    await button(desktop, 'Edit current robot').click()
    await expect(desktop.getByLabel('Robot head')).toHaveValue('bunny')
    await expect(desktop.getByLabel('Robot color')).toHaveValue('iris')
    await expect(button(desktop, 'Leaf')).toHaveAttribute('aria-pressed', 'true')
    await button(desktop, 'Close').click()
    // New image choices always require fresh consent, even on a synced profile.
    await edit(phone)
    await expect(sync(phone)).toBeChecked()
    await button(phone, 'Edit avatar').tap()
    await button(phone, 'More styles').tap()
    await button(phone, 'Photo').tap()
    await phone.locator('.av-upload input[type=file]:not([capture])').setInputFiles({
      name: 'synthetic.png',
      mimeType: 'image/png',
      buffer: Buffer.from(pattern, 'base64'),
    })
    await expect(sync(phone)).not.toBeChecked()
    await save(phone)
    await expect(photo(phone)).toHaveAttribute('src', /^data:image\/jpeg/)
    assert.deepEqual(await current(), changed)
    assert.equal((await local()).robot, undefined)
    await edit(phone)
    await phone.setViewportSize({ width: 320, height: 620 })
    await expect(button(phone, 'Use synced avatar')).toBeVisible()
    assert(await phone.locator('.rp-body').evaluate((el) => el.scrollWidth <= el.clientWidth))
    if (process.env.RGOS_SCREENSHOTS)
      await phone.screenshot({
        path: join(process.env.RGOS_SCREENSHOTS, 'avatar-follow.png'),
        animations: 'disabled',
      })
    await button(phone, 'Use synced avatar').tap()
    await save(phone)
    await expect(photo(phone)).toHaveAttribute('src', '/api/appearance/' + changed.version)
    assert.deepEqual(await current(), changed)
    await edit(phone)
    await sync(phone).tap()
    await button(phone, 'Remove synced copy').tap()
    await button(phone, 'Undo removal').tap()
    await button(phone, 'Remove synced copy').tap()
    await save(phone)
    await expect(photo(phone)).toHaveAttribute('src', /^data:image\/jpeg/)
    await expect(portrait(desktop)).toHaveText('MB')
    assert.equal((await get('/api/appearance/' + changed.version))[0], 404)
    assert.equal(await current(), undefined)
    assert.deepEqual((await local()).robot, changed.robot)
    await edit(phone)
    await button(phone, 'Edit avatar').tap()
    await button(phone, 'More styles').tap()
    await expect(button(phone, 'Edit current robot')).toBeVisible()
    await button(phone, 'Icon').tap()
    await button(phone, 'Prism').tap()
    await button(phone, 'Rounded').tap()
    await sync(phone).tap()
    await save(phone)
    await expect(portrait(desktop).locator('svg')).toBeVisible()
    assert.equal((await current()).icon, 'Prism')
    assert.equal((await current()).robot, undefined)
    assert.equal(await local(), undefined)
    assert.equal((await current()).shape, 'Rounded')
    await expect(portrait(desktop)).toHaveCSS('border-radius', '50%')
    await desktop.reload()
    await expect(portrait(desktop).locator('svg')).toBeVisible()
    await edit(phone)
    await button(phone, 'Edit avatar').tap()
    await button(phone, 'More styles').tap()
    await button(phone, 'Flower').tap()
    await button(phone, 'Owl').tap()
    await save(phone)
    assert.equal((await current()).icon, 'Owl')
    assert.equal((await current()).shape, 'Flower')
    await expect(portrait(desktop)).toHaveCSS('border-radius', '50%')
    assert.deepEqual(errors, [])
    console.log(
      'PASS: paired avatar privacy, consent, protected thumbnails, live changes, conflicts, keep local, follow, remove and resync.',
    )
  } finally {
    await browser?.close()
    server?.closeAllConnections()
    server?.close()
    rmSync(dir, { recursive: true, force: true })
  }
}
