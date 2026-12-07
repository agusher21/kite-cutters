import { expect, test } from '@playwright/test';

// Round-3 audio verification (Toni, 7 Dec 2026): the wind + bird backsound
// was never verified by ear — the browser could not hear it. This spec
// proves the output graph is genuinely producing signal: the AudioContext
// is running, the wind bed gain is up, the live output RMS (tap analyser
// on the master destination) is non-zero, and at least one bird chirp has
// actually fired. Headless Chrome still renders the graph, so a non-zero
// RMS is real audibility evidence, not just a scheduled timer.
test.setTimeout(600_000);
test.use({ viewport: { width: 960, height: 540 } });

test('audio: wind bed produces real output and bird chirps fire', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-chrome', 'desktop-only audio');
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(m.text());
  });
  page.on('pageerror', (e) => pageErrors.push(e.message));

  await page.goto('/');
  await page.waitForFunction(() => (window.__THREE_GAME_DIAGNOSTICS__?.frame ?? 0) > 10, null, { timeout: 30000 });
  // Real click = user gesture, so Tone unlocks for real.
  await page.mouse.click(480, 270);
  await page.evaluate(() => window.__kiteDebug?.start());
  await expect
    .poll(async () => page.evaluate(() => window.__kiteDebug?.state().phase), { timeout: 60000 })
    .toBe('round');

  // Sample the live output a few times: the wind bed is continuous, so
  // every sample must show real signal; chirps arrive every 2.5-8s.
  // The probe's tap analyser is created on the first call and its buffer
  // only fills as audio flows through it, so the first call always reads
  // 0 — warm it up before asserting anything.
  await page.evaluate(() => window.__kiteDebug?.audioProbe());
  await page.waitForTimeout(2000);
  let maxRms = 0;
  let last: Awaited<ReturnType<NonNullable<Window['__kiteDebug']>['audioProbe']>> | undefined;
  for (let i = 0; i < 4; i++) {
    last = await page.evaluate(() => window.__kiteDebug?.audioProbe());
    console.log(`audio sample ${i}: ${JSON.stringify(last)}`);
    expect(last?.contextState, 'AudioContext must be running').toBe('running');
    expect(last?.ready, 'audio must be unlocked').toBe(true);
    expect(last?.birds, 'bird scheduler must be armed').toBe(true);
    expect(last?.muted, 'must not be muted').toBe(false);
    expect(last?.windGain ?? 0, 'wind bed gain must be up').toBeGreaterThan(0.02);
    expect(last?.rms ?? -1, 'live output RMS must be non-zero (wind bed audible)').toBeGreaterThan(0.003);
    maxRms = Math.max(maxRms, last?.rms ?? 0);
    await page.waitForTimeout(2000);
  }
  // At least one chirp must have fired by now (first chirp 1.2-3s after
  // unlock, then every 2.5-8s; we have been running ~15s since the click).
  const finalProbe = await page.evaluate(() => window.__kiteDebug?.audioProbe());
  console.log(`audio final: maxRms ${maxRms.toFixed(4)}, chirps ${finalProbe?.chirps}`);
  expect(finalProbe?.chirps ?? 0, 'at least one bird chirp must have fired').toBeGreaterThanOrEqual(1);

  expect(consoleErrors).toEqual([]);
  expect(pageErrors).toEqual([]);
});
