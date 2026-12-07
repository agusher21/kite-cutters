// Kite presentation: a diamond sail with two-tone panels, spine + cross
// spar, a swaying paper tail (verlet-flavoured sine chain — never a rigid
// pose), a fat-line string fed from the sim's verlet particles, and a small
// flyer on the ground at the anchor point. Kites bank into turns and pitch
// with dive/climb; the tail flutters with speed and bank.

import * as THREE from 'three';
import { Line2 } from 'three/addons/lines/Line2.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { LineGeometry } from 'three/addons/lines/LineGeometry.js';
import { STRING_POINTS, type KiteState } from '../sim/kite.ts';

const TAIL_PIECES = 5;

function hexToColor(hex: string): THREE.Color {
  return new THREE.Color(hex);
}

/** Mix a hex colour toward white in sRGB space (0 = pure colour,
 * 1 = white). THREE.Color.lerp works in LINEAR space, which washes dark
 * colours out far more than the factor suggests — a 0.15 lerp turned
 * Bayu's near-black #23272e into mid-grey #717274, closer to Angin's
 * green than to its own black. sRGB mixing keeps the tint honest. */
function lightenHex(hex: string, t: number): string {
  const n = parseInt(hex.slice(1), 16);
  const ch = (shift: number) => {
    const c = (n >> shift) & 255;
    return Math.round(c + t * (255 - c));
  };
  const v = (ch(16) << 16) | (ch(8) << 8) | ch(0);
  return '#' + v.toString(16).padStart(6, '0');
}

/** Gold "★ YOU" pill drawn on canvas — marks the player's kite so it can
 * never be mistaken for a bot, whatever the colours do (Toni, 7 Dec 2026:
 * once the kites double up he can't tell which one he controls). */
function makeYouTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 80;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#ffd166';
  ctx.strokeStyle = '#7a4a00';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.roundRect(6, 6, 244, 68, 34);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#3a2503';
  ctx.font = 'bold 40px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('★ YOU', 128, 42);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeDiamondGeometry(top: string, bottom: string): THREE.BufferGeometry {
  // Diamond in local XY: nose +Y, tail -Y, wings ±X.
  const positions = new Float32Array([
    0, 1.15, 0, -0.9, 0, 0, 0.9, 0, 0, // top panel
    0, -1.15, 0, 0.9, 0, 0, -0.9, 0, 0, // bottom panel
  ]);
  const cTop = hexToColor(top);
  const cBot = hexToColor(bottom);
  const colors = new Float32Array([
    cTop.r, cTop.g, cTop.b, cTop.r, cTop.g, cTop.b, cTop.r, cTop.g, cTop.b,
    cBot.r, cBot.g, cBot.b, cBot.r, cBot.g, cBot.b, cBot.r, cBot.g, cBot.b,
  ]);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  return geo;
}

export class KiteView {
  readonly group = new THREE.Group();
  /** Scene-level objects: the string and flyer use WORLD coordinates, so
   * they must NOT be children of the rotated kite group. */
  readonly stringLine: Line2;
  readonly flyer = new THREE.Group();
  private sail = new THREE.Group();
  private tailPieces: THREE.Mesh[] = [];
  private stringMat: LineMaterial;
  /** True when this view carries the gold "★ YOU" marker (player only). */
  readonly hasYouMarker: boolean;
  /** The string line's colour as a hex string — the distinctness spec
   *  reads it through the debug hook to prove every string is saturated
   *  with its own kite's colour. */
  get stringColorHex(): string {
    return '#' + this.stringMat.color.getHexString();
  }
  /** The single interleaved buffer backing the string line. It is written
   *  in place every frame — LineGeometry.setPositions() allocates a fresh
   *  InstancedInterleavedBuffer (and a fresh GPU buffer) on EVERY call,
   *  which leaked one buffer per kite per frame and made the game heavier
   *  the longer a session ran (Toni, 7 Dec 2026: "nge double lama kelamaan
   *  kalau main"). This buffer's identity must stay stable for the life
   *  of the view; the perf regression test asserts exactly that. */
  private stringData: THREE.InstancedInterleavedBuffer;
  private tilt = 0.7;

  constructor(kite: KiteState) {
    // Sail in TRUE colours: MeshBasicMaterial, unlit. The Lambert sail
    // darkened saturated colours under ACES (Bayu's lime #84cc16 rendered
    // as a second dark green next to Angin's teal-green — the Round 2
    // doubling). Unlit vertex colours read exactly as the hex says, at
    // any sun angle. Spars are unlit mid-brown for the same reason: as
    // Lambert #5a3a22 they shaded to near-black, and when the sail went
    // edge-on while diving+banking only the spars showed — a black X
    // across the kite (Toni, 7 Dec 2026, from Round 3 onward). Thin
    // (0.045) and mid-brown they read as wooden spars in every pose.
    const sailMat = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide });
    const diamond = new THREE.Mesh(makeDiamondGeometry(kite.colors[0], kite.colors[1]), sailMat);
    const sparMat = new THREE.MeshBasicMaterial({ color: 0x8a6a42 });
    const spine = new THREE.Mesh(new THREE.BoxGeometry(0.045, 2.3, 0.045), sparMat);
    const cross = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.045, 0.045), sparMat);
    this.sail.add(diamond, spine, cross);
    this.group.add(this.sail);

    // Paper tail: alternating-colour quads trailing behind the kite.
    const tailMatA = new THREE.MeshBasicMaterial({ color: kite.colors[0], side: THREE.DoubleSide });
    const tailMatB = new THREE.MeshBasicMaterial({ color: kite.colors[1], side: THREE.DoubleSide });
    const quad = new THREE.PlaneGeometry(0.34, 0.34);
    for (let i = 0; i < TAIL_PIECES; i++) {
      const piece = new THREE.Mesh(quad, i % 2 === 0 ? tailMatA : tailMatB);
      this.group.add(piece);
      this.tailPieces.push(piece);
    }

    // String: fat line (Line2) so it stays readable against the sky.
    // Allocate the interleaved buffer ONCE here; update() writes the live
    // points into it in place (see the stringData note above).
    const lineGeo = new LineGeometry();
    lineGeo.setPositions(new Array(STRING_POINTS * 3).fill(0));
    const startAttr = lineGeo.getAttribute('instanceStart') as THREE.InterleavedBufferAttribute;
    this.stringData = startAttr.data as THREE.InstancedInterleavedBuffer;
    // String in the kite's OWN colour, barely lightened (0.15 toward
    // white, mixed in sRGB space — see lightenHex) : the 0.55 lerp was
    // invisible in play, and a linear-space lerp washed Bayu's black to
    // mid-grey. Thicker + fully opaque as well, so the colour survives
    // against bright sky and green ground alike.
    const stringTint = hexToColor(lightenHex(kite.colors[0], 0.15));
    this.stringMat = new LineMaterial({
      color: stringTint,
      linewidth: 1.0, // was 1.5 (2.0, 2.5, 3.0, 3.5 in round-2); Toni asked
      // for thinner still (7 Dec 2026, "benang nya bre lebih tipis") —
      // must stay clearly traceable per kite (see tests/distinct.spec.ts).
      transparent: true,
      opacity: 1,
    });
    this.stringLine = new Line2(lineGeo, this.stringMat);
    this.stringLine.frustumCulled = false;

    // Gold "★ YOU" marker above the player's kite — a sprite, so it
    // always faces the camera. No colour change can ever make the player
    // kite ambiguous again.
    this.hasYouMarker = kite.isPlayer;
    if (kite.isPlayer) {
      const marker = new THREE.Sprite(
        new THREE.SpriteMaterial({ map: makeYouTexture(), transparent: true, depthWrite: false }),
      );
      marker.scale.set(3.6, 1.125, 1);
      marker.position.set(0, 2.3, 0);
      this.group.add(marker);
    }

    // Flyer on the ground at the anchor.
    const bodyMat = new THREE.MeshLambertMaterial({ color: kite.colors[0] });
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.35, 0.9, 3, 8), bodyMat);
    body.position.y = 0.95;
    const head = new THREE.Mesh(
      new THREE.SphereGeometry(0.3, 10, 8),
      new THREE.MeshLambertMaterial({ color: 0xffd9b3 }),
    );
    head.position.y = 1.85;
    this.flyer.add(body, head);

    this.group.traverse((o) => {
      o.frustumCulled = false;
    });
  }

  /** The buffer backing this kite's string line — stable for the life of
   *  the view on the fixed code (one pre-allocated buffer written in
   *  place). The perf regression test uses its identity to prove the
   *  string no longer reallocates a GPU buffer every frame. Derived from
   *  the geometry so it also reflects the old setPositions-per-frame
   *  behaviour (a fresh buffer every frame) for the negative control. */
  get stringBuffer(): THREE.InstancedInterleavedBuffer {
    const attr = this.stringLine.geometry.getAttribute('instanceStart') as THREE.InterleavedBufferAttribute;
    return attr.data as THREE.InstancedInterleavedBuffer;
  }

  setSize(width: number, height: number): void {
    this.stringMat.resolution.set(width, height);
  }

  update(k: KiteState, time: number): void {
    const pos = k.pos;
    this.group.position.set(pos.x, pos.y, pos.z);
    // Yaw from heading; bank rolls into the turn (order YXZ: yaw, pitch, roll).
    // Visual bank is damped to 0.65x the sim bank: at full sim bank
    // (0.55) the sail plane swung edge-on to the fixed east-looking
    // camera while diving, so the bright sail vanished and only the dark
    // spars showed — a black X (Toni, 7 Dec 2026). 0.65x keeps a clear
    // turn cue (max ~0.36 rad) while keeping the sail face readable.
    // Sim bank is untouched (steering, tail swing still use k.bank).
    this.group.rotation.order = 'YXZ';
    this.group.rotation.y = Math.atan2(Math.cos(k.heading), Math.sin(k.heading));
    this.group.rotation.z = k.bank * 0.65;
    // Sail tilt: diving flattens the diamond, climbing stands it up.
    // Dive tilt is capped at 0.85 (was 1.25): at 1.25 the flat diamond
    // went edge-on to the fixed camera while banked, so the bright sail
    // vanished and only the dark spine + cross spar showed — a black X
    // across the kite with the red/yellow tail trailing (Toni, 7 Dec
    // 2026, from Round 3 onward). The 0.85 cap alone was NOT enough:
    // the banked-dive close-ups still showed the X, so the spars went
    // thin + unlit mid-brown and the visual bank is damped (above).
    // At 0.85 the diamond keeps a readable face while still visibly
    // flattening into the dive.
    const targetTilt = k.diving ? 0.85 : k.falling ? 0.4 : 0.62;
    this.tilt += (targetTilt - this.tilt) * 0.12;
    this.sail.rotation.x = this.tilt;

    // Tail flutter: sine chain, amplitude grows with speed and bank.
    const amp = 0.1 + (k.speed / 26) * 0.22 + Math.abs(k.bank) * 0.25;
    for (let i = 0; i < TAIL_PIECES; i++) {
      const piece = this.tailPieces[i];
      const t = i + 1;
      piece.position.set(
        Math.sin(time * 3.4 - i * 0.85) * amp * t * 0.55 + k.bank * 0.35 * t,
        -0.25 * t - 0.12 * t,
        -0.85 - t * 0.48,
      );
      piece.rotation.z = Math.sin(time * 3.4 - i * 0.85) * 0.5;
    }

    // String from the sim's verlet particles; hidden while spiralling down.
    // Written into the pre-allocated buffer in place (pairs layout: each
    // segment is start xyz + end xyz, 6 floats). Never setPositions() here.
    this.stringLine.visible = !k.falling && k.alive;
    if (this.stringLine.visible) {
      const buf = this.stringData.array as Float32Array;
      const pts = k.stringPts;
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i];
        const b = pts[i + 1];
        const o = i * 6;
        buf[o] = a.x;
        buf[o + 1] = a.y;
        buf[o + 2] = a.z;
        buf[o + 3] = b.x;
        buf[o + 4] = b.y;
        buf[o + 5] = b.z;
      }
      this.stringData.needsUpdate = true;
    }

    // Flyer runs under the kite (world coordinates — scene-level object).
    const running = Math.hypot(k.pos.x - k.anchor.x, k.pos.z - k.anchor.z) > 0.5;
    this.flyer.position.set(k.anchor.x, running ? Math.abs(Math.sin(time * 9)) * 0.18 : 0, k.anchor.z);
    this.flyer.rotation.y = Math.atan2(k.pos.x - k.anchor.x, k.pos.z - k.anchor.z);
    this.flyer.visible = !k.grounded;
  }

  dispose(): void {
    for (const obj of [this.group, this.stringLine, this.flyer]) {
      obj.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (mesh.geometry) mesh.geometry.dispose();
        const mat = (mesh as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
        if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
        else if (mat) mat.dispose();
      });
    }
  }
}
