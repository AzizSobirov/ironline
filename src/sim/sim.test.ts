import { describe, expect, it } from 'vitest';
import { DEFS, armorDamage } from './defs';
import { GameMap } from './map';
import { TILE } from './math';
import { findPath } from './pathfinding';
import { Terrain, type GameSetup, type SimEvent, type TeamCommand } from './types';
import { World } from './world';

const HUMANS: GameSetup = {
  seed: 777,
  players: [
    { team: 0, ai: null },
    { team: 1, ai: null },
  ],
  startCredits: 2000,
};

function setup(seed: number, ai = false, credits = 2000): GameSetup {
  return {
    seed,
    players: [
      { team: 0, ai: ai ? 'normal' : null },
      { team: 1, ai: ai ? 'normal' : null },
    ],
    startCredits: credits,
  };
}

function idsOf(w: World, team: number, defId?: string): number[] {
  return w.entities.filter((e) => e.team === team && (!defId || e.defId === defId)).map((e) => e.id);
}

function script(w: World): Map<number, TeamCommand[]> {
  const t0 = idsOf(w, 0).filter((id) => !w.isBuilding(w.entityById(id)!));
  const tanks1 = idsOf(w, 1, 'light_tank');
  const hq0 = idsOf(w, 0, 'hq')[0];
  const m = new Map<number, TeamCommand[]>();
  m.set(1, [{ team: 0, cmd: { type: 'move', ids: t0, x: 40 * TILE, y: 30 * TILE } }]);
  m.set(5, [{ team: 0, cmd: { type: 'produce', factoryIds: [hq0], defId: 'builder', count: 2 } }]);
  m.set(200, [{ team: 1, cmd: { type: 'attackMove', ids: tanks1, x: 40 * TILE, y: 30 * TILE } }]);
  m.set(400, [{ team: 0, cmd: { type: 'stop', ids: t0.slice(0, 2) } }]);
  m.set(600, [{ team: 0, cmd: { type: 'patrol', ids: t0.slice(2), x: 20 * TILE, y: 40 * TILE, queued: true } }]);
  m.set(620, [{ team: 0, cmd: { type: 'patrol', ids: t0.slice(2), x: 30 * TILE, y: 45 * TILE, queued: true } }]);
  m.set(700, [{ team: 0, cmd: { type: 'guard', ids: t0.slice(0, 1), targetId: hq0 } }]);
  return m;
}

function run(s: GameSetup, ticks: number): World {
  const w = World.create(s);
  const cmds = script(w);
  for (let t = 0; t < ticks; t++) w.step(cmds.get(t) ?? []);
  return w;
}

/** Jamoa boshlang'ich joyi yaqinida bino qo'yish mumkin bo'lgan joy. */
function findSpot(w: World, team: number, defId: string, minR = 4): { tx: number; ty: number } {
  const st = w.map.starts[team];
  for (let r = minR; r < 20; r++)
    for (let dy = -r; dy <= r; dy++)
      for (let dx = -r; dx <= r; dx++) {
        if (Math.abs(dx) !== r && Math.abs(dy) !== r) continue;
        if (w.canPlace(defId, team, st.tx + dx, st.ty + dy)) return { tx: st.tx + dx, ty: st.ty + dy };
      }
  throw new Error('joy topilmadi');
}

function stepUntil(w: World, pred: (ev: SimEvent[]) => boolean, max: number, cmds: TeamCommand[] = []): SimEvent[] {
  let all: SimEvent[] = [];
  for (let i = 0; i < max; i++) {
    const ev = w.step(i === 0 ? cmds : []);
    all = all.concat(ev);
    if (pred(ev)) return all;
  }
  throw new Error('shart bajarilmadi');
}

describe('determinizm', () => {
  it('bir xil setup va buyruqlar -> bir xil hash (3000 tik)', () => {
    const a = run(HUMANS, 3000);
    const b = run(HUMANS, 3000);
    expect(a.hash()).toBe(b.hash());
    expect(a.entities.length).toBe(b.entities.length);
  });

  it('ikki AI bilan ham bir xil hash (3000 tik)', () => {
    const a = run(setup(4242, true), 3000);
    const b = run(setup(4242, true), 3000);
    expect(a.hash()).toBe(b.hash());
  });

  it('boshqa seed -> boshqa dunyo', () => {
    expect(run(setup(1), 300).hash()).not.toBe(run(setup(2), 300).hash());
  });

  it("buyruq tarixini qayta o'ynash hash'ni takrorlaydi", () => {
    const w1 = World.create(setup(42));
    const cmds = script(w1);
    const log: TeamCommand[][] = [];
    for (let t = 0; t < 1500; t++) {
      const c = cmds.get(t) ?? [];
      log.push(c);
      w1.step(c);
    }
    const w2 = World.create(setup(42));
    for (const c of log) w2.step(c);
    expect(w2.hash()).toBe(w1.hash());
  });
});

describe('xarita', () => {
  it("boshlang'ich joylar va resurslar quruqlikda ulangan (seed 1..20, 2 va 4 o'yinchi)", () => {
    for (const pc of [2, 4]) {
      for (let s = 1; s <= 20; s++) {
        const m = GameMap.generate(s, 80, 60, pc);
        expect(m.starts.length).toBe(pc);
        const reach = m.flood('land', m.starts[0].tx, m.starts[0].ty);
        for (const st of m.starts) expect(reach[st.ty * m.w + st.tx]).toBe(1);
        expect(m.resources.length).toBeGreaterThanOrEqual(3 * pc + 4);
        expect(m.resources.length).toBeLessThanOrEqual(3 * pc + 8);
        for (const r of m.resources) {
          expect(m.terrain[r.ty * m.w + r.tx]).toBe(Terrain.Ground);
          expect(reach[r.ty * m.w + r.tx]).toBe(1);
        }
        // har o'yinchi yonida 3 ta resurs (<= 9 tile)
        for (const st of m.starts) {
          const near = m.resources.filter((r) => (r.tx - st.tx) ** 2 + (r.ty - st.ty) ** 2 <= 81).length;
          expect(near).toBeGreaterThanOrEqual(3);
        }
      }
    }
  });

  it('2 o\'yinchida nuqtaviy simmetriya', () => {
    const m = GameMap.generate(9, 80, 60, 2);
    const n = m.w * m.h;
    for (let i = 0; i < n; i++) expect(m.terrain[i]).toBe(m.terrain[n - 1 - i]);
  });

  it('bir xil seed -> bir xil xarita', () => {
    const a = GameMap.generate(33, 80, 60, 3);
    const b = GameMap.generate(33, 80, 60, 3);
    expect(Array.from(a.terrain)).toEqual(Array.from(b.terrain));
    expect(a.resources).toEqual(b.resources);
  });
});

describe("yo'l topish", () => {
  function riverMap(): GameMap {
    const m = new GameMap(20, 10);
    for (let y = 0; y < 10; y++) {
      m.terrain[y * 20 + 9] = Terrain.Water;
      m.terrain[y * 20 + 10] = Terrain.Water;
    }
    return m;
  }

  it('quruqlik suvdan o\'tmaydi, hover o\'tadi', () => {
    const m = riverMap();
    const land = findPath(m, 'land', 2, 5, 17, 5);
    expect(land.length).toBeGreaterThan(0);
    expect(land[land.length - 1] % 20).toBeLessThan(9);
    for (const i of land) expect(m.terrain[i]).not.toBe(Terrain.Water);

    const hover = findPath(m, 'hover', 2, 5, 17, 5);
    expect(hover[hover.length - 1]).toBe(5 * 20 + 17);
    expect(findPath(m, 'water', 9, 0, 10, 9).at(-1)).toBe(9 * 20 + 10);
  });

  it('kechuv bo\'lsa quruqlik ham o\'tadi; qoya va bino to\'sadi', () => {
    const m = riverMap();
    m.terrain[0 * 20 + 9] = Terrain.Sand;
    m.terrain[0 * 20 + 10] = Terrain.Ground;
    const p = findPath(m, 'land', 2, 5, 17, 5);
    expect(p.at(-1)).toBe(5 * 20 + 17);
    expect(p).toContain(0 * 20 + 9);
    // bino kechuvni to'sadi
    m.occupant[0 * 20 + 9] = 99;
    const q = findPath(m, 'land', 2, 5, 17, 5);
    expect(q.at(-1)! % 20).toBeLessThan(9);
    m.terrain[5 * 20 + 4] = Terrain.Rock;
    for (const i of findPath(m, 'hover', 2, 5, 17, 5)) {
      expect(m.terrain[i]).not.toBe(Terrain.Rock);
      expect(m.occupant[i]).toBe(0);
    }
  });

  it('haqiqiy xaritada A* devor ichidan o\'tmaydi', () => {
    const m = GameMap.generate(5);
    const a = m.starts[0];
    const b = m.starts[1];
    const p = findPath(m, 'land', a.tx, a.ty, b.tx, b.ty, 10000);
    expect(p.at(-1)).toBe(b.ty * m.w + b.tx);
    for (const i of p) expect(GameMap.terrainPassable('land', m.terrain[i])).toBe(true);
  });
});

describe('iqtisod va qurilish', () => {
  it("boshlang'ich holat: HQ, 2 quruvchi, 2 tank", () => {
    const w = World.create(setup(3));
    for (const team of [0, 1]) {
      expect(idsOf(w, team, 'hq').length).toBe(1);
      expect(idsOf(w, team, 'builder').length).toBe(2);
      expect(idsOf(w, team, 'light_tank').length).toBe(2);
      expect(w.players[team].credits).toBe(2000);
    }
  });

  it('daromad har 20 tikda qo\'shiladi', () => {
    const w = World.create(setup(3));
    const inc = w.incomeOf(0);
    expect(inc).toBe(DEFS.hq.income);
    for (let i = 0; i < 101; i++) w.step([]);
    // tik 20, 40, 60, 80, 100
    expect(w.players[0].credits).toBe(2000 + 5 * inc);
  });

  it('quruvchi resurs nuqtasiga ekstraktor quradi, daromad oshadi, narx aniq olinadi', () => {
    const w = World.create(setup(11));
    const st = w.map.starts[0];
    const node = w.map.resources
      .filter((r) => r.extractorId === 0)
      .sort((a, b) => (a.tx - st.tx) ** 2 + (a.ty - st.ty) ** 2 - ((b.tx - st.tx) ** 2 + (b.ty - st.ty) ** 2))[0];
    expect(w.canPlace('extractor', 0, node.tx, node.ty)).toBe(true);
    expect(w.canPlace('turret', 0, node.tx, node.ty)).toBe(false);
    const builders = idsOf(w, 0, 'builder');
    const inc0 = w.incomeOf(0);
    let incomeTicks = 0;
    const ev = (() => {
      const all: SimEvent[] = [];
      for (let i = 0; i < 2000; i++) {
        if (w.tick > 0 && w.tick % 20 === 0) incomeTicks++;
        const e = w.step(i === 0 ? [{ team: 0, cmd: { type: 'build', ids: builders, defId: 'extractor', tx: node.tx, ty: node.ty } }] : []);
        all.push(...e);
        if (e.some((x) => x.type === 'built')) return all;
      }
      throw new Error('qurilmadi');
    })();
    const built = ev.find((x) => x.type === 'built')!;
    expect(built.type === 'built' && built.defId).toBe('extractor');
    expect(node.extractorId).toBeGreaterThan(0);
    expect(w.incomeOf(0)).toBe(inc0 + DEFS.extractor.income);
    expect(w.players[0].credits).toBe(2000 + incomeTicks * inc0 - DEFS.extractor.cost);
    const ex = w.entityById(node.extractorId)!;
    expect(ex.hp).toBe(DEFS.extractor.hp);
    // ikkala quruvchi ham ishladi: bitta quruvchi buildTime tikda quradi, ikkitasi tezroq
    w.step([]); // yordamchi quruvchilar keyingi tikda bo'shaydi
    for (const id of builders) expect(w.entityById(id)!.order.type).toBe('idle');
    // ekstraktor o'lsa nuqta bo'shaydi
    w.step([{ team: 0, cmd: { type: 'selfDestruct', ids: [ex.id] } }]);
    expect(node.extractorId).toBe(0);
    expect(w.canPlace('extractor', 1, node.tx, node.ty)).toBe(true);
  });

  it('zavod birlik chiqaradi va aynan narxini oladi; rally ishlaydi', () => {
    const w = World.create(setup(12));
    const spot = findSpot(w, 0, 'factory_land');
    const f = w.placeBuilding(0, 'factory_land', spot.tx, spot.ty, true);
    const inc = w.incomeOf(0);
    const c0 = w.players[0].credits;
    const t0 = w.tick;
    const rally = { x: f.x, y: f.y + 6 * TILE };
    w.step([
      { team: 0, cmd: { type: 'rally', factoryIds: [f.id], x: rally.x, y: rally.y } },
      { team: 0, cmd: { type: 'produce', factoryIds: [f.id], defId: 'light_tank', count: 1 } },
    ]);
    const ev = stepUntil(w, (e) => e.some((x) => x.type === 'produced'), 500);
    const prod = ev.find((x) => x.type === 'produced')!;
    let incomes = 0;
    for (let t = t0; t < w.tick; t++) if (t > 0 && t % 20 === 0) incomes++;
    expect(w.players[0].credits).toBe(c0 + incomes * inc - DEFS.light_tank.cost);
    expect(f.queue.length).toBe(0);
    const u = w.entityById(prod.type === 'produced' ? prod.id : 0)!;
    expect(u.defId).toBe('light_tank');
    expect(u.order.type).toBe('move');
    for (let i = 0; i < 200; i++) w.step([]);
    expect(Math.abs(u.x - rally.x) + Math.abs(u.y - rally.y)).toBeLessThan(2500);
  });

  it("bekor qilish to'langan kreditni qaytaradi", () => {
    const w = World.create(setup(13));
    const hq = idsOf(w, 0, 'hq')[0];
    w.step([{ team: 0, cmd: { type: 'produce', factoryIds: [hq], defId: 'builder', count: 3 } }]);
    for (let i = 0; i < 15; i++) w.step([]);
    const hqE = w.entityById(hq)!;
    expect(hqE.queue.length).toBe(3);
    expect(hqE.queue[0].paid).toBeGreaterThan(0);
    w.step([{ team: 0, cmd: { type: 'produce', factoryIds: [hq], defId: 'builder', count: -3 } }]);
    expect(hqE.queue.length).toBe(0);
    // 17 tik: faqat tik 0 dan keyin daromad yo'q (20 ga yetmadi)
    expect(w.players[0].credits).toBe(2000);
  });

  it('kredit yetmasa ishlab chiqarish to\'xtaydi va xabar beriladi', () => {
    const w = World.create(setup(14, false, 10));
    const hq = idsOf(w, 0, 'hq')[0];
    const ev: SimEvent[] = [];
    ev.push(...w.step([{ team: 0, cmd: { type: 'produce', factoryIds: [hq], defId: 'builder', count: 1 } }]));
    for (let i = 0; i < 40; i++) ev.push(...w.step([]));
    expect(ev.filter((e) => e.type === 'notEnoughCredits').length).toBe(1);
    expect(w.players[0].credits).toBeGreaterThanOrEqual(0);
  });

  it("begona birlikka buyruq berib bo'lmaydi", () => {
    const w = World.create(setup(15));
    const enemy = w.entityById(idsOf(w, 1, 'light_tank')[0])!;
    const x = enemy.x;
    w.step([{ team: 0, cmd: { type: 'move', ids: [enemy.id], x: 40 * TILE, y: 30 * TILE } }]);
    for (let i = 0; i < 50; i++) w.step([]);
    expect(enemy.order.type).toBe('idle');
    expect(Math.abs(enemy.x - x)).toBeLessThan(1000);
  });
});

describe('jang', () => {
  /** Ochiq maydon: markaz yaqinidagi quruqlik tile'i. */
  function openTile(w: World): { tx: number; ty: number } {
    const m = w.map;
    for (let r = 0; r < 20; r++)
      for (let dy = -r; dy <= r; dy++)
        for (let dx = -r; dx <= r; dx++) {
          const cx = (m.w >> 1) + dx;
          const cy = (m.h >> 1) + dy;
          let ok = true;
          for (let y = cy - 3; y <= cy + 3 && ok; y++)
            for (let x = cx - 3; x <= cx + 3 && ok; x++) if (!m.passable('land', x, y)) ok = false;
          if (ok) return { tx: cx, ty: cy };
        }
    throw new Error('ochiq joy yo\'q');
  }

  it("tanklar dushmanni o'ldiradi", () => {
    const w = World.create(setup(21));
    const o = openTile(w);
    const a = w.spawnUnit(0, 'heavy_tank', (o.tx - 2) * TILE + 500, o.ty * TILE + 500);
    const b = w.spawnUnit(1, 'light_tank', (o.tx + 2) * TILE + 500, o.ty * TILE + 500);
    let deaths = 0;
    for (let i = 0; i < 600 && w.entityById(b.id); i++) deaths += w.step([]).filter((e) => e.type === 'death').length;
    expect(w.entityById(b.id)).toBeUndefined();
    expect(w.entityById(a.id)).toBeDefined();
    expect(deaths).toBeGreaterThanOrEqual(1);
  });

  it('zirh zararni kamaytiradi va attack buyrug\'i nishonni quvadi', () => {
    const w = World.create(setup(22));
    const o = openTile(w);
    const a = w.spawnUnit(0, 'light_tank', (o.tx - 4) * TILE + 500, o.ty * TILE + 500);
    const b = w.spawnUnit(1, 'heavy_tank', (o.tx + 3) * TILE + 500, o.ty * TILE + 500);
    w.step([
      { team: 1, cmd: { type: 'stance', ids: [b.id], stance: 'passive' } },
      { team: 0, cmd: { type: 'attack', ids: [a.id], targetId: b.id } },
    ]);
    const hp0 = b.hp;
    for (let i = 0; i < 60; i++) w.step([]);
    expect(b.hp).toBeLessThan(hp0);
    // qat'iy zirh: yengil tank 18 zarar, og'ir tank zirhi 5 => har zarba 13
    const per = armorDamage(DEFS.light_tank.weapon!.damage, DEFS.heavy_tank.armor);
    expect(per).toBe(DEFS.light_tank.weapon!.damage - DEFS.heavy_tank.armor);
    expect((hp0 - b.hp) % per).toBe(0);
    // kichik zarba zirhdan o'tmaydi, lekin kamida 20% (va kamida 1) o'tadi
    expect(armorDamage(6, 5)).toBe(1);
    expect(armorDamage(100, 90)).toBe(20);
    expect(armorDamage(3, 0)).toBe(3);
  });

  it('havo nishoni qoidalari: yer quroli havoga otmaydi, zenit otadi', () => {
    const w = World.create(setup(23));
    const o = openTile(w);
    const g = w.spawnUnit(1, 'gunship', o.tx * TILE + 500, o.ty * TILE + 500);
    const tank = w.spawnUnit(0, 'light_tank', (o.tx - 2) * TILE + 500, o.ty * TILE + 500);
    const inter = w.spawnUnit(0, 'interceptor', (o.tx + 2) * TILE + 500, (o.ty + 2) * TILE + 500);
    w.step([
      { team: 1, cmd: { type: 'stance', ids: [g.id], stance: 'passive' } },
      { team: 0, cmd: { type: 'stance', ids: [inter.id], stance: 'passive' } },
    ]);
    for (let i = 0; i < 100; i++) w.step([]);
    expect(g.hp).toBe(DEFS.gunship.hp); // tank otmaydi
    expect(tank.targetId).toBe(0);
    // qiruvchi (faqat havo) yer birligiga hujum qila olmaydi
    // (endi buyruq qabul qilinadi: otolmasa ham nishonga ergashadi — pastdagi 'buyruqlar' testlari)
    w.step([{ team: 0, cmd: { type: 'attack', ids: [inter.id], targetId: idsOf(w, 1, 'light_tank')[0] } }]);
    expect(inter.order.type).toBe('attack');
    expect(inter.targetId).toBe(0);
    w.step([{ team: 0, cmd: { type: 'stop', ids: [inter.id] } }]);
    // zenit mashinasi vertolyotni uradi
    const aa = w.spawnUnit(0, 'aa_truck', (o.tx + 1) * TILE + 500, (o.ty - 2) * TILE + 500);
    for (let i = 0; i < 400 && w.entityById(g.id); i++) w.step([]);
    expect(w.entityById(g.id)).toBeUndefined();
    expect(w.entityById(aa.id)).toBeDefined();
  });

  it("quruvchi va quruvchi chiqaradigan bino qolmasa o'yinchi yutqazadi, g'olib aniqlanadi", () => {
    const w = World.create(setup(24));
    const hq1 = idsOf(w, 1, 'hq')[0];
    expect(w.winner).toBe(-1);
    // faqat shtab yo'qolsa — quruvchilar bor, o'yin davom etadi
    let ev = w.step([{ team: 1, cmd: { type: 'selfDestruct', ids: [hq1] } }]);
    expect(ev.some((e) => e.type === 'playerDefeated')).toBe(false);
    expect(w.winner).toBe(-1);
    ev = w.step([{ team: 1, cmd: { type: 'selfDestruct', ids: idsOf(w, 1, 'builder') } }]);
    expect(ev.some((e) => e.type === 'playerDefeated' && e.team === 1)).toBe(true);
    expect(w.winner).toBe(0);
    expect(w.players[1].alive).toBe(false);
    expect(idsOf(w, 1).length).toBe(0);
    expect(idsOf(w, 0).length).toBe(5);
  });

  it('bazani jangda vayron qilsa ham g\'alaba', () => {
    const w = World.create(setup(25));
    const hq1 = w.entityById(idsOf(w, 1, 'hq')[0])!;
    // dushman HQ yoniga kuchli guruh
    const ids: number[] = [];
    for (let i = 0; i < 8; i++) ids.push(w.spawnUnit(0, 'heavy_tank', hq1.x + ((i % 4) - 2) * TILE, hq1.y + 3 * TILE + (i >> 2) * TILE).id);
    w.step([{ team: 0, cmd: { type: 'attack', ids, targetId: hq1.id } }]);
    for (let i = 0; i < 4000 && w.winner < 0; i++) w.step([]);
    expect(w.winner).toBe(0);
  });
});

describe("balans mexanikalari", () => {
  /** Markazda 7x7 ochiq quruqlik. */
  function open7(w: World): { tx: number; ty: number } {
    const m = w.map;
    for (let r = 0; r < 25; r++)
      for (let dy = -r; dy <= r; dy++)
        for (let dx = -r; dx <= r; dx++) {
          const cx = (m.w >> 1) + dx;
          const cy = (m.h >> 1) + dy;
          let ok = true;
          for (let y = cy - 3; y <= cy + 3 && ok; y++)
            for (let x = cx - 3; x <= cx + 3 && ok; x++)
              if (!m.passable('land', x, y) || m.occupant[y * m.w + x] !== 0 || m.resourceAt(x, y)) ok = false;
          if (ok) return { tx: cx, ty: cy };
        }
    throw new Error("ochiq joy yo'q");
  }

  it("bir joyga yuborilgan ikki quruvchi yopishib qolmaydi (oraliq >= ra+rb)", () => {
    const w = World.create(setup(31));
    const o = open7(w);
    const a = w.spawnUnit(0, 'builder', (o.tx - 2) * TILE + 500, o.ty * TILE + 500);
    const b = w.spawnUnit(0, 'builder', (o.tx + 2) * TILE + 500, o.ty * TILE + 500);
    w.step([{ team: 0, cmd: { type: 'move', ids: [a.id], x: o.tx * TILE + 500, y: o.ty * TILE + 500 } }]);
    w.step([{ team: 0, cmd: { type: 'move', ids: [b.id], x: o.tx * TILE + 500, y: o.ty * TILE + 500 } }]);
    for (let i = 0; i < 300; i++) w.step([]);
    const d = Math.hypot(a.x - b.x, a.y - b.y);
    expect(d).toBeGreaterThanOrEqual(DEFS.builder.radius * 2);
  });

  it("ekstraktor T2 ga yangilanadi: id saqlanadi, daromad oshadi, narx to'liq olinadi", () => {
    const w = World.create(setup(11));
    const node = w.map.resources.find((r) => r.extractorId === 0)!;
    const ex = w.placeBuilding(0, 'extractor', node.tx, node.ty, true);
    w.step([]);
    const inc0 = w.incomeOf(0);
    const c0 = w.players[0].credits;
    // quruvchi T2 ni oddiy bino kabi qura olmaydi
    expect(DEFS.builder.builds.includes('extractor_t2')).toBe(false);
    w.step([{ team: 0, cmd: { type: 'produce', factoryIds: [ex.id], defId: 'extractor_t2', count: 3 } }]);
    expect(ex.queue.length).toBe(1); // yangilanish navbatda bittadan
    const t0 = w.tick;
    stepUntil(w, (ev) => ev.some((e) => e.type === 'built' && e.id === ex.id), DEFS.extractor_t2.buildTime + 5);
    let incomes = 0;
    for (let t = t0; t < w.tick; t++) if (t > 0 && t % 20 === 0) incomes++;
    expect(w.entityById(ex.id)!.defId).toBe('extractor_t2');
    expect(ex.hp).toBe(DEFS.extractor_t2.hp);
    expect(w.isComplete(ex)).toBe(true);
    expect(w.incomeOf(0)).toBe(inc0 - DEFS.extractor.income + DEFS.extractor_t2.income);
    expect(w.players[0].credits).toBe(c0 + incomes * inc0 - DEFS.extractor_t2.cost);
    expect(node.extractorId).toBe(ex.id);
    // T2 dan keyin boshqa yangilanish yo'q; oddiy zavod bino "ishlab chiqara" olmaydi
    w.step([{ team: 0, cmd: { type: 'produce', factoryIds: [ex.id], defId: 'extractor_t2', count: 1 } }]);
    expect(ex.queue.length).toBe(0);
  });

  it("bombardimonchi binolarga ko'paytirilgan zarar beradi", () => {
    const w = World.create(setup(12));
    const o = open7(w);
    const t = w.placeBuilding(1, 'wall', o.tx, o.ty, true);
    const u = w.spawnUnit(1, 'light_tank', (o.tx + 2) * TILE + 500, o.ty * TILE + 500);
    const bm = w.spawnUnit(0, 'bomber', (o.tx - 6) * TILE + 500, o.ty * TILE + 500);
    w.step([
      { team: 1, cmd: { type: 'stance', ids: [u.id], stance: 'passive' } },
      { team: 0, cmd: { type: 'attack', ids: [bm.id], targetId: t.id } },
    ]);
    stepUntil(w, () => t.hp < DEFS.wall.hp, 400);
    const wb = DEFS.bomber.weapon!;
    expect(DEFS.wall.hp - t.hp).toBe(armorDamage(Math.floor((wb.damage * (wb.vsBuilding ?? 100)) / 100), DEFS.wall.armor));
  });

  it("ta'mirlash maskani yaqin birliklarni davolaydi, quruvchi birlikni ta'mirlaydi", () => {
    const w = World.create(setup(13));
    const o = open7(w);
    const bay = w.placeBuilding(0, 'repair_bay', o.tx - 1, o.ty - 1, true);
    const u = w.spawnUnit(0, 'heavy_tank', (o.tx + 2) * TILE + 500, o.ty * TILE + 500);
    u.hp = 100;
    for (let i = 0; i < 20; i++) w.step([]);
    expect(u.hp).toBeGreaterThan(100);
    expect((bay as unknown as { healTargets: number[] }).healTargets).toContain(u.id);
    // uzoqdagi birlik — davolanmaydi (passiv tiklanish hali boshlanmagan: yaqinda zarar olgan)
    const far = w.spawnUnit(0, 'light_tank', (o.tx + 12) * TILE + 500, o.ty * TILE + 500);
    const hpFar = (far.hp = 50);
    (far as unknown as { hurtAt: number }).hurtAt = w.tick;
    for (let i = 0; i < 20; i++) w.step([]);
    expect(far.hp).toBe(hpFar);
    // quruvchi birlikni ta'mirlaydi (pul to'lab)
    const b = w.spawnUnit(0, 'builder', (o.tx + 9) * TILE + 500, o.ty * TILE + 500);
    const c0 = w.players[0].credits;
    const t0 = w.tick;
    w.step([{ team: 0, cmd: { type: 'repair', ids: [b.id], targetId: far.id } }]);
    for (let i = 0; i < 60; i++) w.step([]);
    let incomes = 0;
    for (let t = t0; t < w.tick; t++) if (t > 0 && t % 20 === 0) incomes++;
    expect(far.hp).toBeGreaterThan(hpFar + 20);
    expect(w.players[0].credits).toBeLessThan(c0 + incomes * w.incomeOf(0));
  });

  it("ta'mirlash maskani qurilishga yordam beradi va binoni ta'mirlaydi (narx odatdagidek)", () => {
    const w = World.create(setup(15));
    const o = open7(w);
    const bay = w.placeBuilding(0, 'repair_bay', o.tx - 3, o.ty - 1, true);
    const site = w.placeBuilding(0, 'turret', o.tx + 1, o.ty, false);
    const c0 = w.players[0].credits;
    const t0 = w.tick;
    stepUntil(w, (ev) => ev.some((e) => e.type === 'built' && e.id === site.id), DEFS.turret.buildTime + 20);
    let incomes = 0;
    for (let t = t0; t < w.tick; t++) if (t > 0 && t % 20 === 0) incomes++;
    expect(w.players[0].credits).toBe(c0 + incomes * w.incomeOf(0) - DEFS.turret.cost);
    // shikastlangan bino ham ta'mirlanadi va nur nishonlarida ko'rinadi
    site.hp = 300;
    for (let i = 0; i < 40; i++) w.step([]);
    expect(site.hp).toBeGreaterThan(300);
    expect((bay as unknown as { healTargets: number[] }).healTargets).toContain(site.id);
  });

  it("passiv tiklanish: 10 s zarar olmagan birlik asta tiklanadi", () => {
    const w = World.create(setup(14));
    const o = open7(w);
    const u = w.spawnUnit(0, 'heavy_tank', o.tx * TILE + 500, o.ty * TILE + 500);
    u.hp = 400;
    (u as unknown as { hurtAt: number }).hurtAt = w.tick;
    for (let i = 0; i < 150; i++) w.step([]);
    expect(u.hp).toBe(400);
    for (let i = 0; i < 200; i++) w.step([]);
    expect(u.hp).toBeGreaterThan(400);
    expect(u.hp).toBeLessThan(450);
  });
});

/** (cx,cy) atrofida [x0..x1]x[y0..y1] (nisbiy tile) to'liq quruqlik bo'lgan markaz. */
function openRect(w: World, x0: number, x1: number, y0: number, y1: number): { tx: number; ty: number } {
  const m = w.map;
  for (let r = 0; r < 25; r++)
    for (let dy = -r; dy <= r; dy++)
      for (let dx = -r; dx <= r; dx++) {
        if (Math.abs(dx) !== r && Math.abs(dy) !== r) continue;
        const cx = (m.w >> 1) + dx;
        const cy = (m.h >> 1) + dy;
        let ok = true;
        for (let y = cy + y0; y <= cy + y1 && ok; y++)
          for (let x = cx + x0; x <= cx + x1 && ok; x++) if (!m.passable('land', x, y)) ok = false;
        if (ok) return { tx: cx, ty: cy };
      }
  throw new Error("ochiq joy yo'q");
}

const at = (t: number) => t * TILE + 500;

describe('buyruqlar', () => {
  it('patrul: 3 nuqtali aylanma marshrut, Shift nuqtani shu buyruqqa qo\'shadi', () => {
    const w = World.create(HUMANS);
    const o = openRect(w, -4, 4, -4, 4);
    const u = w.spawnUnit(0, 'light_tank', at(o.tx - 3), at(o.ty - 3));
    w.step([{ team: 0, cmd: { type: 'patrol', ids: [u.id], x: at(o.tx + 3), y: at(o.ty - 3) } }]);
    w.step([{ team: 0, cmd: { type: 'patrol', ids: [u.id], x: at(o.tx + 3), y: at(o.ty + 3), queued: true } }]);
    expect(u.order.type).toBe('patrol');
    expect(u.orderQueue.length).toBe(0);
    const ord = u.order as { type: 'patrol'; pts: { x: number; y: number }[]; i: number };
    expect(ord.pts.length).toBe(3);
    expect(ord.pts[0]).toEqual({ x: at(o.tx - 3), y: at(o.ty - 3) });
    expect(ord.pts[1]).toEqual({ x: at(o.tx + 3), y: at(o.ty - 3) });
    expect(ord.pts[2]).toEqual({ x: at(o.tx + 3), y: at(o.ty + 3) });
    const seq: number[] = [];
    for (let t = 0; t < 2500 && seq.length < 7; t++) {
      w.step([]);
      for (let k = 0; k < ord.pts.length; k++) {
        const p = ord.pts[k];
        if (Math.abs(u.x - p.x) <= 300 && Math.abs(u.y - p.y) <= 300 && seq[seq.length - 1] !== k) seq.push(k);
      }
    }
    // boshlanish nuqtasidan chiqib: 1 -> 2 -> 0 -> 1 -> 2 -> 0
    const s = seq[0] === 0 ? seq.slice(1) : seq;
    expect(s.slice(0, 6)).toEqual([1, 2, 0, 1, 2, 0]);
    expect(u.order.type).toBe('patrol');
  });

  it('patrul: oxirgi buyruq patrul bo\'lmasa, Shift yangi patrulni navbatga qo\'yadi (oldingi buyruq oxiridan)', () => {
    const w = World.create(HUMANS);
    const o = openRect(w, -4, 4, -4, 4);
    const u = w.spawnUnit(0, 'light_tank', at(o.tx - 3), at(o.ty));
    w.step([{ team: 0, cmd: { type: 'move', ids: [u.id], x: at(o.tx), y: at(o.ty) } }]);
    w.step([{ team: 0, cmd: { type: 'patrol', ids: [u.id], x: at(o.tx + 3), y: at(o.ty), queued: true } }]);
    expect(u.order.type).toBe('move');
    expect(u.orderQueue.length).toBe(1);
    const q = u.orderQueue[0] as { type: 'patrol'; pts: { x: number; y: number }[]; i: number };
    expect(q.type).toBe('patrol');
    expect(q.pts[0]).toEqual({ x: at(o.tx), y: at(o.ty) });
    expect(q.i).toBe(1);
    // patrulda dushman ko'rinsa jang qiladi
    w.step([{ team: 0, cmd: { type: 'patrol', ids: [u.id], x: at(o.tx), y: at(o.ty + 3), queued: true } }]);
    expect(u.orderQueue.length).toBe(1);
    expect(q.pts.length).toBe(3);
    // stop patrulni ham tozalaydi
    w.step([{ team: 0, cmd: { type: 'stop', ids: [u.id] } }]);
    expect(u.order.type).toBe('idle');
    expect(u.orderQueue.length).toBe(0);
  });

  it('attack: otolmaydigan zenit mashinasi tanklar bilan birga yer nishoniga ergashadi', () => {
    const w = World.create(HUMANS);
    const o = openRect(w, -7, 7, -2, 2);
    const t1 = w.spawnUnit(0, 'light_tank', at(o.tx - 6), at(o.ty - 1));
    const t2 = w.spawnUnit(0, 'light_tank', at(o.tx - 6), at(o.ty + 1));
    const aa = w.spawnUnit(0, 'aa_truck', at(o.tx - 7), at(o.ty));
    const b = w.spawnUnit(1, 'heavy_tank', at(o.tx + 6), at(o.ty));
    w.step([
      { team: 1, cmd: { type: 'stance', ids: [b.id], stance: 'passive' } },
      { team: 0, cmd: { type: 'attack', ids: [t1.id, t2.id, aa.id], targetId: b.id } },
    ]);
    expect(aa.order.type).toBe('attack');
    expect(aa.targetId).toBe(0);
    for (let i = 0; i < 250; i++) w.step([]);
    expect(b.hp).toBeLessThan(DEFS.heavy_tank.hp);
    expect(aa.order.type).toBe('attack');
    const d = Math.hypot(aa.x - b.x, aa.y - b.y);
    expect(d).toBeLessThan(4500);
    expect(d).toBeGreaterThan(1500);
    for (let i = 0; i < 1500 && w.entityById(b.id); i++) w.step([]);
    expect(w.entityById(b.id)).toBeUndefined();
    w.step([]);
    expect(aa.order.type).toBe('idle');
  });

  it('stop: turret majburiy nishonni tashlaydi, zavod navbati saqlanadi', () => {
    const w = World.create(HUMANS);
    const o = openRect(w, -3, 6, -3, 3);
    const tur = w.placeBuilding(0, 'turret', o.tx, o.ty, true);
    const near = w.spawnUnit(1, 'heavy_tank', at(o.tx + 3), at(o.ty));
    const far = w.spawnUnit(1, 'heavy_tank', at(o.tx + 5), at(o.ty));
    w.step([
      { team: 1, cmd: { type: 'stance', ids: [near.id, far.id], stance: 'passive' } },
      { team: 0, cmd: { type: 'attack', ids: [tur.id], targetId: far.id } },
    ]);
    for (let i = 0; i < 5; i++) w.step([]);
    expect(tur.order.type).toBe('attack');
    expect(tur.targetId).toBe(far.id);
    w.step([{ team: 0, cmd: { type: 'stop', ids: [tur.id] } }]);
    expect(tur.order.type).toBe('idle');
    expect(tur.targetId).toBe(near.id); // eng yaqinini o'zi tanlaydi
    const hq = w.entityById(idsOf(w, 0, 'hq')[0])!;
    w.step([{ team: 0, cmd: { type: 'produce', factoryIds: [hq.id], defId: 'builder', count: 3 } }]);
    for (let i = 0; i < 10; i++) w.step([]);
    const prog = hq.queue[0].progress;
    w.step([{ team: 0, cmd: { type: 'stop', ids: [hq.id] } }]);
    expect(hq.queue.length).toBe(3);
    expect(hq.queue[0].progress).toBe(prog + 1);
  });

  it("guard: 9 tile'dan uzoqdagi artilleriyaga javob beradi, qo'riqchilar atrofga yoyiladi", () => {
    const w = World.create(HUMANS);
    const o = openRect(w, -3, 12, -2, 2);
    const g = w.spawnUnit(0, 'heavy_tank', at(o.tx - 2), at(o.ty));
    const gs = [
      w.spawnUnit(0, 'light_tank', at(o.tx - 3), at(o.ty - 1)),
      w.spawnUnit(0, 'light_tank', at(o.tx - 3), at(o.ty + 1)),
      w.spawnUnit(0, 'light_tank', at(o.tx - 3), at(o.ty)),
    ];
    w.step([
      { team: 0, cmd: { type: 'stance', ids: [g.id], stance: 'passive' } },
      { team: 0, cmd: { type: 'guard', ids: gs.map((e) => e.id), targetId: g.id } },
    ]);
    for (let i = 0; i < 150; i++) w.step([]);
    // yoyilgan: qo'riqchilar bir-biridan uzoqda
    for (let a = 0; a < gs.length; a++)
      for (let b = a + 1; b < gs.length; b++) expect(Math.hypot(gs[a].x - gs[b].x, gs[a].y - gs[b].y)).toBeGreaterThan(900);
    for (const e of gs) expect(Math.hypot(e.x - g.x, e.y - g.y)).toBeLessThan(3500);
    const art = w.spawnUnit(1, 'artillery', at(o.tx + 11), at(o.ty));
    // artilleriyaga ko'ruvchi kerak: razvedka qo'riqlanayotgan tankni uzoqdan ko'radi
    w.spawnUnit(1, 'scout', at(o.tx + 9), at(o.ty));
    expect(Math.hypot(art.x - g.x, art.y - g.y)).toBeGreaterThan(9000);
    let engaged = false;
    for (let i = 0; i < 2000 && w.entityById(art.id); i++) {
      w.step([]);
      if (gs.some((e) => e.targetId === art.id)) engaged = true;
    }
    expect(engaged).toBe(true);
    expect(w.entityById(art.id)).toBeUndefined();
    for (const e of gs) if (w.entityById(e.id)) expect(e.order.type).toBe('guard');
  });
});

describe('unumdorlik', () => {
  it('~300 birlik, 200 tik — step() tez', () => {
    const w = World.create(setup(31));
    const m = w.map;
    const kinds = ['light_tank', 'heavy_tank', 'scout', 'artillery', 'aa_truck', 'hover', 'gunship'];
    const a: number[] = [];
    const b: number[] = [];
    let k = 0;
    for (let y = 0; y < m.h && (a.length < 150 || b.length < 150); y++)
      for (let x = 0; x < m.w; x++) {
        if (!m.passable('land', x, y)) continue;
        const def = kinds[k++ % kinds.length];
        if (x < m.w / 2 && a.length < 150 && y > m.h / 3) a.push(w.spawnUnit(0, def, x * TILE + 500, y * TILE + 500).id);
        else if (x >= m.w / 2 && b.length < 150 && y < (m.h * 2) / 3) b.push(w.spawnUnit(1, def, x * TILE + 500, y * TILE + 500).id);
      }
    expect(a.length + b.length).toBeGreaterThanOrEqual(300);
    w.step([
      { team: 0, cmd: { type: 'attackMove', ids: a, x: 40 * TILE, y: 30 * TILE } },
      { team: 1, cmd: { type: 'attackMove', ids: b, x: 40 * TILE, y: 30 * TILE } },
    ]);
    const t0 = performance.now();
    for (let i = 0; i < 200; i++) w.step([]);
    const avg = (performance.now() - t0) / 200;
    console.log(`perf: ${avg.toFixed(2)} ms/tick, ${w.entities.length} ob'ekt`);
    expect(avg).toBeLessThan(12);
  });
});

describe('sinov maydoni (sandbox)', () => {
  const sb = (): World =>
    World.create({ seed: 51419, players: [{ team: 0, ai: null }, { team: 1, ai: null }], startCredits: 1000, sandbox: true });

  it("shtab yo'q qilinsa ham jamoa mag'lub bo'lmaydi, g'olib aniqlanmaydi", () => {
    const w = sb();
    const hqs = w.entities.filter((e) => e.defId === 'hq').map((e) => e.id);
    const ev = w.sandboxRemove(hqs);
    expect(ev.filter((e) => e.type === 'death').length).toBe(2);
    for (let i = 0; i < 40; i++) w.step([]);
    expect(w.winner).toBe(-1);
    expect(w.players.every((p) => p.alive)).toBe(true);
    expect(w.entities.some((e) => e.team === 1 && e.defId === 'light_tank')).toBe(true);
  });

  it("texnologiyasiz bino qo'yish, birlikni o'tib bo'ladigan joyga qo'yish, tiklash", () => {
    const w = sb();
    const st = w.map.starts[0];
    let t3 = null;
    for (let r = 4; r < 12 && !t3; r++) t3 = w.sandboxPlaceBuilding(1, 'turret_t3', st.tx + r, st.ty + 4);
    expect(t3?.defId).toBe('turret_t3');
    expect(w.isComplete(t3!)).toBe(true);
    // band joyga ikkinchi marta qo'yib bo'lmaydi
    const tx = Math.floor((t3!.x - 500) / TILE);
    const ty = Math.floor((t3!.y - 500) / TILE);
    expect(w.sandboxPlaceBuilding(1, 'turret', tx, ty)).toBeNull();
    const u = w.sandboxSpawnUnit(0, 'heavy_tank', st.tx * TILE + 500, (st.ty + 3) * TILE + 500)!;
    expect(w.map.passable('land', Math.floor(u.x / TILE), Math.floor(u.y / TILE))).toBe(true);
    u.hp = 10;
    w.sandboxHeal([u.id]);
    expect(u.hp).toBe(DEFS.heavy_tank.hp);
  });

  it('raqib AI ni o\'yin davomida yoqish/o\'chirish', () => {
    const w = sb();
    expect(w.players[1].ai).toBeNull();
    w.sandboxSetAi(1, 'hard');
    expect(w.players[1].ai).toBe('hard');
    for (let i = 0; i < 200; i++) w.step([]);
    w.sandboxSetAi(1, null);
    expect(w.players[1].ai).toBeNull();
  });

  it("oddiy o'yinda shtab va quruvchilarsiz jamoa baribir yutqazadi", () => {
    const w = World.create({ seed: 51419, players: [{ team: 0, ai: null }, { team: 1, ai: null }], startCredits: 1000 });
    w.sandboxRemove(w.entities.filter((e) => (e.defId === 'hq' || e.defId === 'builder') && e.team === 1).map((e) => e.id));
    w.step([]);
    expect(w.winner).toBe(0);
  });
});

describe("ko'p stvolli qurollar", () => {
  it('T3 turret stvollarni navbat bilan ishlatadi (har otishda boshqa stvol)', () => {
    const w = World.create({ seed: 51419, players: [{ team: 0, ai: null }, { team: 1, ai: null }], startCredits: 1000, sandbox: true });
    let tur = null as ReturnType<World['sandboxPlaceBuilding']>;
    for (let d = 0; d < 10 && !tur; d++) tur = w.sandboxPlaceBuilding(0, 'turret_t3', 40 + d, 30);
    w.sandboxSpawnUnit(1, 'heavy_tank', tur!.x + 7000, tur!.y);
    const offs: number[] = [];
    for (let t = 0; t < 80 && offs.length < 6; t++) {
      for (const e of w.step([])) if (e.type === 'shot' && e.src === tur!.id) offs.push(e.y1 - tur!.y);
    }
    const n = DEFS.turret_t3.weapon!.barrels!.length;
    expect(n).toBe(3);
    expect(new Set(offs.slice(0, n)).size).toBe(n); // ketma-ket 3 otish — 3 xil stvol
    expect(offs[n]).toBe(offs[0]); // keyin aylana takrorlanadi
  });
});

describe("ko'ruvchi qoidasi (artilleriya)", () => {
  const setup = (withSpotter: boolean): { shots: number } => {
    const w = World.create({ seed: 51419, players: [{ team: 0, ai: null }, { team: 1, ai: null }], startCredits: 1000, sandbox: true });
    const X = 40000, Y = 30000;
    const art = w.sandboxSpawnUnit(0, 'artillery', X, Y)!;
    // nishon: artilleriya masofasida (13000), lekin uning ko'rishidan (9000) tashqarida
    const tgt = w.sandboxSpawnUnit(1, 'heavy_tank', X + 11500, Y)!;
    if (withSpotter) w.sandboxSpawnUnit(0, 'scout', X + 3000, Y + 3000);
    let shots = 0;
    for (let i = 0; i < 200; i++) for (const e of w.step([])) if (e.type === 'shot' && e.src === art.id) shots++;
    expect(w.entityById(tgt.id)).toBeDefined();
    return { shots };
  };
  it("ko'ruvchisiz ko'rinmas nishonga otmaydi", () => {
    expect(setup(false).shots).toBe(0);
  });
  it("ko'ruvchi bo'lsa — otadi", () => {
    expect(setup(true).shots).toBeGreaterThan(0);
  });
});
