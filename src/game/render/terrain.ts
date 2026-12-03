// Relyef: setWorld da bir marta chiziladi (bo'laklarga bo'lingan Graphics), har kadr faqat
// ko'rinmaydigan bo'laklar yashiriladi. Suv yaltirashi va resurs nuqtalarining nuri arzon animatsiya.
import { Container, Graphics } from 'pixi.js';
import { Terrain, type MapView } from '../../sim/types';
import { TILE_PX } from '../camera';
import { fbm, hash2, mix } from './palette';

const T = TILE_PX;
/** Suvning qavariq burchaklari radiusi (piksel). */
const SHORE_R = 13;
const isLandT = (t: number): boolean => t === Terrain.Ground || t === Terrain.Sand || t === Terrain.Rock;

/** Chorak doira nuqtalari (a0 dan a1 gacha), birinchi nuqtasiz. arc/arcTo ishlatilmaydi:
 *  nol uzunlikdagi bo'laklar ba'zi mobil GPU'larda ekran bo'ylab cho'zilgan "nur" artefaktlarini beradi. */
const ARC_STEPS = 5;
function arcPts(g: Graphics, cx: number, cy: number, r: number, a0: number, a1: number): void {
  for (let i = 1; i <= ARC_STEPS; i++) {
    const a = a0 + ((a1 - a0) * i) / ARC_STEPS;
    g.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
  }
}

/** Har bir burchak alohida radiusli to'rtburchak (suv tile'i shakli). */
function roundTile(g: Graphics, x0: number, y0: number, x1: number, y1: number, r: readonly number[]): Graphics {
  const [nw, ne, se, sw] = r;
  const P = Math.PI;
  g.moveTo(x0 + nw, y0);
  if (x1 - ne > x0 + nw) g.lineTo(x1 - ne, y0);
  if (ne) arcPts(g, x1 - ne, y0 + ne, ne, -P / 2, 0);
  if (y1 - se > y0 + ne) g.lineTo(x1, y1 - se);
  if (se) arcPts(g, x1 - se, y1 - se, se, 0, P / 2);
  if (x0 + sw < x1 - se) g.lineTo(x0 + sw, y1);
  if (sw) arcPts(g, x0 + sw, y1 - sw, sw, P / 2, P);
  if (y0 + nw < y1 - sw) g.lineTo(x0, y0 + nw);
  if (nw) arcPts(g, x0 + nw, y0 + nw, nw, P, P * 1.5);
  return g.closePath();
}

/** Bo'lak o'lchami, tile'larda. */
const CHUNK = 16;

interface Chunk {
  x0: number; // piksel chegaralari (soyalar uchun biroz zaxira bilan)
  y0: number;
  x1: number;
  y1: number;
  /** Bo'lak qatlamlari: har biri alohida render guruh (o'z indeks buferi — katta batch'dan qochish). */
  base: Container;
  top: Container;
}

interface NodeView {
  root: Container;
  glow: Graphics;
  crystals: Graphics;
  phase: number;
  dim: boolean;
}

export class TerrainView {
  /** Asosiy qatlam (yer, qum, suv). */
  readonly baseLayer = new Container();
  /** Yaltirash, qirg'oq ko'piklari, qoyalar, chegaralar. */
  readonly topLayer = new Container();
  /** Resurs nuqtalari. */
  readonly nodeLayer = new Container();
  private shimmerA = new Graphics();
  private shimmerB = new Graphics();
  private border = new Graphics();
  private chunks: Chunk[] = [];
  private nodes: NodeView[] = [];
  private map: MapView | null = null;

  constructor() {
    this.shimmerA.alpha = 0;
    this.shimmerB.alpha = 0;
  }

  build(map: MapView): void {
    this.map = map;
    for (const c of this.chunks) {
      c.base.destroy({ children: true });
      c.top.destroy({ children: true });
    }
    this.chunks = [];
    this.baseLayer.removeChildren();
    this.topLayer.removeChildren();
    for (const n of this.nodes) n.root.destroy({ children: true });
    this.nodes = [];
    this.nodeLayer.removeChildren();

    const { w, h, terrain } = map;
    const at = (x: number, y: number): number => {
      if (x < 0 || y < 0 || x >= w || y >= h) return -1;
      return terrain[y * w + x];
    };

    // Suv chuqurligi: quruqlikkacha bo'lgan masofa (BFS, 4 gacha)
    const depth = new Uint8Array(w * h);
    const q: number[] = [];
    for (let i = 0; i < w * h; i++) {
      if (terrain[i] === Terrain.Water) depth[i] = 255;
      else {
        depth[i] = 0;
        q.push(i);
      }
    }
    for (let qi = 0; qi < q.length; qi++) {
      const i = q[qi];
      const d = depth[i];
      if (d >= 4) continue;
      const x = i % w, y = (i / w) | 0;
      const nb = [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1];
      for (const j of nb) {
        if (j >= 0 && depth[j] === 255) {
          depth[j] = d + 1;
          q.push(j);
        }
      }
    }

    for (let cy = 0; cy < h; cy += CHUNK) {
      for (let cx = 0; cx < w; cx += CHUNK) {
        const ex = Math.min(w, cx + CHUNK), ey = Math.min(h, cy + CHUNK);
        const base = new Graphics();
        const top = new Graphics();
        this.drawBase(base, cx, cy, ex, ey, at);
        this.drawTop(top, cx, cy, ex, ey, at, depth);
        const baseG = new Container({ isRenderGroup: true });
        const topG = new Container({ isRenderGroup: true });
        baseG.addChild(base);
        topG.addChild(top);
        this.baseLayer.addChild(baseG);
        this.topLayer.addChild(topG);
        this.chunks.push({ x0: cx * T - 16, y0: cy * T - 16, x1: ex * T + 16, y1: ey * T + 16, base: baseG, top: topG });
      }
    }

    // Suv yaltirashi (ikki qatlam navbatma-navbat)
    this.shimmerA.clear();
    this.shimmerB.clear();
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (terrain[y * w + x] !== Terrain.Water) continue;
        const r = hash2(x, y, 91);
        const g = r < 0.5 ? this.shimmerA : this.shimmerB;
        const n = 1 + ((r * 6) | 0) % 2;
        for (let k = 0; k < n; k++) {
          const sx = x * T + 4 + hash2(x, y, 92 + k) * (T - 14);
          const sy = y * T + 5 + hash2(x, y, 95 + k) * (T - 10);
          const len = 4 + hash2(x, y, 97 + k) * 7;
          g.moveTo(sx, sy).lineTo(sx + len, sy).stroke({ width: 1.2, color: 0xbfe6f0, alpha: 0.55, cap: 'round' });
        }
      }
    }
    // har biri alohida render guruhda (katta xaritada ikkalasi birga 65535 vertexdan oshishi mumkin)
    for (const g of [this.shimmerA, this.shimmerB]) {
      const grp = new Container({ isRenderGroup: true });
      grp.addChild(g);
      this.topLayer.addChild(grp);
    }

    // Xarita chegarasi: ichki qorong'ilik va ramka
    const b = this.border;
    b.clear();
    const W = w * T, H = h * T;
    for (let i = 0; i < 5; i++) {
      const d = i * 5;
      b.rect(d, d, W - d * 2, H - d * 2).stroke({ width: 5, color: 0x000000, alpha: 0.16 - i * 0.03, alignment: 1 });
    }
    b.rect(-6, -6, W + 12, H + 12).stroke({ width: 6, color: 0x0b0f14, alignment: 0 });
    b.rect(-1, -1, W + 2, H + 2).stroke({ width: 1.5, color: 0x5b6878, alpha: 0.7 });
    this.topLayer.addChild(b);

    // Resurs nuqtalari
    for (const r of map.resources) this.nodes.push(this.makeNode(r.tx, r.ty));
  }

  private drawBase(
    g: Graphics, cx: number, cy: number, ex: number, ey: number,
    at: (x: number, y: number) => number,
  ): void {
    for (let y = cy; y < ey; y++) {
      for (let x = cx; x < ex; x++) {
        const t = at(x, y);
        const px = x * T, py = y * T;
        const n = fbm(x / 7, y / 7, 3);
        const r = hash2(x, y, 11);
        if (t === Terrain.Water) {
          const lN = isLandT(at(x, y - 1)), lS = isLandT(at(x, y + 1));
          const lW = isLandT(at(x - 1, y)), lE = isLandT(at(x + 1, y));
          if (lN || lS || lW || lE) {
            // qirg'oq: ostida quruqlik, ustida yumaloq burchakli suv
            const sandy = at(x, y - 1) === Terrain.Sand || at(x, y + 1) === Terrain.Sand || at(x - 1, y) === Terrain.Sand || at(x + 1, y) === Terrain.Sand;
            g.rect(px, py, T, T).fill(sandy ? mix(0x9c865a, 0xb59d6b, n) : mix(0x36462e, 0x45563a, n));
            const R = [lN && lW ? SHORE_R : 0, lN && lE ? SHORE_R : 0, lS && lE ? SHORE_R : 0, lS && lW ? SHORE_R : 0];
            // ho'l qirg'oq chizig'i
            roundTile(g, px, py, px + T, py + T, R).fill({ color: 0x3b3524, alpha: 0.45 });
            const i = 2;
            roundTile(g, px + (lW ? i : 0), py + (lN ? i : 0), px + T - (lE ? i : 0), py + T - (lS ? i : 0), R.map((v) => (v ? v - 1 : 0)))
              .fill(mix(0x3d8c9c, 0x2f7487, n));
          } else {
            g.rect(px, py, T, T).fill(mix(0x2f7487, 0x27667a, n));
          }
        } else if (t === Terrain.Sand) {
          g.rect(px, py, T, T).fill(mix(0x9c865a, 0xb59d6b, n));
          if (r < 0.35) {
            // qum to'lqinlari
            const oy = py + 8 + r * 40;
            g.moveTo(px + 4, oy).quadraticCurveTo(px + 16, oy - 3, px + 28, oy).stroke({ width: 1, color: 0x7d6a45, alpha: 0.4 });
          }
          if (r > 0.9) g.circle(px + 6 + r * 18, py + 22, 1.4).fill({ color: 0x6f5e3f, alpha: 0.6 });
        } else {
          // Yer (qoyalar ostida ham yer chiziladi — top qatlam ustidan yopadi)
          g.rect(px, py, T, T).fill(mix(0x36462e, 0x45563a, n));
          const r2 = hash2(x, y, 12);
          if (r < 0.3) {
            // o't tutamlari
            const gx = px + 5 + r2 * 22, gy = py + 6 + r * 60;
            g.moveTo(gx, gy).lineTo(gx - 2, gy - 4).moveTo(gx, gy).lineTo(gx + 1, gy - 5).moveTo(gx, gy).lineTo(gx + 3, gy - 3)
              .stroke({ width: 1, color: 0x5d7346, alpha: 0.7 });
          } else if (r > 0.88) {
            g.circle(px + 4 + r2 * 24, py + 8 + (r - 0.88) * 150, 1.6).fill({ color: 0x5f6656, alpha: 0.8 });
          } else if (r > 0.8) {
            g.ellipse(px + 16, py + 16, 8 + r2 * 6, 5 + r2 * 3).fill({ color: 0x293621, alpha: 0.35 });
          }
        }
      }
    }
    // Qumning yer bilan chegarasini yumshatish
    for (let y = cy; y < ey; y++) {
      for (let x = cx; x < ex; x++) {
        if (at(x, y) !== Terrain.Sand) continue;
        const px = x * T, py = y * T;
        const col = { color: 0xa58e5f, alpha: 0.45 };
        if (at(x, y - 1) === Terrain.Ground) g.rect(px, py - 3, T, 3).fill(col);
        if (at(x, y + 1) === Terrain.Ground) g.rect(px, py + T, T, 3).fill(col);
        if (at(x - 1, y) === Terrain.Ground) g.rect(px - 3, py, 3, T).fill(col);
        if (at(x + 1, y) === Terrain.Ground) g.rect(px + T, py, 3, T).fill(col);
      }
    }
  }

  private drawTop(
    g: Graphics, cx: number, cy: number, ex: number, ey: number,
    at: (x: number, y: number) => number, depth: Uint8Array,
  ): void {
    // 1) Suv chuqurligi: bir-birini qoplaydigan yumshoq doiralar — tile zinapoyalarisiz silliq o'tish
    const map = this.map;
    for (let y = cy; y < ey; y++) {
      for (let x = cx; x < ex; x++) {
        if (at(x, y) !== Terrain.Water || !map) continue;
        const d = depth[y * map.w + x];
        if (d < 2) continue;
        const ccx = x * T + T / 2, ccy = y * T + T / 2;
        // bir nechta past shaffoflikdagi konsentrik doira — qatlamlar qo'shilib, yumshoq gradient beradi
        const k = d >= 4 ? 1.5 : d === 3 ? 1.25 : 1;
        for (const [rad, al] of [[0.82, 0.05], [0.66, 0.06], [0.5, 0.07]] as const) g.circle(ccx, ccy, T * rad).fill({ color: 0x123a52, alpha: al * k });
        const r = hash2(x, y, 11);
        if (d >= 3 && r < 0.2) g.ellipse(ccx, ccy, 8 + r * 30, 3.5).fill({ color: 0x0c2a3c, alpha: 0.2 });
      }
    }
    // 2) Qirg'oq ko'pigi: yumaloq burchaklar bo'ylab
    for (let y = cy; y < ey; y++) {
      for (let x = cx; x < ex; x++) {
        if (at(x, y) !== Terrain.Water) continue;
        const lN = isLandT(at(x, y - 1)), lS = isLandT(at(x, y + 1));
        const lW = isLandT(at(x - 1, y)), lE = isLandT(at(x + 1, y));
        if (!(lN || lS || lW || lE)) continue;
        const i = 3.2;
        const x0 = x * T + (lW ? i : 0), y0 = y * T + (lN ? i : 0);
        const x1 = x * T + T - (lE ? i : 0), y1 = y * T + T - (lS ? i : 0);
        const rr = SHORE_R - 2;
        const nw = lN && lW, ne = lN && lE, se = lS && lE, sw = lS && lW;
        // sayoz chiziq (ichkariga keng, shaffof)
        const band = { width: 5, color: 0x6fb8c0, alpha: 0.28 };
        const foam = { width: 1.5, color: 0xe4f6f3, alpha: 0.6 };
        for (const [st, off] of [[band, 2.5], [foam, 0]] as const) {
          const o = off;
          const seg = (ax: number, ay: number, bx: number, by: number): void => {
            if (Math.abs(bx - ax) + Math.abs(by - ay) > 0.5) g.moveTo(ax, ay).lineTo(bx, by);
          };
          if (lN) seg(x0 + (nw ? rr : 0), y0 + o, x1 - (ne ? rr : 0), y0 + o);
          if (lS) seg(x0 + (sw ? rr : 0), y1 - o, x1 - (se ? rr : 0), y1 - o);
          if (lW) seg(x0 + o, y0 + (nw ? rr : 0), x0 + o, y1 - (sw ? rr : 0));
          if (lE) seg(x1 - o, y0 + (ne ? rr : 0), x1 - o, y1 - (se ? rr : 0));
          const ra = rr - o;
          const P = Math.PI;
          if (nw) { g.moveTo(x0 + o, y0 + rr); arcPts(g, x0 + rr, y0 + rr, ra, P, P * 1.5); }
          if (ne) { g.moveTo(x1 - rr, y0 + o); arcPts(g, x1 - rr, y0 + rr, ra, -P / 2, 0); }
          if (se) { g.moveTo(x1 - o, y1 - rr); arcPts(g, x1 - rr, y1 - rr, ra, 0, P / 2); }
          if (sw) { g.moveTo(x0 + rr, y1 - o); arcPts(g, x0 + rr, y1 - rr, ra, P / 2, P); }
          g.stroke({ ...st, cap: 'round' });
        }
      }
    }
    // 3) Qoyalar: ko'tarilgan ustki yuza, janub/sharq tomonda jarlik va soya
    const CLIFF = 9;
    for (let y = cy; y < ey; y++) {
      for (let x = cx; x < ex; x++) {
        if (at(x, y) !== Terrain.Rock) continue;
        const px = x * T, py = y * T;
        const s = at(x, y + 1) !== Terrain.Rock && y + 1 < (this.map?.h ?? 0);
        const e = at(x + 1, y) !== Terrain.Rock && x + 1 < (this.map?.w ?? 0);
        const nN = at(x, y - 1) !== Terrain.Rock;
        const nW = at(x - 1, y) !== Terrain.Rock;
        // tushayotgan soya
        if (s) g.rect(px + 2, py + T, T, 7).fill({ color: 0x000000, alpha: 0.28 });
        if (e) g.rect(px + T, py + 4, 6, T - 2).fill({ color: 0x000000, alpha: 0.22 });
        const n = fbm(x / 5, y / 5, 21);
        const topCol = mix(0x6c665c, 0x8a8273, n);
        g.rect(px, py, T, T).fill(topCol);
        // ustki yuzadagi naqsh
        const r = hash2(x, y, 31);
        g.rect(px + 3 + r * 10, py + 4 + r * 6, 10 + r * 8, 6).fill({ color: mix(topCol, 0xffffff, 0.12), alpha: 0.7 });
        // jarlik yuzasi
        if (s) {
          g.rect(px, py + T - CLIFF, T, CLIFF).fill(0x4a443c);
          g.rect(px, py + T - CLIFF, T, 2).fill(0x5d564c);
          for (let k = 0; k < 4; k++) {
            const lx = px + 3 + k * 8 + hash2(x, y, 40 + k) * 4;
            g.moveTo(lx, py + T - CLIFF + 2).lineTo(lx - 1, py + T - 1).stroke({ width: 1, color: 0x2f2a25, alpha: 0.7 });
          }
        }
        if (e) g.rect(px + T - 3, py, 3, s ? T - CLIFF : T).fill(0x564f46);
        if (nN) g.rect(px, py, T, 2).fill({ color: 0xb5ad9d, alpha: 0.8 });
        if (nW) g.rect(px, py, 2, T).fill({ color: 0xa39b8b, alpha: 0.6 });
      }
    }
    // 3) Toshlar (qoyalar ustida va ba'zan yerda)
    for (let y = cy; y < ey; y++) {
      for (let x = cx; x < ex; x++) {
        const t = at(x, y);
        const r = hash2(x, y, 51);
        if (t === Terrain.Rock) {
          if (r < 0.55) this.boulder(g, x * T + 8 + r * 16, y * T + 9 + hash2(x, y, 52) * 8, 5 + r * 8, x, y);
        } else if (t === Terrain.Ground && r > 0.975) {
          this.boulder(g, x * T + 16, y * T + 16, 3.5 + (r - 0.975) * 120, x, y);
        }
      }
    }
  }

  private boulder(g: Graphics, cx: number, cy: number, rad: number, x: number, y: number): void {
    const pts: number[] = [];
    const sh: number[] = [];
    const n = 7;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      const rr = rad * (0.75 + hash2(x, y, 60 + i) * 0.4);
      pts.push(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr * 0.85);
      sh.push(cx + 2 + Math.cos(a) * rr, cy + 3 + Math.sin(a) * rr * 0.85);
    }
    g.poly(sh).fill({ color: 0x000000, alpha: 0.3 });
    g.poly(pts).fill(0x5f594f);
    g.circle(cx - rad * 0.25, cy - rad * 0.25, rad * 0.55).fill({ color: 0x9a917f, alpha: 0.55 });
    g.poly(pts).stroke({ width: 1, color: 0x2e2a25, alpha: 0.6 });
  }

  private makeNode(tx: number, ty: number): NodeView {
    const root = new Container();
    root.position.set(tx * T + T / 2, ty * T + T / 2);
    const glow = new Graphics();
    glow.circle(0, 0, 17).fill({ color: 0x3ff0c0, alpha: 0.12 });
    glow.circle(0, 0, 11).fill({ color: 0x6ff7d2, alpha: 0.16 });
    const crystals = new Graphics();
    // qorong'i chuqurcha
    crystals.ellipse(1, 2, 14, 11).fill({ color: 0x000000, alpha: 0.3 });
    crystals.ellipse(0, 0, 13, 10).fill(0x1d2c2b);
    crystals.ellipse(0, 0, 13, 10).stroke({ width: 1.5, color: 0x3a4a44 });
    // kristallar (olti qirrali prizmalar)
    const shards: Array<[number, number, number, number]> = [
      [-5, -2, 7, -0.3], [3, -4, 9, 0.25], [6, 3, 6, 0.6], [-2, 5, 5, -0.7], [-8, 3, 4, -1.1],
    ];
    for (const [sx, sy, len, ang] of shards) {
      const c = Math.cos(ang - Math.PI / 2), s = Math.sin(ang - Math.PI / 2);
      const px = -s * 2.2, py = c * 2.2;
      const tipX = sx + c * len, tipY = sy + s * len;
      crystals.poly([sx + px, sy + py, sx + c * len * 0.7 + px, sy + s * len * 0.7 + py, tipX, tipY,
        sx + c * len * 0.7 - px, sy + s * len * 0.7 - py, sx - px, sy - py]).fill(0x2fc9a1);
      crystals.poly([sx, sy, sx + c * len * 0.7 + px, sy + s * len * 0.7 + py, tipX, tipY, sx + c * len * 0.7, sy + s * len * 0.7])
        .fill({ color: 0xaaffe6, alpha: 0.8 });
    }
    root.addChild(glow, crystals);
    this.nodeLayer.addChild(root);
    return { root, glow, crystals, phase: hash2(tx, ty, 77) * 6.28, dim: false };
  }

  /** Har kadr: ko'rinish to'rtburchagi bo'yicha bo'laklarni yashirish va animatsiya. */
  /** claimed — resurs nuqtasi band deb ko'rsatilsinmi (tuman: so'nggi ko'rilgan holat); yo'q bo'lsa — haqiqiy holat. */
  update(timeS: number, vx0: number, vy0: number, vx1: number, vy1: number, claimed?: (index: number) => boolean): void {
    for (const c of this.chunks) {
      const vis = c.x1 >= vx0 && c.x0 <= vx1 && c.y1 >= vy0 && c.y0 <= vy1;
      c.base.visible = vis;
      c.top.visible = vis;
    }
    const a = 0.5 + 0.5 * Math.sin(timeS * 1.4);
    this.shimmerA.alpha = a * 0.8;
    this.shimmerB.alpha = (1 - a) * 0.8;
    this.shimmerA.x = Math.sin(timeS * 0.6) * 2.5;
    this.shimmerB.x = Math.cos(timeS * 0.5) * 2.5;

    const map = this.map;
    if (!map) return;
    for (let i = 0; i < this.nodes.length; i++) {
      const n = this.nodes[i];
      const r = map.resources[i];
      const dim = claimed ? claimed(i) : !!r && r.extractorId !== 0;
      if (dim !== n.dim) {
        n.dim = dim;
        n.crystals.alpha = dim ? 0.45 : 1;
      }
      const vis = n.root.x + 20 >= vx0 && n.root.x - 20 <= vx1 && n.root.y + 20 >= vy0 && n.root.y - 20 <= vy1;
      n.root.visible = vis;
      if (!vis) continue;
      n.glow.alpha = dim ? 0.15 : 0.65 + 0.35 * Math.sin(timeS * 2.2 + n.phase);
      if (!dim) n.glow.scale.set(1 + 0.08 * Math.sin(timeS * 2.2 + n.phase));
    }
  }
}
