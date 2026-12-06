// Headless bot-vs-bot self-play: run N all-bot matches and report who wins,
// how long rounds last, and how often cuts happen. Used to tune bot tiers
// (see src/sim/bots.ts) without opening a browser.
// Run: npm run sim [seeds]

import { runHeadlessMatch } from '../src/sim/match.ts';

const seeds = Number(process.argv[2] ?? 12);
const wins = new Map<string, number>();
const roundLens: number[] = [];
let totalCuts = 0;
let timedOut = 0;

for (let seed = 1; seed <= seeds; seed++) {
  const r = runHeadlessMatch(seed);
  wins.set(r.winnerName, (wins.get(r.winnerName) ?? 0) + 1);
  totalCuts += r.cuts;
  if (r.timedOut) timedOut++;
  // Duration / rounds played gives the mean round length.
  roundLens.push(r.duration / Math.max(1, r.rounds));
  console.log(
    `seed ${String(seed).padStart(2)}: winner=${r.winnerName} rounds=${r.rounds} ` +
      `duration=${r.duration.toFixed(0)}s playerCuts=${r.cuts} ` +
      `cuts/round=[${r.roundCuts.join(',')}]${r.timedOut ? ' TIMED OUT' : ''}`,
  );
}

const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / Math.max(1, a.length);
console.log('---');
console.log(`matches: ${seeds}, wins: ${JSON.stringify(Object.fromEntries(wins))}`);
console.log(`mean round length: ${mean(roundLens).toFixed(1)}s (target 20-45s)`);
console.log(`mean player cuts/match: ${(totalCuts / seeds).toFixed(1)}`);
console.log(`timed out: ${timedOut}`);
