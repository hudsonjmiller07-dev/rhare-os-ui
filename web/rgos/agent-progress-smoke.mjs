// Production adapters, scheduler, agent bridge, SQLite library, hand-off and UI.
// The two CLI streams, their account checks and the isolated test workspace are local fixtures.
// No provider handles a request. Both adapters point to the same isolated test executable.
// RGOS_TEST_DIST=<branded dist> RGOS_SCREENSHOTS=<pictures> node web/rgos/agent-progress-smoke.mjs [--idle]
// --pipeline runs only the server and adapter integration, without screenshots.
import { chromium, expect as match } from '@playwright/test'
import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'
import { createApp } from '../../rgos/server/http.mjs'
import { createRuntime } from '../../rgos/server/runtime.mjs'
import { buildLibrary, openLibrary } from '../../rgos/server/library.mjs'
import { runProvider, runWithFallback } from '../../rgos/server/providers.mjs'

const pipelineOnly = process.argv.includes('--pipeline')
const expect = match.configure({ timeout: 7000 })
const parent = resolve(process.env.TMPDIR || '.')
assert(Buffer.byteLength(parent) <= 66, 'Set TMPDIR to a shorter scratch folder for the local tool socket')
const base = mkdtempSync(join(parent, 'turn-'))
const pictures = process.env.RGOS_SCREENSHOTS || base
mkdirSync(pictures, { recursive: true })
process.env.TMPDIR = base
const task = 'Ask Bea to draft the trail notice. Check the library and run the route tests.'
const reply = 'Meadow trail opens at nine. The route tests passed.'
const peer = 'Meadow trail opens at nine.'
const tools = [
  ['update_owner', { text: 'I’ll check the trail schedule and run the route tests.' }],
  ['knowledge_search', { query: 'Meadow' }],
  ['computer_run', { command: 'node --test demo.test.mjs' }],
  ['ask_teammate', { teammate: 'Bea', request: 'Draft the trail notice for a nine o’clock opening.' }],
]
// Fixture executables produce measured CLI event shapes. Marker files stand in for
// model latency. They only contain step names. The actual MCP requests go through
// the normal per-turn shim below, including the nested teammate turn.
async function fixture(steps, reply, peer) {
  const fs = await import('node:fs')
  const { dirname, join } = await import('node:path')
  const args = process.argv.slice(2)
  const out = data => console.log(JSON.stringify(data))
  if (args[0] === 'auth') return out({ loggedIn: true, authMethod: 'claude.ai', apiProvider: 'firstParty', subscriptionType: 'max' })
  if (args[0] === 'login') return console.error('Logged in using ChatGPT')
  const claude = !!process.env.CLAUDE_CONFIG_DIR
  const dir = dirname(process.env.CLAUDE_CONFIG_DIR || process.env.CODEX_HOME)
  const helper = fs.readFileSync(0, 'utf8').includes('Private delegated task')
  const mark = name => fs.writeFileSync(join(dir, name), '')
  const wait = async name => {
    const max = Date.now() + 38000
    while (!fs.existsSync(join(dir, name))) {
      if (Date.now() > max) process.exit(1)
      await new Promise(done => setTimeout(done, 20))
    }
  }
  const send = (type, rest = {}) => out({ type, session_id: 'demo-session', ...rest })
  const stream = (type, rest) => send('stream_event', { parent_tool_use_id: null, event: { type, index: 0, ...rest } })
  if (claude) {
    if (!args.includes('--mcp-config')) process.exit(2)
    send('system', { subtype: 'init', apiKeySource: 'none', tools: helper ? [] : steps.map(([name]) => 'mcp__rgos__' + name),
      mcp_servers: [{ name: 'rgos', status: 'connected', source: 'dynamic' }], plugins: [] })
  } else {
    if (!args.some(arg => arg.startsWith('mcp_servers.rgos.command='))) process.exit(2)
    out({ type: 'thread.started' })
    out({ type: 'turn.started' })
  }
  if (helper) {
    mark('helper')
    await wait('peer-ready')
  } else {
    mark('thinking')
    await wait('start')
    for (const [i, [tool, input]] of steps.entries()) {
      const id = 'step_' + i
      const item = { id, type: 'mcp_tool_call', server: 'rgos', tool, arguments: input, result: null, error: null, status: 'in_progress' }
      if (claude) {
        const block = { type: 'tool_use', id, name: 'mcp__rgos__' + tool, input, caller: { type: 'direct' } }
        stream('content_block_start', { content_block: block })
        stream('content_block_stop')
        send('assistant', { parent_tool_use_id: null, message: { content: [block], stop_reason: null } })
      } else out({ type: 'item.started', item })
      mark('call-' + i)
      await wait('return-' + i)
      if (claude) send('user', { parent_tool_use_id: null, message: { content: [{ type: 'tool_result', tool_use_id: id, content: 'ok' }] } })
      else out({ type: 'item.completed', item: { ...item, status: 'completed', result: { content: [{ type: 'text', text: 'ok' }] } } })
    }
  }
  const text = JSON.stringify({ text: helper ? peer : reply })
  if (claude) {
    stream('content_block_start', { content_block: { type: 'text', text: '' } })
    stream('content_block_delta', { delta: { type: 'text_delta', text: text.slice(0, -3) } })
  } else out({ type: 'item.completed', item: { type: 'agent_message', id: 'final', text, phase: 'final_answer' } })
  if (!helper) {
    mark('answer')
    await wait('finish')
  }
  if (claude) {
    stream('content_block_delta', { delta: { type: 'text_delta', text: text.slice(-3) } })
    stream('content_block_stop')
    send('assistant', { parent_tool_use_id: null, message: { content: [{ type: 'text', text }] } })
    send('result', { subtype: 'success', is_error: false, stop_reason: 'end_turn', permission_denials: [], result: text })
  } else out({ type: 'turn.completed' })
}
const executable = join(base, 'synthetic-cli.mjs')
writeFileSync(executable, '#!' + process.execPath + '\nawait (' + fixture.toString() + ')(...' + JSON.stringify([tools, reply, peer]) + ')', { mode: 0o700 })
let browser
async function proof(provider) {
  const dir = join(base, provider)
  mkdirSync(dir, { mode: 0o700 })
  writeFileSync(join(dir, 'demo.test.mjs'), `import test from 'node:test'
import assert from 'node:assert/strict'
test('route schedule', () => assert.equal(new Date('2027-01-01T09:00:00Z').getUTCHours(), 9))
`)
  const signal = name => writeFileSync(join(dir, name), '')
  const waiting = async name => {
    const stop = Date.now() + 15000
    while (!existsSync(join(dir, name))) {
      if (Date.now() > stop) throw Error('Timeout at ' + name)
      await delay(22)
    }
  }
  const cfg = { RGOS_AUTH_DIR: base, ['RGOS_' + provider.toUpperCase() + '_BIN']: executable,
    ['RGOS_' + provider.toUpperCase() + '_SUBSCRIPTION_VERIFIED']: '1' }
  const updates = new Set()
  const errors = []
  const clients = []
  const labels = []
  const command = Promise.withResolvers()
  const lead = Promise.withResolvers()
  let shelf, helpers = 0, runs = 0, leadId
  const app = createRuntime({
    path: ':memory:', agentTurns: true, memoryOptions: { env: {} },
    availability: async () => ({ [provider]: { ready: true } }),
    onChange: () => updates.forEach(fn => fn()),
    library: {
      info: (...args) => shelf?.info(...args), isolated: () => false,
      allows: (...args) => shelf.allows(...args), find: (...args) => shelf.find(...args),
      search: (...args) => shelf.search(...args), readers: () => shelf.readers(), close: () => shelf?.close(),
    },
    botComputer: {
      slug: name => name.toLowerCase(), health: async () => ({ ok: true }),
      read: async () => ({ text: '' }), search: async () => ({ matches: [] }),
      async run(input, { signal: abort }) {
        assert.equal(input.command, tools[2][1].command)
        assert(!input.publicNetwork && !input.keys?.length)
        const { stdout, stderr } = await promisify(execFile)(process.execPath, ['--test', 'demo.test.mjs'], {
          cwd: dir, env: { TMPDIR: base, HOME: dir }, signal: abort, timeout: 6000,
        })
        assert.match(stdout, /route schedule/)
        runs++
        signal('tested')
        await command.promise
        return { code: 0, stdout, stderr }
      },
    },
    runWithFallback: (order, prompt, hooks) => runWithFallback(order, prompt, {
      ...hooks,
      run: async (id, text, opts) => {
        assert.equal(id, provider)
        assert(opts.tools?.mcp, 'agent adapter required')
        if (text.includes('Private delegated task')) helpers++
        else lead.resolve(opts.tools.mcp)
        try { return await runProvider(id, text, opts, cfg) }
        catch (e) { console.error('adapter failure', provider, e.code); throw e }
      },
    }),
  })
  const server = createApp({
    runtime: app, push: { publicKey: null },
    subscribe(fn) { updates.add(fn); return () => updates.delete(fn) },
    dist: process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url)),
  })
  let child
  try {
    const make = name => app.action({ type: 'createBot', name, instructions: 'Help the owner.', order: [provider] })
    const main = await make('Alex')
    leadId = main.botId
    const other = await make('Bea')
    const db = join(dir, 'library.sqlite')
    buildLibrary(db, {
      readers: [main, other].map(b => ({ id: b.botId, models: [provider], scopes: ['schedule'] })),
      documents: [{ scope: 'schedule', source: 'Trail hours', body: 'Meadow trail opens at nine.' }],
    })
    shelf = openLibrary(db)
    if (browser) {
      server.listen(0, '127.0.0.1')
      await once(server, 'listening')
      const origin = 'http://127.0.0.1:' + server.address().port
      for (const phone of [false, true]) {
        const page = await browser.newPage({ viewport: phone ? { width: 390, height: 844 } : { width: 1280, height: 820 },
          serviceWorkers: 'block', hasTouch: phone, isMobile: phone, colorScheme: phone ? 'light' : 'dark' })
        page.setDefaultTimeout(7000)
        page.on('pageerror', e => errors.push(e.name))
        await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
        await page.addInitScript(phone => {
          localStorage.setItem('rgos.preferences.v1', JSON.stringify({ theme: phone ? 'light' : 'dark' }))
          if (phone) Object.defineProperty(navigator, 'standalone', { value: true })
        }, phone)
        await page.goto(origin + '/n/' + main.threadId)
        const field = page.getByRole('textbox', { name: 'Message', exact: true })
        await field.waitFor()
        clients.push({ page, field, size: phone ? 'phone' : 'wide', words: page.locator('.stream .live-task .task-words') })
      }
    }
    const status = async () => (await app.snapshot()).messages.find(m => m.botId === leadId && m.status === 'working')?.progress
    const picture = async (name, expected, receipt) => {
      if (receipt) await expect.poll(async () => (await status())?.note).toBe(receipt)
      const step = await status()
      console.log(provider, name, step?.phase, step?.note || '-')
      for (const { page, size, words } of clients) {
        await expect(words).toHaveText(expected)
        await expect(words).toBeInViewport({ ratio: .98 })
        await expect(page.locator('.stream .at-work-dots, .stream .task-pulse')).toHaveCount(0)
        const label = await words.innerText()
        console.log(size, label)
        assert(!/demo|knowledge_search|computer_run|ask_teammate|Meadow|[/.]/.test(label))
        if (size === 'wide') labels.push(label)
        else assert.equal(label, labels.at(-1))
        await page.screenshot({ path: join(pictures, 'turn-' + provider + '-' + size + '-' + name + '.png') })
      }
    }
    if (browser) {
      await clients[0].field.fill(task)
      await clients[0].page.locator('.composer button.send').click()
    } else await app.action({ type: 'send', threadId: main.threadId, text: task, requestId: crypto.randomUUID() })
    await waiting('thinking')
    const mcp = await lead.promise
    for (const [name] of tools) assert(mcp.tools.includes(name), 'Missing ' + name)
    await picture('01-think', 'Thinking it through')
    if (browser && process.argv.includes('--idle')) {
      await picture('01b-idle', /^(Getting it done|Working on it|Still on it)$/)
    }
    child = spawn(mcp.command, mcp.args, { env: mcp.env, stdio: ['pipe', 'pipe', 'ignore'] })
    const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
    let id = 0
    async function request(method, params) {
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) + '\n')
      const response = JSON.parse((await lines.next()).value)
      assert.equal(response.id, id)
      return response.result
    }
    await request('initialize', { protocolVersion: '2025-11-25' })
    signal('start')
    for (const [i, [name, args]] of tools.entries()) {
      await waiting('call-' + i)
      const answer = request('tools/call', { name, arguments: args })
      if (i === 2) {
        await waiting('tested')
        await picture('03-tests', 'Running the tests', 'Running the tests')
        command.resolve()
      }
      if (i === 3) {
        await waiting('helper')
        await picture('04-ask', 'Asking a teammate', 'Asking a teammate')
        signal('peer-ready')
      }
      const result = await answer
      assert(result && !result.isError, 'Real MCP call failed at ' + name)
      const text = result.content[0].text
      if (i === 1) {
        assert(text.includes(peer), 'Library result missing')
        await picture('02-library', 'Checked the library', 'Checked the library')
      }
      if (i === 2) assert(text.includes('exit code: 0'))
      if (i === 3) {
        assert(text.includes(peer), 'Handoff result missing')
        await picture('05-review', 'Checking the sub-agent', 'Checking the sub-agent')
      }
      signal('return-' + i)
    }
    await waiting('answer')
    await picture('06-answer', /^(Putting it together|Typing)$/, provider === 'claude' ? 'Typing' : 'Putting it together')
    signal('finish')
    await expect.poll(async () => (await app.snapshot()).messages.find(m => m.botId === leadId && m.text === reply)?.status).toBe('done')
    const state = await app.snapshot()
    const answer = state.messages.find(m => m.botId === leadId && m.text === reply)
    assert.equal(answer.provider, provider)
    assert.equal(helpers, 1)
    assert.equal(runs, 1)
    assert(state.messages.some(m => m.botId === other.botId && m.text === peer))
    for (const [name] of tools.slice(1)) assert(answer.actions.some(a => a.tool === name && a.ok), 'No successful receipt for ' + name)
    if (browser) assert(new Set(labels).size >= 5)
    for (const { page, words, size } of clients) {
      await expect(words).toHaveCount(0)
      await expect(page.getByRole('log')).toContainText(reply)
      await page.screenshot({ path: join(pictures, 'turn-' + provider + '-' + size + '-07-done.png') })
    }
    assert.deepEqual(errors, [])
    console.log('PASS', provider, 'agent adapter, MCP, library, workspace, teammate and final answer', labels)
  } catch (e) {
    for (const { page, size } of clients) await page.screenshot({ path: join(pictures, 'turn-' + provider + '-' + size + '-failure.png') }).catch(() => {})
    throw e
  } finally {
    command.resolve()
    child?.kill()
    for (const { page } of clients) await page.context().close()
    server.closeAllConnections()
    server.close()
    app.close()
  }
}
try {
  if (!pipelineOnly) browser = await chromium.launch({ headless: true })
  for (const id of ['chatgpt', 'claude']) await proof(id)
} finally {
  await browser?.close()
  rmSync(base, { recursive: true, force: true })
}
