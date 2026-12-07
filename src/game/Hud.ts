// DOM HUD + overlays for Kite Cutters. The 3D scene is Three.js; all text,
// buttons, banners and upgrade cards live here (readable, genre-specific,
// no stat-card dashboard).

import { PATTERNS, UPGRADE_DEFS, isPatternUnlocked, type MatchState, type UpgradeDef } from '../sim/match.ts';

export interface HudSnapshot {
  round: number;
  score: number;
  cuts: number;
  roundTime: number;
  winsPlayer: number;
  winsBots: number;
  windSpeed: number;
  windDir: number;
  gusting: boolean;
  stringHealth: number;
  playerAlive: boolean;
  diving: boolean;
  speedNorm: number;
}

function el<T extends HTMLElement>(id: string): T {
  const e = document.getElementById(id);
  if (!e) throw new Error(`missing element #${id}`);
  return e as T;
}

function fmtTime(s: number): string {
  const m = Math.floor(s / 60);
  const sec = Math.floor(s % 60);
  return `${m}:${String(sec).padStart(2, '0')}`;
}

function windArrow(dir: number): string {
  const arrows = ['→', '↘', '↓', '↙', '←', '↖', '↑', '↗'];
  const idx = Math.round(((dir % (Math.PI * 2)) + Math.PI * 2) / (Math.PI / 4)) % 8;
  return arrows[idx];
}

export class Hud {
  private hudEl = el('hud');
  private menuEl = el('menu-overlay');
  private resultsEl = el('results-overlay');
  private upgradeEl = el('upgrade-overlay');
  private pauseEl = el('pause-overlay');
  private bannerEl = el('banner');
  private countdownEl = el('countdown');
  private floatLayer = el('float-layer');
  private bannerTimer: ReturnType<typeof setTimeout> | null = null;

  showOverlay(name: 'menu' | 'results' | 'upgrade' | 'pause' | null): void {
    this.menuEl.classList.toggle('hidden', name !== 'menu');
    this.resultsEl.classList.toggle('hidden', name !== 'results');
    this.upgradeEl.classList.toggle('hidden', name !== 'upgrade');
    this.pauseEl.classList.toggle('hidden', name !== 'pause');
    this.hudEl.classList.toggle('hidden', name === 'menu' || name === 'results');
  }

  update(s: HudSnapshot): void {
    el('round-value').textContent = `${s.round} / 5`;
    el('score-value').textContent = String(s.score);
    el('cuts-value').textContent = String(s.cuts);
    el('time-value').textContent = fmtTime(s.roundTime);
    el('wins-value').textContent = `🪁 ${s.winsPlayer} — ${s.winsBots} 🤖`;
    el('wind-value').textContent = `${windArrow(s.windDir)} ${s.windSpeed.toFixed(0)} m/s`;
    const fill = el('string-fill');
    fill.style.width = `${Math.max(0, Math.min(100, s.stringHealth))}%`;
    fill.style.background =
      s.stringHealth > 50
        ? 'linear-gradient(90deg, #2ec27e, #ffd166)'
        : s.stringHealth > 25
          ? 'linear-gradient(90deg, #ffd166, #ff8a70)'
          : '#ff6b5e';
    el('gust-warning').classList.toggle('hidden', !s.gusting);
    el('status-line').textContent = !s.playerAlive
      ? '✂️ Your string was cut!'
      : s.diving
        ? 'Diving! Slice through a rival string!'
        : 'Steer with the mouse — hold to dive, release to climb';
  }

  banner(text: string, ms = 1800): void {
    this.bannerEl.textContent = text;
    this.bannerEl.classList.remove('hidden');
    if (this.bannerTimer) clearTimeout(this.bannerTimer);
    this.bannerTimer = setTimeout(() => this.bannerEl.classList.add('hidden'), ms);
  }

  hideBanner(): void {
    this.bannerEl.classList.add('hidden');
    if (this.bannerTimer) clearTimeout(this.bannerTimer);
  }

  countdown(n: number): void {
    this.countdownEl.textContent = n > 0 ? String(n) : 'GO!';
    this.countdownEl.classList.remove('hidden');
  }

  hideCountdown(): void {
    this.countdownEl.classList.add('hidden');
  }

  floatText(text: string, xPct: number, yPct: number): void {
    const d = document.createElement('div');
    d.className = 'float-text';
    d.textContent = text;
    d.style.left = `${xPct}%`;
    d.style.top = `${yPct}%`;
    this.floatLayer.appendChild(d);
    setTimeout(() => d.remove(), 1500);
  }

  buildPatternPicker(
    totalCuts: number,
    selectedId: string,
    onPick: (id: string) => void,
  ): void {
    const wrap = el('pattern-picker');
    wrap.innerHTML = '<div class="picker-label">Choose your kite</div>';
    const row = document.createElement('div');
    row.className = 'pattern-row';
    for (const p of PATTERNS) {
      const unlocked = isPatternUnlocked(p.id, totalCuts);
      const selected = p.id === selectedId;
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `pattern-btn${selected ? ' selected' : ''}${unlocked ? '' : ' locked'}`;
      // Two-tone diamond swatch so the player sees the kite's colours
      // before picking — no more choosing blind.
      const sub = selected
        ? '✓ Selected'
        : unlocked
          ? 'Tap to fly this kite'
          : `🔒 Unlock at ${p.unlockCuts} cuts`;
      b.innerHTML =
        `<span class="pattern-swatch" style="background: linear-gradient(135deg, ${p.colors[0]} 50%, ${p.colors[1]} 50%)" aria-hidden="true"></span>` +
        `<span class="pattern-name">${p.name}</span>` +
        `<span class="pattern-sub">${sub}</span>`;
      b.disabled = !unlocked;
      b.setAttribute('aria-pressed', String(selected));
      b.addEventListener('click', () => onPick(p.id));
      row.appendChild(b);
    }
    wrap.appendChild(row);
  }

  showUpgrade(offered: UpgradeDef[], levels: Record<string, number>, onPick: (id: string) => void): void {
    const body = el('upgrade-body');
    body.innerHTML = '<h2>🪁 Round complete — pick an upgrade!</h2><p class="results-sub">Choose one. It lasts for the rest of the match.</p>';
    const grid = document.createElement('div');
    grid.className = 'upgrade-grid';
    offered.forEach((def, i) => {
      const card = document.createElement('div');
      card.className = 'upgrade-card';
      card.setAttribute('role', 'button');
      card.tabIndex = 0;
      const lvl = levels[def.id] ?? 0;
      card.innerHTML =
        `<div class="up-icon">${def.icon}</div><h3>${def.name}</h3><p>${def.desc}</p>` +
        `<span class="up-level">${lvl > 0 ? `Owned Lv ${lvl} → Lv ${lvl + 1}` : 'New!'}</span><br /><kbd>${i + 1}</kbd>`;
      const pick = () => onPick(def.id);
      card.addEventListener('click', pick);
      card.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') pick();
      });
      grid.appendChild(card);
    });
    body.appendChild(grid);
    this.showOverlay('upgrade');
  }

  showResults(s: MatchState, totalCuts: number, newlyUnlocked: string[], onRematch: () => void, onMenu: () => void): void {
    const playerWon = s.matchWinnerId === 0;
    const body = el('results-body');
    const unlockLine =
      newlyUnlocked.length > 0
        ? `<p class="results-sub">🎉 New kite unlocked: <strong>${newlyUnlocked.join(', ')}</strong> — pick it on the menu!</p>`
        : '';
    body.innerHTML = `
      <p class="kicker">${playerWon ? '🏆 Match won!' : '💨 Match lost'}</p>
      <h2>${playerWon ? 'SKY CHAMPION!' : 'CUT DOWN!'}</h2>
      <p class="results-sub">${playerWon ? 'You sliced the sky and took the match.' : 'The bots take this one — rematch and cut them back.'}</p>
      <div class="big-score">${s.score} pts</div>
      <div class="stat-row">
        <div>Round wins<b>${s.wins[0]} — ${Math.max(...s.wins.slice(1))}</b></div>
        <div>Your cuts<b>${s.cuts}</b></div>
        <div>Total cuts<b>${totalCuts}</b></div>
      </div>
      ${unlockLine}
      <div class="results-actions">
        <button id="btn-rematch" type="button">↻ REMATCH</button>
        <button id="btn-results-menu" type="button">MAIN MENU</button>
      </div>`;
    this.showOverlay('results');
    el('btn-rematch').addEventListener('click', onRematch);
    el('btn-results-menu').addEventListener('click', onMenu);
  }

  bindMenu(onStart: () => void): void {
    el('btn-start').addEventListener('click', onStart);
  }

  bindPause(onResume: () => void, onRestart: () => void, onMenu: () => void): void {
    el('btn-resume').addEventListener('click', onResume);
    el('btn-restart').addEventListener('click', onRestart);
    el('btn-menu').addEventListener('click', onMenu);
  }

  bindMute(onToggle: () => void): void {
    el('btn-mute').addEventListener('click', onToggle);
  }

  setMuted(muted: boolean): void {
    el('btn-mute').textContent = muted ? '🔇' : '🔊';
  }
}

export { UPGRADE_DEFS };
