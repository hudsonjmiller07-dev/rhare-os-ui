// Real worker, chat and computer link. The Mac and the model are simulated.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { crc32, deflateSync } from 'node:zlib'
import { chromium, expect, webkit } from '@playwright/test'
import { createApp } from '../../rgos/server/http.mjs'
import { hostComputer } from '../../rgos/server/computer.mjs'
import { createComputerLink } from '../../rgos/server/noca.mjs'
import { createRuntime } from '../../rgos/server/runtime.mjs'
import { PROVIDERS } from '../../rgos/server/providers.mjs'
import { pickChatTool } from './check-ui.mjs'

const chunk = (type, data) => {
  const body = Buffer.concat([Buffer.from(type), data])
  const out = Buffer.alloc(8 + body.length)
  out.writeUInt32BE(data.length)
  body.copy(out, 4)
  out.writeUInt32BE(crc32(body), out.length - 4)
  return out
}
const head = Buffer.from([0, 0, 0, 40, 0, 0, 0, 20, 8, 2, 0, 0, 0])
const image = Buffer.concat([
  Buffer.from('89504e470d0a1a0a', 'hex'),
  chunk('IHDR', head),
  chunk('IDAT', deflateSync(Buffer.alloc(121 * 20))),
  chunk('IEND', Buffer.alloc(0)),
]).toString('base64')

const directory = mkdtempSync(join(tmpdir(), 'rgos-own-computer-'))
const listeners = new Set()
const changed = () => listeners.forEach((fn) => fn())
const link = createComputerLink({ directory, changed, wait: 300, allowScreenshots: true })
const replies = []
const runtime = createRuntime({
  path: ':memory:',
  memoryOptions: { env: {} },
  computerLink: link,
  availability: async () => Object.fromEntries(PROVIDERS.map((id) => [id, { ready: true }])),
  runWithFallback: async ([provider]) => ({ provider, text: JSON.stringify(await replies.shift()) }),
  onChange: changed,
})
const server = createApp({
  runtime,
  computerLink: link,
  push: { publicKey: null },
  computer: hostComputer({ directory: tmpdir() }),
  subscriptions: { status: async () => ({ canLaunch: false, providers: [] }) },
  integrations: { configured: false },
  subscribe(fn) {
    listeners.add(fn)
    return () => listeners.delete(fn)
  },
  dist: process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url)),
})
let browser,
  running = true
const acts = []
async function mac() {
  while (running) {
    const command = await link.next({ ready: true })
    if (!command) continue
    if (command.type === 'act') acts.push(...command.actions)
    link.result({ id: command.id, ok: true, quiet: true, image, width: 40, height: 20, displays: 1 })
  }
}
try {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  const { threadId } = await runtime.action({ type: 'createBot', name: 'Harbor', order: ['claude'] })
  browser = await (process.env.RGOS_WEBKIT === '1' ? webkit : chromium).launch({ headless: true })
  const page = await browser.newPage({ viewport: { width: 1200, height: 800 } })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.setDefaultTimeout(6500)
  const button = (name, root = page) => root.getByRole('button', { name, exact: true })

  await page.goto(origin + '/?connect=computer')
  const setup = page.locator('.own-computer-setup')
  await expect(setup).toContainText('Connect Computer.command')
  await button('Connect a Mac', setup).click()
  const code = await setup.locator('.own-computer-code').innerText()
  assert.match(code, /^[A-Z2-9]{5}-[A-Z2-9]{5}$/)
  assert.ok(link.pair({ code, name: 'Studio Mac' }))
  void mac()
  await expect(setup).toContainText('Studio Mac · Ready')

  // This device reopens the panel it was on, so close it before leaving.
  await page.keyboard.press('Escape')
  await expect(setup).toHaveCount(0)
  await page.goto(origin + '/n/' + threadId)
  await pickChatTool(page, 'Use my computer')
  await expect(page.getByRole('menu')).toHaveCount(0)
  const card = page.getByRole('region', { name: 'Harbor is using your computer' })
  let think
  replies.push(
    { note: 'Opening Mail', actions: [{ do: 'hotkey', keys: ['command', 'space'] }] },
    new Promise((resolve) => (think = resolve)),
  )
  const field = page.getByRole('textbox').last()
  await expect(field).toHaveValue('Use Noka to ')
  await field.fill('Use Noka to email Bea the notes')
  await field.press('Enter')
  // Every picture of the screen and every move needs its own yes.
  const allow = async (question) => {
    await expect(card).toContainText(question)
    await expect(button('Stop', card)).toBeVisible()
    await button('Continue', card).click()
  }
  await allow('Share display 1 with the model once?')
  assert.deepEqual(acts, [])
  await expect(card).toContainText('"keys":["command","space"]')
  await allow('Allow these moves on display 1 once?')
  await allow('Share display 1 with the model once?')
  await expect(button('Continue', card)).toHaveCount(0)
  replies.push({ done: 'Sent the notes to Bea.' })
  think({ confirm: 'Send “Notes” to bea@example.com?' })
  await expect(card).toContainText('Waiting for your OK')
  await expect(card).toContainText('bea@example.com')
  if (process.env.RGOS_SHOT) await page.screenshot({ path: process.env.RGOS_SHOT })
  await page.setViewportSize({ width: 375, height: 720 })
  for (const name of ['Continue', 'Stop']) {
    const box = await button(name, card).boundingBox()
    assert.ok(box.height >= 44 && box.x >= 0 && box.x + box.width <= 375, name)
  }
  await button('Continue', card).click()
  await allow('Share display 1 with the model once?')
  const answer = page.locator('article.theirs .bubble').filter({ hasText: 'Sent the notes to Bea.' })
  await expect(answer).toHaveCount(1)
  await expect(answer).toBeVisible()
  await expect(card).toHaveCount(0)
  assert.deepEqual(acts, [{ do: 'hotkey', keys: ['command', 'space'] }])

  await page.setViewportSize({ width: 1200, height: 800 })
  replies.push(new Promise(() => {}))
  await field.fill('Do it again for me on my computer. Take over my computer')
  await field.press('Enter')
  await button('Stop', card).click()
  await expect(card).toHaveCount(0)
  await expect.poll(() => link.status().busy).toBe(false)
  assert.equal(acts.length, 1)

  await page.goto(origin + '/?connect=computer')
  await button('Disconnect', setup).click()
  await expect(setup).toContainText('Connect a Mac')
  assert.deepEqual(errors, [])
  console.log('PASS connect, take over, approve, stop, phone width and disconnect')
} finally {
  running = false
  link.close()
  await browser?.close()
  server.closeAllConnections()
  server.close()
  runtime.close()
  rmSync(directory, { recursive: true, force: true })
}
