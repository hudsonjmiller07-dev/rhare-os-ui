// Run against the production app and a disposable SQLite database. Every
// provider is synthetic. No login, model run or remote request is allowed.
import { chromium, expect, webkit } from '@playwright/test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createApp } from '../../rgos/server/http.mjs'
import { createRuntime } from '../../rgos/server/runtime.mjs'
import { PROVIDERS } from '../../rgos/server/providers.mjs'

const listeners = new Set()
let delayEvents = false,
  calls = 0
function sync() {
  if (!delayEvents) for (const notify of listeners) notify()
}
const runtime = createRuntime({
  path: ':memory:',
  memoryOptions: { env: {} },
  availability: async () => Object.fromEntries(PROVIDERS.map((id) => [id, { ready: id === 'chatgpt' }])),
  runWithFallback: () => {
    calls++
    assert.fail('The org chart must never invoke a model')
  },
  onChange: sync,
})
const server = createApp({
  runtime,
  subscribe(fn) {
    listeners.add(fn)
    return () => listeners.delete(fn)
  },
  push: { publicKey: null },
  dist: process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url)),
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
const useWK = process.env.RGOS_WEBKIT === '1'
const desktop = { width: 1400, height: 940 }
const phone = { width: 390, height: 844 }
const compact = { width: 320, height: 640 }
const privateBrief = 'Internal review checklist'
let browser, page
try {
  async function bot(name, roleTitle, icon, color, order = ['chatgpt']) {
    const data = await runtime.action({
      type: 'createBot',
      name,
      roleTitle,
      order,
      instructions: privateBrief,
      appearance: icon ? { icon, color, shape: 'Circle', version: null, confirmed: true } : undefined,
    })
    return { ...data, name, roleTitle }
  }
  const line = (person, manager, previous = null) => ({
    type: 'setReportingLine',
    botId: person.botId,
    reportsTo: manager?.botId ?? null,
    expected: previous?.botId ?? null,
  })
  const link = (...args) => runtime.action(line(...args))
  const atlas = await bot('Atlas', 'Creative director', 'Orbit', '#3064d8')
  const nova = await bot('Nova', 'Art director', 'Nova', '#763ded', ['claude'])
  const iris = await bot('Iris', 'Visual designer', 'Bloom', '#b82261')
  const echo = await bot('Echo', 'Sound designer', 'Signal', '#0c8eac', ['gemini', 'chatgpt'])
  const scout = await bot('Scout', 'Research lead', 'Scout', '#26804d')
  const piper = await bot('Piper', 'Copy editor', 'Sail', '#e16b16')
  const lux = await bot('Lux', 'Independent producer', 'Sunbeam', '#b17a0e')
  const group = await runtime.action({
    type: 'createGroup',
    title: 'Launch film',
    botIds: [nova.botId, iris.botId, piper.botId],
  })
  const initial = await runtime.snapshot()
  for (const [person, manager] of [
    [nova, atlas],
    [iris, nova],
    [echo, nova],
    [scout, atlas],
    [piper, scout],
  ])
    await link(person, manager)
  browser = useWK
    ? await webkit.launch({ headless: true })
    : await chromium.launch({ headless: true })
  page = await browser.newPage({
    viewport: desktop,
    hasTouch: true,
    serviceWorkers: 'block',
    reducedMotion: 'reduce',
  })
  page.setDefaultTimeout(7500)
  const errors = [],
    posted = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.route('**/*', (route) => {
    const req = route.request()
    const url = new URL(req.url())
    // Drafts are kept by default. Their key request carries no text or files.
    if (req.url() === origin + '/api/draft-recovery' && req.postData() === '{"action":"unlock"}')
      return route.continue()
    if (url.origin !== origin) {
      errors.push('Unexpected external request')
      return route.abort()
    }
    if (req.method() === 'POST') posted.push([url.pathname, req.postDataJSON()])
    return route.continue()
  })
  const dialog = page.getByRole('dialog')
  const button = (name, root = dialog) => root.getByRole('button', { name, exact: true })
  const groups = button('Groups')
  const reports = button('Reporting lines')
  const tree = dialog.locator('.team-reporting')
  const rows = tree.locator('.team-report-row')
  const search = dialog.getByRole('searchbox', { name: 'Search reporting lines' })
  const groupSearch = dialog.getByRole('searchbox', { name: 'Search bots and groups' })
  const draft = page.getByLabel('Message', { exact: true })
  const chat = (person) => button('Open chat with ' + person.name, tree)
  const edit = (person) => button('Edit manager for ' + person.name, tree)
  const collapse = (person) => button('Collapse reports for ' + person.name, tree)
  const expand = (person) => button('Expand reports for ' + person.name, tree)
  const picker = (person) => dialog.getByRole('combobox', { name: 'Manager for ' + person.name, exact: true })
  const save = button('Save manager')
  const cancel = button('Cancel')
  const alert = dialog.getByRole('alert')
  async function chart() {
    await expect(draft).toBeVisible()
    await page.keyboard.press('Control+,')
    await button('Bots', dialog.getByRole('navigation')).click()
    await expect(groups).toHaveAttribute('aria-pressed', 'true')
    await expect(reports).toHaveAttribute('aria-pressed', 'false')
    await reports.press('Enter')
    await expect(reports).toHaveAttribute('aria-pressed', 'true')
    await expect(search).toHaveValue('')
    await expect(groupSearch).toHaveCount(0)
    await expect(tree).toBeVisible()
  }
  async function capture(label) {
    const overflow = await dialog.evaluate((el) =>
      [
        el,
        ...el.querySelectorAll(
          '.rp-body,.rp-page,.team-reporting,.team-report-row,.team-reporting button,.team-reporting form',
        ),
      ]
        .filter((item) => item.clientWidth && item.scrollWidth > item.clientWidth + 1)
        .map((item) => [item.className, item.clientWidth, item.scrollWidth]),
    )
    assert.deepEqual(overflow, [], label)
    await expect(tree).not.toContainText(privateBrief)
    if (process.env.RGOS_SCREENSHOTS)
      await page.screenshot({
        path: join(process.env.RGOS_SCREENSHOTS, 'reporting-' + label + '.png'),
        animations: 'disabled',
      })
  }
  // Check after the dialog's own focus restoration runs. A transient focus
  // on the right button can otherwise hide a jump back to the whole popup.
  async function restored(person) {
    await expect(edit(person)).toBeFocused()
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    )
    await expect(edit(person)).toBeFocused()
  }
  async function manager(person) {
    const entry = (await runtime.snapshot()).bots.find((b) => b.id === person.botId)
    return entry.reportsTo ?? null
  }
  async function choose(person, selected, previous) {
    await edit(person).press('Enter')
    const select = picker(person)
    await expect(select).toBeFocused()
    await expect(select).toHaveValue(previous?.botId ?? '')
    await expect(save).toBeDisabled()
    await select.selectOption(selected?.botId ?? '')
    await expect(save).toBeEnabled()
  }
  async function change(person, selected, previous) {
    await choose(person, selected, previous)
    await save.press('Enter')
    await expect(picker(person)).toHaveCount(0)
    await expect(edit(person)).toContainText(selected ? 'Reports to ' + selected.name : 'No manager')
    assert.equal(await manager(person), selected?.botId ?? null)
    assert.deepEqual(posted.at(-1), ['/api/action', line(person, selected, previous)])
  }
  const url = (person) => origin + '/n/' + person.threadId
  const notes = 'Storyboard for the launch film'
  await page.goto(url(atlas))
  await draft.fill(notes)
  await chart()
  await expect(rows).toHaveCount(7)
  await expect(edit(iris)).toContainText('Reports to Nova')
  await expect(chat(nova)).toContainText(nova.roleTitle)
  await expect(edit(lux)).toContainText('No manager')
  await reports.click()
  await capture('desktop')
  await page.setViewportSize(phone)
  await capture('phone')

  // Both the picker and the host must reject circular reporting lines.
  await edit(atlas).tap()
  await expect(picker(atlas).locator('option')).toHaveCount(2)
  assert.deepEqual(
    await picker(atlas)
      .locator('option')
      .evaluateAll((opts) => opts.map((o) => o.value).sort()),
    ['', lux.botId],
  )
  await picker(atlas).selectOption(lux.botId)
  await cancel.tap()
  await restored(atlas)
  assert.equal(posted.length, 0)
  await choose(nova, scout, atlas)
  await expect(save).toBeInViewport({ ratio: 0.95 })
  await capture('edit-phone')
  await picker(nova).press('Escape')
  await restored(nova)
  assert.equal(posted.length, 0)
  const state = await page.request.get(origin + '/api/state')
  const { csrf } = await state.json()
  for (const [invalid, message] of [
    [atlas, /itself/i],
    [iris, /cycle/i],
  ]) {
    const result = await page.request.post(origin + '/api/action', {
      headers: { Origin: origin, 'X-CSRF-Token': csrf },
      data: line(atlas, invalid),
    })
    assert.equal(result.status(), 400)
    assert.match((await result.json()).error, message)
    assert.equal(await manager(atlas), null)
  }

  // Collapsing a subtree is local. Search expands its matching path and
  // clearing it restores the collapse without losing the current draft.
  await collapse(nova).press('Space')
  await expect(rows).toHaveCount(5)
  await expect(chat(iris)).toHaveCount(0)
  await search.fill('  ViSuaL desiGNer ')
  await expect(rows).toHaveCount(3)
  for (const person of [atlas, nova, iris]) await expect(chat(person)).toBeVisible()
  await expect(chat(echo)).toHaveCount(0)
  await search.fill('Visual')
  await expect(rows).toHaveCount(3)
  await capture('search-phone')
  await search.press('Escape')
  await expect(search).toHaveValue('')
  await expect(rows).toHaveCount(5)
  await expand(nova).tap()
  await expect(rows).toHaveCount(7)
  await search.fill(privateBrief)
  await expect(rows).toHaveCount(0)
  await search.fill('  pIPer ')
  await expect(rows).toHaveCount(3)
  await expect(chat(piper)).toBeVisible()
  await groups.press('Space')
  await expect(groupSearch).toHaveValue('')
  const openGroup = button('Open group Launch film')
  await expect(openGroup).toBeVisible()
  await groupSearch.fill('film')
  await reports.tap()
  await expect(search).toHaveValue('')
  await expect(rows).toHaveCount(7)
  assert.equal(posted.length, 0)

  // Reparent a whole branch under a collapsed manager, then detach and
  // restore it. Its reports, roles, group membership and permissions persist.
  await page.setViewportSize(desktop)
  await collapse(scout).click()
  await change(nova, scout, atlas)
  await restored(nova)
  await expect(rows).toHaveCount(7)
  await expect(chat(iris)).toHaveAccessibleDescription(/Visual designer.*Reports to Nova/)
  await expect(collapse(scout)).toHaveText('2')
  await capture('moved')
  await change(nova, null, scout)
  await expect(edit(echo)).toContainText('Reports to Nova')
  await collapse(nova).click()
  await expect(rows).toHaveCount(5)
  await expand(nova).click()
  await change(nova, atlas, null)

  // Conflicting save before the update reaches this browser. Don't mock the
  // POST or the runtime. Only withhold the event from this fixture briefly.
  await choose(iris, scout, nova)
  delayEvents = true
  await link(iris, echo, nova)
  const response = page.waitForResponse(origin + '/api/action')
  await save.click()
  assert.equal((await response).status(), 400)
  assert.deepEqual(posted.at(-1), ['/api/action', line(iris, scout, nova)])
  await expect(alert).toContainText(/changed/i)
  assert.equal(await manager(iris), echo.botId)
  delayEvents = false
  sync()
  await expect(save).toBeDisabled()
  await expect(edit(iris)).toContainText('Reports to Echo')
  await cancel.click()
  await restored(iris)

  // Conflict delivered while the form is open. Prevent this second write
  // entirely, then allow an explicit fresh decision after reopening.
  await choose(iris, scout, echo)
  await link(iris, nova, echo)
  await expect(alert).toContainText(/changed/i)
  await expect(save).toBeDisabled()
  await expect(picker(iris)).toBeDisabled()
  await capture('changed')
  await cancel.press('Enter')
  await restored(iris)
  assert.equal(posted.length, 4)
  await change(iris, scout, nova)
  await change(iris, nova, scout)

  // Reporting and groups are independent. Navigation must take the owner's
  // existing draft along only when returning to its own chat.
  await chat(iris).press('Enter')
  await expect(page).toHaveURL(url(iris))
  await expect(dialog).toHaveCount(0)
  await expect(draft).toHaveValue('')
  await chart()
  await chat(atlas).click()
  await expect(page).toHaveURL(url(atlas))
  await expect(draft).toHaveValue(notes)
  await chart()
  await groups.press('Enter')
  await openGroup.press('Enter')
  await expect(page).toHaveURL(url(group))
  await expect(draft).toHaveValue('')
  const current = await runtime.snapshot()
  assert.deepEqual(current.threads, initial.threads)
  assert.deepEqual(
    current.bots.map(({ reportsTo: _reportsTo, ...profile }) => profile),
    initial.bots,
  )
  assert.equal(posted.length, 6)

  // Populate the remaining 43 bots through actual server actions. Searching
  // a leaf 46 levels down exercises the deepest branch without its siblings.
  await page.goto('about:blank')
  let previous = piper
  let last
  for (let i = 1; i <= 43; i++) {
    const name =
      i === 43 ? 'Storyboard' + 'X'.repeat(54) : i === 42 ? 'Production' + 'Y'.repeat(54) : 'Artist ' + i
    const role = i === 43 ? 'Localization' + 'Z'.repeat(36) : undefined
    const person = await bot(name, role)
    await link(person, previous)
    if (i === 43) last = person
    else previous = person
  }
  await page.goto(url(atlas))
  await chart()
  const deepest = rows.filter({ has: page.getByRole('button', { name: 'Open chat with ' + last.name }) })
  for (const size of [compact, desktop]) {
    await page.setViewportSize(size)
    await expect(rows).toHaveCount(50)
    await expect(deepest).toHaveAttribute('aria-level', '46')
    await expect(chat(last)).toContainText(last.roleTitle)
    await collapse(scout).press('Space')
    await expect(rows).toHaveCount(6)
    await search.fill('  LOCALization ')
    await expect(rows).toHaveCount(46)
    await expect(chat(iris)).toHaveCount(0)
    await expect(chat(last)).toHaveCount(1)
    await expect(chat(atlas)).toHaveCount(1)
    await edit(last).scrollIntoViewIfNeeded()
    await expect(edit(last)).toBeInViewport({ ratio: 0.95 })
    await capture('deep-' + size.width)
    await edit(last).press('Enter')
    await expect(picker(last)).toHaveValue(previous.botId)
    await expect(picker(last).locator('option')).toHaveCount(50)
    await expect(picker(last)).toBeInViewport({ ratio: 0.95 })
    await capture('deep-edit-' + size.width)
    await picker(last).press('Escape')
    await restored(last)
    await search.fill('storyboard')
    await expect(rows).toHaveCount(46)
    await edit(atlas).press('Enter')
    // Hidden descendants must not become manager choices during search.
    await expect(picker(atlas).locator('option')).toHaveCount(2)
    await cancel.press('Space')
    await search.press('Escape')
    await expect(rows).toHaveCount(6)
    await expand(scout).press('Enter')
    await expect(rows).toHaveCount(50)
  }
  await page.setViewportSize(compact)
  await edit(last).tap()
  await picker(last).selectOption(lux.botId)
  await save.tap()
  await expect(deepest).toHaveAttribute('aria-level', '2')
  await expect(edit(last)).toContainText('Reports to Lux')
  assert.equal(await manager(last), lux.botId)
  await chat(last).tap()
  await expect(dialog).toHaveCount(0)
  await expect(page).toHaveURL(url(last))
  await page.reload()
  await chart()
  await expect(edit(last)).toContainText('Reports to Lux')
  await expect(rows).toHaveCount(50)
  assert.deepEqual(posted.at(-1), ['/api/action', line(last, lux, previous)])
  assert.equal(posted.length, 7)
  assert.equal(calls, 0)
  assert.equal((await runtime.snapshot()).messages.length, 0)
  assert.deepEqual(errors, [])
  console.log(
    'PASS  Reporting lines, 50 bots, 46 levels, move/detach, cycle rejection, concurrent edits, keyboard and chat isolation · ' +
      (useWK ? 'WebKit' : 'Chrome'),
  )
} catch (error) {
  console.error(
    (
      await page
        ?.getByRole('dialog')
        .innerText({ timeout: 1000 })
        .catch(() => '')
    )?.slice(-650),
  )
  throw error
} finally {
  await page?.close().catch(() => {})
  await browser?.close()
  server.closeAllConnections()
  server.close()
  runtime.close()
}
