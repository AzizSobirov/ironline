// Umumiy ranglar, jamoa palitrasi va kichik yordamchi funksiyalar (shovqin, rang aralashtirish).

/** Jamoa asosiy ranglari: ko'k, qizil, yashil, sariq, binafsha, to'q sariq, pushti, havorang. */
export const TEAM_MAIN = [0x4aa3ff, 0xff5a4a, 0x5fd36a, 0xf2c84b, 0xb07cff, 0xff9436, 0xff6fbf, 0x3fd8e8];
/** To'q variantlar. */
export const TEAM_DARK = [0x24578a, 0x8a2a22, 0x2d7a36, 0x8a6d1c, 0x56388f, 0x8f4a12, 0x8c2f63, 0x1c707a];

/** Metall kul rang shkalasi (to'qdan ochga). */
export const M0 = 0x1f242b;
export const M1 = 0x333a44;
export const M2 = 0x4a535f;
export const M3 = 0x66707d;
export const M4 = 0x8b96a3;
export const HL = 0xc8d0da;
export const GLASS = 0x2f4b5e;
export const GLASS_HL = 0x7fb6d1;
export const HAZARD = 0xd6a93a;

export interface TeamPal {
  main: number;
  dark: number;
  light: number;
  deep: number;
}

/** Ikki rangni t (0..1) bo'yicha aralashtirish. */
export function mix(a: number, b: number, t: number): number {
  const ar = (a >> 16) & 255, ag = (a >> 8) & 255, ab = a & 255;
  const br = (b >> 16) & 255, bg = (b >> 8) & 255, bb = b & 255;
  const r = Math.round(ar + (br - ar) * t);
  const g = Math.round(ag + (bg - ag) * t);
  const bl = Math.round(ab + (bb - ab) * t);
  return (r << 16) | (g << 8) | bl;
}

const palCache: TeamPal[] = [];
export function teamPal(team: number): TeamPal {
  const n = TEAM_MAIN.length;
  const i = ((team % n) + n) % n;
  let p = palCache[i];
  if (!p) {
    const main = TEAM_MAIN[i];
    const dark = TEAM_DARK[i];
    p = { main, dark, light: mix(main, 0xffffff, 0.4), deep: mix(dark, 0x000000, 0.45) };
    palCache[i] = p;
  }
  return p;
}

/** Butun sonli koordinatalar uchun deterministik xesh -> [0, 1). */
export function hash2(x: number, y: number, s = 0): number {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(s | 0, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** Silliq qiymat shovqini (bilinear + smoothstep). */
export function vnoise(x: number, y: number, s = 0): number {
  const xi = Math.floor(x), yi = Math.floor(y);
  const fx = x - xi, fy = y - yi;
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
  const a = hash2(xi, yi, s), b = hash2(xi + 1, yi, s);
  const c = hash2(xi, yi + 1, s), d = hash2(xi + 1, yi + 1, s);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

/** Ikki oktavali shovqin, 0..1. */
export function fbm(x: number, y: number, s = 0): number {
  return (vnoise(x, y, s) * 0.65 + vnoise(x * 2.3, y * 2.3, s + 7) * 0.35);
}
