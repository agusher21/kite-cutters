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
  private tilt = 0.7;

  constructor(kite: KiteState) {
    const sailMat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
    const diamond = new THREE.Mesh(makeDiamondGeometry(kite.colors[0], kite.colors[1]), sailMat);
    const sparMat = new THREE.MeshLambertMaterial({ color: 0x5a3a22 });
    const spine = new THREE.Mesh(new THREE.BoxGeometry(0.07, 2.3, 0.07), sparMat);
    const cross = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.07, 0.07), sparMat);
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
    const lineGeo = new LineGeometry();
    lineGeo.setPositions(new Array(STRING_POINTS * 3).fill(0));
    this.stringMat = new LineMaterial({
      color: 0xfff6e0,
      linewidth: 2.5,
      transparent: true,
      opacity: 0.9,
    });
    this.stringLine = new Line2(lineGeo, this.stringMat);
    this.stringLine.frustumCulled = false;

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

  setSize(width: number, height: number): void {
    this.stringMat.resolution.set(width, height);
  }

  update(k: KiteState, time: number): void {
    const pos = k.pos;
    this.group.position.set(pos.x, pos.y, pos.z);
    // Yaw from heading; bank rolls into the turn (order YXZ: yaw, pitch, roll).
    this.group.rotation.order = 'YXZ';
    this.group.rotation.y = Math.atan2(Math.cos(k.heading), Math.sin(k.heading));
    this.group.rotation.z = k.bank;
    // Sail tilt: diving flattens the diamond, climbing stands it up.
    const targetTilt = k.diving ? 1.25 : k.falling ? 0.4 : 0.62;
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
    this.stringLine.visible = !k.falling && k.alive;
    if (this.stringLine.visible) {
      const arr: number[] = [];
      for (const p of k.stringPts) arr.push(p.x, p.y, p.z);
      this.stringLine.geometry.setPositions(arr);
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
