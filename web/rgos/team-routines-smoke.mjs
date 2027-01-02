// Stub host with three bots and forty imported routines. No scheduler, accounts,
// external services or real messages.
import { chromium, expect, webkit } from '@playwright/test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createApp } from '../../rgos/server/http.mjs'
import { PROVIDERS } from '../../rgos/server/providers.mjs'

const wk = process.env.RGOS_WEBKIT === '1'
const bots = ['Eva', 'Rachel', 'Marco'].map((name) => ({
  id: crypto.randomUUID(),
  name,
  instructions: '',
  order: PROVIDERS,
}))
const threads = bots.map((b, i) => ({
  id: crypto.randomUUID(),
  title: b.name,
  botIds: [b.id],
  group: false,
  updatedAt: Date.now() - i * 1000,
}))
const [eva, rachel, marco] = threads
const nextAt = Date.now() + 2 * 86400000
const routine = (thread, title, extra) => ({
  id: crypto.randomUUID(),
  threadId: thread.id,
  title,
  prompt: 'Do the ' + title.toLowerCase() + ' work.',
  frequency: 'daily',
  time: '09:00',
  weekday: null,
  timezone: 'UTC',
  paused: true,
  revision: 1,
  nextAt: null,
  lastAt: null,
  history: [],
  ...extra,
})
const cron = (expression, extra) => ({ frequency: 'cron', cron: expression, time: '', ...extra })
const every = (everyMinutes) => ({ frequency: 'interval', everyMinutes, time: '' })
const live = { paused: false, nextAt }
const shapes = [
  ['Morning brief', cron('0 9 * * *', live), 'Every day at 9:00 AM'],
  ['Meeting prep', cron('0 7 * * 1-5', live), 'Weekdays at 7:00 AM'],
  ['Weekly review', cron('0 8 * * 1'), 'Mondays at 8:00 AM'],
  ['Inbox sweep', cron('0 8,20 * * *'), 'Every day at 8:00 AM and 8:00 PM'],
  ['Pulse check', cron('0 8-22/2 * * *'), 'Every 2 hours, 8 AM to 10 PM'],
  ['Queue watch', cron('*/30 * * * *'), 'Every 30 minutes'],
  ['Month opening', cron('0 8 1-3 * *'), 'On days 1–3 of the month at 8:00 AM'],
  ['Odd pattern', cron('5 4 */3 2 *'), 'Custom schedule 5 4 */3 2 *'],
  ['Half hourly', every(30), 'Every 30 minutes'],
  ['Two hourly', every(120), 'Every 2 hours'],
  ['Long gap', every(150), 'Every 2 hours 30 minutes'],
  ['Daily digest', {}, 'Daily at 09:00 · UTC'],
  [
    'East coast',
    cron('0 9 * * *', { timezone: 'America/New_York' }),
    'Every day at 9:00 AM · America/New York',
  ],
]
const routines = [
  ...shapes.map(([title, extra]) => routine(eva, title, extra)),
  ...Array.from({ length: 5 }, (_, i) => routine(eva, 'Eva extra ' + (i + 1))),
  routine(rachel, 'Lead follow-ups', {
    ...cron('0 9 * * *', live),
    history: [{ at: Date.now() - 1000, status: 'error' }],
  }),
  ...Array.from({ length: 11 }, (_, i) => routine(rachel, 'Rachel task ' + (i + 1))),
  ...Array.from({ length: 10 }, (_, i) => routine(marco, 'Reel slot ' + (i + 1), every(60))),
]
assert.equal(routines.length, 40)
const data = {
  threads,
  bots,
  routines,
  runs: [],
  messages: [],
  providers: Object.fromEntries(PROVIDERS.map((id) => [id, { ready: false, reason: 'Offline' }])),
}
const posts = []
const refuse = new Set()
const listeners = new Set()
let hold
const server = createApp({
  runtime: {
    snapshot: async () => structuredClone(data),
    action: async (payload) => {
      posts.push(payload)
      if (hold) await hold.promise
      const found = data.routines.find((r) => r.id === payload.id)
      if (refuse.has(payload.id)) throw Error('Refused by the stub.')
      if (payload.type === 'setRoutinePaused') {
        assert.equal(payload.revision, found.revision)
        found.paused = payload.paused
        found.nextAt = payload.paused ? null : nextAt
      } else Object.assign(found, { title: payload.title, prompt: payload.prompt })
      found.revision++
      for (const update of listeners) update()
      return { type: 'routine', id: found.id, threadId: found.threadId }
    },
  },
  push: { publicKey: null },
  dist: process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url)),
  subscribe(listener) {
    listeners.add(listener)
    return () => listeners.delete(listener)
  },
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
const id = (title) => routines.find((r) => r.title === title).id
let browser
try {
  browser = await (wk ? webkit : chromium).launch({ headless: true })
  for (const mobile of [false, true]) {
    // Each size starts from the same three running routines.
    for (const r of routines) {
      r.paused = !['Morning brief', 'Meeting prep', 'Lead follow-ups'].includes(r.title)
      r.nextAt = r.paused ? null : nextAt
    }
    posts.length = 0
    const context = await browser.newContext({
      viewport: mobile ? { width: 320, height: 670 } : { width: 1280, height: 820 },
      isMobile: mobile,
      hasTouch: mobile,
      timezoneId: 'UTC',
      serviceWorkers: 'block',
    })
    const page = await context.newPage()
    page.setDefaultTimeout(7000)
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    await context.route('**/*', (route) => {
      const req = route.request()
      const url = new URL(req.url())
      const allowed =
        url.origin === origin &&
        (req.method() === 'GET' || ['/api/action', '/api/draft-recovery'].includes(url.pathname))
      if (allowed) return route.continue()
      errors.push('Unexpected external request or write')
      return route.abort()
    })
    const dialog = page.getByRole('dialog')
    const button = (name, root = dialog) => root.getByRole('button', { name, exact: true })
    const group = (title) => dialog.getByRole('region', { name: title, exact: true })
    const heading = (title) => group(title).locator('h3 button')
    const row = (title) => dialog.getByRole('listitem', { name: title, exact: true })
    const toggle = (title, bot = 'Eva') =>
      dialog.getByRole('switch', { name: title + ' · ' + bot, exact: true })
    const count = dialog.locator('.tr-count')
    const fits = async () => {
      assert(await dialog.locator('.rp-body').evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    }
    const shot = async (name) => {
      if (process.env.RGOS_SCREENSHOTS)
        await page.screenshot({
          animations: 'disabled',
          path: join(
            process.env.RGOS_SCREENSHOTS,
            'team-routines-' + (mobile ? 'phone-' : 'desktop-') + name + '.png',
          ),
        })
    }

    await page.goto(origin + '/n/' + eva.id)
    await expect(page.locator('.who strong')).toHaveText('Eva')
    // The composer keeps Control+K for itself.
    await page.evaluate(() => document.activeElement?.blur())
    await page.keyboard.press('Control+k')
    // An empty phone search only lists recent conversations.
    if (mobile) await page.getByRole('combobox', { name: 'Search chats' }).fill('Team routines')
    await page.getByRole('option', { name: 'Team routines' }).click()
    await expect(dialog).toHaveAccessibleName('Team routines')
    await expect(dialog).toHaveAccessibleDescription(
      'Every bot’s scheduled work. Switch on what you want running.',
    )
    await expect(count).toHaveText('3 on · 37 off')
    await expect(dialog.getByRole('region')).toHaveCount(3)
    await expect(group('Eva')).toContainText('2 of 18 on')
    await expect(group('Rachel')).toContainText('1 of 12 on')
    await expect(group('Marco')).toContainText('0 of 10 on')
    await expect(heading('Eva')).toHaveAttribute('aria-expanded', 'true')
    await expect(heading('Marco')).toHaveAttribute('aria-expanded', 'false')
    await expect(button('Switch all off · Marco')).toHaveCount(0)
    for (const [title, , words] of shapes)
      await expect(row(title).locator('.rp-detail').first()).toContainText(words)
    await expect(row('Odd pattern').locator('code')).toHaveText('5 4 */3 2 *')
    await expect(row('Morning brief')).toContainText(/Next: \w{3} \d{1,2}:\d\d [AP]M/)
    await expect(row('Weekly review')).not.toContainText('Next:')
    await expect(row('Lead follow-ups')).toContainText('Needs attention')
    await expect(dialog.getByText('Needs attention')).toHaveCount(1)
    await fits()
    await shot('all')

    await button('Off').click()
    await expect(button('Off')).toHaveAttribute('aria-pressed', 'true')
    await expect(row('Morning brief')).toHaveCount(0)
    await expect(row('Weekly review')).toBeVisible()
    await button('On').click()
    await expect(dialog.getByRole('listitem')).toHaveCount(3)
    await expect(group('Marco')).toHaveCount(0)
    await button('All').click()
    const search = dialog.getByRole('searchbox', { name: 'Search routines' })
    await search.fill('reel slot 10')
    await expect(dialog.getByRole('listitem')).toHaveCount(1)
    await expect(dialog.getByRole('region')).toHaveCount(1)
    await search.fill('rachel')
    await expect(dialog.getByRole('listitem')).toHaveCount(12)
    await search.fill('do the pulse check work')
    await expect(dialog.getByRole('listitem')).toHaveCount(1)
    await search.fill('nothing like this')
    await expect(dialog).toContainText('Nothing matches.')
    await search.fill('')
    await heading('Marco').click()
    await expect(row('Reel slot 1')).toContainText('Every hour')
    assert.equal(posts.length, 0)

    // The switch is reachable and usable from the keyboard.
    hold = Promise.withResolvers()
    await toggle('Weekly review').focus()
    await page.keyboard.press('Space')
    await expect.poll(() => posts.length).toBe(1)
    await expect(button('Switch all off · Eva')).toBeDisabled()
    await expect(button('Switch all off · Rachel')).toBeEnabled()
    hold.resolve()
    hold = undefined
    await expect(count).toHaveText('4 on · 36 off')
    await expect(toggle('Weekly review')).toBeChecked()
    await expect(toggle('Weekly review')).toBeEnabled()
    assert.deepEqual(posts, [
      { type: 'setRoutinePaused', id: id('Weekly review'), revision: posts[0].revision, paused: false },
    ])
    assert.equal(posts[0].revision, routines.find((r) => r.title === 'Weekly review').revision - 1)

    // A refusal stays under its row, and stops the rest of a group.
    posts.length = 0
    refuse.add(id('Meeting prep'))
    hold = Promise.withResolvers()
    await button('Switch all off · Eva').click()
    await expect.poll(() => posts.length).toBe(1)
    await expect(toggle('Weekly review')).toBeDisabled()
    await expect(toggle('Inbox sweep')).toBeDisabled()
    await expect(toggle('Lead follow-ups', 'Rachel')).toBeEnabled()
    hold.resolve()
    hold = undefined
    await expect(row('Meeting prep').getByRole('alert')).toContainText('Could not save this change.')
    await expect(button('Switch all off · Eva')).toBeEnabled()
    assert.deepEqual(
      posts.map((p) => p.id),
      [id('Morning brief'), id('Meeting prep')],
    )
    await expect(count).toHaveText('3 on · 37 off')
    refuse.clear()
    posts.length = 0
    await button('Switch all off · Eva').click()
    await expect(count).toHaveText('1 on · 39 off')
    await expect(button('Switch all off · Eva')).toHaveCount(0)
    await expect(toggle('Weekly review')).toBeEnabled()
    await expect(toggle('Weekly review')).not.toBeChecked()
    assert.deepEqual(
      posts.map((p) => [p.id, p.paused]),
      [
        [id('Meeting prep'), true],
        [id('Weekly review'), true],
      ],
    )
    await expect(heading('Eva')).toHaveAttribute('aria-expanded', 'true')
    await fits()

    await button('Lead follow-ups').click()
    await expect(page).toHaveURL(origin + '/n/' + rachel.id)
    await expect(dialog).toHaveAccessibleName('Edit routine')
    await expect(dialog).toContainText('Every day at 9:00 AM')
    await expect(dialog).toContainText('Ask the bot to change this schedule.')
    await expect(dialog.getByRole('combobox')).toHaveCount(0)
    await expect(dialog.getByLabel('Time', { exact: true })).toHaveCount(0)
    await fits()
    await shot('editor')
    // Saving a new title keeps the bot's schedule.
    posts.length = 0
    await dialog.getByRole('textbox', { name: 'Name', exact: true }).fill('Lead follow-ups today')
    await dialog.getByRole('checkbox').check()
    await button('Save changes').click()
    await expect(dialog).toHaveAccessibleName('Routines')
    assert.equal(posts.length, 1)
    assert.equal(posts[0].frequency, 'cron')
    assert.equal(posts[0].cron, '0 9 * * *')
    assert(!('time' in posts[0]))
    const entry = dialog.getByRole('region', { name: 'Lead follow-ups today', exact: true })
    await expect(entry).toContainText('Every day at 9:00 AM')
    await expect(entry).toContainText('Next ·')
    await fits()
    routines.find((r) => r.id === posts[0].id).title = 'Lead follow-ups'

    await button('All team routines').click()
    await expect(dialog).toHaveAccessibleName('Team routines')
    await expect(count).toHaveText('1 on · 39 off')
    await fits()
    assert.deepEqual(errors, [])
    await context.close()
  }

  data.routines = []
  const page = await browser.newPage({ serviceWorkers: 'block' })
  page.setDefaultTimeout(7000)
  await page.goto(origin + '/n/' + marco.id)
  await expect(page.locator('.who strong')).toHaveText('Marco')
  await page.evaluate(() => document.activeElement?.blur())
  await page.keyboard.press('Control+k')
  await page.getByRole('option', { name: 'Team routines' }).click()
  await expect(page.getByRole('dialog')).toContainText('No routines yet. Ask any bot to set one up.')
  console.log(
    'PASS  Team routines: schedules, counts, filters, search, switches, switch all off, bot chat links and 320px in ' +
      (wk ? 'WebKit' : 'Chrome'),
  )
} finally {
  await browser?.close()
  server.closeAllConnections()
  server.close()
}
