import { describe, expect, it } from 'vitest';
import { DEFS } from './defs';
import { TILE } from './math';
import type { SimEvent } from './types';
import { World } from './world';

const sb = (credits = 100000): World =>
  World.create({ seed: 51419, players: [{ team: 0, ai: null }, { team: 1, ai: null }], startCredits: credits, sandbox: true });

/** Ochiq joyga bino qo'yish (atrofda bo'sh tile qidiradi). */
function place(w: World, team: number, defId: string, tx: number, ty: number) {
  for (let r = 0; r < 20; r++)
    for (let dy = -r; dy <= r; dy++)
      for (let dx = -r; dx <= r; dx++) {
        const b = w.sandboxPlaceBuilding(team, defId, tx + dx, ty + dy);
        if (b) return b;
      }
  throw new Error('joy topilmadi');
}

function run(w: World, n: number, stop?: (ev: SimEvent[]) => boolean): SimEvent[] {
  const all: SimEvent[] = [];
  for (let i = 0; i < n; i++) {
    const ev = w.step([]);
    all.push(...ev);
    if (stop && stop(ev)) break;
  }
  return all;
}

describe('lazer qalqon', () => {
  it("lazer turret artilleriya snaryadlarini urib tushiradi, o'zi ob'ektlarga otmaydi", () => {
    const w = sb();
    const tur = place(w, 0, 'laser_turret', 40, 30);
    const wall = place(w, 0, 'wall', 41, 31);
    const art = w.sandboxSpawnUnit(1, 'artillery', tur.x + 11000, tur.y)!;
    w.step([{ team: 1, cmd: { type: 'attack', ids: [art.id], targetId: wall.id } }]);
    const ev = run(w, 600);
    const shots = ev.filter((e) => e.type === 'shot' && e.src === art.id).length;
    const downs = ev.filter((e) => e.type === 'intercept' && e.team === 0).length;
    expect(shots).toBeGreaterThan(3);
    expect(downs).toBeGreaterThanOrEqual(shots - 1);
    expect(wall.hp).toBeGreaterThan(DEFS.wall.hp - 120);
    // turret artilleriyaga otmagan
    expect(art.hp).toBe(DEFS.artillery.hp);
  });

  it('qalqon tanki ham snaryadlarni tushiradi', () => {
    const w = sb();
    const pd = w.sandboxSpawnUnit(0, 'pd_tank', 40 * TILE, 30 * TILE)!;
    const tank = w.sandboxSpawnUnit(0, 'heavy_tank', 40 * TILE, 31 * TILE)!;
    const art = w.sandboxSpawnUnit(1, 'artillery', pd.x + 8500, pd.y)!;
    w.step([{ team: 1, cmd: { type: 'attack', ids: [art.id], targetId: tank.id } }]);
    const ev = run(w, 300);
    expect(ev.some((e) => e.type === 'intercept' && e.team === 0)).toBe(true);
    expect(tank.hp).toBeGreaterThan(0);
  });
});

describe('atom raketa', () => {
  it("stansiya raketa ishlab chiqaradi, uchirilgan raketa bazani vayron qiladi", () => {
    const w = sb();
    const silo = place(w, 0, 'nuke_silo', 20, 20);
    w.step([{ team: 0, cmd: { type: 'produce', factoryIds: [silo.id], defId: 'nuke', count: 1 } }]);
    run(w, DEFS.nuke.buildTime + 5);
    expect(silo.ammo).toBe(1);
    const t = place(w, 1, 'turret_t2', 60, 40);
    const ev = w.step([{ team: 0, cmd: { type: 'launch', ids: [silo.id], x: t.x, y: t.y } }]);
    expect(ev.some((e) => e.type === 'nukeLaunch')).toBe(true);
    expect(silo.ammo).toBe(0);
    run(w, 2000, () => t.hp <= 0 || w.projectiles.length === 0);
    expect(w.entityById(t.id)).toBeUndefined();
  });

  it("navbat zaxira sig'imidan oshmaydi (tayyor + navbat <= stockMax)", () => {
    const w = sb();
    const silo = place(w, 0, 'nuke_silo', 20, 20);
    silo.ammo = DEFS.nuke_silo.stockMax;
    w.step([{ team: 0, cmd: { type: 'produce', factoryIds: [silo.id], defId: 'nuke', count: 1 } }]);
    expect(silo.queue.length).toBe(0);
    silo.ammo = 1;
    w.step([{ team: 0, cmd: { type: 'produce', factoryIds: [silo.id], defId: 'nuke', count: 5 } }]);
    expect(silo.queue.length).toBe(DEFS.nuke_silo.stockMax - 1);
  });

  it('bir nechta lazer turret atom raketani urib tushiradi', () => {
    const w = sb();
    const silo = place(w, 0, 'nuke_silo', 15, 15);
    silo.ammo = 1;
    const tx = 60, ty = 40;
    const target = place(w, 1, 'turret', tx, ty);
    for (const [dx, dy] of [[2, 0], [-2, 0], [0, 2]]) place(w, 1, 'laser_turret', tx + dx, ty + dy);
    w.step([{ team: 0, cmd: { type: 'launch', ids: [silo.id], x: target.x, y: target.y } }]);
    const ev = run(w, 2000, () => w.projectiles.length === 0);
    expect(ev.some((e) => e.type === 'intercept' && e.kind === 'nuke')).toBe(true);
    expect(target.hp).toBe(DEFS.turret.hp);
  });
});

describe('transport va dron', () => {
  it('tanklar transportga chiqadi, boshqa joyga tushadi', () => {
    const w = sb();
    const tr = w.sandboxSpawnUnit(0, 'transport', 40 * TILE, 30 * TILE)!;
    const tanks = [0, 1, 2].map((i) => w.sandboxSpawnUnit(0, 'light_tank', (36 + i) * TILE, 33 * TILE)!);
    const big = w.sandboxSpawnUnit(0, 'mammoth', 44 * TILE, 33 * TILE)!;
    const count0 = w.unitCount(0);
    w.step([{ team: 0, cmd: { type: 'board', ids: [...tanks.map((t) => t.id), big.id], targetId: tr.id } }]);
    run(w, 200, () => tr.cargo.length === 4);
    expect(tr.cargo.length).toBe(4);
    for (const t of tanks) expect(w.entityById(t.id)).toBeUndefined();
    expect(w.unitCount(0)).toBe(count0);
    const dest = { x: 25 * TILE + 500, y: 20 * TILE + 500 };
    w.step([{ team: 0, cmd: { type: 'unload', ids: [tr.id], x: dest.x, y: dest.y } }]);
    run(w, 600, () => tr.cargo.length === 0);
    expect(tr.cargo.length).toBe(0);
    for (const t of [...tanks, big]) {
      const e = w.entityById(t.id)!;
      expect(e).toBeDefined();
      expect(Math.hypot(e.x - dest.x, e.y - dest.y)).toBeLessThan(5 * TILE);
    }
    // id tartibi saqlangan
    const ids = w.entities.map((e) => e.id);
    expect(ids).toEqual([...ids].sort((a, b) => a - b));
  });

  it("sig'imdan ortiq birlik chiqmaydi; urib tushirilsa yuk ham halok bo'ladi", () => {
    const w = sb();
    const tr = w.sandboxSpawnUnit(0, 'transport', 40 * TILE, 30 * TILE)!;
    const ms = [0, 1, 2].map((i) => w.sandboxSpawnUnit(0, 'mammoth', (37 + i * 2) * TILE, 33 * TILE)!);
    w.step([{ team: 0, cmd: { type: 'board', ids: ms.map((m) => m.id), targetId: tr.id } }]);
    run(w, 300);
    expect(tr.cargo.length).toBe(2); // 3 + 3 <= 8, uchinchisi sig'maydi
    const ev = w.step([{ team: 0, cmd: { type: 'selfDestruct', ids: [tr.id] } }]);
    expect(ev.filter((e) => e.type === 'death' && e.defId === 'mammoth').length).toBe(2);
  });

  it("transportdagi quruvchi ham jamoani tirik saqlaydi", () => {
    const w = World.create({ seed: 51419, players: [{ team: 0, ai: null }, { team: 1, ai: null }], startCredits: 1000 });
    const b = w.entities.find((e) => e.team === 1 && e.defId === 'builder')!;
    const tr = w.spawnUnit(1, 'transport', b.x, b.y);
    w.step([{ team: 1, cmd: { type: 'board', ids: [b.id], targetId: tr.id } }]);
    run(w, 60, () => tr.cargo.length === 1);
    expect(tr.cargo.length).toBe(1);
    w.sandboxRemove(w.entities.filter((e) => e.team === 1 && (e.defId === 'hq' || e.defId === 'builder')).map((e) => e.id));
    w.step([]);
    expect(w.winner).toBe(-1);
    w.step([{ team: 1, cmd: { type: 'selfDestruct', ids: [tr.id] } }]);
    w.step([]);
    expect(w.winner).toBe(0);
  });

  it('dron aerodromda chiqadi, qurolsiz va uzoqni ko\'radi', () => {
    expect(DEFS.factory_air.builds).toContain('drone');
    expect(DEFS.drone.weapon).toBeUndefined();
    expect(DEFS.drone.move).toBe('air');
    expect(DEFS.drone.sight).toBeGreaterThan(DEFS.scout.sight);
  });
});
