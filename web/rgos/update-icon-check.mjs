import assert from 'node:assert/strict'

// Real version changes against the temporary server in auto-update-smoke.
// Keep the old app open, first busy, then blocked, then offline, then ready.
export async function checkUpdateIcon({ open, deploy, expect, wait, shot }) {
  for (const size of ['mac', 'narrow', 'phone']) {
    const phone = size === 'phone'
    const narrow = size === 'narrow'
    const w = await open(phone ? 'allow' : 'block', phone
      ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }
      : { viewport: { width: 1200, height: 800 } })
    const { page } = w
    const button = w.button
    await page.addInitScript((phone) => {
      if (phone) {
        Object.defineProperty(navigator, 'standalone', { value: true })
        const media = matchMedia.bind(window)
        window.matchMedia = (q) => media(q === '(display-mode: standalone)' ? 'all' : q)
      } else {
        document.addEventListener('DOMContentLoaded', () => document.documentElement.setAttribute('data-mac', ''))
      }
    }, phone)
    if (phone) await page.evaluate(() => navigator.serviceWorker.ready)
    await page.reload()
    await expect(w.field).toBeVisible()
    if (phone) {
      await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true)
      await page.getByRole('button', { name: 'Conversations', exact: true }).tap()
    } else {
      await expect(page.locator('html')).toHaveAttribute('data-mac', '')
      if (narrow) await page.getByRole('button', { name: 'Toggle compact sidebar' }).click()
    }
    const apps = page.getByRole('button', { name: 'Connect apps', exact: true })
    await expect(apps).toBeVisible()
    await page.waitForTimeout(550)
    const boxes = () => page.evaluate(() =>
      [...document.querySelectorAll('.sb-top button, .sb-foot button:not(.up-icon), .sb-foot .owner-face, .rail-list')]
        .map((el) => el.getBoundingClientRect().toJSON()))
    const before = await boxes()
    const count = w.loads()
    await expect(button).toHaveCount(0)
    const phase = async (name) => {
      await expect(button).toHaveAttribute('data-phase', name, wait)
      await expect(button).toBeInViewport()
      if (!narrow) assert.deepEqual(await boxes(), before, size + ' controls moved during ' + name)
      const icon = await button.boundingBox()
      const peer = await apps.boundingBox()
      if (size === 'mac') {
        assert.equal(icon.width, peer.width)
        assert.equal(icon.height, peer.height)
        assert.equal(icon.y, peer.y)
        assert.equal(peer.x + peer.width + 8, icon.x)
        await expect(w.dot).toBeVisible()
      } else {
        await expect(w.dot).toBeVisible()
        if (phone) {
          // During the brief pressed animation the glyph scales to 96%.
          // Measure its layout and the centers, independent of that transform.
          assert.deepEqual(await button.evaluate(el => [el.offsetWidth, el.offsetHeight]), [44, 44])
          assert(Math.abs(icon.x + icon.width / 2 - 22 - 8 - peer.x - peer.width) < 0.1)
          assert(Math.abs(icon.y + icon.height / 2 - peer.y - peer.height / 2) < 0.1)
        } else {
          assert.equal(icon.x, peer.x)
          assert.equal(icon.y, peer.y + peer.height)
        }
      }
    }
    // Simulate an unfinished text composition so automatic reload must wait.
    await page.evaluate(() => window.dispatchEvent(new Event('compositionstart')))
    const next = deploy()
    // Startup and online events can join the same pending check. Ask again
    // promptly instead of spending most of the deadline waiting on one try.
    try {
      await expect.poll(async () => {
        await w.look()
        return button.isVisible()
      }, wait).toBe(true)
    } catch (error) {
      const state = await page.evaluate(() => ({
        retry: !!sessionStorage.getItem('rgos.start-again.v1'),
        sidebar: !!document.querySelector('.sb-foot'),
        dot: !!document.querySelector('.up-dot'),
        checks: performance.getEntriesByType('resource')
          .filter((e) => e.name.includes('/?fresh=') || (e.initiatorType === 'fetch' && e.name.includes('/assets/')))
          .slice(-8).map((e) => [new URL(e.name).pathname, e.responseStatus, Math.round(e.duration)]),
      })).catch(() => null)
      console.error('Missing update indicator', { size, before: count, after: w.loads(), running: await w.running(), next, state })
      throw error
    }
    await phase('ready')
    await page.waitForTimeout(350)
    await shot(page, 'update-' + size)
    const press = () => phone ? button.tap() : button.click()
    await press()
    await phase('working')
    await phase('waiting')
    await page.evaluate(() => {
      Object.defineProperty(navigator, 'onLine', { configurable: true, value: false })
      window.dispatchEvent(new Event('compositionend'))
    })
    await phase('failed')
    assert.equal(w.loads(), count)
    await page.evaluate(() => { delete navigator.onLine })
    await press()
    const pressed = Date.now()
    try {
      await expect.poll(w.running, wait).toBe(next)
    } catch (error) {
      // Tell a slow Mac from a stuck app: what it shows, whether its last
      // requests were answered, and whether it still finishes without a tap.
      // A page whose reload hangs answers nothing, so do not wait for it.
      const state = await Promise.race([new Promise((r) => setTimeout(r, 3000, 'no answer, its reload hangs')), page.evaluate(async () => {
        const worker = await navigator.serviceWorker?.getRegistration()
        return {
          phase: document.querySelector('.up-icon')?.getAttribute('data-phase'),
          note: document.querySelector('.up-note')?.textContent,
          worker: worker && { active: worker.active?.state, waiting: !!worker.waiting, installing: !!worker.installing },
          checks: performance.getEntriesByType('resource')
            .filter((e) => /\/\?fresh=|\/api\/update|\/auth\/csrf/.test(e.name))
            .slice(-8).map((e) => [new URL(e.name).pathname, e.responseStatus, Math.round(e.duration)]),
        }
      }).catch(() => 'reloading')])
      const later = await expect.poll(w.running, { timeout: 60000 }).toBe(next).then(() => Date.now() - pressed, () => null)
      console.error('Update did not finish in time', { size, loads: w.loads() - count, state: JSON.stringify(state), finishedAfterMs: later })
      throw error
    }
    await expect(page.locator('.workspace')).toBeVisible()
    await expect(button).toHaveCount(0)
    await page.waitForTimeout(550)
    assert.equal(w.loads(), count + 1)
    assert.deepEqual(await boxes(), before, size + ' controls moved after update')
    await w.context.close()
    console.log('ok update ready, working, waiting, failed and one-press recovery', size)
  }
}
