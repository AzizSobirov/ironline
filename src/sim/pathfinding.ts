import type { GameMap } from './map';

// Deterministik A*: butun sonli narx (10 / 14), teng holatlarda indeks bo'yicha tanlash.
// Natija: [tileIndex, ...] ketma-ketligi (boshlang'ich tile'siz). Yetib bo'lmasa — eng yaqin
// erishilgan tile'gacha yo'l.

const NEIGHBORS: ReadonlyArray<readonly [number, number, number]> = [
  [1, 0, 10], [-1, 0, 10], [0, 1, 10], [0, -1, 10],
  [1, 1, 14], [-1, 1, 14], [1, -1, 14], [-1, -1, 14],
];

function heuristic(ax: number, ay: number, bx: number, by: number): number {
  const dx = Math.abs(ax - bx);
  const dy = Math.abs(ay - by);
  return 10 * (dx + dy) - 6 * Math.min(dx, dy); // oktil masofa
}

class MinHeap {
  private fs: number[] = [];
  private hs: number[] = [];
  private ids: number[] = [];
  get size(): number {
    return this.ids.length;
  }
  private less(i: number, j: number): boolean {
    if (this.fs[i] !== this.fs[j]) return this.fs[i] < this.fs[j];
    if (this.hs[i] !== this.hs[j]) return this.hs[i] < this.hs[j];
    return this.ids[i] < this.ids[j];
  }
  private swap(i: number, j: number): void {
    [this.fs[i], this.fs[j]] = [this.fs[j], this.fs[i]];
    [this.hs[i], this.hs[j]] = [this.hs[j], this.hs[i]];
    [this.ids[i], this.ids[j]] = [this.ids[j], this.ids[i]];
  }
  push(f: number, h: number, id: number): void {
    this.fs.push(f);
    this.hs.push(h);
    this.ids.push(id);
    let i = this.ids.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (!this.less(i, p)) break;
      this.swap(i, p);
      i = p;
    }
  }
  pop(): number {
    const top = this.ids[0];
    const last = this.ids.length - 1;
    this.swap(0, last);
    this.fs.pop();
    this.hs.pop();
    this.ids.pop();
    let i = 0;
    const n = this.ids.length;
    for (;;) {
      const l = i * 2 + 1;
      const r = l + 1;
      let m = i;
      if (l < n && this.less(l, m)) m = l;
      if (r < n && this.less(r, m)) m = r;
      if (m === i) break;
      this.swap(i, m);
      i = m;
    }
    return top;
  }
}

export function findPath(map: GameMap, sx: number, sy: number, gx: number, gy: number, maxNodes = 12000): number[] {
  const w = map.w;
  const start = sy * w + sx;
  const goal = gy * w + gx;
  if (start === goal) return [];

  const g = new Int32Array(w * map.h).fill(-1);
  const parent = new Int32Array(w * map.h).fill(-1);
  const closed = new Uint8Array(w * map.h);
  const open = new MinHeap();

  g[start] = 0;
  const h0 = heuristic(sx, sy, gx, gy);
  open.push(h0, h0, start);

  let best = start;
  let bestH = h0;
  let expanded = 0;
  let found = false;

  while (open.size > 0 && expanded < maxNodes) {
    const cur = open.pop();
    if (closed[cur]) continue;
    closed[cur] = 1;
    expanded++;
    if (cur === goal) {
      found = true;
      break;
    }
    const cx = cur % w;
    const cy = (cur - cx) / w;
    const ch = heuristic(cx, cy, gx, gy);
    if (ch < bestH) {
      bestH = ch;
      best = cur;
    }
    for (const [dx, dy, cost] of NEIGHBORS) {
      const nx = cx + dx;
      const ny = cy + dy;
      if (map.isBlocked(nx, ny)) continue;
      if (dx && dy && (map.isBlocked(cx + dx, cy) || map.isBlocked(cx, cy + dy))) continue;
      const ni = ny * w + nx;
      if (closed[ni]) continue;
      const ng = g[cur] + cost;
      if (g[ni] !== -1 && ng >= g[ni]) continue;
      g[ni] = ng;
      parent[ni] = cur;
      const nh = heuristic(nx, ny, gx, gy);
      open.push(ng + nh, nh, ni);
    }
  }

  let end = found ? goal : best;
  if (end === start) return [];
  const path: number[] = [];
  while (end !== start && end !== -1) {
    path.push(end);
    end = parent[end];
  }
  path.reverse();
  return path;
}
