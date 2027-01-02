// Touch WebKit, real client, isolated data. Insets and keyboard geometry are simulated.
import { chromium, devices, expect, webkit } from '@playwright/test'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { createApp } from '../../rgos/server/http.mjs'
import { createRuntime } from '../../rgos/server/runtime.mjs'

const listeners = new Set()
const runtime = createRuntime({
  path: ':memory:',
  memoryOptions: { env: {} },
  availability: async () => ({ claude: { ready: true } }),
  onChange: () => listeners.forEach((fn) => fn()),
  runWithFallback: async ([provider], prompt) => ({
    provider,
    attempts: [],
    text: prompt.split('Current task: ').at(-1).includes('next week')
      ? 'The studio is free Tuesday morning. I left time after lunch for the final edits.'
      : 'I picked the first frame. It shows the whole set and the light is softer.',
  }),
})
const server = createApp({
  runtime,
  push: { publicKey: null },
  dist: process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url)),
  subscribe(fn) {
    listeners.add(fn)
    return () => listeners.delete(fn)
  },
})
const shots = process.env.RGOS_SCREENSHOTS
const issues = []
let browser
try {
  const people = []
  for (const name of [
    'Studio',
    'Social Media Manager',
    'Finance & Legal',
    'Operations',
    'Design',
    'Producer',
    'Editorial',
    'Support',
    'Research',
    'Projects',
    'Photography',
    'Accounts',
    'Marketing',
    'Product',
    'Events',
    'Publishing',
    'Sales',
  ])
    people.push(await runtime.action({ type: 'createBot', name, order: ['claude'] }))
  const [studio, manager] = people
  for (let i = 0; i < 11; i++) {
    const { runId } = await runtime.action({
      type: 'send',
      threadId: i < 9 ? manager.threadId : studio.threadId,
      text: i % 2 ? 'Which shot should we use for the cover?' : 'How does next week look for the shoot?',
      requestId: 'fixture-' + i,
    })
    await expect.poll(() => runtime.taskDetails(runId).status).toBe('done')
  }
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  browser = await (process.env.RGOS_WEBKIT === '1' ? webkit : chromium).launch()
  for (const [w, h, top, bottom, side] of [
    [320, 568, 20, 0, 0],
    [375, 667, 20, 0, 0],
    [390, 844, 47, 34, 47],
    [393, 852, 59, 34, 59],
    [430, 932, 59, 34, 59],
  ]) {
    const page = await browser.newPage({
      ...devices['iPhone 13'],
      viewport: { width: w, height: h },
      screen: { width: w, height: h },
      colorScheme: w === 375 ? 'light' : 'dark',
      reducedMotion: 'reduce',
      serviceWorkers: 'block',
    })
    page.setDefaultTimeout(5000)
    page.on('pageerror', (e) => issues.push([w, e.message]))
    // Resolve env() as phone insets in portrait / landscape instead of WebKit's desktop zeros.
    await page.route('**/*', async (route) => {
      const url = new URL(route.request().url())
      if (url.origin !== origin) return route.abort()
      if (!url.pathname.endsWith('.css')) return route.continue()
      const response = await route.fetch()
      const css = (await response.text()).replace(
        /env\(safe-area-inset-(top|bottom|left|right)\)/g,
        'var(--test-$1)',
      )
      await route.fulfill({ response, body: css })
    })
    await page.addInitScript(() => {
      const visual = window.visualViewport
      let covered = 0
      Object.defineProperty(visual, 'height', { get: () => innerHeight - covered })
      window.testKeyboard = (value) => {
        covered = value
        visual.dispatchEvent(new Event('resize'))
      }
    })
    const button = (name) => page.getByRole('button', { name, exact: true })
    const chat = page.locator('.composer textarea')
    const snap = async (label) => {
      await page.evaluate(() => document.fonts.ready)
      if (shots)
        await page.screenshot({
          scale: 'css',
          path: join(shots, w + '-' + label + '.png'),
          animations: 'disabled',
        })
    }
    const check = async (label) => {
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
      const result = await page.evaluate(() => {
        const bugs = []
        const root = getComputedStyle(document.documentElement)
        const left = parseFloat(root.getPropertyValue('--test-left'))
        const right = innerWidth - left
        const floor = Math.min(
          visualViewport.height,
          innerHeight - parseFloat(root.getPropertyValue('--test-bottom')),
        )
        for (const el of document.querySelectorAll(
          '.composer, .composer button, .composer textarea, .chat-head button, .rail-list, .phone-rail-tools button',
        )) {
          const r = el.getBoundingClientRect()
          if (!r.width || el.closest('[inert]')) continue
          if (r.left < left - 1 || r.right > right + 1 || r.bottom > floor + 1 || r.top < -1)
            bugs.push([
              el.className || el.tagName,
              Math.round(r.left),
              Math.round(r.right),
              Math.round(r.bottom),
              floor,
            ])
        }
        if (document.documentElement.scrollWidth > innerWidth + 1) bugs.push('page overflow')
        if (
          document.querySelector('.composer').scrollWidth >
          document.querySelector('.composer').clientWidth + 1
        )
          bugs.push('composer overflow')
        return bugs
      })
      if (result.length) issues.push([w, label, result])
      await snap(label)
    }
    await page.goto(origin)
    await page.addStyleTag({
      content: `:root {--test-top:${top}px;--test-bottom:${bottom}px;--test-left:0px;--test-right:0px}
      @media (orientation:landscape){:root {--test-top:0px;--test-bottom:${side ? 21 : 0}px;--test-left:${side}px;--test-right:${side}px}}`,
    })
    await expect(button('Social Media Manager')).toBeVisible()
    await snap('list')
    await button('Social Media Manager').tap()
    await expect(chat).toBeVisible()
    await check('chat')
    await button('More actions').tap()
    await expect(page.getByRole('menuitem')).toHaveText(['Photo or video', 'Take photo', 'Choose file', 'Point in chat', 'Teach a task', 'Model · Auto'])
    await snap('actions')
    await page.keyboard.press('Escape')
    await chat.tap()
    await chat.fill('Can you check the calendar and send me two options?')
    await page.evaluate(() => window.testKeyboard(Math.round(innerHeight * 0.42)))
    await check('keyboard')
    await page.evaluate(() => window.testKeyboard(0))
    await button('Send').tap()
    await expect(chat).toHaveValue('')
    await expect(page.locator('article.theirs').last()).toContainText('first frame')
    await button('Conversations').tap()
    await button('Studio').tap()
    await expect(page.locator('.who strong')).toHaveText('Studio')
    await check('switched')
    await page.setViewportSize({ width: h, height: w })
    await check('landscape')
    // A long reply and a file must leave Send and the attachment reachable
    // when Safari only shrinks the visual viewport for its keyboard.
    await page.locator('article.theirs .bubble').last().click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Reply', exact: true }).tap()
    await page.getByLabel('Choose attachments').setInputFiles({
      name: 'Example document for review.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from('example'),
    })
    await chat.tap()
    await chat.fill('Please review the latest attachment. '.repeat(12))
    const checkReply = async (label, covered) => {
      await page.evaluate((fraction) => window.testKeyboard(Math.round(innerHeight * fraction)), covered)
      await check(label)
      if (label === 'landscape-keyboard') {
        const remove = button('Remove Example document for review.pdf')
        await expect(remove).toBeInViewport({ ratio: 1 })
      }
      await expect(button('Remove reply')).toBeInViewport()
      await expect(button('Send')).toBeInViewport()
      assert(await page.locator('.send-extras').evaluate((el) => el.clientHeight >= 40), label)
    }
    await checkReply('landscape-keyboard', 0.5)
    await page.setViewportSize({ width: w, height: h })
    await checkReply('portrait-keyboard', 0.46)
    await page.evaluate(() => window.testKeyboard(0))
    await expect(page.locator('.who strong')).toBeVisible()
    await button('Remove reply').tap()
    await button('Remove Example document for review.pdf').tap()
    await expect(button('Conversations')).toBeVisible()
    await button('Conversations').tap()
    await expect(page.locator('.sb-profile')).toBeVisible()
    // The phone starts loading Settings when its sidebar mounts. Let an
    // intercepted stylesheet finish before disposing this context.
    await page.unrouteAll({ behavior: 'wait' })
    await page.close()
  }
  assert.deepEqual(issues, [])
  console.log(
    'PASS phone roster, compact chat, actions, keyboard clearance, send, agent switching and rotation at five phone sizes.',
  )
} finally {
  await browser?.close()
  server.closeAllConnections()
  server.close()
  runtime.close()
}
