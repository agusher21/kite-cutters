import { expect, test, type Page } from '@playwright/test';

// Visual pass: menu, mid-match with 4 kites, a cut moment, upgrade screen,
// results screen. Screenshots are eye-checked by the builder afterwards.
// Every wait POLLS for game state (SwiftShader ~0.5fps); the cut screenshot
// fires immediately after forceCut() so the burst + falling kite are fresh.
test.setTimeout(600_000);

async function state(page: Page) {
  return page.evaluate(() => window.__kiteDebug?.state());
}

async function boot(page: Page): Promise<void> {
  await page.goto('/');
  await page.waitForFunction(() => (window.__THREE_GAME_DIAGNOSTICS__?.frame ?? 0) > 10, null, { timeout: 30000 });
}

test('visual: menu, mid-match, cut, upgrade, results', async ({ page }, testInfo) => {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(m.text());
  });
  page.on('pageerror', (e) => pageErrors.push(e.message));

  await boot(page);
  await page.screenshot({ path: `screenshots/visual-menu-${testInfo.project.name}.png` });

  // --- mid-match: 4 kites alive, autopilot flying ---
  await page.evaluate(() => window.__kiteDebug?.autopilot(true));
  // No natural cuts in this spec: it photographs screens, and a cut landing
  // before the 4-alive check would flake the run. forceCut still works.
  await page.evaluate(() => window.__kiteDebug?.noCuts(true));
  // 2x, not 10x: at 10x a bot can land a cut within seconds of game time,
  // and a CDP round-trip already spans ~20s of game time — by the time a
  // roundTime poll resolves, a kite is already down. 2x keeps the
  // observation window open, and the rest of the spec uses instant hooks.
  await page.evaluate(() => window.__kiteDebug?.setTimeScale(2));
  await page.evaluate(() => window.__kiteDebug?.start());
  await expect
    .poll(async () => page.evaluate(() => window.__kiteDebug?.state().phase), { timeout: 60000 })
    .toBe('round');
  // Assert + screenshot the 4-kite opening IMMEDIATELY: once a cut lands the
  // count never recovers, so a later roundTime poll cannot be the gate.
  const mid = await state(page);
  expect(mid?.kites.filter((k) => k.alive).length, 'all 4 kites flying mid-match').toBe(4);
  await page.screenshot({ path: `screenshots/visual-midmatch-${testInfo.project.name}.png` });
  await expect
    .poll(async () => (await state(page))?.roundTime ?? 0, { timeout: 120000 })
    .toBeGreaterThan(5);

  // --- cut moment: force a cut, screenshot immediately (one evaluate +
  // screenshot, so the burst and the spiralling kite are still fresh) ---
  const cut = await page.evaluate(() => window.__kiteDebug?.forceCut());
  expect(cut?.cut, 'forceCut should cut the nearest bot').toBe(true);
  const afterCut = await state(page);
  expect(afterCut?.cuts ?? 0).toBeGreaterThanOrEqual(1);
  await page.screenshot({ path: `screenshots/visual-cut-${testInfo.project.name}.png` });

  // --- upgrade screen: cut the remaining bots, flow to the upgrade phase ---
  await page.evaluate(() => window.__kiteDebug?.skipToUpgrade());
  await expect
    .poll(async () => page.evaluate(() => window.__kiteDebug?.state().phase), { timeout: 120000 })
    .toBe('upgrade');
  await expect(page.locator('.upgrade-card')).toHaveCount(3);
  await page.screenshot({ path: `screenshots/visual-upgrade-${testInfo.project.name}.png` });

  // --- results screen ---
  await page.locator('.upgrade-card').first().click();
  await page.evaluate(() => window.__kiteDebug?.endMatch(true));
  await expect(page.locator('#results-overlay')).toBeVisible({ timeout: 30000 });
  const resultsText = await page.locator('#results-body').textContent();
  expect(resultsText).toMatch(/SKY CHAMPION/);
  await page.screenshot({ path: `screenshots/visual-results-${testInfo.project.name}.png` });

  expect(consoleErrors).toEqual([]);
  expect(pageErrors).toEqual([]);
});
