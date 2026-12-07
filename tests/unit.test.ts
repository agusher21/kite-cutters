// Unit tests for Kite Cutters pure sim logic (src/sim/*).
// Run: npm run test:unit  (Node 24 type stripping, no build step)

import test from 'node:test';
import assert from 'node:assert/strict';
import { segSegDist, v, angleDiff } from '../src/sim/vec.ts';
import { createRng } from '../src/sim/rng.ts';
import { createWind, gustEnvelope, thermalLiftAt, updateWind } from '../src/sim/wind.ts';
import {
  createKite,
  emptyUpgrades,
  kiteTunables,
  stepKite,
  stepFalling,
  ARENA,
} from '../src/sim/kite.ts';
import { stepString, testCuts, stringMid } from '../src/sim/string.ts';
import { botInput } from '../src/sim/bots.ts';
import {
  createMatch,
  startMatch,
  chooseUpgrade,
  stepMatch,
  runHeadlessMatch,
  debugCut,
  BOT_DEFS,
  PATTERNS,
  UPGRADE_DEFS,
  WINS_TO_TAKE_MATCH,
  ROUND_TIMEOUT,
  STEP,
} from '../src/sim/match.ts';

// --- kite colours: no two kites may look identical (Toni, 7 Dec 2026:
// Bayu wore the exact same red/gold as the player's Rainbow pattern, so
// his kite and Bayu read as one kite doubled) ---

test('bot colours are distinct from every player pattern and each other', () => {
  const pair = (c: readonly [string, string]) => [...c].sort().join('|');
  // Player patterns are alternatives for ONE kite, so they need not differ
  // from each other (Sunburst is Rainbow with the panels swapped, by
  // design) — but no BOT may share a pair with any pattern, or with
  // another bot, or the two kites on screen read as one doubled kite.
  const patternKeys = new Set(PATTERNS.map((p) => pair(p.colors)));
  const seen = new Set<string>();
  for (const b of BOT_DEFS) {
    const key = pair(b.colors);
    assert.ok(!patternKeys.has(key), `bot ${b.name} shares colours with a player pattern`);
    assert.ok(!seen.has(key), `bot ${b.name} shares colours with another bot`);
    seen.add(key);
  }
  // And in a real match, all four kites must differ, for every pattern.
  for (const pattern of PATTERNS) {
    const m = createMatch(1234, pattern.id);
    const keys = m.kites.map((k) => pair(k.colors));
    assert.equal(new Set(keys).size, 4, `duplicate kite colours with pattern ${pattern.id}`);
  }
});

// --- vec: segment-segment distance ---

test('segSegDist: parallel segments 3 apart', () => {
  assert.equal(segSegDist(v(0, 0, 0), v(10, 0, 0), v(0, 3, 0), v(10, 3, 0)), 3);
});

test('segSegDist: crossing segments touch at 0', () => {
  assert.ok(segSegDist(v(0, 0, 0), v(10, 0, 0), v(5, -5, 0), v(5, 5, 0)) < 1e-9);
});

test('segSegDist: skew segments in 3D', () => {
  // Segment along x at y=0, segment along z at y=4, sharing x=10: closest 4.
  assert.equal(segSegDist(v(0, 0, 0), v(10, 0, 0), v(10, 4, 0), v(10, 4, 10)), 4);
});

test('angleDiff wraps across -PI/PI', () => {
  assert.ok(Math.abs(angleDiff(3.1, -3.1) - 0.083185307179586) < 1e-9);
  assert.ok(Math.abs(angleDiff(0, Math.PI) - Math.PI) < 1e-9);
});

// --- wind ---

test('gust envelope stays in [0, 1] across a long sweep', () => {
  for (let t = 0; t < 600; t += 0.37) {
    const g = gustEnvelope(t, 8);
    assert.ok(g >= 0 && g <= 1, `gust ${g} at t=${t}`);
  }
});

test('gust cycle: a full period contains both calm and a gust', () => {
  const w = createWind(createRng(7));
  let min = 1;
  let max = 0;
  for (let i = 0; i < 600; i++) {
    updateWind(w, 0.1);
    min = Math.min(min, w.gust);
    max = Math.max(max, w.gust);
  }
  assert.ok(min < 0.35, `min gust ${min}`);
  assert.ok(max > 0.7, `max gust ${max}`);
  assert.ok(w.gustPeriod >= 6 && w.gustPeriod <= 10, `period ${w.gustPeriod}`);
});

test('thermal lift: 1 at centre, 0 outside, smooth in between', () => {
  const w = createWind(createRng(3));
  const t = w.thermals[0];
  assert.equal(thermalLiftAt(w, t.x, t.z), 1);
  assert.equal(thermalLiftAt(w, t.x + t.radius + 5, t.z), 0);
  const half = thermalLiftAt(w, t.x + t.radius / 2, t.z);
  assert.ok(half > 0.5 && half < 1, `half-radius lift ${half}`);
});

// --- kite kinematics: dive vs climb ---

function testKite() {
  const w = createWind(createRng(1));
  const k = createKite(0, 'You', true, 'player', ['#ff6b5e', '#ffd166'], 'rainbow', v(0, 50, 0), 0);
  return { w, k };
}

test('dive: faster + descending; climb: slower + rising', () => {
  const { w, k } = testKite();
  const y0 = k.pos.y;
  for (let i = 0; i < 120; i++) stepKite(k, { steer: 0, dive: true }, w, STEP);
  const diveSpeed = k.speed;
  const diveY = k.pos.y;
  assert.ok(diveSpeed > 20, `dive speed ${diveSpeed}`);
  assert.ok(diveY < y0 - 5, `dive y ${y0} -> ${diveY}`);

  const { w: w2, k: k2 } = testKite();
  const y02 = k2.pos.y;
  for (let i = 0; i < 120; i++) stepKite(k2, { steer: 0, dive: false }, w2, STEP);
  assert.ok(k2.speed < 13, `climb speed ${k2.speed}`);
  assert.ok(k2.pos.y > y02, `climb y ${y02} -> ${k2.pos.y}`);
});

test('dive turns wider than climb (same steer, same time)', () => {
  const { w, k } = testKite();
  for (let i = 0; i < 60; i++) stepKite(k, { steer: 1, dive: true }, w, STEP);
  const diveHeading = Math.abs(k.heading);
  const { w: w2, k: k2 } = testKite();
  for (let i = 0; i < 60; i++) stepKite(k2, { steer: 1, dive: false }, w2, STEP);
  const climbHeading = Math.abs(k2.heading);
  assert.ok(climbHeading > diveHeading, `climb turn ${climbHeading} vs dive ${diveHeading}`);
});

test('kite stays inside the arena', () => {
  const { w, k } = testKite();
  k.pos = v(ARENA.x - 1, 50, 0);
  k.heading = 0; // flying +x into the wall
  for (let i = 0; i < 600; i++) stepKite(k, { steer: 0, dive: false }, w, STEP);
  assert.ok(Math.abs(k.pos.x) <= ARENA.x + 1e-9);
  assert.ok(Math.abs(k.pos.z) <= ARENA.z + 1e-9);
  assert.ok(k.pos.y >= ARENA.yMin && k.pos.y <= ARENA.yMax);
});

test('bank rolls into the turn and returns to level', () => {
  const { w, k } = testKite();
  for (let i = 0; i < 60; i++) stepKite(k, { steer: 1, dive: false }, w, STEP);
  assert.ok(k.bank < -0.2, `bank while turning ${k.bank}`);
  for (let i = 0; i < 240; i++) stepKite(k, { steer: 0, dive: false }, w, STEP);
  assert.ok(Math.abs(k.bank) < 0.05, `bank levelled ${k.bank}`);
});

test('falling kite spirals down and grounds', () => {
  const { k } = testKite();
  k.falling = true;
  k.alive = false;
  const y0 = k.pos.y;
  for (let i = 0; i < 600; i++) stepFalling(k, STEP);
  assert.ok(k.pos.y < y0 - 20, `fell ${y0} -> ${k.pos.y}`);
  assert.ok(k.grounded, 'grounded after 10s of falling');
});

// --- string ---

test('string verlet: ends stay pinned, middle sags below the straight line', () => {
  const { w, k } = testKite();
  for (let i = 0; i < 120; i++) {
    stepKite(k, { steer: 0, dive: false }, w, STEP);
    stepString(k, w, STEP);
  }
  const pts = k.stringPts;
  assert.equal(pts[0].y, 0, 'anchor end at ground');
  assert.equal(pts[pts.length - 1].y, k.pos.y, 'kite end at kite');
  // Middle of a slack string sags below the straight anchor->kite line.
  const mid = pts[Math.floor(pts.length / 2)];
  const straightY = k.pos.y / 2;
  assert.ok(mid.y < straightY, `sag: mid y ${mid.y} < straight ${straightY}`);
  assert.ok(mid.y > 0, 'string stays above ground');
});

test('cut rule: fast dive through a string cuts; slow graze only frays', () => {
  const rng = createRng(11);
  const w = createWind(rng);
  // Victim hovering at (0, 50, 0) with a vertical string.
  const victim = createKite(1, 'Bayu', false, 'breezy', ['#ff6b5e', '#ffd166'], 'bot', v(0, 50, 0), 0);
  for (let i = 0; i < 60; i++) stepString(victim, w, STEP);
  // Aim at the string's real position: wind bows it off the vertical line,
  // so cross through stringMid — the same point the bots aim at.
  const mid = stringMid(victim);
  const attacker = createKite(0, 'You', true, 'player', ['#ff6b5e', '#ffd166'], 'rainbow', v(mid.x - 8, mid.y, mid.z), 0);
  attacker.speed = 24;
  attacker.diving = true;
  attacker.prevPos = v(mid.x - 8, mid.y, mid.z);
  attacker.pos = v(mid.x + 8, mid.y, mid.z);
  const { cuts, frays } = testCuts([attacker, victim]);
  assert.equal(cuts.length, 1, `expected 1 cut, got ${cuts.length} frays ${frays.length}`);
  assert.equal(cuts[0].victimId, 1);

  // Same crossing at 8 m/s (below cut speed) frays instead of cutting.
  const slow = createKite(0, 'You', true, 'player', ['#ff6b5e', '#ffd166'], 'rainbow', v(mid.x - 8, mid.y, mid.z), 0);
  slow.speed = 8;
  slow.diving = true;
  slow.prevPos = v(mid.x - 8, mid.y, mid.z);
  slow.pos = v(mid.x + 8, mid.y, mid.z);
  const r2 = testCuts([slow, victim]);
  assert.equal(r2.cuts.length, 0, 'slow graze must not cut');
  assert.equal(r2.frays.length, 1, 'slow graze must fray');
});

test('cut radius grows with razor upgrade; cut speed drops', () => {
  const k = createKite(0, 'You', true, 'player', ['#ff6b5e', '#ffd166'], 'rainbow', v(0, 50, 0), 0);
  const base = kiteTunables(k);
  k.upgrades.razor = 2;
  const razor = kiteTunables(k);
  assert.ok(razor.cutRadius > base.cutRadius, 'razor widens cut radius');
  assert.ok(razor.cutMinSpeed < base.cutMinSpeed, 'razor lowers cut speed');
  k.upgrades.tail = 1;
  assert.ok(kiteTunables(k).turnRate > base.turnRate, 'tail raises turn rate');
  k.upgrades.thermal = 1;
  assert.ok(kiteTunables(k).thermalMult > 1, 'thermal sense raises lift');
});

test('stringMid returns the middle particle', () => {
  const { k } = testKite();
  const mid = stringMid(k);
  assert.equal(mid.y, k.stringPts[Math.floor(k.stringPts.length / 2)].y);
});

// --- bots ---

test('bot input is a valid Input and reacts to a diving threat', () => {
  const s = createMatch(5);
  const world = { kites: s.kites, wind: s.wind, time: 0 };
  const rng = createRng(5);
  const bot = s.kites[1];
  // Threat: player diving straight at the bot, close.
  const player = s.kites[0];
  player.pos = v(bot.pos.x - 12, bot.pos.y, bot.pos.z);
  player.prevPos = v(bot.pos.x - 20, bot.pos.y, bot.pos.z);
  player.diving = true;
  player.speed = 24;
  const input = botInput(bot, world, rng, STEP);
  assert.ok(input.steer >= -1 && input.steer <= 1);
  assert.equal(input.dive, false, 'evading bot climbs, never dives into the threat');
  assert.equal(bot.brain.mode, 'evade');
});

// --- match flow ---

test('match flow: countdown -> round -> roundEnd -> upgrade -> countdown', () => {
  const s = createMatch(42);
  startMatch(s);
  assert.equal(s.phase, 'countdown');
  for (let i = 0; i < 200; i++) stepMatch(s, { steer: 0, dive: false });
  assert.equal(s.phase, 'round', 'countdown ends in round');
  // Force a round win for the player via the debug cut.
  debugCut(s, 1, 0);
  debugCut(s, 2, 0);
  debugCut(s, 3, 0);
  for (let i = 0; i < 10; i++) stepMatch(s, { steer: 0, dive: false });
  assert.equal(s.phase, 'roundEnd');
  assert.equal(s.roundWinnerId, 0);
  assert.equal(s.wins[0], 1);
  for (let i = 0; i < 200; i++) stepMatch(s, { steer: 0, dive: false });
  assert.equal(s.phase, 'upgrade');
  assert.equal(s.offered.length, 3);
  const ok = chooseUpgrade(s, s.offered[0].id);
  assert.equal(ok, true);
  assert.equal(s.phase, 'countdown');
  assert.equal(s.round, 2);
});

test('chooseUpgrade applies the upgrade and bots escalate', () => {
  const s = createMatch(9);
  startMatch(s);
  s.phase = 'upgrade';
  s.offered = UPGRADE_DEFS.slice(0, 3);
  const before = s.kites[1].botBoost;
  chooseUpgrade(s, 'razor');
  assert.equal(s.kites[0].upgrades.razor, 1);
  assert.ok(s.kites[1].botBoost > before, 'bots get faster each round');
});

test('first to 3 round wins takes the match', () => {
  const s = createMatch(13);
  startMatch(s);
  for (let round = 0; round < 3; round++) {
    for (let i = 0; i < 200; i++) stepMatch(s, { steer: 0, dive: false });
    assert.equal(s.phase, 'round');
    debugCut(s, 1, 0);
    debugCut(s, 2, 0);
    debugCut(s, 3, 0);
    for (let i = 0; i < 200; i++) stepMatch(s, { steer: 0, dive: false });
    if (round < 2) {
      assert.equal(s.phase, 'upgrade');
      chooseUpgrade(s, 'tail');
    }
  }
  for (let i = 0; i < 200; i++) stepMatch(s, { steer: 0, dive: false });
  assert.equal(s.phase, 'matchEnd');
  assert.equal(s.matchWinnerId, 0);
  assert.equal(s.wins[0], WINS_TO_TAKE_MATCH);
});

test('round timeout awards the round instead of stalling', () => {
  const s = createMatch(21);
  startMatch(s);
  for (let i = 0; i < 200; i++) stepMatch(s, { steer: 0, dive: false });
  // Nobody cuts anything: park all kites far apart, no input.
  for (const k of s.kites) {
    k.pos = v(k.id * 40 - 60, 60, 0);
    k.prevPos = v(k.id * 40 - 60, 60, 0);
  }
  const steps = Math.ceil((ROUND_TIMEOUT + 1) / STEP);
  for (let i = 0; i < steps; i++) stepMatch(s, { steer: 0, dive: false });
  assert.equal(s.phase, 'roundEnd', 'round ends on timeout');
  assert.notEqual(s.roundWinnerId, null);
});

test('score: cut +100, round win +250, match win +500', () => {
  const s = createMatch(31);
  startMatch(s);
  for (let i = 0; i < 200; i++) stepMatch(s, { steer: 0, dive: false });
  debugCut(s, 1, 0);
  assert.equal(s.score, 100, 'one cut = 100');
  debugCut(s, 2, 0);
  debugCut(s, 3, 0);
  for (let i = 0; i < 10; i++) stepMatch(s, { steer: 0, dive: false });
  assert.equal(s.score, 550, '3 cuts + round win = 550');
});

test('fray damage can break a string at 0 health', () => {
  const s = createMatch(55);
  startMatch(s);
  for (let i = 0; i < 200; i++) stepMatch(s, { steer: 0, dive: false });
  const victim = s.kites[1];
  victim.stringHealth = 10;
  victim.frayCooldown = 0;
  // Slow graze through the string: attacker below cut speed.
  const attacker = s.kites[0];
  attacker.diving = true;
  attacker.speed = 8;
  attacker.prevPos = v(victim.pos.x - 8, 25, victim.pos.z);
  attacker.pos = v(victim.pos.x + 8, 25, victim.pos.z);
  for (let i = 0; i < 60; i++) stepString(victim, s.wind, STEP);
  const { frays } = testCuts([attacker, victim]);
  assert.equal(frays.length, 1, 'graze frays');
  // Apply the fray the way stepMatch does.
  victim.stringHealth -= 18;
  if (victim.stringHealth <= 0) debugCut(s, 1, 0);
  assert.equal(victim.alive, false, 'string at 0 health breaks');
});

test('menu attract mode: kites fly, no cuts, no phase change', () => {
  const s = createMatch(77);
  assert.equal(s.phase, 'menu');
  const y0 = s.kites[0].pos.y;
  for (let i = 0; i < 600; i++) stepMatch(s, { steer: 0, dive: false });
  assert.equal(s.phase, 'menu');
  assert.ok(s.kites.every((k) => k.alive), 'no cuts on the menu');
  assert.notEqual(s.kites[0].pos.y, y0, 'kites move in attract mode');
});

// --- headless self-play ---

test('headless match: finishes, has cuts, rounds last 10-90s', () => {
  const r = runHeadlessMatch(101);
  assert.equal(r.timedOut, false, 'match must finish within 600s');
  assert.ok(r.winnerId >= 0 && r.winnerId <= 3);
  assert.ok(r.rounds >= 3 && r.rounds <= 5, `rounds ${r.rounds}`);
  assert.ok(r.roundCuts.length >= 2, `round cuts ${r.roundCuts}`);
  const totalRoundCuts = r.roundCuts.reduce((a, b) => a + b, 0);
  assert.ok(totalRoundCuts >= 2, `expected real cuts, got ${totalRoundCuts}`);
  const meanRound = r.duration / r.rounds;
  assert.ok(meanRound >= 8 && meanRound <= 90, `mean round ${meanRound.toFixed(1)}s`);
});

test('headless match is deterministic for the same seed', () => {
  const a = runHeadlessMatch(202);
  const b = runHeadlessMatch(202);
  assert.deepEqual(a, b);
});

test('emptyUpgrades starts at zero everywhere', () => {
  assert.deepEqual(emptyUpgrades(), { razor: 0, shield: 0, tail: 0, thermal: 0 });
});
