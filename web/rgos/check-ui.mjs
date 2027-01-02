// How the browser checks reach the parts of the interface that many of them share.

// A phone opens the chat's tools from the header button. On a wider screen they
// open from the chat's name.
export async function openChatTools(page, press = 'click') {
  const name = page.locator('.who-toggle')
  await name.waitFor()
  const button = page.getByRole('button', { name: 'Chat tools', exact: true }).first()
  if (await button.isVisible()) await button[press]()
  else await name.click({ button: 'right' })
  await page.getByRole('menu', { name: 'Chat tools' }).waitFor()
}

// Everyday tools are listed first and the rest wait behind "More tools".
// Returns the row, with the page of the menu that holds it in view.
export async function showChatTool(page, tool, press = 'click') {
  const menu = page.getByRole('menu', { name: 'Chat tools' })
  const row = menu.getByRole('menuitem', { name: tool, exact: true })
  const more = menu.getByRole('menuitem', { name: 'More tools', exact: true })
  const back = menu.getByRole('menuitem', { name: 'Back', exact: true })
  await row.or(more).or(back).first().waitFor()
  if (!(await row.isVisible())) await ((await more.isVisible()) ? more : back)[press]()
  await row.waitFor()
  return row
}

export async function pickChatTool(page, tool, press = 'click') {
  await openChatTools(page, press)
  await (await showChatTool(page, tool, press))[press]()
}

// On a phone, Settings opens on a list of its parts. A wider screen already shows
// the General ones, so there is nothing more to press.
export async function showSettingsPart(page, part, press = 'click') {
  await page.getByRole('navigation', { name: 'Settings', exact: true }).first().waitFor()
  const row = page.locator('.rg-phone-settings').getByRole('button', { name: part, exact: true })
  if (await row.isVisible()) await row[press]()
}

// Settings sits behind the owner's name at the foot of the sidebar. A phone opens
// it straight from there, once the chat list is in view.
export async function openSettings(page, press = 'click') {
  const profile = page.getByRole('button', { name: /, profile menu$/ })
  const direct = page
    .getByRole('button', { name: /, settings$/ })
    .or(page.getByRole('button', { name: 'Settings', exact: true }))
  const back = page.getByRole('button', { name: 'Conversations', exact: true })
  await profile.or(direct).or(back).first().waitFor()
  // On a phone the foot of the chat list can be behind the open chat.
  const reachable = async () =>
    (await profile.or(direct).first().isVisible()) &&
    (await profile
      .or(direct)
      .first()
      .evaluate((el) => {
        const box = el.getBoundingClientRect()
        const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)
        return el.contains(hit)
      }))
  if (!(await reachable()) && (await back.isVisible())) await back[press]()
  await profile.or(direct).first().waitFor()
  if (await profile.isVisible()) {
    await profile[press]()
    await page.getByRole('menuitem', { name: 'Settings', exact: true })[press]()
  } else await direct.first()[press]()
}

// The sidebar starts open. Open it again only where a check has made it compact.
export async function expandSidebar(page) {
  const toggle = page.getByRole('button', { name: 'Toggle compact sidebar', exact: true })
  await toggle.waitFor()
  if ((await toggle.getAttribute('aria-pressed')) === 'true') await toggle.click()
}

// The bot editor folds everything past the name under one disclosure.
export async function showBotOptions(page, press = 'click') {
  const more = page.locator('details.rb-more').last()
  await more.waitFor()
  if (!(await more.evaluate((el) => el.open))) await more.locator(':scope > summary')[press]()
}
