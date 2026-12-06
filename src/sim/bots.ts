// Hand-rolled bot steering: pursuit for cut runs, evade when a rival dives
// at you, wander + seek thermals otherwise. Bots emit the same Input type
// as the player. Three tiers tuned via headless self-play (see npm run sim):
// breezy (easy), gusty (medium), storm (hard).

import { angleDiff, clamp, vDist } from './vec.ts';
import { headingTo, steerToward, type KiteInput, type KiteState } from './kite.ts';
import { stringMid } from './string.ts';
import { thermalLiftAt, type WindState } from './wind.ts';
import type { Rng } from './rng.ts';

export interface BotWorld {
  kites: KiteState[];
  wind: WindState;
  time: number;
}

const TIER = {
  breezy: { skill: 0.35, decideEvery: 0.55, noise: 0.35, diveRange: 10, diveAlign: 0.7 },
  gusty: { skill: 0.6, decideEvery: 0.4, noise: 0.2, diveRange: 13, diveAlign: 0.55 },
  storm: { skill: 0.85, decideEvery: 0.28, noise: 0.1, diveRange: 16, diveAlign: 0.45 },
  player: { skill: 0.8, decideEvery: 0.3, noise: 0.12, diveRange: 15, diveAlign: 0.5 },
} as const;

export function botInput(k: KiteState, world: BotWorld, rng: Rng, dt: number): KiteInput {
  const cfg = TIER[k.tier];
  const brain = k.brain;
  brain.timer -= dt;

  if (brain.timer <= 0) {
    brain.timer = cfg.decideEvery;
    brain.noise = (rng() - 0.5) * 2 * cfg.noise;

    // --- pick a mode ---
    // Evade: a rival is diving at me and closing in.
    let threat: KiteState | null = null;
    let threatD = Infinity;
    for (const other of world.kites) {
      if (other === k || !other.alive || other.falling || !other.diving) continue;
      const d = vDist(k.pos, other.pos);
      if (d < 30 && d < threatD) {
        threat = other;
        threatD = d;
      }
    }
    if (threat) {
      brain.mode = 'evade';
      brain.targetId = threat.id;
    } else {
      // Hunt: pick the nearest rival whose string I can reach.
      let prey: KiteState | null = null;
      let preyD = Infinity;
      for (const other of world.kites) {
        if (other === k || !other.alive || other.falling) continue;
        const d = vDist(k.pos, other.pos);
        if (d < preyD) {
          prey = other;
          preyD = d;
        }
      }
      const lift = thermalLiftAt(world.wind, k.pos.x, k.pos.z);
      if (prey && k.pos.y > 34 && preyD < 70) {
        brain.mode = 'hunt';
        brain.targetId = prey.id;
      } else if ((k.pos.y < 32 || k.speed < 11) && lift < 0.4) {
        brain.mode = 'thermal';
        brain.targetId = -1;
      } else if (prey) {
        brain.mode = 'hunt';
        brain.targetId = prey.id;
      } else {
        brain.mode = 'wander';
        brain.targetId = -1;
      }
    }
  }

  const steerNoise = brain.noise;
  switch (brain.mode) {
    case 'evade': {
      const threat = world.kites.find((o) => o.id === brain.targetId);
      if (!threat) return { steer: steerNoise, dive: false };
      // Turn perpendicular away from the threat and climb.
      const away = headingTo(threat, k.pos.x, k.pos.z);
      const side = angleDiff(k.heading, away) > 0 ? 1 : -1;
      const target = away + (side * Math.PI) / 2.4;
      return { steer: clamp(steerToward(k, target) + steerNoise, -1, 1), dive: false };
    }
    case 'hunt': {
      const prey = world.kites.find((o) => o.id === brain.targetId);
      if (!prey) return { steer: steerNoise, dive: false };
      // Aim at the string midpoint at my altitude: the string is a long
      // vertical target, so (x, z) alignment is what matters.
      const mid = stringMid(prey);
      const targetHeading = headingTo(k, mid.x, mid.z);
      const err = Math.abs(angleDiff(k.heading, targetHeading));
      const distXZ = Math.hypot(mid.x - k.pos.x, mid.z - k.pos.z);
      const aligned = err < cfg.diveAlign;
      const aboveString = k.pos.y > mid.y - 6;
      const dive = aligned && aboveString && distXZ < cfg.diveRange && k.speed > 9;
      return { steer: clamp(steerToward(k, targetHeading) + steerNoise, -1, 1), dive };
    }
    case 'thermal': {
      // Seek the nearest thermal column and climb inside it.
      let best = world.wind.thermals[0];
      let bestD = Infinity;
      for (const t of world.wind.thermals) {
        const d = Math.hypot(t.x - k.pos.x, t.z - k.pos.z);
        if (d < bestD) {
          best = t;
          bestD = d;
        }
      }
      const lift = thermalLiftAt(world.wind, k.pos.x, k.pos.z);
      if (lift > 0.5) {
        // Circle inside the column to stay in the lift.
        const toCenter = headingTo(k, best.x, best.z);
        return { steer: clamp(steerToward(k, toCenter + Math.PI / 2.6) * 0.7 + steerNoise, -1, 1), dive: false };
      }
      return { steer: clamp(steerToward(k, headingTo(k, best.x, best.z)) + steerNoise, -1, 1), dive: false };
    }
    case 'wander':
    default: {
      // Drift toward the arena centre with a slow wobble.
      const target = headingTo(k, Math.sin(world.time * 0.11) * 25, Math.cos(world.time * 0.13) * 18);
      return { steer: clamp(steerToward(k, target) * 0.8 + steerNoise, -1, 1), dive: false };
    }
  }
}
