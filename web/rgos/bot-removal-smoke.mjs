import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { chromium, expect } from '@playwright/test'
import { createApp } from '../../rgos/server/http.mjs'
import { createRuntime } from '../../rgos/server/runtime.mjs'

const listeners = new Set()
const runtime = createRuntime({
  path: ':memory:',
  availability: async () => ({}),
  runWithFallback: async () => {
    throw Error('No provider connected')
  },
  onChange: () => listeners.forEach((fn) => fn()),
})
const server = createApp({
  runtime,
  push: { publicKey: null },
  subscribe(fn) {
    listeners.add(fn)
    return () => listeners.delete(fn)
  },
  dist: process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url)),
})
let browser
try {
  const make = (name) => runtime.action({ type: 'createBot', name, order: ['claude'] })
  const lead = await make('Coordinator')
  await make('Helper')
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  browser = await chromium.launch({ headless: true })
  const page = await browser.newPage({ serviceWorkers: 'block' })
  await page.route('**/*', (route) =>
    new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
  )
  await page.goto(origin + '/n/' + lead.threadId)
  const field = page.getByRole('textbox', { name: 'Message', exact: true })
  await field.fill('Can you delete Helper bot?')
  await field.press('Enter')
  const review = page.getByRole('button', { name: 'Delete Helper', exact: true })
  await expect(review).toBeVisible()
  await review.click()
  await expect(page.getByText('Deleted Helper from the roster.', { exact: true })).toBeVisible()
  await page.reload()
  await expect(page.getByText('Deleted Helper from the roster.', { exact: true })).toBeVisible()
  await expect(page.locator('.roster').getByRole('button', { name: 'Helper', exact: true })).toHaveCount(0)
  console.log('PASS chat deletion · review, confirm, roster refresh and reload')
} finally {
  await browser?.close()
  server.closeAllConnections()
  server.close()
  runtime.close()
}
