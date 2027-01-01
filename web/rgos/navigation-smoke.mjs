import { chromium, webkit, expect } from '@playwright/test'
import { fileURLToPath } from 'node:url'
import { once } from 'node:events'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { createApp } from '../../rgos/server/http.mjs'
import { createRuntime } from '../../rgos/server/runtime.mjs'
import { PROVIDERS } from '../../rgos/server/providers.mjs'

const wk = process.env.RGOS_WEBKIT === '1'
const code = 'const ticket = "<i>Ready</i>"'
const fence = String.fromCharCode(96).repeat(3)
const result = [
  '## Final review',
  'Check @Nova for edits, see the [storyboard](https://docs.google.com/presentation/d/example) and https://docs.google.com/document/d/abc/edit',
  'The area is $A = \\pi r^2$. Two options cost $18 and $32.',
  '$$\\frac{12}{3}=4$$',
  fence + 'javascript\n' + code + '\n' + fence,
  fence + 'mermaid\nflowchart LR\nPlan[Brief] --> Cut[Edit] --> Deliver[Review]\n' + fence,
  'Leave `@Nova` in code, archive@Nova.test in prose.',
].join('\n\n')
const invalid = [
  'No previews for directive links.',
  '$\\href{https://example.invalid}{Link}$',
  fence + 'mermaid\nflowchart TD\nA --> B\nclick B "https://example.invalid"\n' + fence,
  '[Unverified](https://docs.google.com.invalid/presentation/d/test)',
  '<img src=https://example.invalid/pixel>',
].join('\n\n')
const app = createRuntime({
  path: ':memory:',
  memoryOptions: { env: {} },
  availability: async () => Object.fromEntries(PROVIDERS.map((id) => [id, { ready: true }])),
  runWithFallback: async ([provider], prompt) => ({
    provider,
    text: prompt.endsWith('Malformed') ? invalid : result,
  }),
})
const server = createApp({
  runtime: app,
  subscribe: () => () => {},
  push: { publicKey: null },
  dist: process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url)),
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
let browser
try {
  const bot = (name) => app.action({ type: 'createBot', name, order: ['claude'] })
  const a = await bot('Milo'),
    b = await bot('Nova')
  for (const [i, text] of ['Other chat only', 'Malformed', 'Send @Nova a draft summary'].entries()) {
    const request = await app.action({
      type: 'send',
      threadId: i === 0 ? b.threadId : a.threadId,
      requestId: crypto.randomUUID(),
      text,
    })
    await expect
      .poll(async () => (await app.snapshot()).runs.find((r) => r.id === request.runId)?.status)
      .toBe('done')
  }
  browser = await (wk ? webkit.launch() : chromium.launch({ headless: true }))
  const page = await browser.newPage({
    viewport: { width: 1320, height: 958 },
    serviceWorkers: 'block',
    reducedMotion: 'reduce',
  })
  page.setDefaultTimeout(10000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.route('**/*', (route) => {
    const url = route.request().url()
    if (new URL(url).origin === origin || url.startsWith('blob:')) return route.continue()
    errors.push('unexpected external request')
    return route.abort()
  })
  const capture = async (key) => {
    const overflow = await page.evaluate(() =>
      [
        ...document.querySelectorAll(
          'html,.workspace,.chat-head,.chat,.stream,.answer,.bubble,.rp-body,.finder-bar,.matches,.rg-draft-preview',
        ),
      ]
        .filter((el) => el.scrollWidth > el.clientWidth + 2)
        .map((el) => el.className),
    )
    assert.deepEqual(overflow, [], key)
    if (process.env.RGOS_SCREENSHOTS)
      await page.screenshot({
        animations: 'disabled',
        path: join(process.env.RGOS_SCREENSHOTS, 'nav-' + key + (wk ? '-wk' : '') + '.png'),
      })
  }
  const btn = (name, root = page) => root.getByRole('button', { name, exact: true })
  const press = (key) => page.keyboard.press(key)
  const path = (id) => origin + '/n/' + id
  await page.goto(path(a.threadId))
  const field = page.getByRole('textbox', { name: 'Message', exact: true })
  const log = page.getByRole('log')
  const answer = log.locator('article.theirs .answer').last()
  const bad = log.locator('article.theirs .answer').first()
  await expect(answer.locator('math')).toHaveCount(2, { timeout: 10000 })
  await expect(answer.locator('math mfrac')).toHaveCount(1)
  await expect(answer).toContainText('$18 and $32')
  await expect(answer.locator('pre').first()).toHaveText(code)
  await expect(answer.locator('pre .hljs-keyword').first()).toHaveText('const')
  await expect(answer.locator('pre i')).toHaveCount(0)
  await expect(answer.locator('.rg-diagram img')).toBeVisible({ timeout: 15000 })
  await answer.locator('.rg-diagram img').evaluate((img) => img.decode())
  await expect(answer.locator('.answer-link .ca-app-icon')).toHaveCount(2)
  await expect(bad.locator('math,img,a,.ca-app-icon')).toHaveCount(0)
  await expect(bad.locator('pre')).toContainText('click B')
  await expect(btn('Open chat with Nova', answer)).toHaveCount(1)
  await expect(btn('Open chat with Nova', log)).toHaveCount(2)
  await capture('rich')
  await btn('storyboard', answer).click()
  await expect(page.getByRole('dialog')).toContainText('docs.google.com')
  await press('Escape')
  await field.fill('Unsent editing notes')
  await btn('Open chat with Nova', answer).click()
  await expect(page).toHaveURL(path(b.threadId))
  await press('Control+[')
  await expect(page).toHaveURL(path(a.threadId))
  await expect(field).toHaveValue('Unsent editing notes')
  await press('Control+]')
  await expect(page).toHaveURL(path(b.threadId))
  await press('Control+1')
  await expect(page).toHaveURL(path(a.threadId))
  await btn('Bot details').focus()
  await press('Alt+ArrowDown')
  await expect(page).toHaveURL(path(b.threadId))
  await press('Alt+ArrowUp')
  await expect(page).toHaveURL(path(a.threadId))
  await press('Control+b')
  await expect(btn('Collapse sidebar')).toBeVisible()
  await press('Control+Shift+u')
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem('rgos.roster-unread.v1')))
    .toContain(a.threadId)
  await press('Control+f')
  const find = page.getByRole('combobox', { name: 'Find in chat' })
  await find.fill('Other chat only')
  await expect(page.locator('.empty-match')).toBeVisible()
  await btn('Search all chats').click()
  await expect(page.locator('.matches mark')).toHaveText('Other chat only')
  await press('Escape')
  await press('Control+Shift+f')
  await expect(page.getByRole('combobox', { name: 'Search chats' })).toBeVisible()
  await btn('Find in chat').click()
  await find.fill('Final review')
  await capture('find')
  await press('Enter')
  await expect(log.locator('mark')).toHaveText('Final review')
  await press('Control+/')
  await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeVisible()
  await capture('shortcuts')
  await press('Escape')
  for (const [key, name] of [
    ['Control+n', 'New bot'],
    ['Control+Shift+n', 'New group'],
    ['Control+,', 'General'],
  ]) {
    await press(key)
    const dialog = page.getByRole('dialog', { name, exact: true })
    await expect(dialog).toBeVisible()
    if (name === 'General') await dialog.getByRole('switch', { name: 'Render Markdown in composer' }).click()
    await press('Escape')
    await expect(dialog).toHaveCount(0)
  }
  await press('Control+l')
  await expect(field).toBeFocused()
  await field.fill('## First light\n\n**Opening shot** and a short note.')
  const preview = page.getByRole('region', { name: 'Markdown preview' })
  await expect(preview.locator('h2')).toHaveText('First light')
  await expect(preview.locator('p strong')).toHaveText('Opening shot')
  for (const width of [1440, 881, 390, 320]) {
    await page.setViewportSize({ width, height: width > 500 ? 900 : 700 })
    await capture('preview-' + width)
  }
  await field.fill('')
  await expect(preview).toHaveCount(0)
  await press('Control+f')
  await find.fill('review')
  await capture('find-phone')
  await press('Escape')
  await page.reload()
  await field.fill('# Still on')
  await expect(preview.locator('h1')).toHaveText('Still on')
  assert.equal((await app.snapshot()).runs.length, 3)
  assert.deepEqual(errors, [])
  console.log(
    'PASS navigation, shortcuts, scoped search, mentions, safe service links, code, math, diagrams and draft preview in ' +
      (wk ? 'WebKit' : 'Chrome'),
  )
} finally {
  await browser?.close()
  server.closeAllConnections()
  server.close()
  app.close()
}
