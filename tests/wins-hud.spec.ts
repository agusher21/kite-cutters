import { expect, test, type Page } from '@playwright/test';

// Issue 1 probe (Toni, 7 Dec 2026): the in-round Wins HUD allegedly lags
// one round LIVE — after Round 2 (true tally 0-2) it showed 0-1 through
// all of Round 3, catching up only at the end of Round 3. The sim counter
// is correct (unit test). This samples the DOM wins text AND the sim wins
// ATOMICALLY (one evaluate reads both, so no CDP round-trip skew) through
// a full autopilot match and flags every span where they disagree for
// longer than 2s of wall time (the HUD refreshes at ~8Hz).
test.setTimeout(600_000);
test.use({ viewport: { width: 1280, height: 720 } });

type Sample = { t: number; phase: string; round: number; simP: number; simB: number; dom: string };

async function sample(page: Page): Promise<Sample | null> {
  return page.evaluate(() => {
    const s = window.__kiteDebug?.state();
    const el = document.getElementById('wins-value');
    if (!s || !el) return null;
    return {
      t: Math.round(performance.now()),
      phase: s.phase,
      round: s.round,
      simP: s.wins.player,
      simB: Math.max(...s.wins.bots),
      dom: el.textContent ?? '',
    };
  });
}

test('wins HUD matches the sim tally during every round (no one-round lag)', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-chrome', 'desktop-only probe');
  const consoleErrors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(m.text());
  });

  await page.goto('/');
  await page.waitForFunction(() => (window.__THREE_GAME_DIAGNOSTICS__?.frame ?? 0) > 10, null, { timeout: 30000 });
  await page.evaluate(() => window.__kiteDebug?.seed(12345));
  await page.evaluate(() => window.__kiteDebug?.autopilot(true));
  await page.evaluate(() => window.__kiteDebug?.setTimeScale(10));
  await page.keyboard.press('Enter');
  await expect
    .poll(async () => page.evaluate(() => window.__kiteDebug?.state().phase), { timeout: 60000 })
    .toBe('round');

  const samples: Sample[] = [];
  let endRound = 0;
  const t0 = Date.now();
  while (Date.now() - t0 < 420_000) {
    const sm = await sample(page);
    if (sm) {
      samples.push(sm);
      if (sm.phase === 'matchEnd') {
        endRound = sm.round;
        break;
      }
      if (sm.phase === 'upgrade') {
        const card = page.locator('.upgrade-card').first();
        if (await card.isVisible().catch(() => false)) await card.click().catch(() => undefined);
      }
    }
  }
  expect(endRound, 'match should reach matchEnd').toBeGreaterThan(0);
  console.log(`match ended after round ${endRound}, samples=${samples.length}`);

  const parse = (text: string): [number, number] | null => {
    const m = text.match(/(\d+)\s*[—–-]\s*(\d+)/);
    return m ? [Number(m[1]), Number(m[2])] : null;
  };
  type Span = { from: number; to: number; phase: string; round: number; dom: string; sim: string };
  const spans: Span[] = [];
  for (const sm of samples) {
    if (sm.phase === 'menu' || sm.phase === 'matchEnd') continue;
    const parsed = parse(sm.dom);
    if (parsed && parsed[0] === sm.simP && parsed[1] === sm.simB) continue;
    const last = spans[spans.length - 1];
    if (last && sm.t - last.to < 2000 && last.round === sm.round) {
      last.to = sm.t;
      last.dom = sm.dom;
      last.sim = `${sm.simP}-${sm.simB}`;
    } else {
      spans.push({ from: sm.t, to: sm.t, phase: sm.phase, round: sm.round, dom: sm.dom, sim: `${sm.simP}-${sm.simB}` });
    }
  }
  for (const sp of spans) {
    console.log(
      `STALE HUD span ${(sp.from / 1000).toFixed(1)}s-${(sp.to / 1000).toFixed(1)}s round ${sp.round} phase ${sp.phase}: DOM "${sp.dom}" vs sim ${sp.sim}`,
    );
  }
  let lastRound = 0;
  for (const sm of samples) {
    if (sm.phase === 'round' && sm.round !== lastRound) {
      lastRound = sm.round;
      console.log(`round ${sm.round} starts at ${(sm.t / 1000).toFixed(1)}s: DOM "${sm.dom}" sim ${sm.simP}-${sm.simB}`);
    }
  }

  await testInfo.attach('wins-hud-samples', {
    body: JSON.stringify(samples, null, 2),
    contentType: 'application/json',
  });

  // Guard against a broken probe (0 samples passed vacuously in run 1).
  // Threshold is 5, not 20: a 3-round sweep ends the match early and
  // yields only ~17 samples at headless speed (run 3, 7 Dec 2026), while
  // a dead probe yields 0. The real assertion is the stale-span check
  // above — a one-round lag would disagree for a whole round, not one
  // sample — and it runs over every sample regardless of count.
  expect(samples.length, 'probe must have sampled the match (0 samples = broken probe)').toBeGreaterThan(5);
  expect(spans.length, `HUD wins lagged the sim tally in ${spans.length} span(s) — see STALE HUD lines above`).toBe(0);
  expect(consoleErrors).toEqual([]);
});
