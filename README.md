# Kite Cutters — OpenGame Game Jam #1 (Party, Social & Sandbox)

Four kites in a bright open sky. Dive to slice your rivals' strings before
they slice yours — last kite flying wins the round. Best of 5 rounds, first
to 3 takes the match (~3 minutes). Solo vs 3 bots; no sign-in, no payments.

Second entry (slot 2 of 2). The first entry, Becak Rush (Racing & Sports),
is a different game in a different world; nothing from it is reused except
general-purpose test/setup shape. All gameplay code here is written fresh
for this jam.

## Controls

- **Mouse** — steer
- **Hold mouse / Space** — dive (fast, hard to turn, descending)
- **Release** — climb on thermals (slow, tight turns, rising)
- **P** — pause · **M** — mute · **R** — restart · **1/2/3** — pick upgrade

Cross a rival's string while diving fast and you **cut** it — slow-mo,
snap, and their kite spirals down. A slow graze only **frays** the string
(it regrows, but at 0 health the string breaks). Between rounds, pick one
upgrade: Razor String, Gust Shield, Longer Tail, Thermal Sense. Wind gusts
every 6–10s; golden columns are thermals — climb inside them.

## Run

```bash
npm install
npm run dev        # http://127.0.0.1:5189
npm run sim        # headless bot-vs-bot self-play (tuning check)
npm run test:unit  # pure-sim unit tests (plain node, no browser)
npm test           # Playwright: bot playtest + steering + visual
npm run build      # production build (dist/, no sourcemap)
```

## Architecture

- `src/sim/` — deterministic fixed-step sim (60 Hz, seeded RNG), no
  three.js imports: kite kinematics, verlet string + swept cut test,
  layered wind + thermals, hand-rolled bot steering, match state machine.
  Unit-tested from plain node; `runHeadlessMatch` drives `npm run sim`.
- `src/game/` — Three.js renderer only: sky dome, clouds, ground, kites
  (bank + fluttering tails), fat-line strings, burst particles, Tone.js
  procedural audio (wind bed, dive whistle, snap, jingles), DOM HUD.
- `tests/` — Playwright specs. SwiftShader runs ~0.5fps headless, so
  specs poll for game state and use the `window.__kiteDebug` hook
  (`state`, `start`, `autopilot`, `setTimeScale` up to 20x, `forceCut`,
  `endMatch`, `skipToUpgrade`, `seed`).

## Performance targets

<50 MB before first playable frame, <10 s to playable, 60 fps on an
ordinary laptop, <300 draw calls (typically ~90).
