import { expect, test, type Page } from '@playwright/test';

// Round-2 doubling regression (Toni, 7 Dec 2026): after the first fix
// (Bayu lime) the kites STILL read as doubled in Round 2 — Bayu's lime
// rendered as a second dark green next to Angin's teal-green, and the
// string tint (0.55 lerp to white) was invisible, so no string could be
// traced to its kite. Once doubled, Toni couldn't tell which kite he
// controlled. This spec proves, from the live render, that all four kites
// + strings are unmistakable: distinct saturated string colours, pairwise
// distinct sail colours, and the gold "★ YOU" marker on the player kite.
// It also proves the wind + bird backsound scheduler is armed.
test.setTimeout(600_000);

function hexRgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

function rgbDist(a: string, b: string): number {
  const [r1, g1, b1] = hexRgb(a);
  const [r2, g2, b2] = hexRgb(b);
  return Math.hypot(r1 - r2, g1 - g2, b1 - b2);
}

async function state(page: Page) {
  return page.evaluate(() => window.__kiteDebug?.state());
}

test('distinct: 4 kites, 4 saturated strings, YOU marker, birds armed', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-chrome', 'desktop-only distinctness');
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
  await page.evaluate(() => window.__kiteDebug?.autopilot(true));
  await page.evaluate(() => window.__kiteDebug?.noCuts(true));
  await page.evaluate(() => window.__kiteDebug?.setTimeScale(2));
  await page.evaluate(() => window.__kiteDebug?.start());
  await expect
    .poll(async () => page.evaluate(() => window.__kiteDebug?.state().phase), { timeout: 60000 })
    .toBe('round');
  await expect
    .poll(async () => (await state(page))?.roundTime ?? 0, { timeout: 120000 })
    .toBeGreaterThan(3);

  const mid = await state(page);
  expect(mid?.kites.filter((k) => k.alive).length, 'all 4 kites flying mid-match').toBe(4);

  // --- sail colours: every pair of primaries far apart in RGB ---
  const primaries = mid!.kites.map((k) => k.colors[0]);
  for (let i = 0; i < primaries.length; i++) {
    for (let j = i + 1; j < primaries.length; j++) {
      const d = rgbDist(primaries[i], primaries[j]);
      expect(d, `${mid!.kites[i].name} ${primaries[i]} vs ${mid!.kites[j].name} ${primaries[j]} too close (${d.toFixed(0)})`).toBeGreaterThan(80);
    }
  }
  // Bayu specifically must not be green any more (the Round 2 clash was
  // Bayu-lime vs Angin teal-green).
  const bayu = mid!.kites.find((k) => k.name === 'Bayu')!;
  const angin = mid!.kites.find((k) => k.name === 'Angin')!;
  expect(rgbDist(bayu.colors[0], angin.colors[0]), 'Bayu vs Angin sail colours').toBeGreaterThan(150);

  // --- string colours: 4 distinct, each close to its own kite's primary
  // (saturated tint, not the old invisible near-white) ---
  const strings = await page.evaluate(() => window.__kiteDebug?.stringColors());
  expect(strings).toHaveLength(4);
  const stringHexes = strings!.map((s) => s.color);
  expect(new Set(stringHexes).size, `string colours must all differ: ${stringHexes.join(', ')}`).toBe(4);
  for (const s of strings!) {
    const kite = mid!.kites.find((k) => k.name === s.name)!;
    const d = rgbDist(s.color, kite.colors[0]);
    expect(d, `${s.name} string ${s.color} should stay close to its kite ${kite.colors[0]} (dist ${d.toFixed(0)})`).toBeLessThan(70);
    // Traceability: the string must be nearer its own kite's colour than
    // to any other kite's colour — otherwise it points at the wrong kite.
    for (const other of mid!.kites) {
      if (other.name === s.name) continue;
      expect(
        d,
        `${s.name} string ${s.color} is nearer ${other.name} ${other.colors[0]} (${rgbDist(s.color, other.colors[0]).toFixed(0)}) than its own kite`,
      ).toBeLessThan(rgbDist(s.color, other.colors[0]));
    }
  }

  // --- the player kite carries the gold YOU marker ---
  expect(await page.evaluate(() => window.__kiteDebug?.hasPlayerMarker()), 'player kite must carry the YOU marker').toBe(true);

  // --- backsound: bird scheduler armed after the start gesture ---
  const audio = await page.evaluate(() => window.__kiteDebug?.audioState());
  expect(audio?.birds, 'bird chirp scheduler must be armed').toBe(true);

  await page.screenshot({ path: `screenshots/distinct-midmatch-${testInfo.project.name}.png` });

  expect(consoleErrors).toEqual([]);
  expect(pageErrors).toEqual([]);
});
