// Disposable workspace and offline browser. Even the reviewed link's new tab
// is fulfilled by this fixture before it reaches the network.
import { chromium, expect, webkit } from '@playwright/test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { createApp } from '../../rgos/server/http.mjs'
import { createRuntime } from '../../rgos/server/runtime.mjs'
import { PROVIDERS } from '../../rgos/server/providers.mjs'

const tick = String.fromCharCode(96)
const fence = tick.repeat(3)
const url = 'https://notes.example.invalid/review?item=42&section=private-keyword'
const code = [
  'const ready = items.filter(item => item.score < 12 && item.done)',
  "console.log('" + 'field/'.repeat(24) + "LongCodeMarker')",
].join('\n')
const task = '## Keep my **Markdown** literal\n\n[My link](https://example.invalid/owner)'
const plan = [
  '## Friday review',
  'The **release notes** are ready. Check ' + tick + 'score < 12' + tick + ' before publishing.',
  '3. Review the source\n   - Confirm *regional totals*\n   - Check ~~draft~~ final dates\n4. Send a summary',
  '> Keep a copy of the original figures.',
  '- [x] Sources checked\n- [ ] Approval pending',
  '| Region | Orders | Revenue | Forecast | Delta |\n| :--- | ---: | ---: | ---: | ---: |\n| North | 15 | $300 | $325 | $25 |\n| South | 19 | $380 | $420 | $40 |',
  fence + 'typescript\n' + code + '\n' + fence,
  'Read the [project notes](' + url + ') or [old archive](http://archive.example.invalid/index).',
].join('\n\n')
const inert = [
  '### Source checks',
  '[Not a website](data:text/plain,Hello) · [Relative](/private) · [File](file:///tmp/notes) · [Credentials](https://name:pass@notes.example.invalid/)',
  '![External image](https://example.invalid/image.png)',
  '<img alt="Inline markup" src="https://example.invalid/hidden.jpg">',
  '<b>Ordinary quoted markup</b>',
  'Read https://journal.example.invalid/published for details.',
].join('\n\n')
const replies = [plan, inert]
const runtime = createRuntime({
  path: ':memory:',
  memoryOptions: { env: {} },
  availability: async () => Object.fromEntries(PROVIDERS.map((id) => [id, { ready: true }])),
  runWithFallback: async ([provider]) => ({ provider, text: replies.shift(), attempts: [] }),
})
const server = createApp({
  runtime,
  push: { publicKey: null },
  subscribe: () => () => {},
  dist: process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url)),
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
let browser
try {
  const { threadId } = await runtime.action({ type: 'createBot', name: 'Analyst', order: ['claude'] })
  for (const [i, text] of [task, 'Check the imported notes.'].entries()) {
    const { runId } = await runtime.action({ type: 'send', text, threadId, requestId: 'fixture-' + i })
    await expect
      .poll(async () => (await runtime.snapshot()).runs.find((r) => r.id === runId)?.status)
      .toBe('done')
  }
  const answerId = (await runtime.snapshot()).messages.find((m) => m.botId).id
  browser =
    process.env.RGOS_WEBKIT === '1'
      ? await webkit.launch({ headless: true })
      : await chromium.launch({ headless: true })
  const page = await browser.newPage({
    viewport: { width: 1280, height: 900 },
    serviceWorkers: 'block',
    hasTouch: true,
  })
  page.setDefaultTimeout(6500)
  const errors = []
  const visits = []
  let approved = false
  page.on('pageerror', (e) => errors.push(e.message))
  await page.context().route('**/*', (route) => {
    const req = route.request()
    if (new URL(req.url()).origin === origin) return route.continue()
    if (approved && req.url() === url && req.isNavigationRequest()) {
      visits.push(req.headers().referer)
      return route.fulfill({ contentType: 'text/html', body: '<title>Offline destination</title>' })
    }
    errors.push('Unexpected request: ' + req.url())
    return route.abort()
  })
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: async (value) => {
          if (window.deny) throw Error('Clipboard disabled')
          window.copied = value
        },
      },
    })
  })
  const path = origin + '/n/' + threadId
  await page.goto(path)
  const log = page.getByRole('log')
  const mine = log.locator('article.mine .msg').first()
  const reply = log.locator('article.theirs').first()
  const answer = reply.locator('.answer')
  const last = log.locator('article.theirs .answer').last()
  const btn = (name, root = page) => root.getByRole('button', { name, exact: true })
  const menu = (name) => page.getByRole('menuitem', { name, exact: true })
  const dialog = page.getByRole('dialog', { name: 'Open external link?' })
  async function capture(label) {
    if (process.env.RGOS_SCREENSHOTS)
      await page.screenshot({
        path: process.env.RGOS_SCREENSHOTS + '/answer-' + label + '.png',
        animations: 'disabled',
      })
    const overflow = await page.evaluate(() =>
      [...document.querySelectorAll('html,.stream,.answer,.msg,.bubble,.rp-body,.answer-review')]
        .filter((e) => e.scrollWidth > e.clientWidth + 1)
        .map((e) => [e.className, e.scrollWidth, e.clientWidth]),
    )
    assert.deepEqual(overflow, [], label)
  }
  await expect(log.locator('.is-page')).toHaveCount(0)
  await expect(mine).toHaveText(task)
  await expect(mine.locator('h2,strong,a,button')).toHaveCount(0)
  await expect(answer.getByRole('heading', { level: 2 })).toHaveText('Friday review')
  await expect(answer.locator('strong')).toHaveText('release notes')
  await expect(answer.locator('ol')).toHaveAttribute('start', '3')
  await expect(answer.locator('ol > li > ul > li')).toHaveCount(2)
  await expect(answer.locator('em')).toHaveText('regional totals')
  await expect(answer.locator('del')).toHaveText('draft')
  await expect(answer.locator('blockquote')).toContainText('original figures')
  await expect(answer.getByRole('img', { name: 'Completed' })).toHaveCount(1)
  await expect(answer.getByRole('img', { name: 'Incomplete' })).toHaveCount(1)
  await expect(answer.getByRole('columnheader')).toHaveCount(5)
  await expect(answer.getByRole('cell', { name: 'North' })).toHaveCSS('text-align', 'left')
  await expect(answer.getByRole('cell', { name: '$420' })).toHaveCSS('text-align', 'right')
  await expect(answer.locator('p code')).toHaveText('score < 12')
  await expect(answer.locator('pre code')).toHaveText(code)
  await expect(answer.locator('.answer-tools')).toContainText('typescript')
  await expect(log.locator('.msg :is(a,img,iframe,svg image,video,audio,script)')).toHaveCount(0)
  await expect(last.locator('.answer-link')).toHaveCount(1)
  await expect(last).toContainText('Inline markup')
  await expect(last.locator('b')).toHaveCount(0)
  await answer.evaluate((el) => el.scrollIntoView({ block: 'center' }))
  await capture('desktop')
  await btn('Copy code', answer).click()
  await expect(btn('Copied', answer)).toBeVisible()
  assert.equal(await page.evaluate(() => window.copied), code)
  await btn('Message actions', reply).press('Enter')
  await menu('Copy message').click()
  await expect.poll(() => page.evaluate(() => window.copied)).toBe(plan)
  await btn('Chat tools').click()
  const download = page.waitForEvent('download')
  await menu('Export conversation').click()
  const body = await readFile(await (await download).path(), 'utf8')
  assert(body.includes(plan) && body.includes(task))
  assert(!body.includes('Copy code'))
  await page.setViewportSize({ width: 320, height: 600 })
  await btn('old archive', answer).tap()
  await expect(dialog).toContainText('unencrypted HTTP')
  await btn('Cancel', dialog).tap()
  await btn('project notes', answer).tap()
  await expect(dialog.locator('strong')).toHaveText('notes.example.invalid')
  await expect(dialog.locator('code')).toHaveText(url)
  await capture('review')
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  assert.deepEqual(visits, [])
  await btn('project notes', answer).press('Enter')
  const open = dialog.getByRole('link', { name: 'Open link' })
  await expect(open).toHaveAttribute('href', url)
  await expect(open).toHaveAttribute('rel', /noopener noreferrer/)
  await expect(open).toHaveAttribute('target', '_blank')
  approved = true
  const popup = page.waitForEvent('popup')
  await open.click()
  const visited = await popup
  await expect(visited).toHaveTitle('Offline destination')
  assert.equal(await visited.evaluate(() => window.opener === null), true)
  assert.deepEqual(visits, [undefined])
  await visited.close()
  approved = false
  await page.bringToFront()
  await answer.locator('h2').evaluate((el) => el.scrollIntoView({ block: 'start' }))
  await capture('phone')
  for (const region of [answer.locator('pre'), answer.getByRole('region', { name: 'Table' })]) {
    assert(
      await region.evaluate((el) => {
        el.scrollLeft = 120
        return el.scrollLeft > 0
      }),
    )
  }
  const search = page.getByRole('combobox', { name: 'Search chats' })
  async function find(query) {
    await page.keyboard.press('Control+k')
    await search.fill(query)
    await search.press('Enter')
    const mark = answer.locator('mark')
    await expect(mark).toHaveText(query)
    await expect(mark).toBeInViewport()
    await expect(page).toHaveURL(path + '#m-' + answerId)
  }
  await find('LongCodeMarker')
  await expect(answer.locator('pre mark')).toBeVisible()
  await capture('code-search')
  await page.evaluate(() => (window.deny = true))
  await btn('Copy code', answer).click()
  await expect(answer.getByRole('status')).toContainText('manually')
  await find('regional totals')
  await expect(answer.locator('em mark')).toBeVisible()
  await find('private-keyword')
  await expect(answer.locator('.answer-source mark')).toBeVisible()
  await find('**release notes**')
  await expect(answer.getByRole('table')).toBeVisible()
  assert.deepEqual(errors, [])
  console.log(
    'PASS: formatted answers, owner literals, safe markup, responsive lists and tables, code copy, original export, reviewed links and exact search.',
  )
} finally {
  await browser?.close()
  server.closeAllConnections()
  server.close()
  runtime.close()
}
