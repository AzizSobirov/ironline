// Balans ssenariylari: haqiqiy sim (World) ichida deterministik jang/iqtisod tekshiruvlari.
import { describe, expect, it } from 'vitest';
import { DEFS, armorDamage } from './defs';
import { TILE } from './math';
import { Terrain, type GameSetup } from './types';
import { World, type SimEntity } from './world';

function humans(seed: number, credits = 2000): GameSetup {
  return { seed, players: [{ team: 0, ai: null }, { team: 1, ai: null }], startCredits: credits };
}

const at = (t: number) => t * TILE + 500;

/**
 * Xarita markazida keng ochiq maydon (W x H tile) yasaydi: tosh/suv -> quruqlik.
 * Bino va resurs nuqtalariga tegmaydi. Chap-yuqori tile'ni qaytaradi.
 */
function arena(w: World, W = 34, H = 9): { x0: number; y0: number; cy: number } {
  const m = w.map;
  const x0 = (m.w >> 1) - (W >> 1);
  const y0 = (m.h >> 1) - (H >> 1);
  for (let y = y0; y < y0 + H; y++)
    for (let x = x0; x < x0 + W; x++) {
      const i = y * m.w + x;
      if (m.occupant[i] === 0 && m.terrain[i] !== Terrain.Sand) m.terrain[i] = Terrain.Ground;
    }
  return { x0, y0, cy: y0 + (H >> 1) };
}

/** Arena ichida resurs nuqtasi bo'lmagan, bino qo'yish mumkin bo'lgan eng yaqin tile (ustun bo'yicha). */
function placeable(w: World, defId: string, team: number, tx: number, ty: number): { tx: number; ty: number } {
  for (let r = 0; r < 6; r++)
    for (let dy = -r; dy <= r; dy++)
      for (let dx = -r; dx <= r; dx++) {
        if (Math.abs(dx) !== r && Math.abs(dy) !== r) continue;
        if (w.canPlace(defId, team, tx + dx, ty + dy)) return { tx: tx + dx, ty: ty + dy };
      }
  throw new Error('joy topilmadi');
}

function alive(w: World, e: SimEntity): boolean {
  const x = w.entityById(e.id);
  return !!x && x.hp > 0;
}

function run(w: World, ticks: number, until?: () => boolean): void {
  for (let i = 0; i < ticks; i++) {
    w.step([]);
    if (until?.()) return;
  }
}

/** factory_land talab qiladigan narsalar uchun: jamoaga tayyor quruqlik zavodi. */
function unlockLand(w: World, team: number): void {
  const st = w.map.starts[team];
  const p = placeable(w, 'factory_land', team, st.tx + 4, st.ty + 4);
  w.placeBuilding(team, 'factory_land', p.tx, p.ty, true);
}

describe('balans: hisob (dps/ttk)', () => {
  const dps = (id: string, target: string, bld = false) => {
    const wp = DEFS[id].weapon!;
    const raw = bld && wp.vsBuilding ? Math.floor((wp.damage * wp.vsBuilding) / 100) : wp.damage;
    return (armorDamage(raw, DEFS[target].armor) * 20) / wp.cooldown;
  };

  it('masofalar: artilleriya har qanday turretdan uzoqroq otadi', () => {
    for (const id of ['turret', 'turret_t2', 'hq']) expect(DEFS.artillery.weapon!.range).toBeGreaterThan(DEFS[id].weapon!.range + 2000);
  });

  it('kredit zavodi: ekstraktordan sekinroq qoplanadi (>= 70 s), T2 sezilarli ko\'proq beradi', () => {
    expect(DEFS.mint.onResource).toBe(false);
    expect(DEFS.mint.weapon).toBeUndefined();
    expect(DEFS.mint.cost / DEFS.mint.income).toBeGreaterThanOrEqual(70);
    expect(DEFS.extractor.cost / DEFS.extractor.income).toBeLessThan(DEFS.mint.cost / DEFS.mint.income);
    expect(DEFS.mint_t2.income).toBeGreaterThanOrEqual(DEFS.mint.income * 2 - 2);
    expect(DEFS.builder.builds).toContain('mint');
  });

  it("vertolyot binolarga kuchsiz: bitta vertolyot HQ'ni 60 s da yiqita olmaydi", () => {
    expect(dps('gunship', 'hq', true) * 60).toBeLessThan(DEFS.hq.hp / 4);
    // birliklarga esa avvalgidek kuchli
    expect(dps('gunship', 'light_tank')).toBeGreaterThan(30);
  });
});

describe('balans: sim ssenariylari', () => {
  it('(a) 5 vertolyot HQ + 2 zenit bazasiga hujum qiladi -> baza omon, ko\'pchilik vertolyot o\'ladi', () => {
    const w = World.create(humans(101));
    const hq = w.entities.find((e) => e.team === 0 && e.defId === 'hq')!;
    const st = w.map.starts[0];
    const aas: SimEntity[] = [];
    for (const [dx, dy] of [[3, 0], [0, 3]]) {
      const p = placeable(w, 'aa_turret', 0, st.tx + dx, st.ty + dy);
      aas.push(w.placeBuilding(0, 'aa_turret', p.tx, p.ty, true));
    }
    // vertolyotlar 18 tile uzoqdan (xarita markazi tomondan)
    const cx = w.map.w >> 1;
    const cy = w.map.h >> 1;
    const dx = Math.sign(cx - st.tx);
    const dy = Math.sign(cy - st.ty);
    const gs: SimEntity[] = [];
    for (let i = 0; i < 5; i++) gs.push(w.spawnUnit(1, 'gunship', hq.x + dx * 14 * TILE + (i - 2) * 700, hq.y + dy * 10 * TILE));
    w.step([{ team: 1, cmd: { type: 'attackMove', ids: gs.map((g) => g.id), x: hq.x, y: hq.y } }]);
    run(w, 90 * 20, () => gs.every((g) => !alive(w, g)));
    const dead = gs.filter((g) => !alive(w, g)).length;
    expect(alive(w, hq)).toBe(true);
    expect(hq.hp).toBeGreaterThan(DEFS.hq.hp / 2);
    expect(aas.filter((a) => alive(w, a)).length).toBeGreaterThanOrEqual(1);
    expect(dead).toBeGreaterThanOrEqual(4);
  });

  it('(b) 2 yengil tank vs 1 turret -> turret yutadi', () => {
    const w = World.create(humans(102));
    const a = arena(w);
    const p = placeable(w, 'turret', 0, a.x0 + 6, a.cy);
    const tur = w.placeBuilding(0, 'turret', p.tx, p.ty, true);
    const ts = [w.spawnUnit(1, 'light_tank', at(p.tx + 14), at(p.ty - 1)), w.spawnUnit(1, 'light_tank', at(p.tx + 14), at(p.ty + 1))];
    w.step([{ team: 1, cmd: { type: 'attack', ids: ts.map((t) => t.id), targetId: tur.id } }]);
    run(w, 90 * 20, () => !alive(w, tur) || ts.every((t) => !alive(w, t)));
    expect(alive(w, tur)).toBe(true);
    expect(ts.every((t) => !alive(w, t))).toBe(true);
    expect(tur.hp).toBeGreaterThan(DEFS.turret.hp / 3);
  });

  it("(b2) 1 og'ir tank vs 1 turret -> turret ushlab turadi", () => {
    const w = World.create(humans(103));
    const a = arena(w);
    const p = placeable(w, 'turret', 0, a.x0 + 6, a.cy);
    const tur = w.placeBuilding(0, 'turret', p.tx, p.ty, true);
    const h = w.spawnUnit(1, 'heavy_tank', at(p.tx + 14), at(p.ty));
    w.step([{ team: 1, cmd: { type: 'attack', ids: [h.id], targetId: tur.id } }]);
    run(w, 90 * 20, () => !alive(w, tur) || !alive(w, h));
    expect(alive(w, tur)).toBe(true);
    expect(alive(w, h)).toBe(false);
  });

  it("(c) turret -> T2 yangilanishi; 1 og'ir tank vs T2 turret -> turret yutadi", () => {
    const w = World.create(humans(104, 5000));
    unlockLand(w, 0);
    const a = arena(w);
    const p = placeable(w, 'turret', 0, a.x0 + 6, a.cy);
    const tur = w.placeBuilding(0, 'turret', p.tx, p.ty, true);
    w.step([{ team: 0, cmd: { type: 'produce', factoryIds: [tur.id], defId: 'turret_t2', count: 1 } }]);
    run(w, DEFS.turret_t2.buildTime + 5);
    expect(tur.defId).toBe('turret_t2');
    expect(tur.hp).toBe(DEFS.turret_t2.hp);
    const h = w.spawnUnit(1, 'heavy_tank', at(p.tx + 14), at(p.ty));
    w.step([{ team: 1, cmd: { type: 'attack', ids: [h.id], targetId: tur.id } }]);
    run(w, 90 * 20, () => !alive(w, tur) || !alive(w, h));
    expect(alive(w, h)).toBe(false);
    expect(tur.hp).toBeGreaterThan((DEFS.turret_t2.hp * 3) / 4);
  });

  it('(d) artilleriya T2 turretdan uzoqroq otadi va zarar olmasdan yiqitadi', () => {
    const w = World.create(humans(105));
    unlockLand(w, 0);
    const a = arena(w);
    const p = placeable(w, 'turret_t2', 0, a.x0 + 4, a.cy);
    const tur = w.placeBuilding(0, 'turret_t2', p.tx, p.ty, true);
    const art = w.spawnUnit(1, 'artillery', at(p.tx + 24), at(p.ty));
    w.step([{ team: 1, cmd: { type: 'attack', ids: [art.id], targetId: tur.id } }]);
    run(w, 200 * 20, () => !alive(w, tur) || !alive(w, art));
    expect(alive(w, tur)).toBe(false);
    expect(alive(w, art)).toBe(true);
    expect(art.hp).toBe(DEFS.artillery.hp);
  });

  it("(d2) zenit T2 yangilanishi ishlaydi va vertolyotni uzoqdan uradi", () => {
    const w = World.create(humans(106, 5000));
    unlockLand(w, 0);
    const a = arena(w);
    const p = placeable(w, 'aa_turret', 0, a.x0 + 6, a.cy);
    const aa = w.placeBuilding(0, 'aa_turret', p.tx, p.ty, true);
    w.step([{ team: 0, cmd: { type: 'produce', factoryIds: [aa.id], defId: 'aa_turret_t2', count: 1 } }]);
    run(w, DEFS.aa_turret_t2.buildTime + 5);
    expect(aa.defId).toBe('aa_turret_t2');
    const g = w.spawnUnit(1, 'gunship', at(p.tx + 10), at(p.ty));
    w.step([{ team: 1, cmd: { type: 'stance', ids: [g.id], stance: 'passive' } }]);
    run(w, 200);
    expect(g.hp).toBeLessThan(DEFS.gunship.hp);
  });

  it('(e) kredit zavodi: to\'g\'ri daromad, istalgan joyga, T2 yangilanishi daromadni oshiradi', () => {
    const w = World.create(humans(107, 5000));
    const st = w.map.starts[0];
    // talab: quruqlik zavodi
    expect(w.isUnlocked('mint', 0)).toBe(false);
    unlockLand(w, 0);
    expect(w.isUnlocked('mint', 0)).toBe(true);
    const p = placeable(w, 'mint', 0, st.tx - 4, st.ty - 4);
    const inc0 = w.incomeOf(0);
    const mint = w.placeBuilding(0, 'mint', p.tx, p.ty, true);
    w.step([]);
    expect(w.incomeOf(0)).toBe(inc0 + DEFS.mint.income);
    // 10 s da aniq daromad
    const c0 = w.players[0].credits;
    run(w, 200);
    expect(w.players[0].credits - c0).toBe(10 * w.incomeOf(0));
    // yangilanish
    w.step([{ team: 0, cmd: { type: 'produce', factoryIds: [mint.id], defId: 'mint_t2', count: 1 } }]);
    run(w, DEFS.mint_t2.buildTime + 5);
    expect(mint.defId).toBe('mint_t2');
    expect(w.incomeOf(0)).toBe(inc0 + DEFS.mint_t2.income);
  });
});

// ------------------------------------------------------------------ T3 / HQ / zavod yangilanishlari

function produce(w: World, team: number, b: SimEntity, defId: string, count = 1): void {
  w.step([{ team, cmd: { type: 'produce', factoryIds: [b.id], defId, count } }]);
}

/** Yangilanishni buyuradi va tugashini kutadi (navbatdagi oldingi narsalar bilan birga). */
function upgradeTo(w: World, b: SimEntity, defId: string, extra = 0): void {
  produce(w, b.team, b, defId);
  run(w, DEFS[defId].buildTime + extra + 5, () => b.defId === defId);
}

function hasLab(w: World, team: number): SimEntity {
  const st = w.map.starts[team];
  const p = placeable(w, 'lab', team, st.tx - 5, st.ty + 5);
  return w.placeBuilding(team, 'lab', p.tx, p.ty, true);
}

function freeNode(w: World, team: number): { tx: number; ty: number } {
  const st = w.map.starts[team];
  let best: { tx: number; ty: number } | null = null;
  let bd = Infinity;
  for (const r of w.map.resources) {
    if (r.extractorId !== 0 || !w.canPlace('extractor', team, r.tx, r.ty)) continue;
    const d = (r.tx - st.tx) ** 2 + (r.ty - st.ty) ** 2;
    if (d < bd) {
      bd = d;
      best = { tx: r.tx, ty: r.ty };
    }
  }
  if (!best) throw new Error("bo'sh resurs nuqtasi yo'q");
  return best;
}

describe('balans: yangilanish zanjirlari (T1 -> T2 -> T3)', () => {
  const chains: Array<[string, string, string]> = [
    ['extractor', 'extractor_t2', 'extractor_t3'],
    ['turret', 'turret_t2', 'turret_t3'],
    ['aa_turret', 'aa_turret_t2', 'aa_turret_t3'],
    ['mint', 'mint_t2', 'mint_t3'],
    ['repair_bay', 'repair_bay_t2', 'repair_bay_t3'],
    ['factory_land', 'factory_land_t2', 'factory_land_t3'],
    ['factory_air', 'factory_air_t2', 'factory_air_t3'],
  ];
  for (const [t1, t2, t3] of chains) {
    it(`${t1} -> ${t2} -> ${t3}: T3 lab'siz yopiq, lab bilan ochiladi`, () => {
      const w = World.create(humans(201, 50000));
      const st = w.map.starts[0];
      // factory_land zanjirida yagona zavod — o'zi yangilanadi (talablar avlodlari orqali qondirilishi tekshiriladi)
      let b: SimEntity;
      if (t1 === 'factory_land') {
        const p = placeable(w, 'factory_land', 0, st.tx + 4, st.ty + 4);
        b = w.placeBuilding(0, 'factory_land', p.tx, p.ty, true);
      } else {
        unlockLand(w, 0);
        const p = t1 === 'extractor' ? freeNode(w, 0) : placeable(w, t1, 0, st.tx - 4, st.ty - 4);
        b = w.placeBuilding(0, t1, p.tx, p.ty, true);
      }
      const inc0 = w.incomeOf(0) - DEFS[t1].income;
      upgradeTo(w, b, t2);
      expect(b.defId).toBe(t2);
      expect(b.hp).toBe(DEFS[t2].hp);
      expect(w.incomeOf(0)).toBe(inc0 + DEFS[t2].income);
      // lab'siz T3 yopiq: buyruq e'tiborsiz qoldiriladi
      expect(w.isUnlocked(t3, 0)).toBe(false);
      produce(w, 0, b, t3);
      expect(b.queue.length).toBe(0);
      run(w, DEFS[t3].buildTime + 5);
      expect(b.defId).toBe(t2);
      // lab bilan ochiladi
      hasLab(w, 0);
      w.step([]);
      expect(w.isUnlocked(t3, 0)).toBe(true);
      upgradeTo(w, b, t3);
      expect(b.defId).toBe(t3);
      expect(b.hp).toBe(DEFS[t3].hp);
      expect(w.incomeOf(0)).toBe(inc0 + DEFS[t3].income);
      // T3 — oxirgi daraja
      expect(DEFS[t3].builds.some((x) => DEFS[x].upgradeFrom === t3)).toBe(false);
    });
  }

  it("yangilangan quruqlik zavodi 'factory_land' talabini qondiradi (T2 va T3)", () => {
    const w = World.create(humans(202, 50000));
    const st = w.map.starts[0];
    const p = placeable(w, 'factory_land', 0, st.tx + 4, st.ty + 4);
    const f = w.placeBuilding(0, 'factory_land', p.tx, p.ty, true);
    upgradeTo(w, f, 'factory_land_t2');
    expect(f.defId).toBe('factory_land_t2');
    for (const id of ['factory_air', 'lab', 'mint', 'repair_bay', 'turret_t2', 'hq_t2']) expect(w.isUnlocked(id, 0)).toBe(true);
    hasLab(w, 0);
    upgradeTo(w, f, 'factory_land_t3');
    expect(f.defId).toBe('factory_land_t3');
    for (const id of ['factory_air', 'mint', 'repair_bay', 'hq_t2']) expect(w.isUnlocked(id, 0)).toBe(true);
    // T3 zavod yangi va eski birliklarni chiqaradi
    produce(w, 0, f, 'mammoth');
    produce(w, 0, f, 'light_tank');
    expect(f.queue.map((q) => q.defId)).toEqual(['mammoth', 'light_tank']);
    run(w, DEFS.mammoth.buildTime + DEFS.light_tank.buildTime + 40);
    expect(w.entities.some((e) => e.team === 0 && e.defId === 'mammoth')).toBe(true);
  });

  it("T1 zavod yangi birliklarni chiqara olmaydi; T2 zavod navbatidagi birliklar yangilanishdan keyin saqlanadi", () => {
    const w = World.create(humans(203, 50000));
    const st = w.map.starts[0];
    const p = placeable(w, 'factory_land', 0, st.tx + 4, st.ty + 4);
    const f = w.placeBuilding(0, 'factory_land', p.tx, p.ty, true);
    produce(w, 0, f, 'flame_tank');
    expect(f.queue.length).toBe(0);
    produce(w, 0, f, 'light_tank');
    produce(w, 0, f, 'factory_land_t2');
    produce(w, 0, f, 'heavy_tank');
    expect(f.queue.map((q) => q.defId)).toEqual(['light_tank', 'factory_land_t2', 'heavy_tank']);
    run(w, DEFS.light_tank.buildTime + DEFS.factory_land_t2.buildTime + 5, () => f.defId === 'factory_land_t2');
    expect(f.defId).toBe('factory_land_t2');
    expect(f.queue.map((q) => q.defId)).toEqual(['heavy_tank']);
  });
});

describe('balans: HQ yangilanishi', () => {
  it("navbatda quruvchilar bo'lsa ham yangilanadi, quruvchilar saqlanadi; hq_t3 hamon qo'mondon", () => {
    const w = World.create(humans(210, 50000));
    const hq = w.entities.find((e) => e.team === 0 && e.defId === 'hq')!;
    const builders0 = () => w.entities.filter((e) => e.team === 0 && e.defId === 'builder' && e.hp > 0).length;
    const b0 = builders0();
    expect(w.isUnlocked('hq_t2', 0)).toBe(false);
    produce(w, 0, hq, 'hq_t2');
    expect(hq.queue.length).toBe(0);
    unlockLand(w, 0);
    produce(w, 0, hq, 'builder', 2);
    produce(w, 0, hq, 'hq_t2');
    // ikkinchi yangilanish qo'shilmaydi (binoda bittadan)
    produce(w, 0, hq, 'hq_t2');
    produce(w, 0, hq, 'builder');
    expect(hq.queue.map((q) => q.defId)).toEqual(['builder', 'builder', 'hq_t2', 'builder']);
    run(w, 2 * DEFS.builder.buildTime + DEFS.hq_t2.buildTime + 40, () => hq.defId === 'hq_t2');
    expect(hq.defId).toBe('hq_t2');
    expect(builders0()).toBe(b0 + 2);
    // yangilanishdan keyingi quruvchi saqlangan va chiqariladi
    expect(hq.queue.map((q) => q.defId)).toEqual(['builder']);
    run(w, DEFS.builder.buildTime + 40);
    expect(builders0()).toBe(b0 + 3);
    expect(hq.queue.length).toBe(0);
    // hq_t3: lab kerak
    produce(w, 0, hq, 'hq_t3');
    expect(hq.queue.length).toBe(0);
    hasLab(w, 0);
    produce(w, 0, hq, 'builder');
    upgradeTo(w, hq, 'hq_t3', DEFS.builder.buildTime + 20);
    expect(hq.defId).toBe('hq_t3');
    expect(hq.hp).toBe(DEFS.hq_t3.hp);
    expect(DEFS.hq_t3.isCommander).toBe(true);
    // shtab yo'q qilinsa ham quruvchilar bor ekan — o'yin davom etadi
    expect(w.winner).toBe(-1);
    hq.hp = 0;
    run(w, 5);
    expect(w.winner).toBe(-1);
    // quruvchi ham, quruvchi chiqaradigan bino ham qolmasa — mag'lubiyat
    for (const e of w.entities) if (e.team === 0 && (e.d.buildPower > 0 || e.d.builds.includes('builder'))) e.hp = 0;
    run(w, 5);
    expect(w.winner).toBe(1);
  });
});

describe("balans: ta'mirlash maskani darajalari", () => {
  const healCount = (defId: string): number => {
    const w = World.create(humans(220, 50000));
    unlockLand(w, 0);
    hasLab(w, 0);
    const a = arena(w);
    const p = placeable(w, defId, 0, a.x0 + 16, a.cy);
    const bay = w.placeBuilding(0, defId, p.tx, p.ty, true);
    const us: SimEntity[] = [];
    for (let i = 0; i < 14; i++) {
      const u = w.spawnUnit(0, 'light_tank', bay.x + ((i % 7) - 3) * 900, bay.y + (i < 7 ? -1 : 1) * 1800);
      u.hp = 100;
      us.push(u);
    }
    run(w, 10);
    let best = 0;
    for (let i = 0; i < 6; i++) {
      run(w, 10);
      best = Math.max(best, (bay as unknown as { healTargets: number[] }).healTargets.length);
    }
    return best;
  };

  it('T1 bir vaqtda 4 ta, T2 6 ta, T3 10 ta birlikni davolaydi', () => {
    expect(DEFS.repair_bay.healTargets).toBe(4);
    expect(healCount('repair_bay')).toBe(4);
    expect(healCount('repair_bay_t2')).toBe(6);
    expect(healCount('repair_bay_t3')).toBe(10);
  });
});

describe('balans: T3 mudofaa va yangi birliklar', () => {
  it('artilleriya har qanday turretdan (T3 ham) uzoqroq otadi', () => {
    for (const id of ['turret_t2', 'turret_t3']) expect(DEFS.artillery.weapon!.range).toBeGreaterThan(DEFS[id].weapon!.range + 2000);
  });

  it("(f) artilleriya ko'ruvchi bilan T3 turretni zarar olmasdan yiqitadi", () => {
    const w = World.create(humans(230));
    unlockLand(w, 0);
    hasLab(w, 0);
    const a = arena(w);
    const p = placeable(w, 'turret_t3', 0, a.x0 + 4, a.cy);
    const tur = w.placeBuilding(0, 'turret_t3', p.tx, p.ty, true);
    // ko'ruvchi: razvedka turretni ko'radi (sight 11000), lekin uning masofasidan (10000) tashqarida
    w.spawnUnit(1, 'scout', at(p.tx + 11), at(p.ty));
    const art = w.spawnUnit(1, 'artillery', at(p.tx + 26), at(p.ty));
    w.step([{ team: 1, cmd: { type: 'attack', ids: [art.id], targetId: tur.id } }]);
    run(w, 240 * 20, () => !alive(w, tur) || !alive(w, art));
    expect(alive(w, tur)).toBe(false);
    expect(alive(w, art)).toBe(true);
    expect(art.hp).toBe(DEFS.artillery.hp);
  });

  it("(g) T3 turret 3 og'ir tankni yengadi", () => {
    const w = World.create(humans(231));
    unlockLand(w, 0);
    hasLab(w, 0);
    const a = arena(w);
    const p = placeable(w, 'turret_t3', 0, a.x0 + 6, a.cy);
    const tur = w.placeBuilding(0, 'turret_t3', p.tx, p.ty, true);
    const hs = [-1, 0, 1].map((dy) => w.spawnUnit(1, 'heavy_tank', at(p.tx + 16), at(p.ty + dy * 2)));
    w.step([{ team: 1, cmd: { type: 'attack', ids: hs.map((h) => h.id), targetId: tur.id } }]);
    run(w, 120 * 20, () => !alive(w, tur) || hs.every((h) => !alive(w, h)));
    expect(alive(w, tur)).toBe(true);
    expect(hs.every((h) => !alive(w, h))).toBe(true);
  });

  /** Ikki guruh bir-biriga hujum qiladi (attackMove), qaysi tomon tirik qolishini qaytaradi. */
  function duel(seed: number, a: string[], b: string[], gap = 12): { aAlive: SimEntity[]; bAlive: SimEntity[] } {
    const w = World.create(humans(seed));
    const ar = arena(w, 40, 11);
    const ax = ar.x0 + 6;
    const bx = ax + gap;
    const A = a.map((id, i) => w.spawnUnit(0, id, at(ax), at(ar.cy + (i - (a.length >> 1)) * 2)));
    const B = b.map((id, i) => w.spawnUnit(1, id, at(bx), at(ar.cy + (i - (b.length >> 1)) * 2)));
    w.step([
      { team: 0, cmd: { type: 'attackMove', ids: A.map((u) => u.id), x: at(bx), y: at(ar.cy) } },
      { team: 1, cmd: { type: 'attackMove', ids: B.map((u) => u.id), x: at(ax), y: at(ar.cy) } },
    ]);
    run(w, 120 * 20, () => A.every((u) => !alive(w, u)) || B.every((u) => !alive(w, u)));
    return { aAlive: A.filter((u) => alive(w, u)), bAlive: B.filter((u) => alive(w, u)) };
  }

  it('(h) olovli tank 2 yengil tankni yengadi', () => {
    const r = duel(240, ['flame_tank'], ['light_tank', 'light_tank']);
    expect(r.aAlive.length).toBe(1);
    expect(r.bAlive.length).toBe(0);
  });

  it("(h2) olovli tank og'ir tankka (uzoqdan otadi) yutqazadi", () => {
    const r = duel(241, ['flame_tank'], ['heavy_tank']);
    expect(r.aAlive.length).toBe(0);
    expect(r.bAlive.length).toBe(1);
  });

  it("(i) lazer tank og'ir tankni yengadi", () => {
    const r = duel(242, ['laser_tank'], ['heavy_tank']);
    expect(r.aAlive.length).toBe(1);
    expect(r.bAlive.length).toBe(0);
  });

  it("(j) mamont 2 og'ir tankni yengadi", () => {
    const r = duel(243, ['mammoth'], ['heavy_tank', 'heavy_tank']);
    expect(r.aAlive.length).toBe(1);
    expect(r.bAlive.length).toBe(0);
  });

  it('(k) raketa tanki vertolyotlarni urib tushiradi (havo + uzoq masofa)', () => {
    expect(DEFS.missile_tank.weapon!.targetsAir).toBe(true);
    const r = duel(244, ['missile_tank'], ['gunship']);
    expect(r.aAlive.length).toBe(1);
    expect(r.bAlive.length).toBe(0);
    const r2 = duel(245, ['missile_tank', 'missile_tank'], ['gunship', 'gunship']);
    expect(r2.bAlive.length).toBe(0);
    expect(r2.aAlive.length).toBeGreaterThanOrEqual(1);
  });
});
