// The owner finishes a sign-in: the real page part, the real sign-ins and the
// real bots' browser, on made-up sites on this computer. No app, no model.
//   node web/rgos/browser-takeover-smoke.mjs        RGOS_TEST_OUTPUT=folder keeps pictures
import { chromium, expect } from '@playwright/test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer as plain } from 'node:http'
import { createServer } from 'node:https'
import { connect } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { build } from 'esbuild'
import { createGate } from '../../rgos/hosting/web-gate.mjs'
import { createService, createWebWorker } from '../../rgos/hosting/web-worker.mjs'
import { createBrowserLink } from '../../rgos/server/browser-link.mjs'
import { createSignIns } from '../../rgos/server/sign-ins.mjs'
import { createVault } from '../../rgos/server/vault.mjs'

const output = process.env.RGOS_TEST_OUTPUT
if (output) mkdirSync(output, { recursive: true })
const dir = mkdtempSync(join(tmpdir(), 'rgos-takeover-'))
const here = new URL('.', import.meta.url).pathname
const [key, cert] = ['key', 'cert'].map((name) => join(dir, name))
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert, '-subj', '/CN=example.com', '-days', '2'], { stdio: 'ignore' })
const sent = []
const page = (title, body) => `<!doctype html><meta name=viewport content="width=device-width"><title>${title}</title><body style="font:18px system-ui;margin:24px">${body}`
const sites = createServer({ key: readFileSync(key), cert: readFileSync(cert) }, (req, res) => {
  let body = ''
  req.on('data', (chunk) => { body += chunk })
  req.on('end', () => {
    sent.push(body)
    const html = (text) => res.writeHead(200, { 'content-type': 'text/html' }).end(text)
    if (req.url === '/in') return res.writeHead(303, { location: '/code' }).end()
    if (req.url === '/code' && body) return res.writeHead(303, body === 'code=482913' ? { location: '/home', 'set-cookie': 'sid=ok; Path=/' } : { location: '/code' }).end()
    if (req.url === '/code') return html(page('Check', '<h1>Check your phone</h1><p>Enter the code we sent you.</p><div style="height:500px"></div><form method=post><input name=code autocomplete=one-time-code style="font-size:20px;width:200px;height:44px"> <button>Verify</button></form>'))
    if (req.url === '/home') return html(page('Home', '<p>Sales last month: $4,870</p>'))
    html(page('Sign in', '<form method=post action=/in><input name=user type=email><input name=pass type=password><button>Sign in</button></form>'))
  })
})
sites.listen(0, '127.0.0.1')
await once(sites, 'listening')
const gate = createGate({ resolve: async () => ['93.184.215.14'], connect: () => connect(sites.address().port, '127.0.0.1') })
gate.listen(join(dir, 'gate'))
const worker = createWebWorker({ chromium, launch: { channel: 'chrome' }, pace: 30, gate: join(dir, 'gate'), page: { ignoreHTTPSErrors: true } })
const service = createService(worker)
service.listen(join(dir, 'web'))
const vaultKey = randomBytes(32)
const vault = createVault({ directory: dir, key: vaultKey })
await vault.action({ action: 'save', kind: 'login', label: 'Demo shop', fields: { site: 'shop.example.com', username: 'robin@demo.example' }, value: 'Made-Up-Pass-1' }, () => true)
const signIns = createSignIns({ directory: dir, key: vaultKey, vault, send: createBrowserLink({ socket: () => join(dir, 'web') }), patience: 60_000 })

const { outputFiles } = await build({
  stdin: {
    resolveDir: here, loader: 'tsx',
    contents: `import { createRoot } from 'react-dom/client'
      import './brand/theme.css'
      import './styles.css'
      import { BrowserTakeover } from './browser-takeover'
      const turn = await (await fetch('/turn')).json()
      const call = async (step) => {
        const res = await fetch('/api', { method: 'POST', body: JSON.stringify(step) })
        const reply = await res.json()
        if (!res.ok) throw Error(reply.error)
        return reply
      }
      const root = createRoot(document.getElementById('root'))
      root.render(<BrowserTakeover turn={turn} call={call} onClose={(how) => { document.title = how; root.render(null) }} />)`,
  },
  bundle: true, write: false, outdir: dir, format: 'esm', jsx: 'automatic', define: { __BRANDED__: 'true', 'process.env.NODE_ENV': '"production"' },
  loader: { '.woff2': 'empty', '.woff': 'empty', '.png': 'empty', '.svg': 'empty' }, external: ['/brand/*', '/fonts/*'], logLevel: 'error',
})
const file = (end) => outputFiles.find(({ path }) => path.endsWith(end)).text
const app = plain(async (req, res) => {
  if (req.url === '/app.js') return res.writeHead(200, { 'content-type': 'text/javascript' }).end(file('.js'))
  if (req.url === '/app.css') return res.writeHead(200, { 'content-type': 'text/css' }).end(file('.css'))
  if (req.url === '/turn') return res.end(JSON.stringify(signIns.waiting('chat')[0]))
  if (req.url !== '/api') return res.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><html data-theme=' + req.url.slice(2) + '><meta name=viewport content="width=device-width, viewport-fit=cover"><link rel=stylesheet href=/app.css><div id=root></div><script type=module src=/app.js></script>')
  const chunks = []
  for await (const chunk of req) chunks.push(chunk)
  try {
    res.end(JSON.stringify(await signIns.owner(JSON.parse(Buffer.concat(chunks)))))
  } catch (error) {
    res.writeHead(400).end(JSON.stringify({ error: error.message }))
  }
})
app.listen(0, '127.0.0.1')
await once(app, 'listening')

const browser = await chromium.launch({ channel: 'chrome' })
const sizes = {
  mac: { viewport: { width: 1200, height: 860 }, colorScheme: 'dark' },
  phone: { viewport: { width: 390, height: 760 }, isMobile: true, hasTouch: true, colorScheme: 'light' },
}
try {
  for (const [name, size] of Object.entries(sizes)) {
    const ctx = { botId: name, threadId: 'chat', signal: new AbortController().signal }
    const result = signIns.forTools.signIn({ site: 'shop.example.com' }, ctx)
    result.catch(() => {})
    for (let i = 0; i < 400 && !signIns.waiting('chat').length; i++) await new Promise((resolve) => setTimeout(resolve, 50))
    assert.equal(signIns.waiting('chat').length, 1, 'The page waits for the owner')
    const context = await browser.newContext(size)
    const screen = await context.newPage()
    const errors = []
    screen.on('pageerror', (error) => errors.push(error.message))
    await screen.goto('http://127.0.0.1:' + app.address().port + '/?' + size.colorScheme)
    const live = screen.getByRole('img', { name: 'Live picture of shop.example.com' })
    await expect(live).toBeVisible()
    await expect(screen.getByLabel('Working')).toHaveCount(0)
    if (output) await screen.screenshot({ path: join(output, name + '.png') })
    // Nothing runs out of the screen, and every button is large enough to tap.
    assert.equal(await screen.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
    for (const button of await screen.getByRole('button').all()) assert.ok((await button.boundingBox()).height >= 44, await button.innerText())
    // The code field is further down: scroll, tap it on the picture, type.
    await screen.getByRole('button', { name: 'Scroll down' }).click()
    await expect(screen.getByLabel('Working')).toHaveCount(0)
    const inside = worker.pages().find((one) => one.url().endsWith('/code'))
    const target = await inside.locator('[name=code]').boundingBox()
    const box = await live.boundingBox()
    const scale = box.width / inside.viewportSize().width
    const at = [box.x + (target.x + 30) * scale, box.y + (target.y + 20) * scale]
    if (size.hasTouch) await screen.touchscreen.tap(...at)
    else await screen.mouse.click(...at)
    await expect(screen.getByLabel('Working')).toHaveCount(0)
    const field = screen.getByLabel('Type into the page')
    await field.fill('482913')
    await screen.getByRole('button', { name: 'Type', exact: true }).click()
    await expect(field).toHaveValue('')
    await expect(screen.getByLabel('Working')).toHaveCount(0)
    assert.equal(await inside.locator('[name=code]').inputValue(), '482913')
    if (output) await screen.screenshot({ path: join(output, name + '-typed.png') })
    await field.press('Enter')
    await expect(screen.getByLabel('Working')).toHaveCount(0)
    await screen.getByRole('button', { name: 'I’m signed in' }).click()
    await expect(screen).toHaveTitle('done')
    const page = await result
    assert.match(page.text, /Sales last month: \$4,870/)
    assert.doesNotMatch(JSON.stringify(page), /482913|robin@|Made-Up/)
    assert.deepEqual([errors, signIns.waiting('chat')], [[], []])
    await signIns.owner({ action: 'forget' })
    await context.close()
    console.log('ok ' + name)
  }
  assert.equal(sent.filter((one) => one === 'code=482913').length, 2)
} finally {
  await browser.close()
  await worker.close()
  for (const one of [app, service, gate, sites]) {
    one.closeAllConnections()
    one.close()
  }
  rmSync(dir, { recursive: true, force: true })
}
