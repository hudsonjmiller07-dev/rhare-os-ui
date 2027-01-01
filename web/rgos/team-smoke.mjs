// Disposable direct chats and a group. No model sessions or live schedules.
import { chromium, expect, webkit } from '@playwright/test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { createApp } from '../../rgos/server/http.mjs'
import { createRuntime } from '../../rgos/server/runtime.mjs'
import { PROVIDERS } from '../../rgos/server/providers.mjs'

const listeners = new Set()
const accounts = Object.fromEntries(PROVIDERS.map((id) => [id, { ready: id === 'claude' }]))
const runtime = createRuntime({
  path: ':memory:',
  memoryOptions: { env: {} },
  routineOptions: { now: () => Date.parse('2027-05-01T08:00:00Z') },
  availability: async () => accounts,
  runWithFallback: () => assert.fail('Team navigation must not run a model'),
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
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
let browser
try {
  browser =
    process.env.RGOS_WEBKIT === '1'
      ? await webkit.launch({ headless: true })
      : await chromium.launch({ headless: true })
  const page = await browser.newPage({
    viewport: { width: 375, height: 760 },
    isMobile: true,
    hasTouch: true,
    reducedMotion: 'reduce',
    serviceWorkers: 'block',
  })
  page.setDefaultTimeout(6000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.route('**/*', (route) => {
    if (new URL(route.request().url()).origin === origin) return route.continue()
    errors.push('Unexpected external request')
    return route.abort()
  })
  const dialog = page.getByRole('dialog')
  const button = (name, root = dialog) => root.getByRole('button', { name, exact: typeof name === 'string' })
  const roles = dialog.getByRole('group', { name: 'Starting roles' })
  const role = (name) => button(name, roles)
  const name = dialog.getByRole('textbox', { name: 'Bot name' })
  const titleField = dialog.getByRole('textbox', { name: 'Role title' })
  const brief = dialog.getByRole('textbox', { name: /Instructions/ })
  const draft = page.getByLabel('Message', { exact: true })
  const chart = dialog.locator('.team-map')
  const search = dialog.getByRole('searchbox', { name: 'Search bots and groups' })
  const dm = (name) => button('Open chat with ' + name, chart)
  async function capture(label) {
    if (process.env.RGOS_SCREENSHOTS)
      await page.screenshot({
        path: process.env.RGOS_SCREENSHOTS + '/team-' + label + '.png',
        animations: 'disabled',
      })
    const overflow = await dialog.evaluate((el) =>
      [
        ...el.querySelectorAll(
          '.rp-body,.rp-roles,.rp-page,.team-map,.team-review,.team-tools,.team-create,.rp-page button',
        ),
      ]
        .filter((e) => e.scrollWidth > e.clientWidth + 1)
        .map((e) => [e.className, e.scrollWidth, e.clientWidth]),
    )
    assert.deepEqual(overflow, [], label)
  }
  async function team() {
    await page.keyboard.press('Control+,')
    await button('Bots', dialog.getByRole('navigation')).click()
    await expect(dialog.getByRole('heading', { name: 'Team chart' })).toBeVisible()
  }
  async function active(title, content = '') {
    await expect(dialog).toHaveCount(0)
    await expect(page.locator('.who strong')).toHaveText(title)
    await expect(draft).toHaveValue(content)
  }
  await page.goto(origin)
  await button('Settings', page).tap()
  await button('Bots', dialog.getByRole('navigation')).click()
  await expect(chart).toContainText('Create two bots')
  await expect(button('New group')).toHaveCount(0)
  await button('New bot').tap()
  await expect(roles.getByRole('button')).toHaveCount(4)
  const options = [
    ['Editor', /video editor/i],
    ['Researcher', /sources/i],
    ['Writer', /draft/i],
    ['Analyst', /figures/i],
  ]
  const instructions = new Map()
  for (const [label, pattern] of options) {
    await role(label).tap()
    await expect(role(label)).toHaveAttribute('aria-pressed', 'true')
    await expect(roles.locator('[aria-pressed=true]')).toHaveCount(1)
    await expect(name).toHaveValue(label)
    await expect(brief).toHaveValue(pattern)
    instructions.set(label, await brief.inputValue())
  }
  await dialog.locator('.rp-body').evaluate((el) => (el.scrollTop = 0))
  await capture('roles')
  const custom = 'Write exactly as I request. Do not replace this brief.'
  await brief.fill(custom)
  for (const [label] of options) await expect(role(label)).toBeDisabled()
  await expect(brief).toHaveValue(custom)
  await brief.fill('')
  await name.fill('Reel reviewer')
  await expect(titleField).toHaveValue('')
  await expect(titleField).toHaveAttribute('maxlength', '48')
  await titleField.fill('  Post-production lead  ')
  await role('Editor').press('Space')
  await expect(name).toHaveValue('Reel reviewer')
  await expect(titleField).toHaveValue('  Post-production lead  ')
  await expect(brief).toHaveValue(instructions.get('Editor'))
  const edited = instructions.get('Editor') + ' ' + custom
  await brief.fill(edited)
  await expect(role('Writer')).toBeDisabled()
  await button('Create bot').tap()
  await active('Reel reviewer')
  const direct = page.url()
  await draft.fill('Private review notes')
  await team()
  await expect(dm('Reel reviewer')).toContainText('Claude signed in')
  await expect(dm('Reel reviewer')).toHaveAccessibleDescription(/Post-production lead.*Claude signed in/)
  await expect(button(/^Reel reviewer/)).toContainText('Post-production lead')
  await expect(dialog).not.toContainText(custom)
  await search.fill('replace this brief')
  await expect(dialog.getByRole('status')).toHaveText('No matching bots or groups.')
  await search.fill('  ProDuCtION ')
  await expect(dm('Reel reviewer')).toBeVisible()
  await expect(dm('Reel reviewer')).not.toContainText('Last Claude attempt')
  await expect(button('New group')).toHaveCount(0)
  await button(/^Reel reviewer/).tap()
  await expect(roles).toHaveCount(0)
  await expect(brief).toHaveValue(edited)
  await expect(titleField).toHaveValue('Post-production lead')
  await titleField.fill('Motion designer')
  await button('Save changes').tap()
  await active('Reel reviewer', 'Private review notes')
  await team()
  await expect(dm('Reel reviewer')).toContainText('Motion designer')
  await expect(dialog).not.toContainText('Post-production lead')
  await button(/^Reel reviewer/).tap()
  await expect(brief).toHaveValue(edited)
  await titleField.clear()
  await button('Save changes').tap()
  await active('Reel reviewer', 'Private review notes')
  await team()
  await expect(dm('Reel reviewer').locator('.team-title')).toHaveCount(0)
  await button('New bot').tap()
  await role('Writer').tap()
  await titleField.fill('Publishing specialist')
  await button('Create bot').tap()
  await active('Writer')
  const writer = page.url()
  await draft.fill('Private writing notes')
  const solo = await runtime.action({ type: 'createBot', name: 'Independent', order: ['gemini'] })
  const pilot = (await runtime.snapshot()).bots.find((bot) => bot.name === 'Reel reviewer')
  const routine = await runtime.action({
    type: 'saveRoutine',
    threadId: direct.split('/').at(-1),
    title: 'Pulse',
    prompt: 'Write a short summary.',
    frequency: 'daily',
    time: '10:00',
    timezone: 'UTC',
    models: pilot.order,
    confirmed: true,
    requestId: crypto.randomUUID(),
  })
  await team()
  await expect(dm('Independent')).toContainText('No allowed provider signed in')
  await expect(dm('Reel reviewer')).toContainText('1 active routine')
  await dm('Reel reviewer').tap()
  await active('Reel reviewer', 'Private review notes')
  await expect(page).toHaveURL(direct)
  await team()
  await button('New group').tap()
  await expect(dialog).toHaveAccessibleName('New group')
  await dialog.getByLabel('Group name').fill('Story review')
  await button('Reel reviewer').tap()
  await expect(button('Create group')).toBeDisabled()
  await button('Writer').tap()
  await button('Create group').tap()
  await active('Story review')
  const groupUrl = page.url()
  await draft.fill('Group-only notes')
  await team()
  const group = button('Open group Story review', chart)
  const section = chart.locator('section').filter({ hasText: 'Story review' })
  await expect(section.getByRole('listitem')).toHaveCount(2)
  await expect(section).not.toContainText('Independent')
  await expect(
    chart.locator('section').filter({ hasText: 'Independent bots' }).getByRole('listitem'),
  ).toHaveCount(1)
  const ended = Date.now() - 60_000
  accounts.claude.lastAttempt = { outcome: 'quota', ended }
  accounts.gemini.lastAttempt = { outcome: 'Private provider diagnostic', ended }
  for (const notify of listeners) notify()
  for (const member of ['Writer', 'Reel reviewer']) {
    await expect(dm(member)).toContainText('Claude signed in')
    await expect(dm(member)).not.toContainText('Limit reached')
  }
  await expect(chart).not.toContainText('Private provider diagnostic')
  await expect(chart.locator('.team-review')).toHaveCount(0)
  await page.setViewportSize({ width: 320, height: 660 })
  const tab = (title) => button(title, dialog.getByRole('navigation'))
  await tab('Connections').tap()
  await expect(button(/^Claude/)).toContainText('Last attempt · Limit reached')
  await expect(button(/^Claude/).locator('time')).toHaveAttribute('datetime', new Date(ended).toISOString())
  await expect(dialog).not.toContainText('Private provider diagnostic')
  await tab('Bots').tap()
  await group.scrollIntoViewIfNeeded()
  await chart.evaluate((el) => el.scrollIntoView({ block: 'end' }))
  await capture('phone')
  accounts.claude.ready = false
  accounts.chatgpt = { ready: true, lastAttempt: { outcome: 'ok', ended } }
  const weekAgo = ended - 7 * 86400000
  accounts.gemini.lastAttempt = { outcome: 'ok', ended: weekAgo }
  for (const notify of listeners) notify()
  await expect(dm('Writer')).toContainText('ChatGPT signed in · fallback')
  await expect(chart).not.toContainText('Completed')
  await expect(chart).not.toContainText('Limit reached')
  await expect(dm('Independent')).toContainText('No allowed provider signed in')
  await tab('Connections').tap()
  await expect(button(/^ChatGPT/)).toContainText('Last attempt · Completed')
  await expect(button(/^Gemini/)).toContainText('Not connected')
  await expect(button(/^Gemini/).locator('time')).toHaveAttribute('datetime', new Date(weekAgo).toISOString())
  await capture('attempts')
  await tab('Bots').tap()
  await dm('Writer').tap()
  await active('Writer', 'Private writing notes')
  await expect(page).toHaveURL(writer)
  await runtime.action({ type: 'setRoutinePaused', id: routine.id, paused: true })
  await page.setViewportSize({ width: 1280, height: 800 })
  await team()
  await expect(dm('Reel reviewer')).not.toContainText('active routine')
  await capture('desktop')
  await group.press('Enter')
  await active('Story review', 'Group-only notes')
  await expect(page).toHaveURL(groupUrl)
  await team()
  await dm('Independent').click()
  await active('Independent')
  await expect(page).toHaveURL(origin + '/n/' + solo.threadId)
  await team()
  await dm('Reel reviewer').click()
  await active('Reel reviewer', 'Private review notes')

  // Several large teams share a single specialist. The same bot must not be listed as independent.
  // Every pair in Launch team 0 shares a provider, but no one provider covers all six.
  // Creative editors share only Claude. Each member can still sign in independently.
  accounts.grok.ready = true
  const staff = []
  for (let i = 0; i < 47; i++) {
    staff.push(
      await runtime.action({
        type: 'createBot',
        name: i === 0 ? 'Field lead' : i === 45 ? 'Research and communications specialist' : 'Analyst ' + i,
        roleTitle: i === 0 ? 'Outreach' + 'X'.repeat(40) : undefined,
        order:
          i === 1 || i === 45 ? ['claude', 'grok'] : i === 2 ? ['chatgpt', 'grok'] : ['chatgpt', 'claude'],
      }),
    )
  }
  let target
  for (let i = 0; i < 13; i++) {
    const members = Array.from({ length: 5 }, (_, j) => staff[1 + ((i * 5 + j) % 45)].botId)
    const result = await runtime.action({
      type: 'createGroup',
      title: i === 8 ? 'Creative editors' : 'Launch team ' + i,
      botIds: [staff[0].botId, ...members],
    })
    if (i === 8) target = origin + '/n/' + result.threadId
  }
  await team()
  const jump = button('Team chart')
  const creative = button('Open group Creative editors', chart)
  const incompatible = button('Open group Launch team 0', chart)
  const connected = button('Open group Launch team 1', chart)
  const noShared =
    /No provider has permission to combine all members’ replies\. Direct replies use each bot’s own permissions\./
  const signedOut =
    /Sign in to Claude to combine all members’ replies\. Direct replies use each bot’s own permissions\./
  const roster = dialog.locator('.rp-section').filter({ hasText: 'Your bots' })
  await expect(roster.locator('.rp-row')).toHaveCount(50)
  await expect(chart.locator('section')).toHaveCount(15)
  for (const width of [320, 1440]) {
    await page.setViewportSize({ width, height: width === 320 ? 660 : 900 })
    for (const control of [search, button('New bot'), button('New group'), jump]) {
      await expect(control).toBeInViewport({ ratio: 0.98 })
    }
    await capture('large-' + width)
    await jump.press('Enter')
    const heading = dialog.getByRole('heading', { name: 'Team chart' })
    await expect(heading).toBeInViewport({ ratio: 0.98 })
    await expect(chart.getByRole('button').first()).toBeFocused()
    await expect(chart.getByRole('button').first()).toBeInViewport({ ratio: 0.98 })
    await search.fill('  FiELD lead ')
    await expect(roster.locator('.rp-row')).toHaveCount(1)
    await expect(dm('Field lead')).toHaveCount(13)
    await expect(chart.getByText('1 of 6 members match')).toHaveCount(13)
    await expect(chart.getByRole('listitem')).toHaveCount(13)
    await expect(chart).not.toContainText('Independent bots')
    await expect(group).toHaveCount(0)
    await expect(incompatible).toHaveAccessibleDescription(noShared)
    await expect(creative).toHaveAccessibleDescription(signedOut)
    await expect(connected).toHaveAccessibleDescription('')
    await search.fill('  OuTreach ')
    await expect(roster.locator('.rp-row')).toHaveCount(1)
    await expect(dm('Field lead')).toHaveCount(13)
    await expect(incompatible).toHaveAccessibleDescription(noShared)
    await expect(creative).toHaveAccessibleDescription(signedOut)
    await capture('member-' + width)
    await search.fill('Launch team 0')
    await expect(incompatible).toHaveAccessibleDescription(noShared)
    await expect(chart.getByRole('listitem')).toHaveCount(6)
    await expect(chart).not.toContainText('No allowed provider signed in')
    await capture('no-shared-' + width)
    await search.fill('Creative EDIT')
    await expect(roster).toHaveCount(0)
    await expect(chart.locator('section')).toHaveCount(1)
    await expect(chart.getByRole('listitem')).toHaveCount(6)
    await expect(creative).toBeInViewport()
    await expect(creative).toHaveAccessibleDescription(signedOut)
    await capture('group-' + width)
    accounts.claude.ready = true
    for (const notify of listeners) notify()
    await expect(creative).toHaveAccessibleDescription('')
    await expect(chart.locator('.team-review')).toHaveCount(0)
    await expect(chart).not.toContainText('Direct replies')
    accounts.claude.ready = false
    for (const notify of listeners) notify()
    await expect(creative).toHaveAccessibleDescription(signedOut)
    await search.fill('no match')
    await expect(dialog.getByRole('status')).toHaveText('No matching bots or groups.')
    await expect(chart).toHaveCount(0)
    await button('Clear team search').tap()
    await expect(search).toHaveValue('')
    await expect(search).toBeFocused()
    await search.fill('Analyst 46')
    await expect(dm('Analyst 46')).toHaveCount(1)
    await expect(chart).toContainText('Independent bots')
    await search.press('Escape')
    await expect(search).toHaveValue('')
    await expect(dm('Field lead')).toHaveCount(13)
  }
  await search.fill('creative')
  await creative.press('Enter')
  await active('Creative editors')
  await expect(page).toHaveURL(target)
  await page.setViewportSize({ width: 320, height: 660 })
  await team()
  await expect(search).toHaveValue('')
  await search.fill('reel')
  await dm('Reel reviewer').tap()
  await active('Reel reviewer', 'Private review notes')
  assert.equal((await runtime.snapshot()).messages.length, 0)
  assert.deepEqual(errors, [])
  console.log(
    'PASS  Starter roles, editable role titles, private instructions, group creation, signed-in providers, routines, drafts, full-group review permissions, and phone/desktop search across 50 bots and 14 groups.',
  )
} finally {
  await browser?.close()
  server.closeAllConnections()
  server.close()
  runtime.close()
}
