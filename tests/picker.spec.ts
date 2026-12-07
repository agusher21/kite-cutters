import { expect, test, type Page } from '@playwright/test';

// "Choose your kite" picker (Toni, 7 Dec 2026): the menu's "Your kite"
// row was text-only buttons with no colour preview, so choosing a kite
// felt like guessing. This spec proves the rebuilt chooser: an exact
// "Choose your kite" heading, every pattern shown with its colours,
// unlocked patterns clickable (the player kite's colours change at once),
// locked ones disabled with their unlock requirement, and the choice
// surviving a reload (localStorage persistence).
test.setTimeout(600_000);

async function state(page: Page) {
  return page.evaluate(() => window.__kiteDebug?.state());
}

test('picker: choose your kite — swatches, locks, pick applies, persists', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-chrome', 'desktop-only picker');
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(m.text());
  });
  page.on('pageerror', (e) => pageErrors.push(e.message));

  // 15 total cuts: Ocean (15) unlocked, Night Sky (25) still locked.
  // Seed only when absent: addInitScript runs on EVERY navigation, so an
  // unconditional removeItem('kite-cutters-pattern') would wipe the saved
  // pick on the reload step below and fake a persistence failure.
  await page.addInitScript(() => {
    if (localStorage.getItem('kite-cutters-total-cuts') === null) {
      localStorage.setItem('kite-cutters-total-cuts', '15');
    }
  });
  await page.goto('/');
  await page.waitForFunction(() => (window.__THREE_GAME_DIAGNOSTICS__?.frame ?? 0) > 10, null, { timeout: 30000 });

  // --- the chooser itself ---
  const label = page.locator('#pattern-picker .picker-label');
  await expect(label).toHaveText('Choose your kite');
  const buttons = page.locator('.pattern-btn');
  await expect(buttons).toHaveCount(5);
  // Every pattern shows a two-tone colour swatch.
  await expect(page.locator('.pattern-btn .pattern-swatch')).toHaveCount(5);
  for (const name of ['Rainbow', 'Coral', 'Sunburst', 'Ocean', 'Night Sky']) {
    await expect(page.getByRole('button', { name: new RegExp(name) })).toBeVisible();
  }
  // Rainbow starts selected; Night Sky is locked with its requirement.
  await expect(page.getByRole('button', { name: /Rainbow/ })).toContainText('Selected');
  const night = page.getByRole('button', { name: /Night Sky/ });
  await expect(night).toBeDisabled();
  await expect(night).toContainText('Unlock at 25 cuts');
  await expect(page.getByRole('button', { name: /Ocean/ })).toContainText('Tap to fly this kite');

  // --- picking applies to the player kite at once ---
  await page.getByRole('button', { name: /Ocean/ }).click();
  await expect
    .poll(async () => (await state(page))?.kites[0].colors, { timeout: 10000 })
    .toEqual(['#2f9df0', '#bfe9ff']);
  await expect
    .poll(async () => page.evaluate(() => localStorage.getItem('kite-cutters-pattern')), { timeout: 10000 })
    .toBe('ocean');
  await expect(page.getByRole('button', { name: /Ocean/ })).toContainText('Selected');

  // --- a locked pattern cannot be picked (button disabled, state unchanged) ---
  await expect(night).toBeDisabled();
  await expect
    .poll(async () => (await state(page))?.kites[0].colors, { timeout: 5000 })
    .toEqual(['#2f9df0', '#bfe9ff']);

  await page.screenshot({ path: 'screenshots/picker-menu-desktop-chrome.png' });

  // --- the choice persists across a reload ---
  await page.reload();
  await page.waitForFunction(() => (window.__THREE_GAME_DIAGNOSTICS__?.frame ?? 0) > 10, null, { timeout: 30000 });
  await expect(page.locator('#pattern-picker .picker-label')).toHaveText('Choose your kite');
  await expect(page.getByRole('button', { name: /Ocean/ })).toContainText('Selected');
  await expect
    .poll(async () => (await state(page))?.kites[0].colors, { timeout: 10000 })
    .toEqual(['#2f9df0', '#bfe9ff']);

  // --- and the picked kite is the one flying in-game ---
  await page.mouse.click(480, 270); // real click = user gesture, Tone unlocks
  await page.evaluate(() => window.__kiteDebug?.autopilot(true));
  await page.evaluate(() => window.__kiteDebug?.noCuts(true));
  await page.evaluate(() => window.__kiteDebug?.setTimeScale(2));
  await page.evaluate(() => window.__kiteDebug?.start());
  await expect
    .poll(async () => page.evaluate(() => window.__kiteDebug?.state().phase), { timeout: 60000 })
    .toBe('round');
  await expect
    .poll(async () => (await state(page))?.roundTime ?? 0, { timeout: 120000 })
    .toBeGreaterThan(2);
  await expect
    .poll(async () => (await state(page))?.kites[0].colors, { timeout: 10000 })
    .toEqual(['#2f9df0', '#bfe9ff']);
  await page.screenshot({ path: 'screenshots/picker-ocean-ingame-desktop-chrome.png' });

  expect(consoleErrors, `console errors: ${consoleErrors.join(' | ')}`).toEqual([]);
  expect(pageErrors, `page errors: ${pageErrors.join(' | ')}`).toEqual([]);
});
