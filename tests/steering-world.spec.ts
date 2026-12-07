import { expect, test, type Page } from '@playwright/test';

// Issue 3 (Toni, 7 Dec 2026): LIVE, holding the mouse far left ~9s the
// kite moved RIGHT on screen (565 -> 740 px) with wind 7-8 m/s, and a 23s
// far-left hold left screen X ~750-765 px. BUT the headless steering spec
// passes (overlapped hold-left world z 4.8 -> -11.3, 16.1 m north) — and
// the camera follows the player kite, so screen pixels are a confounded
// measure. This settles it in WORLD coordinates, one FRESH round per
// window (spawn is far from every wall, so no wall bounce can contaminate
// the measurement): hold-left vs hold-right vs no-input, sampling the
// player kite's WORLD x/z + heading + wind over fixed game-time windows,
// plus the player kite's SCREEN x during the holds to show whether the
// camera masks the world movement.
test.setTimeout(600_000);
test.use({ viewport: { width: 1280, height: 720 } });

async function state(page: Page) {
  return page.evaluate(() => window.__kiteDebug?.state());
}

type Sample = { rt: number; phase: string; x: number; z: number; heading: number; speed: number; wind: number; gust: boolean; screenX: number };

async function startFreshRound(page: Page): Promise<void> {
  await page.evaluate(() => window.__kiteDebug?.seed(12345));
  await page.evaluate(() => window.__kiteDebug?.setTimeScale(1));
  await page.evaluate(() => window.__kiteDebug?.invulnerable(true));
  await page.evaluate(() => window.__kiteDebug?.noCuts(true));
  await page.evaluate(() => window.__kiteDebug?.start());
  await expect
    .poll(async () => page.evaluate(() => window.__kiteDebug?.state().phase), { timeout: 60000 })
    .toBe('round');
}

/** Sample for `gameSeconds` of round time (or until the phase leaves
 * 'round'); logs every sample so the raw series is in the test output. */
async function sampleWindow(page: Page, label: string, gameSeconds: number): Promise<Sample[]> {
  const samples: Sample[] = [];
  const s0 = await state(page);
  const rt0 = s0?.roundTime ?? 0;
  while (true) {
    const s = await state(page);
    if (!s) {
      console.log(`${label}: state() null, stopping window`);
      break;
    }
    if (s.phase !== 'round') {
      console.log(`${label}: phase left 'round' -> '${s.phase}' at rt=${s.roundTime.toFixed(1)}, stopping window`);
      break;
    }
    const sp = await page.evaluate(() => window.__kiteDebug?.screenPositions());
    samples.push({
      rt: s.roundTime,
      phase: s.phase,
      x: s.player.x,
      z: s.player.z,
      heading: s.player.heading,
      speed: s.player.speed,
      wind: s.windSpeed,
      gust: s.gusting,
      screenX: sp?.[0]?.x ?? -1,
    });
    if (s.roundTime >= rt0 + gameSeconds) break;
  }
  for (const sm of samples) {
    console.log(
      `${label} rt=${sm.rt.toFixed(1)} x=${sm.x.toFixed(1)} z=${sm.z.toFixed(1)} hdg=${sm.heading.toFixed(2)} spd=${sm.speed.toFixed(1)} wind=${sm.wind.toFixed(1)}${sm.gust ? ' GUST' : ''} scrX=${sm.screenX.toFixed(2)}`,
    );
  }
  return samples;
}

/** Lateral rate over the first `secs` game-seconds of a window. */
function windowRate(samples: Sample[], secs: number): { dz: number; dx: number; dt: number; rateZ: number; rateX: number } {
  const a = samples[0];
  const t0 = a?.rt ?? 0;
  let b = samples[samples.length - 1];
  for (const s of samples) {
    if (s.rt <= t0 + secs) b = s;
  }
  const dt = (b?.rt ?? 0) - t0;
  return { dz: (b?.z ?? 0) - (a?.z ?? 0), dx: (b?.x ?? 0) - (a?.x ?? 0), dt, rateZ: ((b?.z ?? 0) - (a?.z ?? 0)) / Math.max(dt, 0.001), rateX: ((b?.x ?? 0) - (a?.x ?? 0)) / Math.max(dt, 0.001) };
}

test('world-coordinate steering: hold-left vs hold-right vs no-input', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-chrome', 'desktop-only probe');
  const consoleErrors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(m.text());
  });

  await page.goto('/');
  await page.waitForFunction(() => (window.__THREE_GAME_DIAGNOSTICS__?.frame ?? 0) > 10, null, { timeout: 30000 });

  // --- Window 1: NO INPUT (mouse dead-centre) — the wind baseline. ---
  // Mouse first: it must already be in place when the round starts.
  await page.mouse.move(640, 360);
  await startFreshRound(page);
  const none = await sampleWindow(page, 'NO-INPUT ', 6);
  const rNone = windowRate(none, 4);
  console.log(
    `NO-INPUT  : dz=${rNone.dz.toFixed(1)}m dx=${rNone.dx.toFixed(1)}m over ${rNone.dt.toFixed(1)}s game -> z-rate ${rNone.rateZ.toFixed(2)} m/s, x-rate ${rNone.rateX.toFixed(2)} m/s, wind ${Math.min(...none.map((s) => s.wind)).toFixed(1)}-${Math.max(...none.map((s) => s.wind)).toFixed(1)} m/s`,
  );

  // --- Window 2: HOLD LEFT (mouse far left) — must fly north (-z). ---
  await page.mouse.move(60, 270);
  await startFreshRound(page);
  const left = await sampleWindow(page, 'HOLD-LEFT', 6);
  const rLeft = windowRate(left, 4);
  const leftScreen = left.map((s) => s.screenX);
  console.log(
    `HOLD-LEFT : dz=${rLeft.dz.toFixed(1)}m dx=${rLeft.dx.toFixed(1)}m over ${rLeft.dt.toFixed(1)}s game -> z-rate ${rLeft.rateZ.toFixed(2)} m/s, x-rate ${rLeft.rateX.toFixed(2)} m/s, wind ${Math.min(...left.map((s) => s.wind)).toFixed(1)}-${Math.max(...left.map((s) => s.wind)).toFixed(1)} m/s ` +
      `| heading end ${left[left.length - 1]?.heading.toFixed(2)} (target -1.57) | screenX ${Math.min(...leftScreen).toFixed(2)}-${Math.max(...leftScreen).toFixed(2)} while world z moved ${((left[0]?.z ?? 0) - (left[left.length - 1]?.z ?? 0)).toFixed(1)} m north`,
  );

  // --- Window 3: HOLD RIGHT (mouse far right) — must fly south (+z). ---
  await page.mouse.move(1220, 270);
  await startFreshRound(page);
  const right = await sampleWindow(page, 'HOLD-RIGHT', 6);
  const rRight = windowRate(right, 4);
  console.log(
    `HOLD-RIGHT: dz=${rRight.dz.toFixed(1)}m dx=${rRight.dx.toFixed(1)}m over ${rRight.dt.toFixed(1)}s game -> z-rate ${rRight.rateZ.toFixed(2)} m/s, x-rate ${rRight.rateX.toFixed(2)} m/s, wind ${Math.min(...right.map((s) => s.wind)).toFixed(1)}-${Math.max(...right.map((s) => s.wind)).toFixed(1)} m/s ` +
      `| heading end ${right[right.length - 1]?.heading.toFixed(2)} (target +1.57)`,
  );

  await testInfo.attach('steering-world-samples', {
    body: JSON.stringify({ none, left, right }, null, 2),
    contentType: 'application/json',
  });

  // The verdict: steering must move the kite at least 5 m/s faster than
  // the wind drift alone, in the commanded direction. If hold-left is no
  // better than no-input, steering is genuinely broken live.
  expect(none.length, 'no-input window must have samples').toBeGreaterThan(3);
  expect(left.length, 'hold-left window must have samples').toBeGreaterThan(3);
  expect(right.length, 'hold-right window must have samples').toBeGreaterThan(3);
  expect(rLeft.rateZ, `hold-left z-rate ${rLeft.rateZ.toFixed(2)} should beat no-input ${rNone.rateZ.toFixed(2)} by 5 m/s north`).toBeLessThan(rNone.rateZ - 5);
  expect(rRight.rateZ, `hold-right z-rate ${rRight.rateZ.toFixed(2)} should beat no-input ${rNone.rateZ.toFixed(2)} by 5 m/s south`).toBeGreaterThan(rNone.rateZ + 5);
  expect(consoleErrors).toEqual([]);
});
