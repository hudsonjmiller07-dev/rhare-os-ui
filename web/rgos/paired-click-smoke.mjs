// Exercise the installed worker's push and click handlers using the actual
// payload emitted by the disposable paired fixture. No OS alerts are shown.
import { expect } from '@playwright/test'
import assert from 'node:assert/strict'

export async function pairedClick({ page, button, push, sent }) {
  const origin = new URL(page.url()).origin
  const draft = page.locator('.composer textarea')
  const remove = button('Remove timeline.txt')
  const worker = page.context().serviceWorkers()[0]
  const start = await page.evaluateHandle(() => document)
  const verifyPage = async () => assert.equal(await start.evaluate((original) => original === document), true)
  const click = async (payload) => {
    const outcome = await worker.evaluate(async (message) => {
      const work = []
      let closed = 0
      let data
      const waitUntil = (task) => work.push(task)
      const old = ServiceWorkerRegistration.prototype.showNotification
      ServiceWorkerRegistration.prototype.showNotification = async (_, opts) => {
        data = opts.data
      }
      try {
        self.dispatchEvent(Object.assign(new Event('push'), { data: { json: () => message }, waitUntil }))
        await Promise.all(work)
      } finally {
        ServiceWorkerRegistration.prototype.showNotification = old
      }
      self.dispatchEvent(
        Object.assign(new Event('notificationclick'), {
          notification: { data, close: () => closed++ },
          waitUntil,
        }),
      )
      await Promise.all(work)
      return { closed, id: data?.notification_id }
    }, payload)
    assert.equal(outcome.closed, 1)
    const requested = payload.data?.notification_id
    assert.equal(
      outcome.id,
      typeof requested === 'string' && /^[\w-]{1,128}$/.test(requested) ? requested : null,
    )
    await verifyPage()
  }
  await page.keyboard.press('Escape')
  await button('Other').tap()
  await draft.fill('Unsent shot list')
  await page
    .getByLabel('Choose attachments')
    .setInputFiles({ name: 'timeline.txt', mimeType: 'text/plain', buffer: Buffer.from('Draft only') })
  await expect(remove).toBeVisible()
  // A test notification and invalid target never navigate the current app.
  await click({ title: 'RGOS', body: 'Test' })
  await click({ title: 'RGOS', data: { notification_id: '../not-a-chat' } })
  await expect(page).toHaveURL(origin + '/n/thread-2')
  await expect(draft).toHaveValue('Unsent shot list')
  assert.equal((await push.notify({ threadId: 'thread-1', runId: 'tap', status: 'done' })).sent, 1)
  const target = sent.at(-1)
  assert.equal(target.data.notification_id, 'thread-1')
  await click(target)
  await expect(page).toHaveURL(origin + '/n/thread-1')
  await expect(draft).toHaveValue('')
  await expect(remove).toHaveCount(0)
  // A second agent can finish while the first agent's alert is open.
  // Both private notices must still lead to the right conversation.
  const second = { threadId: 'thread-2', runId: 'tap-other', status: 'paused', label: 'Other' }
  assert.equal((await push.notify(second)).sent, 1)
  const another = sent.at(-1)
  assert.equal(another.title, 'RGOS')
  assert.notEqual(another.tag, target.tag)
  await click(another)
  await expect(page).toHaveURL(origin + '/n/thread-2')
  await expect(draft).toHaveValue('Unsent shot list')
  await expect(remove).toBeVisible()
  await click(target)
  await expect(page).toHaveURL(origin + '/n/thread-1')
  await page.goBack()
  await expect(draft).toHaveValue('Unsent shot list')
  await expect(remove).toBeVisible()
  await verifyPage()

  // Tapping a notice while editing must not discard the modal's work.
  await remove.tap()
  await button('Chat tools').tap()
  await page.getByRole('menuitem', { name: 'Schedule message', exact: true }).tap()
  const schedule = page.getByRole('dialog', { name: 'Schedule message' })
  const message = schedule.getByRole('textbox', { name: 'Message', exact: true })
  await message.fill('Only in this editor')
  assert.equal(
    (
      await push.notify({
        threadId: 'thread-1',
        runId: 'deferred',
        status: 'done',
        messageId: 'selected-message',
        speaker: 'Fixture',
        label: 'Film',
      })
    ).sent,
    1,
  )
  const specific = sent.at(-1)
  assert.equal(specific.title, 'RGOS')
  assert.equal(specific.data.message_id, 'selected-message')
  await click(specific)
  await expect(message).toHaveValue('Only in this editor')
  await page.keyboard.press('Escape')
  await button('Open Fixture').tap()
  await expect(page).toHaveURL(origin + '/n/thread-1#m-selected-message')
  await page.goBack()
  await expect(draft).toHaveValue('Unsent shot list')
  await verifyPage()
  await start.dispose()
  await draft.fill('')
  await button('Conversations').tap()
  await button('Settings').tap()
  await expect(page.getByRole('switch', { name: 'Task alerts' })).toBeChecked()
  console.log(
    'PASS paired task alert click, test and invalid targets, unsent file and text, no reload, editor preserved.',
  )
}
