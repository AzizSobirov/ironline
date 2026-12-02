import type { MoveType } from './defs';
import type { GameMap } from './map';

// Deterministik A*: butun sonli narx (10 / 14), teng holatlarda (f, h, indeks) bo'yicha tanlash.
// Natija: [tileIndex, ...] ketma-ketligi (boshlang'ich tile'siz). Yetib bo'lmasa — eng yaqin
// erishilgan tile'gacha yo'l. O'tish qoidasi MoveType bo'yicha (GameMap.passable):
// land: Ground/Sand; hover: + Water; water: faqat Water; Rock va binolar hammani to'sadi.
// Havo birliklari yo'l izlamaydi (to'g'ri uchadi).

const NDX = [1, -1, 0, 0, 1, -1, 1, -1];
const NDY = [0, 0, 1, -1, 1, 1, -1, -1];
const NCOST = [10, 10, 10, 10, 14, 14, 14, 14];

function heuristic(ax: number, ay: number, bx: number, by: number): number {
  const dx = ax > bx ? ax - bx : bx - ax;
  const dy = ay > by ? ay - by : by - ay;
  return 10 * (dx + dy) - 6 * (dx < dy ? dx : dy); // oktil masofa
}

// Qayta ishlatiladigan bufferlar: har chaqiruvda tozalamaslik uchun "muhr" (stamp) ishlatiladi.
let cap = 0;
let gArr: Int32Array = new Int32Array(0);
let parentArr: Int32Array = new Int32Array(0);
let stampArr: Int32Array = new Int32Array(0); // g/parent shu qidiruvga tegishlimi
let closedArr: Int32Array = new Int32Array(0); // closed === stamp => yopiq
let stamp = 0;

// Ikkilik uyum: (f, h, id) bo'yicha.
let hf: Int32Array = new Int32Array(1024);
let hh: Int32Array = new Int32Array(1024);
let hid: Int32Array = new Int32Array(1024);
let hn = 0;

function ensure(n: number): void {
  if (n > cap) {
    cap = n;
    gArr = new Int32Array(n);
    parentArr = new Int32Array(n);
    stampArr = new Int32Array(n);
    closedArr = new Int32Array(n);
    stamp = 0;
  }
  if (++stamp > 0x3fffffff) {
    stampArr.fill(0);
    closedArr.fill(0);
    stamp = 1;
  }
}

function less(i: number, j: number): boolean {
  if (hf[i] !== hf[j]) return hf[i] < hf[j];
  if (hh[i] !== hh[j]) return hh[i] < hh[j];
  return hid[i] < hid[j];
}

function swap(i: number, j: number): void {
  let t = hf[i];
  hf[i] = hf[j];
  hf[j] = t;
  t = hh[i];
  hh[i] = hh[j];
  hh[j] = t;
  t = hid[i];
  hid[i] = hid[j];
  hid[j] = t;
}

function push(f: number, h: number, id: number): void {
  if (hn === hf.length) {
    const grow = (a: Int32Array): Int32Array => {
      const b = new Int32Array(a.length * 2);
      b.set(a);
      return b;
    };
    hf = grow(hf);
    hh = grow(hh);
    hid = grow(hid);
  }
  hf[hn] = f;
  hh[hn] = h;
  hid[hn] = id;
  let i = hn++;
  while (i > 0) {
    const p = (i - 1) >> 1;
    if (!less(i, p)) break;
    swap(i, p);
    i = p;
  }
}

function pop(): number {
  const top = hid[0];
  hn--;
  if (hn > 0) {
    hf[0] = hf[hn];
    hh[0] = hh[hn];
    hid[0] = hid[hn];
    let i = 0;
    for (;;) {
      const l = i * 2 + 1;
      const r = l + 1;
      let m = i;
      if (l < hn && less(l, m)) m = l;
      if (r < hn && less(r, m)) m = r;
      if (m === i) break;
      swap(i, m);
      i = m;
    }
  }
  return top;
}

/** Oxirgi findPath maqsadga yetdimi (aks holda eng yaqin nuqtagacha yo'l qaytarilgan). */
export let lastPathReachedGoal = false;

export function findPath(
  map: GameMap,
  moveType: MoveType,
  sx: number,
  sy: number,
  gx: number,
  gy: number,
  maxNodes = 4000,
): number[] {
  lastPathReachedGoal = false;
  const w = map.w;
  if (moveType === 'air' || moveType === 'none') return [];
  if (!map.inBounds(sx, sy)) return [];
  gx = gx < 0 ? 0 : gx >= w ? w - 1 : gx;
  gy = gy < 0 ? 0 : gy >= map.h ? map.h - 1 : gy;
  const start = sy * w + sx;
  const goal = gy * w + gx;
  if (start === goal) {
    lastPathReachedGoal = true;
    return [];
  }

  ensure(w * map.h);
  const st = stamp;
  hn = 0;

  gArr[start] = 0;
  parentArr[start] = -1;
  stampArr[start] = st;
  const h0 = heuristic(sx, sy, gx, gy);
  push(h0, h0, start);

  let best = start;
  let bestH = h0;
  let expanded = 0;
  let found = false;

  while (hn > 0 && expanded < maxNodes) {
    const cur = pop();
    if (closedArr[cur] === st) continue;
    closedArr[cur] = st;
    expanded++;
    if (cur === goal) {
      found = true;
      break;
    }
    const cx = cur % w;
    const cy = (cur - cx) / w;
    const ch = heuristic(cx, cy, gx, gy);
    if (ch < bestH || (ch === bestH && cur < best)) {
      bestH = ch;
      best = cur;
    }
    const gc = gArr[cur];
    for (let k = 0; k < 8; k++) {
      const dx = NDX[k];
      const dy = NDY[k];
      const nx = cx + dx;
      const ny = cy + dy;
      if (!map.passable(moveType, nx, ny)) continue;
      // diagonalda burchak kesilmaydi
      if (k >= 4 && (!map.passable(moveType, cx + dx, cy) || !map.passable(moveType, cx, cy + dy))) continue;
      const ni = ny * w + nx;
      if (closedArr[ni] === st) continue;
      const ng = gc + NCOST[k];
      if (stampArr[ni] === st && ng >= gArr[ni]) continue;
      stampArr[ni] = st;
      gArr[ni] = ng;
      parentArr[ni] = cur;
      const nh = heuristic(nx, ny, gx, gy);
      push(ng + nh, nh, ni);
    }
  }

  lastPathReachedGoal = found;
  let end = found ? goal : best;
  if (end === start) return [];
  const path: number[] = [];
  while (end !== start && end !== -1) {
    path.push(end);
    end = parentArr[end];
  }
  path.reverse();
  return path;
}

/**
 * (tx,ty) atrofidagi shu harakat turi uchun o'tsa bo'ladigan eng yaqin tile (spiral, qat'iy tartib).
 * Topilmasa null.
 */
export function nearestPassable(map: GameMap, moveType: MoveType, tx: number, ty: number, maxR = 6): [number, number] | null {
  for (let r = 0; r <= maxR; r++) {
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if ((dx < 0 ? -dx : dx) !== r && (dy < 0 ? -dy : dy) !== r) continue;
        if (map.passable(moveType, tx + dx, ty + dy)) return [tx + dx, ty + dy];
      }
    }
  }
  return null;
}
