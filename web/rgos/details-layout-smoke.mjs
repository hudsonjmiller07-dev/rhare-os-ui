// Desktop and phone layouts with a local server and synthetic account metadata.
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import { chromium, expect, webkit } from '@playwright/test'
import { createApp } from '../../rgos/server/http.mjs'
import { PROVIDERS } from '../../rgos/server/providers.mjs'

const id = () => crypto.randomUUID()
const now = Date.now()
const bot = { id: id(), name: 'Nova', order: ['claude'], instructions: 'Review the calendar.' }
const thread = { id: id(), title: bot.name, botIds: [bot.id], group: false, updatedAt: now }
const routine = {
  id: id(), title: 'Brief', threadId: thread.id, prompt: 'Draft a brief.', timezone: 'UTC',
  weekday: null, frequency: 'cron', cron: '0 9 * * 1-5', time: '', history: [], nextAt: now + 3600000,
  revision: 1, paused: false, lastAt: null,
}
const run = { id: id(), threadId: thread.id, routineId: routine.id, createdAt: now, status: 'done' }
const sweep = { ...routine, id: id(), title: 'Sweep', prompt: 'Check the inbox.', frequency: 'interval', cron: undefined, everyMinutes: 30 }
const stopped = { ...run, id: id(), routineId: sweep.id, status: 'stopped' }
const data = {
  threads: [thread], bots: [bot], runs: [run, stopped],
  messages: [null, bot.id].map((botId) => ({
    id: id(), botId, threadId: thread.id, runId: run.id, createdAt: now, status: 'done',
    provider: botId ? 'claude' : null, text: botId ? 'Ready.' : routine.prompt,
  })).concat({ id: id(), botId: null, threadId: thread.id, runId: stopped.id, createdAt: now, status: 'done', provider: null, text: sweep.prompt }),
  routines: [routine, sweep],
  providers: Object.fromEntries(PROVIDERS.map((key) => [key, { ready: key === 'claude' }])),
}
const server = createApp({
  runtime: { snapshot: async () => structuredClone(data), editorModels: (key) => key === bot.id && bot.order },
  subscribe: () => () => {},
  computer: () => ({ configured: true, host: 'Hetzner', name: 'Test', os: 'Linux', cores: 2, memory: 2048, available: 1024, uptime: 60 }),
  integrations: {
    configured: true,
    action: ({ cursor }) => ({
      nextCursor: cursor ? null : 'more',
      items: [{ name: cursor ? 'Calendar' : 'Docs', slug: cursor ? 'calendar' : 'docs', status: 'connected' }],
    }),
  },
  subscriptions: {
    status: () => ({ canLaunch: false, providers: PROVIDERS.map((id) => ({ id, client: id, installed: id === 'claude' })) }),
    usage: async () => ({
      checkedAt: Date.now(),
      windows: [{ label: 'Weekly', usedPercent: 44, resetsAt: now + 86400000, windowMinutes: 10080 }],
    }),
  },
  push: { publicKey: null },
  dist: process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url)),
})
let browser
try {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  const url = origin + '/n/' + thread.id
  const wk = process.env.RGOS_WEBKIT === '1'
  browser = await (wk ? webkit : chromium).launch({ headless: true })
  for (const phone of [false, true]) {
    const page = await browser.newPage({
      viewport: phone ? { width: 390, height: 844 } : { width: 1380, height: 920 },
      hasTouch: phone, isMobile: phone, serviceWorkers: 'block', reducedMotion: 'reduce',
    })
    page.setDefaultTimeout(4500)
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    await page.route('**/*', (route) =>
      new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
    const trigger = page.locator('#details-toggle')
    const panel = page.locator('#chat-details')
    const btn = (root, name) => root.getByRole('button', { name, exact: true })
    const snap = async (name) => {
      if (process.env.RGOS_SCREENSHOTS) await page.screenshot({
        path: process.env.RGOS_SCREENSHOTS + '/' + name + (phone ? '-phone' : '') + '.png', animations: 'disabled',
      })
    }
    await page.goto(url)
    await trigger.click()
    await expect(panel).toBeVisible()
    await snap('details')
    await btn(panel, phone ? 'All settings' : 'Bot settings page').click()
    const botPage = page.locator('.bot-page')
    await expect(botPage).toContainText('Online · Linux')
    await expect(botPage.getByText('Calendar', { exact: true })).toBeVisible()
    await botPage.getByRole('tab', { name: 'Knowledge' }).click()
    await expect(botPage).toContainText(bot.instructions)
    await botPage.getByRole('tab', { name: 'Settings' }).click()
    await snap('bot-settings')
    await btn(botPage, /^Bot’s computer/).click()
    await expect(page.locator('.host-details')).toContainText('Hetzner')
    // A plain reload would reopen the page just left.
    await page.goto('about:blank')
    await page.goto(url)
    await trigger.click()
    await btn(panel, phone ? /^Routines/ : 'Manage').click()
    const routines = page.getByRole('dialog', { name: 'Routines', exact: true })
    await expect(routines).toContainText('Weekdays at 9:00 AM')
    await expect(routines).toContainText('Every 30 minutes')
    await btn(routines, 'All team routines').click()
    await expect(page.locator('.tr-count')).toHaveText('2 on · 0 off')
    await snap('team-routines')
    // A plain reload would reopen the page just left.
    await page.goto('about:blank')
    await page.goto(url)
    await expect(trigger).toBeVisible()
    await page.keyboard.press('Control+,')
    await btn(page.getByRole('navigation', { name: 'Settings' }), /^Usage/).click()
    await expect(page.locator('.pu-plan')).toContainText('44% used')
    const usage = page.locator('.rp-settings')
    await expect(usage.locator('.usage-total strong')).toHaveText('2')
    await expect(usage.locator('.wu-top strong')).toHaveText('2')
    await expect(usage).toContainText('Recent tasks')
    await expect(usage).not.toContainText(routine.prompt)
    await expect(usage).not.toContainText(sweep.prompt)
    const history = usage.locator('.usage-history')
    await expect(history.locator('.usage-task')).toHaveText(['Sweep', 'Brief'])
    await expect(btn(history, /^Sweep/)).toBeDisabled()
    await expect(btn(history, /^Brief/)).toBeEnabled()
    await expect(page.locator('.wu-legend')).toContainText('Routines')
    await btn(page, 'By bot').click()
    await expect(page.locator('.wu-legend')).toContainText('Nova')
    await btn(page, 'By routine').click()
    await expect(page.locator('.wu-legend')).toContainText('Brief')
    await expect(page.locator('.wu-legend')).toContainText('Sweep')
    await snap('usage')
    await btn(usage, /^Completed/).click()
    await expect(history.locator('.usage-task')).toHaveText(['Brief'])
    await expect(usage).not.toContainText(routine.prompt)
    await history.scrollIntoViewIfNeeded()
    await snap('usage-history')
    await btn(history, /^Brief/).click()
    await expect(page.locator('article[aria-current=location]')).toContainText('Ready.')
    await expect(page.getByRole('log')).not.toContainText(routine.prompt)
    assert.deepEqual(errors, [])
    await page.close()
  }
  console.log('PASS ' + (wk ? 'WebKit' : 'Chrome') + ' panels, connected apps, bot computer, cron, interval, team and usage on desktop and phone')
} finally {
  await browser?.close()
  server.closeAllConnections()
  server.close()
}
