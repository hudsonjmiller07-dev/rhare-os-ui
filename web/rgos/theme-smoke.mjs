// Production client against a synthetic, read-only conversation snapshot.
// A profile edit is acknowledged locally. Never send a message or use an account.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { join } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { chromium, expect, webkit } from '@playwright/test'
import { createApp } from '../../rgos/server/http.mjs'
import { PROVIDERS } from '../../rgos/server/providers.mjs'

const colors = [
  '#3064d8',
  '#5855ba',
  '#763ded',
  '#b82261',
  '#d72038',
  '#e16b16',
  '#b17a0e',
  '#26804d',
  '#096e66',
  '#0c8eac',
  '#455366',
]
const bots = colors.map((color, i) => ({
  id: crypto.randomUUID(),
  name: ['Mira', 'Jun', 'Aya', 'Kai', 'Ezra', 'Atlas', 'Theo', 'Luna', 'Hazel', 'Noah', 'CEO'][i],
  instructions: '',
  order: PROVIDERS,
  appearance:
    i === 10
      ? undefined
      : {
          color,
          shape: 'Rounded',
          icon: ['Orbit', 'Sail', 'Nova', 'Prism'][i % 4],
          version: crypto.randomUUID(),
        },
}))
const threads = bots.map((bot) => ({
  id: crypto.randomUUID(),
  title: bot.name,
  group: false,
  botIds: [bot.id],
  updatedAt: Date.now(),
}))
const team = {
  id: crypto.randomUUID(),
  title: 'Launch crew',
  group: true,
  botIds: bots.slice(0, 3).map((b) => b.id),
  updatedAt: Date.now(),
}
threads.unshift(team)
const runs = [],
  messages = []
for (const thread of threads) {
  let reply
  for (let i = 0; i < 2; i++) {
    const run = {
      id: crypto.randomUUID(),
      threadId: thread.id,
      status: 'done',
      createdAt: Date.now() - (3 - i) * 60000,
    }
    runs.push(run)
    const common = { runId: run.id, threadId: run.threadId, createdAt: run.createdAt, status: 'done' }
    const item = { id: crypto.randomUUID(), name: 'Shot list.txt', type: 'text/plain', size: 1584 }
    messages.push({
      ...common,
      id: crypto.randomUUID(),
      botId: null,
      provider: null,
      text: i ? 'Let’s keep the opening under five seconds.' : 'Which shot should open the film?',
      ...(i ? { context: [reply.id] } : { attachments: [item] }),
    })
    reply = {
      ...common,
      id: crypto.randomUUID(),
      botId: thread.botIds[i] ?? thread.botIds[0],
      provider: 'claude',
      text: i
        ? 'Four seconds leaves room for the title.'
        : 'The wide shot of the mist lifting over the lake.',
    }
    messages.push(reply)
  }
}
const providers = Object.fromEntries(PROVIDERS.map((id) => [id, { ready: true }]))
const updates = []
const server = createApp({
  runtime: {
    snapshot: async () => ({ bots, threads, runs, messages, providers }),
    action: async (data) => {
      updates.push(data)
      assert.equal(data.type, 'updateBot')
      assert.equal(data.botId, bots[0].id)
      assert.equal(data.appearance, undefined)
      return { botId: bots[0].id, threadId: threads[1].id }
    },
  },
  subscribe: () => () => {},
  dist: process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url)),
  push: { publicKey: null },
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
const wk = process.env.RGOS_WEBKIT === '1'
const button = (p, name) => p.getByRole('button', { name, exact: true })
const dialog = (p) => p.getByRole('dialog')
const field = (p) => p.getByRole('textbox', { name: 'Message', exact: true })
const key = 'rgos.preferences.v1'
const errors = []
let browser

async function open(p, id) {
  await p.goto(origin + '/n/' + id)
  await expect(field(p)).toBeVisible()
  await field(p).fill('One more detail')
  await expect(button(p, 'Send')).toBeEnabled()
}
async function settings(p) {
  await p.keyboard.press('Control+,')
  await expect(dialog(p)).toHaveAccessibleName('General')
}
async function pick(p, label, option) {
  const combo = p.getByRole('combobox', { name: label, exact: true })
  await combo.click()
  await p.getByRole('option', { name: option, exact: true }).click()
  await expect(combo).toHaveText(option)
}
async function close(p) {
  await p.keyboard.press('Escape')
  await expect(dialog(p)).toHaveCount(0)
}
async function shot(page, name) {
  await page.evaluate(() => document.fonts.ready)
  const overflows = await page
    .locator('html,.chat,.stream,.composer,.bubble,.rp-page,.rp-row,.rp-chat-preview,.rp-popup')
    .evaluateAll((items) =>
      items.filter((el) => el.scrollWidth > el.clientWidth + 1).map((el) => el.className),
    )
  assert.deepEqual(overflows, [], name)
  if (process.env.RGOS_SCREENSHOTS)
    await page.screenshot({
      animations: 'disabled',
      path: join(process.env.RGOS_SCREENSHOTS, 'theme-' + (wk ? 'wk-' : '') + name + '.png'),
    })
}

// Measure computed colors, including translucent backgrounds, after compositing.
// Reading one canvas pixel normalizes sRGB output across WebKit and Chromium.
async function check(page, hex, mode) {
  await expect(page.locator('html')).toHaveAttribute('data-theme', mode)
  await expect(page.locator('html')).toHaveCSS('--sender', hex)
  await field(page).focus()
  await expect
    .poll(() =>
      page.evaluate(() => {
        const styles = getComputedStyle(document.querySelector('.composer'))
        return (
          styles.borderTopColor === getComputedStyle(document.querySelector('.composer textarea')).caretColor
        )
      }),
    )
    .toBe(true)
  const result = await page.evaluate(() => {
    const ctx = document.createElement('canvas').getContext('2d')
    const pixel = (...fills) => {
      ctx.clearRect(0, 0, 1, 1)
      for (const fill of fills) {
        ctx.fillStyle = fill
        ctx.fillRect(0, 0, 1, 1)
      }
      return Array.from(ctx.getImageData(0, 0, 1, 1).data.slice(0, 3))
    }
    const luminance = (rgb) =>
      rgb.reduce((acc, value, index) => {
        const v = value / 255
        return (
          acc + [0.2126, 0.7152, 0.0722][index] * (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
        )
      }, 0.05)
    const ratio = (a, b) => Math.max(luminance(a), luminance(b)) / Math.min(luminance(a), luminance(b))
    const style = (selector) => getComputedStyle(document.querySelector(selector))
    const bg = style('.mine .bubble').backgroundColor
    const reply = style('.theirs .bubble').backgroundColor
    const quote = style('.mine .reply-quote').backgroundColor
    const sender = style('.composer .send')
    return {
      swatches: [bg, sender.backgroundColor].map(
        (value) =>
          '#' +
          pixel(value)
            .map((c) => c.toString(16).padStart(2, '0'))
            .join(''),
      ),
      ratios: {
        message: ratio(pixel(bg), pixel(style('.mine .msg').color)),
        quote: ratio(pixel(bg, quote), pixel(style('.mine .reply-quote span').color)),
        file: ratio(pixel(bg), pixel(style('.mine .file-link small').color)),
        send: ratio(pixel(sender.backgroundColor), pixel(sender.color)),
        reply: ratio(pixel(reply), pixel(style('.theirs .msg').color)),
        controls: ratio(pixel(style('html').backgroundColor), pixel(style('.theirs .message-controls .icon').color)),
        focus: ratio(pixel(style('html').backgroundColor), pixel(style('.composer').borderTopColor)),
      },
    }
  })
  assert.deepEqual(result.swatches, [hex, hex])
  for (const [part, value] of Object.entries(result.ratios))
    assert(value >= 4.5, [part, value, hex, mode].join(' '))
}

try {
  browser = wk ? await webkit.launch() : await chromium.launch({ headless: true })
  for (const mobile of [false, true]) {
    const context = await browser.newContext({
      serviceWorkers: 'block',
      colorScheme: 'dark',
      reducedMotion: mobile ? 'reduce' : 'no-preference',
      viewport: mobile ? { width: 320, height: 640 } : { width: 1280, height: 800 },
      isMobile: mobile,
      hasTouch: mobile,
    })
    context.setDefaultTimeout(6500)
    context.on('weberror', (e) => errors.push(e.error().message))
    await context.route('**/*', (route) => {
      const req = route.request()
      const url = new URL(req.url())
      // Drafts are kept by default. Their key request carries no text or files.
      if (req.url() === origin + '/api/draft-recovery' && req.postData() === '{"action":"unlock"}')
        return route.continue()
      if (
        url.origin === origin &&
        (req.method() === 'GET' ||
          (url.pathname === '/api/action' && req.postDataJSON().type === 'updateBot'))
      )
        return route.continue()
      errors.push('Unexpected network request')
      return route.abort()
    })
    // A previous release saved no per-group overrides.
    await context.addInitScript((key) => {
      if (location.hostname !== '127.0.0.1') return
      if (!localStorage.getItem(key))
        localStorage.setItem(key, JSON.stringify({ theme: 'dark', accent: '#096e66', spellcheck: false }))
    }, key)
    const page = await context.newPage()
    await open(page, threads[1].id)
    const kind = mobile ? 'phone' : 'desktop'
    if (!mobile) await button(page, 'Expand sidebar').click()
    for (const mode of ['dark', 'light']) {
      if (mode === 'light') {
        await settings(page)
        await pick(page, 'Theme', 'Light')
        await pick(page, 'Text size', 'Large')
        await shot(page, kind + '-settings')
        await close(page)
      }
      for (const i of mobile ? [0, 5] : colors.keys()) {
        if (mobile) {
          await button(page, 'Conversations').click()
        }
        await button(page.getByRole('navigation', { name: 'Chat list' }), bots[i].name).click()
        await expect(page.locator('.who strong')).toHaveText(bots[i].name)
        await field(page).fill('What would you use for the last shot?')
        await expect(page.locator('html')).toHaveCSS('--accent', '#096e66')
        await check(page, colors[i], mode)
        if (i === 0 || i === 5) await shot(page, kind + '-' + mode + '-' + i)
      }
    }
    await open(page, team.id)
    await check(page, colors[0], 'light')
    await settings(page)
    await pick(page, 'Group color', 'Amber')
    await pick(page, 'Accent', 'Pink')
    await pick(page, 'Theme', 'System')
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
    await expect(page.locator('html')).toHaveCSS('--sender', colors[6])
    await shot(page, kind + '-group-settings')
    await close(page)
    await check(page, colors[6], 'dark')
    await shot(page, kind + '-group')
    await page.emulateMedia({ colorScheme: 'light' })
    await check(page, colors[6], 'light')
    await open(page, team.id)
    await check(page, colors[6], 'light')
    const second = await context.newPage()
    await open(second, threads[1].id)
    await settings(second)
    await button(dialog(second), 'Change bot color').click()
    await button(dialog(second), 'Purple').click()
    const sync = dialog(second).getByRole('switch', { name: 'Sync avatar' })
    if ((await sync.getAttribute('aria-checked')) === 'true') await sync.click()
    await button(dialog(second), 'Save changes').click()
    await expect(dialog(second)).toHaveCount(0)
    await check(second, colors[2], 'dark')
    await expect(second.locator('html')).toHaveCSS('--accent', colors[3])
    await check(page, colors[6], 'light')
    await settings(page)
    await pick(page, 'Group color', 'First bot')
    await close(page)
    await check(page, colors[2], 'light')
    await expect(field(page)).toHaveAttribute('spellcheck', 'false')
    await open(page, threads[1].id)
    await check(page, colors[2], 'light')
    const prefs = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)), key)
    assert.deepEqual(prefs.groupColors, {})
    assert(!JSON.stringify(prefs).includes('Launch crew'))
    await context.close()
  }
  assert.equal(updates.length, 2)
  assert.deepEqual(errors, [])
  console.log(
    'PASS message and composer contrast, bot colors, local group overrides, theme and cross-tab changes · ' +
      (wk ? 'WebKit' : 'Chrome'),
  )
} finally {
  await browser?.close()
  server.closeAllConnections()
  server.close()
}
