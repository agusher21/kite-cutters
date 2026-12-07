// Game orchestrator: fixed-step sim loop (render decoupled), input,
// chase camera, slow-mo cuts, event -> audio/VFX/HUD wiring, overlays,
// unlock persistence, and the __kiteDebug test hook.
//
// Headless SwiftShader runs rAF at ~0.5fps, so the loop uses a fixed-step
// accumulator with a debug timeScale (up to 20x): each rendered frame can
// advance many 1/60s sim steps, and every test POLLS for game state.

import * as THREE from 'three';
import {
  createMatch,
  startMatch,
  toMenu,
  chooseUpgrade,
  stepMatch,
  debugCut,
  PATTERNS,
  STEP,
  type MatchState,
  type Phase,
} from '../sim/match.ts';
import type { UpgradeId } from '../sim/kite.ts';
import { World } from './World.ts';
import { KiteView } from './Kites.ts';
import { BurstPool } from './Particles.ts';
import { KiteAudio } from './Audio.ts';
import { Hud } from './Hud.ts';

const LS_CUTS = 'kite-cutters-total-cuts';
const LS_PATTERN = 'kite-cutters-pattern';

export class Game {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private world: World;
  private kiteViews: KiteView[] = [];
  private bursts: BurstPool;
  private audio = new KiteAudio();
  private hud = new Hud();
  private match: MatchState;
  private clock = new THREE.Clock();
  private frame = 0;
  private elapsed = 0;
  private acc = 0;
  private timeScale = 1;
  private slowmoT = 0;
  private shakeT = 0;
  private paused = false;
  private lastPhase: Phase = 'menu';
  private lastCountdown = -1;
  private hudTimer = 0;
  private steer = 0;
  private steerTarget = 0;
  private diving = false;
  private spaceDiving = false;
  private mouseDiving = false;
  private keys = new Set<string>();
  private menuAngle = 0;
  private totalCuts = 0;
  private pattern = 'rainbow';
  private lookTarget = new THREE.Vector3();
  private desiredCam = new THREE.Vector3();
  private resultsShownFor: number | null = null;
  /** Stable ids for the kite string buffers, for the perf regression test:
   *  a new id is minted the first time a buffer object is seen, so the
   *  test can tell whether the buffer identity churns across frames. */
  private stringBufIds = new Map<object, number>();
  private stringBufCounter = 0;

  constructor(private canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.06;
    this.camera = new THREE.PerspectiveCamera(60, 1, 0.1, 1000);
    this.camera.position.set(0, 52, 95);

    this.world = new World(this.scene);
    this.bursts = new BurstPool(this.scene);

    this.totalCuts = Number(localStorage.getItem(LS_CUTS) ?? 0) || 0;
    this.pattern = localStorage.getItem(LS_PATTERN) ?? 'rainbow';
    if (!PATTERNS.some((p) => p.id === this.pattern)) this.pattern = 'rainbow';

    this.match = createMatch((Math.random() * 1e9) | 0, this.pattern);
    this.world.buildThermals(this.match.wind.thermals);
    this.rebuildKiteViews();

    this.bindInput();
    this.hud.bindMenu(() => void this.startGame());
    this.hud.bindPause(
      () => this.togglePause(),
      () => this.startGame(),
      () => this.showMenu(),
    );
    this.hud.bindMute(() => this.toggleMute());
    this.hud.buildPatternPicker(this.totalCuts, this.pattern, (id) => this.pickPattern(id));
    this.hud.showOverlay('menu');

    this.resize();
    window.addEventListener('resize', () => this.resize());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && (this.match.phase === 'round' || this.match.phase === 'countdown') && !this.paused) {
        this.togglePause();
      }
    });

    this.installDebugHook();
    this.clock.start();
    this.renderer.setAnimationLoop(() => this.tick());
  }

  // ------------------------------------------------------------------ setup

  private rebuildKiteViews(): void {
    for (const v of this.kiteViews) {
      this.scene.remove(v.group);
      this.scene.remove(v.stringLine);
      this.scene.remove(v.flyer);
      v.dispose();
    }
    this.kiteViews = this.match.kites.map((k) => {
      const view = new KiteView(k);
      view.setSize(this.canvas.clientWidth, this.canvas.clientHeight);
      this.scene.add(view.group);
      this.scene.add(view.stringLine);
      this.scene.add(view.flyer);
      return view;
    });
  }

  private resize(): void {
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    for (const v of this.kiteViews) v.setSize(w, h);
  }

  private bindInput(): void {
    const unlock = () => void this.audio.unlock();
    window.addEventListener('pointerdown', unlock, { once: true });
    window.addEventListener('keydown', unlock, { once: true });

    this.canvas.addEventListener('pointermove', (e) => {
      this.steerTarget = THREE.MathUtils.clamp((e.clientX / window.innerWidth) * 2 - 1, -1, 1);
    });
    this.canvas.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.mouseDiving = true;
      this.updateDive();
    });
    window.addEventListener('pointerup', () => {
      this.mouseDiving = false;
      this.updateDive();
    });
    window.addEventListener('keydown', (e) => {
      if (e.code === 'Space') {
        e.preventDefault();
        this.spaceDiving = true;
        this.updateDive();
      }
      this.keys.add(e.code);
      if (e.code === 'Enter') {
        void this.audio.unlock();
        if (this.match.phase === 'menu') void this.startGame();
        else if (this.match.phase === 'matchEnd') void this.startGame();
      }
      if (e.code === 'KeyR' && ['round', 'countdown', 'matchEnd', 'roundEnd'].includes(this.match.phase)) {
        void this.startGame();
      }
      if (e.code === 'KeyP' && ['round', 'countdown'].includes(this.match.phase)) this.togglePause();
      if (e.code === 'KeyM') this.toggleMute();
      if (this.match.phase === 'upgrade') {
        const idx = ['Digit1', 'Digit2', 'Digit3'].indexOf(e.code);
        if (idx >= 0 && idx < this.match.offered.length) {
          this.pickUpgrade(this.match.offered[idx].id);
        }
      }
    });
    window.addEventListener('keyup', (e) => {
      if (e.code === 'Space') {
        this.spaceDiving = false;
        this.updateDive();
      }
      this.keys.delete(e.code);
    });
  }

  private updateDive(): void {
    this.diving = this.mouseDiving || this.spaceDiving;
  }

  private toggleMute(): void {
    const muted = !this.audio.isMuted();
    this.audio.setMuted(muted);
    this.hud.setMuted(muted);
  }

  private togglePause(): void {
    this.paused = !this.paused;
    if (this.paused) {
      this.hud.showOverlay('pause');
      this.audio.setWind(0, 0);
      this.audio.setWhistle(false, 0);
    } else {
      this.hud.showOverlay(null);
      this.clock.getDelta();
    }
  }

  // ------------------------------------------------------------------ flow

  private async startGame(): Promise<void> {
    await this.audio.unlock();
    this.audio.click();
    startMatch(this.match);
    this.paused = false;
    this.resultsShownFor = null;
    this.hud.showOverlay(null);
    this.hud.hideBanner();
  }

  private showMenu(): void {
    toMenu(this.match);
    this.paused = false;
    this.resultsShownFor = null;
    this.hud.buildPatternPicker(this.totalCuts, this.pattern, (id) => this.pickPattern(id));
    this.hud.showOverlay('menu');
  }

  private pickPattern(id: string): void {
    this.pattern = id;
    localStorage.setItem(LS_PATTERN, id);
    const def = PATTERNS.find((p) => p.id === id);
    if (def) {
      this.match.playerPattern = id;
      this.match.kites[0].colors = def.colors;
      this.match.kites[0].pattern = id;
      this.rebuildKiteViews();
    }
    this.audio.click();
    this.hud.buildPatternPicker(this.totalCuts, this.pattern, (next) => this.pickPattern(next));
  }

  private pickUpgrade(id: string): void {
    if (chooseUpgrade(this.match, id as UpgradeId)) {
      this.audio.click();
      this.hud.showOverlay(null);
    }
  }

  private handlePhaseChange(phase: Phase): void {
    if (phase === 'countdown') {
      this.hud.showOverlay(null);
      this.lastCountdown = -1;
    } else if (phase === 'round') {
      this.hud.hideCountdown();
      this.hud.showOverlay(null);
    } else if (phase === 'roundEnd') {
      const winner = this.match.kites[this.match.roundWinnerId ?? 0];
      this.hud.banner(this.match.roundWinnerId === 0 ? '🎉 ROUND WON!' : `✂️ ${winner.name} takes the round`, 2400);
    } else if (phase === 'upgrade') {
      const player = this.match.kites[0];
      const levels: Record<string, number> = {
        razor: player.upgrades.razor,
        shield: player.upgrades.shield,
        tail: player.upgrades.tail,
        thermal: player.upgrades.thermal,
      };
      this.hud.showUpgrade(this.match.offered, levels, (id) => this.pickUpgrade(id));
    } else if (phase === 'matchEnd') {
      this.finishMatch();
    }
  }

  private finishMatch(): void {
    if (this.resultsShownFor === this.match.score) return;
    this.resultsShownFor = this.match.score;
    const before = this.totalCuts;
    this.totalCuts += this.match.cuts;
    localStorage.setItem(LS_CUTS, String(this.totalCuts));
    const newlyUnlocked = PATTERNS.filter(
      (p) => p.unlockCuts > before && p.unlockCuts <= this.totalCuts,
    ).map((p) => p.name);
    this.hud.showResults(
      this.match,
      this.totalCuts,
      newlyUnlocked,
      () => void this.startGame(),
      () => this.showMenu(),
    );
  }

  // ------------------------------------------------------------------ loop

  private playerInput(): { steer: number; dive: boolean } {
    // Arrow keys / A-D override the mouse steer while held.
    let target = this.steerTarget;
    if (this.keys.has('ArrowLeft') || this.keys.has('KeyA')) target = -1;
    if (this.keys.has('ArrowRight') || this.keys.has('KeyD')) target = 1;
    return { steer: target, dive: this.diving };
  }

  private tick(): void {
    const dtReal = Math.min(this.clock.getDelta(), 0.5);
    this.elapsed += dtReal;
    this.frame += 1;

    // Smooth the mouse steer toward its target.
    this.steer += (this.playerInput().steer - this.steer) * Math.min(1, dtReal * 10);

    // Slow-mo: 0.3x sim speed for ~1.1s of real time after a cut.
    if (this.slowmoT > 0) this.slowmoT -= dtReal;
    const slowmo = this.slowmoT > 0 ? 0.3 : 1;

    if (!this.paused) {
      this.acc += dtReal * this.timeScale * slowmo;
      let steps = 0;
      while (this.acc >= STEP && steps < 600) {
        const input = { steer: this.steer, dive: this.diving };
        stepMatch(this.match, input, STEP);
        this.acc -= STEP;
        steps++;
        if (this.match.phase !== this.lastPhase) {
          this.handlePhaseChange(this.match.phase);
          this.lastPhase = this.match.phase;
        }
      }
      if (steps >= 600) this.acc = 0; // drop backlog, never spiral
      this.drainEvents();
    }

    // Countdown numerals (sampled every frame — cheap DOM write only on change).
    if (this.match.phase === 'countdown') {
      const n = Math.ceil(this.match.phaseT);
      if (n !== this.lastCountdown) {
        this.lastCountdown = n;
        this.hud.countdown(n);
        this.audio.beep(n <= 0);
      }
    }

    // Visuals follow sim state (render decoupled from fixed steps).
    this.world.update(dtReal, this.elapsed, this.match.wind);
    for (let i = 0; i < this.match.kites.length; i++) {
      this.kiteViews[i].update(this.match.kites[i], this.elapsed);
    }
    this.bursts.update(dtReal);
    this.updateCamera(dtReal);
    this.updateAudio();

    // HUD text at ~8Hz.
    this.hudTimer += dtReal;
    if (this.hudTimer > 0.12) {
      this.hudTimer = 0;
      const p = this.match.kites[0];
      this.hud.update({
        round: this.match.round,
        score: this.match.score,
        cuts: this.match.cuts,
        roundTime: this.match.roundTime,
        winsPlayer: this.match.wins[0],
        winsBots: Math.max(...this.match.wins.slice(1)),
        windSpeed: this.match.wind.speed,
        windDir: Math.atan2(this.match.wind.wz, this.match.wind.wx),
        gusting: this.match.wind.gusting,
        stringHealth: p.stringHealth,
        playerAlive: p.alive,
        diving: p.diving,
        speedNorm: p.speed / 26,
      });
    }

    this.renderer.render(this.scene, this.camera);
    const info = this.renderer.info;
    window.__THREE_GAME_DIAGNOSTICS__ = {
      frame: this.frame,
      calls: info.render.calls,
      triangles: info.render.triangles,
    };
  }

  private drainEvents(): void {
    const events = this.match.events.splice(0);
    for (const ev of events) {
      if (ev.type === 'cut' && ev.at) {
        this.audio.snap();
        const victim = this.match.kites[ev.victimId ?? 0];
        this.bursts.burst(ev.at.x, ev.at.y, ev.at.z, victim?.colors[0] ?? '#ff6b5e', 46, 9);
        this.bursts.burst(ev.at.x, ev.at.y, ev.at.z, '#ffffff', 20, 6);
        this.slowmoT = 1.1;
        this.shakeT = 0.5;
        if (ev.attackerId === 0) {
          const v = this.projectToScreen(ev.at.x, ev.at.y, ev.at.z);
          this.hud.floatText('✂️ CUT! +100', v.x * 100, v.y * 100);
        }
      } else if (ev.type === 'fray' && ev.at) {
        this.audio.fray();
        this.bursts.burst(ev.at.x, ev.at.y, ev.at.z, '#ffd166', 10, 4);
      } else if (ev.type === 'roundWin') {
        this.audio.jingle(ev.winnerId === 0);
      } else if (ev.type === 'matchWin') {
        this.audio.jingle(ev.winnerId === 0);
      }
    }
  }

  private projectToScreen(x: number, y: number, z: number): { x: number; y: number } {
    const v = new THREE.Vector3(x, y, z).project(this.camera);
    return { x: (v.x + 1) / 2, y: (1 - v.y) / 2 };
  }

  private updateCamera(dtReal: number): void {
    const phase = this.match.phase;
    if (phase === 'menu') {
      this.menuAngle += dtReal * 0.05;
      this.camera.position.set(Math.cos(this.menuAngle) * 95, 54, Math.sin(this.menuAngle) * 95);
      this.lookTarget.set(0, 48, 0);
      this.camera.lookAt(this.lookTarget);
      return;
    }
    if (phase === 'roundEnd' || phase === 'matchEnd' || phase === 'upgrade') {
      const winner = this.match.kites[this.match.roundWinnerId ?? 0] ?? this.match.kites[0];
      const a = this.elapsed * 0.25;
      this.desiredCam.set(winner.pos.x + Math.cos(a) * 26, winner.pos.y + 9, winner.pos.z + Math.sin(a) * 26);
      this.camera.position.lerp(this.desiredCam, 1 - Math.exp(-dtReal * 2.5));
      this.lookTarget.set(winner.pos.x, winner.pos.y, winner.pos.z);
      this.camera.lookAt(this.lookTarget);
      return;
    }
    // Chase cam behind the player kite.
    const p = this.match.kites[0];
    const fx = Math.cos(p.heading);
    const fz = Math.sin(p.heading);
    this.desiredCam.set(p.pos.x - fx * 13.5, p.pos.y + 3.4, p.pos.z - fz * 13.5);
    this.camera.position.lerp(this.desiredCam, 1 - Math.exp(-dtReal * 3.5));
    if (this.shakeT > 0) {
      this.shakeT -= dtReal;
      this.camera.position.x += (Math.random() - 0.5) * this.shakeT * 1.4;
      this.camera.position.y += (Math.random() - 0.5) * this.shakeT * 1.4;
    }
    this.lookTarget.set(p.pos.x + fx * 10, p.pos.y + 1.2, p.pos.z + fz * 10);
    this.camera.lookAt(this.lookTarget);
  }

  private updateAudio(): void {
    const p = this.match.kites[0];
    if (this.paused) {
      this.audio.setWind(0, 0);
      this.audio.setWhistle(false, 0);
      return;
    }
    const inRound = this.match.phase === 'round' || this.match.phase === 'countdown';
    if (!inRound) {
      // Menu / roundEnd / upgrade / matchEnd: the sky still has wind.
      // Drive the bed from the ambient wind speed (1.8–9 m/s) so the
      // backsound never goes silent outside a round (Toni, 7 Dec 2026).
      const ambient = THREE.MathUtils.clamp(this.match.wind.speed / 9, 0.25, 1);
      this.audio.setWind(ambient, this.match.wind.gusting ? 1 : this.match.wind.gust);
      this.audio.setWhistle(false, 0);
      return;
    }
    this.audio.setWind(p.speed / 26, this.match.wind.gusting ? 1 : this.match.wind.gust);
    this.audio.setWhistle(p.diving, p.speed / 26);
  }

  // ------------------------------------------------------------------ debug

  private installDebugHook(): void {
    window.__kiteDebug = {
      state: () => {
        const p = this.match.kites[0];
        const info = this.renderer.info;
        return {
          phase: this.match.phase,
          round: this.match.round,
          wins: { player: this.match.wins[0], bots: this.match.wins.slice(1) },
          score: this.match.score,
          cuts: this.match.cuts,
          roundTime: this.match.roundTime,
          gusting: this.match.wind.gusting,
          windSpeed: this.match.wind.speed,
          player: {
            x: p.pos.x,
            y: p.pos.y,
            z: p.pos.z,
            heading: p.heading,
            speed: p.speed,
            bank: p.bank,
            diving: p.diving,
            alive: p.alive,
            stringHealth: p.stringHealth,
            cuts: p.cuts,
          },
          kites: this.match.kites.map((k) => ({
            name: k.name,
            alive: k.alive,
            colors: [...k.colors],
            x: k.pos.x,
            y: k.pos.y,
            z: k.pos.z,
            speed: k.speed,
          })),
          calls: info.render.calls,
          triangles: info.render.triangles,
          frame: this.frame,
        };
      },
      start: () => void this.startGame(),
      autopilot: (on: boolean) => {
        this.match.autopilot = on;
      },
      // Test-only: steering spec god-mode — the round cannot end mid-assertion.
      invulnerable: (on: boolean) => {
        this.match.invulnerablePlayer = on;
      },
      // Test-only: visual spec — no natural cuts, so all 4 kites stay up
      // for the screenshots. forceCut (debugCut) still works.
      noCuts: (on: boolean) => {
        this.match.cutsDisabled = on;
      },
      setTimeScale: (n: number) => {
        this.timeScale = Math.max(1, Math.min(20, Math.floor(n)));
      },
      forceCut: () => {
        const p = this.match.kites[0];
        let best: { id: number; d: number } | null = null;
        for (const k of this.match.kites) {
          if (k.isPlayer || !k.alive) continue;
          const d = Math.hypot(k.pos.x - p.pos.x, k.pos.y - p.pos.y, k.pos.z - p.pos.z);
          if (!best || d < best.d) best = { id: k.id, d };
        }
        if (!best) return { cut: false, victim: null };
        const ok = debugCut(this.match, best.id, 0);
        const victim = this.match.kites[best.id];
        return { cut: ok, victim: ok ? victim.name : null };
      },
      endMatch: (playerWon: boolean) => {
        if (this.match.phase === 'menu') return;
        this.match.wins = playerWon ? [3, 0, 0, 0] : [0, 3, 0, 0];
        this.match.matchWinnerId = playerWon ? 0 : 1;
        this.match.phase = 'matchEnd';
        this.match.phaseT = 0;
        this.lastPhase = 'matchEnd';
        this.handlePhaseChange('matchEnd');
      },
      skipToUpgrade: () => {
        if (this.match.phase !== 'round') return;
        for (const k of this.match.kites) {
          if (!k.isPlayer && k.alive) debugCut(this.match, k.id, 0);
        }
      },
      seed: (n: number) => {
        this.match = createMatch(n, this.pattern);
        this.world.clearThermals();
        this.world.buildThermals(this.match.wind.thermals);
        this.rebuildKiteViews();
        this.lastPhase = 'menu';
        this.hud.buildPatternPicker(this.totalCuts, this.pattern, (id) => this.pickPattern(id));
        this.hud.showOverlay('menu');
      },
      // Test-only: distinctness spec — the four string colours, whether
      // the player kite carries the YOU marker, and the audio state.
      stringColors: () => {
        return this.kiteViews.map((v, i) => ({ name: this.match.kites[i].name, color: v.stringColorHex }));
      },
      hasPlayerMarker: () => this.kiteViews[0]?.hasYouMarker ?? false,
      audioState: () => ({
        ready: this.audio.isReady(),
        birds: this.audio.birdsActive(),
        muted: this.audio.isMuted(),
      }),
      // Test-only: perf regression — stable ids for the four string
      // buffers. On the old code (setPositions per frame) these change on
      // every frame; on the fixed code they never change.
      stringBufferIds: () => {
        return this.kiteViews.map((v) => {
          const buf = v.stringBuffer;
          let id = this.stringBufIds.get(buf);
          if (id === undefined) {
            id = ++this.stringBufCounter;
            this.stringBufIds.set(buf, id);
          }
          return id;
        });
      },
    };
  }
}
