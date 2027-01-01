// Exercise the production app using only the keyboard and an isolated,
// in-memory workspace. No external services, devices or user profiles.
import AxeBuilder from '@axe-core/playwright'
import { chromium, expect, webkit } from '@playwright/test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { createApp } from '../../rgos/server/http.mjs'
import { createRuntime } from '../../rgos/server/runtime.mjs'
import { PROVIDERS } from '../../rgos/server/providers.mjs'

const listeners = new Set()
const runtime = createRuntime({
  path: ':memory:',
  memoryOptions: { env: {} },
  availability: async () => Object.fromEntries(PROVIDERS.map((id) => [id, { ready: true }])),
  runWithFallback: async ([provider]) => ({ provider, text: 'Accessibility fixture reply.', attempts: [] }),
  onChange: () => listeners.forEach((fn) => fn()),
})
const server = createApp({
  runtime,
  subscribe(fn) {
    listeners.add(fn)
    return () => listeners.delete(fn)
  },
  dist: process.env.RGOS_TEST_DIST ?? fileURLToPath(new URL('../../rgos/dist', import.meta.url)),
  push: { publicKey: null },
  phone: { active: () => false, action: () => ({ state: 'missing' }) },
  computer: () => ({configured:true,host:'Hetzner',name:'Test',memory:1000,available:500,cores:1,os:'Linux',uptime:60}),
  subscriptions: {
    status: () => ({
      canLaunch: false,
      providers: PROVIDERS.map((id) => ({
        id,
        client: id,
        installed: false,
        enabled: false,
        managed: true,
        model: '',
        needsModel: false,
        installUrl: 'https://example.invalid/',
      })),
    }),
  },
})
const issues = []
let browser
try {
  const long = 'W'.repeat(64)
  const createBot = (name) => runtime.action({ type: 'createBot', name, order: PROVIDERS })
  const first = await createBot(long)
  const second = await createBot('Writer')
  const group = await runtime.action({
    type: 'createGroup',
    title: 'M'.repeat(100),
    botIds: [first.botId, second.botId],
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  const wk = process.env.RGOS_WEBKIT === '1'
  browser = await (wk ? webkit : chromium).launch({ headless: true })
  for (const width of [320, 1440]) {
    const mobile = width === 320
    const context = await browser.newContext({
      viewport: { width, height: mobile ? 568 : 900 },
      isMobile: mobile,
      hasTouch: mobile,
      reducedMotion: 'reduce',
      serviceWorkers: 'block',
    })
    await context.route('**/*', (route) => {
      if (new URL(route.request().url()).origin === origin) return route.continue()
      issues.push(width + ' external network request')
      return route.abort()
    })
    const page = await context.newPage()
    page.setDefaultTimeout(5000)
    page.on('pageerror', (e) => issues.push(width + ' ' + e.message))
    const press = (key) => page.keyboard.press(key)
    const button = (name, root = page) => root.getByRole('button', { name, exact: true })
    const menu = page.getByRole('menu')
    const dialog = page.getByRole('dialog')
    const field = page.getByRole('textbox', { name: 'Message', exact: true })
    const focused = (element) => element.evaluate((el) => el === document.activeElement)
    // Stock macOS WebKit uses Option-Tab for full keyboard access.
    // The native app enables tabFocusesLinks in its own WKWebView.
    const nextControl = wk && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab'
    async function reach(element, key = nextControl) {
      await element.waitFor()
      for (let i = 0; i < 55; i++) {
        if (await focused(element)) return
        await press(key)
      }
      assert.fail(width + ' keyboard could not reach ' + element)
    }
    async function activate(element, key = 'Enter') {
      await reach(element)
      await press(key)
    }
    async function inspect(label) {
      await page.evaluate(async () => {
        await document.fonts.ready
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      })
      const geometry = await page.evaluate(() => {
        const issues = []
        for (const el of document.querySelectorAll(
          'html,.workspace,.roster,.rail-list,.chat-head,.composer,.menu,.stream,.rp-popup,.rp-page,.rp-heading,.rp-body,.rp-row,.finder-bar,.matches,.overlay-body,.rp-rail,.media-panel,.st-start,[role="dialog"]',
        )) {
          const r = el.getBoundingClientRect()
          if (!r.width || !r.height) continue
          if (el.scrollWidth > el.clientWidth + 1)
            issues.push([el.className || el.tagName, el.clientWidth, el.scrollWidth])
          if (r.x < -1 || r.right > window.innerWidth + 1)
            issues.push([el.className, 'clipped', r.x, r.right])
        }
        return issues
      })
      if (geometry.length) issues.push([width, label, 'overflow', geometry])
      // Base UI uses invisible Tab sentinels to redirect focus out of portals.
      // Check the actual landing target with Tab/Shift+Tab below.
      // One frame, no cross-origin iframes. Run axe in that frame to avoid
      // creating a second browser page for each screen.
      const { violations } = await new AxeBuilder({ page })
        .setLegacyMode()
        .exclude('span[data-base-ui-focus-guard]')
        .withRules([
          'button-name',
          'label',
          'select-name',
          'link-name',
          'input-button-name',
          'aria-input-field-name',
          'aria-toggle-field-name',
          'aria-command-name',
          'aria-dialog-name',
          'aria-required-attr',
          'aria-valid-attr-value',
          'aria-hidden-focus',
          'nested-interactive',
          'tabindex',
          'aria-required-children',
          'aria-required-parent',
        ])
        .analyze()
      for (const { id, nodes } of violations)
        issues.push([width, label, id, ...nodes.map((n) => [n.target, n.html.slice(0, 130)])])
      if (process.env.RGOS_SCREENSHOTS)
        await page.screenshot({
          path: process.env.RGOS_SCREENSHOTS + '/a11y-' + width + '-' + label + '.png',
          animations: 'disabled',
        })
    }
    async function close() {
      await press('Escape')
      await expect(dialog).toHaveCount(0)
    }
    async function openMenu(trigger) {
      await activate(trigger)
      await expect(menu).toBeVisible()
      await press('Home')
      await expect(menu.getByRole('menuitem').first()).toBeFocused()
    }
    async function choose(name) {
      const target = menu.getByRole('menuitem', { name, exact: true })
      await reach(target, 'ArrowDown')
      await press('Enter')
      await expect(menu).toHaveCount(0)
    }
    async function menuCheck(trigger, label) {
      await openMenu(trigger)
      await press('End')
      await expect(menu.getByRole('menuitem').last()).toBeFocused()
      if (label === 'more') {
        for (const name of ['Create visuals', 'Video studio', 'Video exports'])
          await expect(menu.getByRole('menuitem', { name, exact: true })).toHaveCount(0)
      }
      await inspect(label)
      await press('Escape')
      await expect(menu).toHaveCount(0)
      await expect(trigger).toBeFocused()
      if (label === 'more') {
        for (const key of ['Tab', 'Shift+Tab']) {
          await openMenu(trigger)
          await press(key)
          await expect(menu).toHaveCount(0)
          await expect(key === 'Tab' ? field : trigger).toBeFocused()
        }
      }
    }
    await page.goto(origin + '/n/' + first.threadId)
    await field.waitFor()
    await inspect('chat')
    await reach(field)
    await page.keyboard.type('Keyboard fixture ' + width)
    const replies = page.getByRole('log').getByText('Accessibility fixture reply.', { exact: true })
    const beforeSend = await replies.count()
    await press('Control+Enter')
    // The second width opens the same conversation. Await its own reply
    // and acknowledgement before testing enabled keyboard menu actions.
    await expect(replies).toHaveCount(beforeSend + 1)
    await expect(field).toBeEditable()
    await expect(field).toHaveValue('')
    await menuCheck(button('Message actions').first(), 'message-actions')
    await menuCheck(button('Chat tools'), 'share')
    await openMenu(button('Chat tools'))
    await choose('Chat files')
    await expect(dialog).toHaveAccessibleName('Chat files')
    await inspect('chat-files')
    await close()
    await expect(button('Chat tools')).toBeFocused()
    await menuCheck(button('Model for this message'), 'model')
    await menuCheck(button('More actions'), 'more')
    await reach(field)
    await page.keyboard.type('Preserve this draft')
    for (const [action, title] of [
      ['Draw'],
      ['Record voice note', 'Voice note'],
      ['Voice mode'],
      ['Read a document'],
      ['Add from apps'],
      ['Shared computer', 'Connect apps'],
      ['Connect apps'],
      ['Routines'],
    ]) {
      // The second open often mounts synchronously after the lazy import.
      // In both cases the menu item disappears before the dialog closes.
      for (let attempt = 0; attempt < 2; attempt++) {
        const more = button('Chat tools')
        await openMenu(more)
        await choose(action)
        await expect(dialog).toHaveAccessibleName(title || action)
        if (action === 'Shared computer')
          await dialog.getByRole('heading', { name: 'Computer', exact: true }).waitFor()
        await expect.poll(() => dialog.evaluate((el) => el.contains(document.activeElement))).toBe(true)
        if (!attempt) await inspect(action.replaceAll(' ', '-'))
        await close()
        await expect(more, action + ' should restore focus on close ' + (attempt + 1)).toBeFocused()
        await expect(field).toHaveValue('Preserve this draft')
      }
    }
    await press('Control+,')
    await expect(dialog).toHaveAccessibleName('General')
    await inspect('General')
    const theme = dialog.getByRole('combobox', { name: 'Theme' })
    await activate(theme)
    await expect(page.getByRole('listbox')).toBeVisible()
    await press('End')
    await press('Enter')
    await expect(theme).toBeFocused()
    const spell = dialog.getByRole('switch', { name: 'Check spelling while typing' })
    const previous = await spell.getAttribute('aria-checked')
    await activate(spell, 'Space')
    await expect(spell).toHaveAttribute('aria-checked', String(previous !== 'true'))
    for (const tab of ['Account', 'Usage', 'Permissions', 'Connections', 'Bots']) {
      await activate(button(tab, dialog.getByRole('navigation')))
      await expect(dialog).toHaveAccessibleName(tab)
      await inspect(tab)
    }
    await activate(button('New bot', dialog))
    await expect(dialog).toHaveAccessibleName('New bot')
    await inspect('new-bot')
    await activate(button('Edit avatar', dialog))
    await page.locator('#avatar-options').waitFor()
    await inspect('avatar-picker')
    await activate(button('More styles', dialog))
    await button('Design avatar', dialog).waitFor()
    await inspect('avatar')
    await close()
    await press('Control+k')
    const find = page.getByRole('combobox', { name: 'Search chats' })
    await expect(find).toBeFocused()
    await press('ArrowDown')
    await expect(find).toHaveAttribute('aria-activedescendant', 'result-1')
    await press('ArrowUp')
    await expect(find).toHaveAttribute('aria-activedescendant', 'result-0')
    await inspect('search')
    await page.keyboard.type('z'.repeat(100))
    await expect(page.locator('.empty-match')).toBeVisible()
    await inspect('no-match')
    await close()
    // A composer tool has its own modal. Workspace shortcuts must not
    // mount another dialog behind it or discard the draft by changing chats.
    await openMenu(button('Chat tools'))
    await choose('Draw')
    await expect(dialog).toHaveAccessibleName('Draw')
    for (const key of ['Control+,', 'Control+k', 'Control+2']) {
      await press(key)
      await expect(page.locator('dialog[open],[role=dialog]')).toHaveCount(1)
      await expect(dialog).toHaveAccessibleName('Draw')
    }
    await expect(page).toHaveURL(origin + '/n/' + first.threadId)
    await close()
    await expect(field).toHaveValue('Preserve this draft')
    if (mobile) await activate(button('Conversations'))
    else await activate(button('Expand sidebar'))
    const roster = page.getByRole('navigation', { name: 'Chat list' })
    await button(long, roster).waitFor()
    await inspect('roster')
    await menuCheck(button('Chat actions for ' + long, roster), 'roster-actions')
    await activate(button('M'.repeat(100), roster))
    await expect(page).toHaveURL(origin + '/n/' + group.threadId)
    await inspect('group')
    await menuCheck(button('Reply to'), 'reply')
    await openMenu(button('Reply to'))
    await choose(long)
    await inspect('recipient')
    await context.close()
  }
  assert.deepEqual(issues, [])
  console.log('Keyboard, labels and layout passed at both widths.')
} finally {
  if (issues.length) console.log(JSON.stringify(issues))
  await browser?.close()
  server.close()
  server.closeAllConnections()
  runtime.close()
}
