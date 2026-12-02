import { UNIT_DEFS, type UnitDef } from './defs';
import { GameMap } from './map';
import { Hasher, Rng, TILE, dist, idiv } from './math';
import { findPath } from './pathfinding';

export const TICKS_PER_SECOND = 20;
export const TICK_MS = 1000 / TICKS_PER_SECOND;

export interface Unit {
  id: number;
  team: number;
  kind: string;
  x: number; // milli-tile
  y: number;
  hp: number;
  cd: number; // qurol sovishi (tik)
  path: number[]; // qolgan tile indekslari
  // Faqat render uchun (hash'ga kirmaydi):
  px: number;
  py: number;
  fx: number;
  fy: number;
}

/** Foydalanuvchi buyruqlari. Tarmoqda faqat shular yuboriladi (lockstep). */
export type Command =
  | { type: 'move'; ids: number[]; x: number; y: number } // x, y — milli-tile
  | { type: 'stop'; ids: number[] };

/** Render uchun hodisalar (hash'ga kirmaydi). */
export type SimEvent =
  | { type: 'shot'; team: number; x1: number; y1: number; x2: number; y2: number }
  | { type: 'death'; x: number; y: number; team: number };

export class World {
  readonly map: GameMap;
  readonly units: Unit[] = [];
  readonly seed: number;
  tick = 0;
  private nextId = 1;
  private rng: Rng;

  private constructor(seed: number) {
    this.seed = seed;
    this.rng = new Rng(seed ^ 0x9e3779b9);
    this.map = GameMap.generate(seed);
  }

  /** Boshlang'ich holat: seed bir xil bo'lsa dunyo ham bir xil. */
  static create(seed: number): World {
    const w = new World(seed);
    const m = w.map;
    // O'yinchi: pastki-chap, dushman: yuqori-o'ng
    for (let i = 0; i < 14; i++) {
      const kind = i % 4 === 0 ? 'heavy' : 'light';
      w.spawn(0, kind, 3 + (i % 5) * 2, m.h - 10 + Math.floor(i / 5) * 2);
    }
    for (let i = 0; i < 14; i++) {
      const kind = i % 4 === 0 ? 'heavy' : 'light';
      w.spawn(1, kind, m.w - 12 + (i % 5) * 2, 3 + Math.floor(i / 5) * 2);
    }
    return w;
  }

  spawn(team: number, kind: string, tx: number, ty: number): Unit {
    const def = UNIT_DEFS[kind];
    const u: Unit = {
      id: this.nextId++,
      team,
      kind,
      x: tx * TILE + TILE / 2,
      y: ty * TILE + TILE / 2,
      hp: def.hp,
      cd: this.rng.int(def.cooldown),
      path: [],
      px: 0,
      py: 0,
      fx: 0,
      fy: 0,
    };
    u.px = u.x;
    u.py = u.y;
    this.units.push(u);
    return u;
  }

  unitById(id: number): Unit | undefined {
    // units har doim id bo'yicha o'sish tartibida
    let lo = 0;
    let hi = this.units.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const v = this.units[mid].id;
      if (v === id) return this.units[mid];
      if (v < id) lo = mid + 1;
      else hi = mid - 1;
    }
    return undefined;
  }

  teamAlive(team: number): number {
    let n = 0;
    for (const u of this.units) if (u.team === team) n++;
    return n;
  }

  /** Bitta tik. Hamma o'yinchi bir xil buyruqlar bilan chaqirsa, natija bir xil bo'ladi. */
  step(commands: Command[]): SimEvent[] {
    const events: SimEvent[] = [];
    for (const u of this.units) {
      u.px = u.x;
      u.py = u.y;
    }

    for (const c of commands) this.applyCommand(c);
    this.runAi();
    this.combat(events);
    this.movement();
    this.separation();

    // o'lganlarni tartibni buzmasdan olib tashlash
    for (let i = this.units.length - 1; i >= 0; i--) {
      const u = this.units[i];
      if (u.hp <= 0) {
        events.push({ type: 'death', x: u.x, y: u.y, team: u.team });
        this.units.splice(i, 1);
      }
    }
    this.tick++;
    return events;
  }

  // ---------------------------------------------------------------- buyruqlar

  private applyCommand(c: Command): void {
    if (c.type === 'stop') {
      for (const id of c.ids) {
        const u = this.unitById(id);
        if (u) u.path = [];
      }
      return;
    }
    // move: ids'ni tartiblab, har biriga atrofdagi bo'sh tile beramiz (formatsiya)
    const ids = [...c.ids].sort((a, b) => a - b);
    const tx = Math.floor(c.x / TILE);
    const ty = Math.floor(c.y / TILE);
    const slots = this.spiralFreeTiles(tx, ty, ids.length);
    for (let i = 0; i < ids.length; i++) {
      const u = this.unitById(ids[i]);
      if (!u || i >= slots.length) continue;
      this.orderMove(u, slots[i][0], slots[i][1]);
    }
  }

  private orderMove(u: Unit, gx: number, gy: number): void {
    const sx = Math.floor(u.x / TILE);
    const sy = Math.floor(u.y / TILE);
    u.path = findPath(this.map, sx, sy, gx, gy);
  }

  /** (tx,ty) atrofidan, spiral tartibida n ta ochiq tile. Tartib qat'iy aniqlangan. */
  private spiralFreeTiles(tx: number, ty: number, n: number): Array<[number, number]> {
    const out: Array<[number, number]> = [];
    const maxR = 12;
    for (let r = 0; r <= maxR && out.length < n; r++) {
      for (let dy = -r; dy <= r && out.length < n; dy++) {
        for (let dx = -r; dx <= r && out.length < n; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          const x = tx + dx;
          const y = ty + dy;
          if (this.map.isBlocked(x, y)) continue;
          out.push([x, y]);
        }
      }
    }
    return out;
  }

  // ---------------------------------------------------------------------- AI

  /** Dushman (team 1) uchun juda oddiy AI. Hamma narsa sim ichida — deterministik. */
  private runAi(): void {
    const AGGRO = 14 * TILE;
    for (const u of this.units) {
      if (u.team !== 1) continue;
      const def = UNIT_DEFS[u.kind];
      const target = this.nearestEnemy(u, AGGRO);
      if (!target) {
        // hech kim ko'rinmasa — o'yinchi bazasi tomon sekin yurish
        if (u.path.length === 0 && (this.tick + u.id) % 100 === 0) {
          this.orderMove(u, 5, this.map.h - 7);
        }
        continue;
      }
      const d = dist(u.x, u.y, target.x, target.y);
      if (d <= def.range - 400) {
        u.path = []; // masofada — to'xtab otish
      } else if (u.path.length === 0 || (this.tick + u.id) % 20 === 0) {
        this.orderMove(u, Math.floor(target.x / TILE), Math.floor(target.y / TILE));
      }
    }
  }

  private nearestEnemy(u: Unit, maxDist: number): Unit | null {
    let best: Unit | null = null;
    let bestD = maxDist + 1;
    for (const e of this.units) {
      if (e.team === u.team || e.hp <= 0) continue;
      const d = dist(u.x, u.y, e.x, e.y);
      if (d < bestD) {
        bestD = d;
        best = e; // teng bo'lsa — kichik id (birinchi topilgan) saqlanadi
      }
    }
    return best;
  }

  // ------------------------------------------------------------------- jang

  private combat(events: SimEvent[]): void {
    for (const u of this.units) {
      if (u.hp <= 0) continue;
      if (u.cd > 0) u.cd--;
      if (u.cd > 0) continue;
      const def: UnitDef = UNIT_DEFS[u.kind];
      const t = this.nearestEnemy(u, def.range);
      if (!t) continue;
      t.hp -= def.damage;
      u.cd = def.cooldown;
      u.fx = t.x - u.x;
      u.fy = t.y - u.y;
      events.push({ type: 'shot', team: u.team, x1: u.x, y1: u.y, x2: t.x, y2: t.y });
    }
  }

  // ---------------------------------------------------------------- harakat

  private movement(): void {
    for (const u of this.units) {
      if (u.hp <= 0 || u.path.length === 0) continue;
      const def = UNIT_DEFS[u.kind];
      const w = this.map.w;
      const next = u.path[0];
      const nx = (next % w) * TILE + TILE / 2;
      const ny = Math.floor(next / w) * TILE + TILE / 2;
      const dx = nx - u.x;
      const dy = ny - u.y;
      const d = dist(u.x, u.y, nx, ny);
      if (d <= def.speed) {
        u.x = nx;
        u.y = ny;
        u.path.shift();
      } else {
        u.x += idiv(dx * def.speed, d);
        u.y += idiv(dy * def.speed, d);
      }
      if (dx !== 0 || dy !== 0) {
        // jang yo'nalishi bo'lmasa, yurish yo'nalishi bo'yicha qarash
        if (u.cd < UNIT_DEFS[u.kind].cooldown - 4) {
          u.fx = dx;
          u.fy = dy;
        }
      }
    }
  }

  /** Birliklar bir-birining ustiga chiqmasligi uchun juft-juft itarish. */
  private separation(): void {
    const us = this.units;
    for (let i = 0; i < us.length; i++) {
      const a = us[i];
      const ra = UNIT_DEFS[a.kind].radius;
      for (let j = i + 1; j < us.length; j++) {
        const b = us[j];
        const min = ra + UNIT_DEFS[b.kind].radius;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        if (Math.abs(dx) >= min || Math.abs(dy) >= min) continue;
        const d2 = dx * dx + dy * dy;
        if (d2 >= min * min) continue;
        let nx: number;
        let ny: number;
        let push: number;
        if (d2 === 0) {
          // ustma-ust: id'ga qarab aniq yo'nalish
          nx = (a.id & 1) === 0 ? 1 : -1;
          ny = (b.id & 1) === 0 ? 1 : -1;
          push = 40;
          this.nudge(a, -nx * push, -ny * push);
          this.nudge(b, nx * push, ny * push);
          continue;
        }
        const d = dist(a.x, a.y, b.x, b.y) || 1;
        push = Math.max(1, idiv(min - d, 2) + 1);
        nx = idiv(dx * push, d);
        ny = idiv(dy * push, d);
        this.nudge(a, -nx, -ny);
        this.nudge(b, nx, ny);
      }
    }
  }

  private nudge(u: Unit, dx: number, dy: number): void {
    const nx = u.x + dx;
    const ny = u.y + dy;
    if (this.map.isBlocked(Math.floor(nx / TILE), Math.floor(ny / TILE))) return;
    u.x = nx;
    u.y = ny;
  }

  // ------------------------------------------------------------------- hash

  /** Holat hash'i: desync aniqlash va replay tekshiruvi uchun. */
  hash(): number {
    const h = new Hasher();
    h.add(this.tick);
    for (const u of this.units) {
      h.add(u.id);
      h.add(u.team);
      h.add(u.x);
      h.add(u.y);
      h.add(u.hp);
      h.add(u.cd);
      h.add(u.path.length);
    }
    return h.digest();
  }
}
