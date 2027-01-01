// Real private host, SSE and SQLite. Every provider response is synthetic.
// An approval may create a draft through the fixture proxy, never send email.
import { chromium, expect, webkit } from '@playwright/test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { createApp } from '../../rgos/server/http.mjs'
import { createIntegrations } from '../../rgos/server/integrations.mjs'
import { accountPage, accountsUrl } from '../../rgos/server/composio.fixture.mjs'
import { createRuntime } from '../../rgos/server/runtime.mjs'
import { PROVIDERS } from '../../rgos/server/providers.mjs'

const changes = new Set(),
  calls = [],
  writes = [],
  faults = []
const mailbox = 'editor@example.org'
const answer = 'Hi Jamie,\n\nThe preview is ready for your notes.\n\nThanks,\nAvery'
const text = answer.replace('preview', 'first cut')
const gate = Promise.withResolvers()
let address = mailbox,
  multiple = false,
  lost = false
const service = createIntegrations({
  env: { COMPOSIO_API_KEY: 'demo', RGOS_COMPOSIO_USER_ID: 'owner' },
  fetch: async (url, init) => {
    const body = init.body && JSON.parse(init.body)
    calls.push({ url, body })
    if (url.startsWith(accountsUrl))
      return Response.json(accountPage(url, init, 'owner', 'gmail', 'ca_owner', multiple))
    if (url.endsWith('/session')) {
      if (!body.proxy_execute.enable) return Response.json({ session_id: 'trs_list' })
      return Response.json({
        session_id: 'trs_draft',
        config: { user_id: 'owner', connected_accounts: { gmail: ['ca_owner'] } },
      })
    }
    if (url.endsWith('/toolkits?toolkits=gmail'))
      return Response.json({
        items: [
          {
            slug: 'gmail',
            name: 'Gmail',
            connected_account: { status: 'ACTIVE', id: 'ca_owner', user_id: 'owner' },
          },
        ],
      })
    if (url.endsWith('/trs_draft/proxy_execute') && body.method === 'GET')
      return Response.json({ status: 200, result_type: 'completed', data: { emailAddress: address } })
    if (
      url.endsWith('/trs_draft/proxy_execute') &&
      body.method === 'POST' &&
      body.endpoint === 'https://gmail.googleapis.com/gmail/v1/users/me/drafts'
    ) {
      writes.push(body.body.message.raw)
      if (lost) throw Error('private fixture error')
      await gate.promise
      return Response.json({ status: 200, result_type: 'completed', data: { id: 'test-opaque-id' } })
    }
    faults.push(url)
    throw Error('unexpected upstream request')
  },
})
const integrations = { configured: false, mailbox: service.mailbox }
const runtime = createRuntime({
  path: ':memory:',
  memoryOptions: { env: {} },
  availability: async () => Object.fromEntries(PROVIDERS.map((p) => [p, { ready: true }])),
  onChange: () => changes.forEach((fn) => fn()),
  runWithFallback: async ([provider]) => ({ provider, text: answer }),
})
const server = createApp({
  runtime,
  integrations,
  push: { publicKey: null },
  subscribe(fn) {
    changes.add(fn)
    return () => changes.delete(fn)
  },
  dist: process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url)),
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
const useWebKit = !!process.env.RGOS_WEBKIT
let browser
try {
  const { threadId } = await runtime.action({ type: 'createBot', name: 'Avery', order: ['claude'] })
  const send = async () => {
    const { runId } = await runtime.action({
      type: 'send',
      threadId,
      requestId: crypto.randomUUID(),
      text: 'Prepare a quick update.',
    })
    await expect.poll(() => runtime.taskDetails(runId).status).toBe('done')
  }
  await send()
  browser = useWebKit
    ? await webkit.launch({ headless: true })
    : await chromium.launch({ headless: true })
  const page = await browser.newPage({
    viewport: { width: 1230, height: 810 },
    serviceWorkers: 'block',
    hasTouch: true,
  })
  page.setDefaultTimeout(6500)
  page.on('pageerror', (e) => faults.push(e.message))
  await page.context().route('**/*', (r) => {
    const url = new URL(r.request().url())
    if (url.origin === origin || ['blob:', 'data:'].includes(url.protocol)) return r.continue()
    faults.push(url.origin)
    return r.abort()
  })
  const button = (name, root = page) => root.getByRole('button', { name, exact: true })
  const dialog = page.getByRole('dialog')
  const field = (name) => dialog.getByRole('textbox', { name, exact: true })
  const composer = page.getByRole('textbox', { name: 'Message', exact: true })
  const open = async () => {
    const last = page.getByRole('article').last()
    await button('Message actions', last).press('Enter')
    await page.getByRole('menuitem', { name: 'Create Gmail draft', exact: true }).click()
    await expect(dialog).toBeVisible()
  }
  const capture = async (name) => {
    await expect
      .poll(() =>
        dialog.evaluate((d) =>
          [d, ...d.querySelectorAll('.rp-body,.gmail-paper,.gmail-draft,.gmail-actions')].every(
            (el) => el.scrollWidth <= el.clientWidth + 1,
          ),
        ),
      )
      .toBe(true)
    if (process.env.RGOS_SCREENSHOTS)
      await page.screenshot({
        path: process.env.RGOS_SCREENSHOTS + '/gmail-' + name + '.png',
        animations: 'disabled',
      })
  }
  const review = async () => {
    await button('Review draft', dialog).click()
    await expect(dialog).toContainText(mailbox)
    await expect(button('Save Gmail draft', dialog)).toBeEnabled()
  }
  await page.goto(origin + '/n/' + threadId)
  await composer.fill('Another idea for later')
  await open()
  await expect(dialog).toContainText('Connect Gmail through Composio')
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  integrations.configured = true
  await open()
  await expect(field('Draft text')).toHaveValue(answer)
  await expect(button('Review draft', dialog)).toBeDisabled()
  const marked = '**Subject:** Studio notes\n\n## Update\n- **Preview** ready'
  await field('Draft text').fill(marked)
  await button('Use subject line', dialog).click()
  await expect(field('Subject')).toHaveValue('Studio notes')
  await expect(field('Draft text')).toHaveValue('## Update\n- **Preview** ready')
  await button('Undo last change', dialog).click()
  await expect(field('Subject')).toHaveValue('')
  await expect(field('Draft text')).toHaveValue(marked)
  await button('Use subject line', dialog).click()
  await button('Simplify formatting', dialog).click()
  await expect(field('Draft text')).toHaveValue('Update\n• Preview ready')
  await expect(field('Subject')).toHaveValue('Studio notes')
  await field('Draft text').fill(answer)
  await expect(button('Undo last change', dialog)).toHaveCount(0)
  await field('Draft text').fill(marked)
  await expect(button('Use subject line', dialog)).toHaveCount(0)
  await field('Draft text').fill(answer)
  await field('Subject').fill('First cut ready')
  assert.equal(calls.length, 0)
  await review()
  await expect(dialog).toContainText('No recipient')
  multiple = true
  const checked = calls.length
  await button('Save Gmail draft', dialog).click()
  await expect(dialog.getByRole('alert')).toContainText('one active private connection')
  await expect(field('Draft text')).toHaveValue(answer)
  assert.equal(
    calls.slice(checked).some((call) => call.url.endsWith('/proxy_execute')),
    false,
  )
  assert.equal(writes.length, 0)
  multiple = false
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await open()
  await page.setViewportSize({ width: 320, height: 600 })
  await field('Subject').fill('Video update')
  await field('To (optional)').fill('person@local')
  await button('Review draft', dialog).click()
  const alert = dialog.getByRole('alert')
  await expect(alert).toContainText('Enter one email')
  await expect(alert).toBeFocused()
  await expect(alert).toBeInViewport()
  await expect(button('Manage connections', dialog)).toHaveCount(0)
  assert.equal(writes.length, 0)
  await page.setViewportSize({ width: 1230, height: 810 })
  await field('To (optional)').fill('jamie@example.org')
  await field('Draft text').fill('<img src=x onerror=alert(1)>')
  await review()
  await expect(dialog).toContainText('<img src=x onerror=alert(1)>')
  await expect(dialog.locator('.gmail-paper img')).toHaveCount(0)
  await button('Edit', dialog).click()
  await field('Draft text').fill(text)
  await capture('edit')
  await review()
  await expect(dialog.locator('.gmail-paper p')).toHaveText(text)
  await capture('review')
  await page.setViewportSize({ width: 667, height: 320 })
  await button('Edit', dialog).click()
  const long = 'The last scenes are ready.\n'.repeat(300)
  await field('Draft text').fill(long)
  await review()
  await expect(dialog.getByText(/Review expires in 3 minutes/)).toBeInViewport()
  await button('Save Gmail draft', dialog).scrollIntoViewIfNeeded()
  await expect(dialog.locator('bdi').filter({ hasText: mailbox })).toBeInViewport()
  address = 'different@example.org'
  await button('Save Gmail draft', dialog).click()
  await expect(dialog).toContainText('account changed')
  await expect(alert).toBeFocused()
  await expect(alert).toBeInViewport()
  await expect(field('Draft text')).toHaveValue(long)
  await field('Draft text').fill(text)
  address = mailbox
  assert.equal(writes.length, 0)
  assert.ok(!JSON.stringify(calls).includes('first cut'))
  await page.setViewportSize({ width: 345, height: 720 })
  await review()
  await capture('phone')
  await button('Save Gmail draft', dialog).evaluate((el) => {
    el.click()
    el.click()
  })
  await expect.poll(() => writes.length).toBe(1)
  const raw = Buffer.from(writes[0], 'base64url').toString()
  assert.ok(raw.startsWith('To: jamie@example.org\r\nSubject: '))
  assert.equal(Buffer.from(raw.split('\r\n\r\n')[1], 'base64').toString().replaceAll('\r\n', '\n'), text)
  gate.resolve()
  await expect(dialog).toContainText('Draft saved to Gmail')
  await button('Done', dialog).click()
  await expect(composer).toHaveValue('Another idea for later')
  await page.reload()
  await button('Gmail draft saved').click()
  await expect(dialog).toContainText('Draft saved to Gmail')
  await button('Done', dialog).click()
  assert.equal(writes.length, 1)
  lost = true
  await send()
  await expect(page.getByRole('article')).toHaveCount(4)
  await open()
  await field('Subject').fill('Another update')
  await review()
  await button('Save Gmail draft', dialog).click()
  await expect(dialog).toContainText('Check Gmail before continuing')
  const refreshed = page.waitForResponse(
    (res) => res.url().endsWith('/api/gmail-draft') && res.request().postDataJSON().action === 'status',
  )
  await button('Check local receipt', dialog).click()
  assert.equal((await refreshed).status(), 200)
  await expect(dialog).toContainText('Check Gmail before continuing')
  await expect(button('Save Gmail draft', dialog)).toHaveCount(0)
  await page.reload()
  await button('Check Gmail draft').click()
  await expect(dialog).toContainText('Check Gmail before continuing')
  assert.equal(writes.length, 2)
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  lost = false
  await send()
  await expect(page.getByRole('article')).toHaveCount(6)
  await open()
  await field('Subject').fill('My own notes')
  await review()
  const messageId = (await runtime.snapshot()).messages.at(-1).id
  const phone = { key: 'other-device', valid: () => true }
  const other = await runtime.gmailDraft(
    { messageId, action: 'prepare', subject: 'Another version', body: 'Alternate', to: '' },
    phone,
    integrations,
  )
  await runtime.gmailDraft(
    { messageId, action: 'approve', token: other.token, approved: true },
    phone,
    integrations,
  )
  await expect(dialog).toContainText('approved on another device')
  await dialog.getByText('Keep a copy of your edits').click()
  await expect(field('Your local edits')).toHaveValue(/My own notes/)
  await expect(button('Save Gmail draft', dialog)).toHaveCount(0)
  assert.equal(writes.length, 3)
  assert.deepEqual(faults, [])
  console.log(
    'PASS Gmail draft via simulated Composio · setup, preview, cancel, edit, account change, exact approved copy, duplicate clicks, receipts after reload, uncertain write and mobile · ' +
      (useWebKit ? 'WebKit' : 'Chrome'),
  )
} finally {
  gate.resolve()
  await browser?.close()
  server.closeAllConnections()
  server.close()
  runtime.close()
}
