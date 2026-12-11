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
        if (e.defId.startsWith('extractor') && w.isComplete(e)) ext[e.team]++;
        else if (e.defId.startsWith('factory_') && w.isComplete(e)) fac[e.team]++;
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
    // har AI tasodifiy xarakter oladi (uslub, vaqtlar) — kuchsizroq daraja ba'zan yutishi mumkin
    const seeds = [1, 2, 3, 4, 5, 6];
    const s = series(seeds, 'hard', 'normal');
    expect(s.ended).toBeGreaterThanOrEqual(seeds.length - 2);
    expect(s.strongWins).toBeGreaterThan(s.weakWins);
    expect(s.strongWins).toBeGreaterThanOrEqual(seeds.length - 2);
  }, 120000);

  it("brutal hard'ni ko'pincha yengadi", () => {
    const seeds = [1, 2, 3, 4, 5, 6];
    const s = series(seeds, 'brutal', 'hard');
    expect(s.ended).toBeGreaterThanOrEqual(seeds.length - 2);
    expect(s.strongWins).toBeGreaterThanOrEqual(seeds.length - 1);
  }, 180000);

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
    expect(w.entities.some((e) => e.team === 1 && e.defId.startsWith('repair_bay'))).toBe(true);
  }, 120000);

  it('AI uzoq o\'yinda kredit zavodi quradi va binolarni (kredit zavodi / turret / zenit) yangilaydi', () => {
    const w = World.create({ seed: 9, players: [{ team: 0, ai: 'normal' }, { team: 1, ai: 'hard' }], startCredits: 2000 });
    const built = new Set<string>();
    while (w.tick < 14000 && w.winner < 0) {
      for (const e of w.step([])) if (e.type === 'built' && e.team === 1) built.add(e.defId);
    }
    expect(built.has('mint')).toBe(true);
    expect(built.has('mint_t2') || built.has('turret_t2') || built.has('aa_turret_t2')).toBe(true);
  }, 120000);

  it("hard vs hard uzoq o'yin tugaydi; AI HQ / zavod yangilaydi (T2+), yangi birliklarni ishlatadi", () => {
    const w = World.create({ seed: 2, players: [{ team: 0, ai: 'hard' }, { team: 1, ai: 'hard' }], startCredits: 2000 });
    const ups = new Set<string>();
    const produced = new Set<string>();
    while (w.winner < 0 && w.tick < 30000) {
      for (const e of w.step([])) {
        if (e.type === 'built') ups.add(e.defId);
        else if (e.type === 'produced') produced.add(e.defId);
      }
    }
    expect(w.winner).toBeGreaterThanOrEqual(0);
    const t3OrHq = [...ups].filter((id) => id.endsWith('_t3') || id.startsWith('hq_'));
    expect(t3OrHq.length).toBeGreaterThanOrEqual(1);
    // xarakterga qarab: T2 zavod birliklari yoki havo/texnologiya (yangi birliklar)
    const fancy = ['flame_tank', 'laser_tank', 'pd_tank', 'missile_tank', 'mammoth', 'drone', 'transport', 'gunship', 'titan'];
    expect(fancy.some((id) => produced.has(id))).toBe(true);
  }, 120000);

  it("hard easy'ni yengadi", () => {
    const seeds = [5, 6];
    const s = series(seeds, 'hard', 'easy');
    expect(s.strongWins).toBe(seeds.length);
  }, 120000);
});

describe('AI xarakterlari', () => {
  it("bir o'yindagi AI'lar har xil uslub oladi (seed'ga bog'liq, deterministik)", () => {
    let distinct = 0;
    const all = new Set<string>();
    for (let seed = 1; seed <= 20; seed++) {
      const w = World.create({ seed, players: [0, 1, 2, 3].map((team) => ({ team, ai: 'hard' as const })), startCredits: 2000 });
      const styles = [0, 1, 2, 3].map((t) => (w as unknown as { ais: Array<{ persona: { style: string } }> }).ais[t].persona.style);
      for (const st of styles) all.add(st);
      if (new Set(styles).size >= 3) distinct++;
      // determinizm: xuddi shu seed — xuddi shu uslublar
      const w2 = World.create({ seed, players: [0, 1, 2, 3].map((team) => ({ team, ai: 'hard' as const })), startCredits: 2000 });
      const styles2 = [0, 1, 2, 3].map((t) => (w2 as unknown as { ais: Array<{ persona: { style: string } }> }).ais[t].persona.style);
      expect(styles2).toEqual(styles);
    }
    expect(distinct).toBeGreaterThanOrEqual(12);
    expect(all.size).toBeGreaterThanOrEqual(7);
  });

  it('AI yangi birliklar va binolarni ishlatadi (dron, lazer qalqon, transport, atom)', () => {
    const produced = new Set<string>();
    const built = new Set<string>();
    let launches = 0;
    let boarded = 0;
    for (const seed of [11, 12]) {
      const w = World.create({ seed, players: [0, 1, 2, 3].map((team) => ({ team, ai: 'hard' as const })), startCredits: 2000, mapW: 100, mapH: 80 });
      while (w.winner < 0 && w.tick < 30000) {
        for (const e of w.step([])) {
          if (e.type === 'produced') produced.add(e.defId);
          else if (e.type === 'built') built.add(e.defId);
          else if (e.type === 'nukeLaunch') launches++;
          else if (e.type === 'cargo') boarded++;
        }
      }
    }
    expect(produced.has('drone')).toBe(true);
    expect(produced.has('pd_tank')).toBe(true);
    expect(built.has('laser_turret')).toBe(true);
    expect(built.has('nuke_silo') || produced.has('transport')).toBe(true);
    expect(launches + boarded).toBeGreaterThan(0);
  }, 300000);
});

describe('AI general rejasi (aiPlan)', () => {
  const mk = () => World.create({ seed: 5, players: [{ team: 0, ai: null }, { team: 1, ai: 'hard' }, { team: 2, ai: 'hard' }], startCredits: 2000 });

  it("faqat odamdan qabul qilinadi, faqat AI jamoasiga, nishon faqat dushman", () => {
    const w = mk();
    w.step([{ team: 1, cmd: { type: 'aiPlan', ai: 2, stance: 'attack', focus: 'air', target: 0 } }]);
    expect(w.aiPlanOf(2)).toBeNull();
    w.step([{ team: 0, cmd: { type: 'aiPlan', ai: 0, stance: 'attack', focus: 'air', target: 1 } }]);
    w.step([{ team: 0, cmd: { type: 'aiPlan', ai: 2, stance: 'bogus' as never, focus: 'air', target: 1 } }]);
    expect(w.aiPlanOf(2)).toBeNull();
    w.step([{ team: 0, cmd: { type: 'aiPlan', ai: 2, stance: 'attack', focus: 'air', target: 2 } }]);
    w.step([]); // reja think() da "hozirgi tik" bilan baholanadi
    expect(w.aiPlanOf(2)).toEqual({ stance: 'attack', focus: 'air', target: -1 });
    w.step([{ team: 0, cmd: { type: 'aiPlan', ai: 2, stance: 'defend', focus: 'armor', target: 1 } }]);
    w.step([]);
    expect(w.aiPlanOf(2)).toEqual({ stance: 'defend', focus: 'armor', target: 1 });
  });

  it('reja deterministik va 2 daqiqadan keyin eskiradi', () => {
    const run = () => {
      const w = mk();
      while (w.tick < 6000) w.step(w.tick === 600 ? [{ team: 0, cmd: { type: 'aiPlan', ai: 1, stance: 'attack', focus: 'armor', target: 2 } }] : []);
      return w;
    };
    const a = run();
    const b = run();
    expect(a.hash()).toBe(b.hash());
    expect(a.aiPlanOf(1)).toBeNull();
  }, 60000);
});
