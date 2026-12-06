// Procedural audio via Tone.js (free, synthesized in code — never a paid
// service). Wind bed + dive whistle follow the kite; snap on every cut,
// fray rasp, countdown beeps, round/match jingles, UI clicks.
// All calls are no-ops until unlock() runs from a user gesture.

import * as Tone from 'tone';

export class KiteAudio {
  private ready = false;
  private muted = false;
  private windNoise: Tone.Noise | null = null;
  private windFilter: Tone.Filter | null = null;
  private windGain: Tone.Gain | null = null;
  private whistle: Tone.Oscillator | null = null;
  private whistleGain: Tone.Gain | null = null;

  async unlock(): Promise<void> {
    if (this.ready) return;
    try {
      await Tone.start();
      this.windNoise = new Tone.Noise('pink');
      this.windFilter = new Tone.Filter(420, 'lowpass');
      this.windGain = new Tone.Gain(0);
      this.windNoise.connect(this.windFilter);
      this.windFilter.connect(this.windGain);
      this.windGain.toDestination();
      this.windNoise.start();

      this.whistle = new Tone.Oscillator(620, 'sine');
      this.whistleGain = new Tone.Gain(0);
      this.whistle.connect(this.whistleGain);
      this.whistleGain.toDestination();
      this.whistle.start();

      this.ready = true;
    } catch {
      // Audio must never break the game.
      this.ready = false;
    }
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    try {
      Tone.Destination.mute = muted;
    } catch {
      /* ignore */
    }
  }

  isMuted(): boolean {
    return this.muted;
  }

  /** Continuous wind bed: louder + brighter with speed and gusts. */
  setWind(speedNorm: number, gust: number): void {
    if (!this.ready || !this.windGain || !this.windFilter) return;
    try {
      const target = 0.015 + 0.11 * speedNorm + 0.05 * gust;
      this.windGain.gain.rampTo(target, 0.25);
      this.windFilter.frequency.rampTo(320 + 1100 * speedNorm + 500 * gust, 0.3);
    } catch {
      /* ignore */
    }
  }

  /** Dive whistle: pitch and volume rise with dive speed. */
  setWhistle(diving: boolean, speedNorm: number): void {
    if (!this.ready || !this.whistle || !this.whistleGain) return;
    try {
      this.whistle.frequency.rampTo(520 + 950 * speedNorm, 0.12);
      this.whistleGain.gain.rampTo(diving ? 0.028 + 0.05 * speedNorm : 0, 0.15);
    } catch {
      /* ignore */
    }
  }

  private blip(freq: number, dur: number, type: 'sine' | 'triangle' | 'sawtooth' | 'square' = 'triangle', vol = -14): void {
    if (!this.ready) return;
    try {
      const s = new Tone.Synth({ oscillator: { type }, envelope: { attack: 0.005, decay: dur, sustain: 0, release: 0.05 }, volume: vol });
      s.toDestination();
      s.triggerAttackRelease(freq, dur);
      setTimeout(() => s.dispose(), dur * 1000 + 300);
    } catch {
      /* ignore */
    }
  }

  click(): void {
    this.blip(660, 0.07, 'triangle', -16);
  }

  beep(final: boolean): void {
    this.blip(final ? 1320 : 880, 0.12, 'sine', -12);
  }

  snap(): void {
    if (!this.ready) return;
    try {
      const noise = new Tone.NoiseSynth({
        noise: { type: 'white' },
        envelope: { attack: 0.001, decay: 0.16, sustain: 0 },
        volume: -6,
      });
      noise.toDestination();
      noise.triggerAttackRelease(0.18);
      const thump = new Tone.MembraneSynth({ octaves: 6, envelope: { attack: 0.001, decay: 0.3, sustain: 0 }, volume: -10 });
      thump.toDestination();
      thump.triggerAttackRelease('C2', 0.25);
      setTimeout(() => {
        noise.dispose();
        thump.dispose();
      }, 600);
    } catch {
      /* ignore */
    }
  }

  fray(): void {
    if (!this.ready) return;
    try {
      const noise = new Tone.NoiseSynth({
        noise: { type: 'pink' },
        envelope: { attack: 0.001, decay: 0.09, sustain: 0 },
        volume: -16,
      });
      noise.toDestination();
      noise.triggerAttackRelease(0.1);
      setTimeout(() => noise.dispose(), 300);
    } catch {
      /* ignore */
    }
  }

  jingle(win: boolean): void {
    if (!this.ready) return;
    try {
      const poly = new Tone.PolySynth(Tone.Synth, {
        oscillator: { type: 'triangle' },
        envelope: { attack: 0.01, decay: 0.25, sustain: 0.1, release: 0.4 },
        volume: -12,
      });
      poly.toDestination();
      const notes = win ? ['C5', 'E5', 'G5', 'C6'] : ['A4', 'F4', 'D4'];
      notes.forEach((n, i) => {
        setTimeout(() => poly.triggerAttackRelease(n, 0.35), i * 110);
      });
      setTimeout(() => poly.dispose(), notes.length * 110 + 800);
    } catch {
      /* ignore */
    }
  }
}
