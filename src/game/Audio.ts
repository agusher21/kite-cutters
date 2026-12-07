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
  /** Bird-chirp scheduler: true once the loop is armed (unlock). */
  private birdsOn = false;
  /** Chirps actually fired (test probe counts them). */
  private chirpCount = 0;
  /** Tap analyser for the audio probe (created lazily). */
  private probeAnalyser: AnalyserNode | null = null;

  isReady(): boolean {
    return this.ready;
  }

  birdsActive(): boolean {
    return this.birdsOn;
  }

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
      this.startBirds();
    } catch {
      // Audio must never break the game.
      this.ready = false;
    }
  }

  /** Ambient bird chirps (Toni, 7 Dec 2026: backsound angin + burung).
   * Fully procedural: a short sine phrase of 2–4 notes, random pitch
   * (2.6–4.4 kHz), random pan, quiet (-24 dB, well below the SFX), every
   * 2.5–8 s. No audio files, no paid APIs. Runs in menu and rounds alike
   * once audio is unlocked; the mute button silences it with everything
   * else (Tone.Destination.mute). */
  private startBirds(): void {
    if (this.birdsOn) return;
    this.birdsOn = true;
    const schedule = () => {
      setTimeout(() => {
        this.chirp();
        schedule();
      }, 2500 + Math.random() * 5500);
    };
    setTimeout(() => {
      this.chirp();
      schedule();
    }, 1200 + Math.random() * 1800);
  }

  private chirp(): void {
    if (!this.ready) return;
    try {
      const synth = new Tone.Synth({
        oscillator: { type: 'sine' },
        envelope: { attack: 0.005, decay: 0.08, sustain: 0, release: 0.05 },
        volume: -24,
      });
      const panner = new Tone.Panner((Math.random() * 2 - 1) * 0.6);
      synth.connect(panner);
      panner.toDestination();
      const base = 2600 + Math.random() * 1800;
      const notes = 2 + Math.floor(Math.random() * 3);
      for (let i = 0; i < notes; i++) {
        const f = base * (1 + (Math.random() * 0.3 - 0.15) + i * 0.06);
        setTimeout(() => {
          try {
            synth.triggerAttackRelease(Math.max(1800, Math.min(5200, f)), 0.07);
          } catch {
            /* ignore */
          }
        }, i * 110);
      }
      this.chirpCount += 1;
      setTimeout(() => {
        try {
          synth.dispose();
          panner.dispose();
        } catch {
          /* ignore */
        }
      }, notes * 110 + 400);
    } catch {
      /* ignore */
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

  /** Test probe: is the output graph actually producing signal? Returns
   * the AudioContext state, the wind-bed gain, how many bird chirps have
   * fired, and the RMS of the live output (via a tap AnalyserNode on the
   * master destination). Headless Chrome still renders the graph, so a
   * non-zero RMS proves the backsound is genuinely audible, not just
   * scheduled. A probe failure never breaks the game (rms stays -1). */
  probe(): {
    contextState: string;
    ready: boolean;
    birds: boolean;
    muted: boolean;
    windGain: number;
    chirps: number;
    rms: number;
  } {
    const out = {
      contextState: 'unknown',
      ready: this.ready,
      birds: this.birdsOn,
      muted: this.muted,
      windGain: this.windGain?.gain.value ?? 0,
      chirps: this.chirpCount,
      rms: -1,
    };
    try {
      const ctx = Tone.getContext();
      out.contextState = ctx.state;
      if (!this.probeAnalyser) {
        const raw = (ctx as unknown as { rawContext?: AudioContext }).rawContext ?? (ctx as unknown as AudioContext);
        this.probeAnalyser = raw.createAnalyser();
        this.probeAnalyser.fftSize = 2048;
        Tone.getDestination().connect(this.probeAnalyser);
      }
      const buf = new Uint8Array(this.probeAnalyser.fftSize);
      this.probeAnalyser.getByteTimeDomainData(buf);
      let sum = 0;
      for (let i = 0; i < buf.length; i++) {
        const v = (buf[i] - 128) / 128;
        sum += v * v;
      }
      out.rms = Math.sqrt(sum / buf.length);
    } catch {
      /* ignore — rms stays -1 */
    }
    return out;
  }

  /** Continuous wind bed: louder + brighter with speed and gusts.
   * Base 0.035 so the sky always has an audible wind presence (Toni,
   * 7 Dec 2026: backsound angin) — the old 0.015 floor was inaudible. */
  setWind(speedNorm: number, gust: number): void {
    if (!this.ready || !this.windGain || !this.windFilter) return;
    try {
      const target = 0.035 + 0.11 * speedNorm + 0.05 * gust;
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
