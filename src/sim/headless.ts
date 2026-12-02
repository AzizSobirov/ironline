// Brauzersiz ishga tushirish: ikki AI o'ynaydi; sim DOM/Pixi'ga bog'liq emasligini ko'rsatadi.
// Ishlatish: npm run headless [seed] [maxTicks] [level]
import type { AiLevel } from './types';
import { World } from './world';

declare const process: { argv: string[] };
const args = typeof process !== 'undefined' ? process.argv.slice(2) : [];
const seed = Number(args[0] ?? 12345) | 0;
const maxTicks = Number(args[1] ?? 20000) | 0;
const level = (args[2] ?? 'normal') as AiLevel;

const w = World.create({
  seed,
  players: [
    { team: 0, ai: level },
    { team: 1, ai: level },
  ],
  startCredits: 2000,
});

function summary(): string {
  const parts: string[] = [];
  for (const p of w.players) {
    let units = 0;
    let buildings = 0;
    for (const e of w.entities) {
      if (e.team !== p.team) continue;
      if (w.isBuilding(e)) buildings++;
      else units++;
    }
    parts.push(`t${p.team}${p.alive ? '' : '(x)'} cr=${p.credits} inc=${w.incomeOf(p.team)} u=${units} b=${buildings}`);
  }
  return parts.join(' | ');
}

const t0 = performance.now();
let worst = 0;
for (let i = 0; i < maxTicks && w.winner < 0; i++) {
  const s = performance.now();
  w.step([]);
  const dt = performance.now() - s;
  if (dt > worst) worst = dt;
  if (w.tick % 2000 === 0) console.log(`tick ${w.tick}: ${summary()} projectiles=${w.projectiles.length}`);
}
const total = performance.now() - t0;
console.log('----');
console.log(`tick ${w.tick}  winner ${w.winner}  hash ${w.hash().toString(16)}`);
console.log(summary());
console.log(`avg ${(total / Math.max(1, w.tick)).toFixed(3)} ms/tick, worst ${worst.toFixed(2)} ms, total ${(total / 1000).toFixed(1)} s`);
