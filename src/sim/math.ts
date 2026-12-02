// Deterministik yordamchilar. Simulyatsiyada float ishlatilmaydi:
// koordinatlar "milli-tile" (1 tile = 1000) ko'rinishidagi butun sonlar.

export const TILE = 1000;

/** Butun songa bo'lish (0 tomonga yaxlitlash). Natija har doim butun. */
export function idiv(a: number, b: number): number {
  return Math.trunc(a / b);
}

/** Butun kvadrat ildiz (floor). Math.sqrt IEEE bo'yicha aniq, lekin tuzatish bilan xavfsiz. */
export function isqrt(n: number): number {
  if (n <= 0) return 0;
  let r = Math.floor(Math.sqrt(n));
  while (r * r > n) r--;
  while ((r + 1) * (r + 1) <= n) r++;
  return r;
}

export function dist(ax: number, ay: number, bx: number, by: number): number {
  const dx = ax - bx;
  const dy = ay - by;
  return isqrt(dx * dx + dy * dy);
}

/** Seed'li tasodifiy son generatori (mulberry32 ko'rinishi, faqat 32-bit butun amallar). */
export class Rng {
  private s: number;
  constructor(seed: number) {
    this.s = seed >>> 0;
  }
  /** [0, 2^32) */
  nextU32(): number {
    this.s = (this.s + 0x6d2b79f5) >>> 0;
    let t = this.s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (t ^ (t >>> 14)) >>> 0;
  }
  /** [0, n) */
  int(n: number): number {
    return this.nextU32() % n;
  }
  /** [lo, hi] */
  range(lo: number, hi: number): number {
    return lo + this.int(hi - lo + 1);
  }
}

/** FNV-1a (32-bit) — holat hash'i uchun. */
export class Hasher {
  h = 0x811c9dc5;
  add(n: number): void {
    // 32-bit qismlarga bo'lib qo'shamiz (manfiy sonlar ham bir xil ishlaydi)
    const lo = n | 0;
    const hi = Math.floor(n / 4294967296) | 0;
    this.h = Math.imul(this.h ^ (lo & 0xffff), 0x01000193);
    this.h = Math.imul(this.h ^ (lo >>> 16), 0x01000193);
    this.h = Math.imul(this.h ^ (hi & 0xffff), 0x01000193);
    this.h = Math.imul(this.h ^ (hi >>> 16), 0x01000193);
  }
  digest(): number {
    return this.h >>> 0;
  }
}
