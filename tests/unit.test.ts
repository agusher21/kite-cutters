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
  steerToward,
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
  isPatternUnlocked,
  resolvePatternPick,
  SPAWN_SPOTS,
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

// --- kite picker (Toni, 7 Dec 2026: "Choose your kite" must be a real
// chooser — a locked pattern can never be picked) ---

test('picker: isPatternUnlocked honours the cut thresholds', () => {
  assert.equal(isPatternUnlocked('rainbow', 0), true);
  assert.equal(isPatternUnlocked('coral', 2), false);
  assert.equal(isPatternUnlocked('coral', 3), true);
  assert.equal(isPatternUnlocked('sunburst', 7), false);
  assert.equal(isPatternUnlocked('sunburst', 8), true);
  assert.equal(isPatternUnlocked('ocean', 14), false);
  assert.equal(isPatternUnlocked('ocean', 15), true);
  assert.equal(isPatternUnlocked('night', 24), false);
  assert.equal(isPatternUnlocked('night', 25), true);
  assert.equal(isPatternUnlocked('nope', 999), false);
});

test('picker: resolvePatternPick rejects locked and unknown patterns', () => {
  // Locked request: the current pattern stands.
  assert.equal(resolvePatternPick('rainbow', 'ocean', 0), 'rainbow');
  assert.equal(resolvePatternPick('rainbow', 'night', 14), 'rainbow');
  assert.equal(resolvePatternPick('coral', 'night', 20), 'coral');
  // Unlocked request: the new pattern wins.
  assert.equal(resolvePatternPick('rainbow', 'ocean', 15), 'ocean');
  assert.equal(resolvePatternPick('rainbow', 'coral', 3), 'coral');
  // Unknown id: current stands.
  assert.equal(resolvePatternPick('rainbow', 'nope', 999), 'rainbow');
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
  for (let i = 0; i < 300; i++) stepMatch(s, { steer: 0, dive: false });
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
    for (let i = 0; i < 300; i++) stepMatch(s, { steer: 0, dive: false });
    if (round < 2) {
      assert.equal(s.phase, 'upgrade');
      chooseUpgrade(s, 'tail');
    }
  }
  for (let i = 0; i < 300; i++) stepMatch(s, { steer: 0, dive: false });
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

test('round-end scatter: bunched losers separate in 3D (no doubled kite)', () => {
  // Worst case from the live separation run (7 Dec 2026): all four kites
  // had converged on the winner at the east wall, at the ceiling, when
  // the round timed out — and the dive-scatter ended with two losers
  // 0.5 m apart, because steering toward a scatter heading takes ~1.8 s
  // of the 2.5 s celebration and diving together at one rate adds no
  // vertical separation at all. The fix snaps loser headings at endRound
  // and staggers their sink rates, so separation must not depend on the
  // hunt having left their headings anywhere useful.
  const s = createMatch(42);
  s.cutsDisabled = true; // the round must end on timeout, not on a cut
  startMatch(s);
  for (let i = 0; i < 200; i++) stepMatch(s, { steer: 0, dive: false });
  // Park far apart so nothing interacts, then fast-forward to 0.2 s
  // before the timeout.
  for (const k of s.kites) {
    k.pos = v(k.id * 40 - 60, 60, 0);
    k.prevPos = v(k.id * 40 - 60, 60, 0);
  }
  let guard = 0;
  while (s.roundTime < ROUND_TIMEOUT - 0.2 && guard++ < 6000) {
    stepMatch(s, { steer: 0, dive: false });
  }
  assert.equal(s.phase, 'round');
  // NOW bunch them: all four at the east wall, at the ceiling, heading
  // east — exactly the state the old scatter failed from.
  for (const k of s.kites) {
    k.pos = v(70, 95, -4);
    k.prevPos = v(70, 95, -4);
    k.heading = 0;
  }
  // 200 steps covers the last 0.2 s of the round + the full 2.5 s
  // scatter; kites freeze once the phase reaches 'upgrade'.
  for (let i = 0; i < 200; i++) stepMatch(s, { steer: 0, dive: false });
  assert.equal(s.phase, 'upgrade');
  let min = Infinity;
  for (let i = 0; i < s.kites.length; i++) {
    for (let j = i + 1; j < s.kites.length; j++) {
      const a = s.kites[i].pos;
      const b = s.kites[j].pos;
      min = Math.min(min, Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z));
    }
  }
  assert.ok(min > 10, `round-end min 3D separation ${min.toFixed(1)} m`);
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
  // First to 3 with four kites can take up to 9 rounds (a 2-2-2-2 split
  // needs a ninth decider); the roundEnd scatter freezes the bot brains
  // for 2.5s per round, which shifts the win distribution a little, so
  // the cap is the theoretical max, not the old 5.
  assert.ok(r.rounds >= 3 && r.rounds <= 9, `rounds ${r.rounds}`);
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

// --- round-3: wins counter, wind factor, spawn spread, bank ---

test('wins counter: cut win, all-bot-cut win, timeout win all increment', () => {
  // Toni, 7 Dec 2026: a live playtest showed wins stuck at 1-1 after
  // Angin took round 3 — this scripted 3-round match proves the counter
  // itself is correct (cut, sweep, timeout) and the HUD value with it.
  const s = createMatch(42);
  startMatch(s);
  const stepUntil = (phase: string) => {
    let n = 0;
    while (s.phase !== phase && n++ < 20000) stepMatch(s, { steer: 0, dive: false });
    assert.equal(s.phase, phase, `never reached ${phase}`);
  };
  stepUntil('round');
  assert.ok(debugCut(s, 0, 2), 'Angin cuts the player in R1');
  stepUntil('upgrade');
  assert.equal(s.roundWinnerId, 2);
  assert.deepEqual(s.wins, [0, 0, 1, 0]);
  assert.ok(chooseUpgrade(s, 'razor'));
  stepUntil('round');
  for (const id of [1, 2, 3]) assert.ok(debugCut(s, id, 0), `player cuts bot ${id} in R2`);
  stepUntil('upgrade');
  assert.equal(s.roundWinnerId, 0);
  assert.deepEqual(s.wins, [1, 0, 1, 0]);
  assert.ok(chooseUpgrade(s, 'tail'));
  stepUntil('round');
  s.cutsDisabled = true;
  s.kites[2].cutsThisRound = 3;
  s.kites[0].cutsThisRound = 1;
  stepUntil('upgrade');
  assert.equal(s.roundWinnerId, 2, 'timeout goes to the cuts leader');
  assert.deepEqual(s.wins, [1, 0, 2, 0]);
  assert.equal(Math.max(...s.wins.slice(1)), 2, 'HUD bots value');
});

test('player kite is less wind-blown than the bots (windFactor 0.6)', () => {
  const mk = (isPlayer: boolean) =>
    createKite(
      isPlayer ? 0 : 1,
      isPlayer ? 'You' : 'Bayu',
      isPlayer,
      isPlayer ? 'player' : 'breezy',
      ['#ff6b5e', '#ffd166'],
      'bot',
      v(0, 50, 0),
      -Math.PI / 2,
    );
  assert.equal(kiteTunables(mk(true)).windFactor, 0.6);
  assert.equal(kiteTunables(mk(false)).windFactor, 1.0);
  // Same heading (north), same 5 m/s east wind, 1s of flight: the player
  // drifts east ~3 m, the bot ~5 m; northward progress is identical.
  const wind = { time: 0, baseDir: 0, baseSpeed: 5, gustPeriod: 8, gust: 0, gusting: false, wx: 5, wz: 0, speed: 5, thermals: [] };
  const p = mk(true);
  const b = mk(false);
  for (let i = 0; i < 60; i++) {
    stepKite(p, { steer: 0, dive: false }, wind, STEP);
    stepKite(b, { steer: 0, dive: false }, wind, STEP);
  }
  assert.ok(Math.abs(p.pos.x - 3) < 0.6, `player east drift ${p.pos.x.toFixed(2)} (want ~3)`);
  assert.ok(Math.abs(b.pos.x - 5) < 0.6, `bot east drift ${b.pos.x.toFixed(2)} (want ~5)`);
  assert.ok(Math.abs(p.pos.z - b.pos.z) < 0.5, 'same northward progress');
});

test('spawn spots are spread in both axes (no round-start bunching)', () => {
  assert.equal(SPAWN_SPOTS.length, 4);
  for (let i = 0; i < SPAWN_SPOTS.length; i++) {
    for (let j = i + 1; j < SPAWN_SPOTS.length; j++) {
      const a = SPAWN_SPOTS[i].pos;
      const b = SPAWN_SPOTS[j].pos;
      const d = Math.hypot(a.x - b.x, a.z - b.z);
      assert.ok(d > 25, `spots ${i} and ${j} only ${d.toFixed(1)}m apart`);
    }
  }
  // And a fresh match actually puts the kites on those spots.
  const s = createMatch(99);
  s.kites.forEach((k, i) => {
    assert.equal(k.pos.x, SPAWN_SPOTS[i].pos.x);
    assert.equal(k.pos.z, SPAWN_SPOTS[i].pos.z);
  });
});

test('bank: steering toward a target banks the kite into the turn', () => {
  const k = createKite(0, 'You', true, 'player', ['#ff6b5e', '#ffd166'], 'rainbow', v(0, 50, 0), 0);
  const wind = { time: 0, baseDir: 0, baseSpeed: 2, gustPeriod: 8, gust: 0, gusting: false, wx: 2, wz: 0, speed: 2, thermals: [] };
  let maxBank = 0;
  for (let i = 0; i < 120; i++) {
    const steer = steerToward(k, -Math.PI / 2);
    stepKite(k, { steer, dive: false }, wind, STEP);
    maxBank = Math.max(maxBank, Math.abs(k.bank));
    if (Math.abs(k.heading - -Math.PI / 2) < 0.05) break;
  }
  assert.ok(maxBank > 0.15, `bank peaked at ${maxBank.toFixed(2)}`);
  assert.ok(Math.abs(k.heading - -Math.PI / 2) < 0.1, 'heading converged to the target');
});

test('roundEnd scatter: bunched kites separate before the upgrade screen', () => {
  // Toni, 7 Dec 2026: at "ROUND WON!" the four kites had converged on
  // the winner while hunting, so their strings ran parallel through the
  // winner's tip. During roundEnd the losers must fly away from the
  // winner instead of keep hunting it.
  const s = createMatch(7);
  startMatch(s);
  // Bunch all four kites within a metre of each other, as a hunt leaves them.
  s.kites.forEach((k, i) => {
    k.pos = { x: i * 0.7, y: 55 + i * 0.5, z: i * 0.4 };
    k.prevPos = { ...k.pos };
    k.heading = 0;
    k.alive = true;
    k.falling = false;
  });
  s.phase = 'roundEnd';
  s.phaseT = 2.5;
  s.roundWinnerId = 0;
  const minDist = () => {
    let m = Infinity;
    for (let i = 0; i < s.kites.length; i++) {
      for (let j = i + 1; j < s.kites.length; j++) {
        const a = s.kites[i].pos;
        const b = s.kites[j].pos;
        m = Math.min(m, Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z));
      }
    }
    return m;
  };
  const before = minDist();
  assert.ok(before < 3, `bunched before scatter (${before.toFixed(1)}m)`);
  // 160 steps: the 2.5s roundEnd is 150 steps, but 150 * (1/60) can leave
  // phaseT a floating-point hair above 0, so run a few steps past it
  // (the 'upgrade' steps only sway strings — the kites are frozen).
  for (let i = 0; i < 160; i++) stepMatch(s, { steer: 0, dive: false });
  assert.equal(s.phase, 'upgrade', 'roundEnd leads to upgrade');
  const after = minDist();
  assert.ok(after > 10, `separated after scatter (${after.toFixed(1)}m, was ${before.toFixed(1)}m)`);
});
