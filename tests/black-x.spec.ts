import { expect, test, type Page } from '@playwright/test';

// Issue 2 probe (Toni, 7 Dec 2026): from Round 3 onward the player kite
// showed a large black X across it with red/yellow fragments trailing
// (player flies Rainbow red/yellow). Cause found: while diving+banking
// the sail swung edge-on to the fixed camera, so the bright sail
// vanished and only the dark spars showed. Fix (Kites.ts): dive tilt
// capped 1.25 -> 0.85, visual bank damped 0.65x, spars thin (0.045) +
// unlit mid-brown. This takes wide close-ups of the player kite in each
// state, in round 1 and round 3, so the fix can be judged in each one.
test.setTimeout(600_000);
test.use({ viewport: { width: 1280, height: 720 } });

async function state(page: Page) {
  return page.evaluate(() => window.__kiteDebug?.state());
}

/** Wide close-up around the player kite's CURRENT screen position. */
async function playerCloseUp(page: Page, name: string): Promise<void> {
  const pos = await page.evaluate(() => window.__kiteDebug?.screenPositions());
  const p = pos?.[0];
  if (!p) return;
  const w = 640;
  const h = 640;
  const clip = {
    x: Math.max(0, Math.min(1280 - w, p.x * 1280 - w / 2)),
    y: Math.max(0, Math.min(720 - h, p.y * 720 - h / 2)),
    width: w,
    height: h,
  };
  await page.screenshot({ path: `screenshots/blackx-${name}.png`, clip });
  const s = await state(page);
  console.log(
    `${name}: screen (${(p.x * 1280).toFixed(0)}, ${(p.y * 720).toFixed(0)}) player y=${s?.player.y.toFixed(1)} speed=${s?.player.speed.toFixed(1)} diving=${s?.player.diving} alive=${s?.player.alive} heading=${s?.player.heading.toFixed(2)} bank=${s?.player.bank.toFixed(2)}`,
  );
}

async function startRound(page: Page, timeScale = 1): Promise<void> {
  await page.goto('/');
  await page.waitForFunction(() => (window.__THREE_GAME_DIAGNOSTICS__?.frame ?? 0) > 10, null, { timeout: 30000 });
  await page.evaluate((n) => window.__kiteDebug?.setTimeScale(n), timeScale);
  await page.evaluate(() => window.__kiteDebug?.invulnerable(true));
  await page.evaluate(() => window.__kiteDebug?.noCuts(true));
  await page.evaluate(() => window.__kiteDebug?.start());
  await expect
    .poll(async () => page.evaluate(() => window.__kiteDebug?.state().phase), { timeout: 60000 })
    .toBe('round');
}

/** Win the current round instantly (cut all bots) and pick an upgrade. */
async function advanceRound(page: Page): Promise<void> {
  await page.evaluate(() => window.__kiteDebug?.setTimeScale(10));
  await page.evaluate(() => window.__kiteDebug?.skipToUpgrade());
  await expect
    .poll(async () => page.evaluate(() => window.__kiteDebug?.state().phase), { timeout: 120000 })
    .toBe('upgrade');
  const card = page.locator('.upgrade-card').first();
  await card.click();
  await expect
    .poll(async () => page.evaluate(() => window.__kiteDebug?.state().phase), { timeout: 60000 })
    .toBe('round');
  await page.evaluate(() => window.__kiteDebug?.setTimeScale(1));
}

test('player kite close-ups: level, diving, diving+banking, falling (rounds 1 and 3)', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-chrome', 'desktop-only probe');
  const consoleErrors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(m.text());
  });
  await startRound(page, 1);

  // --- Round 1: level flight ---
  await page.waitForTimeout(3000);
  await playerCloseUp(page, 'r1-level');

  // --- Round 1: diving (speed > 18) ---
  await page.keyboard.down('Space');
  await expect
    .poll(async () => (await state(page))?.player.speed ?? 0, { timeout: 120000 })
    .toBeGreaterThan(18);
  await playerCloseUp(page, 'r1-diving');
  await page.keyboard.up('Space');

  // --- Round 1: diving + banking hard left ---
  await page.mouse.move(60, 270);
  await page.keyboard.down('Space');
  await expect
    .poll(async () => Math.abs((await state(page))?.player.bank ?? 0), { timeout: 120000 })
    .toBeGreaterThan(0.35);
  await playerCloseUp(page, 'r1-diving-bank');
  await page.keyboard.up('Space');
  await page.mouse.move(640, 360);

  // --- Advance to round 3 ---
  await advanceRound(page);
  await advanceRound(page);
  const s3 = await state(page);
  console.log(`now in round ${s3?.round} phase ${s3?.phase}`);
  expect(s3?.round).toBe(3);

  // --- Round 3: level flight ---
  await page.waitForTimeout(3000);
  await playerCloseUp(page, 'r3-level');

  // --- Round 3: diving ---
  await page.keyboard.down('Space');
  await expect
    .poll(async () => (await state(page))?.player.speed ?? 0, { timeout: 120000 })
    .toBeGreaterThan(18);
  await playerCloseUp(page, 'r3-diving');
  await page.keyboard.up('Space');

  // --- Round 3: diving + banking hard left ---
  await page.mouse.move(60, 270);
  await page.keyboard.down('Space');
  await expect
    .poll(async () => Math.abs((await state(page))?.player.bank ?? 0), { timeout: 120000 })
    .toBeGreaterThan(0.35);
  await playerCloseUp(page, 'r3-diving-bank');
  await page.keyboard.up('Space');
  await page.mouse.move(640, 360);

  // --- Round 3: falling after being cut (the X may be the death spiral) ---
  // Full frame FIRST: the round ends the moment the player dies and the
  // upgrade overlay covers the screen ~2.5s of game time later, and the
  // orbit camera can put the falling kite off-frame for a close-up clip.
  // Deterministic kill via the debug hook: waiting for a natural cut
  // stalls (a bot dies first, the game sits on the upgrade screen, and
  // alive never flips false — that timed out the 180s poll on 7 Dec).
  await page.evaluate(() => window.__kiteDebug?.setTimeScale(1));
  await page.evaluate(() => window.__kiteDebug?.killPlayer());
  await expect
    .poll(async () => (await state(page))?.player.alive, { timeout: 30000 })
    .toBe(false);
  await page.screenshot({ path: 'screenshots/blackx-r3-falling-full.png' });
  await page.evaluate(() => window.__kiteDebug?.setTimeScale(1));
  await playerCloseUp(page, 'r3-falling-1');
  await page.waitForTimeout(1500);
  await playerCloseUp(page, 'r3-falling-2');

  expect(consoleErrors).toEqual([]);
});
