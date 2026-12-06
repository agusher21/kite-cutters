// String as a verlet chain + swept cut test.
// String = verlet particles (kite-anchored, ground-anchored, sag via
// gravity/wind), rendered as a line. Each tick, the diving kite's movement
// SEGMENT is tested against rival string segments (continuous intersection,
// no tunnelling) with a relative-speed threshold. Cut model = speed-cut
// (NOT the friction model).

import { segSegDist, vCopy, vDist, type Vec3 } from './vec.ts';
import { STRING_POINTS, kiteTunables, type KiteState } from './kite.ts';
import type { WindState } from './wind.ts';

const GRAVITY = 9.8;
const SLACK = 1.12; // string is 12% longer than the straight anchor->kite line

/** One verlet step for kite `k`'s string. Mutates `k.stringPts` in place. */
export function stepString(k: KiteState, wind: WindState, dt: number): void {
  if (!k.alive || k.falling) return;
  const pts = k.stringPts;
  const prev = k.stringPrev;
  const n = pts.length;

  // Pin the ends.
  pts[0] = vCopy(k.anchor);
  pts[n - 1] = vCopy(k.pos);
  prev[0] = vCopy(k.anchor);
  prev[n - 1] = vCopy(k.pos);

  const dt2 = dt * dt;
  for (let i = 1; i < n - 1; i++) {
    const p = pts[i];
    const pp = prev[i];
    const vx = (p.x - pp.x) * 0.985;
    const vy = (p.y - pp.y) * 0.985;
    const vz = (p.z - pp.z) * 0.985;
    prev[i] = vCopy(p);
    // Gravity sags the string; wind bows it sideways.
    p.x += vx + wind.wx * 0.12 * dt2 * 60;
    p.y += vy - GRAVITY * 0.55 * dt2 * 60;
    p.z += vz + wind.wz * 0.12 * dt2 * 60;
  }

  // Constraint iterations: keep each segment near its rest length.
  const straight = vDist(k.anchor, k.pos);
  const rest = (straight * SLACK) / (n - 1);
  for (let iter = 0; iter < 2; iter++) {
    for (let i = 0; i < n - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const dz = b.z - a.z;
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (d < 1e-6) continue;
      const diff = (d - rest) / d;
      const wA = i === 0 ? 0 : 0.5;
      const wB = i + 1 === n - 1 ? 0 : 0.5;
      const wSum = wA + wB;
      if (wSum === 0) continue;
      a.x += dx * diff * (wA / wSum);
      a.y += dy * diff * (wA / wSum);
      a.z += dz * diff * (wA / wSum);
      b.x -= dx * diff * (wB / wSum);
      b.y -= dy * diff * (wB / wSum);
      b.z -= dz * diff * (wB / wSum);
    }
  }
}

/** The string's midpoint — what a hunting kite aims at. */
export function stringMid(k: KiteState): Vec3 {
  const pts = k.stringPts;
  const mid = pts[Math.floor(pts.length / 2)];
  return vCopy(mid);
}

export interface CutResult {
  attackerId: number;
  victimId: number;
  at: Vec3;
}

export interface FrayResult {
  attackerId: number;
  victimId: number;
  at: Vec3;
}

/**
 * Swept cut test for one tick. For every diving kite above its cut speed,
 * test its movement segment against every other alive kite's string
 * segments. A slow graze (below cut speed but close) frays the string
 * instead of cutting it.
 */
export function testCuts(
  kites: KiteState[],
): { cuts: CutResult[]; frays: FrayResult[] } {
  const cuts: CutResult[] = [];
  const frays: FrayResult[] = [];
  for (const attacker of kites) {
    if (!attacker.alive || attacker.falling || !attacker.diving) continue;
    const t = kiteTunables(attacker);
    // Speed above the cut threshold also widens the cut radius a little —
    // a screaming dive should feel generous.
    const radius = t.cutRadius * (1 + Math.max(0, attacker.speed - t.cutMinSpeed) * 0.03);
    for (const victim of kites) {
      if (victim === attacker || !victim.alive || victim.falling) continue;
      let best = Infinity;
      let bestAt: Vec3 | null = null;
      for (let i = 0; i < victim.stringPts.length - 1; i++) {
        const d = segSegDist(
          attacker.prevPos,
          attacker.pos,
          victim.stringPts[i],
          victim.stringPts[i + 1],
        );
        if (d < best) {
          best = d;
          bestAt = {
            x: (victim.stringPts[i].x + victim.stringPts[i + 1].x) / 2,
            y: (victim.stringPts[i].y + victim.stringPts[i + 1].y) / 2,
            z: (victim.stringPts[i].z + victim.stringPts[i + 1].z) / 2,
          };
        }
      }
      if (bestAt === null) continue;
      if (attacker.speed >= t.cutMinSpeed && best < radius) {
        cuts.push({ attackerId: attacker.id, victimId: victim.id, at: bestAt });
      } else if (attacker.speed >= 6 && best < radius * 1.7 && victim.frayCooldown <= 0) {
        frays.push({ attackerId: attacker.id, victimId: victim.id, at: bestAt });
      }
    }
  }
  return { cuts, frays };
}

export { STRING_POINTS };
