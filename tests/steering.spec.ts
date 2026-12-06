import { expect, test, type Page } from '@playwright/test';

// Steering feel: dive = faster + descending + wider turns; release = climb.
// Mouse position steers; holding Space (or mouse) dives.
// Headless SwiftShader runs ~0.5fps, so everything POLLS for state and the
// timeScale hook (3x) compresses game time. No fixed sleeps assert timing.
test.setTimeout(600_000);
test.use({ viewport: { width: 960, height: 540 } });

async function state(page: Page) {
  return page.evaluate(() => window.__kiteDebug?.state());
}

async function startRound(page: Page): Promise<void> {
  await page.goto('/');
  await page.waitForFunction(() => (window.__THREE_GAME_DIAGNOSTICS__?.frame ?? 0) > 10, null, { timeout: 30000 });
  // 3x, not 8x: at 8x a bot can cut the idle player ~8s into round 1, and a
  // CDP round-trip already spans ~16s of game time — the round is over
  // before the polls observe anything. 3x keeps the observation window open.
  await page.evaluate(() => window.__kiteDebug?.setTimeScale(3));
  // Steering spec measures steering, not survival: god-mode so the round
  // cannot end mid-assertion. Survival is covered by the bot playtest.
  await page.evaluate(() => window.__kiteDebug?.invulnerable(true));
  await page.evaluate(() => window.__kiteDebug?.start());
  await expect
    .poll(async () => page.evaluate(() => window.__kiteDebug?.state().phase), { timeout: 60000 })
    .toBe('round');
}

test('dive is faster and descending; release climbs and slows', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-chrome', 'desktop-only steering');
  const consoleErrors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(m.text());
  });
  await startRound(page);

  // Baseline altitude BEFORE the dive: at 8x the speed poll resolved only
  // after the kite had already hit the floor (yMin 16), making y < diveY-3
  // impossible. Measure from the pre-dive altitude instead.
  const y0 = (await state(page))?.player.y ?? 0;
  // --- hold Space: speed must climb past 18 m/s ---
  await page.keyboard.down('Space');
  await expect
    .poll(async () => (await state(page))?.player.speed ?? 0, { timeout: 120000 })
    .toBeGreaterThan(18);
  const dive = await state(page);
  expect(dive?.player.diving).toBe(true);
  // While diving, altitude must fall over the next samples.
  await expect
    .poll(async () => (await state(page))?.player.y ?? 999, { timeout: 120000 })
    .toBeLessThan(y0 - 3);
  const diveSpeed = (await state(page))?.player.speed ?? 0;

  // --- release: speed bleeds off and the kite climbs ---
  await page.keyboard.up('Space');
  const climbY0 = (await state(page))?.player.y ?? 0;
  await expect
    .poll(async () => (await state(page))?.player.speed ?? 99, { timeout: 120000 })
    .toBeLessThan(14);
  await expect
    .poll(async () => (await state(page))?.player.y ?? 0, { timeout: 120000 })
    .toBeGreaterThan(climbY0 + 2);
  const climbSpeed = (await state(page))?.player.speed ?? 0;
  expect(diveSpeed, `dive ${diveSpeed} should beat climb ${climbSpeed}`).toBeGreaterThan(climbSpeed + 4);
  await page.screenshot({ path: 'screenshots/steering-climb.png' });

  expect(consoleErrors).toEqual([]);
});

test('mouse steer turns the kite and banks it into the turn', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-chrome', 'desktop-only steering');
  await startRound(page);

  // Steer hard left: heading must swing by > 0.6 rad.
  await page.mouse.move(60, 270);
  const h0 = (await state(page))?.player.heading ?? 0;
  await expect
    .poll(async () => {
      const s = await state(page);
      if (!s) return 0;
      let d = s.player.heading - h0;
      while (d > Math.PI) d -= Math.PI * 2;
      while (d < -Math.PI) d += Math.PI * 2;
      return Math.abs(d);
    }, { timeout: 120000 })
    .toBeGreaterThan(0.6);

  // While turning, the kite banks (|bank| > 0.15).
  await expect
    .poll(async () => Math.abs((await state(page))?.player.bank ?? 0), { timeout: 60000 })
    .toBeGreaterThan(0.15);
  await page.screenshot({ path: 'screenshots/steering-bank.png' });

  // Steer hard right: heading must swing back the other way.
  const h1 = (await state(page))?.player.heading ?? 0;
  await page.mouse.move(900, 270);
  await expect
    .poll(async () => {
      const s = await state(page);
      if (!s) return 0;
      let d = s.player.heading - h1;
      while (d > Math.PI) d -= Math.PI * 2;
      while (d < -Math.PI) d += Math.PI * 2;
      return d;
    }, { timeout: 120000 })
    .toBeGreaterThan(0.6);
});
