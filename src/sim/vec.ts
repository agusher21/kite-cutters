// Minimal 3D vector helpers over plain {x,y,z} objects (no three.js here,
// so the whole sim stays unit-testable from plain node).

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export function v(x = 0, y = 0, z = 0): Vec3 {
  return { x, y, z };
}

export function vCopy(a: Vec3): Vec3 {
  return { x: a.x, y: a.y, z: a.z };
}

export function vAdd(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
}

export function vSub(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

export function vScale(a: Vec3, s: number): Vec3 {
  return { x: a.x * s, y: a.y * s, z: a.z * s };
}

export function vLen(a: Vec3): number {
  return Math.sqrt(a.x * a.x + a.y * a.y + a.z * a.z);
}

export function vDist(a: Vec3, b: Vec3): number {
  return vLen(vSub(a, b));
}

export function vDot(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

export function clamp(x: number, min: number, max: number): number {
  return x < min ? min : x > max ? max : x;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** Smallest signed angle from `from` to `to` (radians, in [-PI, PI]). */
export function angleDiff(from: number, to: number): number {
  let d = (to - from) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

// Closest distance between two 3D segments p1-q1 and p2-q2.
// Standard closest-point-between-segments algorithm (Ericson, Real-Time
// Collision Detection §5.1.9). Used for the swept cut test: the diving
// kite's movement segment vs each rival string segment.
export function segSegDist(p1: Vec3, q1: Vec3, p2: Vec3, q2: Vec3): number {
  const d1 = vSub(q1, p1);
  const d2 = vSub(q2, p2);
  const r = vSub(p1, p2);
  const a = vDot(d1, d1);
  const e = vDot(d2, d2);
  const f = vDot(d2, r);
  let s: number;
  let t: number;

  if (a <= 1e-12 && e <= 1e-12) {
    return vDist(p1, p2);
  }
  if (a <= 1e-12) {
    s = 0;
    t = clamp(f / e, 0, 1);
  } else {
    const c = vDot(d1, r);
    if (e <= 1e-12) {
      t = 0;
      s = clamp(-c / a, 0, 1);
    } else {
      const b = vDot(d1, d2);
      const denom = a * e - b * b;
      s = denom > 1e-12 ? clamp((b * f - c * e) / denom, 0, 1) : 0;
      t = (b * s + f) / e;
      if (t < 0) {
        t = 0;
        s = clamp(-c / a, 0, 1);
      } else if (t > 1) {
        t = 1;
        s = clamp((b - c) / a, 0, 1);
      }
    }
  }
  const c1 = vAdd(p1, vScale(d1, s));
  const c2 = vAdd(p2, vScale(d2, t));
  return vDist(c1, c2);
}
