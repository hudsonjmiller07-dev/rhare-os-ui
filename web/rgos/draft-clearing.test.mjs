// Exercise the real save, unlock and restore paths. A small in-memory store
// lets a test stop a tab between a write and its completion callback.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'

const compile = name => ts.transpileModule(readFileSync(new URL(name + '.ts', import.meta.url), 'utf8'), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText
const storage = compile('./draft-storage')
const book = compile('./draft-book')
const draft = text => ({ text, model: '', target: '', files: [{ key: 'a', file: new File(['notes'], 'notes.txt') }] })

async function device() {
  const drafts = new Map(), files = new Map()
  const localStorage = {
    getItem(key) { return this[key] ?? null },
    setItem(key, value) { this[key] = value },
    removeItem(key) { delete this[key] },
  }
  const state = { now: 100, drafts, files, localStorage }
  const db = {
    close() {},
    transaction() {
      const rows = {}
      const entries = {
        getAll: () => rows,
        put: row => drafts.set(row.id, row),
        delete: id => drafts.delete(id),
      }
      const tx = {
        objectStore: name => name === 'drafts' ? entries : {
          get: key => ({ result: files.get(key) }),
          put: (data, key) => files.set(key, data),
          delete: key => files.delete(key),
        },
        abort() { tx.oncomplete = undefined },
      }
      queueMicrotask(() => {
        rows.result = [...drafts.values()]
        rows.onsuccess()
        state.afterWrite?.()
        tx.oncomplete?.()
      })
      return tx
    },
  }
  const indexedDB = { open() {
    const req = { result: db }
    queueMicrotask(() => req.onsuccess())
    return req
  } }
  const vault = { scope: 'same-owner', key: await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']) }
  const load = (source, deps = {}) => {
    const exports = {}
    runInNewContext(source, {
      exports, require: name => deps[name] ?? {}, crypto, File, Blob, TextEncoder, TextDecoder,
      DOMException, setTimeout, clearTimeout, indexedDB, localStorage, Date: { now: () => state.now },
    })
    return exports
  }
  const api = load(storage, { './attachment-limits': load(compile('./attachment-limits')) })
  const { DraftBook } = load(book, { './client': { failure: e => e.message }, './draft-storage': { ...api, unlock: async () => vault } })
  state.tab = async () => {
    const tab = new DraftBook()
    await tab.enable()
    assert.equal(tab.snapshot().warning, '')
    return tab
  }
  state.read = slot => api.restoreDraft(vault, slot)
  return state
}

test('a stale tab clearing its old copy cannot erase another tab’s newer text or file', async () => {
  const d = await device()
  const first = await d.tab()
  await first.beforeSend('chat', draft('one'))
  const second = await d.tab()
  await second.resume(second.snapshot().copies[0])
  await second.beforeSend('chat', draft('two'))
  d.now++
  first.update('chat')
  first.close() // reload before the queued removal runs
  const reopened = await d.tab()
  const [copy] = reopened.snapshot().copies
  assert.ok(copy)
  const saved = await d.read(copy)
  assert.equal(saved.text, 'two')
  assert.equal(await saved.files[0].file.text(), 'notes')
})

test('a clear survives immediate reload even at the same tick or after a clock reset', async () => {
  for (const time of [100, 50]) {
    const d = await device()
    const tab = await d.tab()
    await tab.beforeSend('chat', draft('one'))
    d.now = time
    tab.update('chat')
    tab.close()
    await d.tab()
    assert.equal(d.drafts.size, 0)
    assert.equal(d.files.size, 0)
  }
})

test('a new write after a clear survives a clock rollback, with separate storage on a second device', async () => {
  const d = await device(), other = await device()
  const tab = await d.tab(), peer = await other.tab()
  await peer.beforeSend('chat', draft('away'))
  await tab.beforeSend('chat', draft('one'))
  const second = await d.tab()
  const [copy] = second.snapshot().copies
  d.now = 200
  tab.update('chat')
  tab.close()
  d.now = 10
  await second.resume(copy)
  // Simulate a reload after commit but before the writer's callback.
  const claimed = second.snapshot().active.get('chat')
  d.afterWrite = () => {
    if (d.drafts.get(claimed.id)?.revision !== claimed.revision) {
      d.afterWrite = undefined
      second.close()
    }
  }
  second.update('chat', draft('two'))
  await second.pending.get('chat')
  for (const [device, text] of [[d, 'two'], [other, 'away']]) {
    const [saved] = (await device.tab()).snapshot().copies
    assert.ok(saved)
    assert.equal((await device.read(saved)).text, text)
  }
})

test('a clear just before the write completes covers the pending revision too', async () => {
  for (const prior of [false, true]) {
    const d = await device()
    const tab = await d.tab()
    if (prior) await tab.beforeSend('chat', draft('one'))
    const old = [...d.drafts.values()][0]
    d.afterWrite = () => {
      if ([...d.drafts.values()][0] === old) return
      d.afterWrite = undefined
      tab.update('chat')
      tab.close()
    }
    tab.update('chat', draft('last'))
    await tab.pending.get('chat')
    assert.equal(d.afterWrite, undefined)
    await d.tab()
    assert.equal(d.drafts.size, 0)
    assert.equal(d.files.size, 0)
  }
})

test('a reload clearing an older revision cannot take a second clear with it', async () => {
  const d = await device(), first = await d.tab()
  await first.beforeSend('chat', draft('one'))
  const second = await d.tab()
  await second.resume(second.snapshot().copies[0])
  await second.beforeSend('chat', draft('two'))
  first.update('chat')
  first.close()
  d.afterWrite = () => {
    d.afterWrite = undefined
    d.now++
    second.update('chat')
    second.close()
  }
  await d.tab()
  await d.tab()
  assert.equal(d.drafts.size, 0)
  assert.equal(d.files.size, 0)
})

test('emptying during encryption and typing again leaves only the new copy', async () => {
  const d = await device(), tab = await d.tab()
  const pending = draft('one')
  let entered, release
  const started = new Promise(resolve => { entered = resolve })
  const hold = new Promise(resolve => { release = resolve })
  const file = pending.files[0].file
  file.arrayBuffer = async () => {
    entered()
    await hold
    return new TextEncoder().encode('notes').buffer
  }
  tab.update('chat', pending)
  await started
  tab.update('chat')
  tab.update('chat', draft('two'))
  release()
  await tab.pending.get('chat')
  assert.equal(tab.snapshot().problems.size, 0)
  assert.equal(Object.keys(d.localStorage).filter(k => k.startsWith('rgos.draft-emptied')).length, 0)
  assert.equal(d.drafts.size, 1)
  assert.equal((await d.read([...d.drafts.values()][0])).text, 'two')
})
