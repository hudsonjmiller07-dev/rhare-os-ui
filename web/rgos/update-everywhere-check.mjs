// Independent cookie jars, service workers, local draft stores and event streams.
import assert from 'node:assert/strict'

export async function checkEverywhere({ open, deploy, entry, expect, wait, phone, hosted, shot, startReply }) {
  const desktop = await open('block', hosted)
  const mobile = await open('allow', { ...phone, ...hosted })
  const drawer = () => mobile.page.getByRole('button', { name: 'Conversations', exact: true }).tap()
  const ready = async () => {
    // No synthetic focus/online events. One short poll wakes both devices.
    await Promise.all([desktop, mobile].map(w => expect(w.pill).toBeInViewport({ ratio: 0.99, timeout: 8500 })))
  }
  await mobile.context.addInitScript(() => Object.defineProperty(navigator, 'standalone', { value: true }))
  await expect.poll(() => mobile.page.evaluate(async () =>
    !!(await navigator.serviceWorker.getRegistration('/'))?.active), wait).toBe(true)
  await mobile.page.reload()
  await expect(mobile.field).toBeVisible()
  const appCookie = async w => (await w.context.cookies()).find(c => c.name === '__Host-rgos')?.value
  const sessions = await Promise.all([desktop, mobile].map(appCookie))
  assert(sessions.every(Boolean) && sessions[0] !== sessions[1], 'Expected two signed-in devices')
  for (const from of [desktop, mobile]) {
    const finish = from === mobile ? await startReply() : undefined
    const working = desktop.page.locator('.is-typing')
    if (finish) await expect(working).toBeVisible()
    const next = deploy()
    await ready()
    await expect(mobile.pill).toHaveText('Update')
    if (from === desktop) {
      // Stay idle beyond the old timeout. A tap is now mandatory.
      await Promise.all([desktop.stays(9500), mobile.stays(9500)])
      await ready()
      await shot(desktop.page, 'update-desktop')
      await shot(mobile.page, 'update-phone-chat')
      await drawer()
      await expect(mobile.page.locator('.workspace')).toHaveClass(/drawer-open/)
      await mobile.page.waitForTimeout(400)
      const top = await mobile.pill.boundingBox()
      const filter = await mobile.page.getByRole('button', { name: 'Filter bots' }).boundingBox()
      assert(top.x + top.width <= filter.x && Math.abs(top.y - filter.y) <= 5)
      await shot(mobile.page, 'update-phone-list')
    }
    const sent = from.page.waitForResponse(r => r.url().endsWith('/api/update') && r.request().method() === 'POST')
    if (from === mobile) await from.pill.tap()
    else await from.pill.click()
    assert.equal((await sent).status(), 200)
    // The other device must follow, including when a bot is still answering.
    await expect.poll(async () => Promise.all([desktop.running(), mobile.running()]), { timeout: 6500 }).toEqual([next, next])
    await expect(desktop.field).toBeVisible()
    await expect(mobile.page.locator('.workspace')).toBeVisible()
    if (finish) {
      await expect(working).toBeVisible()
      finish()
      await expect(working).toHaveCount(0)
      await expect(desktop.page.locator('.stream')).toContainText('Sample answer.')
    }
    assert((await appCookie(desktop)) === sessions[0] && (await appCookie(mobile)) === sessions[1], 'Session changed')
    console.log('ok two signed-in devices, tap on', from === mobile ? 'phone' : 'desktop')
  }

  // A suspended page missed the stream and all polls. Simulate a frozen
  // iOS process, with only the visibility event available on wake.
  for (const tapped of [true, false]) {
    const sleeping = await open('block', { ...phone, ...hosted })
    await sleeping.page.evaluate(() => {
      window.show(false)
      const fetchPage = window.fetch
      window.fetch = (path, options) => path === '/api/update' || String(path).startsWith('/?fresh=')
        ? Promise.reject(new TypeError('Sleeping')) : fetchPage(path, options)
      window.resumePhone = () => {
        window.fetch = fetchPage
        window.show(true)
      }
    })
    const awake = deploy()
    await desktop.look()
    if (tapped) {
      await desktop.ready.click()
      await expect.poll(desktop.running, wait).toBe(awake)
      await expect.poll(mobile.running, wait).toBe(awake)
    } else {
      await expect(desktop.pill).toBeVisible()
      await sleeping.page.evaluate(() => {
        const clock = Date.now
        Date.now = () => clock() + 6 * 60_000
      })
    }
    assert.equal(sleeping.loads(), 1)
    await sleeping.page.evaluate(() => {
      window.resumePhone()
      if (getComputedStyle(document.body).visibility !== 'hidden') throw Error('Old screen on resume')
    })
    await expect.poll(sleeping.running, { timeout: 6000 }).toBe(awake)
    await expect(sleeping.field).toBeVisible()
    await sleeping.context.close()
    if (!tapped) {
      await expect(desktop.pill).toBeVisible()
      await expect(mobile.pill).toBeVisible()
      assert.notEqual(await desktop.running(), awake, 'Wake selected a release for another device')
      await desktop.pill.click()
      await expect.poll(desktop.running, wait).toBe(awake)
      await expect.poll(mobile.running, wait).toBe(awake)
    }
    console.log('ok suspended phone updated before revealing its screen, remote tap:', tapped)
  }

  // Close the installed copy with yesterday's worker and a saved draft.
  await mobile.page.getByRole('button', { name: 'Close chat list' }).click({ position: { x: 370, y: 400 } })
  await mobile.field.fill('Return to this draft')
  await expect(mobile.page.locator('.dr-saved[aria-busy="false"]')).toBeVisible()
  await expect.poll(() => mobile.page.evaluate(async () => {
    const worker = await navigator.serviceWorker.ready
    return !worker.waiting && !worker.installing && worker.active?.state === 'activated'
  }), wait).toBe(true)
  const url = mobile.page.url()
  await mobile.page.close()
  const next = deploy()
  await desktop.look()
  // No prior tap. The installed copy must launch current anyway.
  await expect(desktop.pill).toBeVisible()
  await desktop.context.close()
  // The seven-day cookie has expired. The identity proxy still recognizes
  // the device. Its separate installed store has no help from a Safari tab.
  await mobile.context.clearCookies({ name: '__Host-rgos' })
  const returned = await mobile.context.newPage()
  await returned.addInitScript(expected => {
    // A phone coming back online can lose the first version probe even
    // after sign-in succeeds. The old chat must stay hidden through retry.
    const original = window.fetch
    window.fetch = function (path, options) {
      if (String(path).startsWith('/?fresh=') && !sessionStorage.getItem('lost-probe')) {
        sessionStorage.setItem('lost-probe', 'yes')
        return Promise.reject(new TypeError('Temporary network interruption'))
      }
      return original.call(this, path, options)
    }
    const now = Date.now()
    Date.now = () => now + 8 * 86400000 + performance.now()
    new MutationObserver(() => {
      const running = document.querySelector('script[type=module]')?.src
      if (running && !running.endsWith('/' + expected) &&
          document.querySelector('[data-fast-chat],[data-fast-sidebar],.workspace,.signin')) {
        sessionStorage.setItem('stale-draw', 'yes')
      }
    }).observe(document, { childList: true, subtree: true })
  }, entry())
  let renewals = 0
  returned.on('request', r => { if (r.url().endsWith('/api/login/access')) renewals++ })
  const response = await returned.goto(url, { waitUntil: 'commit', ...wait })
  assert(response.fromServiceWorker(), 'Expected an installed launch')
  await expect(returned.locator('script[type=module]')).toHaveAttribute('src', '/assets/' + next, wait)
  await expect(returned.locator('.up-pill')).toHaveCount(0)
  await expect(returned.getByRole('textbox', { name: 'Message', exact: true })).toHaveValue('Return to this draft')
  assert.equal(renewals, 1)
  assert.equal(await returned.evaluate(() => sessionStorage.getItem('lost-probe')), 'yes')
  assert.equal(await returned.evaluate(() => sessionStorage.getItem('stale-draw')), null)
  await mobile.context.close()
  console.log('ok closed phone reopens after simulated eight days, silent renewal, no old UI or lost draft')
}

export async function checkSafety({ open, deploy, expect, wait }) {
  // The hosted Mac wrapper keeps its main WebView alive on close.
  const mac = await open('block')
  await mac.page.evaluate(() => window.dispatchEvent(new Event('rgos:window-hidden')))
  const opened = deploy()
  await mac.page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect.poll(mac.running, wait).toBe(opened)
  await expect(mac.pill).toHaveCount(0)
  await mac.context.close()
  console.log('ok re-opening a retained Mac window updates just that copy')

  const w = await open('block')
  const peer = await open('block')
  const next = deploy()
  await w.look()
  await peer.look()
  await expect(w.ready).toBeVisible()
  await w.field.fill('Unsaved until the next pause')
  await w.page.evaluate(() => window.dispatchEvent(new Event('compositionstart')))
  await peer.ready.click()
  await expect.poll(peer.running, wait).toBe(next)
  await w.stays(1200)
  await w.page.evaluate(() => {
    window.dispatchEvent(new Event('compositionend'))
    const node = document.createElement('div')
    node.className = 'recording'
    document.body.append(node)
    window.show(false)
  })
  await w.stays(1700)
  await w.page.evaluate(() => document.querySelector('.recording').remove())
  await expect.poll(w.running, wait).toBe(next)
  await expect(w.field).toHaveValue('Unsaved until the next pause')
  await w.context.close()
  await peer.context.close()
  console.log('ok remote tap deferred for composition and recording, draft restored')

  const a = await open('block')
  const b = await open('block')
  const upload = Promise.withResolvers()
  const started = Promise.withResolvers()
  await a.page.route('**/api/attachments', async route => {
    started.resolve()
    await upload.promise
    await route.fulfill({ status: 503, json: { error: 'Temporary upload problem.' } })
  })
  await a.field.fill('Attachment draft')
  await a.page.getByLabel('Choose attachments').setInputFiles({
    name: 'draft.txt', mimeType: 'text/plain', buffer: Buffer.from('example'),
  })
  await a.page.getByRole('button', { name: 'Send', exact: true }).click()
  await Promise.race([
    started.promise,
    a.page.waitForTimeout(10000).then(() => { throw Error('Attachment did not begin uploading') }),
  ])
  await a.field.fill('Next draft')
  const after = deploy()
  await b.look()
  await b.ready.click()
  await expect.poll(b.running, wait).toBe(after)
  await a.page.evaluate(() => window.show(false))
  await a.stays(2500)
  upload.resolve()
  await expect.poll(a.running, wait).toBe(after)
  await expect(a.field).toHaveValue('Next draft')
  await expect(a.page.locator('.stream')).toContainText('Attachment draft')
  await expect(a.page.locator('.waiting-files')).toContainText('draft.txt')
  await expect(a.page.getByRole('button', { name: 'Send again', exact: true })).toBeVisible()
  await a.context.close()
  await b.context.close()
  console.log('ok remote tap waits for upload, failed attachment preserved')
}
