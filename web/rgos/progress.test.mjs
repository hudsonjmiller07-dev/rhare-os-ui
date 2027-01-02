import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'
import { safeCaption } from '../../rgos/server/work-line.mjs'

test('project work and handoffs show in chat without revealing raw tool notes', () => {
  const source = readFileSync(new URL('./progress.tsx', import.meta.url), 'utf8')
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  })
  for (const branded of [true, false]) {
    const exports = {}
    runInNewContext(outputText, { exports, require: () => ({ safeCaption }), __BRANDED__: branded })
    for (const note of ['Working on the project', 'Asking a teammate'])
      assert.equal(exports.progressCopy({ phase: 'tool', note, doing: 'Starting' }), note)
    assert.equal(exports.progressCopy(), 'Handling it')
    for (const note of ['An arbitrary command', '/local/file.txt', 'file_read', 'Saving the secret', 'Opening private.example']) {
      assert.equal(exports.progressCopy({ phase: 'tool', note, doing: 'Working on your draft' }), 'Handling it')
      assert.equal(exports.progressCopy({ phase: 'answer', doing: note }), 'Handling it')
    }
    assert.equal(exports.progressCopy({ phase: 'handoff', doing: 'Waiting for Private' }), 'Checking the handoff')
    assert.equal(exports.progressCopy({ phase: 'tool', note: 'Searching team knowledge' }), 'Reading the library')
    assert.equal(exports.progressCopy({ phase: 'tool', note: 'Running a command' }), 'Running code')
    assert.equal(exports.progressCopy({ phase: 'answer', doing: 'Searching the web' }), 'Searching the web')
    assert.equal(exports.progressCopy({ phase: 'review' }), 'Putting it together')
    assert.equal(exports.progressCopy({ phase: 'computer', computer: { question: 'Private' } }), 'Waiting for you')
  }
})

test('the first moment becomes thought, ongoing work varies, waits stay still and typing needs a writing signal', () => {
  const source = readFileSync(new URL('./progress.tsx', import.meta.url), 'utf8')
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  })
  const exports = {}
  runInNewContext(outputText, { exports, require: () => ({ safeCaption }) })
  const { timedCaption } = exports
  assert.equal(timedCaption('Sending it', 2000, false).label, 'Sending it')
  assert.equal(timedCaption('Checked the library', 5000, false).label, 'Thinking it through')
  assert.equal(timedCaption('Handling it', 0, false).label, 'Handling it')
  assert.equal(timedCaption('Handling it', 1799, false).delay, 1)
  assert.equal(timedCaption('Handling it', 1800, false).label, 'Thinking it through')
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6].map(n => timedCaption('Running the tests', n * 5000, false).label),
    ['Running the tests', 'Getting it done', 'Running the tests', 'Working on it', 'Running the tests', 'Still on it', 'Running the tests'])
  for (const label of ['In the queue', 'Waiting for you']) {
    assert.equal(timedCaption(label, 15000, false).label, label)
    assert.equal(timedCaption(label, 0, false).delay, 0)
  }
  assert.equal(timedCaption('Putting it together', 5000, true).label, 'Typing')
  assert.equal(timedCaption('Putting it together', 5000, false).label, 'Getting it done')
})
