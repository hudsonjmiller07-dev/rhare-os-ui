// The model in the message box: what it shows, what the list offers, and who answers. Made-up data, no real models.
import { chromium, expect } from '@playwright/test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { createApp } from '../../rgos/server/http.mjs'
import { createRuntime } from '../../rgos/server/runtime.mjs'

const ready = { chatgpt: true, claude: true, grok: false, gemini: false }
const listeners = new Set()
const asked = []
const choices = []
let preview = false
let fallback = false
let responseMode = 'normal'
const effortLog = []
const levels = ['low', 'medium', 'high', 'xhigh']
const plans = {
  chatgpt: { defaultVariant: 'gpt-6.2-sol', variants: ['gpt-6.2-sol', 'gpt-6.1-terra', 'gpt-6.1-sol', 'gpt-5.5', 'gpt-5.4-mini'],
    efforts: { 'gpt-6.2-sol': levels, 'gpt-6.1-terra': ['low', 'high'] } },
  claude: { defaultVariant: 'claude-sonnet-5-6',
    variants: ['claude-fable-5-2', 'claude-opus-5-6', 'claude-sonnet-5-6', 'claude-haiku-5-5'],
    efforts: { 'claude-opus-5-6': [...levels, 'max'], 'claude-sonnet-5-6': levels } },
}
const runtime = createRuntime({
  path: ':memory:',
  memoryOptions: { env: {} },
  availability: async () =>
    Object.fromEntries(Object.entries(ready).map(([id, on]) => [id, { ready: on, ...(on && plans[id]), reason: on ? '' : 'Sign in first.' }])),
  runWithFallback: async (order, prompt, { variants, efforts }) => {
    if (preview) return {
      provider: order[0], answered: plans[order[0]].defaultVariant, attempts: [],
      text: 'Start with the finished shot, then show how you got it.\n\n1. **Open** on the sunrise reflected in the water.\n2. **Cut** to the camera being set up in the dark.\n3. **Close** on the same view in full daylight.',
    }
    effortLog.push(efforts)
    choices.push(variants)
    asked.push(order)
    if (responseMode !== 'normal') return {
      provider: order[0], selected: plans[order[0]].defaultVariant,
      ...(responseMode === 'switch' && { answered: 'claude-haiku-5-5', modelSource: 'assistant.message.model' }),
      attempts: [], text: 'Answer ' + asked.length + '.',
    }
    if (fallback) return { provider: 'chatgpt', answered: 'gpt-5.5',
      attempts: [{ provider: 'claude', status: 'quota' }, { provider: 'chatgpt', status: 'ok' }],
      text: 'Answer ' + asked.length + '.' }
    return { provider: order[0], answered: variants?.[order[0]] ?? plans[order[0]]?.defaultVariant, effort: efforts?.[order[0]], attempts: [], text: 'Answer ' + asked.length + '.' }
  },
  onChange: () => listeners.forEach((fn) => fn()),
})
const server = createApp({
  runtime,
  push: { publicKey: null },
  subscriptions: {
    status: () => ({ canLaunch: false, providers: Object.keys(ready).map((id) => ({
      id, client: id, installed: ready[id], enabled: ready[id], managed: true, model: '', needsModel: false,
    })) }),
    usage: async (id) => ({ checkedAt: Date.now(), windows: [
      { label: '5 hours', usedPercent: id === 'chatgpt' ? 60 : 38, windowMinutes: 300, resetsAt: Date.now() + 7200000 },
      { label: 'Weekly', usedPercent: id === 'chatgpt' ? 45 : 24, windowMinutes: 10080, resetsAt: Date.now() + 259200000 },
    ] }),
  },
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
  const order = ['chatgpt', 'claude', 'gemini']
  // The picker inherits the chat's accent. Keep the reference colors stable across random bot IDs.
  const portrait = (icon, color) => ({ version: null, confirmed: true, shape: 'Circle', icon, color })
  const theo = await runtime.action({ type: 'createBot', name: 'Theo', order: ['claude', 'chatgpt'],
    appearance: portrait('BotHex', '#14c16f') })
  browser = await chromium.launch({ headless: true })
  for (const screen of ['desktop', 'wrapper', 'phone']) {
    const phone = screen === 'phone'
    const wrapper = screen === 'wrapper'
    const name = phone ? 'Aria' : wrapper ? 'Juno' : 'Mira'
    const artist = await runtime.action({ type: 'createBot', name, order,
      appearance: phone ? portrait('BotSun', '#1e87fc') : portrait('BotHex', '#14baa5') })
    const team = await runtime.action({ type: 'createGroup', title: phone ? 'Production' : wrapper ? 'Preproduction' : 'Film crew', botIds: [artist.botId, theo.botId] })
    const context = await browser.newContext({
      viewport: phone ? { width: 390, height: 844 } : wrapper ? { width: 960, height: 740 } : { width: 1280, height: 800 },
      ...(wrapper && { userAgent: 'Mozilla/5.0 (Macintosh) AppleWebKit/605.1.15 RGOSMac/1' }),
      hasTouch: phone, isMobile: phone, colorScheme: wrapper ? 'light' : 'dark', serviceWorkers: 'block', deviceScaleFactor: 2,
    })
    context.setDefaultTimeout(8000)
    await context.route('**/*', (r) => (new URL(r.request().url()).origin === origin ? r.continue() : r.abort()))
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    const chip = page.locator('.composer .model-chip')
    const shows = (name) => expect(page.getByRole('button', { name: 'Model: ' + name, exact: true })).toHaveClass(/model-chip/)
    const field = page.getByRole('textbox', { name: 'Message', exact: true })
    const picker = page.locator('.mc-popup')
    const button = (where, name) => where.getByRole('button', { name, exact: true })
    const tab = (name) => button(picker.locator('.mc-tabs'), name)
    const item = (name) => button(picker.locator('.mc-list'), name)
    const close = () => press(button(picker, 'Close model picker'))
    const slider = picker.getByRole('slider', { name: 'Effort' })
    const auto = picker.locator('.mc-auto')
    const press = (what) => (phone ? what.tap() : what.click())
    const shot = async (name) => {
      if (!process.env.RGOS_SCREENSHOTS) return
      if (!phone) await page.mouse.move(460, 320)
      await page.waitForTimeout(420)
      await page.screenshot({ path: process.env.RGOS_SCREENSHOTS + '/' + (phone ? 'phone-' : wrapper ? 'wrapper-' : 'mac-') + name + '.png' })
    }
    const say = async (text) => {
      const before = asked.length
      await field.fill(text)
      await press(page.getByRole('button', { name: 'Send', exact: true }))
      await expect.poll(() => asked.length).toBeGreaterThan(before)
      await expect(page.locator('.stream article').last()).toContainText('Answer ')
      return asked.slice(before)
    }
    const fits = async () => {
      const at = await chip.boundingBox()
      const mic = await page.locator('.composer .note-button').boundingBox()
      const gap = mic.x - at.x - at.width
      assert(gap >= 0 && gap <= 8, 'gap to the microphone ' + gap)
      assert(Math.abs(mic.y + mic.height / 2 - at.y - at.height / 2) < 1.5)
      assert((await field.boundingBox()).width >= 65, 'Room to type')
    }

    if (process.env.RGOS_SCREENSHOTS) {
      preview = true
      const { runId } = await runtime.action({ type: 'send', threadId: artist.threadId, requestId: crypto.randomUUID(),
        text: 'How should we open the short film?' })
      await expect.poll(() => runtime.taskDetails(runId).status).toBe('done')
      preview = false
    }
    await page.goto(origin + '/n/' + artist.threadId)
    await shows('Auto · GPT-6.2 Sol')
    await expect(chip.locator('svg').first()).toBeVisible()
    await expect(chip).toContainText('6.2 Sol')
    await expect(chip.locator('b')).toHaveText('GPT-6.2 Sol')
    assert(await chip.locator('b').evaluate(el => el.scrollHeight <= el.clientHeight + 1), 'Full version fits')
    await fits()
    await press(chip)
    await expect(picker.locator('.mc-tabs button')).toHaveCount(2)
    await expect(picker).not.toContainText(/Grok|Gemini/)
    await expect(auto).toHaveAttribute('aria-pressed', 'true')
    await expect(slider).toHaveCount(0)
    const search = picker.getByRole('searchbox')
    await search.fill('terra')
    await expect(picker.locator('.mc-list button')).toHaveCount(1)
    await press(item('GPT-6.1 Terra'))
    await expect(slider).toHaveAttribute('max', '1')
    await press(item('GPT-5.5'))
    await shows('GPT-5.5')
    await press(chip)
    await expect(slider).toHaveCount(0)
    await press(item('GPT-6.2 Sol'))
    await expect(slider).toHaveAttribute('max', '3')
    if (phone) {
      const track = await slider.boundingBox()
      await page.touchscreen.tap(track.x + track.width / 3, track.y + track.height / 2)
    } else await slider.press('ArrowLeft')
    await expect(slider).toHaveAttribute('aria-valuetext', 'Medium')
    await close()
    await shows('GPT-6.2 Sol')
    await expect(chip).toContainText('6.2 Sol')
    await expect(chip.locator('b')).toHaveText('GPT-6.2 Sol')
    assert(await chip.locator('b').evaluate(el => el.scrollHeight <= el.clientHeight + 1), 'Full version fits')
    await fits()
    await shot(phone ? 'closed' : 'wide-closed')
    await press(chip)
    await expect(item('GPT-6.2 Sol')).toHaveAttribute('aria-pressed', 'true')
    const box = await picker.boundingBox()
    assert(box.y >= 0 && box.y + box.height <= page.viewportSize().height + 1)
    if (phone) assert(Math.abs(box.y + box.height - page.viewportSize().height) < 1)
    await shot(phone ? 'open' : 'wide-open')
    await close()
    if (phone) {
      await press(button(page, 'Conversations'))
      await expect(page.locator('.ur-plan')).toHaveCount(2)
      await shot('sidebar')
      await press(button(page.getByRole('navigation', { name: 'Chat list' }), name))
      await expect(field).toBeEditable()
    } else {
      await press(button(page, 'Toggle compact sidebar'))
      await expect(page.locator('.workspace.expanded')).toHaveCount(0)
      await shot('narrow-closed')
      await press(chip)
      await shot('narrow-open')
      await close()
      await press(button(page, 'Toggle compact sidebar'))
    }
    await page.reload()
    await shows('GPT-6.2 Sol')
    await say('Check the saved effort')
    assert.deepEqual(effortLog.at(-1), { chatgpt: 'medium' })
    await expect(page.locator('.stream article').last().locator('.receipt')).toContainText('GPT-6.2 Sol · Medium')
    await press(chip)
    await press(tab('Claude'))
    await expect(slider).toHaveCount(0)
    await expect(item('Claude Fable 5.2')).toBeVisible()
    await expect(item('Claude Haiku 5.5')).toBeVisible()
    await expect(item('Claude default · Sonnet 5.6')).toBeVisible()
    await expect(picker.locator('.mc-list button')).toHaveCount(5)
    await shot('claude')
    await press(item('Claude Sonnet 5.6'))
    await slider.press('Home')
    await close()
    await shows('Claude Sonnet 5.6')
    await say('Check the chosen model')
    assert.deepEqual(choices.at(-1), { claude: 'claude-sonnet-5-6' })
    assert.deepEqual(effortLog.at(-1), { claude: 'low' })
    await expect(page.locator('.stream article').last().locator('.receipt')).toContainText('Claude Sonnet 5.6 · Low')
    await press(chip)
    await press(item('Claude Opus 5.6'))
    await close()
    await shows('Claude Opus 5.6')
    await expect.poll(async () => (await runtime.snapshot()).threads.find(t => t.id === artist.threadId)?.variants?.[artist.botId]).toBe('claude-opus-5-6')
    const all = plans.claude.variants
    plans.claude.variants = all.filter(v => v !== 'claude-opus-5-6')
    await page.reload()
    await expect(page.getByText(/Opus 5.6 is unavailable.*Sonnet 5.6/)).toBeVisible()
    await shows('Claude default · Sonnet 5.6')
    await shot('missing')
    await say('What does this use now?')
    assert.equal(choices.at(-1), undefined)
    const receipt = page.locator('.stream article').last().locator('.receipt')
    await expect(receipt).toContainText('Sonnet 5.6')
    plans.claude.variants = all
    await page.reload()
    await shows('Claude Opus 5.6')
    await press(chip)
    await expect(item('Claude Opus 5.6')).toBeVisible()
    await close()
    // Simulate a pre-upgrade chat whose saved choice is a rolling alias.
    plans.claude.aliases = { opus: 'claude-opus-5-6' }
    await runtime.action({ type: 'setChatModel', threadId: artist.threadId, botId: artist.botId, model: 'claude', variant: 'opus' })
    await page.reload()
    await shows('Claude Opus 5.6')
    await say('Keep the old choice')
    assert.deepEqual(choices.at(-1), { claude: 'claude-opus-5-6' })
    await press(chip)
    await press(item('Claude default · Sonnet 5.6'))
    await shows('Claude default · Sonnet 5.6')
    await fits()
    await expect(chip.locator('.provider-logo.claude')).toBeVisible()

    // It stays for this chat: after a message, after a reload and on another device.
    assert.equal((await say('Who are you?'))[0][0], 'claude')
    await shows('Claude default · Sonnet 5.6')
    await page.reload()
    await expect(field).toBeVisible()
    await shows('Claude default · Sonnet 5.6')
    assert.equal((await say('And now?'))[0][0], 'claude')
    const other = await context.newPage()
    await other.goto(origin + '/n/' + artist.threadId)
    await expect(other.getByRole('button', { name: 'Model: Claude default · Sonnet 5.6', exact: true })).toBeVisible()
    await press(other.locator('.composer .model-chip'))
    await press(button(other.locator('.mc-tabs'), 'ChatGPT'))
    await press(button(other.locator('.mc-list'), 'ChatGPT default · GPT-6.2 Sol'))
    await shows('ChatGPT default · GPT-6.2 Sol')
    await other.close()
    await press(chip)
    await press(tab('Claude'))
    await press(item('Claude default · Sonnet 5.6'))
    await shows('Claude default · Sonnet 5.6')
    // An unsent message does not hold on to an older choice.
    await field.fill('Not sent yet')
    await expect(page.locator('.dr-saved[aria-busy="false"]')).toHaveText('Draft saved on this device')
    await runtime.action({ type: 'setChatModel', threadId: artist.threadId, botId: artist.botId, model: 'chatgpt' })
    await shows('ChatGPT default · GPT-6.2 Sol')
    await page.reload()
    await expect(field).toHaveValue('Not sent yet')
    await shows('ChatGPT default · GPT-6.2 Sol')
    await field.fill('')
    await press(chip)
    await press(tab('Claude'))
    await press(item('Claude default · Sonnet 5.6'))

    // Disconnected: Auto by itself, with one quiet line. Connected again: back.
    ready.claude = false
    await page.reload()
    await shows('Auto · GPT-6.2 Sol')
    await expect(page.getByText('Claude is not connected now, so ' + name + ' is on Auto.')).toBeVisible()
    await press(chip)
    await expect(tab('Claude')).toHaveCount(0)
    await close()
    assert.equal((await say('Still there?'))[0][0], 'chatgpt')
    ready.claude = true
    await page.reload()
    await shows('Claude default · Sonnet 5.6')
    await expect(page.getByText('so ' + name + ' is on Auto')).toHaveCount(0)

    responseMode = 'switch'
    await say('Check a provider switch')
    await expect(receipt).toContainText('Haiku 5.5 · Fallback')
    await press(receipt)
    await expect(page.locator('.task-assignment').filter({ hasText: 'Requested Claude Sonnet 5.6' })).toBeVisible()
    await shot('switched')
    await page.keyboard.press('Escape')
    await expect(page.locator('.task-log')).toHaveCount(0)
    responseMode = 'unknown'
    await say('Check an unreported answer')
    await expect(receipt).toContainText('Model not reported')
    await expect(receipt).not.toContainText('Sonnet')
    responseMode = 'normal'
    fallback = true
    await say('Show a fallback')
    fallback = false
    await expect(receipt).toContainText('GPT-5.5')
    await page.reload()
    await expect(receipt).toContainText('GPT-5.5 · Fallback')
    await shot('fallback')
    await press(receipt)
    await expect(page.locator('.task-assignment').filter({ hasText: 'Answered by GPT-5.5' })).toBeVisible()
    await expect(page.locator('.task-assignment').filter({ hasText: 'Fallback from Claude' })).toBeVisible()
    await shot('details')
    await page.keyboard.press('Escape')
    await expect(page.locator('.task-log')).toHaveCount(0)
    if (wrapper) {
      assert.deepEqual(errors, [])
      await context.close()
      continue
    }

    // Compare
    await press(chip)
    await press(button(picker, 'Compare models'))
    const setup = page.getByRole('dialog', { name: 'Compare models' })
    await setup.getByRole('combobox', { name: 'Claude', exact: true }).selectOption('claude-opus-5-6')
    await press(setup.getByRole('button', { name: /^(Use|Compare)/ }).last())
    await shows('2 models')
    await expect(chip.locator('.provider-logo').filter({ visible: true })).toHaveCount(2)
    await fits()
    const both = await say('Compare this')
    await expect.poll(() => new Set(asked.slice(asked.indexOf(both[0])).map(([id]) => id)).size).toBe(2)
    assert.deepEqual(choices.at(-1), { claude: 'claude-opus-5-6' })
    // Comparing counts for one message. The chat's own model is back.
    await shows('Claude default · Sonnet 5.6')
    await press(chip)
    await press(auto)
    await shows('Auto · GPT-6.2 Sol')

    // Once connected, a new provider appears without bypassing bot permissions.
    ready.grok = true
    await page.reload()
    await press(chip)
    await press(tab('Grok'))
    await expect(picker).toContainText('Turn on Grok for ' + name)
    await close()
    ready.gemini = true
    if (phone) await page.setViewportSize({ width: 320, height: 568 })
    await page.reload()
    await press(chip)
    await expect(picker.locator('.mc-tabs button')).toHaveCount(4)
    assert(await picker.evaluate((el) => el.scrollWidth <= el.clientWidth))
    await close()
    for (const id of Object.keys(ready)) ready[id] = false
    await page.reload()
    await press(chip)
    await expect(picker.locator('.mc-tabs button')).toHaveCount(0)
    await expect(button(picker, 'Connect subscriptions')).toBeVisible()
    await expect(auto).toBeVisible()
    await close()
    ready.chatgpt = ready.claude = true
    if (phone) await page.setViewportSize({ width: 390, height: 844 })

    // A group that answers by itself shows none. A chosen bot shows its own.
    await runtime.action({ type: 'setChatModel', threadId: team.threadId, botId: theo.botId, model: 'claude', variant: 'claude-opus-5-6' })
    plans.claude.variants = all.filter(v => v !== 'claude-opus-5-6')
    await page.goto(origin + '/n/' + team.threadId)
    await expect(field).toBeVisible()
    await expect(page.getByText(/Opus 5.6 is unavailable for Theo.*Sonnet 5.6/)).toBeVisible()
    plans.claude.variants = all
    await runtime.action({ type: 'setChatModel', threadId: team.threadId, botId: theo.botId, model: null })
    await page.reload()
    await expect(field).toBeVisible()
    await expect(chip).toHaveCount(0)
    await press(page.getByRole('button', { name: 'More actions', exact: true }).last())
    await press(page.getByRole('menuitem', { name: 'Reply to · Group' }))
    await press(page.getByRole('menuitem', { name: 'Theo', exact: true }))
    await shows('Auto · Sonnet 5.6')
    await press(chip)
    await press(tab('ChatGPT'))
    await press(item('ChatGPT default · GPT-6.2 Sol'))
    assert.equal((await say('Only Theo'))[0][0], 'chatgpt')
    await shows('ChatGPT default · GPT-6.2 Sol')
    await press(chip)
    await press(auto)
    await shows('Auto · Sonnet 5.6')

    if (!phone) {
      // By keyboard
      await page.goto(origin + '/n/' + artist.threadId)
      await field.focus()
      await page.keyboard.press('Tab')
      await expect(chip).toBeFocused()
      for (const key of ['Enter', 'Space']) {
        await page.keyboard.press(key)
        await expect(auto).toBeVisible()
        await page.keyboard.press('Escape')
        await expect(auto).toHaveCount(0)
        await expect(chip).toBeFocused()
      }
    }
    assert.deepEqual(errors, [])
    await context.close()
  }
  console.log('PASS: the model in the message box, its list, kept for the chat on every device, gone and back, compare, groups, connecting and the keyboard.')
} finally {
  await browser?.close()
  server.close()
  server.closeAllConnections()
  runtime.close?.()
}
