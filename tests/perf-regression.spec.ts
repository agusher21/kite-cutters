import { expect, test } from '@playwright/test';

// Regression test for Toni's live report (7 Dec 2026): "nge double lama
// kelamaan kalau main" — the longer a session ran, the heavier the game
// got. Root cause: KiteView.update() called LineGeometry.setPositions()
// every rendered frame, and setPositions() allocates a brand-new
// InstancedInterleavedBuffer (plus a fresh GPU buffer) on every call; the
// old buffers were never freed — 4 new GPU buffers per frame, ~14,400 per
// minute at 60fps. The fix writes the string points into one pre-allocated
// buffer in place. This test FAILS on the old code (buffer identity churns
// on every frame) and PASSES on the fixed code (identity stable).
test.setTimeout(180_000);
test.use({ viewport: { width: 960, height: 540 } });

test('string GPU buffers stay stable across a sustained session', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-chrome', 'desktop-only');
  const consoleErrors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text());
  });

  await page.goto('/');
  await page.waitForFunction(() => (window.__THREE_GAME_DIAGNOSTICS__?.frame ?? 0) > 10, null, {
    timeout: 30000,
  });
  await page.evaluate(() => window.__kiteDebug?.autopilot(true));
  await page.evaluate(() => window.__kiteDebug?.setTimeScale(20));
  await page.keyboard.press('Enter');
  // The round at 20x can end within a few real seconds (autopilot player
  // cut early, or the 2.5s roundEnd phase passing inside one frame), so
  // a poll for exactly 'round' misses it when a CDP sample lands late.
  // The buffer check is phase-agnostic — it only needs the game running
  // and frames rendering — so accept any phase past the countdown.
  await expect
    .poll(async () => page.evaluate(() => window.__kiteDebug?.state().phase), { timeout: 60000 })
    .not.toBe('menu');
  await expect
    .poll(async () => page.evaluate(() => window.__kiteDebug?.state().phase), { timeout: 60000 })
    .not.toBe('countdown');

  const ids = () => page.evaluate(() => window.__kiteDebug?.stringBufferIds());
  const first = await ids();
  expect(first).toHaveLength(4);

  // Let at least 20 more frames render. At headless SwiftShader speeds
  // this is still many frames — and the bug reallocated on EVERY frame,
  // so even a handful of frames would catch it.
  const frame0 = await page.evaluate(() => window.__THREE_GAME_DIAGNOSTICS__?.frame ?? 0);
  await page.waitForFunction((f0) => (window.__THREE_GAME_DIAGNOSTICS__?.frame ?? 0) >= f0 + 20, frame0, {
    timeout: 120000,
  });
  expect(await ids()).toEqual(first);
  expect(consoleErrors).toEqual([]);
});
