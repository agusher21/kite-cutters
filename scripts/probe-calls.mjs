// Quick probe: do draw calls / triangles grow over a sustained session?
// If the scene graph accumulates objects, calls/triangles climb with time.
import { chromium } from '@playwright/test';
import { spawn } from 'node:child_process';

const PORT = 5198;
const preview = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort'], {
  cwd: process.cwd(),
  stdio: 'ignore',
});
await new Promise((r) => setTimeout(r, 2500));
// Wait until the preview actually answers before navigating.
for (let i = 0; i < 20; i++) {
  try {
    const res = await fetch(`http://127.0.0.1:${PORT}/`);
    if (res.ok) break;
  } catch {
    /* not up yet */
  }
  await new Promise((r) => setTimeout(r, 1000));
}
const browser = await chromium.launch({ args: ['--no-sandbox', '--disable-dev-shm-usage'] });
const page = await browser.newPage({ viewport: { width: 480, height: 270 } });
await page.goto(`http://127.0.0.1:${PORT}/`);
await page.waitForFunction(() => (window.__THREE_GAME_DIAGNOSTICS__?.frame ?? 0) > 10, null, { timeout: 30000 });
await page.evaluate(() => window.__kiteDebug?.autopilot(true));
await page.evaluate(() => window.__kiteDebug?.setTimeScale(20));
await page.keyboard.press('Enter');
console.log('t(s)\tframe\tcalls\ttriangles\tphase');
for (let i = 0; i <= 9; i++) {
  if (i > 0) await page.waitForTimeout(20000);
  const card = page.locator('.upgrade-card').first();
  if (await card.isVisible().catch(() => false)) await card.click().catch(() => undefined);
  const s = await page.evaluate(() => {
    const d = window.__kiteDebug?.state();
    return { frame: d?.frame ?? 0, calls: d?.calls ?? -1, triangles: d?.triangles ?? -1, phase: d?.phase ?? '?' };
  });
  console.log(`${i * 20}\t${s.frame}\t${s.calls}\t${s.triangles}\t${s.phase}`);
}
await browser.close();
preview.kill();
process.exit(0);
