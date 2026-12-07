// Urush tumani (fog of war) — FAQAT render/UI qatlami uchun. Sim to'liq ma'lumotli va
// deterministik qoladi; tuman sim'ga hech narsa bermaydi, faqat mahalliy o'yinchi nimani
// ko'rishi va bosishi mumkinligini cheklaydi.
//
// Holatlar (tile bo'yicha): 0 — o'rganilmagan (qora), 1 — o'rganilgan, hozir ko'rinmaydi
// (xira; relyef + dushman binolarining so'nggi ko'rilgan "arvohlari"), 2 — ko'rinadi.
import type { Entity, MapView, WorldView } from '../sim/types';

export const FOG_UNEXPLORED = 0;
export const FOG_EXPLORED = 1;
export const FOG_VISIBLE = 2;

/** Qayta hisoblash oralig'i (real vaqt, ms) — ~10 Hz. */
const RECOMPUTE_MS = 100;
/** Qurilayotgan bino ko'rish radiusi (tile, footprint yarmiga qo'shiladi). */
const SITE_SIGHT_EXTRA = 1.5;
/** Uchayotgan o'z/ittifoqchi atom raketasi atrofida ochiladigan radius (tile). */
const NUKE_SIGHT = 4;

/** Dushman binosining so'nggi ko'rilgan holati. */
export interface BuildingMemo {
  id: number;
  defId: string;
  team: number;
  /** Markaz, milli-tile. */
  x: number;
  y: number;
  size: number;
  complete: boolean;
  /** Qurilish ulushi 0..1 (so'nggi ko'rilgan). */
  built: number;
}

/** UI va renderer uchun faqat o'qish interfeysi. */
export interface FogView {
  /** Tuman yoqilganmi va hali to'liq ochilmaganmi (false bo'lsa — hamma narsa ko'rinadi). */
  readonly active: boolean;
  /** Har qayta hisoblashda oshadi (minimap keshi uchun). */
  readonly version: number;
  readonly w: number;
  readonly h: number;
  /** Tile holati (FOG_*); xaritadan tashqarida — FOG_UNEXPLORED. */
  tileState(tx: number, ty: number): number;
  /** Milli-tile nuqta hozir ko'rinadimi. */
  pointVisible(mx: number, my: number): boolean;
  /** Mahalliy o'yinchi bu ob'ektni hozir ko'radimi (o'zimiz/ittifoqchi — doim). */
  entityVisible(world: WorldView, e: Entity): boolean;
  /** So'nggi ko'rilgan dushman binolari (yo'q qilingan bo'lishi ham mumkin). */
  readonly memos: ReadonlyMap<number, BuildingMemo>;
  /** Resurs nuqtasi (indeks) band deb ma'lummi (so'nggi ko'rilgan holat). */
  nodeClaimed(world: WorldView, index: number): boolean;
}

export class Fog implements FogView {
  /** Sozlama: tuman yoqilganmi. */
  enabled = true;
  /** Rejim: true — birliklar borgan joy ochiq qoladi; false — klassik (ketgach xira bo'ladi). */
  keep = false;
  /** O'yin tugadi / mag'lub bo'ldik — hamma narsa ochiq. */
  revealed = false;
  version = 0;
  w = 0;
  h = 0;
  /** FOG_* holatlari, indeks = ty * w + tx. */
  state = new Uint8Array(0);
  readonly memos = new Map<number, BuildingMemo>();

  private explored = new Uint8Array(0);
  /** So'nggi ko'rilgan holat: resurs nuqtasi band edimi (1/0). */
  private nodeSeen = new Uint8Array(0);
  /** Doira niqoblari: kalit = radius*2 (yarim tile qadam) -> har qator yarim kengligi. */
  private masks = new Map<number, Int16Array>();
  private lastTick = -1;
  private lastMs = -1e9;
  private team = 0;

  get active(): boolean {
    return this.enabled && !this.revealed;
  }

  /** Yangi o'yin. */
  reset(map: MapView, team: number, enabled: boolean, keep = this.keep): void {
    this.enabled = enabled;
    this.keep = keep;
    this.revealed = false;
    this.team = team;
    this.w = map.w;
    this.h = map.h;
    this.state = new Uint8Array(map.w * map.h);
    this.explored = new Uint8Array(map.w * map.h);
    this.nodeSeen = new Uint8Array(map.resources.length);
    this.memos.clear();
    this.lastTick = -1;
    this.lastMs = -1e9;
    this.version++;
  }

  /** Hamma narsani ochish (o'yin oxiri). */
  revealAll(): void {
    if (this.revealed) return;
    this.revealed = true;
    this.memos.clear();
    this.version++;
  }

  /** Har kadr chaqiriladi; o'zi ~10 Hz ga cheklaydi. true = grid yangilandi. */
  update(world: WorldView, force = false): boolean {
    if (!this.active) return false;
    const now = performance.now();
    if (!force && (world.tick === this.lastTick || now - this.lastMs < RECOMPUTE_MS)) return false;
    this.lastTick = world.tick;
    this.lastMs = now;
    this.recompute(world);
    return true;
  }

  private mask(r: number): Int16Array {
    const key = Math.max(1, Math.round(r * 2));
    let m = this.masks.get(key);
    if (!m) {
      const R = key / 2;
      const n = Math.floor(R);
      m = new Int16Array(n * 2 + 1);
      for (let dy = -n; dy <= n; dy++) m[dy + n] = Math.floor(Math.sqrt(Math.max(0, R * R - dy * dy)));
      this.masks.set(key, m);
    }
    return m;
  }

  /**
   * Milli-tile nuqta atrofida r tile radiusli doirani ko'rinadigan qiladi.
   * remember = true — doimiy ochiladi (o'rganilgan joy keyin ham ochiq qoladi).
   */
  private revealCircle(mx: number, my: number, r: number, remember: boolean): void {
    const { w, h } = this;
    const st = this.state;
    const ex = this.explored;
    const m = this.mask(r);
    const n = (m.length - 1) >> 1;
    const cx = Math.floor(mx / 1000);
    const cy = Math.floor(my / 1000);
    const y0 = Math.max(0, cy - n), y1 = Math.min(h - 1, cy + n);
    for (let y = y0; y <= y1; y++) {
      const hw = m[y - cy + n];
      const x0 = Math.max(0, cx - hw), x1 = Math.min(w - 1, cx + hw);
      if (x0 > x1) continue;
      const row = y * w;
      st.fill(FOG_VISIBLE, row + x0, row + x1 + 1);
      if (remember) ex.fill(1, row + x0, row + x1 + 1);
    }
  }

  private recompute(world: WorldView): void {
    const { w } = this;
    const st = this.state;
    const ex = this.explored;
    st.fill(0);
    const team = this.team;

    // 1) Ko'rish doiralari
    for (const e of world.entities) {
      if (e.team !== team && world.isEnemy(team, e.team)) continue;
      const d = world.def(e);
      let r = d.sight / 1000;
      if (d.category === 'building' && !world.isComplete(e)) r = Math.min(r, d.size / 2 + SITE_SIGHT_EXTRA);
      if (r <= 0) continue;
      this.revealCircle(e.x, e.y, r, true);
    }
    // "Ochiq qoladi" rejimi: birliklar bir marta borgan joy ochiq qoladi (ortga qaytganda ham tuman yopilmaydi).
    // Klassik rejim: ketgach joy xira (o'rganilgan) bo'ladi.
    const seen = this.keep ? FOG_VISIBLE : FOG_EXPLORED;
    for (let i = 0; i < st.length; i++) if (st[i] === 0 && ex[i]) st[i] = seen;
    // Uchayotgan o'z/ittifoqchi atom raketasi yo'lini ochib boradi; portlasa yoki urib tushirilsa
    // snaryad yo'qoladi va tuman yana yopiladi.
    for (const p of world.projectiles) {
      if (p.kind !== 'nuke' || p.hp <= 0) continue;
      if (p.team !== team && world.isEnemy(team, p.team)) continue;
      this.revealCircle(p.x, p.y, NUKE_SIGHT, false);
    }

    // 2) Dushman binolari xotirasi
    for (const e of world.entities) {
      if (e.team === team || !world.isEnemy(team, e.team) || !world.isBuilding(e)) continue;
      if (!this.footprintVisible(e.x, e.y, world.def(e).size)) continue;
      const d = world.def(e);
      const built = d.buildTime > 0 ? Math.min(1, e.built / d.buildTime) : 1;
      const m = this.memos.get(e.id);
      if (m) {
        m.x = e.x;
        m.y = e.y;
        m.complete = built >= 1;
        m.built = built;
      } else {
        this.memos.set(e.id, { id: e.id, defId: e.defId, team: e.team, x: e.x, y: e.y, size: d.size, complete: built >= 1, built });
      }
    }
    for (const [id, m] of this.memos) {
      // Joyi ko'rinib turibdi, lekin bino ko'rinmadi — demak yo'q (yoki boshqa ob'ekt)
      const e = world.entityById(id);
      if ((!e || e.defId !== m.defId) && this.footprintVisible(m.x, m.y, m.size)) this.memos.delete(id);
    }

    // 3) Resurs nuqtalari: band/bo'shligi faqat ko'ringanda yangilanadi
    const res = world.map.resources;
    for (let i = 0; i < res.length; i++) {
      const r = res[i];
      if (st[r.ty * w + r.tx] === FOG_VISIBLE) this.nodeSeen[i] = r.extractorId !== 0 ? 1 : 0;
    }
    this.version++;
  }

  private footprintVisible(mx: number, my: number, size: number): boolean {
    const s = Math.max(1, size);
    const tx0 = Math.floor((mx - s * 500) / 1000 + 0.001);
    const ty0 = Math.floor((my - s * 500) / 1000 + 0.001);
    for (let y = ty0; y < ty0 + s; y++) {
      if (y < 0 || y >= this.h) continue;
      for (let x = tx0; x < tx0 + s; x++) {
        if (x < 0 || x >= this.w) continue;
        if (this.state[y * this.w + x] === FOG_VISIBLE) return true;
      }
    }
    return false;
  }

  tileState(tx: number, ty: number): number {
    if (!this.active) return FOG_VISIBLE;
    if (tx < 0 || ty < 0 || tx >= this.w || ty >= this.h) return FOG_UNEXPLORED;
    return this.state[ty * this.w + tx];
  }

  pointVisible(mx: number, my: number): boolean {
    return this.tileState(Math.floor(mx / 1000), Math.floor(my / 1000)) === FOG_VISIBLE;
  }

  entityVisible(world: WorldView, e: Entity): boolean {
    if (!this.active) return true;
    if (e.team === this.team || !world.isEnemy(this.team, e.team)) return true;
    const d = world.def(e);
    if (d.category === 'building') return this.footprintVisible(e.x, e.y, d.size);
    return this.pointVisible(e.x, e.y);
  }

  nodeClaimed(world: WorldView, index: number): boolean {
    const r = world.map.resources[index];
    if (!r) return false;
    if (!this.active) return r.extractorId !== 0;
    // O'zimizniki/ittifoqchiniki — darhol ma'lum; qolgani — so'nggi ko'rilgan holat
    if (r.extractorId !== 0) {
      const ext = world.entityById(r.extractorId);
      if (ext && (ext.team === this.team || !world.isEnemy(this.team, ext.team))) return true;
    }
    return this.nodeSeen[index] === 1;
  }
}
