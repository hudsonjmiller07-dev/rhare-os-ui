// Links, bot names and link cards in the branded build, with made-up sites on
// this computer. Nothing leaves it: every outside page is answered here.
//   RGOS_TEST_DIST=/finished/build node web/rgos/links-smoke.mjs
// RGOS_SCREENSHOTS=/folder keeps pictures of each size and theme.
import { chromium, expect } from '@playwright/test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdirSync } from 'node:fs'
import http from 'node:http'
import { crc32, deflateSync } from 'node:zlib'
import { fileURLToPath } from 'node:url'
import { openPublic } from '../../rgos/server/browse.mjs'
import { createApp } from '../../rgos/server/http.mjs'
import { createLinkPreviews } from '../../rgos/server/link-preview.mjs'
import { PROVIDERS } from '../../rgos/server/providers.mjs'
import { createRuntime } from '../../rgos/server/runtime.mjs'
import { risky, vague } from './brand/link-risk.ts'

const pictures = process.env.RGOS_SCREENSHOTS
if (pictures) mkdirSync(pictures, { recursive: true })
const near = (a, b, by = 0.6, what = '') => assert(Math.abs(a - b) <= by, `${what} ${a} should be ${b}`)

// ---- Words that claim another place ask first, whatever the ending ----
// prettier-ignore
const misleading = ['amazon.it','amazon.pl','amazon.ru','amazon.cn','amazon.in','paypal。com','paypal．com','paypal · com','paypal·com','paypal . com','paypal. com','amazon. it','paypal .com','paypal[.]com','paypal dot com','your-shop.zip','README.md','Your bank','PayPal','PayPaI','Pay Pal','p a y p a l','раураl','pаypal','payp4l','Amaz0n orders','arnazon','G00gle','Sign in','Log in to continue','Login','Reset your password','Verify now','Pay now','Pay invoice','Checkout','Citibank','Wells Fargo','Bank of America','银行','Tu banco','Банк','ваш банк','Apple','apple','Chase','www.foo.bar','https://foo.museum','foo.中国','paypal.com@x','192.168.1.1','example.рф','Open github','Bаnk','ｐａｙｐａｌ','ＰａｙＰａｌ．ｃｏｍ','P\u0430yPal','pay\u200bpal','B a n k','Mybank','my_shop.it','paypal.com/login','Contraseña']
for (const label of misleading) assert(risky(new URL('https://evil.example/x'), label), 'must ask: ' + label)
assert(risky(new URL('https://evil.github.io/'), 'github.io'))
assert(risky(new URL('https://sites.google.com/view/evil'), 'google.com'))
assert(risky(new URL('https://google.com:8443/'), 'google.com'))
assert(!risky(new URL('https://google.com:8443/'), 'google.com:8443'))
assert(!risky(new URL('https://sites.google.com/view/x'), 'sites.google.com/view/x'))
for (const label of ['chase\u066bcom', 'chase\ua789com', 'chase.c0m', '\u{1f17f}aypal', '\u{1f1f5}aypal'])
  assert(risky(new URL('https://evil.example/x'), label), 'must ask: ' + label)
assert(risky(new URL('https://sites.google.com/view/x'), 'Google sign in'))
// prettier-ignore
const honest = [['launch plan','https://plans.example.com/launch'],['Node.js','https://nodejs.example.com/'],['report.pdf','https://files.example.com/a'],['Quarterly report v2.10','https://a.example.com/'],['e.g. this one','https://a.example.com'],['U.S. Census','https://a.example.com'],['Acme Inc. The story','https://a.example.com'],['amazon.it','https://www.amazon.it/x'],['Amazon','https://www.amazon.it/x'],['Sign in to GitHub','https://github.com/login'],['PayPal','https://www.paypal.com/x'],['ＰａｙＰａｌ．ｃｏｍ','https://paypal.com/'],['paypal。com','https://paypal.com/'],['example.com/pa…','https://example.com/page'],['Google Docs','https://docs.google.com/document/d/a/edit'],['Chase bank','https://www.chase.com/a'],['Apple Pay','https://support.apple.com/x'],['a linear plan','https://a.example.com'],['the target group','https://a.example.com'],['pineapple recipe','https://a.example.com'],['می‌شود','https://a.example.com'],['👨‍👩‍👧 family','https://a.example.com'],['الخطة','https://a.example.com'],['Планы на год','https://a.example.com'],['Payload docs','https://a.example.com'],['riverside guide','https://a.example.com'],['design board','https://www.canva.com/d'],['here','https://a.example.com'],['α-helix paper','https://a.example.com'],['wiki cloud api','https://a.example.com'],['Read “One. Two” now','https://a.example.com'],['How to grow herbs indoors all year','https://a.example.com'],['meeting notes','https://a.example.com'],['Morning routine, 5 steps','https://a.example.com'],['example.com','https://docs.example.com/'],['Booking.com','https://www.booking.com/x'],['docs • guide','https://a.example.com'],['React 19 + TypeScript 5.9','https://react.example.com']]
for (const [label, href] of honest) assert(!risky(new URL(href), label), 'must open: ' + label)
for (const label of ['here', 'Click here', '→', '[1]', 'this link']) assert(vague(label), label)
for (const label of ['launch plan', 'docs']) assert(!vague(label), label)

// ---- A made-up web ----
function gradient(width, height) {
  const rows = Buffer.alloc((width * 3 + 1) * height)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++)
      rows.set([40 + (x / width) * 180, 90 + (y / height) * 90, 170], y * (width * 3 + 1) + 1 + x * 3)
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data])
    const out = Buffer.alloc(body.length + 8)
    out.writeUInt32BE(data.length)
    body.copy(out, 4)
    out.writeUInt32BE(crc32(body), body.length + 4)
    return out
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width)
  header.writeUInt32BE(height, 4)
  header.set([8, 2], 8)
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(rows)),
    chunk('IEND', Buffer.alloc(0)),
  ])
}
const fetched = []
let wait = 0
const long = 'A garden planner for small balconies with sun, wind and very long winters in mind'
const pages = {
  '/garden': [long, '/garden.png'],
  '/rtl': ['دليل زراعة النباتات في الشرفات الصغيرة طوال العام وبأقل قدر من الماء', ''],
  '/quiet': ['Quiet notes', ''],
}
const site = http.createServer((req, res) => {
  fetched.push(req.headers.host + req.url)
  setTimeout(() => {
    if (req.url === '/garden.png') return res.writeHead(200, { 'Content-Type': 'image/png' }).end(gradient(600, 315))
    const page = pages[req.url]
    if (!page) return res.writeHead(500).end()
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
    res.end(`<head><title>${page[0]}</title>${page[1] && `<meta property="og:image" content="${page[1]}">`}</head>`)
  }, wait)
})
site.listen(0, '127.0.0.1')
await once(site, 'listening')
const open = (url, signal, headers) =>
  openPublic(url, signal, headers, {
    resolve: async () => ['93.184.215.14'],
    connect: (to, options, done) =>
      http.get({ host: '127.0.0.1', port: site.address().port, path: to.pathname, agent: false, signal: options.signal, headers: { host: to.host } }, done),
  })

// ---- A made-up team ----
const listeners = new Set()
let reply = ''
const runtime = createRuntime({
  path: ':memory:',
  memoryOptions: { env: {} },
  availability: async () => Object.fromEntries(PROVIDERS.map((id) => [id, { ready: true }])),
  runWithFallback: async ([provider]) => ({ provider, text: reply, attempts: [] }),
  onChange: () => listeners.forEach((fn) => fn()),
})
const subscribe = (fn) => (listeners.add(fn), () => listeners.delete(fn))
const linkPreviews = createLinkPreviews({ runtime, subscribe, open })
const server = createApp({
  runtime,
  linkPreviews,
  subscribe,
  push: { publicKey: null },
  dist: process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url)),
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
const make = (name) => runtime.action({ type: 'createBot', name, order: ['claude'] })
const milo = await make('Milo')
const nova = await make('Nova')
await make('Customer Success')
async function send(text, answer = 'Okay.', threadId = milo.threadId) {
  reply = answer
  const { runId } = await runtime.action({ type: 'send', threadId, text, requestId: crypto.randomUUID() })
  await expect.poll(async () => (await runtime.snapshot()).runs.find((r) => r.id === runId)?.status).toBe('done')
}
const answer = [
  'Nova has the draft. Ask @customer success about the [launch plan](https://plans.example.com/launch) or the [design board](https://www.canva.com/design/abc).',
  'More at example.com/page, www.example.org and https://github.com/example/garden. Also (see notes.example.net).',
  'Not links: Node.js, report.pdf, logo.ai, main.py, v2.10.4, user.info, config.dev, console.info(1), a@example.com, asp.net, `example.com/code` and 10.0.0.1.',
  'File: https://docs.google.com/document/d/abc/edit',
  'Risky: [plain](http://old.example.com/), [example.com](https://evil.example.net/), [number](https://93.184.215.14/), https://ex\u0430mple.com/, [example.com/safe](https://example.com/other), [Node.js](https://nodejs.example.com/).',
  '| Who | Where |\n| --- | --- |\n| Nova | example.com/table |',
].join('\n\n')
const rtl = 'اسأل Nova عن [الخطة](https://plans.example.com/ar) أو example.com/page الآن.'
await send('Where are we?', answer)
await send('And in Arabic?', rtl)
const claims = ['amazon.it', 'amazon.pl', 'amazon.ru', 'amazon.cn', 'amazon.in', 'paypal。com', 'Your bank', 'P\u0430yPal']
const claimed = await make('Claims')
await send(
  'Which of these are real?',
  claims.map((label) => `[${label}](https://evil.example/x)`).join(', ') + '. Read it [here](https://plans.example.com/a).',
  claimed.threadId,
)
await make('Content')
const endless = 'Bot' + 'name'.repeat(9)
await make(endless)
await send(
  'And a table?',
  `| Who | What | Where | Note |\n| --- | --- | --- | --- |\n| Content | Posting every day | [launch plan](https://plans.example.com/launch) | ${'Several ordinary words here '.repeat(3)} |\n| ${endless} | Long | https://example.com/${'a'.repeat(260)} | ok |\n\n${endless} wrote https://example.com/${'b'.repeat(260)}`,
  claimed.threadId,
)
await send('Ask @Nova to read example.com/mine and https://example.com/two', 'Okay.')
assert.deepEqual(fetched, [], 'nothing is fetched for any of these links')

const contrast = (el) => {
  const canvas = document.createElement('canvas').getContext('2d', { willReadFrequently: true })
  const paint = (colors) => {
    canvas.fillStyle = '#fff'
    canvas.fillRect(0, 0, 1, 1)
    for (const color of colors) {
      canvas.fillStyle = color
      canvas.fillRect(0, 0, 1, 1)
    }
    const [r, g, b] = [...canvas.getImageData(0, 0, 1, 1).data].map((v) =>
      (v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4,
    )
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
  }
  const behind = []
  for (let at = el; at; at = at.parentElement) {
    const style = getComputedStyle(at)
    const stops = style.backgroundImage.match(/(?:rgba?|color|oklch)\([^)]*\)/g)
    behind.unshift(style.backgroundColor, ...(stops?.slice(0, 1) ?? []))
  }
  const back = paint(behind)
  const front = paint([...behind, getComputedStyle(el).color])
  return (Math.max(back, front) + 0.05) / (Math.min(back, front) + 0.05)
}
// The first line, when a link wraps.
const box = (locator) => locator.evaluate((el) => el.getClientRects()[0].toJSON())
const style = (locator, name) => locator.evaluate((el, key) => getComputedStyle(el)[key], name)

const browser = await chromium.launch({ channel: 'chrome' })
const sizes = {
  mac: { viewport: { width: 940, height: 949 } },
  phone: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
}
const measured = {}
try {
  for (const [size, options] of Object.entries(sizes))
    for (const theme of ['dark', 'light']) {
      const phone = size === 'phone'
      const label = size + '-' + theme
      const context = await browser.newContext({ ...options, deviceScaleFactor: 2, serviceWorkers: 'block' })
      const errors = []
      const visits = []
      await context.route('**/*', (route) => {
        const request = route.request()
        const url = new URL(request.url())
        if (url.origin === origin || ['blob:', 'data:'].includes(url.protocol)) return route.continue()
        if (!request.isNavigationRequest()) errors.push('The app contacted ' + url.href)
        else visits.push([url.href, request.headers().referer])
        return route.fulfill({ contentType: 'text/html', body: '<title>Away</title>' })
      })
      await context.addInitScript((t) => {
        localStorage['rgos.preferences.v1'] ??= JSON.stringify({ theme: t })
      }, theme)
      const page = await context.newPage()
      page.setDefaultTimeout(8000)
      page.on('pageerror', (error) => errors.push(error.message))
      page.on('console', (message) => message.type() === 'error' && errors.push(message.text()))
      const shot = (name) => pictures && page.screenshot({ path: `${pictures}/${label}-${name}.png` })
      const tap = (locator) => (phone ? locator.tap() : locator.click())
      await page.goto(origin + '/n/' + milo.threadId)
      const log = page.getByRole('log')
      const first = log.locator('article.theirs .answer').first()
      await expect(first.locator('.rl-link').first()).toBeVisible()
      const question = page.getByRole('dialog', { name: 'Open external link?' })
      const link = (name) => first.getByRole('link', { name, exact: true })

      // Which words are links, and where they lead.
      const found = await first
        .locator('.rl-link')
        .evaluateAll((all) => all.map((a) => [a.textContent, a.getAttribute('href') ?? 'asks: ' + a.title]))
      assert.deepEqual(found, [
        ['launch plan', 'https://plans.example.com/launch'],
        ['design board', 'https://www.canva.com/design/abc'],
        ['example.com/page', 'https://example.com/page'],
        ['www.example.org', 'https://www.example.org/'],
        ['https://github.com/example/garden', 'https://github.com/example/garden'],
        ['notes.example.net', 'https://notes.example.net/'],
        ['Google Docs', 'https://docs.google.com/document/d/abc/edit'],
        ['plain', 'asks: http://old.example.com/'],
        ['example.com', 'asks: https://evil.example.net/'],
        ['number', 'asks: https://93.184.215.14/'],
        ['https://ex\u0430mple.com/', 'asks: https://xn--exmple-4nf.com/'],
        ['example.com/safe', 'asks: https://example.com/other'],
        ['Node.js', 'https://nodejs.example.com/'],
        ['example.com/table', 'https://example.com/table'],
      ])
      for (const a of await first.locator('a.rl-link[href]').all()) {
        assert.equal(await a.getAttribute('target'), '_blank')
        assert.equal(await a.getAttribute('rel'), 'noopener noreferrer')
      }

      // The look, against the measured reference.
      const scale = phone ? 17 / 15 : 1
      const text = await style(first, 'color')
      const plan = link('launch plan')
      const mark = await box(plan.locator('.rl-icon'))
      near(mark.width, 14 * scale, 0.3, 'link icon')
      const words = await box(plan.locator('bdi'))
      near(words.left - mark.right, 5, 0.6, 'gap after the icon')
      near((mark.top + mark.bottom) / 2, (words.top + words.bottom) / 2, 1.6, 'icon height')
      assert.equal(await style(plan, 'color'), text)
      assert.equal(await style(plan.locator('bdi'), 'textUnderlineOffset'), '3px')
      assert.equal(await style(plan.locator('bdi'), 'textDecorationThickness'), '1px')
      assert.equal(await style(link('design board').locator('.ca-app-icon'), 'borderRadius'), '3px')
      const name = first.getByRole('button', { name: 'Open chat with Nova' }).first()
      const face = await box(name.locator('.rl-face'))
      near(face.width, 13 * scale, 0.3, 'bot icon')
      const label13 = await box(name.locator('bdi'))
      near(label13.left - face.right, 5, 0.6, 'gap after the bot icon')
      near((face.top + face.bottom) / 2, (label13.top + label13.bottom) / 2, 1.6, 'bot icon height')
      assert.equal(await style(name, 'fontWeight'), '400')
      assert.equal(await style(name, 'textDecorationLine'), 'none')
      assert.notEqual(await style(name, 'color'), text)
      await expect(first.getByRole('button', { name: 'Open chat with Customer Success' })).toHaveText('Customer Success')
      const contrasts = []
      for (const el of await log.locator('.rl-bot, .rl-link').all()) contrasts.push(await el.evaluate(contrast))
      assert(Math.min(...contrasts) >= 4.5, label + ' contrast ' + Math.min(...contrasts))
      // Names and links do not make their lines any taller.
      const lines = await first.locator('p').first().evaluate((p) => [p.offsetHeight, parseFloat(getComputedStyle(p).lineHeight)])
      near(lines[0] / lines[1], Math.round(lines[0] / lines[1]), 0.05, 'even lines')
      const wide = () =>
        page.evaluate(() =>
          [...document.querySelectorAll('html,.stream,.answer,.bubble,.rl-card')]
            .filter((el) => el.scrollWidth > el.clientWidth + 1)
            .map((el) => el.className),
        )
      assert.deepEqual(await wide(), [])
      await first.locator('p').first().scrollIntoViewIfNeeded()
      await shot('text')

      // Right-to-left text keeps its order: the icon leads each name and link.
      const arabic = log.locator('article.theirs .answer').nth(1)
      const plan2 = arabic.locator('.rl-link').first()
      assert((await box(plan2.locator('.rl-icon'))).left >= (await box(plan2.locator('bdi'))).right)
      assert.equal(await style(arabic.locator('p'), 'direction'), 'rtl')
      assert.deepEqual(await wide(), [])

      // One tap opens an ordinary site. A risky one asks first.
      const opened = context.waitForEvent('page')
      await tap(plan)
      const away = await opened
      await expect(away).toHaveTitle('Away')
      assert.equal(await away.evaluate(() => window.opener), null)
      await away.close()
      assert.deepEqual(visits, [['https://plans.example.com/launch', undefined]])
      await expect(question).toHaveCount(0)
      await tap(link('plain'))
      await expect(question).toContainText('unencrypted HTTP')
      await page.keyboard.press('Escape')
      await expect(question).toHaveCount(0)
      const odd = link('example.com')
      await odd.focus()
      await page.keyboard.press('Enter')
      await expect(question.locator('strong')).toHaveText('evil.example.net')
      await shot('question')
      await page.keyboard.press('Escape')
      await expect(question).toHaveCount(0)
      if (!phone) await link('number').click({ button: 'middle' })
      assert.equal(visits.length, 1)
      if (!phone) {
        await plan.hover()
        await expect(page.locator('.hover-label')).toHaveText('https://plans.example.com/launch')
        await shot('hover')
        await page.mouse.move(2, 2)
      }

      // Copied text keeps the real address. Phones copy from the message menu.
      if (!phone) {
        const copied = await first.evaluate((el) => {
          const range = document.createRange()
          range.selectNodeContents(el)
          getSelection().removeAllRanges()
          getSelection().addRange(range)
          const event = new ClipboardEvent('copy', { clipboardData: new DataTransfer(), bubbles: true, cancelable: true })
          const before = el.innerHTML
          el.dispatchEvent(event)
          const same = el.innerHTML === before
          getSelection().removeAllRanges()
          return { same, text: event.clipboardData.getData('text/plain') }
        })
        assert(copied.same, 'copying leaves the message as it was')
        assert(copied.text.includes('launch plan (https://plans.example.com/launch)'))
        assert(copied.text.includes('Google Docs (https://docs.google.com/document/d/abc/edit)'))
        assert(copied.text.includes('More at example.com/page, '))
      }

      // The owner's own words, and a name that opens its chat in the same frame.
      const mine = log.locator('article.mine').nth(2)
      assert.deepEqual(await mine.locator('.rl-link').evaluateAll((all) => all.map((a) => a.href)), [
        'https://example.com/mine',
        'https://example.com/two',
      ])
      await mine.getByRole('button', { name: 'Open chat with Nova' }).scrollIntoViewIfNeeded()
      await shot('mine')
      const steps = await mine.getByRole('button', { name: 'Open chat with Nova' }).evaluate(async (el) => {
        el.click()
        await new Promise(requestAnimationFrame)
        return location.pathname
      })
      assert.equal(steps, '/n/' + nova.threadId)

      // Misleading words ask, even in the page itself, and short words stay whole.
      await page.goto(origin + '/n/' + claimed.threadId)
      const replies = log.locator('article.theirs .answer')
      const doubtful = replies.first().locator('.rl-link')
      await expect(doubtful).toHaveCount(claims.length + 1)
      const seen = visits.length
      for (let i = 0; i < claims.length; i++) {
        assert.equal(await doubtful.nth(i).getAttribute('href'), null, claims[i])
        await tap(doubtful.nth(i))
        await expect(question.locator('strong')).toHaveText('evil.example')
        await page.keyboard.press('Escape')
        await expect(question).toHaveCount(0)
      }
      assert.equal(visits.length, seen)
      const here = doubtful.last()
      await expect(here).toHaveText('here plans.example.com')
      assert.equal(await here.getAttribute('href'), 'https://plans.example.com/a')
      assert((await here.locator('.rl-site').evaluate(contrast)) >= 4.5)
      await shot('claims')
      const table = replies.nth(1)
      const content = table.getByRole('button', { name: 'Open chat with Content' })
      await content.scrollIntoViewIfNeeded()
      assert.equal(await content.locator('bdi').evaluate((el) => el.getClientRects().length), 1, 'a name stays whole')
      const pieces = await table.locator('td .rl-link bdi').first().evaluate((el) => {
        const range = document.createRange()
        const node = document.createTreeWalker(el, NodeFilter.SHOW_TEXT).nextNode()
        return ['launch', 'plan'].map((word) => {
          const at = node.data.indexOf(word)
          range.setStart(node, at)
          range.setEnd(node, at + word.length)
          return range.getClientRects().length
        })
      })
      assert.deepEqual(pieces, [1, 1], 'words of a link stay whole')
      assert.deepEqual(await wide(), [], 'long names and addresses never widen the page')
      await shot('table')

      // The card: complete at once in size, and still while its details arrive.
      const { threadId: thread } = await make('Cards ' + label)
      const before = fetched.length
      wait = 500
      await page.goto(origin + '/n/' + thread)
      const again = visits.length
      await send('https://example.com/garden', 'Nice. See https://example.com/quiet too.', thread)
      const card = log.locator('article.mine .rl-card').nth(0)
      await expect(card.locator('strong')).toHaveText('Example')
      const early = await box(card)
      const place = await box(card.locator('.rl-words'))
      await shot('card-early')
      await expect(card.locator('strong')).toHaveText(long)
      await expect(card.locator('.rl-picture')).toBeVisible()
      const late = await box(card)
      const settled = await box(card.locator('.rl-words'))
      for (const side of ['width', 'height', 'x']) assert.equal(late[side], early[side], side + ' stays')
      near(settled.x, place.x, 0, 'text stays')
      near(settled.height, place.height, 0, 'text height stays')
      wait = 0
      assert.deepEqual(fetched.slice(before), ['example.com/garden', 'example.com/garden.png'])
      const column = await box(log)
      if (!phone) {
        assert.deepEqual([late.width, late.height], [420, 61])
        near(late.right, column.right, 0.6, 'right edge')
        near((await box(card.locator('.rl-picture'))).width, 100, 0, 'picture')
      } else assert(late.width <= column.width * 0.821 && late.height === 61)
      const title = await box(card.locator('strong'))
      const under = await box(card.locator('.rl-words > span'))
      near(under.top, title.bottom, 0.1, 'address right under the title')
      near(title.top - late.top, late.bottom - under.bottom, 1, 'text in the middle')
      const tile = await box(card.locator('.rl-icon'))
      assert.deepEqual([tile.width, tile.height, tile.x - late.x], [36, 36, 12])
      assert.equal(await style(card.locator('.rl-icon'), 'borderRadius'), '9px')
      assert.equal(await style(card.locator('strong'), 'fontWeight'), '600')
      if (!phone) assert.equal(await style(card.locator('strong'), 'fontSize'), '14px')
      assert.equal(await style(card.locator('.rl-words > span'), 'fontSize'), '13px')
      assert((await card.locator('.rl-words > span').evaluate(contrast)) >= 4.5)
      measured[label] = { card: [late.width, late.height], tile: tile.width, link: mark.width, bot: face.width, contrast: Math.min(...contrasts).toFixed(1) }

      // Other kinds of cards, and one whose site does not answer.
      await send('https://example.com/rtl', 'Okay.', thread)
      await send('youtube.com/watch', 'Okay.', thread)
      await send('http://old.example.com/page', 'Okay.', thread)
      await send('Two words example.com', 'Okay.', thread)
      const cards = log.locator('article.mine .rl-card')
      await expect(cards).toHaveCount(4)
      await expect(cards.nth(1).locator('strong')).toContainText('الشرفات')
      await expect(cards.nth(2).locator('strong')).toHaveText('YouTube')
      await expect(cards.nth(3).locator('strong')).toHaveText('Example')
      assert(!fetched.some((url) => url.includes('quiet') || url.includes('old.')), 'a bot’s link is never fetched')
      assert.deepEqual(await wide(), [])
      await page.waitForTimeout(250)
      await shot('cards')
      const visit = context.waitForEvent('page')
      await tap(card)
      await (await visit).close()
      assert.deepEqual(visits.slice(again), [['https://example.com/garden', undefined]])
      await tap(cards.nth(3))
      await expect(question).toContainText('unencrypted HTTP')
      await page.keyboard.press('Escape')
      await expect(question).toHaveCount(0)
      if (!phone) {
        // The message menu still opens on a card.
        await card.click({ button: 'right' })
        await expect(page.getByRole('menuitem', { name: 'Reply' })).toBeVisible()
        await page.keyboard.press('Escape')
      } else {
        // So does a long press, without opening the site.
        await card.scrollIntoViewIfNeeded()
        const { x, y } = await box(card)
        const touch = await context.newCDPSession(page)
        const press = (type, touchPoints) => touch.send('Input.dispatchTouchEvent', { type, touchPoints })
        await press('touchStart', [{ x: x + 90, y: y + 30 }])
        await expect(page.getByRole('menuitem', { name: 'Reply' })).toBeVisible()
        await press('touchEnd', [])
        await page.waitForTimeout(300)
        await shot('long-press')
        assert.equal(visits.length, again + 1, 'a long press does not open the site')
        await expect(page.getByRole('menuitem', { name: 'Reply' })).toBeVisible()
        await page.keyboard.press('Escape')
        await expect(page.getByRole('menuitem')).toHaveCount(0)
        // Escape right after the finger lifts closes it too.
        await page.waitForTimeout(500)
        await press('touchStart', [{ x: x + 90, y: y + 30 }])
        await expect(page.getByRole('menuitem', { name: 'Reply' })).toBeVisible()
        await press('touchEnd', [])
        await page.keyboard.press('Escape')
      }
      // Leaving for another chat and back shows the whole card in its first frame.
      await expect(page.getByRole('menuitem')).toHaveCount(0)
      const lookups = fetched.length
      if (!phone) {
        const side = page.getByRole('complementary', { name: 'Conversations' })
        await side.getByText('Nova', { exact: true }).click()
        await expect(cards).toHaveCount(0)
        const back = await side.getByText('Cards ' + label, { exact: true }).evaluate(async (row) => {
          row.click()
          while (!document.querySelector('.rl-card')) await new Promise(requestAnimationFrame)
          const first = document.querySelector('.rl-card')
          const picture = first.querySelector('.rl-picture')
          return [first.querySelector('strong').textContent, picture && getComputedStyle(picture).opacity]
        })
        assert.deepEqual(back, [long, '1'])
      }
      assert.equal(fetched.length, lookups)
      // A reload asks our server again, which does not ask the site again.
      const count = fetched.length
      await page.reload()
      await expect(cards.nth(0).locator('strong')).toHaveText(long)
      assert.equal(fetched.length, count)
      assert.deepEqual(errors, [], label)
      await context.close()
    }
  console.log(JSON.stringify(measured))
  console.log('PASS links, risky questions, bot names, link cards, copying, right-to-left text and no unwanted requests.')
} finally {
  await browser.close()
  for (const s of [server, site]) {
    s.closeAllConnections()
    s.close()
  }
  runtime.close()
}
