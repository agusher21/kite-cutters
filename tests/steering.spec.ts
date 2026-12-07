import { expect, test, type Page } from '@playwright/test';

// Steering feel: dive = faster + descending + wider turns; release = climb.
// Point-to-steer (Toni, 7 Dec 2026): the mouse is a compass in the fixed
// camera's frame — the direction from screen centre to the cursor is the
// heading the kite flies. Holding the mouse left must move the kite left
// and HOLD its line against the wind (the old turn-rate input spun the
// kite in circles and the wind blew it back right). The hold tests run at
// 1x timeScale: at 3x one CDP round-trip already spans ~6s of game time,
// so the kite would hit the arena wall before a hold could be observed.
// Headless SwiftShader runs ~0.5fps, so everything POLLS for state.
test.setTimeout(600_000);
test.use({ viewport: { width: 960, height: 540 } });

async function state(page: Page) {
  return page.evaluate(() => window.__kiteDebug?.state());
}

async function startRound(page: Page, timeScale = 3): Promise<void> {
  await page.goto('/');
  await page.waitForFunction(() => (window.__THREE_GAME_DIAGNOSTICS__?.frame ?? 0) > 10, null, { timeout: 30000 });
  await page.evaluate((n) => window.__kiteDebug?.setTimeScale(n), timeScale);
  // Steering spec measures steering, not survival: god-mode so the round
  // cannot end mid-assertion. Survival is covered by the bot playtest.
  await page.evaluate(() => window.__kiteDebug?.invulnerable(true));
  await page.evaluate(() => window.__kiteDebug?.start());
  await expect
    .poll(async () => page.evaluate(() => window.__kiteDebug?.state().phase), { timeout: 60000 })
    .toBe('round');
}

/** Smallest signed angle from `from` to `to` (radians, in [-PI, PI]). */
function angleDiff(from: number, to: number): number {
  let d = (to - from) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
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

test('mouse steer: hold left flies left and holds the line; hold right likewise', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-chrome', 'desktop-only steering');
  const consoleErrors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(m.text());
  });
  await startRound(page, 1);

  // --- hold the mouse far left: heading must converge to north (-PI/2,
  // screen-left in the fixed east-looking camera) AND the kite must keep
  // moving that way. The combined condition is the hold proof: a circling
  // kite (the old model) passes through north briefly but never banks
  // 10 m of northward travel with the heading still on target. ---
  const z0 = (await state(page))?.player.z ?? 0;
  await page.mouse.move(60, 270);
  let left: { heading: number; z: number } | null = null;
  await expect
    .poll(async () => {
      const s = await state(page);
      if (!s) return false;
      const ok = Math.abs(angleDiff(s.player.heading, -Math.PI / 2)) < 0.3 && s.player.z < z0 - 10;
      if (ok) left = { heading: s.player.heading, z: s.player.z };
      return ok;
    }, { timeout: 120000 })
    .toBe(true);
  console.log(`hold-left: heading ${left!.heading.toFixed(2)} (target -1.57), z ${z0.toFixed(1)} -> ${left!.z.toFixed(1)} (north ${(-(left!.z - z0)).toFixed(1)} m)`);

  // --- hold the mouse far right: heading must converge to south (+PI/2)
  // and the kite must fly back that way. ---
  const zLeft = left!.z;
  await page.mouse.move(900, 270);
  let right: { heading: number; z: number } | null = null;
  await expect
    .poll(async () => {
      const s = await state(page);
      if (!s) return false;
      const ok = Math.abs(angleDiff(s.player.heading, Math.PI / 2)) < 0.3 && s.player.z > zLeft + 10;
      if (ok) right = { heading: s.player.heading, z: s.player.z };
      return ok;
    }, { timeout: 120000 })
    .toBe(true);
  console.log(`hold-right: heading ${right!.heading.toFixed(2)} (target +1.57), z ${zLeft.toFixed(1)} -> ${right!.z.toFixed(1)} (south ${(right!.z - zLeft).toFixed(1)} m)`);

  // Banking is covered at the sim level (unit test 'bank: steering toward
  // a target banks the kite into the turn'): a CDP poll cannot catch a
  // sub-second bank on SwiftShader, where one frame spans ~2s of game time.
  await page.screenshot({ path: 'screenshots/steering-bank.png' });

  expect(consoleErrors).toEqual([]);
});

test('steering works while doubled: hold left/right from the clustered state', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-chrome', 'desktop-only steering');
  const consoleErrors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(m.text());
  });
  await startRound(page, 1);
  // No cuts: the round must not end while the bots are clustered.
  await page.evaluate(() => window.__kiteDebug?.noCuts(true));

  // Reproduce the doubled state: the three bots bunched along the camera
  // sight line, strings converged through the player kite.
  await page.evaluate(() => window.__kiteDebug?.cluster());
  await page.screenshot({ path: 'screenshots/steering-clustered.png' });
  const z0 = (await state(page))?.player.z ?? 0;

  // Hold the mouse far left WHILE overlapped (the cluster is re-applied
  // on every poll so the overlap persists for the whole measurement):
  // the player kite must promptly turn north and hold its line.
  await page.mouse.move(60, 270);
  let left: { heading: number; z: number } | null = null;
  await expect
    .poll(async () => {
      await page.evaluate(() => window.__kiteDebug?.cluster());
      const s = await state(page);
      if (!s) return false;
      const ok = Math.abs(angleDiff(s.player.heading, -Math.PI / 2)) < 0.3 && s.player.z < z0 - 8;
      if (ok) left = { heading: s.player.heading, z: s.player.z };
      return ok;
    }, { timeout: 120000 })
    .toBe(true);
  console.log(`overlapped hold-left: heading ${left!.heading.toFixed(2)} (target -1.57), z ${z0.toFixed(1)} -> ${left!.z.toFixed(1)} (north ${(-(left!.z - z0)).toFixed(1)} m)`);

  // Hold the mouse far right while still overlapped: turn south and hold.
  const zLeft = left!.z;
  await page.mouse.move(900, 270);
  let right: { heading: number; z: number } | null = null;
  await expect
    .poll(async () => {
      await page.evaluate(() => window.__kiteDebug?.cluster());
      const s = await state(page);
      if (!s) return false;
      const ok = Math.abs(angleDiff(s.player.heading, Math.PI / 2)) < 0.3 && s.player.z > zLeft + 8;
      if (ok) right = { heading: s.player.heading, z: s.player.z };
      return ok;
    }, { timeout: 120000 })
    .toBe(true);
  console.log(`overlapped hold-right: heading ${right!.heading.toFixed(2)} (target +1.57), z ${zLeft.toFixed(1)} -> ${right!.z.toFixed(1)} (south ${(right!.z - zLeft).toFixed(1)} m)`);
  await page.screenshot({ path: 'screenshots/steering-clustered-after.png' });

  expect(consoleErrors).toEqual([]);
});
