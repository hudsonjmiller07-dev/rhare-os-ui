// More ways the browser checks reach parts of the interface, beside check-ui.mjs.

// On a phone the Account page is the owner's own row at the top of Settings, and
// it carries their name rather than the word "Account".
export const accountRow = (page) => page.locator('.rg-phone-settings [data-tab="Account"]')

// Reach a page under Account from anywhere in Settings. A phone goes back to the
// list first; a wider screen has the rail beside every page.
export async function openAccountPage(page, part = 'Account', press = 'click') {
  const list = page.locator('.rg-phone-settings')
  const back = page.getByRole('button', { name: 'All settings', exact: true })
  const rail = page.locator('.rp-rail').getByRole('button', { name: 'Account', exact: true })
  await list.or(back).or(rail).filter({ visible: true }).first().waitFor()
  if (await back.isVisible()) {
    await back[press]()
    await list.waitFor()
  }
  if (await list.isVisible()) await list.locator('[data-tab="' + part + '"]')[press]()
  else await rail[press]()
}

// A phone closes Settings from its list, so step back from an open page first.
export async function closeSettings(page, press = 'click') {
  const back = page.getByRole('button', { name: 'All settings', exact: true })
  const close = page.getByRole('button', { name: 'Close', exact: true })
  await back.or(close).filter({ visible: true }).first().waitFor()
  if (await back.isVisible()) await back[press]()
  await close[press]()
}
