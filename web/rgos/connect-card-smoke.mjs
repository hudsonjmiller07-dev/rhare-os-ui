// The connect card inside a chat: the real card, server, chat worker and
// Composio adapter, with a made-up Composio and made-up sign-in pages.
// Nothing leaves the computer and no account is used.
//   node web/rgos/connect-card-smoke.mjs
// RGOS_TEST_DIST=/folder also checks the card inside that finished build.
// RGOS_TEST_ONLY='reload|blocked' picks checks, RGOS_TEST_SIZE=mac|phone picks
// one size and RGOS_SCREENSHOTS=/folder keeps a picture of every state.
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
import { connectionCheck, workspaceApps } from '../../rgos/server/composio-project.mjs'
import { createApp } from '../../rgos/server/http.mjs'
import { PROVIDERS } from '../../rgos/server/providers.mjs'
import { createRuntime } from '../../rgos/server/runtime.mjs'

const expect = strict.configure({ timeout: 12000 })
const here = fileURLToPath(new URL('./', import.meta.url))
const root = mkdtempSync(join(tmpdir(), 'rgos-connect-card-'))
const pictures = process.env.RGOS_SCREENSHOTS
if (pictures) mkdirSync(pictures, { recursive: true })
const only = process.env.RGOS_TEST_ONLY && new RegExp(process.env.RGOS_TEST_ONLY, 'i')
const sizes = {
  mac: { viewport: { width: 1000, height: 760 } },
  phone: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
}

// ---- A small page that shows the card the way a chat does ----
const styles = ['styles', 'navigation', 'app-icons', 'brand/theme', 'brand/chat', 'brand/connect-card', 'brand/vault-box']
const harness = `
import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
${styles.map((name) => `import ${JSON.stringify(here + name + '.css')}`).join('\n')}
import { ConnectCard } from ${JSON.stringify(here + 'brand/connect-card.tsx')}
window.calls = []
function Chat() {
  const [state, set] = useState()
  const [view, show] = useState({ hidden: [], disabled: false })
  window.view = show
  useEffect(() => {
    let live = true
    const read = async () => {
      try {
        const next = await (await fetch('/api/state', { headers: { 'X-Requested-With': 'XMLHttpRequest' } })).json()
        if (live) set(next)
      } catch {}
      if (live) setTimeout(read, 200)
    }
    read()
    return () => { live = false }
  }, [])
  if (!state) return null
  return <main className="chat"><div className="stream" style={{ paddingTop: 24 }}><div className="transcript">
    {state.messages.filter((m) => m.botId && m.status === 'done').map((m) => (
      <div className="turn" key={m.id} data-turn={m.id}>
        {m.connectRequest && !view.hidden.includes(m.id) && <ConnectCard
          slug={m.connectRequest} messageId={m.id} connected={m.connected} disabled={view.disabled}
          botName={state.bots.find((b) => b.id === m.botId).name}
          onNeedsKey={() => window.calls.push('key')}
          onManage={(slug) => window.calls.push('manage ' + slug)} />}
        <article className="theirs"><div className="bubble"><div className="msg">{m.text}</div></div></article>
      </div>))}
  </div></div></main>
}
createRoot(document.getElementById('root')).render(<Chat />)
`
const entry = '\0harness.tsx'
async function bundle(branded) {
  const outDir = join(root, 'dist-' + branded)
  await build({
    configFile: false,
    logLevel: 'error',
    root: here,
    publicDir: false,
    cacheDir: join(root, 'cache'),
    define: { __BRANDED__: String(branded) },
    resolve: { alias: { '@': fileURLToPath(new URL('../src', import.meta.url)) } },
    build: {
      outDir,
      emptyOutDir: true,
      rollupOptions: {
        input: 'harness',
        output: { entryFileNames: 'assets/app.js', assetFileNames: 'assets/[name][extname]' },
      },
      cssCodeSplit: false,
    },
    plugins: [
      {
        name: 'harness',
        enforce: 'pre',
        resolveId(id, from) {
          if (id === 'harness') return entry
          // Packages are looked up from the app's own folder.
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
    '<!doctype html><html lang="en" data-theme="dark"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Chat</title>' +
      css.map((name) => `<link rel="stylesheet" href="/assets/${name}">`).join('') +
      '<div id="root" style="height:100dvh"></div><script type="module" src="/assets/app.js"></script></html>',
  )
  return outDir
}

// ---- A made-up Composio ----
const signIn = 'https://connect.composio.dev/link/ln_offline_only'
function composio() {
  const world = {
    key: true,
    user: 'made-up-owner',
    calls: [],
    links: 0,
    accounts: [{ slug: 'slack', status: 'ACTIVE' }],
    schemes: ['OAUTH2'],
    link: signIn,
    hold: undefined,
    fail: undefined,
    project: () => (world.key ? { id: 'vault-1', revision: 1, value: 'fixture-only-key' } : undefined),
    set(slug, status) {
      world.accounts = world.accounts.filter((row) => row.slug !== slug)
      if (status) world.accounts.push({ slug, status })
    },
    async fetch(url, options) {
      const { origin, pathname, searchParams } = new URL(url)
      assert.equal(origin, 'https://backend.composio.dev')
      assert.equal(options.headers['x-api-key'], 'fixture-only-key')
      world.calls.push(pathname.split('/').at(-1))
      if (world.fail) return new Response('{}', { status: world.fail })
      const rows = world.accounts.map(({ slug, status }, i) => ({
        id: 'ca_' + slug + i,
        user_id: world.user,
        toolkit: { slug },
        status,
        is_disabled: !!world.off && slug === 'gmail',
        auth_config: { id: 'ac_' + slug, is_disabled: false },
      }))
      if (pathname.endsWith('/connected_accounts')) {
        const slug = searchParams.get('toolkit_slugs')
        const items = rows.filter((row) => !slug || (row.toolkit.slug === slug && row.status === 'ACTIVE'))
        return Response.json({ items, next_cursor: null, total_items: items.length, total_pages: 1, current_page: 1 })
      }
      if (pathname.endsWith('/session'))
{
        // A project without accounts is opened under the server's own first ID.
        const { user_id } = JSON.parse(options.body)
        if (world.accounts.length) assert.equal(user_id, world.user)
        world.user = user_id
        return Response.json({ session_id: 'trs_offline', config: { user_id } })
      }
      if (pathname.endsWith('/toolkits')) {
        const slug = searchParams.get('toolkits')
        return Response.json({
          items: [
            {
              slug,
              name: slug,
              is_no_auth: world.free,
              composio_managed_auth_schemes: world.schemes,
              connected_account: rows.find((row) => row.toolkit.slug === slug),
            },
          ],
        })
      }
      assert(pathname.endsWith('/link'), 'Unexpected request: ' + pathname)
      const { toolkit } = JSON.parse(options.body)
      world.links++
      await world.hold
      world.set(toolkit, 'INITIATED')
      return Response.json({ redirect_url: world.link })
    },
  }
  return world
}

const browser = await chromium.launch({ channel: 'chrome', headless: true })
const dist = await bundle(true)
let checks = 0
async function visit(size, run, { asks = ['gmail'], init, coop, clock, files = dist, theme, seed } = {}) {
  const world = composio()
  await seed?.(world)
  const prompts = []
  const actions = []
  const integrations = workspaceApps({ vault: { composioProject: world.project }, env: {}, fetcher: world.fetch })
  const replies = [...asks]
  const listeners = new Set()
  const runtime = createRuntime({
    path: ':memory:',
    onChange: () => listeners.forEach((listener) => listener()),
    memoryOptions: { env: {} },
    availability: async () => Object.fromEntries(PROVIDERS.map((id) => [id, { ready: true }])),
    appConnected: connectionCheck(integrations),
    runWithFallback: async ([provider], prompt) => {
      prompts.push(prompt)
      const slug = replies.shift()
      return {
        provider,
        attempts: [],
        text: JSON.stringify(
          slug
            ? { text: 'I can look through this once the app is connected.', connectRequest: slug }
            : { text: 'Thanks, I can carry on now.' },
        ),
      }
    },
  })
  const action = runtime.action.bind(runtime)
  // What the card itself sends. The server keeps its own copy of the runtime.
  runtime.action = (input) => {
    if (input.type === 'appConnected') actions.push(input.messageId)
    return action(input)
  }
  const { threadId } = await action({ type: 'createBot', name: 'Mara', order: ['claude'] })
  const settled = async () => (await runtime.snapshot()).runs.every((row) => row.status === 'done')
  for (const [n] of asks.entries()) {
    await action({ type: 'send', threadId, text: 'Made-up question ' + n, requestId: 'ask-' + n })
    await strict.poll(settled).toBe(true)
  }
  // Connect apps also asks about these. Made up, like everything else here.
  const computer = () => ({ configured: false, state: 'ready', name: 'Test' })
  const subscriptions = { status: async () => ({ providers: [] }) }
  const server = createApp({ runtime, integrations, computer, subscriptions, push: { publicKey: null }, dist: files, subscribe: (listener) => {
    listeners.add(listener)
    return () => listeners.delete(listener)
  } })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  const context = await browser.newContext({ ...sizes[size], serviceWorkers: 'block' })
  const errors = []
  const visits = []
  await context.route(
    (url) => url.origin !== origin && /^https?:$/.test(url.protocol),
    (route) => {
      const url = route.request().url()
      if (url !== signIn) {
        errors.push('Unexpected outside request to ' + new URL(url).host)
        return route.abort()
      }
      visits.push(route.request().headers().referer ?? '')
      return route.fulfill({
        contentType: 'text/html',
        headers: coop ? { 'Cross-Origin-Opener-Policy': 'same-origin' } : {},
        body: '<title>Made-up sign-in</title><p>Made-up sign-in page</p>',
      })
    },
  )
  if (init) await context.addInitScript(init)
  if (theme) await context.addInitScript((value) => addEventListener('DOMContentLoaded', () => (document.documentElement.dataset.theme = value)), theme)
  const page = await context.newPage()
  if (clock) await page.clock.install()
  page.setDefaultTimeout(12000)
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => {
    // A refused request is expected in a few checks and is logged by Chrome.
    if (message.type() === 'error' && !/status of 40|ERR_INTERNET/.test(message.text())) errors.push(message.text())
  })
  const cards = page.locator('.connect-card')
  const t = {
    world, page, context, cards, actions, prompts, replies, visits, origin, runtime, threadId, size, settled,
    card: cards.last(),
    press: (target) => (size === 'phone' ? target.tap() : target.click()),
    pill: (card = cards.last()) => card.getByRole('button'),
    says: (text, card = cards.last()) => expect(card.getByRole('status')).toHaveText(text),
    back: () => page.evaluate(() => dispatchEvent(new Event('focus'))),
    // The sign-in window that opens from a tap.
    async popup(target) {
      const [popup] = await Promise.all([context.waitForEvent('page'), t.press(target)])
      return popup
    },
    async told(count = 1) {
      await expect.poll(() => actions.length).toBe(count)
      await strict.poll(settled).toBe(true)
    },
    // Every picture is also a check: nothing cut off, nothing off the screen.
    async picture(name) {
      const wrong = await page.evaluate(() => {
        const found = []
        if (document.documentElement.scrollWidth > innerWidth) found.push('the page scrolls sideways')
        const stream = document.querySelector('.stream')
        if (stream.scrollWidth > stream.clientWidth) found.push('the chat scrolls sideways')
        for (const card of document.querySelectorAll('.connect-card')) {
          const area = card.getBoundingClientRect()
          const turn = card.parentElement.getBoundingClientRect()
          if (area.left < turn.left - 0.5 || area.right > turn.right + 0.5) found.push('a card leaves the chat')
          const status = card.querySelector('small')
          if (status.scrollWidth > status.clientWidth + 1 || status.scrollHeight > status.clientHeight + 2)
            found.push('text is cut off: ' + status.textContent)
          const pill = card.querySelector('button').getBoundingClientRect()
          if (pill.right > area.right || pill.left < status.getBoundingClientRect().right) found.push('the button overlaps')
        }
        return found
      })
      assert.deepEqual(wrong, [], 'Layout at ' + name)
      if (pictures)
        await page.screenshot({
          path: join(pictures, [size, theme ?? 'dark', name].join('-') + '.png'),
          animations: 'disabled',
        })
    },
  }
  try {
    const address = origin + (files === process.env.RGOS_TEST_DIST ? '/n/' + threadId : '/')
    await page.goto(address)
    if (files === dist) await expect(cards).toHaveCount(asks.length)
    await run(t)
    // Nothing private is left behind, whatever happened above.
    const left = await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, location.href, history.state]))
    assert(!/composio\.dev|ln_|csrf|fixture|Made-up|look through/.test(left), 'Something private was stored: ' + left)
    assert.equal(page.url(), address)
    assert.deepEqual(errors, [])
    checks++
  } catch (error) {
    if (pictures) await page.screenshot({ path: join(pictures, 'failed-' + size + '.png') }).catch(() => {})
    throw error
  } finally {
    await context.close()
    server.closeAllConnections()
    server.close()
    runtime.close()
  }
}

// ---- What the owner does ----
const tests = {
  async 'connect and carry on'(size) {
    await visit(size, async (t) => {
      const { world, page, cards } = t
      const heights = new Set()
      const measure = async () => heights.add((await t.card.boundingBox()).height)
      await t.says('Mara needs this app')
      await expect(t.pill()).toBeVisible()
      await measure()
      await t.picture('1-ready')
      // The older card starts the same sign-in. Both show it.
      const target = await t.pill(cards.first()).boundingBox()
      if (size === 'phone') assert(target.height >= 44 && target.width >= 44, 'Small target')
      assert.equal(world.calls.length, 0, 'Composio was contacted before a tap')
      // Hold the link back so the first page is seen before there is one.
      let release
      world.hold = new Promise((done) => (release = done))
      const popup = await t.popup(t.pill(cards.first()))
      for (const card of await cards.all()) await t.says('Opening sign-in…', card)
      await expect(popup.locator('body')).toHaveText('Opening Gmail sign-in…')
      await measure()
      await t.picture('2-opening')
      // More taps while it opens change nothing.
      await t.pill().dispatchEvent('click')
      await t.pill().dispatchEvent('click')
      release()
      await popup.waitForURL(signIn)
      assert.equal(world.links, 1)
      assert.equal(await popup.evaluate(() => opener), null)
      assert.deepEqual(t.visits, [''])
      for (const card of await cards.all()) await t.says('Finish signing in, then come back', card)
      await measure()
      await t.picture('3-waiting')
      world.set('gmail', 'ACTIVE')
      await popup.close()
      // Coming back sends several events at once.
      await t.back()
      await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
      for (const card of await cards.all()) await t.says('Connected · 1 account', card)
      await t.told()
      await measure()
      const ids = await page.locator('[data-turn]').evaluateAll((rows) => rows.map((row) => row.dataset.turn))
      assert.deepEqual(t.actions, [ids[1]], 'The newest request should carry on')
      for (const card of await cards.all()) await expect(t.pill(card)).toHaveText('Manage')
      await t.picture('4-connected')
      assert.equal(t.prompts.length, 3)
      assert.match(t.prompts[2], /Connected Gmail\./)
      await t.press(t.pill())
      assert.deepEqual(await page.evaluate(() => window.calls), ['manage gmail'])
      // Reload: still connected, nothing is sent again and Composio is not asked.
      const asked = world.calls.length
      await page.reload()
      for (const card of await cards.all()) await t.says('Connected · 1 account', card)
      await page.waitForTimeout(600)
      assert.equal(t.actions.length, 1)
      assert.equal(world.calls.length, asked)
      for (const card of await cards.all()) await expect(t.pill(card)).toHaveText('Manage')
      assert.deepEqual([...heights], [76], 'The card changed height')
    }, { asks: ['gmail', 'gmail'] })
  },
  async 'light theme'(size) {
    await visit(size, async (t) => {
      await expect(t.pill()).toBeVisible()
      await t.picture('1-ready')
      const popup = await t.popup(t.pill())
      await popup.waitForURL(signIn)
      await t.says('Finish signing in, then come back')
      await t.picture('3-waiting')
    }, { theme: 'light', asks: ['googlecalendar', 'notion', 'googledrive'] })
  },
  async 'gentle checks find it without coming back'(size) {
    await visit(size, async (t) => {
      const popup = await t.popup(t.pill())
      await popup.waitForURL(signIn)
      const asked = t.world.calls.length
      await t.page.waitForTimeout(2500)
      assert.equal(t.world.calls.length, asked, 'Checked too eagerly')
      t.world.set('gmail', 'ACTIVE')
      await t.says('Connected · 1 account')
      await t.told()
    })
  },
  async 'closed without finishing'(size) {
    await visit(size, async (t) => {
      const popup = await t.popup(t.pill())
      await popup.waitForURL(signIn)
      await popup.close()
      await t.back()
      await t.says('Sign-in wasn’t finished')
      await t.picture('cancelled')
      assert.equal(t.actions.length, 0)
      const again = await t.popup(t.pill())
      await again.waitForURL(signIn)
      t.world.set('gmail', 'ACTIVE')
      await t.back()
      await t.told()
    })
  },
  async 'sign-in page that cuts its ties'(size) {
    // Many sign-in pages look closed from here while they are still open.
    await visit(size, async (t) => {
      const popup = await t.popup(t.pill())
      await popup.waitForURL(signIn)
      await t.back()
      await t.says('Sign-in wasn’t finished')
      t.world.set('gmail', 'ACTIVE')
      await t.back()
      await t.says('Connected · 1 account')
      await t.told()
    }, { coop: true })
  },
  async 'reopen'(size) {
    await visit(size, async (t) => {
      const popup = await t.popup(t.pill())
      await popup.waitForURL(signIn)
      await expect(t.pill()).toHaveText('Reopen')
      const again = await t.popup(t.pill())
      await again.waitForURL(signIn)
      assert.equal(await again.evaluate(() => opener), null)
      assert.equal(t.world.links, 1, 'Reopen made a second link')
    })
  },
  async 'blocked popup'(size) {
    await visit(size, async (t) => {
      await t.press(t.pill())
      await t.says('Your sign-in page is ready')
      await t.picture('blocked')
      assert.equal(t.context.pages().length, 1)
      await t.page.evaluate(() => (window.allow = true))
      const popup = await t.popup(t.pill())
      await popup.waitForURL(signIn)
      await t.says('Finish signing in, then come back')
      assert.equal(t.world.links, 1)
    }, { init: () => {
      const open = window.open
      window.open = (...input) => (window.allow ? open.call(window, ...input) : null)
    } })
  },
  async 'no window handle'(size) {
    // A Home Screen app can open the page and still return nothing.
    await visit(size, async (t) => {
      await t.press(t.pill())
      await expect.poll(() => t.visits.length).toBeGreaterThan(0)
      await t.says('Your sign-in page is ready')
      t.world.set('gmail', 'ACTIVE')
      await t.back()
      await t.says('Connected · 1 account')
      await t.told()
    }, { init: () => {
      const open = window.open
      window.open = (...input) => void open.call(window, ...input) ?? null
    } })
  },
  async 'Mac window'(size) {
    // It hands the link to the real browser and gets no handle. No blank page first.
    await visit(size, async (t) => {
      await t.press(t.pill())
      await t.says('Finish signing in, then come back')
      assert.deepEqual(await t.page.evaluate(() => window.opened), [[signIn, '_blank', 'noopener,noreferrer']])
      await expect(t.pill()).toHaveText('Reopen')
      t.world.set('gmail', 'ACTIVE')
      await t.back()
      await t.told()
    }, { init: () => {
      window.opened = []
      window.open = (...input) => (window.opened.push(input), null)
      addEventListener('DOMContentLoaded', () => (document.documentElement.dataset.mac = ''))
    } })
  },
  async 'reload while signing in'(size) {
    await visit(size, async (t) => {
      const popup = await t.popup(t.pill())
      await popup.waitForURL(signIn)
      await t.says('Finish signing in, then come back')
      await t.page.reload()
      await t.says('Finish signing in, then come back')
      // The link was never stored, so Reopen asks for a new one.
      const again = await t.popup(t.pill())
      await again.waitForURL(signIn)
      assert.equal(t.world.links, 2)
      await expect(t.pill()).toHaveText('Reopen')
      t.world.set('gmail', 'ACTIVE')
      await t.page.reload()
      await t.says('Connected · 1 account')
      await t.told()
      await t.page.reload()
      await t.says('Connected · 1 account')
      await t.page.waitForTimeout(500)
      assert.equal(t.actions.length, 1)
    })
  },
  async 'ten minutes'(size) {
    await visit(size, async (t) => {
      const popup = await t.popup(t.pill())
      await popup.waitForURL(signIn)
      await t.says('Finish signing in, then come back')
      const asked = t.world.calls.length
      for (let i = 0; i < 61; i++) {
        await t.page.clock.runFor(10_000)
        await t.page.waitForTimeout(15)
      }
      await t.says('Sign-in ran out of time')
      await t.picture('expired')
      const used = t.world.calls.length - asked
      const checks = t.world.calls.slice(asked).filter((name) => name === 'session').length
      assert(checks >= 10 && checks <= 32, 'Checked ' + checks + ' times in ten minutes')
      await t.page.clock.runFor(60_000)
      await t.page.waitForTimeout(100)
      assert.equal(t.world.calls.length - asked, used, 'It kept checking')
      // Finished late in the page that was still open.
      t.world.set('gmail', 'ACTIVE')
      await t.back()
      await t.page.clock.runFor(1000)
      await t.says('Connected · 1 account')
    }, { clock: true })
  },
  async 'leaving the chat while it opens'(size) {
    await visit(size, async (t) => {
      let release
      t.world.hold = new Promise((done) => (release = done))
      const popup = await t.popup(t.pill())
      const id = await t.page.locator('[data-turn]').getAttribute('data-turn')
      await t.page.evaluate((id) => window.view({ hidden: [id] }), id)
      await expect(t.cards).toHaveCount(0)
      release()
      await popup.waitForURL(signIn)
      t.world.set('gmail', 'ACTIVE')
      await t.back()
      await t.told()
      await t.page.evaluate(() => window.view({ hidden: [] }))
      await t.says('Connected · 1 account')
    })
  },
  async 'offline'(size) {
    await visit(size, async (t) => {
      await expect(t.pill()).toBeVisible()
      await t.context.setOffline(true)
      await t.says('You’re offline')
      await t.picture('offline')
      await expect(t.pill()).toHaveAttribute('aria-disabled', 'true')
      await t.pill().dispatchEvent('click')
      assert.equal(t.context.pages().length, 1)
      await t.context.setOffline(false)
      await t.says('Mara needs this app')
      const popup = await t.popup(t.pill())
      await popup.waitForURL(signIn)
    })
  },
  async 'failed, then fine'(size) {
    await visit(size, async (t) => {
      t.world.fail = 500
      await t.press(t.pill())
      await t.says('Composio couldn’t check your key')
      await t.picture('failed-key')
      await t.press(t.pill())
      assert.deepEqual(await t.page.evaluate(() => window.calls), ['key'])
      t.world.fail = undefined
      t.world.link = 'https://connect.composio.dev.example.org/link/ln_offline_only'
      await t.says('Mara needs this app')
      await t.press(t.pill())
      await t.says('Couldn’t open the sign-in')
      await t.picture('failed')
      await expect.poll(() => t.context.pages().length).toBe(1) // The empty page was closed.
      t.world.link = signIn
      const popup = await t.popup(t.pill())
      await popup.waitForURL(signIn)
    })
  },
  async 'links that are not allowed'(size) {
    await visit(size, async (t) => {
      // The server refuses these too. Here the card must do it alone.
      for (const url of ['http://connect.composio.dev/link/ln_x', 'https://evil.example/link/ln_x', 'https://a:b@app.composio.dev/link/ln_x', 'https://app.composio.dev/other', 'javascript:alert(1)']) {
        await t.page.route('**/api/integrations', (route) =>
          route.request().postDataJSON()?.action === 'connect' ? route.fulfill({ json: { url } }) : route.fallback())
        await t.press(t.pill())
        await t.says('Couldn’t open the sign-in')
        await t.page.unroute('**/api/integrations')
      }
      assert.deepEqual(t.visits, [])
    })
  },
  async 'no key yet'(size) {
    await visit(size, async (t) => {
      await t.says('Add your Composio key first')
      await expect(t.pill().locator('svg.lucide-key')).toBeVisible()
      await t.picture('no-key')
      await t.press(t.pill())
      assert.deepEqual(await t.page.evaluate(() => window.calls), ['key'])
      assert.equal(t.context.pages().length, 1)
      assert.equal(t.world.calls.length, 0)
      t.world.key = true // Saved in the Vault box.
      await t.says('Mara needs this app')
      await expect(t.pill().locator('svg.lucide-key')).toHaveCount(0)
      const popup = await t.popup(t.pill())
      await popup.waitForURL(signIn)
    }, { seed: (world) => (world.key = false) })
  },
  async 'already connected'(size) {
    await visit(size, async (t) => {
      await t.says('Mara needs this app')
      // The chat hears about our own hand-over late, after a newer answer.
      await t.page.route('**/api/state', async (route) => {
        const response = await route.fetch()
        await new Promise((done) => setTimeout(done, 1500))
        await route.fulfill({ response }).catch(() => {})
      })
      await t.press(t.pill())
      await t.says('Connected · 1 account')
      await t.told()
      assert.equal(t.world.links, 0)
      await expect.poll(() => t.context.pages().length).toBe(1)
      // Disconnected somewhere else: Manage, then back.
      await t.press(t.pill())
      t.world.set('slack', 'EXPIRED')
      await t.back()
      await t.says('Needs a new sign-in')
      const seen = await t.page.evaluate(async () => {
        const status = document.querySelector('.connect-card small')
        const texts = new Set([status.textContent])
        const watch = new MutationObserver(() => texts.add(status.textContent))
        watch.observe(status, { childList: true, characterData: true, subtree: true })
        await new Promise((done) => setTimeout(done, 3500))
        return [...texts]
      })
      assert.deepEqual(seen, ['Needs a new sign-in'], 'An older mark overruled a newer answer')
      await t.page.unrouteAll({ behavior: 'ignoreErrors' })
      await t.picture('renew')
    }, { asks: ['slack'] })
  },
  async 'asked again while connected'(size) {
    // The newest request still has a waiting bot, so it offers to carry on.
    await visit(size, async (t) => {
      const popup = await t.popup(t.pill())
      await popup.waitForURL(signIn)
      t.world.set('gmail', 'ACTIVE')
      await t.back()
      await t.told()
      t.replies.push('gmail')
      await t.runtime.action({ type: 'send', threadId: t.threadId, text: 'Made-up question again', requestId: 'again' })
      await expect(t.cards).toHaveCount(2)
      await t.says('Connected · 1 account')
      await expect(t.pill(t.cards.first())).toHaveText('Manage')
      await expect(t.pill()).toHaveText('Continue')
      await t.picture('asked-again')
      const asked = t.world.calls.length
      await t.page.reload()
      await expect(t.pill()).toHaveText('Continue')
      assert.equal(t.world.calls.length, asked, 'Composio was contacted without a tap')
      await t.press(t.pill())
      await t.told(2)
      await expect(t.pill()).toHaveText('Manage')
      assert.equal(t.world.links, 1)
    })
  },
  async 'finished on another device'(size) {
    await visit(size, async (t) => {
      const popup = await t.popup(t.pill())
      await popup.waitForURL(signIn)
      await popup.close()
      await t.back()
      await t.says('Sign-in wasn’t finished')
      t.world.set('gmail', 'ACTIVE')
      const id = await t.page.locator('[data-turn]').getAttribute('data-turn')
      await t.runtime.action({ type: 'appConnected', messageId: id })
      await t.says('Connected')
      await expect(t.pill()).toHaveText('Manage')
      await t.page.waitForTimeout(400)
      assert.equal(t.actions.length, 1)
    })
  },
  async 'brand-new Composio project'(size) {
    await visit(size, async (t) => {
      const popup = await t.popup(t.pill())
      await popup.waitForURL(signIn)
      t.world.set('gmail', 'ACTIVE')
      await t.back()
      await t.says('Connected · 1 account')
      await t.told()
    }, { seed: (world) => (world.accounts = []) })
  },
  async 'an app without sign-in'(size) {
    await visit(size, async (t) => {
      await t.press(t.pill())
      await t.says('Ready · No sign-in needed')
      await t.told()
      await t.picture('no-sign-in')
      await expect.poll(() => t.context.pages().length).toBe(1)
    }, { asks: ['hackernews'], seed: (world) => (world.free = true) })
  },
  async 'an account that is turned off'(size) {
    await visit(size, async (t) => {
      const popup = await t.popup(t.pill())
      await popup.waitForURL(signIn)
      t.world.set('gmail', 'ACTIVE')
      t.world.off = true
      await t.back()
      await t.says('Turned off in Composio')
      await t.picture('turned-off')
      assert.equal(t.actions.length, 0, 'The bot was told about an app it cannot use')
      await expect(t.pill()).toHaveText('Manage')
    })
  },
  async 'unavailable'(size) {
    await visit(size, async (t) => {
      await t.press(t.pill())
      await t.says('This app needs setup in Composio')
      await t.picture('unavailable')
      await t.press(t.pill())
      assert.deepEqual(await t.page.evaluate(() => window.calls), ['manage threads'])
    }, { asks: ['threads'], seed: (world) => (world.schemes = []) })
  },
  async 'server restart and a refused hand-over'(size) {
    await visit(size, async (t) => {
      const popup = await t.popup(t.pill())
      await popup.waitForURL(signIn)
      // The next request carries an old token once, as after a restart.
      let stale = true
      await t.page.route('**/api/integrations', (route) => {
        if (!stale) return route.fallback()
        stale = false
        return route.fulfill({ status: 403, json: { error: 'Access denied.' } })
      })
      let refuse = true
      await t.page.route('**/api/action', (route) =>
        refuse ? route.fulfill({ status: 400, json: { error: 'Could not check this connection. Try again.' } }) : route.fallback())
      t.world.set('gmail', 'ACTIVE')
      await t.back()
      await t.says('Could not check this connection. Try again.')
      await t.picture('continue')
      refuse = false
      await t.press(t.pill())
      await t.told()
      await expect(t.pill()).toHaveText('Manage')
    })
  },
  async 'keyboard, screen reader and calm motion'(size) {
    if (size === 'phone') return
    await visit(size, async (t) => {
      await t.page.emulateMedia({ reducedMotion: 'reduce' })
      const group = t.page.getByRole('group', { name: 'Google Analytics connection' })
      await expect(group).toBeVisible()
      await t.page.keyboard.press('Tab')
      const button = t.page.getByRole('button', { name: 'Connect Google Analytics' })
      await expect(button).toBeFocused()
      await t.picture('focus')
      const [popup] = await Promise.all([t.context.waitForEvent('page'), t.page.keyboard.press('Enter')])
      await popup.waitForURL(signIn)
      const reopen = t.page.getByRole('button', { name: 'Reopen Google Analytics sign-in' })
      await expect(reopen).toBeFocused()
      t.world.set('google_analytics', 'ACTIVE')
      await t.back()
      await expect(t.page.getByRole('button', { name: 'Manage Google Analytics' })).toBeFocused()
      assert.equal(await t.pill().evaluate((el) => getComputedStyle(el).transitionProperty), 'none')
      await t.page.evaluate(() => window.view({ hidden: [], disabled: true }))
      await expect(t.pill()).toHaveAttribute('aria-disabled', 'true')
      await t.pill().dispatchEvent('click')
      assert.deepEqual(await t.page.evaluate(() => window.calls), [])
    }, { asks: ['google_analytics'] })
  },
  async 'inside the real app'(size) {
    if (!process.env.RGOS_TEST_DIST) return
    await visit(size, async (t) => {
      const { page, cards, world } = t
      await expect(cards).toHaveCount(2)
      await expect(t.pill()).toBeVisible()
      const bottom = async () => (await t.card.boundingBox()).y
      const at = await bottom()
      await t.picture('app-1-ready')
      const popup = await t.popup(t.pill())
      await popup.waitForURL(signIn)
      await t.says('Finish signing in, then come back')
      assert.equal(await bottom(), at, 'The chat moved')
      await t.picture('app-2-waiting')
      world.set('gmail', 'ACTIVE')
      await popup.close()
      await t.back()
      await t.told()
      await expect(page.getByRole('log').getByText('Thanks, I can carry on now.')).toBeVisible()
      for (const card of await cards.all()) await t.says('Connected · 1 account', card)
      await t.picture('app-3-connected')
      // Manage, disconnect, close: the card notices when focus comes back to it.
      await t.press(t.pill())
      const dialog = page.getByRole('dialog').first()
      await expect(dialog).toBeVisible()
      world.set('gmail', undefined)
      await page.keyboard.press('Escape')
      await expect(dialog).toHaveCount(0)
      for (const card of await cards.all()) await t.says('Mara needs this app', card)
    }, { files: process.env.RGOS_TEST_DIST, asks: ['gmail', 'gmail'] })
  },
  async 'original build'(size) {
    if (size === 'phone') return
    await visit(size, async (t) => {
      await expect(t.page.locator('.bubble')).toHaveCount(1)
      await expect(t.cards).toHaveCount(0)
    }, { files: await bundle(false) })
  },
}
const failures = []
try {
  for (const size of Object.keys(sizes)) {
    if (process.env.RGOS_TEST_SIZE && process.env.RGOS_TEST_SIZE !== size) continue
    for (const [name, run] of Object.entries(tests)) {
      if (only && !only.test(name)) continue
      const before = checks
      try {
        await run(size)
        if (checks > before) console.log('ok   ' + size + ' · ' + name)
      } catch (error) {
        failures.push(size + ' · ' + name)
        console.log('FAIL ' + size + ' · ' + name + '\n' + error.stack)
      }
    }
  }
} finally {
  await browser.close()
  rmSync(root, { recursive: true, force: true })
}
if (failures.length) {
  console.log(failures.length + ' failed: ' + failures.join(', '))
  process.exitCode = 1
} else console.log('PASS connect card · ' + checks + ' checks')
