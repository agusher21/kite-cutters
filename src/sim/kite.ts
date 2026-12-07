// Kite kinematics: heading + bank-into-turn + speed traded dive-vs-climb.
// No physics engine — a kinematic kite plus a verlet string (string.ts).
// All numbers are tuned for a 140x100m arena and a ~30-45s round.

import { angleDiff, clamp, lerp, v, type Vec3 } from './vec.ts';
import type { WindState } from './wind.ts';
import { thermalLiftAt } from './wind.ts';

export const ARENA = { x: 70, z: 50, yMin: 16, yMax: 95 };
export const STEP = 1 / 60;

export type UpgradeId = 'razor' | 'shield' | 'tail' | 'thermal';

export interface Upgrades {
  razor: number;
  shield: number;
  tail: number;
  thermal: number;
}

export function emptyUpgrades(): Upgrades {
  return { razor: 0, shield: 0, tail: 0, thermal: 0 };
}

export interface KiteInput {
  /** -1 (hard left) .. 1 (hard right) */
  steer: number;
  /** hold to dive: fast, hard to turn, descending */
  dive: boolean;
  /** descent rate while diving (m/s); default 7.5. The round-end
   * scatter staggers this per loser so the kites separate vertically
   * even if their horizontal flight converges (Toni, 7 Dec 2026). */
  sink?: number;
}

export type BotTier = 'breezy' | 'gusty' | 'storm';

export interface Brain {
  mode: 'hunt' | 'evade' | 'thermal' | 'wander';
  timer: number;
  targetId: number;
  noise: number;
}

export interface KiteState {
  id: number;
  name: string;
  isPlayer: boolean;
  tier: BotTier | 'player';
  /** two panel colours, top / bottom */
  colors: [string, string];
  pattern: string;
  pos: Vec3;
  prevPos: Vec3;
  heading: number;
  speed: number;
  bank: number;
  diving: boolean;
  alive: boolean;
  falling: boolean;
  fallT: number;
  grounded: boolean;
  stringHealth: number;
  frayCooldown: number;
  cuts: number;
  cutsThisRound: number;
  upgrades: Upgrades;
  /** bot-only speed buff from round escalation (+5% per round) */
  botBoost: number;
  anchor: Vec3;
  stringPts: Vec3[];
  stringPrev: Vec3[];
  brain: Brain;
  lastCutterId: number;
}

export const STRING_POINTS = 14;

export function kiteTunables(k: KiteState): {
  maxSpeed: number;
  cruiseSpeed: number;
  turnRate: number;
  cutRadius: number;
  cutMinSpeed: number;
  thermalMult: number;
  /** How much of the wind pushes this kite: the player kite is less
   * wind-blown than the bots, so it can hold its line against a gust
   * instead of being carried off it (Toni, 7 Dec 2026). */
  windFactor: number;
} {
  const u = k.upgrades;
  return {
    maxSpeed: 26 * (1 + k.botBoost),
    cruiseSpeed: 10 * (1 + k.botBoost),
    turnRate: 2.2 * (1 + u.tail * 0.15),
    cutRadius: (1.15 + u.razor * 0.25) * (1 + k.botBoost * 0.5),
    cutMinSpeed: Math.max(9, 15 - u.razor * 2),
    thermalMult: 1 + u.thermal * 0.35,
    windFactor: k.isPlayer ? 0.6 : 1.0,
  };
}

export function createKite(
  id: number,
  name: string,
  isPlayer: boolean,
  tier: BotTier | 'player',
  colors: [string, string],
  pattern: string,
  pos: Vec3,
  heading: number,
): KiteState {
  const stringPts: Vec3[] = [];
  const stringPrev: Vec3[] = [];
  for (let i = 0; i < STRING_POINTS; i++) {
    const t = i / (STRING_POINTS - 1);
    const p = v(lerp(pos.x, pos.x, t), lerp(0, pos.y, t), lerp(pos.z, pos.z, t));
    stringPts.push(vCopy(p));
    stringPrev.push(vCopy(p));
  }
  return {
    id,
    name,
    isPlayer,
    tier,
    colors,
    pattern,
    pos: vCopy(pos),
    prevPos: vCopy(pos),
    heading,
    speed: 10,
    bank: 0,
    diving: false,
    alive: true,
    falling: false,
    fallT: 0,
    grounded: false,
    stringHealth: 100,
    frayCooldown: 0,
    cuts: 0,
    cutsThisRound: 0,
    upgrades: emptyUpgrades(),
    botBoost: 0,
    anchor: v(pos.x, 0, pos.z),
    stringPts,
    stringPrev,
    brain: { mode: 'wander', timer: 0, targetId: -1, noise: 0 },
    lastCutterId: -1,
  };
}

function vCopy(a: Vec3): Vec3 {
  return { x: a.x, y: a.y, z: a.z };
}

/** One fixed step of kite flight. Pure: mutates `k` in place. */
export function stepKite(k: KiteState, input: KiteInput, wind: WindState, dt: number): void {
  if (!k.alive) return;
  k.prevPos = vCopy(k.pos);
  k.diving = input.dive;

  const t = kiteTunables(k);
  const steer = clamp(input.steer, -1, 1);

  // Turn: faster = wider turns; diving = harder to turn; tail upgrade helps.
  const speedFactor = clamp(1.35 - k.speed / 42, 0.62, 1.15);
  const diveFactor = k.diving ? 0.72 : 1.0;
  k.heading += steer * t.turnRate * speedFactor * diveFactor * dt;

  // Speed: dive accelerates toward max, climb bleeds toward cruise.
  const targetSpeed = k.diving ? t.maxSpeed : t.cruiseSpeed;
  const accel = k.diving ? 7.5 : 4.5;
  k.speed += clamp(targetSpeed - k.speed, -accel * dt, accel * dt);

  // Vertical: dive descends fast; climb rises gently, faster in a thermal.
  const lift = thermalLiftAt(wind, k.pos.x, k.pos.z) * t.thermalMult;
  const vy = k.diving ? -(input.sink ?? 7.5) : 2.0 + lift * 6.0;
  k.pos.y += vy * dt;

  // Horizontal: forward flight + wind push (gust shield softens gusts;
  // the player kite is less wind-blown than the bots, see windFactor).
  const gustScale = k.upgrades.shield > 0 ? 1 - 0.35 * Math.min(k.upgrades.shield, 2) : 1;
  const fx = Math.cos(k.heading);
  const fz = Math.sin(k.heading);
  k.pos.x += fx * k.speed * dt + wind.wx * gustScale * t.windFactor * dt;
  k.pos.z += fz * k.speed * dt + wind.wz * gustScale * t.windFactor * dt;

  // Arena bounds: bounce off the walls, clamp altitude.
  if (k.pos.x > ARENA.x) {
    k.pos.x = ARENA.x;
    k.heading = Math.PI - k.heading;
  } else if (k.pos.x < -ARENA.x) {
    k.pos.x = -ARENA.x;
    k.heading = Math.PI - k.heading;
  }
  if (k.pos.z > ARENA.z) {
    k.pos.z = ARENA.z;
    k.heading = -k.heading;
  } else if (k.pos.z < -ARENA.z) {
    k.pos.z = -ARENA.z;
    k.heading = -k.heading;
  }
  if (k.pos.y > ARENA.yMax) {
    k.pos.y = ARENA.yMax;
    k.speed = Math.max(k.speed - 6 * dt, t.cruiseSpeed);
  }
  if (k.pos.y < ARENA.yMin) {
    k.pos.y = ARENA.yMin;
  }

  // Bank into the turn; diving pitches the nose down (renderer reads these).
  const targetBank = -steer * 0.55 * speedFactor;
  k.bank = lerp(k.bank, targetBank, Math.min(1, dt * 6));

  // The flyer on the ground runs to stay under the kite (capped run speed).
  const dx = k.pos.x - k.anchor.x;
  const dz = k.pos.z - k.anchor.z;
  const d = Math.sqrt(dx * dx + dz * dz);
  const runSpeed = 5.5;
  if (d > 0.01) {
    const step = Math.min(d, runSpeed * dt);
    k.anchor.x += (dx / d) * step;
    k.anchor.z += (dz / d) * step;
  }

  // String health regens slowly; fray cooldown ticks down.
  k.stringHealth = Math.min(100, k.stringHealth + 1.2 * dt);
  k.frayCooldown = Math.max(0, k.frayCooldown - dt);
}

/** One fixed step of a cut kite spiralling down. */
export function stepFalling(k: KiteState, dt: number): void {
  if (!k.falling || k.grounded) return;
  k.fallT += dt;
  k.heading += 5.5 * dt;
  k.bank = lerp(k.bank, 1.1, Math.min(1, dt * 4));
  const fx = Math.cos(k.heading);
  const fz = Math.sin(k.heading);
  k.pos.x += fx * 4 * dt;
  k.pos.z += fz * 4 * dt;
  k.pos.y -= 9 * dt;
  k.pos.x = clamp(k.pos.x, -ARENA.x, ARENA.x);
  k.pos.z = clamp(k.pos.z, -ARENA.z, ARENA.z);
  if (k.pos.y <= 2.5) {
    k.pos.y = 2.5;
    k.grounded = true;
  }
}

/** Heading (radians) from kite `k` toward point (x, z). */
export function headingTo(k: KiteState, x: number, z: number): number {
  return Math.atan2(z - k.pos.z, x - k.pos.x);
}

/** Steer input (-1..1) that turns kite `k` toward heading `target`. */
export function steerToward(k: KiteState, targetHeading: number, gain = 2.4): number {
  return clamp(angleDiff(k.heading, targetHeading) * gain, -1, 1);
}
