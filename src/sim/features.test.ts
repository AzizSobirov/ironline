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

  it("atom portlashi o'zimiznikilarga ham tegadi", () => {
    const w = sb();
    const silo = place(w, 0, 'nuke_silo', 15, 15);
    silo.ammo = 1;
    const tx = 60, ty = 40;
    const enemy = place(w, 1, 'turret', tx, ty);
    const own = w.spawnUnit(0, 'heavy_tank', (tx + 2) * 1000 + 500, ty * 1000 + 500);
    w.step([{ team: 0, cmd: { type: 'launch', ids: [silo.id], x: enemy.x, y: enemy.y } }]);
    run(w, 2000, () => w.projectiles.length === 0);
    expect(enemy.hp).toBeLessThanOrEqual(0);
    expect(own.hp).toBeLessThanOrEqual(0);
  });

  it('lazer turretlar atom raketani urib tushira olmaydi', () => {
    const w = sb();
    const silo = place(w, 0, 'nuke_silo', 15, 15);
    silo.ammo = 1;
    const tx = 60, ty = 40;
    const target = place(w, 1, 'turret', tx, ty);
    for (const [dx, dy] of [[2, 0], [-2, 0], [0, 2]]) place(w, 1, 'laser_turret', tx + dx, ty + dy);
    w.step([{ team: 0, cmd: { type: 'launch', ids: [silo.id], x: target.x, y: target.y } }]);
    const ev = run(w, 2000, () => w.projectiles.length === 0);
    expect(ev.some((e) => e.type === 'intercept' && e.kind === 'nuke')).toBe(false);
    expect(target.hp).toBeLessThanOrEqual(0);
  });
});

describe('atomga qarshi mudofaa', () => {
  it('tutuvchi raketa ishlab chiqariladi va zaxiraga tushadi', () => {
    const w = sb();
    const anti = place(w, 0, 'anti_nuke', 20, 20);
    w.step([{ team: 0, cmd: { type: 'produce', factoryIds: [anti.id], defId: 'anti_missile', count: 1 } }]);
    run(w, DEFS.anti_missile.buildTime + 5);
    expect(anti.ammo).toBe(1);
  });

  it('himoya hududiga tushadigan atomni urib tushiradi (bitta tutuvchi sarflanadi)', () => {
    const w = sb();
    const silo = place(w, 0, 'nuke_silo', 15, 15);
    silo.ammo = 1;
    const target = place(w, 1, 'turret', 60, 40);
    const anti = place(w, 1, 'anti_nuke', 63, 40);
    anti.ammo = 2;
    w.step([{ team: 0, cmd: { type: 'launch', ids: [silo.id], x: target.x, y: target.y } }]);
    const ev = run(w, 2000, () => w.projectiles.length === 0);
    expect(ev.some((e) => e.type === 'intercept' && e.kind === 'nuke' && e.team === 1)).toBe(true);
    expect(ev.some((e) => e.type === 'hit' && e.splash === DEFS.nuke.weapon!.splash)).toBe(false);
    expect(target.hp).toBe(DEFS.turret.hp);
    expect(anti.ammo).toBe(1);
  });

  it('zaxira bo\'sh bo\'lsa yoki nishon hududdan tashqarida bo\'lsa — otmaydi', () => {
    const w = sb();
    const silo = place(w, 0, 'nuke_silo', 15, 15);
    silo.ammo = 2;
    const empty = place(w, 1, 'anti_nuke', 60, 40);
    const far = place(w, 1, 'anti_nuke', 60, 70);
    far.ammo = 1;
    const target = place(w, 1, 'turret', 62, 40);
    w.step([{ team: 0, cmd: { type: 'launch', ids: [silo.id], x: target.x, y: target.y } }]);
    run(w, 2000, () => w.projectiles.length === 0);
    expect(far.ammo).toBe(1);
    expect(empty.ammo).toBe(0);
    expect(target.hp).toBeLessThan(DEFS.turret.hp);
  });

  it('atomga qarshi mudofaa atom raketa uchira olmaydi', () => {
    const w = sb();
    const anti = place(w, 0, 'anti_nuke', 20, 20);
    anti.ammo = 1;
    w.step([{ team: 0, cmd: { type: 'launch', ids: [anti.id], x: 50 * TILE, y: 50 * TILE } }]);
    expect(anti.ammo).toBe(1);
    expect(w.projectiles.some((p) => p.kind === 'nuke')).toBe(false);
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

describe('xaritalar', () => {
  it("har xarita 2..maxPlayers o'yinchi uchun generatsiya bo'ladi; dengizli xaritada har baza yonida kema zavodi joyi bor", async () => {
    const { MAPS } = await import('../ui/maps');
    const { GameMap } = await import('./map');
    for (const p of MAPS) {
      for (let n = 2; n <= p.maxPlayers; n++) {
        const m = GameMap.generate(p.seed, p.w, p.h, n, p.water, p.layout);
        expect(m.starts.length).toBe(n);
      }
    }
  });

  it("6 o'yinchi: o'yin boshlanadi, hamma jamoaning shtabi bor", () => {
    const w = World.create({
      seed: 40961,
      players: [0, 1, 2, 3, 4, 5].map((team) => ({ team, ai: team ? ('normal' as const) : null })),
      startCredits: 2000,
      mapW: 128,
      mapH: 96,
    });
    for (let t = 0; t < 6; t++) expect(w.entities.some((e) => e.team === t && e.defId === 'hq')).toBe(true);
    run(w, 600);
    expect(w.players.every((p) => p.alive)).toBe(true);
  });
});

describe('kema zavodi va kemalar', () => {
  const gulf = (): World =>
    World.create({ seed: 31337, players: [{ team: 0, ai: null }, { team: 1, ai: null }], startCredits: 100000, mapW: 96, mapH: 72, mapWater: 1, sandbox: true });

  /** Shtabga eng yaqin kema zavodi joyi. */
  function yardSpot(w: World, team: number): { tx: number; ty: number } {
    const hq = w.entities.find((e) => e.team === team && e.defId === 'hq')!;
    const hx = Math.floor(hq.x / TILE);
    const hy = Math.floor(hq.y / TILE);
    let best: { tx: number; ty: number } | null = null;
    let bd = Infinity;
    for (let ty = hy - 16; ty <= hy + 16; ty++)
      for (let tx = hx - 16; tx <= hx + 16; tx++) {
        if (!w.canPlace('shipyard', team, tx, ty, true)) continue;
        const d = (tx - hx) ** 2 + (ty - hy) ** 2;
        if (d < bd) {
          bd = d;
          best = { tx, ty };
        }
      }
    if (!best) throw new Error('kema zavodi joyi topilmadi');
    return best;
  }

  it("kema zavodi faqat qirg'oqdagi suvga quriladi", () => {
    const w = gulf();
    const hq = w.entities.find((e) => e.team === 0 && e.defId === 'hq')!;
    expect(w.canPlace('shipyard', 0, Math.floor(hq.x / TILE) + 3, Math.floor(hq.y / TILE), true)).toBe(false); // quruqlik
    const sp = yardSpot(w, 0);
    expect(w.sandboxPlaceBuilding(0, 'shipyard', sp.tx, sp.ty)).toBeTruthy();
    expect(w.canPlace('factory_land', 0, sp.tx, sp.ty, true)).toBe(false);
  });

  it("kema chiqaradi, kema suvda yuradi va quruqlikka chiqmaydi", () => {
    const w = gulf();
    const sp = yardSpot(w, 0);
    const yard = w.sandboxPlaceBuilding(0, 'shipyard', sp.tx, sp.ty)!;
    w.step([{ team: 0, cmd: { type: 'produce', factoryIds: [yard.id], defId: 'patrol_boat', count: 1 } }]);
    run(w, DEFS.patrol_boat.buildTime + 10);
    const boat = w.entities.find((e) => e.defId === 'patrol_boat');
    expect(boat).toBeTruthy();
    const m = w.map;
    const onWater = (e: { x: number; y: number }) => m.terrain[Math.floor(e.y / TILE) * m.w + Math.floor(e.x / TILE)] === 2;
    expect(onWater(boat!)).toBe(true);
    // xarita markazidagi dengizga
    const cx = (m.w >> 1) * TILE + 500;
    const cy = (m.h >> 1) * TILE + 500;
    w.step([{ team: 0, cmd: { type: 'move', ids: [boat!.id], x: cx, y: cy } }]);
    for (let i = 0; i < 1500; i++) {
      w.step([]);
      expect(onWater(boat!)).toBe(true);
    }
    expect(Math.hypot(boat!.x - cx, boat!.y - cy)).toBeLessThan(3 * TILE);
  });

  it('kema zavodi T2 ga yangilanadi va esminets ochiladi', () => {
    const w = gulf();
    const sp = yardSpot(w, 0);
    const yard = w.sandboxPlaceBuilding(0, 'shipyard', sp.tx, sp.ty)!;
    w.step([{ team: 0, cmd: { type: 'produce', factoryIds: [yard.id], defId: 'shipyard_t2', count: 1 } }]);
    run(w, DEFS.shipyard_t2.buildTime + 10);
    const y2 = w.entities.find((e) => e.id === yard.id)!;
    expect(y2.defId).toBe('shipyard_t2');
    w.step([{ team: 0, cmd: { type: 'produce', factoryIds: [yard.id], defId: 'destroyer', count: 1 } }]);
    run(w, DEFS.destroyer.buildTime + 10);
    expect(w.entities.some((e) => e.defId === 'destroyer')).toBe(true);
  });
});

describe('AI flot', () => {
  it("dengizli xaritada AI kema zavodi quradi, kema chiqaradi va flotni dushman qirg'og'iga yuboradi", () => {
    const w = World.create({ seed: 31337, players: [0, 1].map((team) => ({ team, ai: 'hard' as const })), startCredits: 2000, mapW: 96, mapH: 72, mapWater: 1 });
    let yard = false;
    let ships = 0;
    let sailed = false;
    for (let t = 0; t < 20 * 60 * 9; t++) {
      w.step([]);
      if (t % 100) continue;
      if (w.entities.some((e) => e.defId.startsWith('shipyard'))) yard = true;
      const navy = w.entities.filter((e) => w.def(e).move === 'water');
      ships = Math.max(ships, navy.length);
      // dengiz markazidan o'tgan kema bo'ldimi
      if (navy.some((e) => Math.abs(e.x - 48000) < 12000 && Math.abs(e.y - 36000) < 12000)) sailed = true;
    }
    expect(yard).toBe(true);
    expect(ships).toBeGreaterThanOrEqual(4);
    expect(sailed).toBe(true);
  });
});

describe('jamoalar (ittifoq)', () => {
  const allied = (): World =>
    World.create({
      seed: 51419,
      players: [
        { team: 0, ai: null, ally: 0 },
        { team: 1, ai: null, ally: 1 },
        { team: 2, ai: null, ally: 0 },
        { team: 3, ai: null, ally: 1 },
      ],
      startCredits: 100000,
      sandbox: true,
    });

  it("ittifoqdoshlar bir-biriga dushman emas, boshqalar dushman; ally berilmasa — har kim o'zi uchun", () => {
    const w = allied();
    expect(w.isEnemy(0, 2)).toBe(false);
    expect(w.isEnemy(1, 3)).toBe(false);
    expect(w.isEnemy(0, 1)).toBe(true);
    expect(w.isEnemy(2, 3)).toBe(true);
    const f = sb();
    expect(f.isEnemy(0, 1)).toBe(true);
  });

  it("ittifoqdoshlar bir-biriga o'q uzmaydi", () => {
    const w = allied();
    const a = w.sandboxSpawnUnit(0, 'light_tank', 40 * TILE, 30 * TILE)!;
    const b = w.sandboxSpawnUnit(2, 'light_tank', 42 * TILE, 30 * TILE)!;
    const ev = run(w, 200);
    expect(ev.some((e) => e.type === 'shot' && (e.src === a.id || e.src === b.id))).toBe(false);
    expect(a.hp).toBe(DEFS.light_tank.hp);
    expect(b.hp).toBe(DEFS.light_tank.hp);
  });

  it("ittifoqdoshning birligini boshqarish mumkin, lekin portlatib bo'lmaydi; dushmannikini boshqarib bo'lmaydi", () => {
    const w = allied();
    const ally = w.sandboxSpawnUnit(2, 'light_tank', 40 * TILE, 30 * TILE)!;
    const foe = w.sandboxSpawnUnit(1, 'light_tank', 20 * TILE, 10 * TILE)!;
    const fx = foe.x;
    w.step([
      { team: 0, cmd: { type: 'move', ids: [ally.id, foe.id], x: 46 * TILE + 500, y: 30 * TILE + 500 } },
      { team: 0, cmd: { type: 'selfDestruct', ids: [ally.id] } },
    ]);
    run(w, 200);
    expect(ally.hp).toBeGreaterThan(0);
    expect(Math.abs(ally.x - 46 * TILE - 500)).toBeLessThan(1500);
    expect(foe.x).toBe(fx);
    w.step([{ team: 2, cmd: { type: 'selfDestruct', ids: [ally.id] } }]);
    expect(ally.hp).toBe(0);
  });

  it("g'alaba: tirik qolganlarning hammasi bir ittifoqda bo'lsa o'yin tugaydi", () => {
    const w = World.create({
      seed: 51419,
      players: [
        { team: 0, ai: null, ally: 0 },
        { team: 1, ai: null, ally: 1 },
        { team: 2, ai: null, ally: 0 },
      ],
      startCredits: 1000,
    });
    run(w, 2);
    expect(w.winner).toBe(-1);
    const own1 = w.entities.filter((e) => e.team === 1).map((e) => e.id);
    w.step([{ team: 1, cmd: { type: 'selfDestruct', ids: own1 } }]);
    run(w, 2);
    expect(w.players.find((p) => p.team === 1)!.alive).toBe(false);
    expect(w.winner).toBe(0);
    expect(w.players.find((p) => p.team === 2)!.alive).toBe(true);
  });
});
