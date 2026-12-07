/// <reference types="vite/client" />

interface KiteDebugState {
  phase: string;
  round: number;
  wins: { player: number; bots: number[] };
  score: number;
  cuts: number;
  roundTime: number;
  gusting: boolean;
  windSpeed: number;
  player: {
    x: number;
    y: number;
    z: number;
    heading: number;
    speed: number;
    bank: number;
    diving: boolean;
    alive: boolean;
    stringHealth: number;
    cuts: number;
  };
  kites: { name: string; alive: boolean; colors: [string, string]; x: number; y: number; z: number; speed: number }[];
  calls: number;
  triangles: number;
  frame: number;
}

interface Window {
  __kiteDebug?: {
    state: () => KiteDebugState;
    start: () => void;
    autopilot: (on: boolean) => void;
    invulnerable: (on: boolean) => void;
    noCuts: (on: boolean) => void;
    setTimeScale: (n: number) => void;
    forceCut: () => { cut: boolean; victim: string | null };
    killPlayer: () => { cut: boolean };
    endMatch: (playerWon: boolean) => void;
    skipToUpgrade: () => void;
    seed: (n: number) => void;
    stringBufferIds: () => number[];
    stringColors: () => { name: string; color: string }[];
    hasPlayerMarker: () => boolean;
    audioState: () => { ready: boolean; birds: boolean; muted: boolean };
    audioProbe: () => {
      contextState: string;
      ready: boolean;
      birds: boolean;
      muted: boolean;
      windGain: number;
      chirps: number;
      rms: number;
    };
    cluster: () => void;
    screenPositions: () => { name: string; x: number; y: number }[];
  };
  __THREE_GAME_DIAGNOSTICS__?: { frame: number; calls: number; triangles: number };
}
