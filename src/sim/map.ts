import { Rng } from './math';

export class GameMap {
  readonly w: number;
  readonly h: number;
  readonly blocked: Uint8Array;

  constructor(w: number, h: number) {
    this.w = w;
    this.h = h;
    this.blocked = new Uint8Array(w * h);
  }

  inBounds(x: number, y: number): boolean {
    return x >= 0 && y >= 0 && x < this.w && y < this.h;
  }

  isBlocked(x: number, y: number): boolean {
    return !this.inBounds(x, y) || this.blocked[y * this.w + x] === 1;
  }

  /** Ikkala nuqta bir-biriga yetib boradimi (8 yo'nalishli to'ldirish). */
  connected(ax: number, ay: number, bx: number, by: number): boolean {
    if (this.isBlocked(ax, ay) || this.isBlocked(bx, by)) return false;
    const seen = new Uint8Array(this.w * this.h);
    const stack: number[] = [ay * this.w + ax];
    seen[stack[0]] = 1;
    while (stack.length) {
      const cur = stack.pop()!;
      const cx = cur % this.w;
      const cy = (cur - cx) / this.w;
      if (cx === bx && cy === by) return true;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dy) continue;
          const nx = cx + dx;
          const ny = cy + dy;
          if (this.isBlocked(nx, ny)) continue;
          if (dx && dy && (this.isBlocked(cx + dx, cy) || this.isBlocked(cx, cy + dy))) continue;
          const ni = ny * this.w + nx;
          if (seen[ni]) continue;
          seen[ni] = 1;
          stack.push(ni);
        }
      }
    }
    return false;
  }

  /** Deterministik xarita: seed bir xil bo'lsa xarita ham bir xil. */
  static generate(seed: number, w = 64, h = 44): GameMap {
    for (let attempt = 0; attempt < 50; attempt++) {
      const rng = new Rng(seed + attempt * 977);
      const m = new GameMap(w, h);

      // chegara devori
      for (let x = 0; x < w; x++) {
        m.blocked[x] = 1;
        m.blocked[(h - 1) * w + x] = 1;
      }
      for (let y = 0; y < h; y++) {
        m.blocked[y * w] = 1;
        m.blocked[y * w + w - 1] = 1;
      }

      // tasodifiy qoyalar (bloblar), boshlang'ich maydonlar tozalab qoldiriladi
      const blobs = 34;
      for (let i = 0; i < blobs; i++) {
        const cx = rng.range(4, w - 5);
        const cy = rng.range(4, h - 5);
        const r = rng.range(1, 3);
        for (let y = cy - r; y <= cy + r; y++) {
          for (let x = cx - r; x <= cx + r; x++) {
            if (!m.inBounds(x, y)) continue;
            const dx = x - cx;
            const dy = y - cy;
            if (dx * dx + dy * dy <= r * r + 1) m.blocked[y * w + x] = 1;
          }
        }
      }

      // spawn maydonlari
      m.clearRect(1, h - 12, 12, h - 2);
      m.clearRect(w - 13, 1, w - 2, 11);

      if (m.connected(4, h - 6, w - 6, 5)) return m;
    }
    throw new Error('Xarita generatsiya qilinmadi');
  }

  private clearRect(x0: number, y0: number, x1: number, y1: number): void {
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) this.blocked[y * this.w + x] = 0;
  }
}
