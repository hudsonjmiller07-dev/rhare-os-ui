// Exercise the actual phone bootstrap and update guard in a tiny document.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'

const element = () => ({ append() {}, remove() {}, setAttribute() {}, replaceChildren() {}, addEventListener() {}, removeEventListener() {} })
function load(file, imports = {}, extra = '') {
  const source = readFileSync(new URL(file + '.ts', import.meta.url), 'utf8')
  const { outputText } = ts.transpileModule(source.replaceAll('import.meta.env.PROD', 'true') + extra, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  })
  const exports = {}
  runInNewContext(outputText, {
    exports, require: (name) => imports[name] ?? {}, TextEncoder, AbortSignal, AbortController,
    window: element(), navigator: { standalone: true }, location: { pathname: '/n/a' },
    document: { ...element(), body: element(), createElement: element, querySelector: () => null },
  })
  return exports
}

test('startup with pending accounts normalizes both sides of a private exchange before a no-change delta', async () => {
  const client = load('client')
  const state = {
    threads: [{ id: 'a' }], providers: {}, runs: [], cursor: 'one',
    messages: [
      { id: 'sent', threadId: 'a', botId: 'b', handoffTo: 'a' },
      { id: 'received', threadId: 'a', botId: 'a', handoffFrom: 'b' },
      { id: 'mention', threadId: 'a', botId: 'a', text: '@b hello' },
    ],
  }
  const calls = []
  const request = async (path) => {
    calls.push(path)
    if (path === '/api/start') return { threads: [] }
    if (path === '/api/state') return { ...state, pendingProviders: true }
    return { ...state, messages: [], delta: true }
  }
  const ui = load('brand/opening', { '../client': { ...client, request } })
  assert.ok(ui.beginOpening())
  const result = await ui.takeOpening().state
  ui.finishOpening()
  assert.deepEqual(calls, ['/api/start', '/api/state', '/api/state?since=one'])
  assert.deepEqual(Array.from(result.messages, row => row.between && [...row.between]), [['b','a'], ['b','a'], undefined])
})

test('an update waits when any draft attachment was saved by name alone', () => {
  const { draftProblem } = load('brand/auto-update', { '../attachment-limits': load('attachment-limits') }, '\nexport { draftProblem }')
  const check = (...sizes) => {
    const book = new Map([['background', { files: sizes.map(size => ({ file: { size: size * 1024 ** 2 } })) }]])
    book.snapshot = () => ({
      enabled: true, saving: new Set(), problems: new Set(), active: new Map([['background', { id: 'copy' }]]), copies: [],
    })
    return draftProblem(book, 'current')
  }
  assert.equal(check(100, 100, 50), '')
  assert.equal(check(101), 'Send or clear your message first')
  assert.equal(check(100, 100, 51), 'Send or clear your message first')
})

test('task activity, voice and page edits distinguish a live follow-up from a separate queued job', () => {
  const { steeringLabel } = load('task-index')
  const run = { id: 'target', status: 'working', queued: true }
  const messages = [{ runId: 'other', steer: 'waiting' }, { runId: run.id, botId: 'worker' }]
  assert.equal(steeringLabel(messages, run), undefined)
  const change = { runId: run.id, steer: 'waiting' }
  messages.push(change)
  assert.equal(steeringLabel(messages.values(), run), 'Joining at the next step')
  change.steer = 'seen'
  assert.equal(steeringLabel(messages, run), 'Seen while working')
  run.status = 'done'
  assert.equal(steeringLabel(messages, run), undefined)
})
