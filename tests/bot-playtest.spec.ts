import { expect, test, type Page } from '@playwright/test';

// Full-loop bot playtest: menu -> autopilot match (best of 5) -> results.
// The autopilot is the same hand-rolled bot brain as the bots (skill 0.8),
// so this proves a match is winnable solo, cuts happen, and the loop ends.
// Headless SwiftShader rAF runs far slower than wall time, so the test runs
// at a small viewport with the timeScale debug hook (up to 20x game time
// per frame) and every wait POLLS for the target game state.
test.setTimeout(600_000);
test.use({ viewport: { width: 960, height: 540 } });

async function state(page: Page) {
  return page.evaluate(() => window.__kiteDebug?.state());
}

/** Click an upgrade card whenever the upgrade phase appears. */
async function pumpUpgrades(page: Page): Promise<void> {
  const card = page.locator('.upgrade-card').first();
  if (await card.isVisible().catch(() => false)) {
    await card.click().catch(() => undefined);
  }
}

test('autopilot wins a full match solo, cuts at least once, zero errors', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-chrome', 'desktop-only playthrough');
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text());
  });
  page.on('pageerror', (error) => pageErrors.push(error.message));

  await page.goto('/');
  await page.waitForFunction(() => (window.__THREE_GAME_DIAGNOSTICS__?.frame ?? 0) > 10, null, { timeout: 30000 });
  await page.screenshot({ path: 'screenshots/menu.png' });

  // timeScale FIRST: at ~0.5fps a 3s countdown alone is ~2min wall at 1x.
  await page.evaluate(() => window.__kiteDebug?.autopilot(true));
  await page.evaluate(() => window.__kiteDebug?.setTimeScale(20));
  await page.keyboard.press('Enter');
  await expect
    .poll(async () => page.evaluate(() => window.__kiteDebug?.state().phase), { timeout: 60000 })
    .toBe('round');

  let matchWon = false;
  let totalCuts = 0;
  let lastMatchScore = 0;
  // Up to 3 matches: the autopilot (skill 0.8) is favoured but not rigged —
  // a win in any of the three proves the match is winnable solo.
  for (let attempt = 1; attempt <= 3 && !matchWon; attempt++) {
    const deadline = Date.now() + 240_000;
    let cutShotTaken = false;
    while (Date.now() < deadline) {
      const s = await state(page);
      if (!s) break;
      if (s.cuts > 0 && !cutShotTaken) {
        cutShotTaken = true;
        await page.screenshot({ path: `screenshots/gameplay-cut-attempt-${attempt}.png` });
      }
      if (s.phase === 'upgrade') {
        await pumpUpgrades(page);
      } else if (s.phase === 'matchEnd') {
        break;
      }
      await page.waitForTimeout(1500);
    }
    const end = await state(page);
    expect(end?.phase, `match ${attempt} should reach matchEnd`).toBe('matchEnd');
    totalCuts = Math.max(totalCuts, end?.cuts ?? 0);
    lastMatchScore = end?.score ?? 0;
    matchWon = (end?.wins.player ?? 0) >= 3;
    await page.screenshot({ path: `screenshots/results-attempt-${attempt}.png` });
    if (!matchWon && attempt < 3) {
      const rematch = page.locator('#btn-rematch');
      if (await rematch.isVisible()) {
        await rematch.click();
        await expect
          .poll(async () => page.evaluate(() => window.__kiteDebug?.state().phase), { timeout: 60000 })
          .toBe('round');
      } else {
        break;
      }
    }
  }

  expect(totalCuts, 'autopilot must cut at least once across its matches').toBeGreaterThanOrEqual(1);
  expect(matchWon, 'autopilot must win a full match solo within 3 attempts').toBe(true);
  expect(lastMatchScore).toBeGreaterThan(0);

  await testInfo.attach('bot-final-state', {
    body: JSON.stringify({ matchWon, totalCuts, lastMatchScore }, null, 2),
    contentType: 'application/json',
  });

  expect(consoleErrors).toEqual([]);
  expect(pageErrors).toEqual([]);
});
