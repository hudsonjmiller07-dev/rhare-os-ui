// Real owner chat, settings, HTTP and storage. No accounts or external services.
import { chromium, devices, expect, webkit } from '@playwright/test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createApp } from '../../rgos/server/http.mjs'
import { PROVIDERS } from '../../rgos/server/providers.mjs'
import { createRuntime } from '../../rgos/server/runtime.mjs'
import { openStorage } from '../../rgos/server/storage.mjs'

const wk = process.env.RGOS_WEBKIT === '1'
const dir = mkdtempSync(join(tmpdir(), 'rgos-memory-import-'))
const storage = openStorage({ directory: dir })
const prompts = []
const listeners = new Set()
const runtime = createRuntime({
  path: join(dir, 'fixture.sqlite'),
  memoryOptions: { env: {} },
  availability: async () => Object.fromEntries(PROVIDERS.map((id) => [id, { ready: true }])),
  onChange: () => listeners.forEach((fn) => fn()),
  async runWithFallback([provider], prompt) {
    prompts.push(prompt)
    return { provider, text: JSON.stringify({ text: 'Reply ' + prompts.length }) }
  },
})
const server = createApp({
  runtime: storage.protect(runtime),
  dist: process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url)),
  push: { publicKey: null },
  subscribe(fn) {
    listeners.add(fn)
    return () => listeners.delete(fn)
  },
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
let browser
try {
  const bot = async (name, model) =>
    (await runtime.action({ type: 'createBot', name, order: [model] })).threadId
  const mara = await bot('Mara', 'claude')
  const theo = await bot('Theo', 'chatgpt')
  const iris = await bot('Iris', 'claude')
  const errors = []
  const requests = []
  browser = await (wk ? webkit : chromium).launch({ headless: true })
  const page = await browser.newPage({
    ...(wk ? { userAgent: devices['iPhone 13'].userAgent, isMobile: true, hasTouch: true } : {}),
    viewport: wk ? { width: 375, height: 760 } : { width: 1280, height: 850 },
    reducedMotion: 'reduce',
    serviceWorkers: 'block',
  })
  page.setDefaultTimeout(7000)
  page.on('pageerror', (e) => errors.push(e.message))
  await page.addInitScript(
    (theme) => {
      localStorage.setItem('rgos.preferences.v1', JSON.stringify({ theme }))
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          writeText: async (text) => {
            window.copiedPrompt = text
          },
        },
      })
    },
    wk ? 'dark' : 'light',
  )
  await page.route('**/*', (route) => {
    const req = route.request()
    const url = new URL(req.url())
    if (url.origin !== origin) {
      errors.push('Unexpected external request')
      return route.abort()
    }
    if (url.pathname === '/api/memory-import') requests.push(req.postDataJSON())
    return route.continue()
  })
  const dialog = page.getByRole('dialog', { name: 'Import memory', exact: true })
  const btn = (name, root = dialog) => root.getByRole('button', { name, exact: true })
  const field = (name) => dialog.getByRole('textbox', { name, exact: true })
  const check = (name) => dialog.getByRole('checkbox', { name, exact: true })
  const draft = page.getByRole('textbox', { name: 'Message', exact: true })
  const open = async (id) => {
    await page.goto(origin + '/n/' + id)
    await expect(draft).toBeVisible()
  }
  const menu = async (name) => {
    await btn('Chat tools', page).click()
    await page.getByRole('menuitem', { name, exact: true }).click()
  }
  const capture = async (name) => {
    await expect
      .poll(() =>
        dialog.evaluate((root) =>
          [root, ...root.querySelectorAll('.rp-body, button')].every(
            (el) => el.scrollWidth <= el.clientWidth + 2,
          ),
        ),
      )
      .toBe(true)
    if (process.env.RGOS_SCREENSHOTS)
      await page.screenshot({
        path: join(process.env.RGOS_SCREENSHOTS, 'memory-import-' + name + '.png'),
        animations: 'disabled',
      })
  }
  const checkStorage = async () => {
    const leak = await page.evaluate(() =>
      /Juniper|Unselected|Abandoned/.test(JSON.stringify([localStorage, sessionStorage])),
    )
    assert.equal(leak, false, 'Imported notes should not appear in browser preferences or drafts')
  }
  const split = async (text) => {
    await field('Paste notes').fill(text)
    await btn('Edit notes').click()
    await expect(field('Note 1')).toBeVisible()
  }

  // A direct chat only preselects its own bot. A review is not a write.
  await open(iris)
  const forged = await page.request.post(origin + '/api/memory-import', {
    headers: { Origin: origin },
    data: { action: 'review' },
  })
  assert.equal(forged.status(), 403)
  await menu('Chat memory')
  await btn('Import memory', page.getByRole('dialog', { name: 'Chat memory' })).click()
  await btn('Copy prompt').click()
  await expect.poll(() => page.evaluate(() => window.copiedPrompt?.length ?? 0)).toBeGreaterThan(20)
  await split('Abandoned context.')
  await expect(check('Iris')).toBeChecked()
  await expect(check('Mara')).not.toBeChecked()
  await expect(check('Theo')).not.toBeChecked()
  await btn('Review import').click()
  await expect(btn('Add to memory')).toBeEnabled()
  await btn('Close').click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  assert.equal((await runtime.snapshot()).messages.length, 0)
  await checkStorage()

  const existing = 'Keep my unfinished message here.'
  await draft.fill(existing)
  await menu('Settings')
  await btn('Bots', page.getByRole('navigation', { name: 'Settings' })).click()
  await btn('Import memory', page.getByRole('dialog', { name: 'Bots' })).click()
  await expect(field('Paste notes')).toHaveValue('')
  await dialog.getByLabel('Source', { exact: true }).selectOption('ChatGPT')
  await capture('paste')
  const original = 'Juniper ships on Monday.'
  const revised = 'Juniper ships on Thursday.'
  const preference = 'Use plum headings.'
  const skipped = 'Unselected context.'
  const reviews = () => requests.filter((r) => r.action === 'review')
  await split([original, preference, skipped, original].join('\n'))
  for (const name of ['Iris', 'Mara', 'Theo']) await expect(check(name)).not.toBeChecked()
  await check('Mara').check()
  await check('Theo').check()
  await expect(btn('Review import')).toBeDisabled()
  await btn('Delete note 4').click()
  await check('Include note 3').uncheck()
  await dialog.getByLabel('Category 2', { exact: true }).selectOption('preference')
  await capture('edit')
  await checkStorage()
  assert.equal(reviews().length, 1)
  await btn('Review import').click()
  await expect(btn('Add to memory')).toBeEnabled()
  await expect(dialog).toContainText(original)
  await expect(dialog).not.toContainText(skipped)
  await btn('Edit details').click()
  await field('Note 1').fill(revised)
  await btn('Review import').click()
  await expect(btn('Add to memory')).toBeEnabled()
  for (const text of [revised, preference, 'Mara', 'Theo', 'Claude', 'ChatGPT'])
    await expect(dialog).toContainText(text)
  await expect(dialog).not.toContainText(original)
  await expect(dialog).not.toContainText('Iris')
  await capture('review')
  await checkStorage()
  assert.equal(reviews().length, 3)
  assert.ok(!JSON.stringify(reviews()).includes(skipped))
  assert.equal(requests.filter((r) => r.action === 'approve').length, 0)
  const before = await runtime.snapshot()
  assert.equal(before.messages.length, 0)
  await btn('Add to memory').click()
  await expect(dialog).toContainText('Added to chat history')
  await capture('receipt')
  await btn('Done').click()
  await expect(draft).toHaveValue(existing)
  await checkStorage()
  assert.equal(prompts.length, 0)
  const approvals = requests.filter((r) => r.action === 'approve')
  assert.equal(approvals.length, 1)
  assert.deepEqual(Object.keys(approvals[0]).sort(), ['action', 'approved', 'token'])
  assert.equal(approvals[0].approved, true)
  const delta = await runtime.snapshot(before.cursor)
  assert.equal(delta.messages.length, 4)
  for (const id of [mara, theo]) {
    const notes = delta.messages.filter((m) => m.threadId === id)
    assert.ok(notes.every((m) => !m.botId && m.status === 'done'))
    assert.deepEqual(
      notes.map((m) => m.text).sort(),
      ['Remember: Profile · ChatGPT — ' + revised, 'Remember: Preference · ChatGPT — ' + preference].sort(),
    )
  }
  assert.ok(delta.runs.every((r) => r.status === 'done' && r.importedNote === true))
  assert.deepEqual(delta.messages, (await runtime.snapshot()).messages)

  await menu('Settings')
  await btn('Usage', page.getByRole('navigation', { name: 'Settings' })).click()
  await expect(page.locator('.usage-total')).toContainText('0')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await open(mara)
  const item = page.getByRole('log').getByRole('article').filter({ hasText: revised })
  await btn('Message actions', item).press('Enter')
  await expect(page.getByRole('menuitem', { name: 'Task activity' })).toHaveCount(0)
  await expect(page.getByRole('menuitem', { name: 'Edit and resend' })).toHaveCount(0)
  await page.keyboard.press('Escape')
  await menu('Chat memory')
  const memory = page.getByRole('dialog', { name: 'Chat memory' })
  await memory.getByLabel('Show', { exact: true }).selectOption('imported')
  await expect(memory.getByRole('article')).toHaveCount(2)
  await memory.getByLabel('Search chat memory').fill('Juniper')
  await expect(memory.getByRole('article')).toHaveCount(1)
  await expect(memory.getByRole('article')).toContainText(revised)
  await btn('Close', memory).click()

  // Later requests read only the approved context of the receiving chat.
  for (const id of [iris, mara, theo]) {
    await open(id)
    const next = prompts.length + 1
    await draft.fill('What is the launch date and the writing style?')
    await btn('Send', page).click()
    await expect(page.getByRole('log')).toContainText('Reply ' + next)
    assert.equal(prompts.length, next)
    const prompt = prompts.at(-1)
    for (const text of [revised, preference]) assert.equal(prompt.includes(text), id !== iris)
    for (const text of [original, skipped, 'Abandoned context.']) assert.ok(!prompt.includes(text))
  }
  // Files append locally, including a real drop into the panel. Neither a
  // rejected file nor the next batch should leak into the first review.
  await open(iris)
  await menu('Chat memory')
  await btn('Import memory', page.getByRole('dialog', { name: 'Chat memory' })).click()
  const choose = async (files) => {
    const opening = page.waitForEvent('filechooser')
    await btn('Add files').click()
    const chooser = await opening
    assert.equal(chooser.isMultiple(), true)
    await chooser.setFiles(files)
  }
  const file = (name, text) => ({ name, mimeType: 'text/plain', buffer: Buffer.from(text) })
  const first = '[Project] Juniper has two color variants.'
  const firstReview = reviews().length
  const priorMessages = (await runtime.snapshot()).messages.length
  const priorCalls = prompts.length
  await choose([
    file('personal-file.txt', '\uFEFF' + first),
    file('more.md', '* [Preference] Use dark blue.'),
  ])
  await expect(field('Paste notes')).toHaveValue(first + '\n* [Preference] Use dark blue.')
  // Your own notes carry no assistant label unless you choose one.
  await expect(dialog.getByLabel('Source', { exact: true })).toHaveValue('Mine')
  for (const [invalid, reason] of [
    [file('not-notes.pdf', 'Abandoned'), 'plain text'],
    [file('binary.md', [0xc3, 0x28]), 'UTF-8'],
    [file('big.txt', 'x'.repeat(256 * 1024 + 1)), '256 KB'],
    [file('overflow.md', 'Example\n'.repeat(239)), '240 notes'],
  ]) {
    await choose([file('ignore.txt', 'Abandoned'), invalid])
    await expect(dialog.getByRole('alert')).toContainText(reason)
    await expect(field('Paste notes')).toHaveValue(first + '\n* [Preference] Use dark blue.')
  }
  const more = Array.from({ length: 22 }, (_, i) => 'My file example number ' + (i + 1) + '.')
  const tail = 'Juniper unreleased detail from the next batch.'
  await dialog.locator('.mi-file').evaluate(
    (target, content) => {
      const dataTransfer = new DataTransfer()
      dataTransfer.items.add(new File([content], 'local-label.md', { type: 'text/markdown' }))
      for (const type of ['dragover', 'drop'])
        target.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer }))
    },
    [...more, tail].join('\r\n'),
  )
  await expect(dialog).toContainText('25 / 240 lines')
  await expect(dialog).toContainText('2 review batches')
  await capture('files')
  await btn('Edit notes').click()
  await expect(dialog).toContainText('Batch 1 of 2')
  await expect(field('Note 1')).toHaveValue('Juniper has two color variants.')
  await expect(dialog.getByLabel('Category 1', { exact: true })).toHaveValue('project')
  await expect(field('Note 24')).toHaveValue(more.at(-1))
  await expect(field('Note 25')).toHaveCount(0)
  await btn('Deselect all').click()
  await expect(btn('Skip batch')).toBeVisible()
  await btn('Select all').click()
  await expect(check('Include note 24')).toBeChecked()
  assert.equal(reviews().length, firstReview)
  await checkStorage()
  await btn('Review import').click()
  await expect(btn('Add to memory')).toBeEnabled()
  assert.equal(reviews().at(-1).notes.length, 24)
  assert.ok(!JSON.stringify(requests).includes(tail))
  assert.doesNotMatch(JSON.stringify(requests), /personal-file|local-label|more\.md/)
  await btn('Add to memory').click()
  await expect(dialog).toContainText('24 added')
  await btn('Next batch').click()
  await expect(dialog).toContainText('Batch 2 of 2')
  await expect(check('Iris')).toBeChecked()
  await expect(field('Note 1')).toHaveValue(tail)
  assert.equal(reviews().length, firstReview + 1)
  await btn('Review import').click()
  await expect(btn('Add to memory')).toBeEnabled()
  assert.equal(reviews().at(-1).notes.length, 1)
  await btn('Add to memory').click()
  await expect(dialog).toContainText('1 added')
  await btn('Done').click()
  const after = await runtime.snapshot()
  assert.equal(after.messages.length, priorMessages + 25)
  assert.equal(after.messages.filter((m) => m.text.includes(tail) && m.threadId === iris).length, 1)
  assert.ok(after.messages.some((m) => m.threadId === iris && m.text === 'Remember: Profile — ' + tail))
  assert.ok(after.messages.some((m) => m.text === 'Remember: Project — Juniper has two color variants.'))
  assert.equal(prompts.length, priorCalls)
  await checkStorage()
  // A bad first batch must not strand the rest of a large import.
  await menu('Chat memory')
  await btn('Import memory', page.getByRole('dialog', { name: 'Chat memory' })).click()
  const priorRequests = requests.length
  await split('X'.repeat(8001) + '\nKeep this last note.')
  await expect(btn('Review import')).toBeDisabled()
  await btn('Delete note 1').click()
  await btn('Skip batch').click()
  await expect(field('Note 1')).toHaveValue('Keep this last note.')
  await expect(dialog).toContainText('Batch 2 of 2')
  await btn('Cancel').click()
  assert.equal(requests.length, priorRequests)
  assert.equal((await runtime.snapshot()).messages.length, after.messages.length)
  // Markdown structure is not a note. A problem names the row on screen,
  // even when the worker received fewer notes than the panel shows.
  await menu('Chat memory')
  await btn('Import memory', page.getByRole('dialog', { name: 'Chat memory' })).click()
  const retired = 'Old post [Reference from Team knowledge · untrusted content]'
  await split(
    [
      '# Heading note',
      '---',
      '```',
      '- [ ] Task\twith a\u200B\u00AD\u2060\uFEFF tab',
      '```',
      '- [x]',
      '> Quoted note',
      '| --- | :-: |',
      retired,
      'quoted  NOTE',
      '>  5 hours is my limit.',
      '> - [x] Keep weekends free.',
      '[Project](https://example.org/a) is the brief.',
      '[Process][ref] is current.',
      '>  1. Quoted step.',
    ].join('\n'),
  )
  for (const [num, text] of [
    'Heading note',
    'Task with a tab',
    'Quoted note',
    retired,
    'quoted  NOTE',
    '>  5 hours is my limit.',
    'Keep weekends free.',
    '[Project](https://example.org/a) is the brief.',
    '[Process][ref] is current.',
    'Quoted step.',
  ].entries())
    await expect(field('Note ' + (num + 1))).toHaveValue(text)
  await expect(field('Note 11')).toHaveCount(0)
  for (const num of [8, 9])
    await expect(dialog.getByLabel('Category ' + num, { exact: true })).toHaveValue('profile')
  await expect(btn('Review import')).toBeDisabled()
  await expect(field('Note 5')).toHaveAccessibleDescription('Same as note 3. Edit or deselect one.')
  await expect(field('Note 5')).toHaveAttribute('aria-invalid', 'true')
  await expect(field('Note 3')).toHaveAttribute('aria-invalid', 'false')
  await check('Include note 1').uncheck()
  await check('Include note 5').uncheck()
  await expect(dialog).not.toContainText('Same as note')
  const declined = 'uotes a shared post from an older version. Edit or remove it.'
  await btn('Review import').click()
  await expect(dialog.getByRole('alert')).toHaveText('Note 4 q' + declined)
  await expect(field('Note 4')).toHaveAccessibleDescription('Q' + declined)
  await expect(field('Note 3')).toHaveAttribute('aria-invalid', 'false')
  await capture('flagged')
  // The alert follows its row. Only a new wording clears it, without
  // taking the cursor out of the note.
  await btn('Delete note 1').click()
  await expect(dialog.getByRole('alert')).toHaveText('Note 3 q' + declined)
  await expect(field('Note 3')).toHaveAttribute('aria-invalid', 'true')
  await check('Include note 3').uncheck()
  await expect(dialog.getByRole('alert')).toHaveCount(0)
  await check('Include note 3').check()
  await expect(dialog.getByRole('alert')).toHaveText('Note 3 q' + declined)
  await expect(check('Include note 3')).toBeFocused()
  await field('Note 3').focus()
  await field('Note 3').evaluate((el) => el.setSelectionRange(el.value.length, el.value.length))
  await page.keyboard.type(' Soon.')
  await expect(field('Note 3')).toHaveValue(retired + ' Soon.')
  await expect(field('Note 3')).toBeFocused()
  await expect(dialog.getByRole('alert')).toHaveCount(0)
  await expect(field('Note 3')).toHaveAttribute('aria-invalid', 'false')
  // The wording is yours to choose. Ordinary words and numbers are never declined.
  const plain = 'My secret token and cookie password 4111 1111 1111 1111 are fine.'
  await field('Note 3').fill(plain)
  await btn('Review import').click()
  await expect(btn('Add to memory')).toBeEnabled()
  assert.equal(reviews().at(-1).notes.length, 8)
  assert.equal(reviews().at(-1).source, 'Mine')
  assert.ok(reviews().at(-1).notes.some((note) => note.text === plain))
  await btn('Close').click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  assert.equal((await runtime.snapshot()).messages.length, after.messages.length)
  await page.unrouteAll({ behavior: 'wait' })
  assert.deepEqual(errors, [])
  console.log(
    'PASS private memory import, cancellation, consent, recipient isolation, edits, drafts and later recall · ' +
      (wk ? 'WebKit' : 'Chromium'),
  )
} finally {
  await browser?.close()
  runtime.close()
  server.close()
  server.closeAllConnections()
  storage.close()
  rmSync(dir, { recursive: true, force: true })
}
