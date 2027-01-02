// Actual browser and production RGOS service worker. All permission prompts,
// display calls, presses and task updates are simulated in a disposable profile.
import { expect } from '@playwright/test'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { createApp } from '../../rgos/server/http.mjs'
import { PROVIDERS } from '../../rgos/server/providers.mjs'

export async function localNotifications(browser, dist) {
  const listeners = new Set()
  const bots = ['alpha', 'beta'].map((id) => ({
    id,
    name: 'Private ' + id,
    order: PROVIDERS,
    instructions: '',
  }))
  const data = {
    bots,
    threads: bots.map((bot) => ({
      id: bot.id,
      title: bot.name,
      botIds: [bot.id],
      group: false,
      updatedAt: Date.now(),
    })),
    messages: [],
    runs: [{ id: 'old', threadId: 'beta', createdAt: 1, status: 'done' }],
    providers: Object.fromEntries(PROVIDERS.map((p) => [p, { ready: false }])),
  }
  const server = createApp({
    dist,
    runtime: {
      snapshot: async () => data,
      alertsFor({ runId, threadId, status }) {
        const run = data.runs.find(r => r.id === runId && r.threadId === threadId && r.status === status)
        if (!run) return []
        const message = data.messages.findLast(m => m.runId === runId && m.threadId === threadId && m.status === status)
        const targets = run.alertTargets ?? [{ messageId: message?.id }]
        return targets.map(({ messageId, botId }) => ({
          messageId, label: data.threads.find(chat => chat.id === threadId).title,
          speaker: bots.find(bot => bot.id === botId)?.name,
        }))
      },
    },
    push: { publicKey: null },
    subscribe(fn) {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const url = 'http://127.0.0.1:' + server.address().port
  const context = await browser.newContext()
  const displayed = [],
    errors = [],
    requests = []
  try {
    await context.exposeFunction('display', (title, options) => displayed.push({ title, ...options }))
    context.on('request', (request) => {
      if (request.url().startsWith(url + '/api/')) requests.push(new URL(request.url()).pathname)
      else if (new URL(request.url()).origin !== url) errors.push('Unexpected remote request')
    })
    await context.addInitScript(() => {
      window.prompts = 0
      window.addEventListener('storage', (event) => {
        if (window.ignoreStorage) event.stopImmediatePropagation()
      })
      Object.defineProperty(Notification, 'permission', {
        get: () => localStorage.getItem('fixture.permission') || 'default',
      })
      Notification.requestPermission = async () => {
        window.prompts++
        if (window.prompts === 1) return 'default'
        localStorage.setItem('fixture.permission', 'granted')
        return 'granted'
      }
      ServiceWorkerRegistration.prototype.showNotification = async (...args) => {
        if (window.failAlert) throw new Error('Simulated private detail')
        return window.display(...args)
      }
      PushManager.prototype.subscribe = async () => {
        throw Error('Local mode cannot subscribe')
      }
    })
    const toggle = (p) => p.getByRole('switch', { name: 'Task alerts' })
    const names = (p) => p.getByRole('switch', { name: 'Show chat names', exact: true })
    const chats = (p) => p.getByRole('button', { name: 'Mute chats', exact: true })
    const mute = (p, id) => p.getByRole('switch', { name: 'Mute Private ' + id, exact: true })
    const settings = (p) => p.getByRole('button', { name: 'Settings', exact: true }).click()
    const ready = async (p) => {
      await p.goto(url + '/n/alpha')
      await expect(p.locator('.who strong')).toHaveText('Private alpha')
      await p.evaluate(() => navigator.serviceWorker.ready.then(() => true))
    }
    const page = await context.newPage()
    const testAlert = page.getByRole('button', { name: 'Test alert', exact: true })
    page.on('pageerror', (err) => errors.push(err.message))
    await ready(page)
    await settings(page)
    await expect(toggle(page)).toBeEnabled()
    await expect(testAlert).toHaveCount(0)
    await expect(names(page)).toHaveCount(0)
    await expect(chats(page)).toHaveCount(0)
    await expect(page.getByRole('dialog')).toContainText('Keep an RGOS window open')
    assert.equal(await page.evaluate(() => window.prompts), 0)
    await toggle(page).click()
    await expect(toggle(page)).not.toBeChecked()
    await expect(testAlert).toHaveCount(0)
    await toggle(page).click()
    await expect(toggle(page)).toBeChecked()
    await expect(names(page)).toBeEnabled()
    await expect(names(page)).not.toBeChecked()
    await expect(chats(page)).toBeVisible()
    await page.evaluate(() => {
      window.failAlert = true
    })
    await testAlert.click()
    await expect(page.getByText(/Couldn’t show the test/)).toBeVisible()
    await expect(page.getByRole('dialog')).not.toContainText('private detail')
    await page.evaluate(() => {
      window.failAlert = false
    })
    await testAlert.click()
    await expect(page.getByText(/Test sent/)).toBeVisible()
    assert.equal(displayed.length, 1)
    const test = displayed.shift()
    assert.equal(test.title, 'RGOS')
    assert.equal(test.body, 'This is a test alert from RGOS.')
    assert.deepEqual(test.data, { notification_id: 'alpha', local: true })
    assert.equal(await page.evaluate(() => window.prompts), 2)
    await page.keyboard.press('Escape')
    await page.locator('.composer textarea').fill('Unsent draft')
    const second = await context.newPage()
    second.on('pageerror', (err) => errors.push(err.message))
    await ready(second)
    await settings(second)
    await expect(toggle(second)).toBeChecked()
    assert.equal(await second.evaluate(() => window.prompts), 0)
    await expect.poll(() => listeners.size).toBe(2)
    const update = async (id, status, threadId = 'beta') => {
      if (id) {
        const record = data.runs.find((r) => r.id === id)
        if (record) record.status = status
        else data.runs.push({ id, threadId, createdAt: Date.now(), status })
      }
      const pending = context
        .pages()
        .map((p) => p.waitForResponse((r) => new URL(r.url()).pathname === '/api/state'))
      for (const fn of listeners) fn()
      await Promise.all(pending)
    }
    await update('run-1', 'working')
    data.messages.push({
      id: 'msg-1',
      botId: 'beta',
      runId: 'run-1',
      threadId: 'beta',
      status: 'done',
      text: 'Private intermediate reply',
      createdAt: Date.now(),
    })
    await update()
    await update('stopped', 'stopped')
    data.runs.push({ id: 'nod', threadId: 'beta', createdAt: Date.now(), status: 'done', quiet: true })
    await update()
    assert.equal(displayed.length, 0)
    const task = data.runs.find((r) => r.id === 'run-1')
    task.alertTargets = [{}]
    data.messages.push({
      id: 'temporary-pause',
      botId: 'beta',
      runId: task.id,
      threadId: 'beta',
      status: 'paused',
      text: 'Private delegated pause',
      createdAt: Date.now(),
    })
    await update('run-1', 'paused')
    await expect.poll(() => displayed.length).toBe(1)
    assert.deepEqual(displayed[0].data, { notification_id: 'beta', local: true })
    data.messages.pop()
    delete task.alertTargets
    await update('run-1', 'working')
    task.alertTargets = [{}]
    await update('run-1', 'paused')
    delete task.alertTargets
    await update('run-1', 'working')
    await update('run-1', 'done')
    await expect.poll(() => displayed.length).toBe(2)
    await update('fast', 'error')
    await expect.poll(() => displayed.length).toBe(3)
    await update()
    assert.deepEqual(
      displayed.map((n) => n.body),
      ['A task needs your attention.', 'Your result is ready.', 'A task could not finish.'],
    )
    assert.equal(new Set(displayed.map((n) => n.tag)).size, 3)
    for (const n of displayed) {
      assert.equal(n.title, 'RGOS')
      assert.deepEqual(n.data, {
        notification_id: 'beta',
        local: true,
        ...(n === displayed[1] ? { message_id: 'msg-1' } : {}),
      })
      assert.doesNotMatch(JSON.stringify(n), /Private|intermediate|draft|reply/i)
    }
    // Change preferences from both windows. Delivery remains single-shot and
    // only the selected title, never chat text, can appear on the lock screen.
    await settings(page)
    await names(second).click()
    await expect(names(page)).toBeChecked()
    await update('named', 'done')
    await expect.poll(() => displayed.length).toBe(4)
    assert.equal(displayed.at(-1).title, 'RGOS · Private beta')
    assert.equal(displayed.at(-1).body, 'Your result is ready.')
    assert.doesNotMatch(JSON.stringify(displayed.at(-1)), /intermediate|draft|reply/i)
    await chats(page).click()
    await chats(second).click()
    // Hold back storage events to reproduce a suspended tab. The write
    // must still compare with the actual options before changing either.
    await second.evaluate(() => {
      window.ignoreStorage = true
    })
    await names(page).click()
    await expect(names(page)).not.toBeChecked()
    await mute(page, 'beta').click()
    await expect(mute(page, 'beta')).toBeChecked()
    await expect(names(second)).toBeChecked()
    await mute(second, 'alpha').click()
    await expect(second.getByRole('alert')).toContainText('Current settings reloaded')
    await expect(names(second)).not.toBeChecked()
    await expect(mute(second, 'alpha')).not.toBeChecked()
    await expect(mute(second, 'beta')).toBeChecked()
    await second.evaluate(() => {
      window.ignoreStorage = false
    })
    await mute(second, 'beta').click()
    await expect(mute(page, 'beta')).not.toBeChecked()
    await names(second).click()
    await expect(names(page)).toBeChecked()
    const search = page.getByRole('searchbox', { name: 'Search chats to mute' })
    await expect(mute(page, 'alpha')).toBeVisible()
    await search.fill('BeTa')
    await expect(mute(page, 'alpha')).toHaveCount(0)
    await expect(mute(page, 'beta')).not.toBeChecked()
    await mute(page, 'beta').click()
    await expect(mute(second, 'beta')).toBeChecked()
    await expect(mute(second, 'alpha')).not.toBeChecked()
    if (process.env.RGOS_SCREENSHOTS) {
      await second
        .getByText('Notifications', { exact: true })
        .evaluate((el) => el.scrollIntoView({ block: 'start' }))
      await second.screenshot({
        path: process.env.RGOS_SCREENSHOTS + '/alerts-desktop.png',
        animations: 'disabled',
      })
    }
    await update('muted', 'paused')
    await update('other-chat', 'done', 'alpha')
    await expect.poll(() => displayed.length).toBe(5)
    assert.equal(displayed.at(-1).title, 'RGOS · Private alpha')
    assert.equal(displayed.at(-1).data.notification_id, 'alpha')
    await mute(second, 'beta').click()
    await expect(mute(page, 'beta')).not.toBeChecked()
    await names(page).click()
    await expect(names(second)).not.toBeChecked()
    await update('unmuted', 'done')
    await expect.poll(() => displayed.length).toBe(6)
    assert.equal(displayed.at(-1).title, 'RGOS')
    assert.equal(displayed.at(-1).data.notification_id, 'beta')
    assert.doesNotMatch(JSON.stringify(displayed.at(-1)), /Private|intermediate|draft|reply/i)
    data.threads.push({
      id: 'film',
      title: 'Film',
      group: true,
      botIds: ['alpha', 'beta'],
      updatedAt: Date.now(),
    })
    const answers = bots.map((b, i) => ({ botId: b.id, messageId: 'result-' + i }))
    data.runs.push({
      id: 'separate',
      threadId: 'film',
      createdAt: Date.now(),
      status: 'done',
      alertTargets: answers,
    })
    data.messages.push(
      ...answers.map(({ botId, messageId }) => ({
        botId,
        id: messageId,
        threadId: 'film',
        runId: 'separate',
        text: 'Sensitive ' + botId,
        createdAt: Date.now(),
        status: 'done',
      })),
    )
    await update()
    await expect.poll(() => displayed.length).toBe(8)
    const replies = displayed.splice(-2)
    assert.equal(new Set(replies.map((n) => n.tag)).size, 2)
    for (const n of replies) {
      assert.equal(n.title, 'RGOS')
      assert.equal(n.data.notification_id, 'film')
      assert.doesNotMatch(JSON.stringify(n), /Film|Sensitive|alpha|beta/)
    }
    await names(page).click()
    await expect(names(second)).toBeChecked()
    data.runs.push({
      id: 'silent',
      threadId: 'film',
      createdAt: Date.now(),
      status: 'done',
      alertTargets: [],
    })
    data.runs.push({
      id: 'named-bot',
      threadId: 'film',
      createdAt: Date.now(),
      status: 'done',
      alertTargets: [{ botId: 'beta', messageId: 'result-2' }],
    })
    data.messages.push({
      botId: 'beta',
      id: 'result-2',
      threadId: 'film',
      runId: 'named-bot',
      text: 'Sensitive other',
      createdAt: Date.now(),
      status: 'done',
    })
    await update()
    await expect.poll(() => displayed.length).toBe(7)
    const named = displayed.pop()
    assert.equal(named.title, 'RGOS · Private beta · Film')
    assert.doesNotMatch(JSON.stringify(named), /Sensitive/)
    await names(page).click()
    await expect(names(second)).not.toBeChecked()
    await chats(page).click()
    await expect(mute(page, 'beta')).toHaveCount(0)
    await page.keyboard.press('Escape')
    await second.close()
    await expect.poll(() => listeners.size).toBe(1)
    const worker = context.serviceWorkers()[0]
    // Deliver a synthetic click through the real worker. Focus may be denied
    // by headless Chrome, but the existing window must select the right chat.
    const click = (target) =>
      worker.evaluate(async (data) => {
        const work = []
        let closed = 0
        const event = new Event('notificationclick')
        Object.assign(event, {
          notification: { data, close: () => closed++ },
          waitUntil: (task) => work.push(task),
        })
        self.dispatchEvent(event)
        await Promise.all(work)
        return closed
      }, target.data)
    for (const n of replies) {
      assert.equal(await click(n), 1)
      await expect(page).toHaveURL(url + '/n/film#m-' + n.data.message_id)
      const bot = n.data.message_id === 'result-0' ? 'alpha' : 'beta'
      await expect(page.locator('article[aria-current="location"]')).toContainText('Sensitive ' + bot)
    }
    assert.equal(await click(displayed[1]), 1)
    await expect(page).toHaveURL(url + '/n/beta#m-msg-1')
    await expect(page.locator('.who strong')).toHaveText('Private beta')
    assert.equal(await click(test), 1)
    await expect(page).toHaveURL(url + '/n/alpha')
    await expect(page.locator('.composer textarea')).toHaveValue('Unsent draft')
    // A tap during a cold authenticated reload used to be sent to a tab
    // that didn't register a message listener until the snapshot arrived.
    const release = Promise.withResolvers()
    await page.route(
      '**/api/state*',
      async (route) => {
        await release.promise
        await route.continue()
      },
      { times: 1 },
    )
    try {
      await Promise.all([
        page.waitForRequest('**/api/state*', { timeout: 8000 }),
        page.reload({ waitUntil: 'domcontentloaded' }),
      ])
      await page.evaluate(() => {
        navigator.serviceWorker.addEventListener('message', (e) => {
          if (e.data?.kind === 'rgos-open-chat') window.observedChat = e.data.id
        })
      })
      assert.equal(await click(displayed[1]), 1)
      await expect.poll(() => page.evaluate(() => window.observedChat)).toBe('beta')
      await expect(page.locator('.who strong')).toHaveCount(0)
    } finally {
      release.resolve()
    }
    await expect(page).toHaveURL(url + '/n/beta#m-msg-1')
    await expect(page.locator('.who strong')).toHaveText('Private beta')
    await settings(page)
    await expect(toggle(page)).toBeChecked()
    await names(page).click()
    await expect(names(page)).toBeChecked()
    await toggle(page).click()
    await expect(toggle(page)).not.toBeChecked()
    await expect(testAlert).toHaveCount(0)
    await expect(names(page)).toHaveCount(0)
    await expect(chats(page)).toHaveCount(0)
    await toggle(page).click()
    await expect(names(page)).not.toBeChecked()
    await toggle(page).click()
    await expect(toggle(page)).not.toBeChecked()
    await expect.poll(() => listeners.size).toBe(1)
    await update('opted-out', 'done')
    await page.evaluate(() => {
      localStorage.setItem('fixture.permission', 'denied')
      window.dispatchEvent(new Event('focus'))
    })
    await expect(toggle(page)).toBeDisabled()
    await expect(page.getByRole('dialog')).toContainText('Notifications are blocked')
    assert.equal(displayed.length, 6)
    assert.equal(await page.evaluate(() => window.prompts), 0)
    assert.equal(
      requests.some((path) => path.includes('push')),
      false,
    )
    assert.deepEqual(errors, [])
    console.log(
      'PASS  Local alerts, permission and retry, two-tab name and mute settings, final states, chat click, drafts and opt-out.',
    )
  } finally {
    await context.close()
    server.closeAllConnections()
    server.close()
  }
}
