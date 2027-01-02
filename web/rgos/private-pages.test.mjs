// Server-render just the viewer and exercise its polling with a pretend
// client and clock. No browser, service worker or network is started.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { setImmediate as tick } from 'node:timers/promises'
import { createRequire } from 'node:module'
import { renderToStaticMarkup } from 'react-dom/server'
import { createElement } from 'react'
import ts from 'typescript'

const require = createRequire(import.meta.url)
const source = readFileSync(new URL('private-pages.tsx', import.meta.url), 'utf8')
const { outputText } = ts.transpileModule(source, {
  fileName: 'private-pages.tsx',
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
})
function viewer(request = assert.fail) {
  const timers = new Set()
  const exports = {}
  runInNewContext(outputText, {
    exports, AbortController,
    require: id => id === './client' ? { request } : id === './answer' || id === './page-model' || id === './panels' || id === './private-pages.css' ? {} : require(id),
    setTimeout(fn, delay) {
      assert.equal(delay, 15000)
      timers.add(fn)
      return fn
    },
    clearTimeout: fn => timers.delete(fn),
  })
  return {
    ...exports, timers,
    async next() {
      assert.equal(timers.size, 1)
      for (const fn of [...timers]) {
        timers.delete(fn)
        await fn()
      }
    },
  }
}
const page = { title: 'Test"><img src=x>', id: 'one', revision: 1, updatedAt: 1 }
const view = { pages: [page], id: page.id, html: '<p>First</p>' }

test('private page uses an empty sandbox, no URL, no referrer and an escaped title', () => {
  const { PageView } = viewer()
  const render = data => renderToStaticMarkup(createElement(PageView, { view: data, select: assert.fail }))
  const markup = render(view)
  assert.match(markup, /<bdi aria-hidden="true">Test&quot;&gt;&lt;img src=x&gt;<\/bdi>/)
  assert.match(markup, /<select aria-label="Choose a private page"/)
  assert.match(markup, /<iframe [^>]*sandbox=""/)
  assert.match(markup, /referrerpolicy="no-referrer"/i)
  assert.match(markup, /srcdoc="&lt;p&gt;First&lt;\/p&gt;"/i)
  assert.doesNotMatch(markup, /<img|allow-scripts|allow-same-origin|<iframe [^>]* src="/)
  assert.doesNotMatch(render({ pages: [] }), /iframe/)
  assert.doesNotMatch(render({ ...view, id: 'gone' }), /iframe/)
})

test('polling uses only the selected revision, preserves unchanged content and clears it on sign-out', async () => {
  const replies = [view, { pages: [page], id: page.id },
    { pages: [{ ...page, revision: 2 }], id: page.id, html: '<p>Next</p>' }]
  const urls = []
  const ui = viewer(async url => {
    urls.push(url)
    if (!replies.length) throw Error('signed out')
    return replies.shift()
  })
  let shown, failed
  const close = ui.watchPages('chat', '', v => { shown = v }, flag => { failed = flag })
  await tick()
  assert.equal(shown.html, view.html)
  await ui.next()
  assert.equal(shown.html, view.html)
  await ui.next()
  assert.equal(shown.html, '<p>Next</p>')
  await ui.next()
  assert.equal(shown, undefined)
  assert.equal(failed, true)
  assert.equal(ui.timers.size, 0)
  assert.deepEqual(urls, ['', '/one/1', '/one/1', '/one/2'].map(s => '/api/private-pages/chat' + s))
  close()
})

test('closing or switching chats cancels an in-flight read, including a late successful reply', async () => {
  let release, signal, shown
  const ui = viewer((url, _, csrf, stop) => {
    assert.equal(url, '/api/private-pages/chat/one')
    signal = stop
    return new Promise(resolve => { release = resolve })
  })
  const close = ui.watchPages('chat', 'one', v => { shown = v }, flag => assert.equal(flag, false))
  close()
  assert.equal(signal.aborted, true)
  release(view)
  await tick()
  assert.equal(shown, undefined)
  assert.equal(ui.timers.size, 0)
})
