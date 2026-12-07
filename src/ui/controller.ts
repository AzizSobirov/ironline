// O'yin kontrolleri: kiritishni (tanlash, buyruqlar, rejimlar, guruhlar) Command'larga aylantiradi.
import type { InputCallbacks, Mods } from '../game/input';
import { MILLI_TO_PX, TILE_PX } from '../game/camera';
import type { Entity, ResourceNode } from '../sim/types';
import { cargoSize, getDef } from '../sim/defs';
import { LOCAL_TEAM, type GameCtx } from './ctx';

export type TargetCmd = 'attackMove' | 'patrol' | 'guard' | 'unload' | 'launch';

export type Mode =
  | { kind: 'none' }
  | { kind: 'place'; defId: string; tx: number; ty: number; has: boolean; valid: boolean }
  /** added — shu rejimda patrul marshrutiga qo'shilgan nuqtalar soni (faqat patrul). */
  | { kind: 'target'; cmd: TargetCmd; added: number }
  /** Sinov maydoni: bosilgan joyga istalgan jamoa uchun birlik/bino qo'yish (rejim bosishdan keyin ham saqlanadi). */
  | { kind: 'spawn'; defId: string; team: number; tx: number; ty: number; has: boolean };

/** Sinov maydoni rejimida bosish: x,y — milli-tile (birlik uchun), tx,ty — bino chap-yuqori tile'i. */
export type SpawnHandler = (defId: string, team: number, x: number, y: number, tx: number, ty: number) => void;

const TARGET_HINT: Record<TargetCmd, string> = {
  attackMove: 'Hujum-yurish: nuqtani tanlang',
  patrol: 'Patrul: nuqtalarni ketma-ket bosing',
  guard: "Qo'riqlash: o'z ob'ektingizni tanlang",
  unload: 'Yukni tushirish: joyni tanlang',
  launch: 'Atom raketa: nishonni tanlang',
};

const GROUP_DBL_MS = 400;
const DESTRUCT_MS = 2500;

export class Controller {
  mode: Mode = { kind: 'none' };
  /** Rejim o'zgarganda (kursor, holat chipi, tasdiqlash paneli). */
  onModeChange: () => void = () => {};
  /** Qurish paneli tezkor tugmasi (hud.ts o'rnatadi). */
  panelHotkey: (key: string, shift: boolean) => boolean = () => false;
  panelActive: () => boolean = () => false;
  /** Sinov maydoni: spawn rejimidagi bosish (main.ts o'rnatadi). */
  onSpawn: SpawnHandler = () => {};
  /** O'zini portlatish tasdiq kutilmoqda (vaqt belgisi, 0 = yo'q). */
  destructArmedAt = 0;
  /** So'nggi signal joyi (dunyo pikseli) — Space bilan o'tish. */
  lastAlert: { x: number; y: number } | null = null;

  private groups: number[][] = Array.from({ length: 10 }, () => []);
  private lastGroup = { n: -1, t: 0 };
  private hoverPt: { sx: number; sy: number } | null = null;
  /** Shift bosib turilibdimi (patrul oldindan ko'rinishi uchun). */
  private shiftHeld = false;

  constructor(private ctx: GameCtx) {
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Shift') this.shiftHeld = true;
    });
    window.addEventListener('keyup', (e) => {
      if (e.key === 'Shift') this.shiftHeld = false;
    });
    window.addEventListener('blur', () => (this.shiftHeld = false));
  }

  reset(): void {
    this.cancelMode();
    this.groups = Array.from({ length: 10 }, () => []);
    this.lastAlert = null;
    this.destructArmedAt = 0;
  }

  // ------------------------------------------------------------- tanlov yordamchilari

  private get world() {
    return this.ctx.world;
  }

  /** Boshqarsa bo'ladimi: o'ziniki yoki ittifoqdoshniki. */
  private controllable(e: Entity): boolean {
    if (this.ctx.spectator) return false;
    return e.team === LOCAL_TEAM || !this.world.isEnemy(LOCAL_TEAM, e.team);
  }

  selected(): Entity[] {
    const out: Entity[] = [];
    for (const id of this.ctx.selection) {
      const e = this.world.entityById(id);
      if (e && this.controllable(e)) out.push(e);
    }
    return out;
  }

  /** Harakatlanuvchi birliklar. */
  selUnits(): Entity[] {
    return this.selected().filter((e) => !this.world.isBuilding(e));
  }

  selBuilders(): Entity[] {
    return this.selUnits().filter((e) => {
      const d = this.world.def(e);
      return d.buildPower > 0 && d.builds.length > 0;
    });
  }

  /** Tayyor, ishlab chiqara oladigan binolar. */
  selFactories(): Entity[] {
    return this.selected().filter((e) => this.world.isBuilding(e) && this.world.isComplete(e) && this.world.def(e).builds.length > 0);
  }

  /** Birlik chiqaradigan zavodlar (yig'ilish nuqtasi uchun; faqat yangilanish beradigan binolar — masalan, ekstraktor — kirmaydi). */
  selRallyFactories(): Entity[] {
    return this.selFactories().filter((f) => this.world.def(f).builds.some((id) => !getDef(id).upgradeFrom && getDef(id).category === 'unit'));
  }

  /** Tanlangan transportlar. */
  selTransports(): Entity[] {
    return this.selUnits().filter((e) => this.world.def(e).capacity > 0);
  }

  /** Tanlangan atom stansiyalari (atomga qarshi mudofaa emas — u o'zi uchiradi). */
  selSilos(): Entity[] {
    return this.selFactories().filter((e) => this.world.def(e).builds.includes('nuke'));
  }

  private setSelection(ids: Iterable<number>, additive = false): void {
    const sel = this.ctx.selection;
    if (this.ctx.spectator) {
      // Tomosha: hech narsa tanlanmaydi — birinchi ob'ekt faqat ko'rish uchun ochiladi
      sel.clear();
      this.ctx.inspectId = 0;
      for (const id of ids) {
        this.ctx.inspectId = id;
        break;
      }
      this.ctx.selectionChanged();
      return;
    }
    if (!additive) sel.clear();
    for (const id of ids) sel.add(id);
    this.ctx.inspectId = 0;
    if (this.mode.kind === 'place' && this.selBuilders().length === 0) this.cancelMode();
    this.ctx.selectionChanged();
  }

  keepOnlyType(defId: string): void {
    this.setSelection(this.selected().filter((e) => e.defId === defId).map((e) => e.id));
  }

  removeType(defId: string): void {
    this.setSelection(this.selected().filter((e) => e.defId !== defId).map((e) => e.id));
  }

  selectOnly(id: number): void {
    this.setSelection([id]);
  }

  /** tight: faqat tana ustida (kichik zahira) — birliklar tanlanganda yonidagi bo'sh joyga buyruq berish uchun. */
  private pick(sx: number, sy: number, touch: boolean, team: number | null, tight = false): Entity | null {
    const r = this.ctx.renderer;
    const w = r.cam.screenToWorld(sx, sy);
    const slack = tight ? (touch ? 0.35 : 0.12) : touch ? 1.2 : 0.7;
    const radius = (TILE_PX * slack) / Math.max(0.6, r.cam.zoom);
    return r.pickEntity(this.world, w.x, w.y, radius, team, this.ctx.alpha());
  }

  private clampWorld(wx: number, wy: number): { x: number; y: number } {
    const m = this.world.map;
    return {
      x: Math.min(m.w * TILE_PX - 1, Math.max(0, wx)),
      y: Math.min(m.h * TILE_PX - 1, Math.max(0, wy)),
    };
  }

  /** Dunyo pikseli -> milli-tile. */
  private milli(px: number): number {
    return Math.round(px / MILLI_TO_PX);
  }

  /** Tile ostidagi bo'sh (ma'lum bo'yicha) resurs nuqtasi (radius tile'larda). */
  freeNodeNear(wx: number, wy: number, radiusTiles: number): ResourceNode | null {
    const fx = wx / TILE_PX;
    const fy = wy / TILE_PX;
    let best: ResourceNode | null = null;
    let bd = radiusTiles * radiusTiles;
    const res = this.world.map.resources;
    const fog = this.ctx.renderer.fog;
    for (let i = 0; i < res.length; i++) {
      const n = res[i];
      // Tuman: band/bo'shligi — mahalliy o'yinchi bilgan holat bo'yicha
      if (fog.nodeClaimed(this.world, i)) continue;
      const dx = n.tx + 0.5 - fx;
      const dy = n.ty + 0.5 - fy;
      const d = dx * dx + dy * dy;
      if (d <= bd) {
        bd = d;
        best = n;
      }
    }
    return best;
  }

  // --------------------------------------------------------------------- rejimlar

  setMode(m: Mode): void {
    this.mode = m;
    if (m.kind !== 'place' && m.kind !== 'spawn') this.ctx.renderer.setPlacement(null);
    if (!(m.kind === 'target' && m.cmd === 'patrol')) this.ctx.renderer.setPatrolPreview(null);
    this.onModeChange();
  }

  /** Har kadr (render oldidan): patrul rejimida kursorgacha oldindan ko'rish chizig'i (kamera surilsa ham to'g'ri). */
  frame(): void {
    const m = this.mode;
    if (m.kind !== 'target' || m.cmd !== 'patrol') return;
    const hp = this.hoverPt;
    if (!hp) {
      this.ctx.renderer.setPatrolPreview(null);
      return;
    }
    const w = this.ctx.renderer.cam.screenToWorld(hp.sx, hp.sy);
    const p = this.clampWorld(w.x, w.y);
    this.ctx.renderer.setPatrolPreview({ x: p.x, y: p.y, extend: this.shiftHeld || m.added > 0 });
  }

  cancelMode(): void {
    if (this.mode.kind === 'none') return;
    this.setMode({ kind: 'none' });
  }

  modeHint(touch = false): string {
    const m = this.mode;
    if (m.kind === 'target' && m.cmd === 'patrol' && m.added > 0) {
      return `Patrul: ${m.added} nuqta · yana bosing — qo'shish, o'ng tugma — tugatish`;
    }
    if (m.kind === 'target') return TARGET_HINT[m.cmd];
    if (m.kind === 'place') {
      return `${getDef(m.defId).name}: joyni tanlang${touch ? '' : " · Shift — ketma-ket qo'yish"}`;
    }
    if (m.kind === 'spawn') return `Sandbox: ${getDef(m.defId).name} — bosib qo'ying${touch ? '' : " · o'ng tugma — tugatish"}`;
    return '';
  }

  /** Patrul rejimida kamida bitta nuqta qo'yilganmi (unda rejimni yopish "Tayyor" — bekor qilish emas). */
  patrolInProgress(): boolean {
    const m = this.mode;
    return m.kind === 'target' && m.cmd === 'patrol' && m.added > 0;
  }

  beginTarget(cmd: TargetCmd): void {
    if (cmd === 'launch') {
      const silos = this.selSilos();
      if (!silos.length) return;
      if (!silos.some((f) => f.ammo > 0)) {
        this.ctx.toast("Tayyor atom raketa yo'q", 'warn', 'nuke-empty', 1500);
        return;
      }
      this.setMode({ kind: 'target', cmd, added: 0 });
      return;
    }
    if (cmd === 'unload' && !this.selTransports().some((t) => t.cargo.length > 0)) return;
    if (this.selUnits().length === 0) return;
    this.setMode({ kind: 'target', cmd, added: 0 });
  }

  beginPlacement(defId: string): void {
    const d = getDef(defId);
    if (!this.world.isUnlocked(defId, LOCAL_TEAM)) {
      this.ctx.toast(`Talab: ${d.requires ? getDef(d.requires).name : '—'}`, 'warn', 'locked', 1200);
      return;
    }
    if (this.selBuilders().length === 0) return;
    this.setMode({ kind: 'place', defId, tx: 0, ty: 0, has: false, valid: false });
    if (this.hoverPt) this.updateGhost(this.hoverPt.sx, this.hoverPt.sy);
  }

  /** Arvohni kursor ostiga joylash (footprint markazi kursorda). */
  /** Sinov maydoni: spawn rejimini boshlash (bir xil ob'ekt qayta tanlansa — o'chadi). */
  beginSpawn(defId: string, team: number): void {
    const m = this.mode;
    if (m.kind === 'spawn' && m.defId === defId && m.team === team) {
      this.cancelMode();
      return;
    }
    this.setMode({ kind: 'spawn', defId, team, tx: 0, ty: 0, has: false });
    if (this.hoverPt) this.updateGhost(this.hoverPt.sx, this.hoverPt.sy);
  }

  /**
   * Sinov maydoni drag & drop: paneldan sudralayotgan ob'ekt. sx,sy — xarita elementiga nisbatan
   * (null — kursor xarita ustida emas: arvoh yashiriladi).
   */
  dragSpawn(defId: string, team: number, sx: number | null, sy: number | null): void {
    const m = this.mode;
    if (m.kind !== 'spawn' || m.defId !== defId || m.team !== team) this.setMode({ kind: 'spawn', defId, team, tx: 0, ty: 0, has: false });
    if (sx === null || sy === null) {
      this.ctx.renderer.setPlacement(null);
      return;
    }
    this.updateSpawnGhost(sx, sy);
  }

  /** Drag & drop tugadi: xaritada bo'lsa — qo'yish; har holda rejim yopiladi. */
  dropSpawn(sx: number | null, sy: number | null): void {
    const m = this.mode;
    if (m.kind === 'spawn' && sx !== null && sy !== null) this.onClick(sx, sy, { shift: false, ctrl: false, alt: false }, false);
    this.cancelMode();
  }

  /**
   * Qurish/ishlab chiqarish panelidan xaritaga sudrash: bino kartasi — qurish arvohi, atom raketa — uchirish
   * nishoni. sx,sy — xarita elementiga nisbatan (null — kursor xarita ustida emas).
   */
  dragFromPanel(defId: string, sx: number | null, sy: number | null): void {
    const missile = getDef(defId).category === 'missile';
    const m = this.mode;
    if (missile) {
      if (m.kind !== 'target' || m.cmd !== 'launch') this.beginTarget('launch');
    } else if (m.kind !== 'place' || m.defId !== defId) this.beginPlacement(defId);
    if (sx === null || sy === null) {
      if (this.mode.kind === 'place') this.ctx.renderer.setPlacement(null);
      return;
    }
    this.updateGhost(sx, sy);
  }

  /** Paneldan sudrash tugadi: xaritada bo'lsa — qurish / uchirish; har holda rejim yopiladi. */
  dropFromPanel(sx: number | null, sy: number | null): void {
    const panelMode = (): boolean => this.mode.kind === 'place' || (this.mode.kind === 'target' && this.mode.cmd === 'launch');
    if (panelMode() && sx !== null && sy !== null) this.onClick(sx, sy, { shift: false, ctrl: false, alt: false }, false);
    if (panelMode()) this.cancelMode();
  }

  private updateGhost(sx: number, sy: number): void {
    const m = this.mode;
    if (m.kind === 'spawn') {
      this.updateSpawnGhost(sx, sy);
      return;
    }
    if (m.kind !== 'place') return;
    const d = getDef(m.defId);
    const w = this.ctx.renderer.cam.screenToWorld(sx, sy);
    let tx = Math.round(w.x / TILE_PX - d.size / 2);
    let ty = Math.round(w.y / TILE_PX - d.size / 2);
    if (d.onResource) {
      const n = this.freeNodeNear(w.x, w.y, 2);
      if (n) {
        tx = n.tx;
        ty = n.ty;
      }
    }
    m.tx = tx;
    m.ty = ty;
    m.has = true;
    this.refreshPlacement();
  }

  /** Spawn rejimi: bino uchun joylash "arvohi" (texnologiya talabisiz), birlik uchun — yo'q. */
  private updateSpawnGhost(sx: number, sy: number): void {
    const m = this.mode;
    if (m.kind !== 'spawn') return;
    const d = getDef(m.defId);
    if (d.category !== 'building') {
      this.ctx.renderer.setPlacement(null);
      return;
    }
    const w = this.ctx.renderer.cam.screenToWorld(sx, sy);
    let tx = Math.round(w.x / TILE_PX - d.size / 2);
    let ty = Math.round(w.y / TILE_PX - d.size / 2);
    if (d.onResource) {
      const n = this.freeNodeNear(w.x, w.y, 2);
      if (n) {
        tx = n.tx;
        ty = n.ty;
      }
    }
    m.tx = tx;
    m.ty = ty;
    m.has = true;
    const valid = this.world.canPlace(m.defId, m.team, tx, ty, true);
    this.ctx.renderer.setPlacement({ defId: m.defId, tx, ty, valid });
  }

  /** Joylashtirish to'g'riligini qayta tekshirish (birliklar harakatlanadi). */
  refreshPlacement(): void {
    const m = this.mode;
    if (m.kind !== 'place' || !m.has) return;
    m.valid = this.world.canPlace(m.defId, LOCAL_TEAM, m.tx, m.ty);
    this.ctx.renderer.setPlacement({ defId: m.defId, tx: m.tx, ty: m.ty, valid: m.valid });
  }

  /** Joylashtirishni tasdiqlash (sichqoncha bosish yoki sensor "Qurish" tugmasi). */
  confirmPlacement(queued: boolean): void {
    const m = this.mode;
    if (m.kind !== 'place' || !m.has) return;
    const builders = this.selBuilders();
    if (builders.length === 0) {
      this.cancelMode();
      return;
    }
    this.refreshPlacement();
    if (!m.valid) {
      this.ctx.toast("Bu yerga qurib bo'lmaydi", 'warn', 'noplace', 900);
      return;
    }
    const s = getDef(m.defId).size;
    // Navbatdagi boshqa qurilish bilan ustma-ust tushmasin
    if (this.overlapsQueuedBuild(m.tx, m.ty, s)) {
      this.ctx.toast('Bu joyga qurilish allaqachon rejalashtirilgan', 'warn', 'noplace', 900);
      return;
    }
    // Quruvchi band bo'lsa (qurayapti/ta'mirlayapti) — yangi bino navbatga qo'shiladi
    const busy = builders.some((b) => b.order.type === 'build' || b.order.type === 'repair' || b.orderQueue.length > 0);
    this.ctx.submit({ type: 'build', ids: builders.map((e) => e.id), defId: m.defId, tx: m.tx, ty: m.ty, queued: queued || busy });
    this.ctx.renderer.addPing((m.tx + s / 2) * TILE_PX, (m.ty + s / 2) * TILE_PX, 'build');
    if (!queued) this.cancelMode();
  }

  /** O'z quruvchilarimizning navbatidagi (hali joylashtirilmagan) qurilish footprint'i bilan kesishadimi. */
  private overlapsQueuedBuild(tx: number, ty: number, size: number): boolean {
    for (const e of this.world.entities) {
      if (e.team !== LOCAL_TEAM || this.world.isBuilding(e)) continue;
      for (const o of [e.order, ...e.orderQueue]) {
        if (o.type !== 'build' || o.siteId) continue;
        const os = getDef(o.defId).size;
        if (tx < o.tx + os && o.tx < tx + size && ty < o.ty + os && o.ty < ty + size) return true;
      }
    }
    return false;
  }

  // ----------------------------------------------------------------- buyruqlar

  stop(): void {
    const ids = this.selUnits().map((e) => e.id);
    if (ids.length) this.ctx.submit({ type: 'stop', ids });
  }

  /** Delete: birinchi bosish — qurollantirish, ikkinchisi (2.5 s ichida) — bajarish. */
  selfDestruct(): void {
    // faqat o'zimizniki: ittifoqdoshning ob'ektlarini yo'q qilib bo'lmaydi (sim ham rad etadi)
    const ids = this.selected().filter((e) => e.team === LOCAL_TEAM).map((e) => e.id);
    if (!ids.length) {
      if (this.selected().length) this.ctx.toast("Ittifoqdoshning ob'ektini yo'q qilib bo'lmaydi", 'warn', 'destruct-ally', 1800);
      return;
    }
    const now = performance.now();
    if (this.destructArmedAt && now - this.destructArmedAt < DESTRUCT_MS) {
      this.destructArmedAt = 0;
      this.ctx.submit({ type: 'selfDestruct', ids });
    } else {
      this.destructArmedAt = now;
      this.ctx.toast("O'zini portlatish: tasdiqlash uchun yana bosing", 'danger', 'destruct', 0);
    }
    this.ctx.selectionChanged();
  }

  /** Tanlovda o'z ob'ektimiz bormi (o'zini portlatish tugmasi uchun). */
  hasOwnSelected(): boolean {
    return this.selected().some((e) => e.team === LOCAL_TEAM);
  }

  destructArmed(): boolean {
    return this.destructArmedAt > 0 && performance.now() - this.destructArmedAt < DESTRUCT_MS;
  }

  /**
   * Ishlab chiqarish: n > 0 — qo'shish, n < 0 — bekor qilish.
   * Sim buyruqni tanlangan zavodlar orasida o'zi taqsimlaydi (eng qisqa navbatga).
   */
  produce(defId: string, n: number): void {
    const facs = this.selFactories().filter((f) => this.world.def(f).builds.includes(defId));
    if (!facs.length || n === 0) return;
    if (n > 0 && !this.world.isUnlocked(defId, LOCAL_TEAM)) {
      const d = getDef(defId);
      this.ctx.toast(`Talab: ${d.requires ? getDef(d.requires).name : '—'}`, 'warn', 'locked', 1200);
      return;
    }
    this.ctx.submit({ type: 'produce', factoryIds: facs.map((f) => f.id), defId, count: n });
  }

  /** O'ng tugma / sensor tap: nishonga qarab buyruq. */
  contextOrder(sx: number, sy: number, queued: boolean, touch: boolean, attackMove = false): void {
    const r = this.ctx.renderer;
    const wp = r.cam.screenToWorld(sx, sy);
    const units = this.selUnits();
    if (!units.length) {
      const facs = this.selRallyFactories();
      if (facs.length) {
        const p = this.clampWorld(wp.x, wp.y);
        this.ctx.submit({ type: 'rally', factoryIds: facs.map((f) => f.id), x: this.milli(p.x), y: this.milli(p.y) });
        r.addPing(p.x, p.y, 'move');
      }
      return;
    }
    const ids = units.map((e) => e.id);
    const target = this.pick(sx, sy, touch, null);

    if (target && this.world.isEnemy(LOCAL_TEAM, target.team)) {
      this.ctx.submit({ type: 'attack', ids, targetId: target.id, queued });
      r.addPing(target.x * MILLI_TO_PX, target.y * MILLI_TO_PX, 'attack');
      return;
    }

    // o'z transportini bosish — sig'adigan yer birliklari ichiga chiqadi
    if (target && this.controllable(target) && this.world.def(target).capacity > 0) {
      const riders = units.filter((u) => u.id !== target.id && cargoSize(this.world.def(u)) > 0).map((u) => u.id);
      if (riders.length) {
        this.ctx.submit({ type: 'board', ids: riders, targetId: target.id, queued });
        r.addPing(target.x * MILLI_TO_PX, target.y * MILLI_TO_PX, 'move');
        const rest = ids.filter((id) => !riders.includes(id));
        if (rest.length) this.moveIds(rest, wp.x, wp.y, queued, false);
        return;
      }
    }

    const builders = this.selBuilders();
    if (builders.length && target && this.controllable(target) && !builders.some((b) => b.id === target.id)) {
      const d = this.world.def(target);
      if (!this.world.isComplete(target) || target.hp < d.hp) {
        const bIds = builders.map((e) => e.id);
        this.ctx.submit({ type: 'repair', ids: bIds, targetId: target.id, queued });
        r.addPing(target.x * MILLI_TO_PX, target.y * MILLI_TO_PX, 'build');
        const rest = ids.filter((id) => !bIds.includes(id));
        if (rest.length) this.moveIds(rest, wp.x, wp.y, queued, false);
        return;
      }
    }

    if (builders.length && !target) {
      const n = this.freeNodeNear(wp.x, wp.y, 0.75);
      if (n && this.world.isUnlocked('extractor', LOCAL_TEAM) && builders.some((b) => this.world.def(b).builds.includes('extractor'))) {
        const bIds = builders.map((e) => e.id);
        this.ctx.submit({ type: 'build', ids: bIds, defId: 'extractor', tx: n.tx, ty: n.ty, queued });
        r.addPing((n.tx + 0.5) * TILE_PX, (n.ty + 0.5) * TILE_PX, 'build');
        const rest = ids.filter((id) => !bIds.includes(id));
        if (rest.length) this.moveIds(rest, wp.x, wp.y, queued, false);
        return;
      }
    }

    this.moveIds(ids, wp.x, wp.y, queued, attackMove);
  }

  private moveIds(ids: number[], wx: number, wy: number, queued: boolean, attackMove: boolean): void {
    const p = this.clampWorld(wx, wy);
    this.ctx.submit({ type: attackMove ? 'attackMove' : 'move', ids, x: this.milli(p.x), y: this.milli(p.y), queued });
    this.ctx.renderer.addPing(p.x, p.y, attackMove ? 'attack' : 'move');
  }

  /** Nishon rejimidagi bosish (ekran yoki minimap). Dunyo pikselida. */
  private execTarget(cmd: TargetCmd, wx: number, wy: number, target: Entity | null, queued: boolean): boolean {
    const r = this.ctx.renderer;
    const p = this.clampWorld(wx, wy);
    if (cmd === 'launch') {
      const silos = this.selSilos().map((f) => f.id);
      if (silos.length) {
        this.ctx.submit({ type: 'launch', ids: silos, x: this.milli(p.x), y: this.milli(p.y) });
        r.addPing(p.x, p.y, 'attack');
      }
      return true;
    }
    if (cmd === 'unload') {
      const tids = this.selTransports().map((t) => t.id);
      if (tids.length) {
        this.ctx.submit({ type: 'unload', ids: tids, x: this.milli(p.x), y: this.milli(p.y), queued });
        r.addPing(p.x, p.y, 'move');
      }
      return true;
    }
    const ids = this.selUnits().map((e) => e.id);
    if (!ids.length) return true;
    if (cmd === 'attackMove') {
      if (target && this.world.isEnemy(LOCAL_TEAM, target.team)) {
        this.ctx.submit({ type: 'attack', ids, targetId: target.id, queued });
        r.addPing(target.x * MILLI_TO_PX, target.y * MILLI_TO_PX, 'attack');
      } else {
        this.ctx.submit({ type: 'attackMove', ids, x: this.milli(p.x), y: this.milli(p.y), queued });
        r.addPing(p.x, p.y, 'attack');
      }
      return true;
    }
    if (cmd === 'patrol') {
      // Patrul rejimida har bosilgan nuqta shu marshrutga qo'shiladi (Shift shart emas);
      // rejim o'ng tugma / Esc / "Tayyor" bilan yakunlanadi
      const m = this.mode;
      const added = m.kind === 'target' && m.cmd === 'patrol' ? m.added : 0;
      this.ctx.submit({ type: 'patrol', ids, x: this.milli(p.x), y: this.milli(p.y), queued: queued || added > 0 });
      r.addPing(p.x, p.y, 'move');
      if (m.kind === 'target' && m.cmd === 'patrol') {
        m.added++;
        this.onModeChange();
      }
      return true;
    }
    // guard
    if (!target || this.world.isEnemy(LOCAL_TEAM, target.team)) {
      this.ctx.toast("Qo'riqlash uchun o'z ob'ektingizni tanlang", 'info', 'guardhint', 1500);
      return false;
    }
    const gids = ids.filter((id) => id !== target.id);
    if (gids.length) this.ctx.submit({ type: 'guard', ids: gids, targetId: target.id, queued });
    r.addPing(target.x * MILLI_TO_PX, target.y * MILLI_TO_PX, 'move');
    return true;
  }

  // ------------------------------------------------------------------ minimap

  /** Minimapda chap bosish: nishon rejimida — buyruq; true = ishlatildi. */
  minimapLeft(wx: number, wy: number, shift: boolean): boolean {
    const m = this.mode;
    if (m.kind !== 'target' || m.cmd === 'guard') return false;
    this.execTarget(m.cmd, wx, wy, null, shift);
    if (!shift && m.cmd !== 'patrol') this.cancelMode();
    return true;
  }

  /** Minimapda o'ng bosish: tanlanganlarni shu joyga. */
  minimapRight(wx: number, wy: number, shift: boolean): void {
    if (this.mode.kind !== 'none') {
      this.cancelMode();
      return;
    }
    const units = this.selUnits();
    if (units.length) {
      this.moveIds(
        units.map((e) => e.id),
        wx,
        wy,
        shift,
        false,
      );
      return;
    }
    const facs = this.selRallyFactories();
    if (facs.length) {
      const p = this.clampWorld(wx, wy);
      this.ctx.submit({ type: 'rally', factoryIds: facs.map((f) => f.id), x: this.milli(p.x), y: this.milli(p.y) });
    }
  }

  // ----------------------------------------------------------------- guruhlar

  private assignGroup(n: number): void {
    const ids = this.selected().map((e) => e.id);
    this.groups[n] = ids;
    this.ctx.toast(ids.length ? `Guruh ${n}: ${ids.length} ta` : `Guruh ${n} tozalandi`, 'info', `grp${n}`, 0);
  }

  private recallGroup(n: number, additive: boolean): void {
    const ids = this.groups[n].filter((id) => {
      const e = this.world.entityById(id);
      return !!e && this.controllable(e);
    });
    this.groups[n] = ids;
    if (!ids.length) return;
    const now = performance.now();
    const dbl = this.lastGroup.n === n && now - this.lastGroup.t < GROUP_DBL_MS;
    this.lastGroup = { n, t: now };
    this.setSelection(ids, additive);
    if (dbl) this.centerOn(ids);
  }

  /** Sensor uchun: ekrandagi barcha jangovar birliklarni tanlash; tez ikkinchi bosish — butun armiya. */
  private lastArmyTap = 0;
  selectArmy(): void {
    const now = performance.now();
    const all = now - this.lastArmyTap < 450;
    this.lastArmyTap = now;
    const combat = (e: Entity): boolean => {
      const d = getDef(e.defId);
      return d.category === 'unit' && d.builds.length === 0 && e.team === LOCAL_TEAM;
    };
    const src = all ? this.world.entities : this.ctx.renderer.entitiesOnScreen(this.world, LOCAL_TEAM);
    const ids = src.filter(combat).map((e) => e.id);
    this.setSelection(ids);
    this.ctx.toast(ids.length ? `${all ? 'Butun armiya' : 'Ekrandagi armiya'}: ${ids.length} ta` : "Jangovar birlik yo'q", 'info', 'army', 1500);
  }

  centerOn(ids: number[]): void {
    let sx = 0;
    let sy = 0;
    let c = 0;
    for (const id of ids) {
      const e = this.world.entityById(id);
      if (!e) continue;
      sx += e.x;
      sy += e.y;
      c++;
    }
    if (!c) return;
    this.centerCamera((sx / c) * MILLI_TO_PX, (sy / c) * MILLI_TO_PX);
  }

  centerCamera(wx: number, wy: number): void {
    const cam = this.ctx.renderer.cam;
    cam.cx = wx;
    cam.cy = wy;
    cam.clamp();
  }

  // -------------------------------------------------------------- kiritish callback'lari

  readonly callbacks: InputCallbacks = {
    click: (sx, sy, mods, touch) => this.onClick(sx, sy, mods, touch),
    dblclick: (sx, sy, mods, touch) => {
      if (this.mode.kind !== 'none') return;
      const e = this.pick(sx, sy, touch, LOCAL_TEAM);
      if (!e) return;
      const same = this.ctx.renderer.entitiesOnScreen(this.world, LOCAL_TEAM).filter((o) => o.defId === e.defId);
      this.setSelection(
        same.map((o) => o.id),
        mods.shift,
      );
    },
    box: (x0, y0, x1, y1, mods) => {
      if (this.mode.kind !== 'none') return;
      const ids = this.ctx.renderer.unitsInScreenRect(this.world, x0, y0, x1, y1, LOCAL_TEAM, this.ctx.alpha());
      if (!ids.length && mods.shift) return;
      this.setSelection(ids, mods.shift);
    },
    boxPreview: (rect) => this.ctx.renderer.setBox(rect),
    canBox: () => this.mode.kind === 'none',
    order: (sx, sy) => {
      if (this.mode.kind !== 'none') {
        this.cancelMode();
        return;
      }
      // O'ng tugma: tanlovni bekor qilish (sudralsa — kamera suriladi, input.ts)
      if (this.ctx.selection.size || this.ctx.inspectId) this.setSelection([]);
      void sx;
      void sy;
    },
    longPress: (sx, sy) => {
      if (this.mode.kind !== 'none') return;
      if (this.selUnits().length || this.selRallyFactories().length) this.contextOrder(sx, sy, false, true, true);
    },
    hover: (sx, sy, touch) => {
      if (sx < 0) {
        this.hoverPt = null;
        return;
      }
      if (touch) return;
      this.hoverPt = { sx, sy };
      if (this.mode.kind === 'place' || this.mode.kind === 'spawn') this.updateGhost(sx, sy);
    },
    key: () => false, // hud.ts o'rnatadi (pauza/menyu holatini biladi)
  };

  private onClick(sx: number, sy: number, mods: Mods, touch: boolean): void {
    const m = this.mode;
    if (m.kind === 'spawn') {
      this.updateGhost(sx, sy);
      const wp = this.ctx.renderer.cam.screenToWorld(sx, sy);
      const p = this.clampWorld(wp.x, wp.y);
      this.onSpawn(m.defId, m.team, this.milli(p.x), this.milli(p.y), m.tx, m.ty);
      // bino qo'yilgach joy band — arvoh rangini yangilaymiz
      this.updateGhost(sx, sy);
      return;
    }
    if (m.kind === 'place') {
      if (touch) this.updateGhost(sx, sy); // sensor: avval joylash, keyin "Qurish" tugmasi
      else {
        this.updateGhost(sx, sy);
        this.confirmPlacement(mods.shift);
      }
      return;
    }
    if (m.kind === 'target') {
      const wp = this.ctx.renderer.cam.screenToWorld(sx, sy);
      const target = this.pick(sx, sy, touch, null);
      const done = this.execTarget(m.cmd, wp.x, wp.y, target, mods.shift);
      if (done && !mods.shift && m.cmd !== 'patrol') this.cancelMode();
      return;
    }

    // Birliklar tanlangan bo'lsa, o'z birligini faqat aniq ustidan bosilganda tanlaymiz —
    // aks holda yonidagi joyni bosish (yurish buyrug'i) qo'shni birlikni tanlab qo'yardi.
    const own = this.pick(sx, sy, touch, LOCAL_TEAM, this.selUnits().length > 0);
    if (own && this.ctx.spectator) {
      this.setSelection([own.id]);
      return;
    }
    if (own) {
      // Qurilayotgan/shikastlangan o'z binosi yoki (faqat quruvchilar tanlangan bo'lsa) shikastlangan
      // birligini bosish — quruvchilar ta'mirlaydi
      // O'z transportini bosish: tanlangan yer texnikasi ichiga chiqadi
      if (this.world.def(own).capacity > 0 && !this.ctx.selection.has(own.id) && this.selUnits().some((u) => cargoSize(this.world.def(u)) > 0)) {
        this.contextOrder(sx, sy, mods.shift, touch);
        return;
      }
      const onlyBuilders = this.selUnits().length > 0 && this.selUnits().length === this.selBuilders().length;
      if (this.selBuilders().length && (this.world.isBuilding(own) || onlyBuilders) && !this.ctx.selection.has(own.id)) {
        const d = this.world.def(own);
        if (!this.world.isComplete(own) || own.hp < d.hp) {
          this.contextOrder(sx, sy, mods.shift, touch);
          return;
        }
      }
      if (mods.shift) {
        const sel = this.ctx.selection;
        if (sel.has(own.id)) sel.delete(own.id);
        else sel.add(own.id);
        this.ctx.inspectId = 0;
        this.ctx.selectionChanged();
      } else this.setSelection([own.id]);
      return;
    }

    // Chap tugma / tap: bo'sh joy — yurish, dushman — hamma tanlanganlar unga hujum qiladi
    // (Shift — navbatga qo'shish). Tanlovni bekor qilish — o'ng tugma yoki Esc.
    if (this.selUnits().length || this.selRallyFactories().length) {
      this.contextOrder(sx, sy, mods.shift, touch);
      return;
    }

    const other = this.pick(sx, sy, touch, null);
    if (other && !mods.shift) {
      this.ctx.selection.clear();
      this.ctx.inspectId = other.id;
      this.ctx.selectionChanged();
      return;
    }
    if (!mods.shift) this.setSelection([]);
  }

  /** Umumiy o'yin tezkor tugmalari (o'yin davom etayotganda). true = ishlatildi. */
  gameKey(e: KeyboardEvent): boolean {
    const k = e.key;
    const lower = k.length === 1 ? k.toLowerCase() : k;

    if (k === 'Escape') {
      if (this.mode.kind !== 'none') this.cancelMode();
      else if (this.destructArmed()) {
        this.destructArmedAt = 0;
        this.ctx.selectionChanged();
      } else if (this.ctx.selection.size || this.ctx.inspectId) this.setSelection([]);
      else this.ctx.openPause();
      return true;
    }
    if (k === ' ' || e.code === 'Space') {
      if (this.lastAlert) this.centerCamera(this.lastAlert.x, this.lastAlert.y);
      return true;
    }
    if (k === 'Delete' || k === 'Backspace') {
      this.selfDestruct();
      return true;
    }

    // Raqamlar: e.code (Shift bilan ham ishlaydi, klaviatura tartibidan qat'i nazar)
    const dm = /^(?:Digit|Numpad)(\d)$/.exec(e.code);
    if (dm) {
      const n = Number(dm[1]);
      if (n === 0) return false;
      if (e.ctrlKey || e.metaKey || e.altKey) this.assignGroup(n);
      else this.recallGroup(n, e.shiftKey);
      return true;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return false;
    if (k.length !== 1) return false;

    // Panel harflari ustun, agar tanlovda jangovar birlik bo'lmasa (masalan, quruvchi: A = Aerodrom).
    const armedUnits = this.selUnits().some((u) => !!this.world.def(u).weapon);
    if (!armedUnits && this.panelActive() && this.panelHotkey(lower, e.shiftKey)) return true;

    switch (lower) {
      case 'a':
        this.beginTarget('attackMove');
        return true;
      case 's':
        this.stop();
        return true;
      case 'p':
        this.beginTarget('patrol');
        return true;
      case 'g':
        this.beginTarget('guard');
        return true;
      case 'u':
        if (this.selTransports().length) {
          this.beginTarget('unload');
          return true;
        }
        break;
      case 'l':
        if (this.selSilos().length && !this.selUnits().length) {
          this.beginTarget('launch');
          return true;
        }
        break;
    }
    if (this.panelActive() && this.panelHotkey(lower, e.shiftKey)) return true;
    return false;
  }
}
