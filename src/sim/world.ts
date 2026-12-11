// Simulyatsiya: deterministik lockstep dunyo. Faqat butun sonlar, seed'li Rng,
// ob'ektlar har doim id tartibida qayta ishlanadi.
//
// Tik tartibi (World.step):
//   1. buyruqlar (o'yinchi, keyin AI — jamoa tartibida)   2. iqtisod (har 20 tikda daromad)
//   3. fazoviy panjara   4. ishlab chiqarish (zavodlar)   5. xulq-atvor: buyruqlar, qurilish, ta'mir, nishon
//   6. jang (snaryadlar, otish)   7. harakat + itarish   8. o'limlar   9. g'alaba

import { AiController } from './ai';
import { DEFS, armorDamage, cargoSize, type EntityDef, type MoveType, type WeaponDef } from './defs';
import { SpatialGrid } from './grid';
import { GameMap } from './map';
import { Hasher, Rng, TILE, dist, idiv } from './math';
import { findPath, nearestPassable } from './pathfinding';
import {
  Terrain,
  AI_FOCUSES,
  AI_STANCES,
  type AiLevel,
  type AiPlan,
  type Command,
  type Entity,
  type GameSetup,
  type Order,
  type Player,
  type Projectile,
  type SimEvent,
  type Stance,
  type TeamCommand,
  type WorldView,
} from './types';

export type { Command, SimEvent, TeamCommand } from './types';

export const TICKS_PER_SECOND = 20;
export const TICK_MS = 1000 / TICKS_PER_SECOND;

// ------------------------------------------------------------------ sozlamalar
const UNIT_CAP = 150;
const INCOME_PERIOD = TICKS_PER_SECOND;
const NO_CREDITS_THROTTLE = 60; // ~3 s
const UNDER_ATTACK_THROTTLE = 100; // ~5 s
const BUILD_RANGE = 2000; // quruvchi footprint chetidan shu masofada quradi
const REPAIR_RANGE = 1500; // birlikni ta'mirlash masofasi (radiusga qo'shimcha)
const CHASE_EXTRA = 3000; // bo'sh agressiv birlik: range + shuncha masofada nishonni ko'radi
const LEASH = 6000; // bo'sh birlik uyidan shuncha uzoqlashadi
const ATTACK_MOVE_EXTRA = 4000;
const GUARD_FOLLOW = 3000;
const GUARD_RADIUS = 9000; // qo'riqchi shu radiusda (qo'riqlanayotgan ob'ektdan) dushmanga hujum qiladi
const GUARD_ATTACKER_EXTRA = 6000; // oxirgi hujumchi: qo'riqchi sight + shuncha masofagacha (ob'ektdan)
const ATTACKER_MEMORY = 100; // tik: oxirgi hujumchi shuncha vaqt "yangi" hisoblanadi (~5 s)
const FOLLOW_DIST = 3000; // otolmaydigan birlik attack buyrug'ida nishondan shuncha masofada ergashadi
const MAX_PATROL_PTS = 16;
// Qo'riqchilar atrofga yoyilishi uchun 8 yo'nalish (x1000; diagonal ~ 707)
const SPREAD_DIRS: ReadonlyArray<readonly [number, number]> = [
  [1000, 0], [0, 1000], [-1000, 0], [0, -1000], [707, 707], [-707, 707], [-707, -707], [707, -707],
];
const RETARGET_TICKS = 8;
const MAX_BUILDING_RADIUS = 1500;
/** Eng katta ko'rish masofasi (milli-tile) — ko'ruvchi qidirish radiusi uchun. */
const MAX_SIGHT = Math.max(...Object.values(DEFS).map((d) => d.sight));
/** Qurilayotgan bino ko'rish masofasi: footprint yarmi + shuncha (render/fog.ts SITE_SIGHT_EXTRA bilan bir xil). */
const SITE_SIGHT_EXTRA = 1500;
const MAX_UNIT_RADIUS = 800;
const MAX_QUEUE = 30;
const MAX_ORDER_QUEUE = 32;
const STUCK_CHECK = 30; // tik: shu vaqtda deyarli siljimagan yer birligi tiqilgan hisoblanadi
const REPAIR_COST_DIV = 4; // ta'mir narxi: proporsional narxning 25%
// Ta'mir tezligi (hp/tik): hp*buildPower / (max(buildTime,200) * REPAIR_SLOW), [1..REPAIR_MAX] oralig'ida.
// Avval turret ~85 hp/s, HQ ~300 hp/s tiklanardi — quruvchilar bazani yengilmas qilib qo'yardi.
const REPAIR_SLOW = 4;
const REPAIR_MAX = 3;
// Ta'mirlash maskani (healRate > 0 bo'lgan bino): har HEAL_PERIOD tikda eng yaqin healTargets ta birlikni davolaydi.
const HEAL_PERIOD = 10;
// Passiv tiklanish: REGEN_DELAY tik zarar olmagan birlik har 20 tikda maxHp * REGEN_PERMILLE / 1000 (kamida 1) tiklaydi.
const REGEN_DELAY = 200;
const REGEN_PERMILLE = 5;
// Yer birliklari orasida qoldiriladigan bo'shliq (milli-tile): render'da yopishib ko'rinmasin.
const UNIT_GAP = 120;

const ORDER_CODE: Record<Order['type'], number> = {
  idle: 0, move: 1, attackMove: 2, attack: 3, build: 4, repair: 5, guard: 6, patrol: 7, board: 8, unload: 9,
};
/** Birlik transportga shu masofada (radiuslar yig'indisiga qo'shimcha) chiqadi. */
const BOARD_RANGE = 1500;
const DEF_CODE: Record<string, number> = {};
Object.keys(DEFS).forEach((k, i) => (DEF_CODE[k] = i + 1));

/** Ichki ob'ekt: Entity + sim uchun yordamchi maydonlar (render ularni e'tiborsiz qoldiradi). */
export interface SimEntity extends Entity {
  /** Ta'rif. Faqat bino yangilanishida (upgrade) almashadi. */
  d: EntityDef;
  readonly air: boolean;
  readonly building: boolean;
  /** Harakat maqsadi (milli-tile). */
  gx: number;
  gy: number;
  hasGoal: boolean;
  /** Oxirgi harakat tabiiy yakunlandimi (yetib keldi yoki yetib bo'lmadi). */
  arrived: boolean;
  repathAt: number;
  repaths: number;
  stuck: number;
  homeX: number;
  homeY: number;
  retargetAt: number;
  repairAcc: number;
  /** Tiqilib qolishni aniqlash: oxirgi tekshiruv joyi va vaqti. */
  chkX: number;
  chkY: number;
  chkAt: number;
  /** Oxirgi marta zarar olgan tik (passiv tiklanish uchun). */
  hurtAt: number;
  /** Faqat render uchun (hash'ga kirmaydi): ta'mirlash maskani hozir davolayotgan birliklar va binolar id'lari. */
  healTargets: number[];
  /** Ta'mirlash maskani: yordam berayotgan bino (qurilish/ta'mir) id'si, 0 = yo'q. Har HEAL_PERIOD tikda yangilanadi. */
  assistId: number;
  /** Oxirgi marta zarar bergan dushman id'si (0 = yo'q) va o'sha tik. Qo'riqchilar shunga javob beradi. */
  lastAttackerId: number;
  lastAttackedAt: number;
  /** Ko'p stvolli qurol: navbatdagi stvol indeksi. */
  barrel: number;
  /** Oxirgi tikdagi siljish (milli-tile/tik): snaryadlar oldindan mo'ljal olishi uchun. */
  vx: number;
  vy: number;
  /** Transport yuki (sahnadan olingan birliklar). */
  cargo: SimEntity[];
}

/** Ichki snaryad: binolarga zarar ko'paytiruvchisi bilan (render e'tiborsiz qoldiradi). */
interface SimProjectile extends Projectile {
  /** vsBuilding foizi (100 = oddiy). */
  bld: number;
  /** Otgan ob'ekt id'si (oxirgi hujumchini kuzatish uchun). */
  src: number;
}

interface Slot {
  tx: number;
  ty: number;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function tileOf(v: number): number {
  return Math.floor(v / TILE);
}

function isStance(s: unknown): s is Stance {
  return s === 'aggressive' || s === 'hold' || s === 'passive';
}

export class World implements WorldView {
  tick = 0;
  readonly map: GameMap;
  readonly entities: SimEntity[] = [];
  readonly projectiles: SimProjectile[] = [];
  readonly players: Player[] = [];
  winner = -1;
  readonly unitCap = UNIT_CAP;
  readonly seed: number;
  /** Sinov maydoni: g'alaba/mag'lubiyat tekshirilmaydi (GameSetup.sandbox). */
  readonly sandbox: boolean;

  private nextId = 1;
  private nextProjId = 1;
  private rng: Rng;
  private readonly tgrid: SpatialGrid; // barcha tirik ob'ektlar (nishon, portlash)
  private readonly sgrid: SpatialGrid; // faqat birliklar (itarish)
  /** Yer birliklari soni har tile'da (spawn joyi tanlash uchun). */
  private tileCount: Uint16Array;
  private ais: Array<AiController | null> = [];
  private playerByTeam: Array<Player | undefined> = [];
  private lastNoCredits: number[] = [];
  /** Oxirgi hujum signali: [jamoa*2 + (bino ? 1 : 0)] — bino va birlik signallari alohida. */
  private lastUnderAttack: number[] = [];
  private ev: SimEvent[] = [];
  private scratch: number[] = [];
  private spotScratch: number[] = [];
  /** Ko'ruvchi keshi: (nishon id, jamoa) -> ko'rinadimi; har tikda tozalanadi. */
  private spotCache = new Map<number, boolean>();
  private spotTick = -1;
  private aiErrorLogged = false;
  /** Shu tik transportga chiqadigan birliklar va yukini tushiradigan transportlar (xulq-atvordan keyin). */
  private pendingBoard: Array<[SimEntity, SimEntity]> = [];
  private pendingUnload: SimEntity[] = [];

  // keshlar (sim holatidan hosila; hash'ga kirmaydi)
  private dirty = true;
  private incomeCache: number[] = [];
  private unitCountCache: number[] = [];
  private completedCache: Array<Map<string, number>> = [];

  private constructor(setup: GameSetup) {
    this.seed = setup.seed | 0;
    this.sandbox = !!setup.sandbox;
    this.rng = new Rng(this.seed ^ 0x9e3779b9);
    let maxTeam = 0;
    for (const p of setup.players) maxTeam = Math.max(maxTeam, p.team);
    const pc = clamp(Math.max(setup.players.length, maxTeam + 1), 2, 8);
    this.map = GameMap.generate(this.seed, setup.mapW ?? 80, setup.mapH ?? 60, pc, setup.mapWater ?? 0, setup.mapLayout ?? 0);
    this.tgrid = new SpatialGrid(this.map.w * TILE, this.map.h * TILE, 4000);
    this.sgrid = new SpatialGrid(this.map.w * TILE, this.map.h * TILE, 2000);
    this.tileCount = new Uint16Array(this.map.w * this.map.h);
    const sorted = [...setup.players].sort((a, b) => a.team - b.team);
    for (const ps of sorted) {
      if (this.playerByTeam[ps.team]) continue; // takroriy jamoa
      const p: Player = { team: ps.team, ally: (ps.ally ?? ps.team) | 0, ai: ps.ai, credits: setup.startCredits | 0, alive: true };
      this.players.push(p);
      this.playerByTeam[ps.team] = p;
      this.ais[ps.team] = ps.ai ? new AiController(ps.team, ps.ai, (this.seed ^ Math.imul(ps.team + 1, 0x9e3779b1)) >>> 0) : null;
      this.lastNoCredits[ps.team] = -1_000_000;
      this.lastUnderAttack[ps.team * 2] = -1_000_000;
      this.lastUnderAttack[ps.team * 2 + 1] = -1_000_000;
    }
  }

  /** Boshlang'ich holat: setup bir xil bo'lsa dunyo ham bir xil. Son berilsa — 1 odam vs 1 AI. */
  static create(setup: GameSetup | number): World {
    const s: GameSetup =
      typeof setup === 'number'
        ? { seed: setup, players: [{ team: 0, ai: null }, { team: 1, ai: 'normal' }], startCredits: 2000 }
        : setup;
    const w = new World(s);
    const starts = w.map.starts;
    for (const p of w.players) {
      const st = starts[p.team % starts.length];
      const hq = w.placeBuilding(p.team, 'hq', st.tx - 1, st.ty - 1, true);
      for (const id of ['builder', 'builder', 'light_tank', 'light_tank']) {
        const spot = w.spawnSpot(hq, DEFS[id].move);
        if (!spot) continue;
        w.tileCount[spot.ty * w.map.w + spot.tx]++;
        w.spawnUnit(p.team, id, spot.tx * TILE + 500, spot.ty * TILE + 500);
      }
    }
    w.tileCount.fill(0);
    return w;
  }

  // =================================================================== WorldView

  entityById(id: number): SimEntity | undefined {
    const es = this.entities;
    let lo = 0;
    let hi = es.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const v = es[mid].id;
      if (v === id) return es[mid];
      if (v < id) lo = mid + 1;
      else hi = mid - 1;
    }
    return undefined;
  }

  def(e: Entity): EntityDef {
    return (e as SimEntity).d ?? DEFS[e.defId];
  }

  isBuilding(e: Entity): boolean {
    return this.def(e).category === 'building';
  }

  isAir(e: Entity): boolean {
    return this.def(e).move === 'air';
  }

  isComplete(e: Entity): boolean {
    return e.built >= this.def(e).buildTime;
  }

  incomeOf(team: number): number {
    this.recount();
    return this.incomeCache[team] ?? 0;
  }

  unitCount(team: number): number {
    this.recount();
    return this.unitCountCache[team] ?? 0;
  }

  isEnemy(a: number, b: number): boolean {
    if (a === b) return false;
    const pa = this.playerByTeam[a];
    const pb = this.playerByTeam[b];
    return !pa || !pb || pa.ally !== pb.ally;
  }

  isUnlocked(defId: string, team: number): boolean {
    const d = DEFS[defId];
    if (!d) return false;
    if (!d.requires) return true;
    this.recount();
    return (this.completedCache[team]?.get(d.requires) ?? 0) > 0;
  }

  /** ignoreTech — texnologiya talabini tekshirmaslik (sinov maydoni). */
  canPlace(defId: string, team: number, tx: number, ty: number, ignoreTech = false): boolean {
    const d = DEFS[defId];
    if (!d || d.category !== 'building') return false;
    if (!ignoreTech && !this.isUnlocked(defId, team)) return false;
    const m = this.map;
    const s = d.size;
    if (d.onResource && s !== 1) return false;
    for (let y = ty; y < ty + s; y++) {
      for (let x = tx; x < tx + s; x++) {
        if (!m.inBounds(x, y)) return false;
        const i = y * m.w + x;
        const t = m.terrain[i];
        if (d.onWater ? t !== Terrain.Water : t !== Terrain.Ground && t !== Terrain.Sand) return false;
        if (m.occupant[i] !== 0) return false;
        const node = m.resourceAt(x, y);
        if (d.onResource) {
          if (!node || node.extractorId !== 0) return false;
        } else if (node) return false; // resurs nuqtasini oddiy bino bilan to'sib bo'lmaydi
      }
    }
    // kema zavodi: qirg'oqda bo'lishi kerak (quruvchi quruqlikdan yetib borsin), atrofida suv ham bo'lsin (kemalar chiqsin)
    if (d.onWater) {
      let shore = false;
      let sea = false;
      for (let y = ty - 1; y <= ty + s; y++)
        for (let x = tx - 1; x <= tx + s; x++) {
          if ((x >= tx && x < tx + s && y >= ty && y < ty + s) || !m.inBounds(x, y)) continue;
          const t = m.terrain[y * m.w + x];
          if (t === Terrain.Ground || t === Terrain.Sand) shore = true;
          else if (t === Terrain.Water && m.occupant[y * m.w + x] === 0) sea = true;
        }
      if (!shore || !sea) return false;
    }
    return true;
  }

  /** Holat hash'i: desync aniqlash va replay tekshiruvi uchun. */
  hash(): number {
    const h = new Hasher();
    h.add(this.tick);
    h.add(this.winner);
    for (const p of this.players) {
      h.add(p.team);
      h.add(p.ally);
      h.add(p.credits);
      h.add(p.alive ? 1 : 0);
    }
    h.add(this.entities.length);
    for (const e of this.entities) {
      h.add(e.id);
      h.add(e.team);
      h.add(DEF_CODE[e.defId] ?? 0);
      h.add(e.x);
      h.add(e.y);
      h.add(e.hp);
      h.add(e.built);
      h.add(e.cd);
      h.add(e.barrel);
      h.add(e.path.length);
      h.add(ORDER_CODE[e.order.type]);
      if (e.order.type === 'patrol') {
        h.add(e.order.i);
        h.add(e.order.pts.length);
      }
      h.add(e.lastAttackerId);
      h.add(e.orderQueue.length);
      h.add(e.targetId);
      h.add(e.queue.length);
      h.add(e.ammo);
      h.add(e.cargo.length);
      for (const c of e.cargo) {
        h.add(c.id);
        h.add(c.hp);
      }
      if (e.queue.length) {
        h.add(e.queue[0].progress);
        h.add(e.queue[0].paid);
      }
    }
    h.add(this.projectiles.length);
    for (const p of this.projectiles) {
      h.add(p.id);
      h.add(p.x);
      h.add(p.y);
      h.add(p.targetId);
      h.add(p.damage);
      h.add(p.hp);
    }
    return h.digest();
  }

  // =================================================================== tik

  /** Bitta tik. Hamma o'yinchi bir xil buyruqlar bilan chaqirsa, natija bir xil bo'ladi. */
  step(cmds: TeamCommand[]): SimEvent[] {
    const ev: SimEvent[] = [];
    this.ev = ev;
    for (const e of this.entities) {
      e.vx = e.x - e.px;
      e.vy = e.y - e.py;
      e.px = e.x;
      e.py = e.y;
    }
    for (const p of this.projectiles) {
      p.px = p.x;
      p.py = p.y;
    }

    for (const tc of cmds) this.applyCommand(tc.team, tc.cmd);
    this.runAi();
    this.economy();
    this.rebuildGrid();
    this.production();
    this.behavior();
    this.transfers();
    this.combat();
    this.healing();
    this.movement();
    this.separation();
    this.removeDead();
    this.checkVictory();

    this.tick++;
    return ev;
  }

  // =================================================================== sinov maydoni (sandbox)
  // Faqat lokal sinov o'yinida, tiklar orasida chaqiriladi (tarmoq/replay'ga kirmaydi).

  /** Jamoa AI darajasini almashtirish (null — AI o'chiq). */
  sandboxSetAi(team: number, level: AiLevel | null): void {
    const p = this.playerByTeam[team];
    if (!p) return;
    p.ai = level;
    this.ais[team] = level ? new AiController(team, level, (this.seed ^ Math.imul(team + 1, 0x9e3779b1) ^ this.tick) >>> 0) : null;
  }

  /** Birlikni (x,y milli-tile) atrofidagi o'tish mumkin bo'lgan tile'ga qo'yish; joy topilmasa null. */
  sandboxSpawnUnit(team: number, defId: string, x: number, y: number): SimEntity | null {
    const d = DEFS[defId];
    if (!d || d.category !== 'unit') return null;
    const tx = tileOf(x);
    const ty = tileOf(y);
    if (d.move === 'air') return this.spawnUnit(team, defId, clamp(x, 0, this.map.w * TILE - 1), clamp(y, 0, this.map.h * TILE - 1));
    if (this.map.passable(d.move, tx, ty)) return this.spawnUnit(team, defId, x, y);
    const p = nearestPassable(this.map, d.move, tx, ty, 3);
    return p ? this.spawnUnit(team, defId, p[0] * TILE + 500, p[1] * TILE + 500) : null;
  }

  /** Tayyor binoni qo'yish (texnologiya talabisiz); joy bo'lmasa null. */
  sandboxPlaceBuilding(team: number, defId: string, tx: number, ty: number): SimEntity | null {
    if (!this.canPlace(defId, team, tx, ty, true)) return null;
    const e = this.placeBuilding(team, defId, tx, ty, true);
    this.dirty = true;
    return e;
  }

  /** Ob'ektlarni darhol yo'q qilish; o'lim hodisalarini qaytaradi (portlash effekti uchun). */
  sandboxRemove(ids: Iterable<number>): SimEvent[] {
    let any = false;
    for (const id of ids) {
      const e = this.entityById(id);
      if (e && e.hp > 0) {
        e.hp = 0;
        any = true;
      }
    }
    if (!any) return [];
    const prev = this.ev;
    const ev: SimEvent[] = [];
    this.ev = ev;
    this.removeDead();
    this.ev = prev;
    return ev;
  }

  /** To'liq tiklash: hp maksimal, qurilayotgan bino tayyor bo'ladi. */
  sandboxHeal(ids: Iterable<number>): void {
    for (const id of ids) {
      const e = this.entityById(id);
      if (!e || e.hp <= 0) continue;
      e.hp = e.d.hp;
      e.built = e.d.buildTime;
    }
    this.dirty = true;
  }

  // =================================================================== ob'ekt yaratish

  /** Birlik yaratish (x,y milli-tile). Testlar va zavodlar ishlatadi. */
  spawnUnit(team: number, defId: string, x: number, y: number): SimEntity {
    const d = DEFS[defId];
    if (!d || d.category !== 'unit') throw new Error(`Birlik emas: ${defId}`);
    const e = this.makeEntity(team, d, x, y);
    e.built = d.buildTime;
    e.hp = d.hp;
    e.cd = d.weapon ? this.rng.int(d.weapon.cooldown) : 0;
    this.entities.push(e);
    this.dirty = true;
    return e;
  }

  /** Bino joylashtirish (tx,ty — chap-yuqori tile). complete=false — qurilish maydoni (built=0, hp=1). */
  placeBuilding(team: number, defId: string, tx: number, ty: number, complete: boolean): SimEntity {
    const d = DEFS[defId];
    if (!d || d.category !== 'building') throw new Error(`Bino emas: ${defId}`);
    const s = d.size;
    const e = this.makeEntity(team, d, tx * TILE + s * 500, ty * TILE + s * 500);
    e.built = complete ? d.buildTime : 0;
    e.hp = complete ? d.hp : 1;
    this.entities.push(e);
    const m = this.map;
    for (let y = ty; y < ty + s; y++) for (let x = tx; x < tx + s; x++) if (m.inBounds(x, y)) m.occupant[y * m.w + x] = e.id;
    if (d.onResource) {
      const node = m.resourceAt(tx, ty);
      if (node) node.extractorId = e.id;
    }
    this.pushUnitsOff(tx, ty, s);
    this.dirty = true;
    return e;
  }

  private makeEntity(team: number, d: EntityDef, x: number, y: number): SimEntity {
    return {
      id: this.nextId++,
      team,
      defId: d.id,
      d,
      air: d.move === 'air',
      building: d.category === 'building',
      x,
      y,
      hp: d.hp,
      built: 0,
      cd: 0,
      path: [],
      order: { type: 'idle' },
      orderQueue: [],
      stance: 'aggressive',
      targetId: 0,
      queue: [],
      rally: null,
      px: x,
      py: y,
      fx: 0,
      fy: 1,
      gx: x,
      gy: y,
      hasGoal: false,
      arrived: false,
      repathAt: 0,
      repaths: 0,
      stuck: 0,
      homeX: x,
      homeY: y,
      retargetAt: 0,
      repairAcc: 0,
      chkX: x,
      chkY: y,
      chkAt: 0,
      hurtAt: -1_000_000,
      healTargets: [],
      assistId: 0,
      lastAttackerId: 0,
      lastAttackedAt: -1_000_000,
      vx: 0,
      vy: 0,
      barrel: 0,
      ammo: 0,
      cargo: [],
    };
  }

  /** Bino ostida qolgan yer birliklarini eng yaqin bo'sh tile'ga chiqarish. */
  private pushUnitsOff(tx: number, ty: number, s: number): void {
    for (const u of this.entities) {
      if (u.building || u.air || u.hp <= 0) continue;
      const ux = tileOf(u.x);
      const uy = tileOf(u.y);
      if (ux < tx || uy < ty || ux >= tx + s || uy >= ty + s) continue;
      const spot = nearestPassable(this.map, u.d.move, ux, uy, s + 4);
      if (!spot) continue;
      u.x = spot[0] * TILE + 500;
      u.y = spot[1] * TILE + 500;
      u.path = [];
      u.repathAt = this.tick;
    }
  }

  /** Zavod atrofidagi bo'sh tile (halqa bo'yicha, pastki qatordan boshlab). Havo — bino ustida. */
  private spawnSpot(f: SimEntity, move: MoveType): Slot | null {
    const s = f.d.size;
    const tx0 = tileOf(f.x - s * 500);
    const ty0 = tileOf(f.y - s * 500);
    if (move === 'air') return { tx: tileOf(f.x), ty: tileOf(f.y) };
    const m = this.map;
    let fallback: Slot | null = null;
    for (let r = 1; r <= 5; r++) {
      const x0 = tx0 - r;
      const y0 = ty0 - r;
      const x1 = tx0 + s - 1 + r;
      const y1 = ty0 + s - 1 + r;
      // tartib: pastki qator, o'ng ustun, yuqori qator, chap ustun
      const ring: Slot[] = [];
      for (let x = x0; x <= x1; x++) ring.push({ tx: x, ty: y1 });
      for (let y = y1 - 1; y >= y0; y--) ring.push({ tx: x1, ty: y });
      for (let x = x1 - 1; x >= x0; x--) ring.push({ tx: x, ty: y0 });
      for (let y = y0 + 1; y < y1; y++) ring.push({ tx: x0, ty: y });
      for (const c of ring) {
        if (!m.passable(move, c.tx, c.ty)) continue;
        if (this.tileCount[c.ty * m.w + c.tx] === 0) return c;
        if (!fallback) fallback = c;
      }
    }
    return fallback;
  }

  // =================================================================== yordamchilar

  private player(team: number): Player | undefined {
    return this.playerByTeam[team];
  }

  private spend(team: number, amount: number): boolean {
    if (amount <= 0) return true;
    const p = this.player(team);
    if (!p || p.credits < amount) return false;
    p.credits -= amount;
    return true;
  }

  private noCredits(team: number): void {
    if (this.tick - this.lastNoCredits[team] >= NO_CREDITS_THROTTLE) {
      this.lastNoCredits[team] = this.tick;
      this.ev.push({ type: 'notEnoughCredits', team });
    }
  }

  private recount(): void {
    if (!this.dirty) return;
    this.dirty = false;
    const inc: number[] = [];
    const uc: number[] = [];
    const cc: Array<Map<string, number>> = [];
    for (const p of this.players) {
      inc[p.team] = 0;
      uc[p.team] = 0;
      cc[p.team] = new Map();
    }
    for (const e of this.entities) {
      if (e.hp <= 0) continue;
      if (inc[e.team] === undefined) {
        inc[e.team] = 0;
        uc[e.team] = 0;
        cc[e.team] = new Map();
      }
      if (e.building) {
        if (e.built >= e.d.buildTime) {
          inc[e.team] += e.d.income;
          // Yangilangan bino o'z asos binolari o'rnida ham hisoblanadi (factory_land_t3 'factory_land' talabini qondiradi)
          const m = cc[e.team];
          for (let d: EntityDef | undefined = e.d; d; d = d.upgradeFrom ? DEFS[d.upgradeFrom] : undefined) m.set(d.id, (m.get(d.id) ?? 0) + 1);
        }
      } else uc[e.team] += 1 + e.cargo.length;
    }
    this.incomeCache = inc;
    this.unitCountCache = uc;
    this.completedCache = cc;
  }

  private complete(e: SimEntity): boolean {
    return e.built >= e.d.buildTime;
  }

  // =================================================================== buyruqlar

  private applyCommand(team: number, cmd: Command): void {
    if (cmd && typeof cmd === 'object' && cmd.type === 'aiPlan') {
      this.applyAiPlan(team, cmd);
      return;
    }
    const p = this.player(team);
    if (!p || !p.alive || !cmd || typeof cmd !== 'object') return;
    try {
      this.applyCommandInner(team, cmd);
    } catch {
      // noto'g'ri tuzilgan buyruq e'tiborsiz qoldiriladi (hamma mijozda bir xil)
    }
  }

  /**
   * Buyruq beruvchi boshqara oladigan tirik ob'ektlar: o'ziniki va ittifoqdoshlariniki (id tartibida, takrorlarsiz).
   * strict — faqat o'ziniki (o'zini portlatish).
   */
  private own(team: number, ids: unknown, strict = false): SimEntity[] {
    if (!Array.isArray(ids)) return [];
    const sorted = ids.filter((x) => typeof x === 'number').sort((a, b) => a - b);
    const out: SimEntity[] = [];
    let prev = -1;
    for (const id of sorted) {
      if (id === prev) continue;
      prev = id;
      const e = this.entityById(id);
      if (e && e.hp > 0 && (e.team === team || (!strict && !this.isEnemy(team, e.team)))) out.push(e);
    }
    return out;
  }

  private applyCommandInner(team: number, c: Command): void {
    switch (c.type) {
      case 'stop':
        for (const e of this.own(team, c.ids)) {
          e.orderQueue = [];
          e.order = { type: 'idle' };
          e.targetId = 0;
          this.startOrder(e);
        }
        return;
      case 'stance':
        if (!isStance(c.stance)) return;
        for (const e of this.own(team, c.ids)) e.stance = c.stance;
        return;
      case 'move':
      case 'attackMove':
      case 'patrol': {
        const units = this.own(team, c.ids).filter((e) => !e.building);
        if (!units.length) return;
        const slots = this.assignSlots(units, tileOf(c.x), tileOf(c.y));
        const queued = !!c.queued;
        for (let i = 0; i < units.length; i++) {
          const e = units[i];
          const sx = slots[i].tx * TILE + 500;
          const sy = slots[i].ty * TILE + 500;
          let o: Order;
          if (c.type === 'move') o = { type: 'move', x: sx, y: sy, cx: c.x, cy: c.y };
          else if (c.type === 'attackMove') o = { type: 'attackMove', x: sx, y: sy, cx: c.x, cy: c.y };
          else {
            if (queued) {
              // Shift: oxirgi buyruq patrul bo'lsa — marshrutga yangi nuqta qo'shiladi
              const last = e.orderQueue.length ? e.orderQueue[e.orderQueue.length - 1] : e.order;
              if (last.type === 'patrol') {
                if (last.pts.length < MAX_PATROL_PTS) last.pts.push({ x: sx, y: sy });
                continue;
              }
            }
            // yangi marshrut: boshlanish — hozirgi joy (yoki navbatdagi oldingi buyruq tugaydigan joy)
            const from = queued && e.order.type !== 'idle' ? this.orderEnd(e) : { x: e.x, y: e.y };
            o = { type: 'patrol', pts: [from, { x: sx, y: sy }], i: 1 };
          }
          this.issue(e, o, queued);
        }
        return;
      }
      case 'attack': {
        const t = this.entityById(c.targetId);
        if (!t || t.hp <= 0 || !this.isEnemy(team, t.team)) return;
        for (const e of this.own(team, c.ids)) {
          const w = e.d.weapon;
          if (e.building) {
            if (!w || !this.canHit(w, t)) continue;
            if (this.complete(e)) {
              e.order = { type: 'attack', targetId: t.id };
              e.targetId = t.id;
            }
            continue;
          }
          // otolmaydigan birlik ham buyruqni oladi: nishonga ergashadi (attackBehavior)
          this.issue(e, { type: 'attack', targetId: t.id }, !!c.queued);
        }
        return;
      }
      case 'build': {
        const d = DEFS[c.defId];
        if (!d || d.category !== 'building') return;
        const tx = c.tx | 0;
        const ty = c.ty | 0;
        let siteId = 0;
        const occ = this.map.inBounds(tx, ty) ? this.map.occupant[ty * this.map.w + tx] : 0;
        if (occ) {
          const site = this.entityById(occ);
          if (site && this.isSiteFor(site, team, d, tx, ty) && !this.complete(site)) siteId = site.id;
          else return;
        } else if (!this.canPlace(d.id, team, tx, ty)) return;
        for (const e of this.own(team, c.ids)) {
          if (e.building || !e.d.builds.includes(d.id)) continue;
          this.issue(e, { type: 'build', defId: d.id, tx, ty, siteId }, !!c.queued);
        }
        return;
      }
      case 'repair': {
        const t = this.entityById(c.targetId);
        if (!t || t.hp <= 0 || this.isEnemy(team, t.team)) return;
        for (const e of this.own(team, c.ids)) {
          if (e.building || e.d.buildPower <= 0 || e.id === t.id) continue;
          this.issue(e, { type: 'repair', targetId: t.id }, !!c.queued);
        }
        return;
      }
      case 'guard': {
        const t = this.entityById(c.targetId);
        if (!t || t.hp <= 0 || this.isEnemy(team, t.team)) return;
        for (const e of this.own(team, c.ids)) {
          if (e.building || e.id === t.id) continue;
          this.issue(e, { type: 'guard', targetId: t.id }, !!c.queued);
        }
        return;
      }
      case 'produce': {
        const d = DEFS[c.defId];
        if (!d) return;
        // bino faqat yangilanish (upgrade) sifatida: o'z asos binosida, navbatda bittadan
        const upgrade = d.category === 'building';
        if (upgrade && !d.upgradeFrom) return;
        const facs = this.own(team, c.factoryIds).filter(
          (f) => f.building && this.complete(f) && f.d.builds.includes(d.id) && (!upgrade || f.defId === d.upgradeFrom),
        );
        if (!facs.length) return;
        const count = c.count | 0;
        if (count > 0) {
          if (!this.isUnlocked(d.id, team)) return;
          // Yangilanish: binoda bittadan (navbatda boshqa narsalar bo'lishi mumkin — masalan shtabda quruvchilar)
          const hasUpgrade = (f: SimEntity): boolean => f.queue.some((q) => DEFS[q.defId]?.category === 'building');
          for (let i = 0; i < Math.min(upgrade ? 1 : count, MAX_QUEUE); i++) {
            let best: SimEntity | null = null;
            for (const f of facs) {
              if (upgrade && hasUpgrade(f)) continue;
              // raketa: tayyor + navbatdagi zaxira sig'imidan oshmaydi (aks holda navbat abadiy kutib qoladi)
              if (d.category === 'missile' && f.ammo + f.queue.length >= f.d.stockMax) continue;
              if (!best || f.queue.length < best.queue.length) best = f;
            }
            if (!best || best.queue.length >= MAX_QUEUE) break;
            best.queue.push({ defId: d.id, progress: 0, paid: 0 });
          }
        } else if (count < 0) {
          for (let i = 0; i < Math.min(-count, MAX_QUEUE * facs.length); i++) {
            // eng uzun navbatli zavoddan, oxiridan boshlab
            let best: SimEntity | null = null;
            let bestIdx = -1;
            for (const f of facs) {
              let k = -1;
              for (let j = f.queue.length - 1; j >= 0; j--)
                if (f.queue[j].defId === d.id) {
                  k = j;
                  break;
                }
              if (k < 0) continue;
              if (!best || f.queue.length > best.queue.length) {
                best = f;
                bestIdx = k;
              }
            }
            if (!best) break;
            const [item] = best.queue.splice(bestIdx, 1);
            const p = this.player(best.team); // pul zavod egasiga qaytadi (ittifoqdosh bekor qilgan bo'lsa ham)
            if (p) p.credits += item.paid;
          }
        }
        return;
      }
      case 'rally': {
        const x = clamp(c.x | 0, 0, this.map.w * TILE - 1);
        const y = clamp(c.y | 0, 0, this.map.h * TILE - 1);
        for (const f of this.own(team, c.factoryIds)) if (f.building && f.d.builds.length) f.rally = { x, y };
        return;
      }
      case 'selfDestruct':
        // ittifoqdoshning ob'ektini yo'q qilib bo'lmaydi
        for (const e of this.own(team, c.ids, true)) e.hp = 0;
        return;
      case 'board': {
        const t = this.entityById(c.targetId);
        if (!t || t.hp <= 0 || this.isEnemy(team, t.team) || t.d.capacity <= 0) return;
        for (const e of this.own(team, c.ids)) {
          if (e.building || e.id === t.id || cargoSize(e.d) <= 0) continue;
          this.issue(e, { type: 'board', targetId: t.id }, !!c.queued);
        }
        return;
      }
      case 'unload': {
        const x = clamp(c.x | 0, 0, this.map.w * TILE - 1);
        const y = clamp(c.y | 0, 0, this.map.h * TILE - 1);
        for (const e of this.own(team, c.ids)) {
          if (e.building || e.d.capacity <= 0) continue;
          this.issue(e, { type: 'unload', x, y }, !!c.queued);
        }
        return;
      }
      case 'launch': {
        const x = clamp(c.x | 0, 0, this.map.w * TILE - 1);
        const y = clamp(c.y | 0, 0, this.map.h * TILE - 1);
        const silo = this.own(team, c.ids).find((f) => f.building && this.complete(f) && f.ammo > 0 && f.d.builds.includes('nuke'));
        if (silo) this.launchNuke(silo, x, y);
        return;
      }
    }
  }

  private isSiteFor(site: SimEntity, team: number, d: EntityDef, tx: number, ty: number): boolean {
    return (
      !this.isEnemy(site.team, team) &&
      site.defId === d.id &&
      site.x === tx * TILE + d.size * 500 &&
      site.y === ty * TILE + d.size * 500
    );
  }

  /** Guruh harakati uchun formatsiya joylari: (tx,ty) atrofida spiral, har birlik o'z harakat turi bo'yicha. */
  /**
   * Guruh uchun maqsad atrofida bo'sh tile'lar. Boshqa birliklar band qilgan joylar (turganlar — hozirgi
   * tile'i, yo'ldagilar — maqsad tile'i) o'tkazib yuboriladi, aks holda yangi kelganlar ularning ustiga
   * yig'ilib, itarish (separation) olomonni doimiy qimirlatib turardi. Katta birlik (diametri > 1 tile)
   * atrofidagi 3x3 ni egallaydi.
   */
  private assignSlots(units: SimEntity[], tx: number, ty: number): Slot[] {
    const m = this.map;
    tx = clamp(tx, 0, m.w - 1);
    ty = clamp(ty, 0, m.h - 1);
    const takenGround = new Set<number>();
    const takenAir = new Set<number>();
    const big = (u: SimEntity): boolean => u.d.radius > 550;
    const mark = (taken: Set<number>, x: number, y: number, r: number): void => {
      for (let yy = y - r; yy <= y + r; yy++)
        for (let xx = x - r; xx <= x + r; xx++) if (m.inBounds(xx, yy)) taken.add(yy * m.w + xx);
    };
    // maqsad atrofidagi (maxR+1) boshqa birliklar
    const maxR = 15;
    const mine = new Set<number>();
    for (const u of units) mine.add(u.id);
    for (const o of this.entities) {
      if (o.building || o.hp <= 0 || mine.has(o.id)) continue;
      const ox = tileOf(o.hasGoal ? o.gx : o.x);
      const oy = tileOf(o.hasGoal ? o.gy : o.y);
      if (Math.abs(ox - tx) > maxR + 1 || Math.abs(oy - ty) > maxR + 1) continue;
      mark(o.air ? takenAir : takenGround, ox, oy, big(o) ? 1 : 0);
    }
    const out: Slot[] = [];
    for (const u of units) {
      const taken = u.air ? takenAir : takenGround;
      const fp = big(u) ? 1 : 0;
      const free = (x: number, y: number): boolean => {
        for (let yy = y - fp; yy <= y + fp; yy++)
          for (let xx = x - fp; xx <= x + fp; xx++) {
            if (!m.inBounds(xx, yy)) return false;
            const i = yy * m.w + xx;
            if (taken.has(i)) return false;
            // katta birlik uchun qo'shni tile'lar ham o'tish mumkin bo'lsin
            if (!m.passableIdx(u.d.move, i)) return false;
          }
        return true;
      };
      let found: Slot | null = null;
      for (let r = 0; r <= maxR && !found; r++) {
        for (let dy = -r; dy <= r && !found; dy++) {
          for (let dx = -r; dx <= r; dx++) {
            if (Math.abs(dx) !== r && Math.abs(dy) !== r) continue;
            if (!free(tx + dx, ty + dy)) continue;
            found = { tx: tx + dx, ty: ty + dy };
            break;
          }
        }
      }
      if (!found) found = { tx: tileOf(u.x), ty: tileOf(u.y) };
      mark(taken, found.tx, found.ty, fp);
      out.push(found);
    }
    return out;
  }

  private issue(e: SimEntity, o: Order, queued: boolean): void {
    if (queued && e.order.type !== 'idle') {
      if (e.orderQueue.length < MAX_ORDER_QUEUE) e.orderQueue.push(o);
      return;
    }
    if (!queued) e.orderQueue = [];
    e.order = o;
    this.startOrder(e);
  }

  /** Navbatdagi oxirgi buyruq tugaydigan taxminiy joy (navbatli patrul boshlanishi uchun). */
  private orderEnd(e: SimEntity): { x: number; y: number } {
    const o = e.orderQueue.length ? e.orderQueue[e.orderQueue.length - 1] : e.order;
    switch (o.type) {
      case 'move':
      case 'attackMove':
        return { x: o.x, y: o.y };
      case 'patrol': {
        const p = o.pts[o.pts.length - 1];
        return { x: p.x, y: p.y };
      }
      case 'build': {
        const d = DEFS[o.defId];
        const s = d ? d.size : 1;
        return { x: o.tx * TILE + s * 500, y: o.ty * TILE + s * 500 };
      }
      case 'attack':
      case 'repair':
      case 'guard': {
        const t = this.entityById(o.targetId);
        return t ? { x: t.x, y: t.y } : { x: e.x, y: e.y };
      }
      default:
        return { x: e.x, y: e.y };
    }
  }

  private nextOrder(e: SimEntity): void {
    e.order = e.orderQueue.shift() ?? { type: 'idle' };
    this.startOrder(e);
  }

  private startOrder(e: SimEntity): void {
    this.clearGoal(e);
    e.arrived = false;
    const o = e.order;
    switch (o.type) {
      case 'idle':
        e.homeX = e.x;
        e.homeY = e.y;
        break;
      case 'move':
      case 'attackMove':
        this.setGoal(e, o.x, o.y);
        break;
      case 'patrol': {
        if (!o.pts.length) {
          this.nextOrder(e);
          return;
        }
        if (o.i < 0 || o.i >= o.pts.length) o.i = 0;
        const p = o.pts[o.i];
        this.setGoal(e, p.x, p.y);
        break;
      }
      case 'attack':
        e.targetId = o.targetId;
        break;
      case 'unload':
        this.setGoal(e, o.x, o.y);
        break;
      default:
        break; // build/repair/guard/board — maqsad xulq-atvorda hisoblanadi
    }
  }

  // =================================================================== AI

  /** General rejasi: faqat odam o'yinchidan (mag'lub bo'lgan/tomoshabin xost ham yubora oladi), faqat AI jamoasiga. */
  private applyAiPlan(team: number, c: Extract<Command, { type: 'aiPlan' }>): void {
    const sender = this.player(team);
    if (!sender || sender.ai !== null) return;
    const ai = typeof c.ai === 'number' ? this.ais[c.ai] : undefined;
    if (!ai || !AI_STANCES.includes(c.stance) || !AI_FOCUSES.includes(c.focus)) return;
    const target = Number.isInteger(c.target) && this.player(c.target) && this.isEnemy(c.ai, c.target) ? c.target : -1;
    ai.setPlan({ stance: c.stance, focus: c.focus, target }, this.tick);
  }

  /** AI jamoasining xarakteri (uslub nomi) — generalga holat uchun. */
  aiStyleOf(team: number): string {
    return this.ais[team]?.persona.style ?? '';
  }

  /** AI jamoasining joriy general rejasi (UI/generalga holat uchun). */
  aiPlanOf(team: number): AiPlan | null {
    return this.ais[team]?.plan ?? null;
  }

  private runAi(): void {
    for (const p of this.players) {
      const ai = this.ais[p.team];
      if (!ai || !p.alive) continue;
      let cmds: Command[] = [];
      try {
        cmds = ai.think(this) ?? [];
      } catch (err) {
        if (!this.aiErrorLogged) {
          this.aiErrorLogged = true;
          console.error('AI xatosi:', err);
        }
        continue;
      }
      for (const c of cmds) this.applyCommand(p.team, c);
    }
  }

  // =================================================================== iqtisod

  private economy(): void {
    if (this.tick === 0 || this.tick % INCOME_PERIOD !== 0) return;
    for (const p of this.players) {
      if (!p.alive) continue;
      const inc = this.incomeOf(p.team);
      // "Dahshatli" AI: +50% daromad (klassik RTS "brutal" bonusi)
      p.credits += p.ai === 'brutal' ? inc + Math.trunc(inc / 2) : inc;
    }
  }

  // =================================================================== panjara

  private rebuildGrid(): void {
    const es = this.entities;
    this.tgrid.build(es, (i) => es[i].hp <= 0);
    this.tileCount.fill(0);
    const w = this.map.w;
    for (const e of es) {
      if (e.building || e.air || e.hp <= 0) continue;
      const i = tileOf(e.y) * w + tileOf(e.x);
      if (i >= 0 && i < this.tileCount.length && this.tileCount[i] < 65535) this.tileCount[i]++;
    }
  }

  // =================================================================== ishlab chiqarish

  private production(): void {
    const es = this.entities;
    const n = es.length; // shu tikda yaratilganlar keyingi tikda ishlaydi
    for (let k = 0; k < n; k++) {
      const f = es[k];
      if (!f.building || f.hp <= 0 || f.queue.length === 0 || !this.complete(f)) continue;
      const item = f.queue[0];
      const d = DEFS[item.defId];
      if (!d) {
        f.queue.shift();
        continue;
      }
      if (item.progress < d.buildTime) {
        const next = item.progress + 1;
        const need = idiv(d.cost * next, d.buildTime) - item.paid;
        if (!this.spend(f.team, need)) {
          this.noCredits(f.team);
          continue;
        }
        item.paid += need;
        item.progress = next;
      }
      if (item.progress < d.buildTime) continue;
      if (d.category === 'building') {
        this.upgradeBuilding(f, d);
        continue;
      }
      if (d.category === 'missile') {
        if (f.ammo >= f.d.stockMax) continue; // zaxira to'la — kutadi
        f.ammo++;
        f.queue.shift();
        this.ev.push({ type: 'produced', id: f.id, team: f.team, defId: d.id });
        continue;
      }
      if (this.unitCount(f.team) >= this.unitCap) continue; // limitda — kutadi
      const spot = this.spawnSpot(f, d.move);
      if (!spot) continue;
      this.tileCount[spot.ty * this.map.w + spot.tx]++;
      const x = d.move === 'air' ? f.x : spot.tx * TILE + 500;
      const y = d.move === 'air' ? f.y : spot.ty * TILE + 500;
      const u = this.spawnUnit(f.team, d.id, x, y);
      u.fx = 0;
      u.fy = 1;
      f.queue.shift();
      this.ev.push({ type: 'produced', id: u.id, team: u.team, defId: u.defId });
      if (f.rally) {
        // yig'ilish nuqtasi atrofidagi bo'sh joy (hammasi bitta nuqtaga yig'ilmasin)
        const [slot] = this.assignSlots([u], tileOf(f.rally.x), tileOf(f.rally.y));
        const x = slot.tx * TILE + 500;
        const y = slot.ty * TILE + 500;
        this.issue(u, { type: 'move', x, y, cx: f.rally.x, cy: f.rally.y }, false);
      }
    }
  }

  /** Bino yangilanishi: id, joy va navbat saqlanadi; ta'rif almashadi, yo'qotilgan hp saqlanadi. */
  private upgradeBuilding(f: SimEntity, d: EntityDef): void {
    f.queue.shift();
    const lost = f.d.hp - f.hp;
    (f as { defId: string }).defId = d.id;
    f.d = d;
    f.built = d.buildTime;
    f.hp = Math.max(1, d.hp - Math.max(0, lost));
    // Navbatdagi qolganlar hali to'lanmagan: yangi ta'rif qura oladiganlarini saqlaymiz (masalan shtabdagi quruvchilar)
    f.queue = f.queue.filter((q) => d.builds.includes(q.defId));
    this.dirty = true;
    this.ev.push({ type: 'built', id: f.id, team: f.team, defId: d.id });
  }

  // =================================================================== xulq-atvor

  private behavior(): void {
    const es = this.entities;
    const n = es.length;
    for (let k = 0; k < n; k++) {
      const e = es[k];
      if (e.hp <= 0) continue;
      if (e.building) {
        if (e.d.weapon && this.complete(e)) this.buildingBehavior(e);
        continue;
      }
      switch (e.order.type) {
        case 'idle':
          this.idleBehavior(e);
          break;
        case 'move':
          this.moveBehavior(e);
          break;
        case 'attackMove':
        case 'patrol':
          this.attackMoveBehavior(e);
          break;
        case 'attack':
          this.attackBehavior(e);
          break;
        case 'build':
          this.buildBehavior(e);
          break;
        case 'repair':
          this.repairBehavior(e);
          break;
        case 'guard':
          this.guardBehavior(e);
          break;
        case 'board':
          this.boardBehavior(e);
          break;
        case 'unload':
          if (!e.hasGoal) this.pendingUnload.push(e);
          break;
      }
    }
  }

  private buildingBehavior(e: SimEntity): void {
    const w = e.d.weapon!;
    if (e.order.type === 'attack') {
      const t = this.entityById(e.order.targetId);
      if (t && this.validTarget(e, w, t) && this.inRange(e, w, t)) {
        e.targetId = t.id;
        return;
      }
      e.order = { type: 'idle' };
    }
    if (e.stance === 'passive') {
      e.targetId = 0;
      return;
    }
    const t = this.acquire(e, w, w.range);
    e.targetId = t ? t.id : 0;
  }

  private idleBehavior(e: SimEntity): void {
    const w = e.d.weapon;
    if (!w || e.stance === 'passive') {
      e.targetId = 0;
      return;
    }
    if (e.stance === 'hold') {
      const t = this.acquire(e, w, w.range);
      e.targetId = t ? t.id : 0;
      if (e.hasGoal) this.clearGoal(e);
      return;
    }
    const t = this.acquire(e, w, Math.min(Math.max(e.d.sight, w.range), w.range + CHASE_EXTRA));
    const fromHome = dist(e.x, e.y, e.homeX, e.homeY);
    if (t) {
      e.targetId = t.id;
      if (this.inRange(e, w, t)) {
        if (e.hasGoal) this.clearGoal(e);
        return;
      }
      if (fromHome <= LEASH) {
        this.engageMove(e, w, t);
        return;
      }
      e.targetId = 0;
    } else e.targetId = 0;
    // uyga qaytish (yetib bo'lmasa — shu joy yangi uy)
    if (fromHome > 1500 && !e.hasGoal) {
      if (e.arrived && dist(e.gx, e.gy, e.homeX, e.homeY) <= 1500) {
        e.homeX = e.x;
        e.homeY = e.y;
      } else this.setGoal(e, e.homeX, e.homeY);
    }
  }

  private moveBehavior(e: SimEntity): void {
    const w = e.d.weapon;
    if (w && e.stance !== 'passive') {
      const t = this.acquire(e, w, w.range);
      e.targetId = t ? t.id : 0;
    } else e.targetId = 0;
    if (!e.hasGoal) this.nextOrder(e);
  }

  private attackMoveBehavior(e: SimEntity): void {
    const o = e.order;
    let dx: number;
    let dy: number;
    if (o.type === 'attackMove') {
      dx = o.x;
      dy = o.y;
    } else if (o.type === 'patrol') {
      const p = o.pts[o.i];
      if (!p) {
        this.nextOrder(e);
        return;
      }
      dx = p.x;
      dy = p.y;
    } else return;
    const w = e.d.weapon;
    if (w && e.stance !== 'passive') {
      const scan = e.stance === 'hold' ? w.range : Math.min(Math.max(e.d.sight, w.range), w.range + ATTACK_MOVE_EXTRA);
      const t = this.acquire(e, w, scan);
      if (t) {
        e.targetId = t.id;
        if (this.inRange(e, w, t)) {
          if (e.hasGoal) this.clearGoal(e);
          return;
        }
        if (e.stance !== 'hold') {
          this.engageMove(e, w, t);
          return;
        }
      } else e.targetId = 0;
    } else e.targetId = 0;

    const towardDest = dist(e.gx, e.gy, dx, dy) <= 1500;
    if (e.hasGoal) {
      if (!towardDest) this.setGoal(e, dx, dy); // jangdan keyin yo'lga qaytish
      return;
    }
    if (e.arrived && towardDest) {
      if (o.type === 'attackMove') {
        this.nextOrder(e);
        return;
      }
      // keyingi nuqta (oxirgisidan keyin boshiga — aylanma marshrut)
      o.i = (o.i + 1) % o.pts.length;
      const p = o.pts[o.i];
      this.setGoal(e, p.x, p.y);
      return;
    }
    this.setGoal(e, dx, dy);
  }

  private attackBehavior(e: SimEntity): void {
    if (e.order.type !== 'attack') return;
    const w = e.d.weapon;
    const t = this.entityById(e.order.targetId);
    if (!t || t.hp <= 0 || !this.isEnemy(e.team, t.team)) {
      e.targetId = 0;
      this.nextOrder(e);
      return;
    }
    if (!w || !this.canHit(w, t)) {
      this.followBehavior(e, w, t);
      return;
    }
    e.targetId = t.id;
    // Ko'rish masofasidan uzoq otuvchi (artilleriya) nishon ko'rinmaguncha yaqinlashadi
    if (this.inRange(e, w, t) && this.canSee(e, w, t)) {
      if (e.hasGoal) this.clearGoal(e);
      return;
    }
    this.engageMove(e, w, t);
  }

  /**
   * Nishonni ura olmaydigan birlik (qurolsiz yoki havo/yer mos emas) attack buyrug'ida: nishonga
   * ergashadi va FOLLOW_DIST masofada to'xtaydi; quroli bo'lsa, yo'lda o'z masofasidagi mos nishonlarga otadi.
   */
  private followBehavior(e: SimEntity, w: WeaponDef | undefined, t: SimEntity): void {
    if (w && e.stance !== 'passive') {
      const o = this.acquire(e, w, w.range);
      e.targetId = o ? o.id : 0;
    } else e.targetId = 0;
    const d = dist(e.x, e.y, t.x, t.y);
    const near = FOLLOW_DIST + t.d.radius;
    if (d > near) this.chase(e, t.x, t.y);
    else if (e.hasGoal && d <= near - 1000) this.clearGoal(e);
  }

  /** Nishonga yaqinlashish (yoki minRange'dan kichik bo'lsa — uzoqlashish). */
  private engageMove(e: SimEntity, w: WeaponDef, t: SimEntity): void {
    if (w.minRange) {
      const d = dist(e.x, e.y, t.x, t.y);
      if (d < w.minRange) {
        const k = d || 1;
        const back = w.minRange + 1500 - d;
        const ax = d ? e.x + idiv((e.x - t.x) * back, k) : e.x + back;
        const ay = d ? e.y + idiv((e.y - t.y) * back, k) : e.y;
        if (!e.hasGoal || this.tick >= e.repathAt) this.setGoal(e, ax, ay);
        return;
      }
    }
    this.chase(e, t.x, t.y);
  }

  /** Harakatlanuvchi nuqtaga ergashish (yo'l qayta hisoblash cheklangan). */
  private chase(e: SimEntity, x: number, y: number): void {
    if (e.air) {
      this.setGoal(e, x, y);
      return;
    }
    if (!e.hasGoal) {
      if (!e.arrived || this.tick >= e.repathAt) this.setGoal(e, x, y);
      return;
    }
    if (this.tick >= e.repathAt && dist(e.gx, e.gy, x, y) > 1000) this.setGoal(e, x, y);
  }

  /** Footprint to'rtburchagigacha masofa. */
  private rectDist(e: SimEntity, tx: number, ty: number, s: number): number {
    const cx = tx * TILE + s * 500;
    const cy = ty * TILE + s * 500;
    const hx = Math.max(0, Math.abs(e.x - cx) - s * 500);
    const hy = Math.max(0, Math.abs(e.y - cy) - s * 500);
    return dist(0, 0, hx, hy);
  }

  private buildBehavior(e: SimEntity): void {
    const o = e.order;
    if (o.type !== 'build') return;
    e.targetId = 0;
    const d = DEFS[o.defId];
    if (!d) {
      this.nextOrder(e);
      return;
    }
    let site = o.siteId ? this.entityById(o.siteId) : undefined;
    if (o.siteId && (!site || site.hp <= 0)) {
      this.nextOrder(e); // maydon vayron bo'ldi
      return;
    }
    if (site && this.complete(site)) {
      this.nextOrder(e);
      return;
    }
    if (this.rectDist(e, o.tx, o.ty, d.size) > BUILD_RANGE) {
      if (!e.hasGoal) {
        if (e.arrived) {
          this.nextOrder(e); // yetib bo'lmaydi
          return;
        }
        this.setGoal(e, o.tx * TILE + d.size * 500, o.ty * TILE + d.size * 500);
      }
      return;
    }
    if (e.hasGoal) this.clearGoal(e);
    if (!site) {
      const occ = this.map.inBounds(o.tx, o.ty) ? this.map.occupant[o.ty * this.map.w + o.tx] : 0;
      const ex = occ ? this.entityById(occ) : undefined;
      if (ex && ex.hp > 0 && this.isSiteFor(ex, e.team, d, o.tx, o.ty)) {
        site = ex; // boshqa quruvchi allaqachon joylashtirgan — yordamlashamiz
      } else if (this.canPlace(d.id, e.team, o.tx, o.ty)) {
        site = this.placeBuilding(e.team, d.id, o.tx, o.ty, false);
      } else {
        this.nextOrder(e);
        return;
      }
      o.siteId = site.id;
      if (this.complete(site)) {
        this.nextOrder(e);
        return;
      }
    }
    e.fx = site.x - e.x;
    e.fy = site.y - e.y;
    this.constructStep(e, site);
  }

  /** Bir tik qurish: buildPower qo'shiladi, narx proporsional to'lanadi (jami = cost). */
  private constructStep(b: SimEntity, site: SimEntity): void {
    const d = site.d;
    const bt = d.buildTime;
    if (site.built >= bt) return;
    const next = Math.min(bt, site.built + Math.max(1, b.d.buildPower));
    const need = idiv(d.cost * next, bt) - idiv(d.cost * site.built, bt);
    if (!this.spend(b.team, need)) {
      this.noCredits(b.team);
      return;
    }
    const gain = idiv((d.hp - 1) * next, bt) - idiv((d.hp - 1) * site.built, bt);
    site.hp = Math.min(d.hp, site.hp + gain);
    site.built = next;
    if (next >= bt) {
      this.dirty = true;
      this.ev.push({ type: 'built', id: site.id, team: site.team, defId: site.defId });
    }
  }

  private repairBehavior(e: SimEntity): void {
    if (e.order.type !== 'repair') return;
    e.targetId = 0;
    const t = this.entityById(e.order.targetId);
    if (!t || t.hp <= 0 || this.isEnemy(e.team, t.team) || t.id === e.id) {
      this.nextOrder(e);
      return;
    }
    const incomplete = t.building && !this.complete(t);
    if (!incomplete && t.hp >= t.d.hp) {
      this.nextOrder(e);
      return;
    }
    if (!this.repairInRange(e, t)) {
      if (t.building) {
        if (!e.hasGoal) {
          if (e.arrived) {
            this.nextOrder(e); // yetib bo'lmaydi
            return;
          }
          this.setGoal(e, t.x, t.y);
        }
      } else this.chase(e, t.x, t.y);
      return;
    }
    if (e.hasGoal) this.clearGoal(e);
    e.fx = t.x - e.x;
    e.fy = t.y - e.y;
    if (incomplete) this.constructStep(e, t);
    else this.repairStep(e, t);
  }

  private repairInRange(e: SimEntity, t: SimEntity): boolean {
    if (t.building) {
      const s = t.d.size;
      return this.rectDist(e, tileOf(t.x - s * 500), tileOf(t.y - s * 500), s) <= BUILD_RANGE;
    }
    return dist(e.x, e.y, t.x, t.y) <= REPAIR_RANGE + t.d.radius + e.d.radius;
  }

  /** Ta'mir: hp tiklanadi, narx — proporsional narxning 25% (qoldiq bilan aniq hisob). */
  private repairStep(b: SimEntity, t: SimEntity): void {
    const d = t.d;
    const rate = clamp(idiv(d.hp * Math.max(1, b.d.buildPower), Math.max(d.buildTime, 200) * REPAIR_SLOW), 1, REPAIR_MAX);
    const heal = Math.min(rate, d.hp - t.hp);
    if (heal <= 0) return;
    const price = Math.max(d.cost, 200);
    const denom = REPAIR_COST_DIV * d.hp;
    const total = b.repairAcc + price * heal;
    const need = idiv(total, denom);
    if (!this.spend(b.team, need)) {
      this.noCredits(b.team);
      return;
    }
    b.repairAcc = total - need * denom;
    t.hp += heal;
  }

  private guardBehavior(e: SimEntity): void {
    if (e.order.type !== 'guard') return;
    const g = this.entityById(e.order.targetId);
    if (!g || g.hp <= 0 || this.isEnemy(e.team, g.team)) {
      this.nextOrder(e);
      return;
    }
    // quruvchi: qo'riqlanayotgan ob'ektni ta'mirlaydi
    if (e.d.buildPower > 0 && (g.hp < g.d.hp || (g.building && !this.complete(g)))) {
      if (this.repairInRange(e, g)) {
        if (e.hasGoal) this.clearGoal(e);
        if (g.building && !this.complete(g)) this.constructStep(e, g);
        else this.repairStep(e, g);
        return;
      }
    }
    const w = e.d.weapon;
    if (w && e.stance !== 'passive') {
      let t = this.acquire(e, w, Math.min(Math.max(e.d.sight, w.range), w.range + CHASE_EXTRA));
      if (t && dist(t.x, t.y, g.x, g.y) > GUARD_RADIUS) t = null;
      if (!t) {
        // qo'riqlanayotgan ob'ektga uzoqdan hujum qilayotgan dushman (masalan, artilleriya)
        const a = g.lastAttackerId && this.tick - g.lastAttackedAt <= ATTACKER_MEMORY ? this.entityById(g.lastAttackerId) : undefined;
        if (a && this.validTarget(e, w, a) && dist(a.x, a.y, g.x, g.y) <= e.d.sight + GUARD_ATTACKER_EXTRA) t = a;
        // allaqachon quvilayotgan hujumchi: xotira tugaguncha emas, u yaroqli va yaqin ekan davom etamiz
        if (!t && e.targetId) {
          const c = this.entityById(e.targetId);
          if (c && this.validTarget(e, w, c) && c.id === g.lastAttackerId && dist(c.x, c.y, g.x, g.y) <= e.d.sight + GUARD_ATTACKER_EXTRA)
            t = c;
        }
      }
      if (t) {
        e.targetId = t.id;
        if (this.inRange(e, w, t)) {
          if (e.hasGoal) this.clearGoal(e);
        } else if (e.stance !== 'hold') this.engageMove(e, w, t);
        return;
      }
      e.targetId = 0;
    }
    // qo'riqlanayotgan ob'ekt atrofida har qo'riqchi o'z joyida (id bo'yicha yo'nalish)
    const dir = SPREAD_DIRS[e.id % SPREAD_DIRS.length];
    const R = g.d.radius + e.d.radius + 1200;
    const m = this.map;
    let px = clamp(g.x + idiv(dir[0] * R, 1000), 0, m.w * TILE - 1);
    let py = clamp(g.y + idiv(dir[1] * R, 1000), 0, m.h * TILE - 1);
    if (!e.air && !m.passable(e.d.move, tileOf(px), tileOf(py))) {
      px = g.x;
      py = g.y;
    }
    const dg = dist(e.x, e.y, g.x, g.y);
    const near = GUARD_FOLLOW + g.d.radius;
    const dp = dist(e.x, e.y, px, py);
    // yetib bo'lmasa (olomon) va baribir yaqin bo'lsak — qayta-qayta yo'l izlamaymiz
    if (dp > 1500 && !(e.arrived && !e.hasGoal && dg <= near)) this.chase(e, px, py);
    else if (e.hasGoal && dp <= 600) this.clearGoal(e);
  }

  // =================================================================== nishon

  /**
   * Ko'ruvchi qoidasi: o'z ko'rish masofasidan uzoqroq otadigan qurol (artilleriya) faqat jamoaning
   * biror ob'ekti ko'rib turgan nishonga otadi. Qolganlar uchun doim true.
   */
  private canSee(e: SimEntity, w: WeaponDef, t: SimEntity): boolean {
    return w.range <= e.d.sight || this.spotted(e.team, t);
  }

  /** Nishonni jamoaning biror tirik ob'ekti ko'ryaptimi (ko'rish doirasi nishon chetigacha). */
  spotted(team: number, t: SimEntity): boolean {
    if (this.spotTick !== this.tick) {
      this.spotCache.clear();
      this.spotTick = this.tick;
    }
    const key = t.id * 8 + team;
    const hit = this.spotCache.get(key);
    if (hit !== undefined) return hit;
    let seen = false;
    const out = this.spotScratch;
    this.tgrid.query(t.x, t.y, MAX_SIGHT, out);
    const es = this.entities;
    for (let k = 0; k < out.length && !seen; k++) {
      const o = es[out[k]];
      if (this.isEnemy(team, o.team) || o.hp <= 0) continue; // ittifoqdoshlar ko'rgani ham hisob
      const r = o.building && !this.complete(o) ? Math.min(o.d.sight, o.d.size * 500 + SITE_SIGHT_EXTRA) : o.d.sight;
      if (dist(o.x, o.y, t.x, t.y) - t.d.radius <= r) seen = true;
    }
    this.spotCache.set(key, seen);
    return seen;
  }

  private canHit(w: WeaponDef, t: SimEntity): boolean {
    return t.air ? w.targetsAir : w.targetsGround;
  }

  private validTarget(e: SimEntity, w: WeaponDef, t: SimEntity): boolean {
    return t.hp > 0 && this.isEnemy(e.team, t.team) && this.canHit(w, t);
  }

  /** Nishon chetigacha masofa (markaz masofasi - nishon radiusi). */
  private edgeDist(e: SimEntity, t: SimEntity): number {
    const d = dist(e.x, e.y, t.x, t.y) - t.d.radius;
    return d < 0 ? 0 : d;
  }

  private inRange(e: SimEntity, w: WeaponDef, t: SimEntity): boolean {
    if (this.edgeDist(e, t) > w.range) return false;
    if (w.minRange && dist(e.x, e.y, t.x, t.y) < w.minRange) return false;
    return true;
  }

  /**
   * Nishon tanlash: joriy nishon yaroqli va scan ichida bo'lsa saqlanadi (har RETARGET_TICKS da
   * qayta ko'rib chiqiladi), aks holda eng yaqin yaroqli nishon (teng masofada — kichik id).
   */
  private acquire(e: SimEntity, w: WeaponDef, scan: number): SimEntity | null {
    const cur = e.targetId ? this.entityById(e.targetId) : undefined;
    const curOk =
      !!cur &&
      this.validTarget(e, w, cur) &&
      this.edgeDist(e, cur) <= scan &&
      !(w.minRange && dist(e.x, e.y, cur.x, cur.y) < w.minRange) &&
      this.canSee(e, w, cur);
    if (curOk && this.tick < e.retargetAt) return cur!;
    if (!curOk && !e.targetId && this.tick < e.retargetAt) return null;
    e.retargetAt = this.tick + RETARGET_TICKS;
    const found = this.findTarget(e, w, scan);
    return found ?? (curOk ? cur! : null);
  }

  private findTarget(e: SimEntity, w: WeaponDef, scan: number): SimEntity | null {
    const out = this.scratch;
    this.tgrid.query(e.x, e.y, scan + MAX_BUILDING_RADIUS, out);
    const es = this.entities;
    let best: SimEntity | null = null;
    let bestD = 0;
    for (let k = 0; k < out.length; k++) {
      const t = es[out[k]];
      if (t.team === e.team || t.hp <= 0 || !this.isEnemy(e.team, t.team)) continue;
      if (t.air ? !w.targetsAir : !w.targetsGround) continue;
      const cd = dist(e.x, e.y, t.x, t.y);
      if (w.minRange && cd < w.minRange) continue;
      const d = Math.max(0, cd - t.d.radius);
      if (d > scan) continue;
      if (best && (d > bestD || (d === bestD && t.id > best.id))) continue; // ko'rishni faqat nomzodga tekshiramiz
      if (!this.canSee(e, w, t)) continue;
      if (!best || d < bestD || (d === bestD && t.id < best.id)) {
        best = t;
        bestD = d;
      }
    }
    return best;
  }

  // =================================================================== jang

  private combat(): void {
    this.updateProjectiles();
    const es = this.entities;
    const n = es.length;
    let shotDown = false;
    for (let k = 0; k < n; k++) {
      const e = es[k];
      const w = e.d.weapon;
      if (!w || e.hp <= 0) continue;
      if (e.building && !this.complete(e)) continue;
      if (e.cd > 0) e.cd--;
      if (w.antiNuke) {
        if (e.cd === 0 && e.ammo > 0 && e.stance !== 'passive' && this.antiNukeShot(e, w)) e.cd = w.cooldown;
        continue;
      }
      if (w.intercept) {
        if (e.cd === 0 && e.stance !== 'passive' && this.interceptShot(e, w)) {
          e.cd = w.cooldown;
          shotDown = true;
        }
        continue;
      }
      if (e.cd > 0 || !e.targetId) continue;
      const t = this.entityById(e.targetId);
      if (!t || !this.validTarget(e, w, t)) {
        e.targetId = 0;
        continue;
      }
      if (!this.inRange(e, w, t) || !this.canSee(e, w, t)) continue;
      this.fire(e, w, t);
      e.cd = w.cooldown;
    }
    if (shotDown) {
      const ps = this.projectiles;
      let wi = 0;
      for (const p of ps) if (p.hp > 0) ps[wi++] = p;
      ps.length = wi;
    }
  }

  /**
   * Lazer qalqon: masofadagi, o'z hududiga (qalqon masofasi + portlash radiusi) tushadigan dushman
   * snaryadlaridan eng yaqiniga otadi. Atom raketaga otmaydi — uni faqat atomga qarshi mudofaa tutadi.
   * Bir zumda: snaryad joni kamayadi, 0 ga tushsa — havoda portlaydi (zararsiz). true = otdi.
   */
  private interceptShot(e: SimEntity, w: WeaponDef): boolean {
    let best: SimProjectile | null = null;
    let bestD = 0;
    const r = w.range + e.d.radius;
    for (const p of this.projectiles) {
      if (p.hp <= 0 || !this.isEnemy(e.team, p.team)) continue;
      if (p.kind === 'flame' || p.kind === 'laser' || p.kind === 'bullet' || p.kind === 'antinuke' || p.kind === 'nuke') continue;
      const dx = p.x - e.x;
      const dy = p.y - e.y;
      if (dx > r || -dx > r || dy > r || -dy > r) continue;
      const d = dist(e.x, e.y, p.x, p.y);
      if (d > r) continue;
      // faqat o'z hududiga tushadigan snaryadlar (ustidan uchib o'tayotganlar — boshqalarning ishi)
      const reach = w.range + p.splash + 1500;
      const ex = p.tx - e.x;
      const ey = p.ty - e.y;
      if (ex > reach || -ex > reach || ey > reach || -ey > reach || dist(e.x, e.y, p.tx, p.ty) > reach) continue;
      if (best && d >= bestD) continue;
      best = p;
      bestD = d;
    }
    if (!best) return false;
    e.fx = best.x - e.x;
    e.fy = best.y - e.y;
    this.ev.push({ type: 'shot', team: e.team, kind: 'laser', x1: e.x, y1: e.y, x2: best.x, y2: best.y, src: e.id });
    best.hp -= w.damage;
    if (best.hp <= 0) {
      best.hp = 0;
      this.ev.push({ type: 'intercept', team: e.team, x: best.x, y: best.y, kind: best.kind });
    }
    return true;
  }

  /**
   * Atomga qarshi mudofaa: himoya hududiga (w.range) tushadigan va shu radiusga kirib kelgan dushman atom
   * raketasiga tutuvchi raketa uchiradi (zaxiradan bittasi). Boshqa tutuvchi allaqachon quvayotgan atomga
   * otilmaydi. true = uchirdi.
   */
  private antiNukeShot(e: SimEntity, w: WeaponDef): boolean {
    const r = w.range;
    for (const p of this.projectiles) {
      if (p.kind !== 'nuke' || p.hp <= 0 || !this.isEnemy(e.team, p.team)) continue;
      if (dist(e.x, e.y, p.tx, p.ty) > r || dist(e.x, e.y, p.x, p.y) > r) continue;
      let chased = false;
      for (const q of this.projectiles) {
        if (q.kind === 'antinuke' && q.targetId === p.id && !this.isEnemy(e.team, q.team)) {
          chased = true;
          break;
        }
      }
      if (chased) continue;
      e.ammo--;
      e.fx = p.x - e.x;
      e.fy = p.y - e.y;
      this.projectiles.push({
        id: this.nextProjId++,
        team: e.team,
        kind: 'antinuke',
        x: e.x,
        y: e.y,
        px: e.x,
        py: e.y,
        tx: p.x,
        ty: p.y,
        targetId: p.id, // tutuvchi uchun — atom raketaning snaryad id'si
        damage: 0,
        splash: 0,
        speed: w.speed,
        hitsAir: false,
        hitsGround: false,
        hp: 1,
        bld: 100,
        src: e.id,
      });
      this.ev.push({ type: 'shot', team: e.team, kind: 'missile', x1: e.x, y1: e.y, x2: p.x, y2: p.y, src: e.id });
      return true;
    }
    return false;
  }

  /** Atom raketa: stansiyadan nishonga sekin uchadi; faqat atomga qarshi mudofaa urib tushiradi. */
  private launchNuke(silo: SimEntity, x: number, y: number): void {
    const d = DEFS.nuke;
    const w = d.weapon!;
    silo.ammo--;
    silo.fx = x - silo.x;
    silo.fy = y - silo.y;
    this.projectiles.push({
      id: this.nextProjId++,
      team: silo.team,
      kind: 'nuke',
      x: silo.x,
      y: silo.y,
      px: silo.x,
      py: silo.y,
      tx: x,
      ty: y,
      targetId: 0,
      damage: w.damage,
      splash: w.splash,
      speed: w.speed,
      hitsAir: true,
      hitsGround: true,
      hp: d.hp,
      bld: 100,
      src: silo.id,
    });
    this.ev.push({ type: 'nukeLaunch', team: silo.team, x, y, sx: silo.x, sy: silo.y });
  }

  // =================================================================== transport

  /** Yer birligi: transportga yaqinlashadi; yetib kelsa — shu tikning oxirida ichiga chiqadi. */
  private boardBehavior(e: SimEntity): void {
    if (e.order.type !== 'board') return;
    const t = this.entityById(e.order.targetId);
    if (!t || t.hp <= 0 || this.isEnemy(e.team, t.team) || this.cargoFree(t) < cargoSize(e.d)) {
      this.nextOrder(e);
      return;
    }
    e.targetId = 0;
    const d = dist(e.x, e.y, t.x, t.y);
    if (d <= t.d.radius + e.d.radius + BOARD_RANGE) {
      if (e.hasGoal) this.clearGoal(e);
      this.pendingBoard.push([e, t]);
      return;
    }
    this.chase(e, t.x, t.y);
  }

  private cargoFree(t: SimEntity): number {
    let used = 0;
    for (const c of t.cargo) used += cargoSize(c.d);
    return t.d.capacity - used;
  }

  /** Transportga chiqish va yuk tushirish (sahnadagi ro'yxat xulq-atvor siklidan keyin o'zgaradi). */
  private transfers(): void {
    const changed = this.pendingBoard.length > 0 || this.pendingUnload.length > 0;
    if (!changed) return;
    this.transfersInner();
    // ro'yxat o'zgargan bo'lishi mumkin — panjara indekslari eskiradi (jang va davolash shu tikda uni ishlatadi)
    this.rebuildGrid();
  }

  private transfersInner(): void {
    if (this.pendingBoard.length) {
      const gone = new Set<number>();
      for (const [e, t] of this.pendingBoard) {
        if (e.hp <= 0 || t.hp <= 0 || gone.has(e.id)) continue;
        if (this.cargoFree(t) < cargoSize(e.d)) {
          this.nextOrder(e);
          continue;
        }
        gone.add(e.id);
        this.clearGoal(e);
        e.order = { type: 'idle' };
        e.orderQueue = [];
        e.targetId = 0;
        e.vx = e.vy = 0;
        t.cargo.push(e);
        this.ev.push({ type: 'cargo', team: t.team, transportId: t.id });
      }
      this.pendingBoard.length = 0;
      if (gone.size) {
        const es = this.entities;
        let wi = 0;
        for (const e of es) if (!gone.has(e.id)) es[wi++] = e;
        es.length = wi;
        this.dropRefs(gone);
        this.dirty = true;
      }
    }
    if (this.pendingUnload.length) {
      for (const t of this.pendingUnload) {
        if (t.hp <= 0) continue;
        this.unloadAll(t);
        this.nextOrder(t);
      }
      this.pendingUnload.length = 0;
    }
  }

  /** Yukni transport atrofidagi bo'sh tile'larga tushirish (joy topilmaganlar ichida qoladi). */
  private unloadAll(t: SimEntity): void {
    if (!t.cargo.length) return;
    const m = this.map;
    const ctx = tileOf(t.x);
    const cty = tileOf(t.y);
    const taken = new Set<number>();
    for (const o of this.entities) if (!o.building && !o.air && o.hp > 0) taken.add(tileOf(o.y) * m.w + tileOf(o.x));
    const left: SimEntity[] = [];
    let out = 0;
    for (const u of t.cargo) {
      let spot = -1;
      for (let r = 0; r <= 6 && spot < 0; r++) {
        for (let dy = -r; dy <= r && spot < 0; dy++) {
          for (let dx = -r; dx <= r; dx++) {
            if (Math.abs(dx) !== r && Math.abs(dy) !== r) continue;
            const x = ctx + dx;
            const y = cty + dy;
            if (!m.inBounds(x, y)) continue;
            const i = y * m.w + x;
            if (taken.has(i) || !m.passableIdx(u.d.move, i)) continue;
            spot = i;
            break;
          }
        }
      }
      if (spot < 0) {
        left.push(u);
        continue;
      }
      taken.add(spot);
      u.x = u.px = (spot % m.w) * TILE + 500;
      u.y = u.py = Math.floor(spot / m.w) * TILE + 500;
      u.homeX = u.x;
      u.homeY = u.y;
      u.order = { type: 'idle' };
      u.arrived = false;
      u.hasGoal = false;
      u.path = [];
      this.insertEntity(u);
      out++;
    }
    t.cargo = left;
    if (out) {
      this.dirty = true;
      this.ev.push({ type: 'cargo', team: t.team, transportId: t.id });
    }
  }

  /** Ob'ektni id tartibini saqlab ro'yxatga qaytarish. */
  private insertEntity(u: SimEntity): void {
    const es = this.entities;
    let i = es.length;
    es.push(u);
    while (i > 0 && es[i - 1].id > u.id) {
      es[i] = es[i - 1];
      i--;
    }
    es[i] = u;
  }

  private fire(e: SimEntity, w: WeaponDef, t: SimEntity): void {
    e.fx = t.x - e.x;
    e.fy = t.y - e.y;
    // Ko'p stvol: snaryad navbatdagi stvoldan (nishon yo'nalishiga perpendikulyar siljish) chiqadi
    let sx = e.x;
    let sy = e.y;
    const bs = w.barrels;
    if (bs && bs.length) {
      const off = bs[e.barrel % bs.length];
      e.barrel = (e.barrel + 1) % bs.length;
      const ddx = t.x - e.x;
      const ddy = t.y - e.y;
      const len = dist(e.x, e.y, t.x, t.y) || 1;
      sx = e.x + idiv(-ddy * off, len);
      sy = e.y + idiv(ddx * off, len);
    }
    this.ev.push({ type: 'shot', team: e.team, kind: w.projectile, x1: sx, y1: sy, x2: t.x, y2: t.y, src: e.id });
    const bld = w.vsBuilding ?? 100;
    if (w.speed <= 0) {
      this.damage(t, w.damage, bld, e.id);
      if (w.splash > 0) this.splash(e.team, t.x, t.y, w.splash, w.damage, w.targetsAir, w.targetsGround, t.id, bld, e.id);
      this.ev.push({ type: 'hit', x: t.x, y: t.y, splash: w.splash, team: e.team });
      return;
    }
    // Oldindan mo'ljal: snaryad uchib borguncha nishon qayerda bo'lishini hisoblaymiz (raketa o'zi kuzatadi).
    let tx = t.x;
    let ty = t.y;
    if (w.projectile !== 'missile' && (t.vx !== 0 || t.vy !== 0)) {
      const maxX = this.map.w * TILE - 1;
      const maxY = this.map.h * TILE - 1;
      for (let i = 0; i < 3; i++) {
        const ft = idiv(dist(sx, sy, tx, ty), w.speed);
        tx = clamp(t.x + t.vx * ft, 0, maxX);
        ty = clamp(t.y + t.vy * ft, 0, maxY);
      }
    }
    this.projectiles.push({
      id: this.nextProjId++,
      team: e.team,
      kind: w.projectile,
      x: sx,
      y: sy,
      px: sx,
      py: sy,
      tx,
      ty,
      targetId: t.id,
      damage: w.damage,
      splash: w.splash,
      speed: w.speed,
      hitsAir: w.targetsAir,
      hitsGround: w.targetsGround,
      hp: 1,
      bld,
      src: e.id,
    });
  }

  private updateProjectiles(): void {
    const ps = this.projectiles;
    let wi = 0;
    for (let k = 0; k < ps.length; k++) {
      const p = ps[k];
      if (p.hp <= 0) continue; // shu tikda havoda yo'q qilingan (tutuvchi raketa)
      if (p.kind === 'antinuke') {
        // atom raketani quvadi; u yo'qolsa (portladi / boshqa tutuvchi urib tushirdi) — tutuvchi ham o'chadi
        let n: SimProjectile | null = null;
        for (const q of ps) {
          if (q.id === p.targetId) {
            n = q;
            break;
          }
        }
        if (!n || n.hp <= 0) continue;
        const d = dist(p.x, p.y, n.x, n.y);
        if (d <= p.speed) {
          n.hp = 0;
          this.ev.push({ type: 'intercept', team: p.team, x: n.x, y: n.y, kind: 'nuke' });
          continue;
        }
        p.tx = n.x;
        p.ty = n.y;
        p.x += idiv((n.x - p.x) * p.speed, d);
        p.y += idiv((n.y - p.y) * p.speed, d);
        ps[wi++] = p;
        continue;
      }
      if (p.kind === 'missile' && p.targetId) {
        const t = this.entityById(p.targetId);
        if (t && t.hp > 0) {
          p.tx = t.x;
          p.ty = t.y;
        } else p.targetId = 0;
      }
      const d = dist(p.x, p.y, p.tx, p.ty);
      if (d <= p.speed) {
        p.x = p.tx;
        p.y = p.ty;
        this.impact(p);
        p.hp = 0; // portladi (shu tikda uni quvayotgan tutuvchi raketa endi topmaydi)
        continue;
      }
      p.x += idiv((p.tx - p.x) * p.speed, d);
      p.y += idiv((p.ty - p.y) * p.speed, d);
      ps[wi++] = p;
    }
    ps.length = wi;
    // tutuvchi yo'q qilgan atom raketa massivda oldinroq turgan bo'lsa (allaqachon ko'chirilgan) — olib tashlaymiz
    let wj = 0;
    for (let k = 0; k < wi; k++) if (ps[k].hp > 0) ps[wj++] = ps[k];
    ps.length = wj;
  }

  private impact(p: SimProjectile): void {
    let directId = 0;
    if (p.targetId) {
      const t = this.entityById(p.targetId);
      if (t && t.hp > 0 && (t.air ? p.hitsAir : p.hitsGround)) {
        const ok = p.kind === 'missile' || dist(t.x, t.y, p.x, p.y) <= t.d.radius + 300;
        if (ok) {
          this.damage(t, p.damage, p.bld, p.src);
          directId = t.id;
        }
      }
    }
    // atom portlashi hammaga tegadi — o'zimiz va ittifoqchilar ham
    if (p.splash > 0) this.splash(p.team, p.x, p.y, p.splash, p.damage, p.hitsAir, p.hitsGround, directId, p.bld, p.src, p.kind === 'nuke');
    this.ev.push({ type: 'hit', x: p.x, y: p.y, splash: p.splash, team: p.team });
  }

  /** Portlash: chiziqli kamayish bilan; odatda faqat dushmanlarga, all = true bo'lsa hammaga (atom). */
  private splash(team: number, x: number, y: number, r: number, dmg: number, air: boolean, ground: boolean, exclude: number, bld: number, src: number, all = false): void {
    const out: number[] = [];
    this.tgrid.query(x, y, r + MAX_BUILDING_RADIUS, out);
    const es = this.entities;
    for (let k = 0; k < out.length; k++) {
      const t = es[out[k]];
      if (t.id === exclude || t.hp <= 0 || (!all && !this.isEnemy(team, t.team))) continue;
      if (t.air ? !air : !ground) continue;
      const d = Math.max(0, dist(x, y, t.x, t.y) - t.d.radius);
      if (d >= r) continue;
      const v = idiv(dmg * (r - d), r);
      if (v > 0) this.damage(t, v, bld, src);
    }
  }

  /** Zarar: binoga vsBuilding ko'paytiruvchisi, keyin qat'iy (flat) zirh (kamida 20% o'tadi). */
  private damage(t: SimEntity, raw: number, bld: number, src: number): void {
    if (t.hp <= 0) return;
    const r = t.building && bld !== 100 ? idiv(raw * bld, 100) : raw;
    const dmg = armorDamage(r, t.d.armor);
    t.hp -= dmg;
    t.hurtAt = this.tick;
    if (src) {
      t.lastAttackerId = src;
      t.lastAttackedAt = this.tick;
    }
    const ak = t.team * 2 + (t.building ? 1 : 0);
    if (this.tick - (this.lastUnderAttack[ak] ?? -1_000_000) >= UNDER_ATTACK_THROTTLE) {
      this.lastUnderAttack[ak] = this.tick;
      this.ev.push({ type: 'underAttack', team: t.team, x: t.x, y: t.y, building: t.building });
    }
  }

  // =================================================================== davolash

  /** Ta'mirlash maskanlari va passiv tiklanish. Bepul; faqat butun sonlar, id tartibi. */
  private healing(): void {
    const es = this.entities;
    if (this.tick % HEAL_PERIOD === 0) {
      const out = this.scratch;
      const cand: SimEntity[] = [];
      const cd: number[] = [];
      for (let k = 0; k < es.length; k++) {
        const b = es[k];
        if (!b.building || b.d.healRange <= 0) continue;
        if (b.hp <= 0 || !this.complete(b)) {
          if (b.healTargets.length) b.healTargets = [];
          b.assistId = 0;
          continue;
        }
        const R = b.d.healRange + b.d.radius;
        this.tgrid.query(b.x, b.y, R + MAX_BUILDING_RADIUS, out);
        cand.length = 0;
        cd.length = 0;
        // bino: avval eng yaqin qurilish maydoni, bo'lmasa eng yaqin shikastlangan bino (teng bo'lsa kichik id)
        let site: SimEntity | null = null;
        let siteD = Infinity;
        let siteRank = 2;
        for (let i = 0; i < out.length; i++) {
          const u = es[out[i]];
          if (this.isEnemy(u.team, b.team) || u.hp <= 0 || u.id === b.id) continue;
          if (u.building) {
            const unfinished = !this.complete(u);
            if (!unfinished && u.hp >= u.d.hp) continue;
            const d = dist(b.x, b.y, u.x, u.y) - u.d.radius;
            if (d > R) continue;
            const rank = unfinished ? 0 : 1;
            if (rank < siteRank || (rank === siteRank && (d < siteD || (d === siteD && site !== null && u.id < site.id)))) {
              site = u;
              siteD = d;
              siteRank = rank;
            }
            continue;
          }
          if (u.hp >= u.d.hp) continue;
          const d = dist(b.x, b.y, u.x, u.y) - u.d.radius;
          if (d > R) continue;
          // eng yaqinlar, teng bo'lsa kichik id (qo'shish-saralash: healTargets kichik)
          let j = cand.length;
          while (j > 0 && (cd[j - 1] > d || (cd[j - 1] === d && cand[j - 1].id > u.id))) j--;
          if (j >= b.d.healTargets) continue;
          cand.splice(j, 0, u);
          cd.splice(j, 0, d);
          if (cand.length > b.d.healTargets) {
            cand.length = b.d.healTargets;
            cd.length = b.d.healTargets;
          }
        }
        const ids: number[] = [];
        for (const u of cand) {
          // healRate: maxHp foizi sekundiga; HEAL_PERIOD tik uchun
          const v = Math.max(1, idiv(u.d.hp * b.d.healRate * HEAL_PERIOD, 100 * TICKS_PER_SECOND));
          u.hp = Math.min(u.d.hp, u.hp + v);
          ids.push(u.id);
        }
        b.assistId = site ? site.id : 0;
        if (site) ids.push(site.id);
        b.healTargets = ids;
      }
    }
    // maskan binoga har tikda bitta qo'shimcha quruvchi (buildPower 1) kabi yordam beradi, narx odatdagidek
    for (let k = 0; k < es.length; k++) {
      const b = es[k];
      if (!b.building || b.assistId === 0 || b.hp <= 0) continue;
      const t = this.entityById(b.assistId);
      if (!t || t.hp <= 0 || this.isEnemy(t.team, b.team)) {
        b.assistId = 0;
        continue;
      }
      const p = this.player(b.team);
      if (!p || p.credits <= 0) continue; // pul yo'q — jim kutadi (ogohlantirishni quruvchilar beradi)
      if (!this.complete(t)) this.constructStep(b, t);
      else if (t.hp < t.d.hp) this.repairStep(b, t);
      else b.assistId = 0;
    }
    if (this.tick % TICKS_PER_SECOND === 0) {
      for (const u of es) {
        if (u.building || u.hp <= 0 || u.hp >= u.d.hp || this.tick - u.hurtAt < REGEN_DELAY) continue;
        u.hp = Math.min(u.d.hp, u.hp + Math.max(1, idiv(u.d.hp * REGEN_PERMILLE, 1000)));
      }
    }
  }

  // =================================================================== harakat

  private setGoal(e: SimEntity, x: number, y: number): void {
    const m = this.map;
    e.gx = clamp(x, 0, m.w * TILE - 1);
    e.gy = clamp(y, 0, m.h * TILE - 1);
    e.hasGoal = true;
    e.arrived = false;
    e.stuck = 0;
    e.repaths = 0;
    e.chkX = e.x;
    e.chkY = e.y;
    e.chkAt = this.tick + STUCK_CHECK;
    if (e.air) {
      e.path = [];
      return;
    }
    this.computePath(e);
  }

  private clearGoal(e: SimEntity): void {
    e.hasGoal = false;
    e.arrived = false;
    e.path = [];
  }

  private computePath(e: SimEntity): void {
    const m = this.map;
    let gtx = tileOf(e.gx);
    let gty = tileOf(e.gy);
    if (!m.passable(e.d.move, gtx, gty)) {
      const alt = nearestPassable(m, e.d.move, gtx, gty, 4);
      if (alt) {
        gtx = alt[0];
        gty = alt[1];
        e.gx = gtx * TILE + 500;
        e.gy = gty * TILE + 500;
      }
    }
    e.path = findPath(m, e.d.move, tileOf(e.x), tileOf(e.y), gtx, gty);
    e.repathAt = this.tick + 10;
  }

  private finishMove(e: SimEntity): void {
    e.hasGoal = false;
    e.arrived = true;
    e.path = [];
  }

  private movement(): void {
    const m = this.map;
    const w = m.w;
    const maxX = m.w * TILE - 1;
    const maxY = m.h * TILE - 1;
    for (const e of this.entities) {
      if (e.hp <= 0 || e.building || !e.hasGoal) continue;
      const sp = e.d.speed;
      if (sp <= 0) continue;
      if (e.air) {
        const d = dist(e.x, e.y, e.gx, e.gy);
        if (d <= sp) {
          e.x = e.gx;
          e.y = e.gy;
          this.finishMove(e);
        } else {
          const dx = e.gx - e.x;
          const dy = e.gy - e.y;
          e.x = clamp(e.x + idiv(dx * sp, d), 0, maxX);
          e.y = clamp(e.y + idiv(dy * sp, d), 0, maxY);
          if (!e.targetId) {
            e.fx = dx;
            e.fy = dy;
          }
        }
        continue;
      }

      // yer birliklari: tiqilib qolganini tekshirish (olomon, to'qnashuv)
      if (this.tick >= e.chkAt) {
        if (dist(e.x, e.y, e.chkX, e.chkY) < 400) {
          if (e.repaths >= 6) {
            this.finishMove(e);
            continue;
          }
          e.repaths++;
          this.computePath(e);
        }
        e.chkX = e.x;
        e.chkY = e.y;
        e.chkAt = this.tick + STUCK_CHECK;
      }
      // yo'l bo'yicha
      let tx: number;
      let ty: number;
      const ctx = tileOf(e.x);
      const cty = tileOf(e.y);
      // oraliq nuqta tile'iga kirgan bo'lsak — u o'tildi (markaziga intilish shart emas: bir nuqtaga
      // yig'ilgan 3+ birlik itarishda markaz atrofida aylanib qolardi)
      if (e.path.length > 1 && e.path[0] === cty * w + ctx) e.path.shift();
      if (e.path.length) {
        const next = e.path[0];
        if (!m.passableIdx(e.d.move, next)) {
          // yo'l to'sildi (yangi bino) — qayta hisoblash
          if (this.tick >= e.repathAt) this.computePath(e);
          continue;
        }
        tx = (next % w) * TILE + 500;
        ty = Math.floor(next / w) * TILE + 500;
      } else if (ctx === tileOf(e.gx) && cty === tileOf(e.gy)) {
        tx = e.gx;
        ty = e.gy;
      } else {
        // yo'l tugadi, lekin maqsad tile'iga yetmadik: bir necha marta qayta urinib, keyin to'xtaymiz
        if (e.repaths < 3) {
          if (this.tick >= e.repathAt) {
            e.repaths++;
            this.computePath(e);
          }
        } else this.finishMove(e);
        continue;
      }
      const dx = tx - e.x;
      const dy = ty - e.y;
      const d = dist(e.x, e.y, tx, ty);
      if (d <= sp) {
        e.x = tx;
        e.y = ty;
        e.stuck = 0;
        if (e.path.length) e.path.shift();
        else this.finishMove(e);
      } else {
        const nx = e.x + idiv(dx * sp, d);
        const ny = e.y + idiv(dy * sp, d);
        if (this.canStand(e, nx, ny)) {
          e.x = nx;
          e.y = ny;
          e.stuck = 0;
        } else if (this.canStand(e, nx, e.y)) {
          e.x = nx;
          e.stuck++;
        } else if (this.canStand(e, e.x, ny)) {
          e.y = ny;
          e.stuck++;
        } else e.stuck++;
        if (e.stuck > 20) {
          e.stuck = 0;
          if (e.repaths < 6) {
            e.repaths++;
            this.computePath(e);
          } else this.finishMove(e);
        }
      }
      if (!e.targetId && (dx !== 0 || dy !== 0)) {
        e.fx = dx;
        e.fy = dy;
      }
    }
  }

  /** Birlik markazi shu nuqtada tura oladimi (hozirgi tile — har doim mumkin). */
  private canStand(e: SimEntity, x: number, y: number): boolean {
    const tx = tileOf(x);
    const ty = tileOf(y);
    if (tx === tileOf(e.x) && ty === tileOf(e.y)) return true;
    return this.map.passable(e.d.move, tx, ty);
  }

  /** Birliklar bir-birining ustiga chiqmasligi uchun itarish (panjara orqali, havo va yer alohida). */
  private separation(): void {
    const es = this.entities;
    this.sgrid.build(es, (i) => es[i].building || es[i].hp <= 0);
    const out = this.scratch;
    for (let ia = 0; ia < es.length; ia++) {
      const a = es[ia];
      if (a.building || a.hp <= 0) continue;
      const ra = a.d.radius;
      this.sgrid.query(a.x, a.y, ra + MAX_UNIT_RADIUS + UNIT_GAP, out);
      for (let k = 0; k < out.length; k++) {
        const ib = out[k];
        if (ib <= ia) continue; // har juft bir marta (indeks tartibi = id tartibi)
        const b = es[ib];
        if (b.air !== a.air) continue;
        // bo'shliq faqat kamida bittasi turgan bo'lsa (ikkala harakatdagi tor yo'lakda bir-birini o'tkazishi kerak)
        const min = ra + b.d.radius + (a.air || (a.hasGoal && b.hasGoal) ? 0 : UNIT_GAP);
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        if (dx >= min || -dx >= min || dy >= min || -dy >= min) continue;
        const d2 = dx * dx + dy * dy;
        if (d2 >= min * min) continue;
        if (d2 === 0) {
          // ustma-ust: id'ga qarab aniq yo'nalish
          const sx = (a.id & 1) === 0 ? 1 : -1;
          const sy = (b.id & 1) === 0 ? 1 : -1;
          this.nudge(a, -sx * 40, -sy * 40);
          this.nudge(b, sx * 40, sy * 40);
          continue;
        }
        const d = dist(a.x, a.y, b.x, b.y) || 1;
        const push = Math.min(80, idiv(min - d, 2) + 1);
        const nx = idiv(dx * push, d);
        const ny = idiv(dy * push, d);
        // harakatdagi birlik turganni ko'proq itaradi
        if (a.hasGoal && !b.hasGoal) {
          this.nudge(a, -idiv(nx, 3), -idiv(ny, 3));
          this.nudge(b, nx + idiv(nx, 2), ny + idiv(ny, 2));
        } else if (b.hasGoal && !a.hasGoal) {
          this.nudge(a, -nx - idiv(nx, 2), -ny - idiv(ny, 2));
          this.nudge(b, idiv(nx, 3), idiv(ny, 3));
        } else if (a.hasGoal && b.hasGoal) {
          // ikkalasi harakatda: yon tomonga ham suramiz, aks holda to'qnash kelib qotib qolishadi
          const qx = -idiv(ny, 2);
          const qy = idiv(nx, 2);
          this.nudge(a, -nx + qx, -ny + qy);
          this.nudge(b, nx - qx, ny - qy);
        } else {
          this.nudge(a, -nx, -ny);
          this.nudge(b, nx, ny);
        }
      }
    }
  }

  private nudge(u: SimEntity, dx: number, dy: number): void {
    if (dx === 0 && dy === 0) return;
    // bo'sh turgan birlikni itarishsa — yangi joyi uyi bo'ladi (aks holda uyiga qaytib, yana itarilib,
    // olomon to'xtovsiz qimirlab turardi)
    const settle = !u.hasGoal && !u.targetId && u.order.type === 'idle';
    const maxX = this.map.w * TILE - 1;
    const maxY = this.map.h * TILE - 1;
    const nx = clamp(u.x + dx, 0, maxX);
    const ny = clamp(u.y + dy, 0, maxY);
    if (u.air || this.canStand(u, nx, ny)) {
      u.x = nx;
      u.y = ny;
    } else if (this.canStand(u, nx, u.y)) u.x = nx;
    else if (this.canStand(u, u.x, ny)) u.y = ny;
    if (settle) {
      u.homeX = u.x;
      u.homeY = u.y;
    }
  }

  // =================================================================== o'limlar

  private removeDead(): void {
    const es = this.entities;
    let anyDead = false;
    for (const e of es) {
      if (e.hp > 0) continue;
      anyDead = true;
      this.ev.push({ type: 'death', x: e.x, y: e.y, team: e.team, defId: e.defId, building: e.building });
      // urib tushirilgan transport yuki ham halok bo'ladi
      for (const c of e.cargo) {
        c.hp = 0;
        this.ev.push({ type: 'death', x: e.x, y: e.y, team: c.team, defId: c.defId, building: false });
      }
      e.cargo = [];
      if (e.building) {
        const m = this.map;
        const s = e.d.size;
        const tx = tileOf(e.x - s * 500);
        const ty = tileOf(e.y - s * 500);
        for (let y = ty; y < ty + s; y++)
          for (let x = tx; x < tx + s; x++) if (m.inBounds(x, y) && m.occupant[y * m.w + x] === e.id) m.occupant[y * m.w + x] = 0;
        if (e.d.onResource) {
          const node = m.resourceAt(tx, ty);
          if (node && node.extractorId === e.id) node.extractorId = 0;
        }
      }
    }
    if (!anyDead) return;
    this.dirty = true;
    const dead = new Set<number>();
    let wi = 0;
    for (let k = 0; k < es.length; k++) {
      const e = es[k];
      if (e.hp > 0) es[wi++] = e;
      else dead.add(e.id);
    }
    es.length = wi;
    this.dropRefs(dead);
  }

  /** Sahnadan ketgan (o'lgan yoki transportga chiqqan) ob'ektlarga havolalarni tozalash. */
  private dropRefs(dead: Set<number>): void {
    const es = this.entities;
    const refDead = (o: Order): boolean =>
      ((o.type === 'attack' || o.type === 'repair' || o.type === 'guard' || o.type === 'board') && dead.has(o.targetId)) ||
      (o.type === 'build' && o.siteId !== 0 && dead.has(o.siteId));
    for (const e of es) {
      if (e.lastAttackerId && dead.has(e.lastAttackerId)) e.lastAttackerId = 0;
      if (e.targetId && dead.has(e.targetId)) {
        e.targetId = 0;
        e.retargetAt = this.tick;
      }
      if (e.orderQueue.length) e.orderQueue = e.orderQueue.filter((o) => !refDead(o));
      if (refDead(e.order)) {
        if (e.building) e.order = { type: 'idle' };
        else this.nextOrder(e);
      }
    }
    for (const p of this.projectiles) if (p.targetId && dead.has(p.targetId)) p.targetId = 0;
  }

  // =================================================================== g'alaba

  private checkVictory(): void {
    if (this.sandbox) return;
    // Jamoa tirik: kamida bitta quruvchi (transport ichida ham) yoki quruvchi chiqara oladigan tayyor bino bor
    const hasCmd: boolean[] = [];
    for (const e of this.entities) {
      if (e.hp <= 0) continue;
      if (e.building ? this.complete(e) && e.d.builds.includes('builder') : e.d.buildPower > 0) hasCmd[e.team] = true;
      else for (const c of e.cargo) if (c.d.buildPower > 0) hasCmd[e.team] = true;
    }
    const defeatedNow: number[] = [];
    for (const p of this.players) {
      if (!p.alive || hasCmd[p.team]) continue;
      p.alive = false;
      defeatedNow.push(p.team);
      this.ev.push({ type: 'playerDefeated', team: p.team });
      for (const e of this.entities) if (e.team === p.team) e.hp = 0;
    }
    if (!defeatedNow.length) return;
    this.removeDead();
    // mag'lub jamoaning uchib ketayotgan snaryadlari ham yo'qoladi
    const ps = this.projectiles;
    let wi = 0;
    for (const p of ps) if (!defeatedNow.includes(p.team)) ps[wi++] = p;
    ps.length = wi;
    if (this.winner >= 0) return;
    const alive = this.players.filter((p) => p.alive);
    // g'alaba: tirik qolganlarning hammasi bitta ittifoqda (winner — shu ittifoqning eng kichik jamoasi)
    if (alive.length > 0 && alive.every((p) => p.ally === alive[0].ally)) this.winner = alive[0].team;
    else if (alive.length === 0) this.winner = Math.min(...defeatedNow); // durang: shu tikda yutqazganlarning eng kichigi
  }
}
