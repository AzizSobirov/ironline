// Fazoviy hash-panjara: nishon izlash va itarish (separation) uchun O(n^2) o'rniga.
// Har tik qayta quriladi (counting sort). Katak ichidagi elementlar kiritish tartibida
// (ob'ektlar id tartibida kiritiladi) — natija deterministik.

export interface Positioned {
  x: number;
  y: number;
}

export class SpatialGrid {
  readonly cell: number;
  readonly cw: number;
  readonly ch: number;
  /** cellStart[c]..cellStart[c+1] — items ichidagi oraliq. */
  private cellStart: Int32Array;
  private items: Int32Array = new Int32Array(256);
  private cellOf: Int32Array = new Int32Array(256);
  private count = 0;

  /** worldW/worldH — milli-tile'da; cell — katak o'lchami (milli-tile). */
  constructor(worldW: number, worldH: number, cell = 4000) {
    this.cell = cell;
    this.cw = Math.max(1, Math.trunc((worldW + cell - 1) / cell));
    this.ch = Math.max(1, Math.trunc((worldH + cell - 1) / cell));
    this.cellStart = new Int32Array(this.cw * this.ch + 1);
  }

  private cellX(x: number): number {
    const c = Math.trunc(x / this.cell);
    return c < 0 ? 0 : c >= this.cw ? this.cw - 1 : c;
  }

  private cellY(y: number): number {
    const c = Math.trunc(y / this.cell);
    return c < 0 ? 0 : c >= this.ch ? this.ch - 1 : c;
  }

  /** list[i] ning indekslari saqlanadi. skip(i) true bo'lsa — kiritilmaydi. */
  build(list: readonly Positioned[], skip?: (i: number) => boolean): void {
    const n = list.length;
    if (this.items.length < n) {
      let m = this.items.length;
      while (m < n) m *= 2;
      this.items = new Int32Array(m);
      this.cellOf = new Int32Array(m);
    }
    const cs = this.cellStart;
    cs.fill(0);
    for (let i = 0; i < n; i++) {
      if (skip && skip(i)) {
        this.cellOf[i] = -1;
        continue;
      }
      const c = this.cellY(list[i].y) * this.cw + this.cellX(list[i].x);
      this.cellOf[i] = c;
      cs[c + 1]++;
    }
    for (let c = 0; c < cs.length - 1; c++) cs[c + 1] += cs[c];
    // joylashtirish: vaqtinchalik "yozish ko'rsatkichi" sifatida cellStart nusxasi
    const fill = cs.slice(0, cs.length - 1);
    let total = 0;
    for (let i = 0; i < n; i++) {
      const c = this.cellOf[i];
      if (c < 0) continue;
      this.items[fill[c]++] = i;
      total++;
    }
    this.count = total;
  }

  get size(): number {
    return this.count;
  }

  /**
   * (x,y) atrofidagi r radiusli kvadratga tegadigan kataklardagi barcha indekslar (out'ga).
   * Masofani chaqiruvchi o'zi tekshiradi. Qaytaradi: topilganlar soni.
   */
  query(x: number, y: number, r: number, out: number[]): number {
    out.length = 0;
    const x0 = this.cellX(x - r);
    const x1 = this.cellX(x + r);
    const y0 = this.cellY(y - r);
    const y1 = this.cellY(y + r);
    const cs = this.cellStart;
    const items = this.items;
    for (let cy = y0; cy <= y1; cy++) {
      const row = cy * this.cw;
      for (let cx = x0; cx <= x1; cx++) {
        const c = row + cx;
        const e = cs[c + 1];
        for (let k = cs[c]; k < e; k++) out.push(items[k]);
      }
    }
    return out.length;
  }
}
