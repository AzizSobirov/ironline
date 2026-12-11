// Kompyuter o'yinchisi (AI). World.step ichida har tikda chaqiriladi va faqat Command qaytaradi.
// Lockstep uchun qat'iy deterministik: Math.random yo'q (faqat seed'li Rng), float qarorlar yo'q,
// ob'ektlar id tartibida ko'riladi, dunyo faqat WorldView orqali o'qiladi.
import { cargoSize, getDef } from './defs';
import { Rng, TILE, idiv } from './math';
import type { AiFocus, AiLevel, AiPlan, Command, Entity, WorldView } from './types';
import { paramsFor, type AiParams } from './ai/params';
import { findSpot, type Lane } from './ai/placement';
import { makePersona, type Persona } from './ai/persona';

const MIN = 1200; // 1 daqiqa = 1200 tik
/** HQ qurolining "armiya qiymati" ekvivalenti (kredit). */
const HQ_GUN_VALUE = 800;
/** To'lqin bitta nishonga shuncha tikdan ko'p urinmaydi. */
const TARGET_TIMEOUT = 2 * MIN;
/** General rejasi shuncha vaqt amal qiladi (yangilanmasa AI o'z holiga qaytadi — general o'chib qolsa ham). */
const PLAN_TTL = 2 * MIN;
/** General tanlagan yo'nalish bo'yicha sevimli birliklar. */
const FOCUS_UNITS: Record<Exclude<AiFocus, 'auto'>, readonly string[]> = {
  land: ['light_tank', 'flame_tank', 'heavy_tank', 'hover'],
  armor: ['heavy_tank', 'mammoth', 'laser_tank', 'pd_tank'],
  air: ['gunship', 'heavy_gunship', 'bomber', 'heavy_bomber'],
  artillery: ['artillery', 'missile_tank', 'pd_tank', 'heavy_tank'],
};

interface Pending {
  defId: string;
  tx: number;
  ty: number;
  tick: number;
}

interface Dest {
  key: number;
  tick: number;
}

/** Bir "o'ylash" uchun dunyo kesimi. */
interface Snap {
  credits: number;
  hq: Entity | null;
  builders: Entity[];
  landF: Entity[];
  airF: Entity[];
  /** Kema zavodlari (barcha darajalar). */
  yards: Entity[];
  /** O'z kemalari (armiyaga kirmaydi: alohida flot). */
  navy: Entity[];
  labs: Entity[];
  extractors: Entity[];
  turrets: Entity[];
  aaTurrets: Entity[];
  /** Kredit zavodlari (barcha darajalar). Ekstraktor/turret/zenit/maskan ro'yxatlari ham oila bo'yicha (T1..T3). */
  mints: Entity[];
  /** Tayyor, yangilanishi navbatda bo'lmagan va keyingi darajasi bor binolar (ekstraktordan boshqa: HQ, turret, zenit, kredit zavodi, maskan). Id tartibida. */
  upgradableOther: Entity[];
  bays: Entity[];
  /** Tayyor, yangilanishi navbatda bo'lmagan va keyingi darajasi bor ekstraktorlar (T1 va T2). */
  upgradable: Entity[];
  /** Hozir yangilanayotgan (navbatida yangilanish bor) binolar soni. */
  upgrading: number;
  buildings: Entity[];
  sites: Entity[];
  army: Entity[];
  unitCounts: Map<string, number>;
  queued: Map<string, number>;
  enemyHqs: Entity[];
  enemyBuildings: Entity[];
  /** Qurolli dushmanlar (birlik + turret + HQ) — xavf manbalari. */
  enemyThreats: Entity[];
  enemyUnits: Entity[];
  enemyAir: number;
  /** Dushman havo birliklari qiymati. */
  enemyAirV: number;
  enemyDefense: number;
  /** Dushman qurolli birliklarining umumiy qiymati. */
  enemyArmyV: number;
  /** Dushman quruqlik tarkibi (qiymat): yengil (razvedka/yengil tank/hover), og'ir (og'ir tank/titan), yumshoq (artilleriya/zenit). */
  enemyLightV: number;
  enemyHeavyV: number;
  enemySoftV: number;
  /** Dushman yer-qurolli binolari qiymati (turretlar + HQ quroli). */
  enemyStaticV: number;
  /** Lazer turretlar, atom stansiyalari (o'ziniki), dronlar, transportlar. */
  laserTurrets: Entity[];
  silos: Entity[];
  antiNukes: Entity[];
  drones: Entity[];
  transports: Entity[];
  /** Dushman atom stansiyalari soni va tayyor lazer turretlari. */
  enemySilos: number;
  enemyLaserTurrets: Entity[];
  /** Dushmanning tayyor atomga qarshi mudofaalari. */
  enemyAntiNukes: Entity[];
  /** Dushman uzoqdan otuvchilari (artilleriya, raketa tanki) qiymati — lazer qalqon kerakmi. */
  enemyRangedV: number;
}

function d2(ax: number, ay: number, bx: number, by: number): number {
  const dx = ax - bx;
  const dy = ay - by;
  return dx * dx + dy * dy;
}

function isqrtSmall(n: number): number {
  if (n <= 0) return 0;
  let r = Math.floor(Math.sqrt(n));
  while (r * r > n) r--;
  while ((r + 1) * (r + 1) <= n) r++;
  return r;
}

/** Sog'lig'iga qarab birlik qiymati (kredit). */
function valueOf(e: Entity): number {
  const d = getDef(e.defId);
  return idiv(d.cost * Math.max(0, e.hp), d.hp);
}

/** To'liq narx: yangilangan bino uchun asos binosi narxi ham qo'shiladi (turret_t2 = turret + yangilanish). */
function fullCost(defId: string): number {
  const d = getDef(defId);
  return d.cost + (d.upgradeFrom ? fullCost(d.upgradeFrom) : 0);
}

/** Yangilanish zanjirining ildizi ("oila"): turret_t3 -> turret, hq_t2 -> hq. */
function familyOf(defId: string): string {
  let id = defId;
  for (let d = getDef(id); d.upgradeFrom; d = getDef(id)) id = d.upgradeFrom;
  return id;
}

/** Daraja: ildiz = 1, har yangilanish +1. */
function tierOf(defId: string): number {
  let n = 1;
  for (let d = getDef(defId); d.upgradeFrom; d = getDef(d.upgradeFrom)) n++;
  return n;
}

const nextCache = new Map<string, string | null>();
/** Bino qaysi binoga yangilanadi (def.builds ichidagi upgradeFrom === shu id bo'lgan bino), yo'q bo'lsa null. */
function nextUpgrade(defId: string): string | null {
  let r = nextCache.get(defId);
  if (r !== undefined) return r;
  r = null;
  for (const b of getDef(defId).builds) {
    const bd = getDef(b);
    if (bd.category === 'building' && bd.upgradeFrom === defId) {
      r = b;
      break;
    }
  }
  nextCache.set(defId, r);
  return r;
}

/** Navbatda yangilanish (bino) bormi. */
function hasUpgradeQueued(e: Entity): boolean {
  for (const q of e.queue) if (getDef(q.defId).category === 'building') return true;
  return false;
}

/** Jangovar birliklar (armiya hajmini hisoblash uchun). */
const ARMY_IDS = [
  'light_tank', 'heavy_tank', 'artillery', 'aa_truck', 'gunship', 'bomber', 'interceptor', 'titan',
  'flame_tank', 'laser_tank', 'missile_tank', 'mammoth', 'heavy_gunship', 'heavy_bomber', 'pd_tank',
];
/** Tasodifiy tanlovda chiqmaydigan (maxsus vazifali) birliklar. */
const SPECIAL_IDS = new Set(['builder', 'drone', 'transport', 'titan']);

function clampPct(v: number): number {
  return v < 0 ? 0 : v > 100 ? 100 : v;
}

function isArmed(e: Entity): boolean {
  const w = getDef(e.defId).weapon;
  return w !== undefined && !w.intercept;
}

/** Kompyuter o'yinchisi. World.step ichida har tikda chaqiriladi; faqat Command qaytaradi. Deterministik bo'lishi shart. */
export class AiController {
  private readonly p: AiParams;
  /** Shu AI'ning xarakteri (uslub, sevimli birliklar) — har AI'da tasodifiy. */
  readonly persona: Persona;
  private readonly rng: Rng;
  private readonly phase: number;

  // geometriya (HQ va dushman yo'nalishi bo'yicha)
  private geoKey = -1;
  private gatherX = 0;
  private gatherY = 0;
  private dirX = 0; // birlik vektor * 1000
  private dirY = 0;
  private lanes: Lane[] = [];
  private resourceTiles: Set<number> | null = null;

  // xotira
  private readonly pending = new Map<number, Pending>();
  private readonly bad = new Set<number>();
  private badClearTick = 0;
  private readonly dest = new Map<number, Dest>();
  private readonly wave = new Set<number>();
  private waveStart = 0;
  private waveTargetId = 0;
  /** Joriy nishon tanlangan tik va "o'jar" nishon (uzoq vaqt yiqitilmagan — tashlab ketiladi). */
  private waveTargetTick = 0;
  private staleTargetId = 0;
  private enemyAirSeen = false;
  private lastThreatTick = -100000;
  /** Oxirgi bazaga hujum epizodlarining boshlanish tiklari (eng ko'pi 4 ta). */
  private readonly threatEpisodes: number[] = [];
  /** Kredit idleMoney'dan yuqori bo'lgan paytdan beri (tik), -1 = hozir emas. */
  private richSince = -1;
  /** Shu o'ylashdagi xavfsiz bo'sh resurs nuqtalari soni (builders() hisoblaydi). */
  private freeNodeCount = 0;
  private lastWaveEnd = 0;
  /** Atom raketa: keyingi uchirish mumkin bo'lgan tik. */
  private nextNukeTick = 0;
  /** Desant: 0 — yo'q, 1 — yuklash, 2 — uchish, 3 — jang. */
  private raidPhase = 0;
  private raidTransportId = 0;
  private readonly raidUnits = new Set<number>();
  private raidTick = 0;
  private nextRaidTick = 0;
  /** Yo'qotilgan dronni qayta qurish oralig'i. */
  private nextDroneTick = 0;

  private cmds: Command[] = [];
  /** General (LLM) rejasi va u kelgan tik. */
  private planRaw: AiPlan | null = null;
  private planTick = 0;
  private planNow = 0;
  /** Shu o'ylashda band qilingan resurs / joylar (tile indeksi). */
  private reserved = new Set<number>();

  constructor(readonly team: number, readonly level: AiLevel, readonly seed: number) {
    // World seed'ni allaqachon jamoa bilan (team+1)*0x9e3779b1 orqali aralashtiradi — xuddi shu XOR bu yerda uni
    // bekor qilib, hamma AI bir xil Rng olardi (bir xil narsa qurardi). Boshqa ko'paytuvchi + aralashtirish.
    let h = Math.imul((seed ^ 0x27d4eb2d) >>> 0, 0x85ebca6b) ^ Math.imul(team + 0x51, 0xc2b2ae35);
    h ^= h >>> 15;
    h = Math.imul(h, 0x2c1b3c6d);
    this.rng = new Rng((h ^ (h >>> 13)) >>> 0);
    this.p = { ...paramsFor(level) };
    this.persona = makePersona(this.rng, level, this.p);
    this.phase = (team * 7 + 3) % this.p.interval;
  }

  /** General rejasi (sim 'aiPlan' buyrug'idan). auto/auto/-1 — rejani bekor qilish. */
  setPlan(plan: AiPlan, tick: number): void {
    const empty = plan.stance === 'auto' && plan.focus === 'auto' && plan.target < 0;
    if ((this.planRaw?.target ?? -1) !== plan.target) this.waveTargetId = 0;
    this.planRaw = empty ? null : { ...plan };
    this.planTick = tick;
  }

  /** Amaldagi reja (muddati o'tmagan). */
  get plan(): AiPlan | null {
    return this.planRaw && this.planNow - this.planTick < PLAN_TTL ? this.planRaw : null;
  }

  think(w: WorldView): Command[] {
    this.planNow = w.tick;
    if (w.winner >= 0) return [];
    if ((w.tick + this.phase) % this.p.interval !== 0) return [];
    let me = null;
    for (const pl of w.players) if (pl.team === this.team) me = pl;
    if (!me || !me.alive) return [];

    this.cmds = [];
    this.reserved.clear();
    const s = this.scan(w, me.credits);
    if (!s.hq && s.builders.length === 0 && s.army.length === 0) return [];
    if (s.enemyAir > 0) this.enemyAirSeen = true;
    if (s.credits > this.p.idleMoney) {
      if (this.richSince < 0) this.richSince = w.tick;
    } else this.richSince = -1;
    this.updateGeometry(w, s);
    if (w.tick >= this.badClearTick) {
      this.bad.clear();
      this.badClearTick = w.tick + 4000;
    }

    this.builders(w, s);
    this.production(w, s);
    this.raid(w, s);
    this.army(w, s);
    this.nukes(w, s);
    this.fleet(w, s);
    this.scouts(w, s);

    if (w.tick % 600 < this.p.interval) this.cleanup(w);
    return this.cmds;
  }

  // ------------------------------------------------------------------ kesim

  private scan(w: WorldView, credits: number): Snap {
    const s: Snap = {
      credits,
      hq: null,
      builders: [],
      landF: [],
      airF: [],
      yards: [],
      navy: [],
      labs: [],
      extractors: [],
      turrets: [],
      aaTurrets: [],
      mints: [],
      upgradableOther: [],
      bays: [],
      upgradable: [],
      upgrading: 0,
      buildings: [],
      sites: [],
      army: [],
      unitCounts: new Map(),
      queued: new Map(),
      enemyHqs: [],
      enemyBuildings: [],
      enemyThreats: [],
      enemyUnits: [],
      enemyAir: 0,
      enemyAirV: 0,
      enemyDefense: 0,
      enemyArmyV: 0,
      enemyLightV: 0,
      enemyHeavyV: 0,
      enemySoftV: 0,
      enemyStaticV: 0,
      laserTurrets: [],
      silos: [],
      antiNukes: [],
      drones: [],
      transports: [],
      enemySilos: 0,
      enemyLaserTurrets: [],
      enemyAntiNukes: [],
      enemyRangedV: 0,
    };
    for (const e of w.entities) {
      if (e.hp <= 0) continue;
      const d = getDef(e.defId);
      if (e.team === this.team) {
        if (d.category === 'building') {
          s.buildings.push(e);
          if (e.built < d.buildTime) s.sites.push(e);
          const fam = familyOf(e.defId);
          switch (fam) {
            case 'hq':
              if (!s.hq) s.hq = e;
              break;
            case 'factory_land':
              s.landF.push(e);
              break;
            case 'factory_air':
              s.airF.push(e);
              break;
            case 'shipyard':
              s.yards.push(e);
              break;
            case 'lab':
              s.labs.push(e);
              break;
            case 'extractor':
              s.extractors.push(e);
              break;
            case 'repair_bay':
              s.bays.push(e);
              break;
            case 'turret':
              s.turrets.push(e);
              break;
            case 'aa_turret':
              s.aaTurrets.push(e);
              break;
            case 'mint':
              s.mints.push(e);
              break;
            case 'laser_turret':
              s.laserTurrets.push(e);
              break;
            case 'nuke_silo':
              s.silos.push(e);
              break;
            case 'anti_nuke':
              s.antiNukes.push(e);
              break;
          }
          // yangilanish: tayyor bino, def.builds ichida keyingi daraja bor, navbatda yangilanish yo'q
          if (e.built >= d.buildTime) {
            if (hasUpgradeQueued(e)) s.upgrading++;
            else if (nextUpgrade(e.defId)) {
              if (fam === 'extractor') s.upgradable.push(e);
              else s.upgradableOther.push(e);
            }
          }
          for (const q of e.queue) s.queued.set(q.defId, (s.queued.get(q.defId) ?? 0) + 1);
        } else {
          s.unitCounts.set(e.defId, (s.unitCounts.get(e.defId) ?? 0) + 1);
          if (e.defId === 'builder') s.builders.push(e);
          else if (e.defId === 'drone') s.drones.push(e);
          else if (d.capacity > 0) s.transports.push(e);
          else if (d.move === 'water') s.navy.push(e);
          else if (d.weapon) s.army.push(e);
        }
      } else if (w.isEnemy(this.team, e.team)) {
        if (d.category === 'building') {
          s.enemyBuildings.push(e);
          if (d.isCommander) s.enemyHqs.push(e);
          if (d.builds.includes('nuke')) s.enemySilos++;
          if (d.weapon?.antiNuke) {
            if (e.built >= d.buildTime) s.enemyAntiNukes.push(e);
          } else if (d.weapon?.intercept) {
            if (e.built >= d.buildTime) s.enemyLaserTurrets.push(e);
          } else if (d.weapon && e.built >= d.buildTime) {
            s.enemyThreats.push(e);
            if (!d.isCommander) s.enemyDefense++;
            if (d.weapon.targetsGround) s.enemyStaticV += d.isCommander ? HQ_GUN_VALUE : idiv(fullCost(e.defId) * e.hp, d.hp);
          }
        } else {
          s.enemyUnits.push(e);
          if (d.move === 'air') {
            s.enemyAir++;
            s.enemyAirV += valueOf(e);
          }
          if (d.weapon && !d.weapon.intercept) {
            s.enemyThreats.push(e);
            const v = valueOf(e);
            s.enemyArmyV += v;
            // olovli tank yengil guruhda (og'ir zirh unga qarshi), lazer/raketa tanki yumshoq guruhda (yengil to'da qarshi)
            const id = e.defId;
            if (id === 'scout' || id === 'light_tank' || id === 'hover' || id === 'flame_tank') s.enemyLightV += v;
            else if (id === 'heavy_tank' || id === 'titan' || id === 'mammoth') s.enemyHeavyV += v;
            else if (id === 'artillery' || id === 'aa_truck' || id === 'laser_tank' || id === 'missile_tank') s.enemySoftV += v;
            if (id === 'artillery' || id === 'missile_tank' || id === 'bomber' || id === 'heavy_bomber') s.enemyRangedV += v;
          }
        }
      }
    }
    return s;
  }

  private count(s: Snap, defId: string): number {
    return (s.unitCounts.get(defId) ?? 0) + (s.queued.get(defId) ?? 0);
  }

  // ------------------------------------------------------------------ geometriya

  private updateGeometry(w: WorldView, s: Snap): void {
    if (!this.resourceTiles) {
      this.resourceTiles = new Set();
      for (const r of w.map.resources) this.resourceTiles.add(r.ty * w.map.w + r.tx);
    }
    const base = s.hq ?? s.buildings[0] ?? s.builders[0] ?? s.army[0];
    if (!base) return;
    // eng yaqin dushman HQ (yo'q bo'lsa — boshlang'ich joy)
    let ex = -1;
    let ey = -1;
    let best = Infinity;
    for (const h of s.enemyHqs) {
      const dd = d2(base.x, base.y, h.x, h.y);
      if (dd < best) {
        best = dd;
        ex = h.x;
        ey = h.y;
      }
    }
    if (ex < 0) {
      for (const pl of w.players) {
        if (!pl.alive || !w.isEnemy(this.team, pl.team)) continue;
        const st = w.map.starts[pl.team];
        if (!st) continue;
        const x = st.tx * TILE + 500;
        const y = st.ty * TILE + 500;
        const dd = d2(base.x, base.y, x, y);
        if (dd < best) {
          best = dd;
          ex = x;
          ey = y;
        }
      }
    }
    if (ex < 0) {
      ex = w.map.w * 500;
      ey = w.map.h * 500;
    }
    const key = (Math.floor(base.x / TILE) * 4096 + Math.floor(base.y / TILE)) * 8192 + Math.floor(ex / TILE) * 128 + Math.floor(ey / TILE);
    if (key === this.geoKey) return;
    this.geoKey = key;

    let len = isqrtSmall(d2(base.x, base.y, ex, ey));
    if (len === 0) len = 1;
    this.dirX = idiv((ex - base.x) * 1000, len);
    this.dirY = idiv((ey - base.y) * 1000, len);
    const reach = Math.min(8 * TILE, idiv(len, 3));
    const gx = base.x + idiv(this.dirX * reach, 1000);
    const gy = base.y + idiv(this.dirY * reach, 1000);
    const g = this.openTile(w, Math.floor(gx / TILE), Math.floor(gy / TILE));
    this.gatherX = g.tx * TILE + 500;
    this.gatherY = g.ty * TILE + 500;

    const bx = Math.floor(base.x / TILE);
    const by = Math.floor(base.y / TILE);
    const far = Math.min(14 * TILE, idiv(len, 2));
    this.lanes = [
      {
        x1: bx,
        y1: by,
        x2: Math.floor((base.x + idiv(this.dirX * far, 1000)) / TILE),
        y2: Math.floor((base.y + idiv(this.dirY * far, 1000)) / TILE),
        half: 1,
      },
    ];
  }

  /** (tx,ty) atrofidagi eng yaqin yuriladigan bo'sh tile. */
  private openTile(w: WorldView, tx: number, ty: number): { tx: number; ty: number } {
    const m = w.map;
    for (let r = 0; r <= 10; r++) {
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          const x = tx + dx;
          const y = ty + dy;
          if (x < 1 || y < 1 || x >= m.w - 1 || y >= m.h - 1) continue;
          const i = y * m.w + x;
          const t = m.terrain[i];
          if ((t === 0 || t === 3) && m.occupant[i] === 0) return { tx: x, ty: y };
        }
      }
    }
    return { tx: Math.max(1, Math.min(m.w - 2, tx)), ty: Math.max(1, Math.min(m.h - 2, ty)) };
  }

  // ------------------------------------------------------------------ quruvchilar

  private builders(w: WorldView, s: Snap): void {
    const m = w.map;
    // band qilingan joylar va qarovdagi qurilishlar (buyruqlardan)
    const attended = new Set<number>();
    let structBusy = 0;
    for (const b of s.builders) {
      const orders = [b.order, ...b.orderQueue];
      for (const o of orders) {
        if (o.type === 'build') {
          this.reserved.add(o.ty * m.w + o.tx);
          if (o.siteId) attended.add(o.siteId);
          const occ = m.occupant[o.ty * m.w + o.tx];
          if (occ) attended.add(occ);
          if (o.defId !== 'extractor') structBusy++;
        } else if (o.type === 'repair') {
          attended.add(o.targetId);
        }
      }
    }

    // HQ: quruvchi yetishmasa — ishlab chiqarish
    const free = this.freeNodes(w, s);
    this.freeNodeCount = free.length;
    let want = free.length >= 4 ? this.p.buildersMax : this.p.builders;
    if (this.plan?.stance === 'expand') want++;
    if (free.length === 0) want = Math.min(want, 2);
    const have = this.count(s, 'builder');
    if (s.hq && s.hq.queue.length === 0 && have < want && this.capLeft(w, s) > 0) {
      this.cmds.push({ type: 'produce', factoryIds: [s.hq.id], defId: 'builder', count: 1 });
    }

    let freeIdx = 0;
    for (const b of s.builders) {
      const busy = b.order.type !== 'idle' || b.orderQueue.length > 0;
      const pend = this.pending.get(b.id);
      if (busy) continue;
      if (pend) {
        this.pending.delete(b.id);
        const occ = m.occupant[pend.ty * m.w + pend.tx];
        const ent = occ ? w.entityById(occ) : undefined;
        if (!ent || ent.team !== this.team) this.bad.add(pend.ty * m.w + pend.tx); // joy yaramadi
      }

      // 1) tashlab ketilgan qurilish
      let site: Entity | null = null;
      let best = Infinity;
      for (const st of s.sites) {
        if (attended.has(st.id)) continue;
        const dd = d2(b.x, b.y, st.x, st.y);
        if (dd < best) {
          best = dd;
          site = st;
        }
      }
      if (site) {
        attended.add(site.id);
        this.resume(b, site);
        continue;
      }

      // 2) bitta quruvchi strukturaga (zavod/turret), qolganlar ekstraktorga
      if (structBusy === 0 || (this.isRich(w) && s.credits > this.p.idleMoney * 2)) {
        if (this.buildStructure(w, s, b)) {
          structBusy++;
          continue;
        }
      }

      // 3) ekstraktor
      let placed = false;
      while (freeIdx < free.length) {
        const r = free[freeIdx++];
        const key = r.ty * m.w + r.tx;
        if (this.reserved.has(key)) continue;
        this.issueBuild(w, b, 'extractor', r.tx, r.ty);
        placed = true;
        break;
      }
      if (placed) continue;

      // 4) ta'mirlash
      if (this.p.repairPct > 0) {
        let tgt: Entity | null = null;
        best = Infinity;
        for (const bl of s.buildings) {
          if (bl.built < getDef(bl.defId).buildTime) continue;
          if (attended.has(bl.id)) continue;
          if (bl.hp * 100 >= getDef(bl.defId).hp * this.p.repairPct) continue;
          const dd = d2(b.x, b.y, bl.x, bl.y);
          if (dd < best) {
            best = dd;
            tgt = bl;
          }
        }
        if (tgt) {
          attended.add(tgt.id);
          this.cmds.push({ type: 'repair', ids: [b.id], targetId: tgt.id });
          continue;
        }
      }

      // 5) uzoqda bekor turgan quruvchi — uyga
      if (s.hq && d2(b.x, b.y, s.hq.x, s.hq.y) > 10 * TILE * 10 * TILE) {
        const hx = s.hq.x - idiv(this.dirX * 3, 1);
        const hy = s.hq.y - idiv(this.dirY * 3, 1);
        this.moveUnits(w, [b], 'move', hx, hy);
      }
    }
  }

  /** Tugallanmagan qurilishni davom ettirish. */
  private resume(b: Entity, site: Entity): void {
    this.cmds.push({ type: 'repair', ids: [b.id], targetId: site.id });
  }

  private issueBuild(w: WorldView, b: Entity, defId: string, tx: number, ty: number): void {
    this.reserved.add(ty * w.map.w + tx);
    this.pending.set(b.id, { defId, tx, ty, tick: w.tick });
    this.cmds.push({ type: 'build', ids: [b.id], defId, tx, ty });
  }

  private capLeft(w: WorldView, s: Snap): number {
    let q = 0;
    for (const [id, v] of s.queued) if (getDef(id).category === 'unit') q += v;
    return w.unitCap - w.unitCount(this.team) - q;
  }

  /** Xavfsiz bo'sh resurs nuqtalari, HQ'ga yaqinligi bo'yicha. */
  private freeNodes(w: WorldView, s: Snap): Array<{ tx: number; ty: number; score: number }> {
    const m = w.map;
    const out: Array<{ tx: number; ty: number; score: number; idx: number }> = [];
    const base = s.hq ?? s.builders[0];
    if (!base) return [];
    const late = w.tick >= 10 * MIN;
    for (let i = 0; i < m.resources.length; i++) {
      const r = m.resources[i];
      if (r.extractorId !== 0) continue;
      const key = r.ty * m.w + r.tx;
      if (this.bad.has(key)) continue;
      if (m.occupant[key] !== 0) continue;
      const x = r.tx * TILE + 500;
      const y = r.ty * TILE + 500;
      const dHome = d2(x, y, base.x, base.y);
      const nr = this.p.nodeRange * TILE;
      if (dHome > nr * nr) continue;
      // dushman tomonidagi nuqtalar — faqat o'yin o'rtasidan keyin
      let dEnemy = Infinity;
      for (const h of s.enemyHqs) dEnemy = Math.min(dEnemy, d2(x, y, h.x, h.y));
      if (dEnemy < 12 * TILE * 12 * TILE) continue;
      if (!late && dEnemy < dHome) continue;
      let danger = false;
      for (const t of s.enemyThreats) {
        const rr = getDef(t.defId).category === 'building' ? 9 * TILE : 8 * TILE;
        if (d2(x, y, t.x, t.y) < rr * rr) {
          danger = true;
          break;
        }
      }
      if (danger) continue;
      out.push({ tx: r.tx, ty: r.ty, score: dHome, idx: i });
    }
    out.sort((a, b) => a.score - b.score || a.idx - b.idx);
    return out;
  }

  // ------------------------------------------------------------------ binolar

  private nextStructure(w: WorldView, s: Snap): string | null {
    const p = this.p;
    const t = w.tick;
    const c = s.credits;
    const land = s.landF.length;
    const air = s.airF.length;
    const ext = s.extractors.length;
    if (land === 0) {
      if (ext >= p.factoryAfterExtractors || t >= p.factoryAfterTick || c >= 900) return 'factory_land';
      if (this.enemyAirSeen && s.aaTurrets.length === 0 && c >= 320) return 'aa_turret';
      return null;
    }
    if (this.enemyAirSeen) {
      const wantAa = s.enemyAir >= 2 ? Math.min(p.maxAaTurrets, 1 + idiv(s.enemyAir, 4)) : 0;
      if (s.aaTurrets.length < wantAa) return 'aa_turret';
    }
    const wantLaser = this.wantLaserTurrets(w, s);
    if (s.laserTurrets.length < wantLaser && c >= 300 && w.isUnlocked('laser_turret', this.team)) return 'laser_turret';
    const plan = this.plan;
    const defend = plan?.stance === 'defend';
    if (t >= p.turretFromTick || (defend && t >= 2 * MIN)) {
      let wantT = Math.min(p.maxTurrets, 1 + idiv(Math.max(0, t - p.turretFromTick), 5 * MIN));
      if (defend) wantT = Math.min(p.maxTurrets + 2, wantT + 2);
      if (t - this.lastThreatTick < 2 * MIN) wantT = Math.min(p.maxTurrets + 1, wantT + 1);
      if (s.turrets.length < wantT) return 'turret';
    }
    // daromad o'sgan sari qo'shimcha quruqlik zavodi
    const inc = w.incomeOf(this.team);
    const wantLand = Math.min(p.maxLandFactories, Math.max(1, idiv(inc, p.incomePerFactory)));
    if (land < wantLand && c >= 250) return 'factory_land';
    if (p.repairBayFromTick > 0 && t >= p.repairBayFromTick && s.bays.length === 0 && w.isUnlocked('repair_bay', this.team)) {
      return 'repair_bay';
    }
    const airFocus = plan?.focus === 'air' && t >= 3 * MIN;
    const airOk = ((p.airFromTick > 0 && t >= p.airFromTick) || airFocus) && w.isUnlocked('factory_air', this.team);
    if (airOk && air === 0) return 'factory_air';
    if (airFocus && air < p.maxAirFactories + 1 && c >= 400) return 'factory_air';
    if (p.labFromTick > 0 && t >= p.labFromTick && s.labs.length === 0 && w.incomeOf(this.team) >= 32 && w.isUnlocked('lab', this.team)) {
      return 'lab';
    }
    // kema zavodi: dengizli xarita, bazaga yaqin qirg'oq va dengiz orqali dushmanga yo'l bor
    if (
      s.yards.length === 0 &&
      land > 0 &&
      s.landF.some((f) => f.built >= getDef(f.defId).buildTime) &&
      t >= idiv(p.firstAttackTick, 2) &&
      w.incomeOf(this.team) >= 20 &&
      w.isUnlocked('shipyard', this.team) &&
      this.yardSite(w, s)
    ) {
      return 'shipyard';
    }
    // atomga qarshi mudofaa: dushmanda atom stansiyasi bor, lab tayyor
    if (
      s.enemySilos > 0 &&
      s.antiNukes.length === 0 &&
      s.labs.some((l) => l.built >= getDef(l.defId).buildTime) &&
      w.isUnlocked('anti_nuke', this.team)
    ) {
      return 'anti_nuke';
    }
    // atom stansiyasi: texnologiya uslubi, lab tayyor, iqtisod yaxshi
    if (
      this.persona.useNuke &&
      s.silos.length === 0 &&
      s.labs.some((l) => l.built >= getDef(l.defId).buildTime) &&
      // narx qurilish davomida asta-sekin to'lanadi — jamg'arish shart emas (AI pulni doim sarflab turadi)
      w.incomeOf(this.team) >= 40 &&
      t - this.lastThreatTick >= MIN &&
      w.isUnlocked('nuke_silo', this.team)
    ) {
      return 'nuke_silo';
    }
    // kredit zavodi: bo'sh resurs nuqtalari tugagach (yoki pul bekor tursa), zavod bor va pul yetarli
    if (
      s.mints.length < p.maxMints &&
      land > 0 &&
      t >= p.upgradeFromTick + 2 * MIN &&
      (this.freeNodeCount === 0 || this.isRich(w)) &&
      t - this.lastThreatTick >= MIN
    ) {
      return 'mint';
    }
    // bekor turgan pul — ishlab chiqarishni kengaytirish
    if (this.isRich(w)) {
      if (land < p.maxLandFactories) return 'factory_land';
      if (airOk && air < p.maxAirFactories) return 'factory_air';
      if (s.turrets.length < p.maxTurrets + 2) return 'turret';
    }
    return null;
  }

  /** Pul uzoq vaqt bekor turibdimi (30 s+). */
  private isRich(w: WorldView): boolean {
    return this.richSince >= 0 && w.tick - this.richSince >= 600 && w.tick >= 3 * MIN;
  }

  private buildStructure(w: WorldView, s: Snap, b: Entity): boolean {
    const defId = this.nextStructure(w, s);
    if (!defId || !s.hq) return false;
    if (!w.isUnlocked(defId, this.team)) return false;
    if (defId === 'shipyard') {
      // suvga: oldindan topilgan qirg'oq joyi
      const site = this.yardSite(w, s);
      if (!site || !w.canPlace('shipyard', this.team, site.tx, site.ty)) {
        this.yardCache = null;
        return false;
      }
      this.issueBuild(w, b, defId, site.tx, site.ty);
      return true;
    }
    const hx = Math.floor(s.hq.x / TILE);
    const hy = Math.floor(s.hq.y / TILE);
    let ax = hx;
    let ay = hy;
    let maxR = 14;
    if (defId === 'turret') {
      // dushman tomonga, yig'ilish nuqtasidan biroz oldinda
      ax = Math.floor((s.hq.x + idiv(this.dirX * 6, 1)) / TILE);
      ay = Math.floor((s.hq.y + idiv(this.dirY * 6, 1)) / TILE);
      maxR = 6;
    } else if (defId === 'repair_bay') {
      // yig'ilish nuqtasi yonida: qaytgan / kutayotgan armiya shu yerda davolanadi
      ax = Math.floor(this.gatherX / TILE);
      ay = Math.floor(this.gatherY / TILE);
      maxR = 6;
    } else if (defId === 'aa_turret' || defId === 'laser_turret' || defId === 'anti_nuke') {
      ax = Math.floor((s.hq.x + idiv(this.dirX * 2, 1)) / TILE);
      ay = Math.floor((s.hq.y + idiv(this.dirY * 2, 1)) / TILE);
      maxR = 6;
    } else {
      // zavodlar HQ orqasida va yonida
      ax = Math.floor((s.hq.x - idiv(this.dirX * 2, 1)) / TILE);
      ay = Math.floor((s.hq.y - idiv(this.dirY * 2, 1)) / TILE);
    }
    const spot = findSpot(w, {
      defId,
      team: this.team,
      ax,
      ay,
      maxR,
      lanes: this.lanes,
      resourceTiles: this.resourceTiles ?? new Set(),
      bad: this.badPlusReserved(),
      margin: 1,
    });
    if (!spot) return false;
    this.issueBuild(w, b, defId, spot.tx, spot.ty);
    return true;
  }

  private badPlusReserved(): Set<number> {
    if (this.reserved.size === 0) return this.bad;
    const out = new Set(this.bad);
    for (const k of this.reserved) out.add(k);
    return out;
  }

  // ------------------------------------------------------------------ ishlab chiqarish

  private production(w: WorldView, s: Snap): void {
    // yig'ilish nuqtasi
    const needRally: number[] = [];
    for (const f of [...s.landF, ...s.airF, ...s.labs]) {
      if (f.built < getDef(f.defId).buildTime) continue;
      const r = f.rally;
      if (!r || Math.abs(r.x - this.gatherX) > TILE || Math.abs(r.y - this.gatherY) > TILE) needRally.push(f.id);
    }
    if (needRally.length) this.cmds.push({ type: 'rally', factoryIds: needRally, x: this.gatherX, y: this.gatherY });

    let cap = this.capLeft(w, s);
    if (cap <= 0) return;
    // iqtisod birinchi: erta bosqichda ekstraktorlar uchun pul qoldiramiz
    const threatened = w.tick - this.lastThreatTick < MIN;
    const completeExt = s.extractors.filter((e) => e.built >= getDef(e.defId).buildTime).length;
    if (!threatened && completeExt < 2 && s.credits < 300 && w.tick < 5 * MIN) return;
    const lowMoney = s.credits < 100;
    // armiya chegarasi (easy): yetarli bo'lsa yangi jangovar birlik buyurtma qilinmaydi
    let armyFull = false;
    if (this.p.armyCapBase > 0) {
      let v = 0;
      for (const u of s.army) v += valueOf(u);
      for (const [id, n] of s.queued) if (id !== 'builder' && getDef(id).category === 'unit') v += getDef(id).cost * n;
      armyFull = v >= this.p.armyCapBase + idiv(w.tick * this.p.armyCapPerMin, MIN);
    }

    const extra = new Map<string, number>(); // shu o'ylashda navbatga qo'shilganlar
    const add = (f: Entity, defId: string) => {
      this.cmds.push({ type: 'produce', factoryIds: [f.id], defId, count: 1 });
      extra.set(defId, (extra.get(defId) ?? 0) + 1);
      s.queued.set(defId, (s.queued.get(defId) ?? 0) + 1);
      cap--;
    };

    const qlen = lowMoney ? 1 : this.p.queueLen;
    for (const f of s.landF) {
      if (f.built < getDef(f.defId).buildTime || armyFull) continue;
      for (let n = f.queue.length; n < qlen && cap > 0; n++) add(f, this.pickLand(w, s, f));
    }
    for (const f of s.airF) {
      if (f.built < getDef(f.defId).buildTime) continue;
      for (let n = f.queue.length; n < qlen && cap > 0; n++) add(f, this.pickAir(w, s, f));
    }
    const navyCap = 6 + 3 * s.yards.reduce((m, f) => Math.max(m, tierOf(f.defId)), 1);
    for (const f of s.yards) {
      if (f.built < getDef(f.defId).buildTime || armyFull) continue;
      for (let n = f.queue.length; n < qlen && cap > 0 && s.navy.length + this.queuedNavy(s) < navyCap; n++) add(f, this.pickNaval(s, f));
    }
    for (const f of s.silos) {
      if (f.built < getDef(f.defId).buildTime) continue;
      if (f.queue.length === 0 && f.ammo < getDef(f.defId).stockMax && !threatened) this.push(f, 'nuke');
    }
    for (const f of s.antiNukes) {
      if (f.built < getDef(f.defId).buildTime) continue;
      if (f.queue.length === 0 && f.ammo < getDef(f.defId).stockMax) this.push(f, 'anti_missile');
    }
    for (const f of s.labs) {
      if (f.built < getDef(f.defId).buildTime) continue;
      if (f.queue.length === 0 && cap > 0 && this.count(s, 'titan') < 2 && w.isUnlocked('titan', this.team)) {
        add(f, 'titan');
      }
    }
    this.upgrades(w, s, threatened);
  }

  /**
   * Yangilanishlar (bir o'ylashda bittadan, maxUpgrading chegarasida). Ustuvorlik:
   *   1) ekstraktor T1->T2 (HQ'ga yaqinlari birinchi, xavfli joydagilar yo'q);
   *   2) kredit zavodi / turret / zenit T1->T2 (eski qoidalar);
   *   3) zavod/aerodrom T1->T2 (o'rta o'yin, tinch);
   *   4) HQ -> hq_t2 (o'rta o'yin, tinch, iqtisod yaxshi) -> hq_t3 (kech, lab bilan);
   *   5) ekstraktor T2->T3 (lab bilan), zavod/aerodrom T2->T3 (lab bilan, kech);
   *   6) kredit zavodi / turret / zenit T2->T3 (lab bilan; turret/zenit faqat pul bekor tursa yoki takroriy hujumda);
   *   7) ta'mirlash maskani (past ustuvorlik).
   * Easy (defenseUpgrades = false) faqat ekstraktor T2 qiladi.
   */
  private upgrades(w: WorldView, s: Snap, threatened: boolean): void {
    const p = this.p;
    if (p.upgradeFromTick === 0 || w.tick < p.upgradeFromTick || !s.hq) return;
    if (s.upgrading >= p.maxUpgrading) return;
    const extMoney = s.credits >= p.upgradeMinCredits && !(threatened && s.credits < p.upgradeMinCredits * 2);
    if (extMoney && this.upgradeExtractor(w, s, 2)) return;
    if (!p.defenseUpgrades) return;
    if (this.otherUpgrades(w, s, threatened, 2)) return;
    if (this.upgradeFactory(w, s, threatened, 2)) return;
    if (this.upgradeHq(w, s)) return;
    if (extMoney && this.upgradeExtractor(w, s, 3)) return;
    if (this.upgradeFactory(w, s, threatened, 3)) return;
    if (this.otherUpgrades(w, s, threatened, 3)) return;
    this.upgradeBay(w, s, threatened);
  }

  private push(e: Entity, defId: string): void {
    this.cmds.push({ type: 'produce', factoryIds: [e.id], defId, count: 1 });
  }

  /** Berilgan darajaga (2 yoki 3) yangilanadigan eng yaqin xavfsiz ekstraktor. */
  private upgradeExtractor(w: WorldView, s: Snap, tier: number): boolean {
    const hq = s.hq!;
    let best: Entity | null = null;
    let bestUp = '';
    let bestD = Infinity;
    for (const e of s.upgradable) {
      const up = nextUpgrade(e.defId)!;
      if (tierOf(up) !== tier || !w.isUnlocked(up, this.team)) continue;
      let danger = false;
      for (const t of s.enemyThreats) {
        if (d2(e.x, e.y, t.x, t.y) < 10 * TILE * 10 * TILE) {
          danger = true;
          break;
        }
      }
      if (danger) continue;
      const dd = d2(e.x, e.y, hq.x, hq.y);
      if (dd < bestD) {
        bestD = dd;
        best = e;
        bestUp = up;
      }
    }
    if (!best) return false;
    this.push(best, bestUp);
    return true;
  }

  /** Oxirgi 6 daqiqada kamida 2 marta bazaga hujum bo'lganmi. */
  private repeatedAttack(w: WorldView): boolean {
    let n = 0;
    for (const t of this.threatEpisodes) if (w.tick - t < 6 * MIN) n++;
    return n >= 2;
  }

  /**
   * Kredit zavodi / turret / zenit yangilanishi berilgan darajaga. Id tartibida birinchi mosi (deterministik).
   * Narx qurilish davomida bosqichma-bosqich to'lanadi — boshlash uchun ozgina zaxira yetarli.
   */
  private otherUpgrades(w: WorldView, s: Snap, threatened: boolean, tier: number): boolean {
    const rich = this.isRich(w);
    const recent = w.tick - this.lastThreatTick < 3 * MIN;
    const repeated = tier === 3 && this.repeatedAttack(w);
    // rejali mudofaa: hujumni kutmasdan, vaqt o'tishi bilan yangilash
    const p = this.p;
    const planned = p.defenseTechMin > 0 && w.tick >= p.upgradeFromTick + p.defenseTechMin * MIN * (tier - 1);
    for (const e of s.upgradableOther) {
      const up = nextUpgrade(e.defId)!;
      if (tierOf(up) !== tier) continue;
      const fam = familyOf(e.defId);
      if (fam !== 'mint' && fam !== 'turret' && fam !== 'aa_turret') continue;
      if (!w.isUnlocked(up, this.team)) continue;
      if (fam === 'mint') {
        if (threatened) continue;
        if (tier === 3 && !rich && s.credits < 400) continue;
      } else if (fam === 'aa_turret') {
        const airPlanned = planned && this.enemyAirSeen;
        if (tier === 2 && !rich && ((s.enemyAir < 3 && !airPlanned) || s.credits < 150)) continue;
        if (tier === 3 && !rich && ((!repeated && !airPlanned) || (s.enemyAir < 3 && !airPlanned) || s.credits < 400)) continue;
      } else {
        // turret: pul bekor tursa, bazaga yaqinda (T3: takroriy) hujum bo'lgan bo'lsa yoki rejali vaqt kelsa
        if (tier === 2 && !rich && ((!recent && !planned) || s.credits < 300)) continue;
        if (tier === 3 && !rich && ((!repeated && !planned) || s.credits < 500)) continue;
      }
      this.push(e, up);
      return true;
    }
    return false;
  }

  /**
   * HQ yangilanishi: hq_t2 o'rta o'yinda (tinch, daromad >= 40, quruvchilar yetarli),
   * hq_t3 kech (lab, daromad >= 60). Navbatdagi quruvchilar saqlanadi — yangilanish ularning ortidan turadi.
   */
  private upgradeHq(w: WorldView, s: Snap): boolean {
    const hq = s.hq!;
    if (hq.built < getDef(hq.defId).buildTime || hasUpgradeQueued(hq)) return false;
    const up = nextUpgrade(hq.defId);
    if (!up || !w.isUnlocked(up, this.team)) return false;
    const p = this.p;
    const t = w.tick;
    const tier = tierOf(up);
    if (t < p.upgradeFromTick + (tier === 2 ? 4 : 10) * MIN) return false;
    if (t - this.lastThreatTick < 2 * MIN) return false;
    if (hq.hp * 10 < getDef(hq.defId).hp * 7) return false;
    if (this.count(s, 'builder') < p.builders) return false;
    const inc = w.incomeOf(this.team);
    const rich = this.isRich(w);
    if (tier === 2 && (inc < 40 || (!rich && s.credits < 400))) return false;
    if (tier === 3 && (inc < 60 || (!rich && s.credits < 600))) return false;
    this.push(hq, up);
    return true;
  }

  /**
   * Zavod yangilanishi (quruqlik birinchi, keyin aerodrom; id tartibida). Navbatdagi birliklar saqlanadi.
   * T2: tinch, daromad >= 35; T3 (lab): kechroq, ko'proq zaxira.
   */
  private upgradeFactory(w: WorldView, s: Snap, threatened: boolean, tier: number): boolean {
    if (threatened) return false;
    const p = this.p;
    const t = w.tick;
    if (t < p.upgradeFromTick + (tier === 2 ? 3 : 8) * MIN) return false;
    const inc = w.incomeOf(this.team);
    const rich = this.isRich(w);
    for (const fam of ['factory_land', 'factory_air', 'shipyard']) {
      const air = fam !== 'factory_land';
      const need = tier === 2 ? (air ? 500 : 400) : air ? 800 : 600;
      if (!rich && (s.credits < need || inc < (tier === 2 ? 35 : 50))) continue;
      for (const e of s.upgradableOther) {
        if (familyOf(e.defId) !== fam) continue;
        const up = nextUpgrade(e.defId)!;
        if (tierOf(up) !== tier || !w.isUnlocked(up, this.team)) continue;
        this.push(e, up);
        return true;
      }
    }
    return false;
  }

  /** Ta'mirlash maskani: eng past ustuvorlik — faqat tinch paytda va pul ko'p bo'lsa. */
  private upgradeBay(w: WorldView, s: Snap, threatened: boolean): boolean {
    if (threatened || (!this.isRich(w) && s.credits < 1000)) return false;
    for (const e of s.upgradableOther) {
      if (familyOf(e.defId) !== 'repair_bay') continue;
      const up = nextUpgrade(e.defId)!;
      if (!w.isUnlocked(up, this.team)) continue;
      this.push(e, up);
      return true;
    }
    return false;
  }

  private armyCount(s: Snap): number {
    let n = 0;
    for (const id of ARMY_IDS) n += this.count(s, id);
    return n;
  }

  /** Havo hujumiga qarshi kuch yetarlimi: AA qiymati dushman havo qiymatining ~60-80% bo'lsin. */
  private needAa(s: Snap): boolean {
    if (s.enemyAir === 0) return false;
    const aaV =
      this.count(s, 'aa_truck') * getDef('aa_truck').cost +
      this.count(s, 'interceptor') * getDef('interceptor').cost +
      idiv(this.count(s, 'missile_tank') * getDef('missile_tank').cost, 2) +
      idiv(this.count(s, 'laser_tank') * getDef('laser_tank').cost, 3) +
      s.aaTurrets.length * 160;
    const pct = this.level === 'easy' ? 100 : this.level === 'normal' ? 80 : this.level === 'hard' ? 60 : 50;
    return aaV * 100 < s.enemyAirV * pct;
  }

  /**
   * Quruqlik birligi tanlovi. Yangilangan zavodda (T2/T3) qo'shimcha birliklar:
   * olovli tank — yengil to'da/bazaga qarshi; lazer tank — og'irlarga (va havoga); raketa tanki — havo + artilleriya roli;
   * mamont — kech og'ir. T1 zavodda tanlov eskicha (rng chaqiruvlari soni o'zgarmaydi).
   */
  private pickLand(w: WorldView, s: Snap, f: Entity): string {
    const can = getDef(f.defId).builds;
    const hasMissile = can.includes('missile_tank');
    const hasLaser = can.includes('laser_tank');
    if (this.needAa(s)) {
      if (hasMissile && this.count(s, 'missile_tank') <= this.count(s, 'aa_truck')) return 'missile_tank';
      if (hasLaser && this.count(s, 'laser_tank') * 2 <= this.count(s, 'aa_truck')) return 'laser_tank';
      return 'aa_truck';
    }
    const total = this.armyCount(s);
    // lazer qalqon: uslub bo'yicha yoki dushman uzoqdan otsa / atom stansiyasi bo'lsa
    if (can.includes('pd_tank') && total >= 4 && w.isUnlocked('pd_tank', this.team)) {
      const need = s.enemyRangedV > 1200 || s.enemyStaticV > 2500 || s.enemySilos > 0;
      const every = this.persona.pdEvery || (need ? 8 : 0);
      if (every > 0 && this.count(s, 'pd_tank') * every < total) return 'pd_tank';
    }
    const fav = this.favorite(w, can);
    if (fav) return fav;
    if (
      this.p.useArtillery &&
      w.isUnlocked('artillery', this.team) &&
      (s.enemyDefense >= 2 || s.enemyBuildings.length >= 10 || s.enemyHeavyV > 2500) &&
      (this.count(s, 'artillery') + this.count(s, 'missile_tank')) * 5 < total
    ) {
      // raketa tanki: artilleriyaga sherik (o'zini havodan ham himoya qiladi); minimal masofa kichikroq
      if (hasMissile && this.count(s, 'missile_tank') < this.count(s, 'artillery')) return 'missile_tank';
      return 'artillery';
    }
    if (total < 3) return 'light_tank';
    // asosiy og'ir ulushi vaqt bilan biroz oshadi
    let pct = Math.min(75, this.p.heavyPct + Math.min(20, idiv(w.tick, MIN)));
    // qarshi tanlov: dushman yengil ko'p bo'lsa — og'ir (zirh), yumshoq (artilleriya/zenit) ko'p bo'lsa — yengil
    const g = s.enemyLightV + s.enemyHeavyV + s.enemySoftV;
    if (this.p.counterPct > 0 && g > 600) {
      const want = clampPct(idiv((s.enemyLightV * 85 + s.enemyHeavyV * 45 + s.enemySoftV * 10) * 1, g));
      pct += idiv((want - pct) * this.p.counterPct, 100);
    }
    const heavy = this.rng.int(100) < pct;
    if (heavy) {
      // mamont: kech og'ir zarba; lazer: dushman og'irlariga qarshi (zirhni teshadi)
      if (can.includes('mammoth') && this.count(s, 'mammoth') * 3 < this.count(s, 'heavy_tank') + this.count(s, 'laser_tank') + 2) {
        return 'mammoth';
      }
      if (hasLaser) {
        const heavyHeavy = s.enemyHeavyV * 3 > g;
        if (this.count(s, 'laser_tank') * (heavyHeavy ? 1 : 2) <= this.count(s, 'heavy_tank')) return 'laser_tank';
      }
      return 'heavy_tank';
    }
    // olovli tank: yengil to'da yoki ko'p bino (baza yorish) bo'lsa
    if (can.includes('flame_tank') && (s.enemyLightV * 3 > g || s.enemyBuildings.length >= 8)) {
      if (this.count(s, 'flame_tank') <= this.count(s, 'light_tank')) return 'flame_tank';
    }
    return 'light_tank';
  }

  private pickAir(w: WorldView, s: Snap, f: Entity): string {
    if (this.needAa(s)) return 'interceptor';
    const can = getDef(f.defId).builds;
    // razvedka dronlari va desant transporti
    if (can.includes('drone') && this.count(s, 'drone') < this.persona.drones && w.tick >= this.nextDroneTick) {
      this.nextDroneTick = w.tick + 2 * MIN;
      return 'drone';
    }
    if (
      this.persona.useTransport &&
      can.includes('transport') &&
      this.count(s, 'transport') < 1 &&
      w.tick >= idiv(this.p.firstAttackTick * 6, 10)
    ) {
      return 'transport';
    }
    const fav = this.favorite(w, can);
    if (fav) return fav;
    const airN = this.count(s, 'gunship') + this.count(s, 'bomber') + this.count(s, 'heavy_gunship') + this.count(s, 'heavy_bomber');
    const bombers = this.count(s, 'bomber') + this.count(s, 'heavy_bomber');
    if (this.p.useBombers && s.enemyBuildings.length >= 6 && bombers * 3 < airN + 1) {
      if (can.includes('heavy_bomber') && s.enemyBuildings.length >= 8 && this.count(s, 'heavy_bomber') <= this.count(s, 'bomber')) {
        return 'heavy_bomber';
      }
      return 'bomber';
    }
    if (can.includes('heavy_gunship') && this.count(s, 'heavy_gunship') <= this.count(s, 'gunship')) return 'heavy_gunship';
    return 'gunship';
  }

  /**
   * Tasodifiy tanlov: variety% ehtimol bilan sevimli birliklardan biri, yana 5% — zavod qura oladigan
   * istalgan jangovar birlik (uslubdan tashqari ham). Yo'q bo'lsa null (oddiy tanlov davom etadi).
   */
  private favorite(w: WorldView, can: readonly string[]): string | null {
    const ok = (id: string) =>
      can.includes(id) && !SPECIAL_IDS.has(id) && getDef(id).category === 'unit' && w.isUnlocked(id, this.team) &&
      (id !== 'artillery' || this.p.useArtillery) && ((id !== 'bomber' && id !== 'heavy_bomber') || this.p.useBombers);
    const r = this.rng.int(100);
    const focus = this.plan?.focus ?? 'auto';
    if (focus !== 'auto' && r < 55) {
      const favs = FOCUS_UNITS[focus].filter(ok);
      if (favs.length) return favs[this.rng.int(favs.length)];
    }
    if (r < this.persona.variety) {
      const favs = this.persona.favorites.filter(ok);
      if (favs.length) return favs[this.rng.int(favs.length)];
    } else if (r < this.persona.variety + 5) {
      const any = can.filter(ok);
      if (any.length) return any[this.rng.int(any.length)];
    }
    return null;
  }

  /** Nechta lazer turret kerak: dushmanda atom stansiyasi bo'lsa — HQ atrofida bir nechta. */
  private wantLaserTurrets(w: WorldView, s: Snap): number {
    if (!s.landF.length) return 0;
    if (s.enemySilos > 0) return this.level === 'brutal' ? 5 : this.level === 'hard' ? 4 : this.level === 'normal' ? 3 : 2;
    if (w.tick < this.p.turretFromTick) return 0;
    if (s.enemyRangedV > 3500) return Math.max(2, this.persona.laserTurrets);
    return this.persona.laserTurrets;
  }

  // ------------------------------------------------------------------ atom raketa

  // ------------------------------------------------------------------ flot

  /** Kema zavodi joyi (kesh): shtabga eng yaqin qirg'oq joyi, undan dengiz orqali dushman bazasi yaqiniga yetiladi. */
  private yardCache: { tick: number; site: { tx: number; ty: number } | null } | null = null;
  /** Dushman shtablariga eng yaqin, kema zavodidan yetib boriladigan suv tile'lari (jamoa -> tile). */
  private navalGoals = new Map<number, { tx: number; ty: number }>();

  private yardSite(w: WorldView, s: Snap): { tx: number; ty: number } | null {
    if (!s.hq) return null;
    if (this.yardCache && w.tick - this.yardCache.tick < 3 * MIN) return this.yardCache.site;
    const m = w.map;
    // flot manbai: mavjud kema zavodi, bo'lmasa shtabga eng yaqin qirg'oq joyi
    let base: { tx: number; ty: number } | null = null;
    let site: { tx: number; ty: number } | null = null;
    const yard = s.yards[0];
    if (yard) {
      base = { tx: Math.floor(yard.x / TILE) - 1, ty: Math.floor(yard.y / TILE) - 1 };
    } else {
      const hx = Math.floor(s.hq.x / TILE);
      const hy = Math.floor(s.hq.y / TILE);
      let bd = 1 << 30;
      for (let ty = hy - 16; ty <= hy + 16; ty++)
        for (let tx = hx - 16; tx <= hx + 16; tx++) {
          const d = (tx - hx) * (tx - hx) + (ty - hy) * (ty - hy);
          if (d >= bd || !w.canPlace('shipyard', this.team, tx, ty, true)) continue;
          bd = d;
          base = { tx, ty };
        }
    }
    this.navalGoals.clear();
    if (base) {
      // dengiz: zavod atrofidagi suvdan BFS (4 yo'nalish)
      const seen = new Uint8Array(m.w * m.h);
      const q: number[] = [];
      for (let y: number = base.ty - 1; y <= base.ty + 3; y++)
        for (let x: number = base.tx - 1; x <= base.tx + 3; x++) {
          if (x < 0 || y < 0 || x >= m.w || y >= m.h) continue;
          const i = y * m.w + x;
          if (m.terrain[i] === 2 && !seen[i]) {
            seen[i] = 1;
            q.push(i);
          }
        }
      for (let k = 0; k < q.length; k++) {
        const i = q[k];
        const x = i % m.w;
        const y = (i - x) / m.w;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= m.w || ny >= m.h) continue;
          const j = ny * m.w + nx;
          if (seen[j] || m.terrain[j] !== 2) continue;
          seen[j] = 1;
          q.push(j);
        }
      }
      for (const e of w.entities) {
        if (e.hp <= 0 || !getDef(e.defId).isCommander || !w.isEnemy(this.team, e.team)) continue;
        const ex = Math.floor(e.x / TILE);
        const ey = Math.floor(e.y / TILE);
        let g: { tx: number; ty: number } | null = null;
        let gd = 15 * 15;
        for (const i of q) {
          const x = i % m.w;
          const y = (i - x) / m.w;
          const d = (x - ex) * (x - ex) + (y - ey) * (y - ey);
          if (d < gd) {
            gd = d;
            g = { tx: x, ty: y };
          }
        }
        if (g) this.navalGoals.set(e.team, g);
      }
      if (!yard && this.navalGoals.size > 0) site = base;
    }
    this.yardCache = { tick: w.tick, site };
    return site;
  }

  private queuedNavy(s: Snap): number {
    let n = 0;
    for (const [id, c] of s.queued) if (getDef(id).move === 'water') n += c;
    return n;
  }

  /** Kema tanlash: havo xavfi — fregat; keyin eng og'ir ochilgan kema, arzonlari bilan aralash. */
  private pickNaval(s: Snap, f: Entity): string {
    const can = getDef(f.defId).builds;
    if (this.needAa(s) && this.count(s, 'frigate') < 3) return 'frigate';
    const r = this.rng.int(10);
    if (can.includes('battleship') && r < 3 && this.count(s, 'battleship') < 3) return 'battleship';
    if (can.includes('missile_cruiser') && r < 5) return 'missile_cruiser';
    if (can.includes('destroyer') && r < 7) return 'destroyer';
    return r < 8 ? 'frigate' : 'patrol_boat';
  }

  /**
   * Flot: yetarli kema yig'ilgach eng yaqin dushman shtabi qirg'og'iga hujum-yurish; aks holda zavod yonida kutadi.
   * Kemalar yo'lda uchragan nishonlarga o'zi otadi.
   */
  private fleet(w: WorldView, s: Snap): void {
    if (!s.navy.length) return;
    this.yardSite(w, s);
    let goal: { tx: number; ty: number } | null = null;
    let gd = Number.MAX_SAFE_INTEGER;
    const home = s.yards[0] ?? s.navy[0];
    for (const [team, g] of this.navalGoals) {
      if (!w.players.some((p) => p.team === team && p.alive)) continue;
      const d = d2(home.x, home.y, g.tx * TILE, g.ty * TILE);
      if (d < gd) {
        gd = d;
        goal = g;
      }
    }
    const idle = s.navy.filter((u) => u.order.type === 'idle');
    if (goal && s.navy.length >= 4) {
      this.moveUnits(w, s.navy, 'attackMove', goal.tx * TILE + 500, goal.ty * TILE + 500, 2);
    } else if (!goal && idle.length && s.yards.length) {
      // dushmanga yo'l yo'q — zavod yonida qo'riqlaydi
      this.moveUnits(w, idle, 'attackMove', s.yards[0].x, s.yards[0].y, 3);
    }
  }

  /**
   * Tayyor raketa bo'lsa — eng qimmatli nishonga. Lazer qalqonlar (turretlar, qalqon tanklari) ko'p bo'lsa,
   * bir yo'la bir nechta raketa (zalp) kerak: har qalqon bitta raketaga ~450 zarar ulguradi (raketa hp 1200).
   * Zaxira yetmasa — bu nishon o'tkazib yuboriladi (raketa yig'iladi).
   */
  private nukes(w: WorldView, s: Snap): void {
    if (w.tick < this.nextNukeTick) return;
    const silos = s.silos.filter((f) => f.ammo > 0 && f.built >= getDef(f.defId).buildTime);
    if (!silos.length) return;
    let ammo = 0;
    for (const f of silos) ammo += f.ammo;
    const R = getDef('nuke').weapon!.splash;
    let best: Entity | null = null;
    let bestV = 1500;
    let bestN = 1;
    for (const c of s.enemyBuildings) {
      // atomga qarshi mudofaa: har tayyor tutuvchi raketa bitta atomni yutadi
      let anti = 0;
      for (const a of s.enemyAntiNukes) {
        const ar = getDef(a.defId).weapon!.range;
        if (d2(c.x, c.y, a.x, a.y) <= ar * ar) anti += a.ammo;
      }
      const need = 1 + anti;
      if (need > ammo) continue;
      let v = 0;
      for (const b of s.enemyBuildings) {
        if (d2(c.x, c.y, b.x, b.y) >= R * R) continue;
        const d = getDef(b.defId);
        v += fullCost(b.defId) + (d.isCommander ? 3000 : 0) + (d.builds.includes('builder') ? 1000 : 0);
      }
      for (const u of s.enemyUnits) if (d2(c.x, c.y, u.x, u.y) < R * R) v += valueOf(u);
      // atom o'zimiznikilarni ham yo'q qiladi — o'z/ittifoqchi qo'shin va binolar yaqin bo'lsa qimmatga tushadi
      for (const e of w.entities) {
        if (e.hp <= 0 || w.isEnemy(this.team, e.team) || d2(c.x, c.y, e.x, e.y) >= R * R) continue;
        v -= 2 * (w.isBuilding(e) ? fullCost(e.defId) : valueOf(e));
      }
      // har raketa ~2500 "turadi": zalp faqat nishon arzisa
      v = v - (need - 1) * 2500 + this.rng.int(300);
      if (v > bestV) {
        bestV = v;
        best = c;
        bestN = need;
      }
    }
    if (!best) {
      this.nextNukeTick = w.tick + 10 * 20;
      return;
    }
    const ids = silos.map((f) => f.id);
    for (let i = 0; i < bestN; i++) this.cmds.push({ type: 'launch', ids, x: best.x, y: best.y });
    this.nextNukeTick = w.tick + 30 * 20;
  }

  // ------------------------------------------------------------------ razvedka

  /** Bo'sh dronlar: dushman bazalari, resurs nuqtalari yoki tasodifiy joy bo'ylab razvedka. */
  private scouts(w: WorldView, s: Snap): void {
    const m = w.map;
    for (const d of s.drones) {
      if (d.order.type !== 'idle') continue;
      let x: number;
      let y: number;
      const r = this.rng.int(3);
      if (r === 0 && m.resources.length) {
        const n = m.resources[this.rng.int(m.resources.length)];
        x = n.tx * TILE + 500;
        y = n.ty * TILE + 500;
      } else if (r === 1) {
        const st = m.starts[this.rng.int(m.starts.length)];
        x = st.tx * TILE + 500;
        y = st.ty * TILE + 500;
      } else {
        x = this.rng.int(m.w) * TILE + 500;
        y = this.rng.int(m.h) * TILE + 500;
      }
      this.cmds.push({ type: 'move', ids: [d.id], x, y });
    }
  }

  // ------------------------------------------------------------------ desant

  /**
   * Yuk samolyoti bilan desant: uydagi yengil/o'rta texnikani yuklaydi, dushmanning kam himoyalangan
   * binosi (odatda ekstraktor) yoniga tushiradi; tushganlar atrofdagi binolarga hujum qiladi.
   */
  private raid(w: WorldView, s: Snap): void {
    if (!this.persona.useTransport && this.raidPhase === 0) return;
    const tr = this.raidTransportId ? w.entityById(this.raidTransportId) : undefined;
    const reset = () => {
      this.raidPhase = 0;
      this.raidTransportId = 0;
      this.raidUnits.clear();
      this.nextRaidTick = w.tick + 2 * MIN;
    };
    // tirik desantchilar: sahnada yoki transport ichida
    const inCargo = new Set<number>();
    if (tr) for (const c of tr.cargo) inCargo.add(c.id);
    for (const id of [...this.raidUnits]) if (!inCargo.has(id) && !w.entityById(id)) this.raidUnits.delete(id);

    if (this.raidPhase === 0) {
      if (w.tick < this.nextRaidTick || w.tick < idiv(this.p.firstAttackTick * 6, 10)) return;
      if (w.tick - this.lastThreatTick < MIN) return;
      const t = s.transports.find((e) => e.order.type === 'idle' && e.cargo.length === 0);
      if (!t) return;
      let room = getDef(t.defId).capacity;
      const riders: number[] = [];
      // uydagi armiyaning ko'pi bilan yarmi (baza himoyasiz qolmasin)
      let homeN = 0;
      for (const u of s.army) if (!this.wave.has(u.id)) homeN++;
      if (homeN < 8) return;
      for (const u of s.army) {
        if (riders.length * 2 >= homeN) break;
        if (this.wave.has(u.id)) continue;
        const sz = cargoSize(getDef(u.defId));
        if (sz <= 0 || sz > room) continue;
        riders.push(u.id);
        room -= sz;
      }
      if (riders.length < 3) return;
      this.raidPhase = 1;
      this.raidTransportId = t.id;
      this.raidTick = w.tick;
      for (const id of riders) this.raidUnits.add(id);
      this.cmds.push({ type: 'board', ids: riders, targetId: t.id });
      return;
    }
    if (!tr || tr.hp <= 0) {
      // transport urib tushirildi (ichidagilar ham halok) — sahnadagilar uyga qaytadi
      reset();
      return;
    }
    if (this.raidPhase === 1) {
      const waiting = [...this.raidUnits].filter((id) => !inCargo.has(id));
      if (waiting.length > 0 && w.tick - this.raidTick < 40 * 20) return;
      if (tr.cargo.length === 0) {
        if (waiting.length) this.cmds.push({ type: 'stop', ids: waiting });
        reset();
        return;
      }
      // chiqa olmaganlar desantdan chiqariladi
      if (waiting.length) {
        this.cmds.push({ type: 'stop', ids: waiting });
        for (const id of waiting) this.raidUnits.delete(id);
      }
      const tgt = this.raidTarget(s);
      if (!tgt) {
        this.cmds.push({ type: 'unload', ids: [tr.id], x: this.gatherX, y: this.gatherY });
        this.raidPhase = 3;
        return;
      }
      this.cmds.push({ type: 'unload', ids: [tr.id], x: tgt.x, y: tgt.y });
      this.raidPhase = 2;
      this.raidTick = w.tick;
      return;
    }
    if (this.raidPhase === 2) {
      if (tr.cargo.length > 0) {
        // uzoq vaqt tushira olmadi (suv/tosh ustida) — uyga qaytib tushiradi
        if (w.tick - this.raidTick > 90 * 20) {
          this.cmds.push({ type: 'unload', ids: [tr.id], x: this.gatherX, y: this.gatherY });
          this.raidPhase = 3;
        }
        return;
      }
      this.raidPhase = 3;
      this.cmds.push({ type: 'move', ids: [tr.id], x: this.gatherX, y: this.gatherY });
    }
    // 3: jang — atrofdagi eng yaqin dushman binosiga
    const units: Entity[] = [];
    for (const id of this.raidUnits) {
      const e = w.entityById(id);
      if (e) units.push(e);
    }
    if (units.length === 0) {
      if (tr.cargo.length === 0) reset();
      return;
    }
    let cx = 0;
    let cy = 0;
    for (const u of units) {
      cx += u.x;
      cy += u.y;
    }
    cx = idiv(cx, units.length);
    cy = idiv(cy, units.length);
    const t = this.pickTarget(s, cx, cy, false, 0);
    if (t) this.moveUnits(w, units, 'attackMove', t.x, t.y);
    else {
      this.moveUnits(w, units, 'attackMove', this.gatherX, this.gatherY);
      reset();
    }
  }

  /** Desant nishoni: kam himoyalangan dushman binolari ichidan tasodifiy (eng yaxshi 3 tadan biri). */
  private raidTarget(s: Snap): Entity | null {
    const scored: Array<{ e: Entity; v: number }> = [];
    for (const b of s.enemyBuildings) {
      let def = 0;
      for (const t of s.enemyThreats) {
        if (d2(b.x, b.y, t.x, t.y) < 9 * TILE * 9 * TILE) def += getDef(t.defId).category === 'building' ? fullCost(t.defId) : valueOf(t);
      }
      const fam = familyOf(b.defId);
      const bonus = fam === 'extractor' ? 300 : getDef(b.defId).builds.includes('builder') ? 200 : 0;
      scored.push({ e: b, v: def - bonus });
    }
    if (!scored.length) return null;
    scored.sort((a, b) => a.v - b.v || a.e.id - b.e.id);
    const n = Math.min(3, scored.length);
    return scored[this.rng.int(n)].e;
  }

  // ------------------------------------------------------------------ armiya

  private attackThreshold(w: WorldView): number {
    const p = this.p;
    return Math.min(p.attackCap, p.attackBase + idiv(w.tick * p.attackPerMin, MIN));
  }

  private army(w: WorldView, s: Snap): void {
    const alive = new Set<number>();
    for (const u of s.army) alive.add(u.id);
    for (const id of [...this.wave]) if (!alive.has(id)) this.wave.delete(id);

    const home: Entity[] = [];
    const wave: Entity[] = [];
    let homeV = 0;
    let waveV = 0;
    for (const u of s.army) {
      if (this.raidUnits.has(u.id)) continue;
      if (this.wave.has(u.id)) {
        wave.push(u);
        waveV += valueOf(u);
      } else {
        home.push(u);
        homeV += valueOf(u);
      }
    }

    // --- himoya: bazaga yaqin dushmanlar
    const threat = this.findThreat(s);
    if (threat.value > 0) {
      // yangi hujum epizodi: oldingisidan keyin kamida 1 daqiqa tinchlik bo'lgan
      if (w.tick - this.lastThreatTick >= MIN) {
        this.threatEpisodes.push(w.tick);
        if (this.threatEpisodes.length > 4) this.threatEpisodes.shift();
      }
      this.lastThreatTick = w.tick;
      if (wave.length && threat.value * 2 > homeV) {
        // to'lqinni qaytaramiz
        for (const u of wave) home.push(u);
        homeV += waveV;
        this.wave.clear();
        wave.length = 0;
        waveV = 0;
      }
      if (home.length) this.moveUnits(w, home, 'attackMove', threat.x, threat.y, 3);
    } else {
      // --- yig'ilish
      if (home.length) this.moveUnits(w, home, 'attackMove', this.gatherX, this.gatherY);
    }

    // --- hujum
    const thr = this.attackThreshold(w);
    const capped = this.capLeft(w, s) <= 2;
    // kutish cho'zilsa talab qilinadigan ustunlik asta kamayadi (tiqilib qolmaslik uchun)
    const ratio = Math.max(70, this.p.attackRatio - idiv((w.tick - this.lastWaveEnd) * 10, MIN));
    // himoya binolarining yarmi ham hisobga olinadi: baza hujumida himoyachi ustunlikka ega
    const strongEnough = homeV * 100 >= (s.enemyArmyV + idiv(s.enemyStaticV, 2)) * ratio;
    const stance = this.plan?.stance ?? 'auto';
    let launch = w.tick >= this.p.firstAttackTick && ((homeV >= thr && strongEnough) || (capped && homeV >= idiv(thr, 2)));
    // general: "hujum" — chegaraning yarmi yetarli va erta ham chiqadi; "mudofaa"/"kengayish" — faqat armiya to'lib qolsa
    if (stance === 'attack') launch ||= w.tick >= Math.min(this.p.firstAttackTick, 3 * MIN) && homeV >= idiv(thr, 2);
    else if (stance === 'defend' || stance === 'expand') launch = capped && homeV >= idiv(thr, 2);
    if (threat.value === 0 && home.length && (launch || (wave.length > 0 && this.joinWave(home, homeV, thr)))) {
      for (const u of home) {
        this.wave.add(u.id);
        wave.push(u);
        waveV += valueOf(u);
      }
      if (this.waveStart === 0 || waveV > this.waveStart) this.waveStart = waveV;
      home.length = 0;
    }

    if (wave.length === 0) {
      if (this.waveStart > 0) this.lastWaveEnd = w.tick;
      this.waveStart = 0;
      this.waveTargetId = 0;
      return;
    }

    // to'lqin kuchsizlandi — qaytish
    const late = w.tick >= 20 * MIN;
    const regroup = late ? idiv(this.p.regroupPct, 2) : this.p.regroupPct;
    if (waveV * 100 < this.waveStart * regroup) {
      this.lastWaveEnd = w.tick;
      this.wave.clear();
      this.waveStart = 0;
      this.waveTargetId = 0;
      this.moveUnits(w, wave, 'attackMove', this.gatherX, this.gatherY);
      return;
    }

    // to'lqin markazi
    let cx = 0;
    let cy = 0;
    for (const u of wave) {
      cx += u.x;
      cy += u.y;
    }
    cx = idiv(cx, wave.length);
    cy = idiv(cy, wave.length);

    // mahalliy kuchlar nisbati yomon — chekinish
    if (this.p.retreatRatio > 0) {
      let local = 0;
      const R = 11 * TILE;
      for (const t of s.enemyThreats) {
        if (d2(cx, cy, t.x, t.y) >= R * R) continue;
        local += getDef(t.defId).category === 'building' ? (getDef(t.defId).isCommander ? HQ_GUN_VALUE : fullCost(t.defId)) : valueOf(t);
      }
      if (local * 100 > waveV * this.p.retreatRatio) {
        this.wave.clear();
        this.waveStart = 0;
        this.waveTargetId = 0;
        this.lastWaveEnd = w.tick;
        this.moveUnits(w, wave, 'attackMove', this.gatherX, this.gatherY);
        return;
      }
    }

    // nishon
    let tgt = this.waveTargetId ? w.entityById(this.waveTargetId) : undefined;
    // bir nishonga 2 daqiqadan ko'p urinish — u himoyalangan; boshqasini (kech o'yinda HQ) tanlaymiz
    if (tgt && w.tick - this.waveTargetTick > TARGET_TIMEOUT) {
      this.staleTargetId = tgt.id;
      tgt = undefined;
    }
    if (!tgt || tgt.hp <= 0 || !w.isEnemy(this.team, tgt.team)) {
      tgt = this.pickTarget(s, cx, cy, w.tick >= 12 * MIN, this.staleTargetId, this.plan?.target ?? -1);
      this.waveTargetId = tgt ? tgt.id : 0;
      this.waveTargetTick = w.tick;
    }
    if (!tgt) {
      this.moveUnits(w, wave, 'attackMove', this.gatherX, this.gatherY);
      return;
    }
    // birga yurish: hamma nishonga yuradi, lekin markazdan ancha oldinlab ketganlar (jangda emas) markazni kutadi.
    // (To'g'ri chiziqli oraliq nuqta tosh/suv ortiga tushib, to'lqinni oldinga-orqaga tebratardi.)
    if (this.p.cohesion) {
      const dc = isqrtSmall(d2(cx, cy, tgt.x, tgt.y));
      if (dc > 10 * TILE) {
        const lead = dc - 6 * TILE;
        const go: Entity[] = [];
        const wait: Entity[] = [];
        for (const u of wave) {
          if (u.targetId === 0 && d2(u.x, u.y, tgt.x, tgt.y) < lead * lead) wait.push(u);
          else go.push(u);
        }
        if (wait.length) this.moveUnits(w, wait, 'attackMove', cx, cy, 3);
        if (go.length) this.moveUnits(w, go, 'attackMove', tgt.x, tgt.y);
        return;
      }
    }
    this.moveUnits(w, wave, 'attackMove', tgt.x, tgt.y);
  }

  private joinWave(home: Entity[], homeV: number, thr: number): boolean {
    if (this.p.reinforce) return home.length >= 4;
    return homeV >= idiv(thr, 2);
  }

  /** Bazaga yaqin dushman kuchi: qiymat va eng xavfli nuqta. */
  private findThreat(s: Snap): { value: number; x: number; y: number } {
    let value = 0;
    let bx = 0;
    let by = 0;
    let best = Infinity;
    if (!s.hq) return { value, x: 0, y: 0 };
    const R = this.p.defendRadius;
    const near = 9 * TILE;
    for (const e of s.enemyUnits) {
      if (!isArmed(e)) continue;
      const dh = d2(e.x, e.y, s.hq.x, s.hq.y);
      let hit = dh < R * R;
      if (!hit) {
        for (const b of s.buildings) {
          if (familyOf(b.defId) === 'extractor' && !this.p.defendExtractors) continue;
          if (d2(e.x, e.y, b.x, b.y) < near * near) {
            hit = true;
            break;
          }
        }
      }
      if (!hit) continue;
      value += valueOf(e);
      if (dh < best) {
        best = dh;
        bx = e.x;
        by = e.y;
      }
    }
    return { value, x: bx, y: by };
  }

  /** Hujum nishoni: avval ekstraktorlar, keyin HQ, keyin boshqa binolar. */
  private pickTarget(s: Snap, cx: number, cy: number, late: boolean, skipId: number, focusTeam = -1): Entity | undefined {
    let best: Entity | undefined;
    let bestScore = Infinity;
    for (const b of s.enemyBuildings) {
      if (b.id === skipId) continue;
      let dd = isqrtSmall(d2(cx, cy, b.x, b.y));
      // general tanlagan raqib birinchi
      if (focusTeam >= 0 && b.team !== focusTeam) dd += 60 * TILE;
      // erta: iqtisodga zarba (ekstraktorlar); kech (12+ daqiqa): o'yinni tugatish uchun HQ
      const fam = familyOf(b.defId);
      if (fam === 'extractor') dd -= late ? 2 * TILE : 10 * TILE;
      else if (getDef(b.defId).isCommander) dd -= late ? 30 * TILE : 5 * TILE;
      else if (fam === 'turret') dd += 4 * TILE;
      if (dd < bestScore) {
        bestScore = dd;
        best = b;
      }
    }
    if (best) return best;
    for (const u of s.enemyUnits) {
      const dd = d2(cx, cy, u.x, u.y);
      if (dd < bestScore) {
        bestScore = dd;
        best = u;
      }
    }
    return best;
  }

  /** Guruhga buyruq; bir xil buyruqni qayta-qayta yubormaslik uchun xotira bilan. */
  private moveUnits(w: WorldView, units: Entity[], kind: 'move' | 'attackMove', x: number, y: number, grid = 1): void {
    const g = grid * TILE;
    const key = (Math.floor(x / g) * 4096 + Math.floor(y / g)) * 2 + (kind === 'move' ? 1 : 0);
    const ids: number[] = [];
    for (const u of units) {
      const m = this.dest.get(u.id);
      if (m && m.key === key) {
        // xuddi shu joyga yuborilgan; to'xtab qolgan va uzoqda bo'lsa — qayta
        if (u.order.type !== 'idle' || w.tick - m.tick < 400) continue;
        if (d2(u.x, u.y, x, y) < 4 * TILE * 4 * TILE) continue;
      }
      this.dest.set(u.id, { key, tick: w.tick });
      ids.push(u.id);
    }
    if (ids.length === 0) return;
    ids.sort((a, b) => a - b);
    this.cmds.push({ type: kind, ids, x, y });
  }

  private cleanup(w: WorldView): void {
    for (const id of [...this.dest.keys()]) {
      const e = w.entityById(id);
      if (!e || e.hp <= 0) this.dest.delete(id);
    }
    for (const id of [...this.pending.keys()]) {
      const e = w.entityById(id);
      if (!e || e.hp <= 0) this.pending.delete(id);
    }
  }
}
