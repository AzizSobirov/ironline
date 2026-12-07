// Xarita: relyef, resurs nuqtalari, boshlang'ich joylar va binolar egallagan tile'lar.
// Generatsiya to'liq deterministik (faqat seed'li Rng va butun sonlar).

import type { MoveType } from './defs';
import { Rng, isqrt } from './math';
import { Terrain, type MapView, type ResourceNode } from './types';

type Pt = { tx: number; ty: number };
/** Simmetriya almashtirishi: k-indeksli almashtirish 0-o'yinchi joyini k-o'yinchi joyiga o'tkazadi. */
type Xform = (x: number, y: number) => [number, number];

export class GameMap implements MapView {
  readonly w: number;
  readonly h: number;
  readonly terrain: Uint8Array;
  readonly occupant: Int32Array;
  readonly resources: ResourceNode[] = [];
  readonly starts: Pt[] = [];
  /** tile -> resources indeksi, yo'q bo'lsa -1. */
  private readonly resIndex: Int32Array;

  constructor(w: number, h: number) {
    this.w = w;
    this.h = h;
    this.terrain = new Uint8Array(w * h); // hammasi Ground
    this.occupant = new Int32Array(w * h);
    this.resIndex = new Int32Array(w * h).fill(-1);
  }

  idx(x: number, y: number): number {
    return y * this.w + x;
  }

  inBounds(x: number, y: number): boolean {
    return x >= 0 && y >= 0 && x < this.w && y < this.h;
  }

  /** Chegaradan tashqari — Rock deb hisoblanadi. */
  terrainAt(x: number, y: number): Terrain {
    if (!this.inBounds(x, y)) return Terrain.Rock;
    return this.terrain[y * this.w + x] as Terrain;
  }

  /** Faqat relyef bo'yicha o'tish mumkinmi (binolarni hisobga olmaydi). */
  static terrainPassable(move: MoveType, t: number): boolean {
    switch (move) {
      case 'land':
        return t === Terrain.Ground || t === Terrain.Sand;
      case 'hover':
        return t !== Terrain.Rock;
      case 'water':
        return t === Terrain.Water;
      case 'air':
        return true;
      default:
        return false;
    }
  }

  /** Relyef + binolar bo'yicha o'tish mumkinmi. Havo uchun faqat chegaralar. */
  passable(move: MoveType, x: number, y: number): boolean {
    if (!this.inBounds(x, y)) return false;
    const i = y * this.w + x;
    if (move === 'air') return true;
    if (this.occupant[i] !== 0) return false;
    return GameMap.terrainPassable(move, this.terrain[i]);
  }

  /** Tile indeksi bo'yicha (chegarani tekshirmaydi). */
  passableIdx(move: MoveType, i: number): boolean {
    if (move === 'air') return true;
    if (this.occupant[i] !== 0) return false;
    return GameMap.terrainPassable(move, this.terrain[i]);
  }

  resourceAt(x: number, y: number): ResourceNode | undefined {
    if (!this.inBounds(x, y)) return undefined;
    const r = this.resIndex[y * this.w + x];
    return r >= 0 ? this.resources[r] : undefined;
  }

  addResource(tx: number, ty: number): ResourceNode {
    const n: ResourceNode = { tx, ty, extractorId: 0 };
    this.resIndex[ty * this.w + tx] = this.resources.length;
    this.resources.push(n);
    return n;
  }

  /** Ikki tile shu harakat turi uchun ulanganmi (8 yo'nalish, burchak kesmasdan). */
  connected(move: MoveType, ax: number, ay: number, bx: number, by: number): boolean {
    const seen = this.flood(move, ax, ay);
    return this.inBounds(bx, by) && seen[by * this.w + bx] === 1;
  }

  /** (ax,ay) dan yetib boriladigan tile'lar (1 = yetiladi). */
  flood(move: MoveType, ax: number, ay: number): Uint8Array {
    const w = this.w;
    const seen = new Uint8Array(w * this.h);
    if (!this.passable(move, ax, ay)) return seen;
    const stack: number[] = [ay * w + ax];
    seen[stack[0]] = 1;
    while (stack.length) {
      const cur = stack.pop()!;
      const cx = cur % w;
      const cy = (cur - cx) / w;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dy) continue;
          const nx = cx + dx;
          const ny = cy + dy;
          if (!this.passable(move, nx, ny)) continue;
          if (dx && dy && (!this.passable(move, cx + dx, cy) || !this.passable(move, cx, cy + dy))) continue;
          const ni = ny * w + nx;
          if (seen[ni]) continue;
          seen[ni] = 1;
          stack.push(ni);
        }
      }
    }
    return seen;
  }

  // ------------------------------------------------------------------ generatsiya

  /**
   * Deterministik xarita: seed bir xil bo'lsa xarita ham bir xil.
   * 2 o'yinchi: markazga nisbatan nuqtaviy simmetriya (chap-past va o'ng-yuqori).
   * 3-4 o'yinchi: to'rt burchak, ikki o'q bo'yicha simmetriya.
   * 5-6 o'yinchi: to'rt burchak + chap va o'ng tomon o'rtasi (simmetriya o'shanday).
   * water: 0 — oddiy; 1 — markaziy dengiz va har bazaga ko'rfaz (kemalar uchun); 2 — kattaroq dengiz + orollar.
   * layout (8 o'yinchilik xaritalar, doim to'rt tomonlama simmetriya, kanonik chorakda 2 ta baza A va B):
   *   0 — standart (yuqoridagicha, 6 tagacha);
   *   1 — halqa: 8 baza ellips bo'ylab teng oraliqda;
   *   2 — ikki qirg'oq (4v4): chapda 4, o'ngda 4 baza, o'rtada daryo va kechuvlar;
   *   3 — to'rt juftlik (2v2v2v2): har burchakda yonma-yon ikki baza.
   */
  static generate(seed: number, w = 80, h = 60, playerCount = 2, water = 0, layout = 0): GameMap {
    const lay = Math.max(0, Math.min(3, layout | 0));
    const pc = Math.max(2, Math.min(lay ? 8 : 6, playerCount | 0));
    const wl = Math.max(0, Math.min(2, water | 0));
    for (let attempt = 0; attempt < 200; attempt++) {
      const m = GameMap.tryGenerate((seed + attempt * 7919) | 0, w, h, pc, wl, lay);
      if (m) return m;
    }
    throw new Error('Xarita generatsiya qilinmadi');
  }

  private static tryGenerate(seed: number, w: number, h: number, pc: number, water: number, layout: number): GameMap | null {
    const rng = new Rng(seed ^ 0x5bd1e995);
    const m = new GameMap(w, h);
    const T = m.terrain;
    /** 8 o'yinchilik maxsus joylashuv: kanonik chorakda ikkinchi baza (sB) ham bor. */
    const big8 = layout > 0;
    const four = pc > 2 || big8;
    const six = !big8 && pc > 4;

    // simmetriya almashtirishlari (0 -> k o'yinchi joyi)
    const xf: Xform[] = four
      ? [
          (x, y) => [x, y],
          (x, y) => [w - 1 - x, h - 1 - y],
          (x, y) => [x, h - 1 - y],
          (x, y) => [w - 1 - x, y],
        ]
      : [(x, y) => [x, y], (x, y) => [w - 1 - x, h - 1 - y]];

    // Kanonik bazalar chap-pastki chorakda (xf ularni qolgan choraklarga ko'chiradi)
    let s0: Pt = { tx: 7, ty: h - 8 };
    let sB: Pt = s0;
    if (layout === 1) {
      // halqa: ellips bo'ylab 22.5° va 67.5° (cos/sin — butun sonli konstantalar, determinizm uchun)
      const cx = (w - 1) / 2;
      const cy = (h - 1) / 2;
      const rx = cx - 9;
      const ry = cy - 9;
      s0 = { tx: Math.round(cx - (rx * 924) / 1000), ty: Math.round(cy + (ry * 383) / 1000) };
      sB = { tx: Math.round(cx - (rx * 383) / 1000), ty: Math.round(cy + (ry * 924) / 1000) };
    } else if (layout === 2) {
      // ikki qirg'oq: har tomonda 4 baza, balandlik bo'yicha teng qadam, ichkaridagilari biroz siljigan
      const step = Math.round((h - 15) / 3);
      s0 = { tx: 7, ty: h - 8 };
      sB = { tx: 13, ty: h - 8 - step };
    } else if (layout === 3) {
      // to'rt juftlik: burchak atrofida yonma-yon ikki baza
      s0 = { tx: 8, ty: h - 22 };
      sB = { tx: 22, ty: h - 9 };
    }
    const allStarts: Pt[] = xf.map((f) => {
      const [tx, ty] = f(s0.tx, s0.ty);
      return { tx, ty };
    });
    if (big8) for (const f of xf) {
      const [tx, ty] = f(sB.tx, sB.ty);
      allStarts.push({ tx, ty });
    }
    // 5-6 o'yinchi: chap va o'ng tomon o'rtasi (x bo'yicha ko'zgu)
    const sMid: Pt = { tx: 7, ty: (h >> 1) - 1 };
    const xfMid: Xform[] = [(x, y) => [x, y], (x, y) => [w - 1 - x, y]];
    if (six) for (const f of xfMid) {
      const [tx, ty] = f(sMid.tx, sMid.ty);
      allStarts.push({ tx, ty });
    }
    const nearStart = (x: number, y: number, r: number): boolean => {
      for (const s of allStarts) {
        const dx = x - s.tx;
        const dy = y - s.ty;
        if (dx * dx + dy * dy < r * r) return true;
      }
      return false;
    };

    const blob = (cx: number, cy: number, r: number, t: Terrain, only?: Terrain): void => {
      for (let y = cy - r - 1; y <= cy + r + 1; y++) {
        for (let x = cx - r - 1; x <= cx + r + 1; x++) {
          if (!m.inBounds(x, y)) continue;
          const dx = x - cx;
          const dy = y - cy;
          // chekkalari notekis bo'lishi uchun kichik tasodif
          if (dx * dx + dy * dy > r * r + rng.int(r + 2)) continue;
          const i = y * w + x;
          if (only !== undefined && T[i] !== only) continue;
          T[i] = t;
        }
      }
    };

    const area = w * h;
    // Xususiyatlar faqat kanonik qismda tanlanadi (qolgani simmetriya bilan ko'chiriladi):
    // 2 o'yinchi — yuqori yarim, 4 o'yinchi — chap-yuqori chorak.
    const cxMax = four ? w >> 1 : w - 1;
    const cyMax = h >> 1;
    const rx = (mg: number): number => rng.range(mg, Math.max(mg, cxMax - (four ? 0 : mg)));
    const ry = (mg: number): number => rng.range(mg, Math.max(mg, cyMax));
    const part = four ? 4 : 2; // kanonik qism maydonning 1/part qismi

    // 1) qum dog'lari
    const sandN = 2 + rng.int(3);
    for (let i = 0; i < sandN; i++) blob(rx(2), ry(2), rng.range(2, 4), Terrain.Sand);

    // 2) ko'llar
    const lakeN = 1 + rng.int(2);
    for (let i = 0; i < lakeN; i++) {
      let cx = 0;
      let cy = 0;
      let ok = false;
      for (let k = 0; k < 30 && !ok; k++) {
        cx = rx(5);
        cy = ry(5);
        ok = !nearStart(cx, cy, 15);
      }
      if (ok) blob(cx, cy, rng.range(2, 4), Terrain.Water);
    }
    if (four && rng.int(2) === 0) blob(w >> 1, h >> 1, rng.range(2, 3), Terrain.Water); // markaziy ko'l

    // 3) daryo (faqat 2 o'yinchida): chap-yuqoridan o'ng-pastga, kechuvlar bilan
    const crossings: Pt[] = [];
    if (!four && water === 0 && rng.int(10) < 7) {
      const N = 64;
      const D = isqrt(w * w + h * h) || 1;
      let off = 0;
      for (let t = 0; t <= N; t++) {
        if (t % 4 === 0) off = Math.max(-3, Math.min(3, off + rng.range(-1, 1)));
        const bx = ((t * (w - 1)) / N) | 0;
        const by = ((t * (h - 1)) / N) | 0;
        // diagonalga perpendikulyar siljish
        const x = bx + (((off * h) / D) | 0);
        const y = by - (((off * w) / D) | 0);
        for (let dy = -1; dy <= 1; dy++)
          for (let dx = -1; dx <= 1; dx++) {
            const nx = x + dx;
            const ny = y + dy;
            if (m.inBounds(nx, ny) && (dx === 0 || dy === 0 || rng.int(3) > 0)) T[ny * w + nx] = Terrain.Water;
          }
        if (t === N >> 2 || t === N >> 1) crossings.push({ tx: x, ty: y });
      }
    }

    // 3b) ikki qirg'oq: o'rtada vertikal daryo (chap yarmi chiziladi, simmetriya o'ngga ko'chiradi), uch kechuv
    if (layout === 2 && water === 0) {
      const hw = w >> 1;
      let off = 0;
      for (let y = 0; y <= h >> 1; y++) {
        if (y % 5 === 0) off = Math.max(-1, Math.min(0, off + rng.range(-1, 1)));
        for (let x = hw - 2 + off; x < hw; x++) T[y * w + x] = Terrain.Water;
      }
      crossings.push({ tx: hw - 2, ty: h >> 2 }, { tx: hw - 2, ty: (h >> 1) - 1 });
    }

    // 4) suv qirg'og'ida qum
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        if (T[i] !== Terrain.Ground) continue;
        let water = false;
        for (let dy = -1; dy <= 1 && !water; dy++)
          for (let dx = -1; dx <= 1; dx++) if (m.terrainAt(x + dx, y + dy) === Terrain.Water && m.inBounds(x + dx, y + dy)) water = true;
        if (water && rng.int(2) === 0) T[i] = Terrain.Sand;
      }

    // 5) qoya to'plamlari va qisqa tizmalar
    const rockN = ((area * 30) / (4800 * part)) | 0;
    for (let i = 0; i < rockN; i++) {
      const cx = rx(2);
      const cy = ry(2);
      if (nearStart(cx, cy, 10)) continue;
      blob(cx, cy, rng.range(1, 2), Terrain.Rock);
    }
    const ridgeN = ((area * 10) / (4800 * part)) | 0;
    for (let i = 0; i < ridgeN; i++) {
      let x = rx(4);
      let y = ry(4);
      const dx = rng.range(-1, 1);
      const dy = dx === 0 ? (rng.int(2) ? 1 : -1) : rng.range(-1, 1);
      const len = rng.range(4, 8);
      for (let k = 0; k < len; k++) {
        if (m.inBounds(x, y) && !nearStart(x, y, 10)) T[y * w + x] = Terrain.Rock;
        x += dx;
        y += dy;
        if (rng.int(4) === 0) x += rng.range(-1, 1);
      }
    }

    // 5b) dengiz (faqat suvli xaritalarda): markazda katta suv, undan har bazaga ko'rfaz
    if (water > 0) {
      const cx = w >> 1;
      const cy = h >> 1;
      const R = ((Math.min(w, h) * (water === 2 ? 30 : 20)) / 100) | 0;
      blob(cx, cy, R, Terrain.Water);
      const bay = (sx: number, sy: number): void => {
        // markazdan boshlang'ich joy tomon, unga 11 tile qolguncha
        const L = isqrt((sx - cx) * (sx - cx) + (sy - cy) * (sy - cy)) || 1;
        for (let k = 0; k <= L - 11; k++) {
          const x = cx + (((sx - cx) * k) / L) | 0;
          const y = cy + (((sy - cy) * k) / L) | 0;
          blob(x, y, k > L - 15 ? 3 : 2, Terrain.Water);
        }
      };
      // faqat kanonik qismdagi (yuqori-chap chorak / yuqori yarim) baza tomon — qolgani simmetriya bilan ko'chadi
      bay(four ? s0.tx : w - 1 - s0.tx, h - 1 - s0.ty);
      if (six) bay(sMid.tx, sMid.ty);
      if (big8) bay(sB.tx, h - 1 - sB.ty);
      // orollar (katta dengizda)
      if (water === 2) {
        const isl = 1 + rng.int(2);
        for (let i = 0; i < isl; i++) {
          const ix = cx + rng.range(-(R >> 1), R >> 1);
          const iy = cy - rng.range(2, Math.max(3, R >> 1));
          blob(ix, iy, rng.range(1, 2), Terrain.Sand);
        }
      }
      // yangi qirg'oqlarda qum
      for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) {
          const i = y * w + x;
          if (T[i] !== Terrain.Ground) continue;
          let wet = false;
          for (let dy = -1; dy <= 1 && !wet; dy++)
            for (let dx = -1; dx <= 1; dx++) if (m.inBounds(x + dx, y + dy) && T[(y + dy) * w + x + dx] === Terrain.Water) wet = true;
          if (wet && rng.int(3) === 0) T[i] = Terrain.Sand;
        }
    }

    // 6) daryo kechuvlari (qoyadan ham tozalanadi)
    for (const c of crossings) {
      for (let y = c.ty - 2; y <= c.ty + 2; y++)
        for (let x = c.tx - 2; x <= c.tx + 2; x++) if (m.inBounds(x, y)) T[y * w + x] = Terrain.Sand;
    }

    // 7) simmetriya: kanonik qism qolganiga ko'chiriladi
    if (four) {
      const hw = (w + 1) >> 1;
      const hh = (h + 1) >> 1;
      for (let y = 0; y < hh; y++)
        for (let x = 0; x < hw; x++) {
          const t = T[y * w + x];
          T[y * w + (w - 1 - x)] = t;
          T[(h - 1 - y) * w + x] = t;
          T[(h - 1 - y) * w + (w - 1 - x)] = t;
        }
    } else {
      const n = w * h;
      for (let i = 0; i < n >> 1; i++) T[n - 1 - i] = T[i];
    }

    // 8) boshlang'ich maydonlar: HQ (3x3) va atrofi uchun toza joy
    for (const s of allStarts) {
      for (let y = s.ty - 6; y <= s.ty + 6; y++)
        for (let x = s.tx - 6; x <= s.tx + 6; x++) {
          if (!m.inBounds(x, y)) continue;
          const dx = x - s.tx;
          const dy = y - s.ty;
          if (dx * dx + dy * dy <= 40) T[y * w + x] = Terrain.Ground;
        }
    }

    // 9) resurslar: kanonik joyni tanlab, barcha simmetrik nusxalarga qo'yamiz
    const nodes: Pt[] = [];
    const clear3 = (x: number, y: number): void => {
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) if (m.inBounds(x + dx, y + dy)) T[(y + dy) * w + x + dx] = Terrain.Ground;
    };
    const farFromNodes = (x: number, y: number, list: Pt[]): boolean => {
      for (const n of list) if (Math.abs(n.tx - x) < 3 && Math.abs(n.ty - y) < 3) return false;
      return true;
    };
    const tryAddGroup = (x: number, y: number, xfs: Xform[] = xf): boolean => {
      const group: Pt[] = [];
      for (const f of xfs) {
        const [mx, my] = f(x, y);
        if (mx < 1 || my < 1 || mx > w - 2 || my > h - 2) return false;
        if (!farFromNodes(mx, my, nodes) || !farFromNodes(mx, my, group)) return false;
        // HQ maydoniga (5x5) tegmasin
        for (const s of allStarts) if (Math.abs(mx - s.tx) <= 2 && Math.abs(my - s.ty) <= 2) return false;
        group.push({ tx: mx, ty: my });
      }
      for (const g of group) {
        clear3(g.tx, g.ty);
        nodes.push(g);
      }
      return true;
    };

    // har bir boshlang'ich joy yonida 3 ta (6..9 tile masofada)
    let placed = 0;
    for (let k = 0; k < 400 && placed < 3; k++) {
      const dx = rng.range(-9, 9);
      const dy = rng.range(-9, 9);
      const d2 = dx * dx + dy * dy;
      if (d2 < 36 || d2 > 81) continue;
      if (tryAddGroup(s0.tx + dx, s0.ty + dy)) placed++;
    }
    if (placed < 3) return null;
    if (six) {
      let mid = 0;
      for (let k = 0; k < 400 && mid < 3; k++) {
        const dx = rng.range(-9, 9);
        const dy = rng.range(-9, 9);
        const d2 = dx * dx + dy * dy;
        if (d2 < 36 || d2 > 81) continue;
        if (tryAddGroup(sMid.tx + dx, sMid.ty + dy, xfMid)) mid++;
      }
      if (mid < 3) return null;
    }
    if (big8) {
      let nb = 0;
      for (let k = 0; k < 400 && nb < 3; k++) {
        const dx = rng.range(-9, 9);
        const dy = rng.range(-9, 9);
        const d2 = dx * dx + dy * dy;
        if (d2 < 36 || d2 > 81) continue;
        if (tryAddGroup(sB.tx + dx, sB.ty + dy)) nb++;
      }
      if (nb < 3) return null;
    }

    // markazga yaqin talashuvli nuqtalar (jami 4..8)
    const want = big8 ? rng.range(2, 3) : four ? rng.range(1, 2) : rng.range(2, 4);
    const minSide = Math.min(w, h);
    let contested = 0;
    for (let k = 0; k < 600 && contested < want; k++) {
      const x = rng.range(3, w - 4);
      const y = rng.range(3, h - 4);
      if (nearStart(x, y, 14)) continue;
      const cx = x - (w >> 1);
      const cy = y - (h >> 1);
      const maxR = ((minSide * 2) / 5) | 0;
      if (cx * cx + cy * cy > maxR * maxR) continue;
      if (tryAddGroup(x, y)) contested++;
    }
    if (contested < want) return null;

    // 10) ulanganlik: barcha boshlang'ich joylar va resurslar quruqlikda bog'langan
    const reach = m.flood('land', s0.tx, s0.ty);
    for (const s of allStarts) if (!reach[s.ty * w + s.tx]) return null;
    for (const n of nodes) if (!reach[n.ty * w + n.tx]) return null;
    // har bir HQ atrofida ham yetarli quruqlik bo'lsin
    for (const s of allStarts) {
      let free = 0;
      for (let y = s.ty - 4; y <= s.ty + 4; y++)
        for (let x = s.tx - 4; x <= s.tx + 4; x++) if (m.inBounds(x, y) && reach[y * w + x]) free++;
      if (free < 60) return null;
    }

    // dengiz: har baza yaqinida (14 tile) kema zavodi qursa bo'ladigan, markaziy dengizga ulangan suv bor
    if (water > 0) {
      const sea = m.flood('water', w >> 1, h >> 1);
      for (const s of allStarts) {
        let ok = false;
        for (let y = s.ty - 14; y <= s.ty + 14 && !ok; y++)
          for (let x = s.tx - 14; x <= s.tx + 14 && !ok; x++) {
            if (!m.inBounds(x, y) || !m.inBounds(x + 2, y + 2) || !sea[y * w + x]) continue;
            let all = true;
            for (let dy = 0; dy < 3 && all; dy++) for (let dx = 0; dx < 3; dx++) if (!sea[(y + dy) * w + x + dx]) all = false;
            ok = all;
          }
        if (!ok) return null;
      }
    }

    for (const s of allStarts.slice(0, pc)) m.starts.push(s);
    // tartib: avval o'yinchi joylari yonidagilar (kanonik tartibda), keyin markaziylar
    for (const n of nodes) m.addResource(n.tx, n.ty);
    return m;
  }
}
