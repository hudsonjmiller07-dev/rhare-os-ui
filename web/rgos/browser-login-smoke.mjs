// Verify subscription activation and chat delivery through the real local
// worker. The only executables are offline test clients in a private folder.
// A test-controlled gate releases each simulated browser callback.
import { chromium, expect, webkit } from '@playwright/test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { createApp } from '../../rgos/server/http.mjs'
import { createRuntime } from '../../rgos/server/runtime.mjs'
import { createSubscriptions } from '../../rgos/server/subscriptions.mjs'

const wk = process.env.RGOS_WEBKIT === '1'
const engine = wk ? 'WebKit' : 'Chrome'
const directory = await mkdtemp(join(tmpdir(), 'rgos-browser-login-'))
const bin = join(directory, 'fixture')
await writeFile(
  bin,
  '#!' +
    process.execPath +
    '\n' +
    String.raw`
const fs = require('node:fs'),
  path = require('node:path')
const claude = !!process.env.CLAUDE_CONFIG_DIR
const who = claude ? 'claude' : 'chatgpt'
const config = process.env.CLAUDE_CONFIG_DIR || process.env.CODEX_HOME
if (
  !config ||
  path.basename(config) !== (claude ? '.claude' : '.codex') ||
  fs.realpathSync(path.dirname(config)) !== __dirname + '/profiles/' + who
)
  process.exit(6)
const args = process.argv.slice(2)
const flag = config + '/approved'
const signed = fs.existsSync(flag)
const log = (a) => fs.appendFileSync(__dirname + '/invocations', who + ' ' + a + '\n')
const waitForOwner = (done) => {
  const gate = setInterval(() => {
    if (!fs.existsSync(__dirname + '/allow-' + who)) return
    clearInterval(gate)
    done()
  }, 40)
}
const authorize = () => {
  fs.mkdirSync(config, { recursive: true, mode: 0o700 })
  fs.writeFileSync(flag, 'yes')
}
const emit = (v) => console.log(JSON.stringify(v))
if (args.includes('status')) {
  log('status-' + signed)
  if (claude)
    emit({
      loggedIn: signed,
      authMethod: signed ? 'claude.ai' : 'none',
      apiProvider: 'firstParty',
      subscriptionType: signed ? 'max' : null,
      configDirectory: config,
    })
  else console.log(signed ? 'Logged in using ChatGPT' : 'not logged in')
  if (!signed) process.exitCode = 1
} else if (claude && args.includes('login') && args.includes('--claudeai')) {
  log('login')
  console.log('Opening browser to sign in…')
  console.log("If the browser didn't open, visit: https://example.invalid/never-send-test")
  waitForOwner(authorize)
} else if (!claude && args[0] === 'app-server') {
  log('app-server')
  const loginId = '11111111-2222-4111-8555-111111111111'
  const authUrl =
    'https://auth.openai.com/oauth/authorize?' +
    new URLSearchParams({
      response_type: 'code',
      client_id: 'synthetic',
      redirect_uri: 'http://localhost:1455/auth/callback',
      code_challenge_method: 'S256',
      code_challenge: 'X'.repeat(43),
      state: 'never-send-test-editor-fake',
    })
  require('node:readline')
    .createInterface({ input: process.stdin })
    .on('line', (line) => {
      const { id, method, params } = JSON.parse(line)
      if (method === 'initialize') emit({ id, result: { codexHome: fs.realpathSync(config) } })
      else if (method === 'account/login/start' && params.type === 'chatgpt') {
        emit({ id, result: { type: 'chatgpt', loginId, authUrl } })
        waitForOwner(() => {
          authorize()
          emit({ method: 'account/login/completed', params: { loginId, success: true } })
        })
      } else if (method !== 'initialized') process.exit(9)
    })
} else if (signed && ((claude && args[0] === '-p') || (!claude && args[0] === 'exec'))) {
  const text = fs.readFileSync(0, 'utf8')
  if (!text.includes('Sample from the composer ' + who)) process.exit(11)
  log('answer')
  const answer = 'Sample answer via ' + who
  if (claude) {
    const session_id = 'fixture'
    if (args.includes('--include-partial-messages'))
      emit({type:'system',subtype:'init',apiKeySource:'none',tools:[],mcp_servers:[],session_id})
    emit({ type: 'result', subtype: 'success', result: answer, session_id })
  } else {
    emit({ type: 'item.completed', item: { type: 'agent_message', text: answer } })
    emit({ type: 'turn.completed' })
  }
} else process.exit(7)
`,
  { mode: 0o700 },
)
const listeners = new Set(),
  errors = [],
  posted = []
let opens = 0
const subscriptions = createSubscriptions({
  directory,
  platform: 'darwin',
  host: {
    RGOS_CLAUDE_BIN: bin,
    RGOS_CHATGPT_BIN: bin,
    RGOS_GEMINI_BIN: join(directory, 'missing'),
    RGOS_GROK_BIN: join(directory, 'missing'),
  },
  onAccountChange: (id) => runtime.subscriptionChanged(id),
  launch: () => {
    errors.push('unexpected terminal')
    throw Error('blocked')
  },
  open: async (url) => {
    assert.equal(new URL(url).searchParams.get('state'), 'never-send-test-editor-fake')
    opens++
  },
})
const runtime = createRuntime({
  path: join(directory, 'fixture.sqlite'),
  availability: subscriptions.availability,
  runWithFallback: subscriptions.runWithFallback,
  memoryOptions: { env: {} },
  onChange: () => listeners.forEach((f) => f()),
})
const server = createApp({
  runtime,
  subscriptions,
  dist: process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url)),
  push: { publicKey: null, hasDevices: () => false },
  subscribe(f) {
    listeners.add(f)
    return () => listeners.delete(f)
  },
  computer: () => ({configured:true,host:'Hetzner',name:'Test',memory:1000,available:500,cores:1,os:'Linux',uptime:60}),
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
const log = async () =>
  (await readFile(join(directory, 'invocations'), 'utf8').catch(() => '')).trim().split('\n')
let browser, page
try {
  const north = await runtime.action({ type: 'createBot', name: 'North', order: ['claude'] })
  const south = await runtime.action({ type: 'createBot', name: 'South', order: ['chatgpt'] })
  browser = wk
    ? await webkit.launch({ headless: true })
    : await chromium.launch({ headless: true })
  page = await browser.newPage({
    serviceWorkers: 'block',
    viewport: wk ? { width: 320, height: 700 } : { width: 1230, height: 810 },
    hasTouch: wk,
    isMobile: wk,
  })
  page.setDefaultTimeout(7000)
  await page.context().route('**/*', (r) => {
    if (new URL(r.request().url()).origin === origin) return r.continue()
    errors.push('external blocked')
    return r.abort()
  })
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('response', async (r) => {
    if (r.status() >= 400) errors.push([r.status(), new URL(r.url()).pathname])
    if (r.url().includes('subscriptions')) {
      const data = await r.text().catch(() => '')
      if (/never-send-test|oauth\/authorize/i.test(data)) errors.push('leaked')
    }
  })
  page.on('request', (req) => {
    if (req.url().endsWith('/api/subscriptions') && req.method() === 'POST') posted.push(req.postDataJSON())
  })
  const dlg = page.getByRole('dialog', { name: 'Connect apps' })
  const b = (name, scope = dlg) => scope.getByRole('button', { name, exact: true })
  const screen = async (name) => {
    if (process.env.RGOS_SCREENSHOTS)
      await page.screenshot({
        path: join(process.env.RGOS_SCREENSHOTS, 'login-' + engine + '-' + name + '.png'),
        animations: 'disabled',
      })
  }
  for (const [id, client, provider, thread] of [
    ['claude', 'Claude Code', 'Claude', north],
    ['chatgpt', 'Codex', 'ChatGPT', south],
  ]) {
    await page.goto(origin + '/n/' + thread.threadId)
    if (wk && id === 'chatgpt') {
      await b('Chat tools', page).first().click()
      await page.getByRole('menuitem', { name: 'Connect apps', exact: true }).click()
    } else await b('Connect apps', page).first().click()
    await b('Connect ' + provider).click()
    const confirm = b('Connect ' + (id === 'claude' ? client : provider))
    await expect(confirm).toBeDisabled()
    const check = dlg.getByRole('checkbox')
    await expect(check).not.toBeChecked()
    await check.check()
    await expect(confirm).toBeEnabled()
    assert(!(await log()).some((line) => line.startsWith(id + ' ')))
    await confirm.click()
    await expect(dlg.getByRole('status')).toContainText('Finish signing in on your Mac', { timeout: 8000 })
    await expect(b('Cancel sign-in')).toBeVisible()
    await screen(id + '-browser')
    assert.equal((await subscriptions.status()).providers.find((row) => row.id === id).enabled, false)
    await writeFile(join(directory, 'allow-' + id), 'approved')
    await expect(dlg.getByText('Signed in with ' + client, { exact: true })).toBeVisible({ timeout: 10000 })
    await screen(id + '-signed-in')
    assert(!(await log()).includes(id + ' answer'))
    assert.equal((await runtime.snapshot()).providers[id].ready, true)
    assert.equal(opens, id === 'claude' ? 0 : 1)
    assert(
      await dlg.evaluate(
        (el) => el.scrollWidth <= el.clientWidth + 1 && document.documentElement.scrollWidth <= innerWidth,
      ),
    )
    await b('Close dialog').click()
    await page.getByLabel('Message', { exact: true }).fill('Sample from the composer ' + id)
    await b('Send', page).click()
    await expect(page.getByRole('log')).toContainText('Sample answer via ' + id, { timeout: 8000 })
    await screen(id + '-answer')
    assert.equal((await log()).filter((line) => line === id + ' answer').length, 1)
    assert.equal(
      (await runtime.snapshot()).runs.filter(
        (run) => run.threadId === thread.threadId && run.status === 'done',
      ).length,
      1,
    )
    const events = (await log())
      .filter((line) => line.startsWith(id + ' '))
      .map((line) => line.slice(id.length + 1))
    assert.deepEqual(events.slice(0, 3), [
      'status-false',
      id === 'claude' ? 'login' : 'app-server',
      'status-true',
    ])
    // Availability refreshes may follow the response. Require the sign-in
    // recheck immediately before inference regardless of later probes.
    const answer = events.indexOf('answer')
    assert(answer > 3)
    // ChatGPT's model list is read between that recheck and the turn.
    assert.equal(events.slice(0, answer).findLast((event) => event !== 'app-server'), 'status-true')
  }
  assert.deepEqual(posted, [
    { provider: 'claude', action: 'connect', confirmed: true },
    { provider: 'chatgpt', action: 'connect', confirmed: true },
  ])
  assert.deepEqual(errors, [])
  console.log(
    'PASS',
    engine,
    'Claude Code and ChatGPT consent, isolated sign-in, automatic verification and chat replies.',
  )
} finally {
  await browser?.close()
  server.close()
  server.closeAllConnections()
  subscriptions.close()
  runtime.close()
  await rm(directory, { recursive: true, force: true })
}
