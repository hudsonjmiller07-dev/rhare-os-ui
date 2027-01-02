// How the bot editor checks reach Bot settings. The chat tools open either the
// bot's page or the form itself. A phone's form keeps the avatar behind its own
// row, and a wide one keeps it under the disclosure it opens with.
import { pickChatTool } from './check-ui.mjs'

// Returns the bot's page, when that is what opened.
export async function openBotSettings(page, press = 'click') {
  // A form that is still closing must not be taken for the one about to open.
  await page.locator('.rp-form').waitFor({ state: 'detached' })
  await pickChatTool(page, 'Bot settings', press)
  const settings = page.locator('.bot-page')
  await settings.or(page.locator('.rp-form')).first().waitFor()
  return (await settings.isVisible()) ? settings : undefined
}

// The name, role, instructions and models form.
export async function openBotForm(page, press = 'click') {
  const settings = await openBotSettings(page, press)
  if (settings) await settings.locator('.bpg-edit')[press]()
  await page.locator('.rp-form').waitFor()
}

// The photo, icon and AI image editor.
export async function openAvatarEditor(page, press = 'click') {
  const settings = await openBotSettings(page, press)
  if (settings) await settings.locator('.bpg-face')[press]()
  else {
    const row = page.getByRole('button', { name: 'Change avatar', exact: true })
    if (await row.isVisible()) await row[press]()
  }
  const styles = page.locator('.rp-form .rb-styles, .eb-avatar .rb-styles').last()
  await styles.waitFor()
  if ((await styles.getAttribute('aria-expanded')) !== 'true') await styles[press]()
  await page.locator('.av-editor').waitFor()
}

// A phone shows the avatar on a page of its own. Step back from it, if it is
// open, to the form that holds Done.
export async function leaveAvatar(page, press = 'click') {
  const avatar = page.locator('.eb-avatar')
  if (!(await avatar.count())) return
  await page.getByRole('button', { name: 'Back', exact: true })[press]()
  await avatar.waitFor({ state: 'detached' })
}

export async function saveBot(page, press = 'click') {
  await leaveAvatar(page, press)
  await page.locator('.rp-form .eb-done, .rp-form .rp-submit button[type=submit]')[press]()
}

// Like showBotOptions, but waits for the row that opens the disclosure: on a wide
// screen New bot sets it beside the Avatar label, leaving the closed box no height.
export async function showMoreOptions(page, press = 'click') {
  const more = page.locator('details.rb-more').last()
  const summary = more.locator(':scope > summary')
  await summary.waitFor()
  if (!(await more.evaluate((el) => el.open))) await summary[press]()
}
