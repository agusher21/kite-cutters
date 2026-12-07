// Sustained-session perf repro for the "nge double lama kelamaan" report:
// runs the game on autopilot for ~5 min and samples rendered FPS, JS heap
// and the Chromium GPU-process RSS over time. A progressive slowdown shows
// as FPS falling and/or GPU RSS climbing while the frame count grows.
//
// Usage: node scripts/repro-perf.mjs [seconds] [port]
// The app must already be built (npm run build); the script serves dist/
// with `vite preview` on the given port.
import { chromium } from '@playwright/test';
import { spawn, execSync } from 'node:child_process';

const DURATION_S = Number(process.argv[2] ?? 300);
const PORT = Number(process.argv[3] ?? 5199);
const SAMPLE_EVERY_S = 20;

function gpuPids() {
  try {
    const out = execSync(`ps -eo pid,args | grep '[t]ype=gpu-process' | awk '{print $1}'`, {
      encoding: 'utf8',
    }).trim();
    return new Set(out ? out.split('\n').map((s) => s.trim()) : []);
  } catch {
    return new Set();
  }
}

function gpuRssMBFor(pids) {
  if (pids.size === 0) return null;
  try {
    const out = execSync(`ps -o pid=,rss= -p ${[...pids].join(',')}`, { encoding: 'utf8' }).trim();
    if (!out) return null;
    return (
      out
        .split('\n')
        .reduce((sum, line) => sum + Number(line.trim().split(/\s+/)[1] || 0), 0) / 1024
    );
  } catch {
    return null;
  }
}

const gpuBefore = gpuPids();

const preview = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort'], {
  cwd: process.cwd(),
  stdio: 'ignore',
});
await new Promise((r) => setTimeout(r, 2500));

const browser = await chromium.launch({
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
});
// This browser's GPU process(es): pids that appeared after launch.
const ownGpuPids = new Set([...gpuPids()].filter((p) => !gpuBefore.has(p)));
const gpuRssMB = () => gpuRssMBFor(ownGpuPids);
const page = await browser.newPage({ viewport: { width: 480, height: 270 } });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => {
  if (m.type() === 'error') errors.push(m.text());
});

await page.goto(`http://127.0.0.1:${PORT}/`);
await page.waitForFunction(() => (window.__THREE_GAME_DIAGNOSTICS__?.frame ?? 0) > 10, null, { timeout: 30000 });
await page.evaluate(() => window.__kiteDebug?.autopilot(true));
await page.evaluate(() => window.__kiteDebug?.setTimeScale(20));
await page.keyboard.press('Enter');

const t0 = Date.now();
let prevFrame = 0;
let prevT = t0;
console.log('t(s)\tframe\tfps\tjsHeap(MB)\tgpuRSS(MB)\tphase\tround');
const rows = [];
for (let i = 0; i <= DURATION_S / SAMPLE_EVERY_S; i++) {
  if (i > 0) await page.waitForTimeout(SAMPLE_EVERY_S * 1000);
  // Keep the match flowing through upgrade picks.
  const card = page.locator('.upgrade-card').first();
  if (await card.isVisible().catch(() => false)) {
    await card.click().catch(() => undefined);
  }
  const s = await page.evaluate(() => {
    const d = window.__kiteDebug?.state();
    return {
      frame: window.__THREE_GAME_DIAGNOSTICS__?.frame ?? 0,
      heap: performance.memory ? performance.memory.usedJSHeapSize / 1048576 : null,
      phase: d?.phase ?? '?',
      round: d?.round ?? -1,
    };
  });
  const now = Date.now();
  const fps = (s.frame - prevFrame) / ((now - prevT) / 1000);
  const gpu = gpuRssMB();
  const t = Math.round((now - t0) / 1000);
  rows.push({ t, frame: s.frame, fps, heap: s.heap, gpu, phase: s.phase, round: s.round });
  console.log(
    `${t}\t${s.frame}\t${fps.toFixed(2)}\t${s.heap?.toFixed(1) ?? 'n/a'}\t${gpu?.toFixed(1) ?? 'n/a'}\t${s.phase}\t${s.round}`,
  );
  prevFrame = s.frame;
  prevT = now;
}

const first = rows.slice(1, 3);
const last = rows.slice(-2);
const avg = (rs, k) => rs.reduce((a, r) => a + (r[k] ?? 0), 0) / rs.length;
console.log('---');
console.log(`frames rendered: ${rows.at(-1).frame} in ${DURATION_S}s`);
console.log(`FPS early (first 40s): ${avg(first, 'fps').toFixed(2)}  late (last 40s): ${avg(last, 'fps').toFixed(2)}`);
console.log(`GPU RSS early: ${avg(first, 'gpu').toFixed(1)} MB  late: ${avg(last, 'gpu').toFixed(1)} MB`);
console.log(`JS heap early: ${avg(first, 'heap').toFixed(1)} MB  late: ${avg(last, 'heap').toFixed(1)} MB`);
console.log(`page errors: ${errors.length}${errors.length ? ' — ' + errors.slice(0, 3).join(' | ') : ''}`);

await browser.close();
preview.kill();
process.exit(0);
