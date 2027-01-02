// Real worker and chat with a simulated Postiz and model.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { chromium, expect, webkit } from '@playwright/test'
import { createApp } from '../../rgos/server/http.mjs'
import { createPostiz } from '../../rgos/server/postiz.mjs'
import { createRuntime } from '../../rgos/server/runtime.mjs'
import { PROVIDERS } from '../../rgos/server/providers.mjs'

const listeners = new Set()
const writes = []
const at = new Date(Date.now() + 86400000).toISOString()
const postiz = createPostiz({
  vault: { secret: (name) => (name === 'POSTIZ_API_KEY' ? { id: 'k', revision: 1, value: 'simulated' } : undefined) },
  fetcher: async (url, init) => {
    if (init.method !== 'GET') {
      writes.push(init.method)
      return Response.json([{ postId: 'p' + writes.length }])
    }
    return Response.json(
      url.endsWith('/integrations') ? [{ id: 'x1', name: 'Chris', profile: 'chris', identifier: 'x' }] : { posts: [] },
    )
  },
})
const runtime = createRuntime({
  path: ':memory:',
  memoryOptions: { env: {} },
  postiz,
  availability: async () => Object.fromEntries(PROVIDERS.map((id) => [id, { ready: true }])),
  runWithFallback: async ([provider]) => ({
    provider,
    text: JSON.stringify({
      text: 'Two posts are ready for you.',
      postiz: [
        { action: 'schedule', channel: 'x1', at, text: 'First caption' },
        { action: 'draft', channel: 'x1', at, text: 'Second caption' },
      ],
    }),
  }),
  onChange: () => listeners.forEach((fn) => fn()),
})
const server = createApp({
  runtime,
  push: { publicKey: null },
  subscribe: (fn) => (listeners.add(fn), () => listeners.delete(fn)),
  dist: process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url)),
})
let browser
try {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const { threadId } = await runtime.action({ type: 'createBot', name: 'Social', order: ['claude'] })
  browser = await (process.env.RGOS_WEBKIT === '1' ? webkit : chromium).launch({ headless: true })
  const page = await browser.newPage({ viewport: { width: 1100, height: 800 } })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.setDefaultTimeout(6500)
  await page.goto('http://127.0.0.1:' + server.address().port + '/n/' + threadId)
  const field = page.getByRole('textbox', { name: 'Message', exact: true })
  const card = page.getByRole('region', { name: 'Postiz approval' })
  const ask = async () => {
    await field.fill('Schedule my posts')
    await field.press('Enter')
  }
  await ask()
  await expect(card).toContainText('First caption')
  await expect(card).toContainText('X · @chris')
  if (process.env.RGOS_SHOT) await page.screenshot({ path: process.env.RGOS_SHOT })
  await page.setViewportSize({ width: 375, height: 720 })
  const approve = card.getByRole('button', { name: 'Approve all 2', exact: true })
  const box = await approve.boundingBox()
  assert.ok(box.height >= 44 && box.x >= 0 && box.x + box.width <= 375)
  assert.equal(writes.length, 0)
  await approve.click()
  await expect(card).toContainText('Done in Postiz')
  await expect(card.getByRole('button')).toHaveCount(0)
  assert.equal(writes.length, 2)
  await ask()
  await card.last().getByRole('button', { name: 'Dismiss', exact: true }).click()
  await expect(card.last()).toContainText('Dismissed')
  assert.equal(writes.length, 2)
  assert.deepEqual(errors, [])
  console.log('PASS Postiz review, approve once, phone width and dismiss')
} finally {
  await browser?.close()
  server.closeAllConnections()
  server.close()
  runtime.close()
}
