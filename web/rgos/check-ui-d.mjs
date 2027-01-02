// More of how the browser checks reach shared parts of the interface.

// In a group the "Reply to" chip rests out of sight until a member is chosen,
// and its list then opens from the plus menu. The chip keeps its name.
export async function openReplyTo(page, press = 'click') {
  const chip = page.locator('.composer .chip.recipient')
  await chip.waitFor({ state: 'attached' })
  if (await chip.evaluate((el) => !el.classList.contains('resting'))) await chip[press]()
  else {
    await page.getByRole('button', { name: 'More actions', exact: true })[press]()
    await page.getByRole('menuitem', { name: /^Reply to · / })[press]()
  }
}

// What a bot was given for an answer is listed from that answer's own menu.
export async function openEarlier(page, answer, press = 'click') {
  await answer.getByRole('button', { name: 'Message actions', exact: true }).press('Enter')
  await page.getByRole('menuitem', { name: /^\d+ earlier messages?$/ })[press]()
}
