// AI vs AI o'yinlari: iqtisod, armiya, g'olib, qiyinlik farqi va determinizm tekshiruvi.
import { describe, expect, it } from 'vitest';
import type { AiLevel } from './types';
import { World } from './world';

const MAX_TICKS = 20000;

interface Result {
  winner: number;
  ticks: number;
  hash: number;
  maxExtractors: number[];
  maxFactories: number[];
  maxArmy: number[];
}

function play(seed: number, a: AiLevel, b: AiLevel, maxTicks = MAX_TICKS): Result {
  const w = World.create({ seed, players: [{ team: 0, ai: a }, { team: 1, ai: b }], startCredits: 2000 });
  const r: Result = { winner: -1, ticks: 0, hash: 0, maxExtractors: [0, 0], maxFactories: [0, 0], maxArmy: [0, 0] };
  while (w.winner < 0 && w.tick < maxTicks) {
    w.step([]);
    if (w.tick % 200 === 0) {
      const ext = [0, 0];
      const fac = [0, 0];
      const army = [0, 0];
      for (const e of w.entities) {
        if (e.team < 0 || e.team > 1) continue;
        if ((e.defId === 'extractor' || e.defId === 'extractor_t2') && w.isComplete(e)) ext[e.team]++;
        else if ((e.defId === 'factory_land' || e.defId === 'factory_air') && w.isComplete(e)) fac[e.team]++;
        else if (!w.isBuilding(e) && e.defId !== 'builder') army[e.team]++;
      }
      for (const t of [0, 1]) {
        r.maxExtractors[t] = Math.max(r.maxExtractors[t], ext[t]);
        r.maxFactories[t] = Math.max(r.maxFactories[t], fac[t]);
        r.maxArmy[t] = Math.max(r.maxArmy[t], army[t]);
      }
    }
  }
  r.winner = w.winner;
  r.ticks = w.tick;
  r.hash = w.hash();
  return r;
}

/** Tomonlarni almashtirib o'ynaydi; `strong` darajasining g'alabalari va tugagan o'yinlar soni. */
function series(seeds: number[], strong: AiLevel, weak: AiLevel, check?: (r: Result) => void) {
  let strongWins = 0;
  let weakWins = 0;
  let ended = 0;
  for (const seed of seeds) {
    const swap = seed % 2 === 0;
    const r = play(seed, swap ? weak : strong, swap ? strong : weak);
    const strongTeam = swap ? 1 : 0;
    check?.(r);
    if (r.winner >= 0) ended++;
    if (r.winner === strongTeam) strongWins++;
    else if (r.winner >= 0) weakWins++;
  }
  return { strongWins, weakWins, ended };
}

describe('AI vs AI', () => {
  it('bir xil seed -> bir xil natija (determinizm)', () => {
    const x = play(7, 'normal', 'hard', 8000);
    const y = play(7, 'normal', 'hard', 8000);
    expect(y.hash).toBe(x.hash);
    expect(y.ticks).toBe(x.ticks);
  });

  it("AI iqtisod quradi, armiya chiqaradi; normal easy'ni yengadi", () => {
    const seeds = [1, 2, 3, 4];
    const s = series(seeds, 'normal', 'easy', (r) => {
      for (const t of [0, 1]) {
        expect(r.maxExtractors[t]).toBeGreaterThanOrEqual(2);
        expect(r.maxFactories[t]).toBeGreaterThanOrEqual(1);
        expect(r.maxArmy[t]).toBeGreaterThanOrEqual(4);
      }
    });
    expect(s.ended).toBeGreaterThanOrEqual(seeds.length - 1);
    expect(s.strongWins).toBeGreaterThanOrEqual(seeds.length - 1);
  }, 120000);

  it("hard normal'ni ko'pincha yengadi", () => {
    const seeds = [1, 2, 3, 4, 5, 6];
    const s = series(seeds, 'hard', 'normal');
    expect(s.ended).toBeGreaterThanOrEqual(seeds.length - 2);
    expect(s.strongWins).toBeGreaterThan(s.weakWins);
    expect(s.strongWins).toBeGreaterThanOrEqual(seeds.length - 1);
  }, 120000);

  it("easy harakatsiz o'yinchiga 8 daqiqadan oldin hujum qilmaydi; hard ekstraktorlarni T2 ga yangilaydi va ta'mirlash maskani quradi", () => {
    for (const seed of [3, 4]) {
      const w = World.create({ seed, players: [{ team: 0, ai: null }, { team: 1, ai: 'easy' }], startCredits: 2000 });
      const hq = w.entities.find((e) => e.team === 0 && e.defId === 'hq')!;
      const hp0 = hq.hp;
      while (w.tick < 8 * 1200) w.step([]);
      expect(hq.hp).toBe(hp0);
      expect(w.winner).toBe(-1);
    }
    const w = World.create({ seed: 9, players: [{ team: 0, ai: 'normal' }, { team: 1, ai: 'hard' }], startCredits: 2000 });
    while (w.tick < 9000 && w.winner < 0) w.step([]);
    expect(w.entities.some((e) => e.team === 1 && e.defId === 'extractor_t2')).toBe(true);
    expect(w.entities.some((e) => e.team === 1 && e.defId === 'repair_bay')).toBe(true);
  }, 120000);

  it("hard easy'ni yengadi", () => {
    const seeds = [5, 6];
    const s = series(seeds, 'hard', 'easy');
    expect(s.strongWins).toBe(seeds.length);
  }, 120000);
});
