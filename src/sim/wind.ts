// Wind field: base wind + layered-sine gusts on a 6-10s cycle + thermal
// lift columns. Pure math, no rendering — the renderer draws the thermals
// and the HUD reads gusting/windSpeed from here.

import { clamp } from './vec.ts';
import type { Rng } from './rng.ts';
import { range } from './rng.ts';

export interface Thermal {
  x: number;
  z: number;
  radius: number;
  strength: number; // 1 = standard column
}

export interface WindState {
  /** game time in seconds */
  time: number;
  /** base wind direction (radians, xz-plane) and speed (m/s) */
  baseDir: number;
  baseSpeed: number;
  /** gust cycle length in seconds (6-10s per the spec) */
  gustPeriod: number;
  /** current gust strength 0..1 (1 = peak gust) */
  gust: number;
  /** gusting flag for the "GUST!" warning (strength > 0.72) */
  gusting: boolean;
  /** current horizontal wind vector (m/s) */
  wx: number;
  wz: number;
  /** current wind speed magnitude (m/s) */
  speed: number;
  thermals: Thermal[];
}

export function createWind(rng: Rng): WindState {
  const thermals: Thermal[] = [];
  for (let i = 0; i < 3; i++) {
    thermals.push({
      x: range(rng, -55, 55),
      z: range(rng, -38, 38),
      radius: 7,
      strength: 1,
    });
  }
  const w: WindState = {
    time: 0,
    baseDir: range(rng, -0.5, 0.5),
    baseSpeed: range(rng, 1.8, 3.0),
    gustPeriod: range(rng, 6, 10),
    gust: 0,
    gusting: false,
    wx: 0,
    wz: 0,
    speed: 0,
    thermals,
  };
  updateWind(w, 0);
  return w;
}

/** Layered sines give an irregular, non-repeating gust envelope. */
export function gustEnvelope(time: number, period: number): number {
  const s =
    Math.sin((time * Math.PI * 2) / period) * 0.55 +
    Math.sin((time * Math.PI * 2) / (period * 0.61) + 1.7) * 0.3 +
    Math.sin((time * Math.PI * 2) / (period * 1.73) + 4.1) * 0.15;
  // s in [-1, 1] -> gust in [0, 1]
  return clamp(0.5 + s * 0.5, 0, 1);
}

export function updateWind(w: WindState, dt: number): void {
  w.time += dt;
  w.gust = gustEnvelope(w.time, w.gustPeriod);
  w.gusting = w.gust > 0.72;
  // Gusts push harder and swing the direction a little.
  const gustSpeed = w.gust * 6.0;
  const dir = w.baseDir + Math.sin(w.time * 0.23) * 0.35 * w.gust;
  const speed = w.baseSpeed + gustSpeed;
  w.wx = Math.cos(dir) * speed;
  w.wz = Math.sin(dir) * speed;
  w.speed = speed;
}

/** Lift factor 0..1 for a kite at (x, z): 1 in the middle of a column. */
export function thermalLiftAt(w: WindState, x: number, z: number): number {
  let best = 0;
  for (const t of w.thermals) {
    const dx = x - t.x;
    const dz = z - t.z;
    const d = Math.sqrt(dx * dx + dz * dz);
    if (d < t.radius) {
      const f = 1 - (d / t.radius) * (d / t.radius);
      best = Math.max(best, f * t.strength);
    }
  }
  return best;
}
