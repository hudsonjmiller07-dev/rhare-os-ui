// In-memory transcript and one deterministic offline model reply. No provider,
// desktop account, microphone, notifications or real clipboard is used.
import { chromium, expect, webkit } from '@playwright/test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import process from 'node:process'
import { createApp } from '../../rgos/server/http.mjs'
import { createRuntime } from '../../rgos/server/runtime.mjs'
import { PROVIDERS } from '../../rgos/server/providers.mjs'

let calls = 0
const prompts = []
const listeners = new Set()
const runtime = createRuntime({
  path: ':memory:',
  memoryOptions: { env: {} },
  availability: async () =>
    Object.fromEntries(PROVIDERS.map((id) => [id, { ready: true, reason: 'Fixture' }])),
  runWithFallback: async ([provider], prompt) => {
    prompts.push(prompt)
    calls++
    return { provider, text: JSON.stringify({ text: 'I checked the labels.', reaction: '👀' }) }
  },
  onChange() {
    for (const callback of listeners) callback()
  },
})
const server = createApp({
  runtime,
  subscribe(listener) {
    listeners.add(listener)
    return () => listeners.delete(listener)
  },
  push: { publicKey: null },
  dist: process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url)),
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
const wk = process.env.RGOS_WEBKIT === '1'
const button = (root, name) => root.getByRole('button', { name, exact: true })
const errors = []
let browser
try {
  const first = await runtime.action({ type: 'createBot', name: 'Parker', order: ['claude'] })
  const second = await runtime.action({ type: 'createBot', name: 'Olive', order: ['claude'] })
  await runtime.action({
    type: 'send',
    requestId: randomUUID(),
    threadId: first.threadId,
    text: 'Check the labels.',
  })
  await expect.poll(async () => (await runtime.snapshot()).runs[0]?.status).toBe('done')
  browser = await (wk ? webkit.launch() : chromium.launch({ headless: true }))
  async function view(bot, width) {
    const page = await browser.newPage({
      viewport: { width, height: width < 400 ? 670 : 840 },
      serviceWorkers: 'block',
      reducedMotion: 'reduce',
    })
    page.on('pageerror', (e) => errors.push(e.message))
    await page.route('**/*', (route) =>
      new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
    )
    await page.goto(origin + '/n/' + bot.threadId)
    await page.getByRole('textbox', { name: 'Message', exact: true }).waitFor()
    return page
  }
  const wide = await view(first, 1380)
  const phone = await view(second, 320)
  const box = (page, label) => page.getByRole('textbox', { name: label, exact: true })
  const btn = (page, label) => button(page, label).click()
  const more = async (page) => {
    await btn(page, 'Chat tools')
    await page.getByRole('menuitem', { name: 'Skills', exact: true }).click()
  }
  const capture = async (page, name) => {
    const bad = await page.evaluate(() =>
      [...document.querySelectorAll('html,[role=dialog],.rp-body,.composer,.rg-skill-hint')]
        .filter((node) => node.scrollWidth > node.clientWidth + 2)
        .map((node) => node.className),
    )
    assert.deepEqual(bad, [], name)
    if (process.env.RGOS_SCREENSHOTS)
      await page.screenshot({
        animations: 'disabled',
        path: join(process.env.RGOS_SCREENSHOTS, name + (wk ? '-wk' : '') + '.png'),
      })
  }
  const close = async (page) => {
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)
  }
  const title = 'Podcast launch'
  const instructions = 'Review the episode title, artwork, release date and credits.'
  const draft = 'Check tomorrow’s episode.'
  await box(wide, 'Message').fill(draft)
  await more(wide)
  await btn(wide, 'Create skill')
  await box(wide, 'Skill name').fill(title)
  await box(wide, 'When to use').fill('Check the release notes before publishing an episode.')
  await box(wide, 'Instructions').fill(instructions)
  await capture(wide, 'skills-editor')
  await btn(wide, 'Save skill')
  await expect(button(wide, 'Edit skill')).toBeVisible()
  await close(wide)
  await expect(box(wide, 'Message')).toHaveValue(draft)
  await more(phone)
  await expect(button(phone, title)).toBeVisible()
  await capture(phone, 'skills-library-phone')
  await phone.getByRole('searchbox', { name: 'Search skills' }).fill('podcast')
  await expect(button(phone, 'Inbox review')).toHaveCount(0)
  await btn(phone, title)
  await capture(phone, 'skills-preview-phone')
  await btn(phone, 'Use skill')
  await expect(box(phone, 'Message')).toHaveValue('[Skill · ' + title + ']\n' + instructions)
  await box(phone, 'Message').fill('Work on a podcast launch for Friday.')
  const auto = button(phone, 'Using skill · ' + title)
  await expect(auto).toBeVisible()
  await capture(phone, 'skills-auto-phone')
  await auto.click()
  await expect(button(phone, 'Edit skill')).toBeVisible()
  await close(phone)
  await btn(phone, 'Remove skill for this message')
  await expect(auto).toHaveCount(0)
  await btn(phone, 'Send')
  await expect.poll(() => calls).toBe(2)
  assert.ok(!prompts[1].includes(instructions))
  await box(phone, 'Message').fill('Work on a podcast launch for Friday.')
  await expect(auto).toBeVisible()
  await btn(phone, 'Send')
  await expect.poll(() => calls).toBe(3)
  assert.equal(prompts[2].split(instructions).length, 2)
  await expect(phone.locator('article.mine').last()).toContainText(instructions)
  await wide.keyboard.press('Control+Shift+k')
  await btn(wide, title)
  await btn(wide, 'Edit skill')
  await box(wide, 'Instructions').fill('Review for approval.')
  await btn(wide, 'Save skill')
  await expect(button(wide, 'Archive skill')).toBeVisible()
  await btn(wide, 'Archive skill')
  await expect(button(wide, 'Restore skill')).toBeVisible()
  await close(wide)
  await wide.reload()
  await more(wide)
  await expect(button(wide, 'Create skill')).toBeVisible()
  await expect(button(wide, title)).toHaveCount(0)
  await wide.getByText('Archived', { exact: false }).first().click()
  await btn(wide, title)
  await btn(wide, 'Restore skill')
  await expect(button(wide, 'Archive skill')).toBeVisible()
  await close(wide)
  await wide.locator('article.theirs').last().hover()
  await button(wide.locator('article.theirs').last(), 'Message actions').press('Enter')
  await wide.getByRole('menuitem', { name: 'Save as skill', exact: true }).click()
  await expect(box(wide, 'Instructions')).toHaveValue('I checked the labels.')
  await expect.poll(async () => (await runtime.snapshot()).skills[0]?.archived).toBe(false)
  assert.equal((await runtime.snapshot()).skills.length, 1)
  const skill = {
    type: 'saveSkill',
    name: 'Video editing checklist',
    description: 'Edit a video',
    body: 'Check cuts, captions and sound.',
  }
  await runtime.action(skill)
  await box(phone, 'Message').fill('Edit this video for Instagram')
  const editing = button(phone, 'Using skill · Video editing checklist')
  await expect(editing).toBeVisible()
  await capture(phone, 'skills-video-phone')
  await box(phone, 'Message').fill('Do not edit this video for Instagram')
  await expect(editing).toHaveCount(0)
  await box(phone, 'Message').fill('Edit this video for Instagram')
  await expect(editing).toBeVisible()
  await runtime.action({ ...skill, name: 'Video edit process' })
  await expect(phone.locator('.rg-skill-hint')).toHaveCount(0)
  assert.equal(calls, 3)
  assert.deepEqual(errors, [])
  console.log(
    'PASS private skills from chat, cross-device save, search, apply, automatic matching, removal, edit, archive and restore',
  )
} finally {
  await browser?.close()
  server.closeAllConnections()
  server.close()
  runtime.close()
}
