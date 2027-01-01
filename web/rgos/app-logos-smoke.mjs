// App logos in the real Connect apps gallery and in a chat link: the real
// tile, server and logo store, with a made-up logo host. Nothing leaves the
// computer.
//   node web/rgos/app-logos-smoke.mjs
// RGOS_SCREENSHOTS=/folder keeps a picture of every state.
import { chromium, expect as strict } from '@playwright/test'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { build, transformWithEsbuild } from 'vite'
import { common, createAppLogos } from '../../rgos/server/app-logos.mjs'
import { createApp } from '../../rgos/server/http.mjs'

const expect = strict.configure({ timeout: 12000 })
const here = fileURLToPath(new URL('./', import.meta.url))
const root = mkdtempSync(join(tmpdir(), 'rgos-app-logos-'))
const pictures = process.env.RGOS_SCREENSHOTS
if (pictures) mkdirSync(pictures, { recursive: true })
const sizes = {
  mac: { viewport: { width: 1000, height: 760 }, deviceScaleFactor: 2 },
  phone: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true },
}
const styles = ['styles', 'connections', 'navigation', 'app-icons', 'answer', 'brand/theme', 'brand/dialogs', 'brand/connect-apps']
const harness = `
import { useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
${styles.map((name) => `import ${JSON.stringify(here + name + '.css')}`).join('\n')}
import { AppGallery } from ${JSON.stringify(here + 'brand/connect-apps.tsx')}
import { AppTile } from ${JSON.stringify(here + 'app-icons.tsx')}
import { ProviderTile } from ${JSON.stringify(here + 'marks.tsx')}
const none = () => {}
const rows = [{ id: 'claude', group: 'Models', name: 'Claude', detail: 'Made up', terms: '', active: true, busy: false, icon: <ProviderTile id="claude" />, open: none }]
const states = new Map(['gmail', 'slack', 'notion'].map((slug) => [slug, { slug, name: slug, description: '', status: 'connected' }]))
function Page() {
  const place = useRef({ top: 0 })
  const [view, setView] = useState('All')
  const [open, setOpen] = useState(true)
  window.setOpen = setOpen
  return <>
    <p className="msg" style={{ margin: 0, padding: 4 }}>Made-up answer with <a className="answer-link"><AppTile slug="github" />a link</a>.</p>
    {open && <div className="overlay connect" role="dialog" style={{ position: 'fixed', top: 40, left: '50%', transform: 'translateX(-50%)' }}>
      <AppGallery rows={rows} local={{ configured: true, catalog: { total: 0 } }} fallback="x" accounts={{ configured: true, states, more: false, complete: true, failed: false, checking: false, retry: none }}
        view={view} setView={setView} query="" search={none} place={place} openApp={none} browse={none} problem={false} retry={none} waiting={false} close={none} />
    </div>}
  </>
}
createRoot(document.getElementById('root')).render(<Page />)
`
const entry = '\0harness.tsx'
async function bundle() {
  const outDir = join(root, 'dist')
  await build({
    configFile: false,
    logLevel: 'error',
    root: here,
    publicDir: false,
    cacheDir: join(root, 'cache'),
    define: { __BRANDED__: 'true' },
    resolve: { alias: { '@': fileURLToPath(new URL('../src', import.meta.url)) } },
    build: {
      outDir,
      rollupOptions: { input: 'harness', output: { entryFileNames: 'assets/app.js', assetFileNames: 'assets/[name][extname]' } },
      cssCodeSplit: false,
    },
    plugins: [
      {
        name: 'harness',
        enforce: 'pre',
        resolveId(id, from) {
          if (id === 'harness') return entry
          if (from === entry && /^react/.test(id)) return this.resolve(id, here + 'main.tsx')
        },
        load: (id) => (id === entry ? transformWithEsbuild(harness, 'harness.tsx', { jsx: 'automatic' }) : undefined),
      },
      react(),
      tailwindcss(),
    ],
  })
  const css = readdirSync(join(outDir, 'assets')).filter((name) => name.endsWith('.css'))
  writeFileSync(
    join(outDir, 'index.html'),
    '<!doctype html><html lang="en" data-theme="dark"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Logos</title>' +
      css.map((name) => `<link rel="stylesheet" href="/assets/${name}">`).join('') +
      '<div id="root"></div><script type="module" src="/assets/app.js"></script></html>',
  )
  return outDir
}

// A made-up mark per app: a black ring, so a dark tile would hide it.
const mark = (slug) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" fill="none" stroke="#000" stroke-width="4"/><circle cx="12" cy="12" r="5" fill="hsl(${common.indexOf(slug) * 17},90%,45%)"/></svg>`

let browser
let checks = 0
async function visit(size, theme, working) {
  const directory = mkdtempSync(join(root, 'data-'))
  const gate = Promise.withResolvers()
  const appLogos = createAppLogos({
    directory,
    async get(url) {
      await gate.promise
      if (!working) throw Error('offline')
      return new Response(mark(url.split('/').at(-1)), { headers: { 'cache-control': 'immutable' } })
    },
  })
  const server = createApp({ runtime: {}, push: { publicKey: null }, subscribe: () => () => {}, dist: join(root, 'dist'), appLogos })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  const context = await browser.newContext({ ...sizes[size], serviceWorkers: 'block' })
  const errors = []
  await context.route(
    (url) => url.origin !== origin && /^https?:$/.test(url.protocol),
    (route) => {
      errors.push('Outside request to ' + route.request().url())
      return route.abort()
    },
  )
  await context.addInitScript((value) => {
    addEventListener('DOMContentLoaded', () => (document.documentElement.dataset.theme = value))
    window.shifts = []
    new PerformanceObserver((list) => window.shifts.push(...list.getEntries().map((row) => row.value))).observe({ type: 'layout-shift', buffered: true })
  }, theme)
  const page = await context.newPage()
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => message.type() === 'error' && errors.push(message.text()))
  const boxes = () =>
    page.evaluate(() =>
      [...document.querySelectorAll('.ca-app-icon, .cg-row, .cg-count, .cg-stack, .answer-link')].map((node) => {
        const { x, y, width, height } = node.getBoundingClientRect()
        return [node.className.replace(/ ?has-logo/, ''), x, y, width, height].join()
      }),
    )
  const picture = async (name) => {
    if (!pictures) return
    const base = join(pictures, [size, theme, name].join('-'))
    await page.screenshot({ path: base + '.png', animations: 'disabled' })
    if (size === 'mac') await page.locator('.cg-count').screenshot({ path: base + '-stack.png', animations: 'disabled' })
  }
  try {
    await page.goto(origin)
    // A phone leaves out the "4 connected" button and its stack.
    const small = page.locator('.cg-count')
    await expect(page.locator('.cg-stack .ca-app-icon')).toHaveCount(3)
    if (size === 'phone') await expect(small).toBeHidden()
    const drawings = page.locator(size === 'phone' ? '.cg-row .ca-app-icon' : '.cg-stack .ca-app-icon')
    await expect(page.locator('.has-logo')).toHaveCount(0)
    for (const tile of (await drawings.all()).slice(0, 6)) await expect(tile.locator('svg')).toBeVisible()
    const before = await boxes()
    if (working) await picture('waiting')
    await page.evaluate(() => (window.shifts.length = 0))
    gate.resolve()
    if (working) {
      if (size === 'mac') await expect(page.locator('.cg-stack .has-logo')).toHaveCount(3)
      await expect(page.locator('.cg-row .has-logo').first()).toBeVisible()
      await expect(page.locator('.answer-link .has-logo')).toHaveCount(1)
      // The middle of the logo sits in the middle of its tile, at every size.
      const off = await page.evaluate(() =>
        [...document.querySelectorAll('.has-logo')].flatMap((tile) => {
          const a = tile.getBoundingClientRect()
          const b = tile.querySelector('img').getBoundingClientRect()
          const style = getComputedStyle(tile)
          const wrong = Math.abs(a.x + a.width / 2 - b.x - b.width / 2) > 0.6 || Math.abs(a.y + a.height / 2 - b.y - b.height / 2) > 0.6
          const fits = b.width <= a.width + 0.1 && b.height <= a.height + 0.1
          return wrong || !fits || style.backgroundColor !== 'rgb(255, 255, 255)' || getComputedStyle(tile.querySelector('svg')).visibility !== 'hidden'
            ? [tile.parentElement.className + ' ' + JSON.stringify([a, b, style.backgroundColor])]
            : []
        }),
      )
      assert.deepEqual(off, [])
    } else {
      // Past every retry: 1.5, 4 and 12 seconds.
      await page.waitForTimeout(18500)
      await expect(page.locator('.has-logo')).toHaveCount(0)
      // Tiles further down have not asked yet. Those on screen have given up.
      for (const tile of (await drawings.all()).slice(0, 6)) await expect(tile.locator('img')).toHaveCount(0)
      for (const tile of (await drawings.all()).slice(0, 6)) await expect(tile.locator('svg')).toBeVisible()
    }
    assert.deepEqual(await boxes(), before, 'Something moved')
    assert.deepEqual(await page.evaluate(() => window.shifts), [])
    await picture(working ? 'logos' : 'failed')
    if (working) {
      // Opening the page again shows the logos from the first frame.
      const first = await page.evaluate(async () => {
        window.setOpen(false)
        await new Promise((done) => setTimeout(done, 100))
        window.setOpen(true)
        while (!document.querySelector('.cg-stack')) await new Promise((done) => setTimeout(done))
        return document.querySelectorAll('.cg-row .has-logo').length
      })
      assert(first >= 5, 'Only ' + first + ' logos at once')
    }
    assert.deepEqual(errors, [])
    checks++
    console.log('ok   ' + [size, theme, working ? 'logos arrive late' : 'logo host is down'].join(' · '))
  } finally {
    await context.close()
    appLogos.close()
    server.close()
    server.closeAllConnections()
  }
}
try {
  await bundle()
  browser = await chromium.launch({ headless: true, channel: 'chrome' })
  for (const size of Object.keys(sizes)) for (const theme of ['dark', 'light']) await visit(size, theme, true)
  for (const size of Object.keys(sizes)) await visit(size, 'dark', false)
  console.log('PASS app logos · ' + checks + ' visits')
} finally {
  await browser?.close()
  rmSync(root, { recursive: true, force: true })
}
