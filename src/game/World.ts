// Bright daylight sky world: gradient sky dome + sun, puffy procedural
// clouds, green ground far below with trees and houses for scale, visible
// thermal columns, and ambient birds. No textures from disk — everything is
// procedural (canvas texture for the ground, merged geometry for clouds).

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { WindState, Thermal } from '../sim/wind.ts';

function makeGroundTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#79c94f';
  ctx.fillRect(0, 0, 512, 512);
  // Patchwork fields.
  const greens = ['#8bd45f', '#6fbf45', '#a5dd7a', '#5fb53e', '#93d668'];
  for (let i = 0; i < 90; i++) {
    ctx.fillStyle = greens[i % greens.length];
    ctx.globalAlpha = 0.5;
    const w = 30 + Math.random() * 90;
    const h = 20 + Math.random() * 60;
    ctx.fillRect(Math.random() * 512, Math.random() * 512, w, h);
  }
  ctx.globalAlpha = 1;
  // A small pond and a couple of tan paths.
  ctx.fillStyle = '#7cc7e8';
  ctx.beginPath();
  ctx.ellipse(380, 130, 55, 34, 0.4, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#e8d8a8';
  ctx.fillRect(0, 250, 512, 10);
  ctx.fillRect(250, 0, 10, 512);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 3);
  return tex;
}

interface Cloud {
  mesh: THREE.Mesh;
  /** per-cloud material: the fade below needs one opacity per cloud */
  mat: THREE.MeshLambertMaterial;
  speed: number;
  /** per-cloud phase for the slow bob + breathing (shape stays alive) */
  phase: number;
  /** spawn altitude, the centre of the gentle vertical bob */
  baseY: number;
}

interface Bird {
  group: THREE.Group;
  wingL: THREE.Mesh;
  wingR: THREE.Mesh;
  cx: number;
  cy: number;
  cz: number;
  radius: number;
  angle: number;
  angularSpeed: number;
  phase: number;
}

interface ThermalFx {
  cylinder: THREE.Mesh<THREE.CylinderGeometry, THREE.MeshBasicMaterial>;
  points: THREE.Points;
  baseY: number[];
}

export class World {
  private clouds: Cloud[] = [];
  private birds: Bird[] = [];
  private thermals: ThermalFx[] = [];
  private sunDir = new THREE.Vector3(0.45, 0.62, 0.35).normalize();

  constructor(private scene: THREE.Scene) {
    this.buildSky();
    this.buildLights();
    this.buildGround();
    this.buildTrees();
    this.buildHouses();
    this.buildClouds();
    this.buildBirds();
  }

  private buildSky(): void {
    const geo = new THREE.SphereGeometry(480, 24, 16);
    const mat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: { sunDir: { value: this.sunDir } },
      vertexShader: `
        varying vec3 vDir;
        void main() {
          vDir = position;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: `
        varying vec3 vDir;
        uniform vec3 sunDir;
        void main() {
          vec3 d = normalize(vDir);
          float h = clamp(d.y, -0.05, 1.0);
          vec3 zen = vec3(0.13, 0.52, 0.92);
          vec3 hor = vec3(0.86, 0.95, 1.0);
          vec3 col = mix(hor, zen, pow(max(h, 0.0), 0.6));
          float s = max(dot(d, normalize(sunDir)), 0.0);
          col += vec3(1.0, 0.85, 0.45) * pow(s, 240.0) * 1.4;
          col += vec3(1.0, 0.9, 0.6) * pow(s, 8.0) * 0.16;
          gl_FragColor = vec4(col, 1.0);
        }`,
    });
    const sky = new THREE.Mesh(geo, mat);
    sky.renderOrder = -10;
    this.scene.add(sky);
    this.scene.fog = new THREE.Fog(0xd8efff, 150, 420);

    // Sun glare sprite.
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 128;
    const ctx = c.getContext('2d')!;
    const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
    g.addColorStop(0, 'rgba(255,250,220,1)');
    g.addColorStop(0.25, 'rgba(255,236,160,0.85)');
    g.addColorStop(1, 'rgba(255,236,160,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
    const tex = new THREE.CanvasTexture(c);
    const sprite = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, fog: false }),
    );
    sprite.position.copy(this.sunDir).multiplyScalar(430);
    sprite.scale.setScalar(120);
    this.scene.add(sprite);
  }

  private buildLights(): void {
    const hemi = new THREE.HemisphereLight(0xbfe3ff, 0x7ec850, 0.95);
    this.scene.add(hemi);
    const sun = new THREE.DirectionalLight(0xfff2cc, 1.6);
    sun.position.copy(this.sunDir).multiplyScalar(120);
    this.scene.add(sun);
  }

  private buildGround(): void {
    const geo = new THREE.CircleGeometry(320, 48);
    const mat = new THREE.MeshLambertMaterial({ map: makeGroundTexture() });
    const ground = new THREE.Mesh(geo, mat);
    ground.rotation.x = -Math.PI / 2;
    this.scene.add(ground);
  }

  private buildTrees(): void {
    const trunkGeo = new THREE.CylinderGeometry(0.35, 0.5, 2.4, 6);
    const canopyGeo = new THREE.IcosahedronGeometry(2.4, 0);
    const trunkMat = new THREE.MeshLambertMaterial({ color: 0x8a5a2b });
    const canopyMat = new THREE.MeshLambertMaterial({ color: 0x3f9e3a });
    const count = 46;
    const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, count);
    const canopies = new THREE.InstancedMesh(canopyGeo, canopyMat, count);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const s = new THREE.Vector3();
    for (let i = 0; i < count; i++) {
      // Ring outside the play arena so trees read as scale, never obstacles.
      const a = Math.random() * Math.PI * 2;
      const r = 85 + Math.random() * 130;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r * 0.8;
      const scale = 0.8 + Math.random() * 1.1;
      m.compose(new THREE.Vector3(x, 1.2 * scale, z), q, new THREE.Vector3(scale, scale, scale));
      trunks.setMatrixAt(i, m);
      m.compose(new THREE.Vector3(x, (2.4 + 2.0) * scale, z), q, s.set(scale, scale * 1.15, scale));
      canopies.setMatrixAt(i, m);
    }
    this.scene.add(trunks);
    this.scene.add(canopies);
  }

  private buildHouses(): void {
    const wallColors = [0xffe1c2, 0xffd166, 0xffb3a7, 0xc2e8ff, 0xfff6e0];
    const roofColors = [0xe2543e, 0x2f9df0, 0x7c5cff, 0x2ec27e, 0xff8a70];
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + 0.35;
      const r = 95 + (i % 3) * 28;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r * 0.75;
      const g = new THREE.Group();
      const walls = new THREE.Mesh(
        new THREE.BoxGeometry(7, 4.5, 6),
        new THREE.MeshLambertMaterial({ color: wallColors[i % wallColors.length] }),
      );
      walls.position.y = 2.25;
      const roof = new THREE.Mesh(
        new THREE.ConeGeometry(5.4, 3, 4),
        new THREE.MeshLambertMaterial({ color: roofColors[i % roofColors.length] }),
      );
      roof.position.y = 6;
      roof.rotation.y = Math.PI / 4;
      g.add(walls, roof);
      g.position.set(x, 0, z);
      g.rotation.y = Math.random() * Math.PI;
      this.scene.add(g);
    }
  }

  private buildClouds(): void {
    const puff = new THREE.SphereGeometry(1, 10, 8);
    // Bright white, lifted by a blue-grey emissive so the shaded side never
    // reads grey against the clear sky — clouds must stay bright.
    for (let i = 0; i < 14; i++) {
      const parts: THREE.BufferGeometry[] = [];
      const puffs = 4 + Math.floor(Math.random() * 3);
      for (let j = 0; j < puffs; j++) {
        const g = puff.clone();
        const sx = 6 + Math.random() * 8;
        const sy = 3 + Math.random() * 2.5;
        const sz = 4 + Math.random() * 4;
        g.scale(sx, sy, sz);
        g.translate((j - puffs / 2) * 5 + Math.random() * 3, Math.random() * 2, Math.random() * 4 - 2);
        parts.push(g);
      }
      const merged = mergeGeometries(parts);
      // One material per cloud (transparent) so each can fade on its own
      // when the camera gets close — see update().
      const mat = new THREE.MeshLambertMaterial({
        color: 0xffffff,
        emissive: 0x9db8cc,
        emissiveIntensity: 0.4,
        transparent: true,
      });
      const mesh = new THREE.Mesh(merged, mat);
      const baseY = 72 + Math.random() * 38;
      mesh.position.set((Math.random() - 0.5) * 360, baseY, (Math.random() - 0.5) * 280);
      this.scene.add(mesh);
      this.clouds.push({ mesh, mat, speed: 0.6 + Math.random() * 0.9, phase: Math.random() * Math.PI * 2, baseY });
    }
  }

  private buildBirds(): void {
    const wingGeo = new THREE.PlaneGeometry(1.7, 0.55);
    const mat = new THREE.MeshBasicMaterial({ color: 0x2b3a4a, side: THREE.DoubleSide });
    for (let i = 0; i < 6; i++) {
      const group = new THREE.Group();
      const body = new THREE.Mesh(new THREE.SphereGeometry(0.22, 6, 5), mat);
      body.scale.set(1, 0.7, 2.2);
      const wingL = new THREE.Mesh(wingGeo, mat);
      wingL.position.x = -0.95;
      const wingR = new THREE.Mesh(wingGeo, mat);
      wingR.position.x = 0.95;
      group.add(body, wingL, wingR);
      this.scene.add(group);
      this.birds.push({
        group,
        wingL,
        wingR,
        cx: (Math.random() - 0.5) * 90,
        cy: 42 + Math.random() * 30,
        cz: (Math.random() - 0.5) * 70,
        radius: 22 + Math.random() * 26,
        angle: Math.random() * Math.PI * 2,
        angularSpeed: (0.12 + Math.random() * 0.1) * (Math.random() < 0.5 ? 1 : -1),
        phase: Math.random() * Math.PI * 2,
      });
    }
  }

  clearThermals(): void {
    for (const fx of this.thermals) {
      this.scene.remove(fx.cylinder);
      this.scene.remove(fx.points);
      fx.cylinder.geometry.dispose();
      (fx.cylinder.material as THREE.Material).dispose();
      fx.points.geometry.dispose();
      (fx.points.material as THREE.Material).dispose();
    }
    this.thermals = [];
  }

  buildThermals(thermals: Thermal[]): void {
    for (const t of thermals) {
      const geo = new THREE.CylinderGeometry(t.radius, t.radius * 0.8, 70, 20, 1, true);
      const mat = new THREE.MeshBasicMaterial({
        color: 0xfff2a8,
        transparent: true,
        opacity: 0.1,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const cyl = new THREE.Mesh(geo, mat);
      cyl.position.set(t.x, 38, t.z);
      this.scene.add(cyl);

      const n = 22;
      const pos = new Float32Array(n * 3);
      const baseY: number[] = [];
      for (let i = 0; i < n; i++) {
        const a = Math.random() * Math.PI * 2;
        const r = Math.random() * t.radius * 0.8;
        pos[i * 3] = t.x + Math.cos(a) * r;
        pos[i * 3 + 1] = 6 + Math.random() * 64;
        pos[i * 3 + 2] = t.z + Math.sin(a) * r;
        baseY.push(pos[i * 3 + 1]);
      }
      const pgeo = new THREE.BufferGeometry();
      pgeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      const points = new THREE.Points(
        pgeo,
        new THREE.PointsMaterial({ color: 0xfff7c0, size: 1.1, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false }),
      );
      this.scene.add(points);
      this.thermals.push({ cylinder: cyl, points, baseY });
    }
  }

  update(dt: number, elapsed: number, wind: WindState, camPos?: THREE.Vector3): void {
    // Clouds are part of the living background (Toni: "langit cerah ada awan
    // yang bergerak"): they drift visibly with the wind across the clear
    // sky, bob gently, and breathe — slowly changing shape, never static,
    // never darkening the scene.
    for (const c of this.clouds) {
      c.mesh.position.x += (wind.wx * 0.6 * c.speed + 1.2) * dt;
      c.mesh.position.z += wind.wz * 0.6 * c.speed * dt;
      c.mesh.position.y = c.baseY + Math.sin(elapsed * 0.25 + c.phase) * 1.2;
      const breathe = 1 + 0.035 * Math.sin(elapsed * 0.18 + c.phase * 1.7);
      c.mesh.scale.setScalar(breathe);
      // A cloud that drifts onto the camera used to wash the whole screen
      // pale green and hide the kite for seconds (Toni, 7 Dec 2026): fade
      // it out as the camera closes in — invisible within 20 m of its
      // centre, full opacity past 35 m.
      if (camPos) {
        const d = c.mesh.position.distanceTo(camPos);
        c.mat.opacity = THREE.MathUtils.clamp((d - 20) / 15, 0, 1);
      }
      if (c.mesh.position.x > 210) c.mesh.position.x = -210;
      if (c.mesh.position.x < -210) c.mesh.position.x = 210;
      if (c.mesh.position.z > 170) c.mesh.position.z = -170;
      if (c.mesh.position.z < -170) c.mesh.position.z = 170;
    }
    for (const b of this.birds) {
      b.angle += b.angularSpeed * dt;
      const x = b.cx + Math.cos(b.angle) * b.radius;
      const z = b.cz + Math.sin(b.angle) * b.radius;
      b.group.position.set(x, b.cy + Math.sin(elapsed * 0.7 + b.phase) * 2, z);
      b.group.rotation.y = -b.angle - (b.angularSpeed > 0 ? 0 : Math.PI);
      const flap = Math.sin(elapsed * 7 + b.phase) * 0.65;
      b.wingL.rotation.z = flap;
      b.wingR.rotation.z = -flap;
    }
    for (let i = 0; i < this.thermals.length; i++) {
      const fx = this.thermals[i];
      fx.cylinder.material.opacity = 0.08 + 0.05 * (0.5 + 0.5 * Math.sin(elapsed * 1.4 + i * 2.1));
      const attr = fx.points.geometry.getAttribute('position') as THREE.BufferAttribute;
      for (let j = 0; j < fx.baseY.length; j++) {
        let y = attr.getY(j) + dt * 3.2;
        if (y > 70) y = 6;
        attr.setY(j, y);
      }
      attr.needsUpdate = true;
    }
  }
}
