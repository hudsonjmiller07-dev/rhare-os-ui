// Exercise actual mutations on an isolated worker. No provider or user profile.
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { chromium, expect, webkit } from '@playwright/test'
import { createApp } from '../../rgos/server/http.mjs'
import { createRuntime } from '../../rgos/server/runtime.mjs'

const runtime = createRuntime({
  path: ':memory:',
  availability: async () => ({ claude: { ready: true } }),
  runWithFallback: async () => { throw Error('Unexpected model call') },
})
const server = createApp({
  runtime, push: { publicKey: null }, subscribe: () => () => {},
  dist: process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url)),
})
let browser
try {
  const create = (name) => runtime.action({ type: 'createBot', name, order: ['claude'] })
  const a = await create('Alpha')
  await create('Beta')
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  browser = await (process.env.RGOS_WEBKIT === '1' ? webkit : chromium).launch({ headless: true })
  const page = await browser.newPage({ serviceWorkers: 'block', viewport: { width: 1250, height: 850 } })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.setDefaultTimeout(5500)
  await page.route('**/*', (route) =>
    new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
  )
  await page.goto(origin + '/n/' + a.threadId)
  const btn = (name, root = page) => root.getByRole('button', { name, exact: true })
  const field = page.getByRole('textbox', { name: 'Message', exact: true })
  const draft = 'Keep this text as I resize the chat and open the side panels. '.repeat(3)
  await field.fill(draft)
  await expect(page.locator('.dr-saved')).toHaveText('Draft saved on this device')
  await page.evaluate(() => {
    window.draftChanges = 0
    new MutationObserver(() => window.draftChanges++).observe(document.querySelector('.dr-saved'), {
      childList: true, characterData: true, subtree: true,
    })
  })
  await field.pressSequentially('More text', { delay: 40 })
  await expect(page.locator('.dr-saved')).toHaveText('Draft saved on this device')
  expect(await page.evaluate(() => window.draftChanges)).toBe(0)
  const size = async () => field.evaluate((e) => e.clientHeight)
  const wide = await size()
  await btn('Expand sidebar').click()
  await btn('Bot details').click()
  await expect(page.locator('.details-pane')).toBeVisible()
  await expect.poll(size).toBeGreaterThan(wide)
  await page.keyboard.press('Escape')
  await btn('Collapse sidebar').click()
  await expect.poll(size).toBe(wide)
  for (const [width, height] of [[780, 850], [480, 680], [320, 620], [390, 390], [1250, 850]]) {
    await page.setViewportSize({ width, height })
    await expect(field).toHaveValue(draft + 'More text')
    await expect.poll(() => page.locator('.composer').evaluate((form) => {
      const box = form.getBoundingClientRect()
      return box.x >= 0 && box.right <= innerWidth + 1 && box.bottom <= innerHeight + 1 &&
        form.scrollWidth <= form.clientWidth + 1 && form.querySelector('textarea').clientWidth >= 120
    })).toBe(true)
  }
  await expect.poll(size).toBe(wide)
  await btn('Expand sidebar').click()
  await btn('Chat actions for Beta').click()
  const remove = page.getByRole('menuitem', { name: 'Delete bot', exact: true })
  await remove.click()
  const confirm = (name) => page.getByRole('dialog', { name: 'Delete ' + name + '?' })
  await btn('Cancel', confirm('Beta')).click()
  expect((await runtime.snapshot()).bots).toHaveLength(2)
  await btn('Chat actions for Beta').click()
  await remove.click()
  await btn('Delete bot', confirm('Beta')).click()
  await expect(btn('Chat actions for Beta')).toHaveCount(0)
  await expect(field).toHaveValue(draft + 'More text')
  await field.fill('')
  await btn('Bot settings').first().click()
  await btn('Delete bot').click()
  await btn('Cancel', confirm('Alpha')).click()
  await expect(page.getByLabel('Bot name')).toHaveValue('Alpha')
  await btn('Delete bot').click()
  await btn('Delete bot', confirm('Alpha')).click()
  await expect(page.getByRole('heading', { name: 'Create your first bot' })).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Create your first bot' })).toBeVisible()
  expect(errors).toEqual([])
  console.log('Bot deletion, draft status and composer resize passed')
} finally {
  await browser?.close()
  server.closeAllConnections()
  server.close()
  runtime.close()
}
