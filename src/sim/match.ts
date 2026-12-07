// Match state machine: menu (attract) -> countdown -> round -> roundEnd ->
// upgrade -> countdown ... -> matchEnd. Best of 5 rounds, first to 3 wins.
// Deterministic fixed-step sim: `stepMatch(state, playerInput, dt)` advances
// exactly one STEP (1/60s); the Game loop owns the accumulator.

import { createRng, pick, range, type Rng } from './rng.ts';
import { v, type Vec3 } from './vec.ts';
import { createWind, updateWind, type WindState } from './wind.ts';
import {
  createKite,
  emptyUpgrades,
  stepFalling,
  stepKite,
  steerToward,
  STEP,
  type KiteInput,
  type KiteState,
  type UpgradeId,
} from './kite.ts';
import { stepString, testCuts } from './string.ts';
import { botInput } from './bots.ts';

// Re-exported so tests (and the Game loop) can use one STEP constant.
export { STEP };

export type Phase = 'menu' | 'countdown' | 'round' | 'roundEnd' | 'upgrade' | 'matchEnd';

export interface GameEvent {
  type: 'cut' | 'fray' | 'roundWin' | 'matchWin' | 'gustStart';
  attackerId?: number;
  victimId?: number;
  winnerId?: number;
  at?: { x: number; y: number; z: number };
}

export interface UpgradeDef {
  id: UpgradeId;
  icon: string;
  name: string;
  desc: string;
}

export const UPGRADE_DEFS: UpgradeDef[] = [
  { id: 'razor', icon: '🪒', name: 'Razor String', desc: 'Wider cut radius, and slower dives still cut. Sharper every level.' },
  { id: 'shield', icon: '🛡️', name: 'Gust Shield', desc: 'Gusts push you 35% less per level. Fly steady through the storm.' },
  { id: 'tail', icon: '🎀', name: 'Longer Tail', desc: '+15% turn rate per level. Carve tighter turns, even in a dive.' },
  { id: 'thermal', icon: '🔥', name: 'Thermal Sense', desc: '+35% lift inside thermals per level. Ride the warm air higher.' },
];

export const WINS_TO_TAKE_MATCH = 3;
export const ROUND_TIMEOUT = 75;

export const BOT_DEFS = [
  // Bayu is BLACK/WHITE on purpose: his first lime (#84cc16) rendered as a
  // second dark green next to Angin's teal-green under Lambert + ACES, so
  // the two bots still read as one doubled kite (Toni, 7 Dec 2026, Round 2).
  // An achromatic pair can never clash with any hue — no player pattern
  // (red/gold, salmon/white, gold/red, blue, dark-blue/purple) and no bot
  // (green, purple/pink) shares it.
  { name: 'Bayu', tier: 'breezy' as const, colors: ['#23272e', '#f8fafc'] as [string, string] },
  { name: 'Angin', tier: 'gusty' as const, colors: ['#2ec27e', '#bfe9ff'] as [string, string] },
  { name: 'Langit', tier: 'storm' as const, colors: ['#7c5cff', '#ff8ad8'] as [string, string] },
];

export const PATTERNS = [
  { id: 'rainbow', name: '🌈 Rainbow', colors: ['#ff6b5e', '#ffd166'] as [string, string], unlockCuts: 0 },
  { id: 'coral', name: '🪸 Coral Stripe', colors: ['#ff8a70', '#fff1ef'] as [string, string], unlockCuts: 3 },
  { id: 'sunburst', name: '☀️ Sunburst', colors: ['#ffd166', '#ff6b5e'] as [string, string], unlockCuts: 8 },
  { id: 'ocean', name: '🌊 Ocean', colors: ['#2f9df0', '#bfe9ff'] as [string, string], unlockCuts: 15 },
  { id: 'night', name: '🌙 Night Sky', colors: ['#2b2d6b', '#7c5cff'] as [string, string], unlockCuts: 25 },
];

/** Kite picker: is this pattern unlocked for a player with `totalCuts` cuts? */
export function isPatternUnlocked(id: string, totalCuts: number): boolean {
  const def = PATTERNS.find((p) => p.id === id);
  return !!def && totalCuts >= def.unlockCuts;
}

/** Kite picker guard (pure): a locked or unknown pattern can never be
 * picked — the request is ignored and the current pattern stands. */
export function resolvePatternPick(currentId: string, requestedId: string, totalCuts: number): string {
  return isPatternUnlocked(requestedId, totalCuts) ? requestedId : currentId;
}

export interface MatchState {
  seed: number;
  rng: Rng;
  phase: Phase;
  phaseT: number;
  round: number;
  wins: number[]; // index 0 = player, 1..3 = bots
  score: number;
  cuts: number;
  roundTime: number;
  time: number;
  wind: WindState;
  kites: KiteState[];
  events: GameEvent[];
  offered: UpgradeDef[];
  roundWinnerId: number | null;
  matchWinnerId: number | null;
  playerPattern: string;
  gustWasOn: boolean;
  /** scatter base heading, set at endRound: the losers' scatter
   * headings fan out from it, 120° apart (see scatterBaseHeading). */
  scatterBase: number;
  /** when true, the player kite is also driven by the bot brain (tests) */
  autopilot: boolean;
  /** test-only: when true the player kite cannot be cut or frayed (steering spec) */
  invulnerablePlayer: boolean;
  /** test-only: when true no cuts or frays are applied at all (visual spec) */
  cutsDisabled: boolean;
}

/** Round spawn spots (shared by createMatch + resetRoundPositions).
 * Spread across the arena in BOTH axes so no two kites start aligned
 * along the fixed camera's sight line (Toni, 7 Dec 2026: the four kites
 * bunched up in projection at round starts/ends and read as one doubled
 * kite). The bots start aimed west, like the original spawns, so the
 * opening pace is unchanged — only their lateral positions are spread,
 * so they approach from different directions instead of one line. The
 * player starts west, heading east into the arena. */
export const SPAWN_SPOTS: { pos: Vec3; heading: number }[] = [
  { pos: v(-45, 55, 0), heading: 0 },
  { pos: v(-10, 60, -30), heading: Math.PI },
  { pos: v(0, 50, 30), heading: Math.PI },
  { pos: v(20, 66, -8), heading: Math.PI },
];

export function createMatch(seed: number, playerPattern = 'rainbow'): MatchState {
  const rng = createRng(seed);
  const wind = createWind(rng);
  const pattern = PATTERNS.find((p) => p.id === playerPattern) ?? PATTERNS[0];
  const kites: KiteState[] = [
    createKite(0, 'You', true, 'player', pattern.colors, pattern.id, SPAWN_SPOTS[0].pos, SPAWN_SPOTS[0].heading),
    createKite(1, BOT_DEFS[0].name, false, BOT_DEFS[0].tier, BOT_DEFS[0].colors, 'bot', SPAWN_SPOTS[1].pos, SPAWN_SPOTS[1].heading),
    createKite(2, BOT_DEFS[1].name, false, BOT_DEFS[1].tier, BOT_DEFS[1].colors, 'bot', SPAWN_SPOTS[2].pos, SPAWN_SPOTS[2].heading),
    createKite(3, BOT_DEFS[2].name, false, BOT_DEFS[2].tier, BOT_DEFS[2].colors, 'bot', SPAWN_SPOTS[3].pos, SPAWN_SPOTS[3].heading),
  ];
  return {
    seed,
    rng,
    phase: 'menu',
    phaseT: 0,
    round: 1,
    wins: [0, 0, 0, 0],
    score: 0,
    cuts: 0,
    roundTime: 0,
    time: 0,
    wind,
    kites,
    events: [],
    offered: [],
    roundWinnerId: null,
    matchWinnerId: null,
    playerPattern,
    gustWasOn: false,
    scatterBase: 0,
    autopilot: false,
    invulnerablePlayer: false,
    cutsDisabled: false,
  };
}

function resetRoundPositions(s: MatchState): void {
  const spots = SPAWN_SPOTS;
  for (let i = 0; i < s.kites.length; i++) {
    const k = s.kites[i];
    const spot = spots[i];
    k.pos = { ...spot.pos };
    k.prevPos = { ...spot.pos };
    k.heading = spot.heading;
    k.speed = 10;
    k.bank = 0;
    k.diving = false;
    k.alive = true;
    k.falling = false;
    k.fallT = 0;
    k.grounded = false;
    k.stringHealth = 100;
    k.frayCooldown = 0;
    k.cutsThisRound = 0;
    k.anchor = v(spot.pos.x, 0, spot.pos.z);
    k.brain = { mode: 'wander', timer: range(s.rng, 0, 0.4), targetId: -1, noise: 0 };
    for (let j = 0; j < k.stringPts.length; j++) {
      const t = j / (k.stringPts.length - 1);
      k.stringPts[j] = v(spot.pos.x, spot.pos.y * t, spot.pos.z);
      k.stringPrev[j] = v(spot.pos.x, spot.pos.y * t, spot.pos.z);
    }
    k.lastCutterId = -1;
  }
  s.roundTime = 0;
  s.roundWinnerId = null;
}

export function startMatch(s: MatchState): void {
  s.wins = [0, 0, 0, 0];
  s.score = 0;
  s.cuts = 0;
  s.round = 1;
  for (const k of s.kites) {
    k.cuts = 0;
    k.upgrades = emptyUpgrades();
    k.botBoost = 0;
  }
  resetRoundPositions(s);
  s.phase = 'countdown';
  s.phaseT = 3;
}

export function toMenu(s: MatchState): void {
  s.phase = 'menu';
  s.phaseT = 0;
  resetRoundPositions(s);
}

function offerUpgrades(s: MatchState): void {
  const pool = [...UPGRADE_DEFS];
  const offered: UpgradeDef[] = [];
  while (offered.length < 3 && pool.length > 0) {
    const idx = Math.floor(s.rng() * pool.length);
    offered.push(pool.splice(idx, 1)[0]);
  }
  s.offered = offered;
}

export function chooseUpgrade(s: MatchState, id: UpgradeId): boolean {
  if (s.phase !== 'upgrade') return false;
  const player = s.kites[0];
  player.upgrades[id] = Math.min(3, player.upgrades[id] + 1);
  // Bots escalate a little every round so later rounds stay tense.
  for (const k of s.kites) {
    if (!k.isPlayer) k.botBoost += 0.05;
  }
  s.round += 1;
  resetRoundPositions(s);
  s.phase = 'countdown';
  s.phaseT = 3;
  return true;
}

function endRound(s: MatchState, winnerId: number): void {
  s.roundWinnerId = winnerId;
  s.wins[winnerId] += 1;
  if (winnerId === 0) s.score += 250;
  s.events.push({ type: 'roundWin', winnerId });
  s.phase = 'roundEnd';
  s.phaseT = 2.5;
  // Snap the losers onto their scatter headings NOW, at the moment the
  // round ends (Toni, 7 Dec 2026, separation retry): at round end the
  // losers are bunched on the winner, and steering toward a scatter
  // heading takes ~1.8 s of the 2.5 s celebration to turn around (diving
  // turn rate ~1.16 rad/s) — the dive-scatter never actually split them,
  // and run 1 ended with two losers 0.5 m apart. With headings snapped,
  // each loser flies its own direction from the first scatter step, so
  // separation no longer depends on how the hunt left their headings.
  // Headings fan out 120° apart from the direction winner -> arena
  // centre, so the spread opens into open sky instead of into the wall
  // the winner is pinned against (the hunt ends with everyone at the
  // east wall). Dead (cut) kites are skipped — they fall, they do not
  // scatter — and the numbering matches stepRoundSim's loser indices.
  const winner = s.kites[winnerId];
  s.scatterBase = Math.atan2(-winner.pos.z, -winner.pos.x);
  let n = 0;
  for (const k of s.kites) {
    if (k === winner || !k.alive) continue;
    k.heading = s.scatterBase + (n * Math.PI * 2) / 3;
    n++;
  }
}

function endMatch(s: MatchState, winnerId: number): void {
  s.matchWinnerId = winnerId;
  if (winnerId === 0) s.score += 500;
  s.events.push({ type: 'matchWin', winnerId });
  s.phase = 'matchEnd';
  s.phaseT = 0;
}

/** Debug/attract helper: cut a kite's string immediately (test hook). */
export function debugCut(s: MatchState, victimId: number, attackerId: number): boolean {
  const victim = s.kites.find((k) => k.id === victimId);
  const attacker = s.kites.find((k) => k.id === attackerId);
  if (!victim || !attacker || !victim.alive) return false;
  applyCut(s, attacker, victim);
  return true;
}

function applyCut(s: MatchState, attacker: KiteState, victim: KiteState): void {
  victim.alive = false;
  victim.falling = true;
  victim.fallT = 0;
  victim.lastCutterId = attacker.id;
  attacker.cuts += 1;
  attacker.cutsThisRound += 1;
  if (attacker.isPlayer) {
    s.cuts += 1;
    s.score += 100;
  }
  s.events.push({
    type: 'cut',
    attackerId: attacker.id,
    victimId: victim.id,
    at: { x: victim.pos.x, y: victim.pos.y, z: victim.pos.z },
  });
}

function roundWinnerByTimeout(s: MatchState): number {
  // Most cuts this round wins; tiebreak: highest string health, then altitude.
  let best = s.kites[0];
  for (const k of s.kites) {
    if (!k.alive) continue;
    if (
      k.cutsThisRound > best.cutsThisRound ||
      (k.cutsThisRound === best.cutsThisRound && k.stringHealth > best.stringHealth) ||
      (k.cutsThisRound === best.cutsThisRound &&
        k.stringHealth === best.stringHealth &&
        k.pos.y > best.pos.y)
    ) {
      best = k;
    }
  }
  return best.id;
}

/** Advance the sim by exactly one fixed step. `playerInput` is ignored in menu. */
export function stepMatch(s: MatchState, playerInput: KiteInput, dt: number = STEP): void {
  s.time += dt;
  updateWind(s.wind, dt);
  if (s.wind.gusting && !s.gustWasOn) s.events.push({ type: 'gustStart' });
  s.gustWasOn = s.wind.gusting;

  switch (s.phase) {
    case 'menu': {
      // Attract mode: all four kites fly on bot brains (no cuts on the menu).
      stepRoundSim(s, null, dt, false);
      return;
    }
    case 'countdown': {
      s.phaseT -= dt;
      // Kites hover in place during the countdown (gentle bob via wind).
      for (const k of s.kites) stepString(k, s.wind, dt);
      if (s.phaseT <= 0) {
        s.phase = 'round';
        s.phaseT = 0;
      }
      return;
    }
    case 'round': {
      s.roundTime += dt;
      stepRoundSim(s, playerInput, dt, true);
      const player = s.kites[0];
      const aliveBots = s.kites.filter((k) => !k.isPlayer && k.alive);
      if (!player.alive) {
        endRound(s, player.lastCutterId >= 0 ? player.lastCutterId : aliveBots[0]?.id ?? 1);
        return;
      }
      if (aliveBots.length === 0) {
        endRound(s, 0);
        return;
      }
      if (s.roundTime >= ROUND_TIMEOUT) {
        endRound(s, roundWinnerByTimeout(s));
        return;
      }
      return;
    }
    case 'roundEnd': {
      s.phaseT -= dt;
      stepRoundSim(s, null, dt, false, true);
      if (s.phaseT <= 0) {
        const playerWonMatch = s.wins[0] >= WINS_TO_TAKE_MATCH;
        const botWonMatch = s.wins.some((w, i) => i > 0 && w >= WINS_TO_TAKE_MATCH);
        if (playerWonMatch || botWonMatch) {
          const winnerId = playerWonMatch ? 0 : s.wins.findIndex((w, i) => i > 0 && w >= WINS_TO_TAKE_MATCH);
          endMatch(s, winnerId);
        } else {
          offerUpgrades(s);
          s.phase = 'upgrade';
          s.phaseT = 0;
        }
      }
      return;
    }
    case 'upgrade':
    case 'matchEnd': {
      // Idle world: strings sway, clouds drift (renderer-side).
      for (const k of s.kites) stepString(k, s.wind, dt);
      return;
    }
  }
}

/** Round-end scatter (Toni, 7 Dec 2026): at "ROUND WON!" the four kites
 * had converged on the winner while hunting, so their strings ran
 * parallel through the winner's tip — the doubled look again, now at
 * round end. During roundEnd the losers fly AWAY from the winner in
 * three directions 120° apart instead of keep hunting it, so the
 * celebration orbit shows four separate kites. The winner flies straight
 * on (it is the centre of the orbit). Headings are snapped at endRound,
 * so the losers are already on course when the scatter starts; the steer
 * here only holds them there (e.g. after a wall bounce). */
const SCATTER_SINKS = [2.5, 7.5, 12.5];

function scatterInput(k: KiteState, winner: KiteState, loserIndex: number, base: number): KiteInput {
  if (k === winner) return { steer: 0, dive: false };
  // Scatter headings fan out from `base` (direction winner -> arena
  // centre, set at endRound), not fixed world directions: the winner is
  // usually pinned against a wall by the end of a round, so fixed
  // directions can collapse onto one axis (everyone stays on the wall
  // plane) and two losers can still share a sight line from the orbit
  // camera. Base-relative directions spread the losers in x and z no
  // matter which way the winner faces.
  const heading = base + loserIndex * ((Math.PI * 2) / 3);
  // Losers DIVE for the whole scatter (not just when above an altitude
  // band): at cruise speed (10 m/s) the eastward wind (~5 m/s) exactly
  // cancels the westward component of the 120°/240° headings, so a
  // loser at its altitude target never moves and stays bunched on the
  // winner. Diving (26 m/s) overcomes the wind — 8+ m/s west even
  // against it — and the descent adds vertical separation. The dive
  // stops below y=25 so nobody grounds during the celebration.
  // Staggered sink rates (2.5 / 7.5 / 12.5 m/s): the losers start the
  // scatter at the same altitude — all climbed to the ceiling during the
  // hunt — so diving together at one rate created NO vertical separation
  // (run 1: all three losers landed at exactly y=76.1). Different rates
  // open ~12.5 m between adjacent losers over the 2.5 s scatter, so
  // separation no longer depends on the dive alone, or on the horizontal
  // flight at all.
  return { steer: steerToward(k, heading), dive: k.pos.y > 25, sink: SCATTER_SINKS[loserIndex % 3] };
}

/** One round tick: move kites, verlet strings, test cuts, drop cut kites. */
function stepRoundSim(s: MatchState, playerInput: KiteInput | null, dt: number, allowCuts: boolean, scatter = false): void {
  const world = { kites: s.kites, wind: s.wind, time: s.time };
  const winner = s.roundWinnerId != null ? s.kites[s.roundWinnerId] : null;
  // Loser indices (0,1,2 in id order, alive losers only) give each loser
  // its own scatter direction and sink rate. The numbering must match
  // endRound's heading snap exactly — both skip the winner and dead
  // kites — or a loser steers toward a heading it was never snapped to.
  const loserIndices = new Map<number, number>();
  if (scatter && winner) {
    let n = 0;
    for (const k of s.kites) if (k !== winner && k.alive) loserIndices.set(k.id, n++);
  }
  for (const k of s.kites) {
    if (!k.alive) {
      stepFalling(k, dt);
      continue;
    }
    const input =
      scatter && winner
        ? scatterInput(k, winner, loserIndices.get(k.id) ?? 0, s.scatterBase)
        : k.isPlayer && playerInput && !s.autopilot
          ? playerInput
          : botInput(k, world, s.rng, dt);
    stepKite(k, input, s.wind, dt);
  }
  for (const k of s.kites) stepString(k, s.wind, dt);

  if (!allowCuts || s.cutsDisabled) return;
  const { cuts: rawCuts, frays: rawFrays } = testCuts(s.kites);
  // Test-only god-mode for the steering spec: the player kite cannot be cut
  // or frayed, so a round cannot end mid-assertion.
  const cuts = s.invulnerablePlayer ? rawCuts.filter((c) => c.victimId !== 0) : rawCuts;
  const frays = s.invulnerablePlayer ? rawFrays.filter((f) => f.victimId !== 0) : rawFrays;
  for (const f of frays) {
    const victim = s.kites.find((k) => k.id === f.victimId);
    const attacker = s.kites.find((k) => k.id === f.attackerId);
    if (!victim || !attacker) continue;
    victim.stringHealth -= 18;
    victim.frayCooldown = 1;
    s.events.push({ type: 'fray', attackerId: f.attackerId, victimId: f.victimId, at: f.at });
    if (victim.stringHealth <= 0) {
      applyCut(s, attacker, victim);
    }
  }
  for (const c of cuts) {
    const victim = s.kites.find((k) => k.id === c.victimId);
    const attacker = s.kites.find((k) => k.id === c.attackerId);
    if (!victim || !attacker || !victim.alive) continue;
    applyCut(s, attacker, victim);
  }
}

/** Headless all-bot match for `npm run sim` and unit tests. */
export function runHeadlessMatch(seed: number, maxSeconds = 600): {
  winnerId: number;
  winnerName: string;
  rounds: number;
  duration: number;
  cuts: number;
  roundCuts: number[];
  timedOut: boolean;
} {
  const s = createMatch(seed);
  s.autopilot = true;
  startMatch(s);
  const roundCuts: number[] = [];
  let steps = 0;
  const maxSteps = Math.floor(maxSeconds / STEP);
  let timedOut = false;
  while (s.phase !== 'matchEnd' && steps < maxSteps) {
    stepMatch(s, { steer: 0, dive: false });
    if (s.phase === 'upgrade') {
      roundCuts.push(s.kites.reduce((acc, k) => acc + k.cutsThisRound, 0));
      chooseUpgrade(s, pick(s.rng, ['razor', 'shield', 'tail', 'thermal'] as const));
    }
    steps++;
  }
  if (s.phase !== 'matchEnd') timedOut = true;
  return {
    winnerId: s.matchWinnerId ?? -1,
    winnerName: s.matchWinnerId !== null ? s.kites[s.matchWinnerId].name : 'none',
    rounds: s.round,
    duration: steps * STEP,
    cuts: s.cuts,
    roundCuts,
    timedOut,
  };
}

export { pick };
