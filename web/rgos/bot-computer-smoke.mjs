// Real worker and UI with a synthetic provider. No outside services.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { chromium, expect, webkit } from '@playwright/test'
import { createApp } from '../../rgos/server/http.mjs'
import { hostComputer } from '../../rgos/server/computer.mjs'
import { createRuntime } from '../../rgos/server/runtime.mjs'
import { PROVIDERS } from '../../rgos/server/providers.mjs'

const listeners = new Set()
let response
const runtime = createRuntime({
  path: ':memory:',
  memoryOptions: { env: {} },
  availability: async () => Object.fromEntries(PROVIDERS.map((id) => [id, { ready: true }])),
  runWithFallback: async ([provider]) => ({ provider, text: await response }),
  onChange: () => listeners.forEach((fn) => fn()),
})
const server = createApp({
  runtime,
  push: { publicKey: null },
  computer: hostComputer({ directory: tmpdir(), provider: 'Hetzner' }),
  subscribe(fn) {
    listeners.add(fn)
    return () => listeners.delete(fn)
  },
  dist: process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url)),
})
let browser
try {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  const { threadId } = await runtime.action({ type: 'createBot', name: 'Harbor', order: ['claude'] })
  const other = await runtime.action({ type: 'createBot', name: 'Boat', order: ['claude'] })
  async function send(text, reply, id = threadId) {
    response = reply
    const task = await runtime.action({ type: 'send', threadId: id, text, requestId: crypto.randomUUID() })
    await expect.poll(() => runtime.taskDetails(task.runId).status, { intervals: [10, 20, 100] }).toBe('done')
  }
  for (let i = 0; i < 41; i++)
    await send('Status ' + i, '### Ready ' + i + '\n\nStill working through the list.')
  await send('How is it going?', '# Status\n\n' + 'The checks passed. '.repeat(63))
  browser = await (process.env.RGOS_WEBKIT === '1' ? webkit : chromium).launch({ headless: true })
  const page = await browser.newPage({ viewport: { width: 1200, height: 800 } })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.setDefaultTimeout(6500)
  await page.goto(origin + '/n/' + threadId)
  const button = (name, root = page) => root.getByRole('button', { name, exact: true })
  const item = (name) => page.getByRole('menuitem', { name, exact: true })
  const menu = page.getByRole('menu')
  const dialog = page.getByRole('dialog')
  const esc = () => page.keyboard.press('Escape')
  await button('Bot computer').click()
  await expect(dialog).toContainText('Hetzner')
  await expect(dialog).toContainText('Harbor runs on this server')
  await expect(dialog).toContainText('Shared by 2 bots')
  await expect(dialog).toContainText('Storage')
  await esc()
  await button('More actions').click()
  await expect(menu.getByRole('menuitem')).toHaveText(['Attach files', 'Point in chat', 'Teach a task'])
  await item('Teach a task').click()
  await expect(dialog).toContainText('Teach a task')
  await esc()
  await button('More actions').click()
  await item('Point in chat').click()
  await dialog.getByRole('searchbox').fill('Status 40')
  await dialog.locator('.point-row button').first().click()
  await expect(page.getByRole('group', { name: 'Reply reference' })).toContainText('Status 40')
  await expect(page.locator('.is-page')).toHaveCount(0)
  const row = page.locator('article.theirs').last()
  const bubble = row.locator('.bubble')
  const controls = row.locator('.message-controls')
  await page.mouse.move(1, 1)
  await expect(controls).toHaveCSS('opacity', '0')
  await bubble.hover()
  await expect(controls).toHaveCSS('opacity', '1')
  await expect(controls.locator('button')).toHaveCount(3)
  await button('More message options', row).click()
  await expect(menu.getByRole('menuitem')).toHaveText(['Copy', 'Read Aloud'])
  await esc()
  for (const which of ['left', 'right']) {
    await bubble.click({ button: which })
    await expect(menu.getByRole('menuitem')).toHaveText([
      '👍',
      '👎',
      '❤️',
      '😂',
      '🎉',
      '',
      'Reply',
      'Copy',
      'Read Aloud',
    ])
    if (which === 'left') await esc()
    else await item('React 👍').click()
  }
  await expect(row.locator('.rx-strip')).toContainText('👍')
  const stream = page.locator('.stream')
  const first = page.locator('article').first()
  const anchor = await first.innerText()
  await stream.evaluate((e) => {
    e.scrollTop = 360
  })
  await expect(button('Jump to latest')).toBeVisible()
  const top = await stream.evaluate((e) => e.scrollTop)
  await send(
    'Write a content script',
    'Here is the complete video script. Start by filming at sunrise on the eastern pier.',
  )
  await expect(button('New messages')).toBeVisible()
  await expect(page.locator('.is-page')).toHaveCount(1)
  assert.equal(await first.innerText(), anchor)
  assert.equal(await stream.evaluate((e) => e.scrollTop), top)
  await button('New messages').click()
  await send('How are things going?', 'a'.repeat(4100))
  await expect(page.locator('.is-page')).toHaveCount(2)
  await send('Status update', 'Ready for review', other.threadId)
  const avatar = page.locator('.chat-link[aria-label="Boat"]')
  await expect(avatar.locator('.dot')).toHaveCSS('background-color', 'rgb(39, 199, 111)')
  await expect(avatar.locator('.avatar')).toHaveCSS('border-radius', '50%')
  assert.ok((await avatar.locator('.avatar').boundingBox()).width <= 32)
  await avatar.click()
  await expect(avatar.locator('.dot')).toHaveCount(0)
  assert.deepEqual(errors, [])
  console.log('PASS shared server, composer, clicks, messages, reading position, avatars and unread')
} finally {
  await browser?.close()
  server.closeAllConnections()
  server.close()
  runtime.close()
}
