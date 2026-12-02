// Relyef: setWorld da bir marta chiziladi (bo'laklarga bo'lingan Graphics), har kadr faqat
// ko'rinmaydigan bo'laklar yashiriladi. Suv yaltirashi va resurs nuqtalarining nuri arzon animatsiya.
import { Container, Graphics } from 'pixi.js';
import { Terrain, type MapView } from '../../sim/types';
import { TILE_PX } from '../camera';
import { fbm, hash2, mix } from './palette';

const T = TILE_PX;
/** Bo'lak o'lchami, tile'larda. */
const CHUNK = 16;

interface Chunk {
  x0: number; // piksel chegaralari (soyalar uchun biroz zaxira bilan)
  y0: number;
  x1: number;
  y1: number;
  base: Graphics;
  top: Graphics;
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
      c.base.destroy();
      c.top.destroy();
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
        this.drawBase(base, cx, cy, ex, ey, at, depth, w);
        this.drawTop(top, cx, cy, ex, ey, at);
        this.baseLayer.addChild(base);
        this.topLayer.addChild(top);
        this.chunks.push({ x0: cx * T - 16, y0: cy * T - 16, x1: ex * T + 16, y1: ey * T + 16, base, top });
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
    this.topLayer.addChild(this.shimmerA, this.shimmerB);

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
    at: (x: number, y: number) => number, depth: Uint8Array, w: number,
  ): void {
    for (let y = cy; y < ey; y++) {
      for (let x = cx; x < ex; x++) {
        const t = at(x, y);
        const px = x * T, py = y * T;
        const n = fbm(x / 7, y / 7, 3);
        const r = hash2(x, y, 11);
        if (t === Terrain.Water) {
          const d = Math.min(4, depth[y * w + x]);
          const shallow = mix(0x337a8f, 0x1d4862, (d - 1) / 3);
          g.rect(px, py, T, T).fill(mix(shallow, 0x15364b, n * 0.35));
          if (r < 0.25 && d > 2) g.ellipse(px + 16, py + 16, 9 + r * 20, 4).fill({ color: 0x0f2c3f, alpha: 0.25 });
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

  private drawTop(g: Graphics, cx: number, cy: number, ex: number, ey: number, at: (x: number, y: number) => number): void {
    const isLand = (t: number): boolean => t === Terrain.Ground || t === Terrain.Sand || t === Terrain.Rock;
    // 1) Suv qirg'oqlari
    for (let y = cy; y < ey; y++) {
      for (let x = cx; x < ex; x++) {
        if (at(x, y) !== Terrain.Water) continue;
        const px = x * T, py = y * T;
        const shallow = { color: 0x5fa7b0, alpha: 0.45 };
        const foam = { width: 1.6, color: 0xdff4f2, alpha: 0.6 };
        const wet = { color: 0x000000, alpha: 0.14 };
        if (isLand(at(x, y - 1))) {
          g.rect(px, py, T, 5).fill(shallow);
          g.moveTo(px, py + 1).lineTo(px + T, py + 1).stroke(foam);
          g.rect(px, py - 3, T, 3).fill(wet);
        }
        if (isLand(at(x, y + 1))) {
          g.rect(px, py + T - 5, T, 5).fill(shallow);
          g.moveTo(px, py + T - 1).lineTo(px + T, py + T - 1).stroke(foam);
          g.rect(px, py + T, T, 3).fill(wet);
        }
        if (isLand(at(x - 1, y))) {
          g.rect(px, py, 5, T).fill(shallow);
          g.moveTo(px + 1, py).lineTo(px + 1, py + T).stroke(foam);
          g.rect(px - 3, py, 3, T).fill(wet);
        }
        if (isLand(at(x + 1, y))) {
          g.rect(px + T - 5, py, 5, T).fill(shallow);
          g.moveTo(px + T - 1, py).lineTo(px + T - 1, py + T).stroke(foam);
          g.rect(px + T, py, 3, T).fill(wet);
        }
      }
    }
    // 2) Qoyalar: ko'tarilgan ustki yuza, janub/sharq tomonda jarlik va soya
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
