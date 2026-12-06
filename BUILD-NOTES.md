# Kite Cutters — build notes for the verification pass

> Status 6 Dec ~23:45 WIB: **all code written, NOTHING executed yet.**
> An execution-risk notice blocked subagent exec after `gh repo create`
> succeeded, so install / typecheck / unit tests / sim / Playwright /
> screenshots / commit+push were NOT run. The parent session must run them
> (see runbook below). Do not report test results until they have actually run.

## Repo

- Remote: https://github.com/agusher21/kite-cutters (public, created 6 Dec)
- Local: `~/workspace/opengame/kite-cutters`, branch `main`
- Files are written but **uncommitted** — parent must `git add -A && git commit && git push`.

## Runbook (parent session, in order)

```bash
cd ~/workspace/opengame/kite-cutters
npm install
npm run test:unit        # pure-sim unit tests, plain node (fast)
npm run sim 12           # headless bot-vs-bot, 12 seeds — check mean round
                         # length 20-45s, wins spread across bots+player,
                         # cuts/round >= 1 on average
npx tsc --noEmit         # covered by `npm run build` too
npm run build            # tsc + vite build; dist/ must have NO .map files
npm test                 # Playwright: bot-playtest + steering + visual
                         # (desktop-chrome + mobile-chrome)
```

Then eye-check `screenshots/` (menu, mid-match, cut, upgrade, results,
steering-bank) and fill in the scorecard below with real evidence.

## Most likely iteration points (tune first if the sim/tests say so)

1. **Bot cuts too rare / rounds hit the 75s timeout often** — `npm run sim`
   shows it. Knobs in `src/sim/`: `cutRadius` 1.15 (`kiteTunables`),
   bot `diveRange`/`diveAlign` per tier (`bots.ts` TIER), bot `decideEvery`.
   The unit test asserts headless matches have >= 2 total cuts and mean
   round 8–90s; if it fails, widen cutRadius to 1.4 first.
2. **Autopilot loses all 3 playtest matches** — the spec allows 3 attempts
   but a 0/3 means the player brain (skill 0.8) is weaker than the bots.
   Fix in `bots.ts` TIER.player (raise skill / diveRange), not by rigging
   the test.
3. **Bank rolls the wrong way** — check `screenshots/steering-bank.png`:
   the kite must roll INTO the turn. Flip the sign of `group.rotation.z`
   in `src/game/Kites.ts` if it rolls out.
4. **`allowImportingTsExtensions: true` in tsconfig** — deliberate: Node
   type-stripping (`npm run test:unit`, `npm run sim`) needs explicit
   `.ts` imports, while `tsc` needs the flag to accept them. If `tsc`
   complains, the fallback is extensionless imports in `src/` + a
   separate tsconfig for the node-run files.
5. **Tone.start() in headless** — `startGame()` awaits `audio.unlock()`;
   if headless Chromium has no audio device and the promise hangs, the
   bot playtest times out at the Enter step. `unlock()` catches errors,
   but a never-resolving `Tone.start()` would block; watch for it.

## Design decisions worth knowing

- Sim is deterministic fixed-step (60 Hz, seeded RNG); renderer only
  renders state. `window.__kiteDebug` exposes state/start/autopilot/
  setTimeScale(1–20)/forceCut/endMatch/skipToUpgrade/seed.
- Cut model = speed-cut with a swept segment test (no tunnelling);
  slow grazes fray the string (18 dmg, 1s cooldown, regens 1.2/s).
- Round timeout 75s awards the round by cuts → string health → altitude,
  so a match can never stall.
- Draw calls: ~90 typical (sky 1, clouds 14, kites ~36, strings 4,
  flyers 8, trees 2 instanced, houses 16, thermals 6, birds 12,
  particles 1, ground 1, sun 1). Budget <300.
- No sourcemap in dist (`sourcemap: false` in vite.config.ts).

## Scorecard (PROJECTED — no screenshots exist yet, do not quote as measured)

| Category | Projected | Evidence / risk |
|---|---|---|
| Art direction | 2 | Bright sky world, coherent palette; distinct from Becak Rush dusk |
| Hero/player | 2 | Two-tone diamond + spars + fluttering tail; needs screenshot check |
| Obstacles/enemies | 2 | 3 bots with distinct colours/tiers; strings are the real obstacle |
| Rewards/interactables | 2 | Thermals glow, cut bursts, float text; upgrade cards authored |
| World/environment | 2 | Sky dome, clouds, ground patchwork, trees, houses, birds |
| Materials/textures | 2 | Vertex-colour sails, canvas ground texture; mostly flat Lambert |
| Lighting/render | 2 | ACES tone mapping, sun glare, hemisphere+directional; no bloom |
| VFX/motion | 2 | Cut bursts, slow-mo, shake, tail flutter, bank; no post pipeline |
| UI/HUD | 2 | Genre HUD (wins, wind, string bar, gust warning), overlays |
| Performance evidence | 1 | No measured evidence yet — needs inspector + real run |
| **Average (projected)** | **~1.9** | **Below the 2.3 premium bar until performance evidence lands and screenshots confirm the visuals** |

Honest weak spots: no bloom/post (Lighting/VFX capped at 2), flat Lambert
materials (Materials 2 at best), Performance evidence is 1 until measured.
If screenshots show the kites reading small or the strings invisible
against the sky, Hero/World drop to 1 — the Line2 width (2.5px) and kite
scale (2.3m at 13m chase) are the things to look at first.
