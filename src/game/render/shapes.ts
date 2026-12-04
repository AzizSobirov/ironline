// Ob'ektlarning protsedura asosidagi vektor ko'rinishi. Har bir (defId, jamoa, qism) uchun
// GraphicsContext bir marta quriladi va barcha view'lar orasida bo'lishiladi (geometriya qayta
// hisoblanmaydi). Birliklar +x tomonga qaraydi; binolar markazga nisbatan chiziladi.
import { GraphicsContext, type Graphics } from 'pixi.js';
import { TILE_PX } from '../camera';
import { GLASS, GLASS_HL, HAZARD, HL, M0, M1, M2, M3, M4, mix, teamPal, type TeamPal } from './palette';

type Draw = (c: GraphicsContext, p: TeamPal, size: number) => void;

export interface Spec {
  body: Draw;
  /** Aylanadigan minora (fx/fy bo'yicha). */
  turret?: Draw;
  /** Minora markazining korpus o'qi bo'yicha siljishi (piksel). */
  turretOff?: number;
  /** Quruvchi krani uchi (minora koordinatalarida, +x bo'yicha masofa). */
  tipLen?: number;
  /** Stvol uchi (dulo) markazdan +x bo'yicha, piksel — otish chaqnashi shu yerda. Standart 9. */
  muzzleLen?: number;
  /** Doimiy aylanuvchi qism (rotor, parrak, radar). */
  rotor?: Draw;
  rotorX?: number;
  rotorY?: number;
  /** Radian / s. */
  rotorSpeed?: number;
  /** Miltillovchi chiroqlar (alpha animatsiyasi). */
  lights?: Draw;
  /** Titan oyoqlari — har kadr chiziladi. */
  legs?: boolean;
}

// ------------------------------------------------------------------ yordamchilar

function treads(c: GraphicsContext, x: number, y: number, w: number, h: number): void {
  c.roundRect(x, y, w, h, 1.5).fill(M0);
  for (let i = x + 2; i < x + w - 1; i += 3) c.rect(i, y + 0.6, 1, h - 1.2).fill({ color: M2, alpha: 0.8 });
}

function wheel(c: GraphicsContext, x: number, y: number, w = 4.5, h = 2.6): void {
  c.roundRect(x - w / 2, y - h / 2, w, h, 1).fill(M0);
  c.rect(x - w / 2 + 1, y - 0.4, w - 2, 0.8).fill({ color: M2, alpha: 0.7 });
}

function barrel(c: GraphicsContext, x: number, y: number, len: number, w: number): void {
  c.rect(x, y - w / 2, len, w).fill(M1);
  c.rect(x, y - w / 2, len, w * 0.35).fill({ color: M3, alpha: 0.9 });
  c.rect(x + len - 2, y - w / 2 - 0.4, 2, w + 0.8).fill(M0);
}

/** Yuqori-chapdan tushayotgan yorug'lik: ichki porloq chiziq. */
function bevel(c: GraphicsContext, x: number, y: number, w: number, h: number, r: number, col: number): void {
  c.roundRect(x, y, w, h, r).fill(col);
  c.roundRect(x + 1, y + 1, w - 2, h * 0.42, Math.max(0, r - 1)).fill({ color: 0xffffff, alpha: 0.13 });
  c.roundRect(x, y, w, h, r).stroke({ width: 1, color: 0x000000, alpha: 0.45 });
}

function foundation(c: GraphicsContext, h: number): void {
  c.roundRect(-h, -h, h * 2, h * 2, 4).fill(M1);
  c.roundRect(-h + 1.5, -h + 1.5, h * 2 - 3, h * 2 - 3, 3).stroke({ width: 1, color: M3, alpha: 0.6 });
  c.roundRect(-h, -h, h * 2, h * 2, 4).stroke({ width: 1, color: 0x000000, alpha: 0.6 });
}

function teamCorners(c: GraphicsContext, h: number, p: TeamPal, len = 7): void {
  const k = h - 2;
  for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
    c.moveTo(sx * k, sy * (k - len)).lineTo(sx * k, sy * k).lineTo(sx * (k - len), sy * k)
      .stroke({ width: 2.2, color: p.main, cap: 'square' });
  }
}

// ------------------------------------------------------------------ binolar

/** Shtab korpusi: burchaklari kesilgan kvadrat (r — yarim kenglik, ch — kesik). */
function hqHull(r: number, ch: number): number[] {
  return [-r + ch, -r, r - ch, -r, r, -r + ch, r, r - ch, r - ch, r, -r + ch, r, -r, r - ch, -r, -r + ch];
}

/** Shtab (3x3): metall qo'mondonlik binosi — jamoa rangidagi hoshiya, oyna qatorlari, vertolyot maydonchasi, radar. */
const hq: Spec = {
  muzzleLen: 19,
  body(c, p, s) {
    const h = s / 2 - 1;
    foundation(c, h);
    // burchak bunkerlari (korpusga yo'lak bilan ulangan)
    for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      c.moveTo(sx * 26, sy * 26).lineTo(sx * 36, sy * 36).stroke({ width: 6, color: M1 });
      c.roundRect(sx * 36 - 7, sy * 36 - 7, 14, 14, 3).fill(M1);
      c.roundRect(sx * 36 - 5.5, sy * 36 - 5.5, 11, 11, 2).fill(M3);
      c.roundRect(sx * 36 - 7, sy * 36 - 7, 14, 14, 3).stroke({ width: 1, color: 0x000000, alpha: 0.55 });
      c.circle(sx * 36, sy * 36, 2.2).fill(p.light);
    }
    // asosiy korpus: soya, metall, jamoa hoshiyasi
    c.poly(hqHull(35, 12).map((v) => v + 2)).fill({ color: 0x000000, alpha: 0.35 });
    c.poly(hqHull(35, 12)).fill(M2);
    c.poly(hqHull(33, 11)).fill(M3);
    c.poly(hqHull(30, 10)).fill(M2);
    c.poly(hqHull(33, 11)).stroke({ width: 2.5, color: p.main });
    c.poly(hqHull(35, 12)).stroke({ width: 1, color: 0x000000, alpha: 0.6 });
    c.rect(-24, -29, 30, 2).fill({ color: 0xffffff, alpha: 0.12 });
    // oyna qatorlari (to'rt tomonda)
    for (const [x, y, w, hh] of [[-14, -27, 28, 3], [-14, 24, 28, 3], [-27, -14, 3, 28], [24, -14, 3, 28]]) {
      c.rect(x, y, w, hh).fill(GLASS);
      c.rect(x, y, w > hh ? w : 1.2, w > hh ? 1.2 : hh).fill({ color: GLASS_HL, alpha: 0.7 });
    }
    // vertolyot maydonchasi (pastki chap)
    c.circle(-18, 18, 7.5).fill(M1);
    c.circle(-18, 18, 6.5).stroke({ width: 1, color: p.light, alpha: 0.8 });
    c.moveTo(-20.5, 15).lineTo(-20.5, 21).moveTo(-15.5, 15).lineTo(-15.5, 21).moveTo(-20.5, 18).lineTo(-15.5, 18)
      .stroke({ width: 1.3, color: p.light });
    // ventilyatsiya (yuqori chap)
    for (let i = 0; i < 4; i++) c.rect(-23, -21 + i * 3, 9, 1.6).fill({ color: M0, alpha: 0.85 });
    // aloqa bloki (pastki o'ng)
    bevel(c, 12, 12, 11, 11, 2, M1);
    c.circle(17.5, 17.5, 2).fill(p.light);
    // markaziy minora halqasi
    c.circle(0, 0, 16).fill(M0);
    c.circle(0, 0, 14).fill(M1);
    c.circle(0, 0, 16).stroke({ width: 1, color: p.main, alpha: 0.8 });
    // radar ustuni (yuqori o'ng bunker)
    c.circle(36, -36, 4).fill(M0);
  },
  turret(c, p) {
    c.regularPoly(0, 0, 11, 6, 0).fill(p.deep);
    c.regularPoly(0, 0, 9.5, 6, 0).fill(p.dark);
    c.circle(-2, -2, 4).fill({ color: 0xffffff, alpha: 0.18 });
    barrel(c, 6, -3, 13, 2.4);
    barrel(c, 6, 3, 13, 2.4);
    c.rect(4, -5, 5, 10).fill(M2);
    c.circle(-5, 0, 1.6).fill(p.light);
    c.regularPoly(0, 0, 11, 6, 0).stroke({ width: 1, color: 0x000000, alpha: 0.5 });
  },
  rotor(c) {
    // radar antennasi
    c.rect(-0.9, -6.5, 1.8, 13).fill(M4);
    c.rect(0.9, -1, 2.5, 2).fill(M3);
    c.circle(0, 0, 1.6).fill(HL);
  },
  rotorX: 36, rotorY: -36, rotorSpeed: 2,
  lights(c, p) {
    for (const [sx, sy] of [[-1, -1], [1, 1], [-1, 1]]) c.circle(sx * 36, sy * 36, 3.2).fill({ color: p.light, alpha: 0.35 });
    c.circle(-18, 18, 1.4).fill(0xfff2b0);
  },
};

const extractor: Spec = {
  body(c, p) {
    c.rect(-15, -15, 30, 30).fill({ color: 0x000000, alpha: 0 });
    for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) c.rect(sx * 11 - 2.5, sy * 11 - 2.5, 5, 5).fill(M2);
    c.circle(0, 0, 13.5).fill(M1);
    c.circle(0, 0, 11.5).stroke({ width: 3, color: p.main });
    c.circle(0, 0, 9.5).fill(M0);
    c.circle(0, 0, 7.5).stroke({ width: 1.5, color: 0x4ff0c4, alpha: 0.7 });
    c.circle(0, 0, 13.5).stroke({ width: 1, color: 0x000000, alpha: 0.6 });
    // quvur
    c.rect(9, -2, 6, 4).fill(M3);
  },
  rotor(c, p) {
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2;
      const ca = Math.cos(a), sa = Math.sin(a);
      const pa = Math.cos(a + 0.5), pb = Math.sin(a + 0.5);
      c.poly([ca * 2, sa * 2, ca * 8.5 + pa * 1, sa * 8.5 + pb * 1, ca * 8 - sa * 3, sa * 8 + ca * 3]).fill(M4);
    }
    c.circle(0, 0, 3).fill(p.light);
    c.circle(0, 0, 3).stroke({ width: 1, color: M0 });
  },
  rotorSpeed: 3.5,
};

/** Ekstraktor T2: kengroq korpus, ikki yon bak, ikki qavatli rotor va chiroqlar. */
const extractorT2: Spec = {
  body(c, p) {
    // asos plitasi + ogohlantiruvchi burchaklar
    c.roundRect(-15.5, -15.5, 31, 31, 3).fill(M0);
    c.roundRect(-14.5, -14.5, 29, 29, 2.5).fill(M1);
    for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      c.poly([sx * 15, sy * 15, sx * 9, sy * 15, sx * 15, sy * 9]).fill(HAZARD);
    }
    c.roundRect(-15.5, -15.5, 31, 31, 3).stroke({ width: 1, color: 0x000000, alpha: 0.6 });
    // yon baklar (jamoa rangi) va quvurlar
    for (const sx of [-1, 1]) {
      const x = sx < 0 ? -15 : 9.5;
      c.rect(sx < 0 ? -11 : 9, -1.5, 2, 3).fill(M3);
      c.roundRect(x, -11, 5.5, 22, 2.5).fill(p.dark);
      c.roundRect(x + 0.8, -10, 2, 20, 1).fill({ color: 0xffffff, alpha: 0.18 });
      c.rect(x, -4, 5.5, 1.4).fill({ color: M0, alpha: 0.7 });
      c.rect(x, 3, 5.5, 1.4).fill({ color: M0, alpha: 0.7 });
      c.roundRect(x, -11, 5.5, 22, 2.5).stroke({ width: 1, color: 0x000000, alpha: 0.5 });
    }
    // markaziy korpus: ikki qavatli halqa
    c.circle(0, 0, 11.5).fill(M2);
    c.circle(0, 0, 10.2).stroke({ width: 2.2, color: p.main });
    c.circle(0, 0, 7.8).stroke({ width: 1, color: p.light, alpha: 0.8 });
    c.circle(0, 0, 7.2).fill(M0);
    c.circle(0, 0, 5.8).stroke({ width: 1.6, color: 0x4ff0c4, alpha: 0.85 });
    c.circle(0, 0, 11.5).stroke({ width: 1, color: 0x000000, alpha: 0.6 });
  },
  rotor(c, p) {
    // ikki qavatli parrak: 3 katta + 3 kichik (orasida)
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      const big = i % 2 === 0;
      const L = big ? 9.5 : 6.5;
      const ca = Math.cos(a), sa = Math.sin(a);
      c.poly([ca * 2, sa * 2, ca * L + Math.cos(a + 0.5), sa * L + Math.sin(a + 0.5), ca * (L - 0.5) - sa * 2.6, sa * (L - 0.5) + ca * 2.6])
        .fill(big ? M4 : HL);
    }
    c.circle(0, 0, 3.2).fill(p.light);
    c.circle(0, 0, 3.2).stroke({ width: 1, color: M0 });
    c.circle(0, 0, 1.2).fill(0xffffff);
  },
  rotorSpeed: 5,
  lights(c) {
    for (const [x, y] of [[-12.2, -8], [12.2, -8], [-12.2, 8], [12.2, 8]]) c.circle(x, y, 1.2).fill(0x6ff7d2);
  },
};

const factoryLand: Spec = {
  body(c, p, s) {
    const h = s / 2 - 1;
    foundation(c, h);
    // asosiy sex
    bevel(c, -43, -43, 86, 64, 4, M2);
    for (let y = -33; y < 18; y += 7) c.rect(-40, y, 80, 3).fill({ color: M3, alpha: 0.55 });
    c.rect(-43, -43, 86, 9).fill(p.main);
    c.rect(-43, -34, 86, 2).fill(p.dark);
    // mo'rilar
    for (const x of [-30, -16]) {
      c.circle(x, -16, 6).fill(M1);
      c.circle(x, -16, 4).fill(M0);
    }
    // tom ventilyatori
    c.rect(10, -26, 24, 16).fill(M1);
    for (let x = 12; x < 33; x += 4) c.rect(x, -24, 2, 12).fill(M3);
    // yuk eshigi (pastki tomon)
    c.rect(-24, 16, 48, 28).fill(M0);
    for (let y = 20; y < 42; y += 4) c.rect(-21, y, 42, 1.5).fill({ color: M2, alpha: 0.9 });
    for (let i = 0; i < 4; i++) {
      c.poly([-28, 16 + i * 7, -24, 16 + i * 7, -24, 19.5 + i * 7, -28, 23 + i * 7]).fill(HAZARD);
      c.poly([28, 16 + i * 7, 24, 16 + i * 7, 24, 19.5 + i * 7, 28, 23 + i * 7]).fill(HAZARD);
    }
    c.rect(-24, 16, 48, 28).stroke({ width: 1, color: 0x000000, alpha: 0.6 });
    teamCorners(c, h, p);
  },
  lights(c) {
    c.circle(-18, 12, 2.2).fill(0xffd27a);
    c.circle(18, 12, 2.2).fill(0xffd27a);
    c.rect(-20, 14, 40, 2).fill({ color: 0xffd27a, alpha: 0.8 });
  },
};

const factoryAir: Spec = {
  body(c, p, s) {
    const h = s / 2 - 1;
    foundation(c, h);
    c.roundRect(-44, -44, 88, 88, 5).fill(0x3c434d);
    // qo'nish maydonchasi
    c.circle(5, 5, 33).fill(M1);
    c.circle(5, 5, 30).fill(0x454d58);
    c.circle(5, 5, 30).stroke({ width: 2.5, color: p.main });
    c.circle(5, 5, 22).stroke({ width: 1, color: HL, alpha: 0.35 });
    // markaz belgisi: uchburchaklar
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2;
      const ca = Math.cos(a), sa = Math.sin(a);
      c.poly([5 + ca * 6, 5 + sa * 6, 5 + ca * 16 - sa * 4, 5 + sa * 16 + ca * 4, 5 + ca * 16 + sa * 4, 5 + sa * 16 - ca * 4])
        .fill({ color: HL, alpha: 0.5 });
    }
    // boshqaruv minorasi (chap-yuqori)
    bevel(c, -44, -44, 22, 22, 3, p.dark);
    c.rect(-40, -40, 14, 14).fill(GLASS);
    c.rect(-40, -40, 14, 4).fill({ color: GLASS_HL, alpha: 0.6 });
    // yon angarlar
    c.rect(-44, -18, 8, 50).fill(M2);
    c.rect(-18, -44, 50, 8).fill(M2);
    c.rect(-44, -18, 8, 50).stroke({ width: 1, color: 0x000000, alpha: 0.5 });
    c.rect(-18, -44, 50, 8).stroke({ width: 1, color: 0x000000, alpha: 0.5 });
    c.rect(-43, -16, 3, 46).fill(p.main);
    c.rect(-16, -43, 46, 3).fill(p.main);
    teamCorners(c, h, p, 5);
  },
  lights(c) {
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      c.circle(5 + Math.cos(a) * 36, 5 + Math.sin(a) * 36, 1.8).fill(0x9ff0ff);
    }
  },
  rotor(c) {
    c.ellipse(0, 0, 6, 2).fill(M4);
    c.rect(-0.7, -0.7, 6, 1.4).fill(HL);
  },
  rotorX: -33, rotorY: -33, rotorSpeed: 1.6,
};

const lab: Spec = {
  body(c, p, s) {
    const h = s / 2 - 1;
    foundation(c, h);
    c.regularPoly(0, 0, 28, 6, Math.PI / 6).fill(p.deep);
    c.regularPoly(0, 0, 25, 6, Math.PI / 6).fill(p.dark);
    c.regularPoly(0, 0, 21, 6, Math.PI / 6).fill(M2);
    c.regularPoly(0, 0, 25, 6, Math.PI / 6).stroke({ width: 1, color: 0x000000, alpha: 0.5 });
    // sovutish baklari
    for (const [x, y] of [[-23, -23], [23, -23], [23, 23], [-23, 23]]) {
      c.circle(x, y, 5.5).fill(M1);
      c.circle(x, y, 4).fill(p.main);
      c.circle(x - 1, y - 1, 1.6).fill({ color: 0xffffff, alpha: 0.35 });
    }
    // shisha gumbaz
    c.circle(0, 0, 14).fill(M0);
    c.circle(0, 0, 12.5).fill(0x24606b);
    c.circle(-3.5, -3.5, 6).fill({ color: 0xbff6ff, alpha: 0.18 });
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      c.moveTo(0, 0).lineTo(Math.cos(a) * 12.5, Math.sin(a) * 12.5).stroke({ width: 0.8, color: M0, alpha: 0.6 });
    }
  },
  lights(c) {
    c.circle(0, 0, 9).fill({ color: 0x7ff3ff, alpha: 0.25 });
    c.circle(0, 0, 4.5).fill({ color: 0xc8fbff, alpha: 0.9 });
  },
};

const repairBay: Spec = {
  body(c, p, s) {
    const h = s / 2 - 1;
    foundation(c, h);
    // ta'mirlash maydonchasi
    c.roundRect(-h + 3, -h + 3, (h - 3) * 2, (h - 3) * 2, 3).fill(M1);
    c.roundRect(-h + 5, -h + 5, (h - 5) * 2, (h - 5) * 2, 2).fill(M2);
    // chetdagi ogohlantirish chiziqlari
    for (let i = -h + 7; i < h - 7; i += 6) {
      c.rect(i, -h + 5, 3, 2).fill(HAZARD);
      c.rect(i, h - 7, 3, 2).fill(HAZARD);
    }
    // jamoa rangidagi burchak ustunlari
    for (const [x, y] of [[-h + 6, -h + 6], [h - 6, -h + 6], [h - 6, h - 6], [-h + 6, h - 6]]) {
      c.circle(x, y, 3.5).fill(p.dark);
      c.circle(x, y, 2.2).fill(p.main);
    }
    // markaziy xoch belgisi
    c.circle(0, 0, 11).fill(M0);
    c.rect(-7, -2.5, 14, 5).fill(0x3fbf6a);
    c.rect(-2.5, -7, 5, 14).fill(0x3fbf6a);
  },
  lights(c) {
    c.circle(0, 0, 12).fill({ color: 0x6dff9a, alpha: 0.18 });
    c.rect(-6, -1.5, 12, 3).fill({ color: 0xc8ffd8, alpha: 0.9 });
    c.rect(-1.5, -6, 3, 12).fill({ color: 0xc8ffd8, alpha: 0.9 });
  },
};

const turret: Spec = {
  muzzleLen: 16,
  body(c, p) {
    c.regularPoly(0, 0, 15, 8, Math.PI / 8).fill(M1);
    c.regularPoly(0, 0, 12.5, 8, Math.PI / 8).fill(M2);
    c.regularPoly(-1, -1, 10, 8, Math.PI / 8).fill({ color: 0xffffff, alpha: 0.08 });
    c.circle(0, 0, 10).stroke({ width: 2, color: p.main });
    c.regularPoly(0, 0, 15, 8, Math.PI / 8).stroke({ width: 1, color: 0x000000, alpha: 0.6 });
  },
  turret(c, p) {
    barrel(c, 3, 0, 13, 3.2);
    c.roundRect(-6, -5.5, 11, 11, 3).fill(p.deep);
    c.roundRect(-5.5, -5, 10, 10, 3).fill(p.dark);
    c.circle(-1, -1, 3).fill({ color: 0xffffff, alpha: 0.2 });
    c.rect(-6, -1, 3, 2).fill(p.light);
  },
};

const aaTurret: Spec = {
  muzzleLen: 14,
  body(c, p) {
    c.roundRect(-14.5, -14.5, 29, 29, 4).fill(M1);
    c.roundRect(-12, -12, 24, 24, 3).fill(M2);
    teamCorners(c, 15, p, 5);
    c.roundRect(-14.5, -14.5, 29, 29, 4).stroke({ width: 1, color: 0x000000, alpha: 0.6 });
  },
  turret(c, p) {
    barrel(c, 2, -3.8, 12, 2.2);
    barrel(c, 2, 3.8, 12, 2.2);
    c.roundRect(-6, -7, 10, 14, 2).fill(p.dark);
    c.rect(-6, -7, 10, 3).fill({ color: 0xffffff, alpha: 0.15 });
    c.circle(-2, 0, 2.6).fill(M0);
    c.circle(-2, 0, 1.4).fill(0xff8f6a);
    c.roundRect(-6, -7, 10, 14, 2).stroke({ width: 1, color: 0x000000, alpha: 0.5 });
  },
};

/** Og'ir turret: zirhli plitalar, ikki uzun stvol, dulo tormozlari. */
const turretT2: Spec = {
  muzzleLen: 17,
  body(c, p) {
    // kvadrat zirh asos + ogohlantiruvchi burchaklar
    c.roundRect(-15.5, -15.5, 31, 31, 3).fill(M0);
    c.roundRect(-14.5, -14.5, 29, 29, 2.5).fill(M1);
    for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      c.poly([sx * 15, sy * 15, sx * 10, sy * 15, sx * 15, sy * 10]).fill(HAZARD);
    }
    // yon zirh plitalari (boltlar bilan)
    for (const [x, y, w, h] of [[-13.5, -6, 3, 12], [10.5, -6, 3, 12], [-6, -13.5, 12, 3], [-6, 10.5, 12, 3]]) {
      bevel(c, x, y, w, h, 0.8, M3);
    }
    c.regularPoly(0, 0, 12.5, 8, Math.PI / 8).fill(M2);
    c.regularPoly(-1, -1, 10, 8, Math.PI / 8).fill({ color: 0xffffff, alpha: 0.08 });
    c.circle(0, 0, 10.5).stroke({ width: 2.4, color: p.main });
    c.circle(0, 0, 8.4).stroke({ width: 1, color: p.light, alpha: 0.6 });
    c.regularPoly(0, 0, 12.5, 8, Math.PI / 8).stroke({ width: 1, color: 0x000000, alpha: 0.6 });
    c.roundRect(-15.5, -15.5, 31, 31, 3).stroke({ width: 1, color: 0x000000, alpha: 0.6 });
  },
  turret(c, p) {
    for (const y of [-2.6, 2.6]) {
      barrel(c, 4, y, 13.5, 2.8);
      c.rect(15.5, y - 2, 2.4, 4).fill(M0); // dulo tormozi
      c.rect(16, y - 1.4, 1.2, 2.8).fill(M3);
    }
    // katta zirhli minora + yon plitalar
    c.poly([7, -5.5, 7, 5.5, 4, 8, -6, 8, -8, 5.5, -8, -5.5, -6, -8, 4, -8]).fill(p.deep);
    c.poly([6, -4.8, 6, 4.8, 3.4, 7, -5.4, 7, -7, 4.8, -7, -4.8, -5.4, -7, 3.4, -7]).fill(p.dark);
    c.rect(-5, -7.6, 9, 1.8).fill(M2);
    c.rect(-5, 5.8, 9, 1.8).fill(M2);
    c.circle(-2, -2, 2.6).fill({ color: 0xffffff, alpha: 0.18 });
    c.rect(-8, -1.2, 3, 2.4).fill(p.light);
    c.poly([7, -5.5, 7, 5.5, 4, 8, -6, 8, -8, 5.5, -8, -5.5, -6, -8, 4, -8]).stroke({ width: 1, color: 0x000000, alpha: 0.5 });
  },
};

/** Og'ir zenit: to'rt stvol + raketa bloklari, burchakda aylanuvchi radar. */
const aaTurretT2: Spec = {
  muzzleLen: 14,
  body(c, p) {
    c.roundRect(-15.5, -15.5, 31, 31, 3).fill(M0);
    c.roundRect(-14.5, -14.5, 29, 29, 2.5).fill(M1);
    c.roundRect(-12, -12, 24, 24, 3).fill(M2);
    for (const [sx, sy] of [[1, -1], [1, 1], [-1, -1]]) {
      c.poly([sx * 15, sy * 15, sx * 10, sy * 15, sx * 15, sy * 10]).fill(HAZARD);
    }
    teamCorners(c, 15, p, 5);
    c.circle(0, 0, 9.5).stroke({ width: 1.6, color: p.main, alpha: 0.9 });
    // radar ustuni (chap-past)
    c.circle(-9, 9, 3.8).fill(M0);
    c.circle(-9, 9, 2.8).fill(M3);
    c.roundRect(-15.5, -15.5, 31, 31, 3).stroke({ width: 1, color: 0x000000, alpha: 0.6 });
  },
  turret(c, p) {
    for (const y of [-5.6, -2.4, 2.4, 5.6]) barrel(c, 2, y, 12.5, 1.8);
    // yon raketa bloklari
    for (const y of [-10, 6.2]) {
      c.roundRect(-5, y, 9, 3.8, 1).fill(p.dark);
      c.rect(-5, y, 9, 1).fill({ color: 0xffffff, alpha: 0.18 });
      for (const x of [-2.5, 0.5, 3.5]) c.circle(x, y + 1.9, 0.9).fill(0xe8e8e8);
      c.roundRect(-5, y, 9, 3.8, 1).stroke({ width: 0.8, color: 0x000000, alpha: 0.5 });
    }
    c.roundRect(-6.5, -6.5, 11, 13, 2).fill(p.deep);
    c.roundRect(-6, -6, 10, 12, 2).fill(p.dark);
    c.rect(-6, -6, 10, 2.6).fill({ color: 0xffffff, alpha: 0.15 });
    c.circle(-2, 0, 2.6).fill(M0);
    c.circle(-2, 0, 1.4).fill(0xff8f6a);
    c.roundRect(-6.5, -6.5, 11, 13, 2).stroke({ width: 1, color: 0x000000, alpha: 0.5 });
  },
  rotor(c, p) {
    // radar likopchasi
    c.ellipse(0, 0, 1.6, 4.6).fill(M4);
    c.ellipse(0.5, 0, 0.8, 3.6).fill(HL);
    c.rect(0, -0.5, 3.2, 1).fill(M1);
    c.circle(3.4, 0, 0.9).fill(p.light);
  },
  rotorX: -9, rotorY: 9, rotorSpeed: 3,
};

/** Kredit belgisi: oltin tanga, ichida "C" va chiziq. */
function coin(c: GraphicsContext, x: number, y: number, r: number): void {
  c.circle(x, y, r + 1.2).fill(M0);
  c.circle(x, y, r).fill(0xe0b040);
  c.circle(x, y, r * 0.78).stroke({ width: Math.max(1, r * 0.12), color: 0xa87a1c });
  c.moveTo(x + Math.cos(Math.PI * 0.25) * r * 0.45, y + Math.sin(Math.PI * 0.25) * r * 0.45)
    .arc(x, y, r * 0.45, Math.PI * 0.25, Math.PI * 1.75).stroke({ width: Math.max(1.2, r * 0.16), color: 0x7a5410, cap: 'round' });
  c.moveTo(x, y - r * 0.62).lineTo(x, y + r * 0.62).stroke({ width: Math.max(0.8, r * 0.09), color: 0x7a5410 });
  c.circle(x - r * 0.35, y - r * 0.35, r * 0.3).fill({ color: 0xffffff, alpha: 0.3 });
}

/** Kredit zavodi (2x2): sodda sex, markazda katta oltin tanga, ikki mo'ri. */
const mint: Spec = {
  body(c, p, s) {
    const h = s / 2 - 1;
    foundation(c, h);
    bevel(c, -24, -22, 48, 44, 4, M2);
    c.rect(-24, -22, 48, 6).fill(p.main);
    c.circle(0, 2, 14).fill(M0);
    for (const x of [-17, 17]) {
      c.circle(x, 15, 3.6).fill(M1);
      c.circle(x, 15, 2.2).fill(M0);
    }
    teamCorners(c, h, p);
  },
  rotor(c) {
    coin(c, 0, 0, 11);
  },
  rotorX: 0, rotorY: 2, rotorSpeed: 0,
  lights(c) {
    c.circle(0, 2, 16).fill({ color: GOLD_HL, alpha: 0.12 });
  },
};

/** Kredit zavodi T2: mint bilan bir xil, oltin hoshiya va ikki yon silos. */
const mintT2: Spec = {
  body(c, p, s) {
    const h = s / 2 - 1;
    foundation(c, h);
    bevel(c, -22, -22, 44, 44, 4, M2);
    c.roundRect(-22, -22, 44, 44, 4).stroke({ width: 1.6, color: GOLD, alpha: 0.9 });
    c.rect(-22, -22, 44, 6).fill(p.main);
    c.circle(0, 2, 14).fill(M0);
    c.circle(0, 2, 14).stroke({ width: 1.4, color: GOLD, alpha: 0.7 });
    for (const x of [-29, 22]) {
      c.roundRect(x, -12, 7, 26, 3).fill(p.dark);
      c.rect(x, -12, 7, 3).fill(GOLD);
      c.roundRect(x, -12, 7, 26, 3).stroke({ width: 1, color: 0x000000, alpha: 0.5 });
    }
    teamCorners(c, h, p);
  },
  rotor(c) {
    coin(c, 0, 0, 11.5);
  },
  rotorX: 0, rotorY: 2, rotorSpeed: 0,
  lights(c) {
    c.circle(0, 2, 17).fill({ color: GOLD_HL, alpha: 0.16 });
  },
};

// ------------------------------------------------------------------ T3 / shtab yangilanishlari
// Daraja tili: T1 — oddiy; T2 — HAZARD burchak uchburchaklari va zirh plitalari;
// T3 — oltin qo'sh-shevron burchaklar, oltin hoshiya va eng og'ir detallar.

const GOLD = 0xe0b040;
const GOLD_DK = 0xa87a1c;
const GOLD_HL = 0xffd27a;

/** T3 burchaklari: tashqi oltin uchburchak + ichki ikkinchi shevron (kvadrat asos, yarim o'lcham h). */
function goldCorners(c: GraphicsContext, h: number, len = 6): void {
  for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
    c.poly([sx * h, sy * h, sx * (h - len), sy * h, sx * h, sy * (h - len)]).fill(GOLD);
    c.poly([sx * h, sy * h, sx * (h - len), sy * h, sx * h, sy * (h - len)]).stroke({ width: 0.6, color: GOLD_DK });
    const k = h - len - 1.6;
    c.moveTo(sx * h, sy * (k - 2)).lineTo(sx * k, sy * k).lineTo(sx * (k - 2), sy * h)
      .stroke({ width: 1.2, color: GOLD, alpha: 0.9 });
  }
}

/** Kichik 1x1 binolar uchun T3 asos plitasi (qalin zirh, oltin hoshiya). */
function t3Plate(c: GraphicsContext): void {
  c.roundRect(-15.8, -15.8, 31.6, 31.6, 3).fill(M0);
  c.roundRect(-14.6, -14.6, 29.2, 29.2, 2.5).fill(M1);
  c.roundRect(-13.4, -13.4, 26.8, 26.8, 2).stroke({ width: 1, color: GOLD, alpha: 0.75 });
  goldCorners(c, 15.2, 5.5);
}

/** Bolt qatori (zirh plitalari uchun). */
function bolts(c: GraphicsContext, pts: number[][], r = 0.7): void {
  for (const [x, y] of pts) c.circle(x, y, r).fill(M4);
}

/** Ekstraktor T3: to'rt bak, uch qavatli halqa, oltin markaz. */
const extractorT3: Spec = {
  body(c, p) {
    t3Plate(c);
    // to'rt yon bak (jamoa rangi)
    for (const [x, y, w, h] of [[-14.5, -8, 4.6, 16], [9.9, -8, 4.6, 16], [-8, -14.5, 16, 4.6], [-8, 9.9, 16, 4.6]]) {
      c.roundRect(x, y, w, h, 2).fill(p.dark);
      c.roundRect(x + 0.7, y + 0.7, w > h ? w - 1.4 : 1.6, w > h ? 1.4 : h - 1.4, 0.8).fill({ color: 0xffffff, alpha: 0.18 });
      c.roundRect(x, y, w, h, 2).stroke({ width: 0.9, color: 0x000000, alpha: 0.5 });
    }
    // uch qavatli halqa
    c.circle(0, 0, 11).fill(M2);
    c.circle(0, 0, 10).stroke({ width: 2, color: p.main });
    c.circle(0, 0, 8).stroke({ width: 1.2, color: GOLD });
    c.circle(0, 0, 7).fill(M0);
    c.circle(0, 0, 5.8).stroke({ width: 1.6, color: 0x4ff0c4, alpha: 0.9 });
    c.circle(0, 0, 3.8).stroke({ width: 0.8, color: 0x4ff0c4, alpha: 0.6 });
    c.circle(0, 0, 11).stroke({ width: 1, color: 0x000000, alpha: 0.6 });
  },
  rotor(c, p) {
    // uch qavatli parrak: 4 katta + 4 o'rta, oltin uchlar
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const big = i % 2 === 0;
      const L = big ? 9.2 : 6.8;
      const ca = Math.cos(a), sa = Math.sin(a);
      c.poly([ca * 2, sa * 2, ca * L + Math.cos(a + 0.45), sa * L + Math.sin(a + 0.45), ca * (L - 0.5) - sa * 2.2, sa * (L - 0.5) + ca * 2.2])
        .fill(big ? M4 : HL);
      if (big) c.circle(ca * (L - 1), sa * (L - 1), 0.9).fill(GOLD);
    }
    c.circle(0, 0, 3.4).fill(GOLD);
    c.circle(0, 0, 3.4).stroke({ width: 1, color: M0 });
    c.circle(0, 0, 1.5).fill(p.light);
  },
  rotorSpeed: 6.5,
  lights(c) {
    for (const [x, y] of [[-12.2, 0], [12.2, 0], [0, -12.2], [0, 12.2]]) c.circle(x, y, 1.3).fill(0x6ff7d2);
    for (const [x, y] of [[-11, -11], [11, -11], [11, 11], [-11, 11]]) c.circle(x, y, 0.9).fill(GOLD_HL);
  },
};

/** Qal'a turreti: qal'a plitalari, uch uzun stvol, oltin hoshiya. */
const turretT3: Spec = {
  muzzleLen: 19,
  body(c, p) {
    t3Plate(c);
    // qal'a tishlari (4 tomonda)
    for (const [x, y, w, h] of [[-14, -7, 3.6, 14], [10.4, -7, 3.6, 14], [-7, -14, 14, 3.6], [-7, 10.4, 14, 3.6]]) {
      bevel(c, x, y, w, h, 0.8, M3);
      if (w < h) { c.rect(x, y + 4.4, w, 1).fill(M0); c.rect(x, y + 8.6, w, 1).fill(M0); }
      else { c.rect(x + 4.4, y, 1, h).fill(M0); c.rect(x + 8.6, y, 1, h).fill(M0); }
    }
    c.regularPoly(0, 0, 12, 8, Math.PI / 8).fill(M2);
    c.regularPoly(-1, -1, 9.5, 8, Math.PI / 8).fill({ color: 0xffffff, alpha: 0.08 });
    c.circle(0, 0, 10.4).stroke({ width: 2.4, color: p.main });
    c.circle(0, 0, 8.2).stroke({ width: 1, color: GOLD, alpha: 0.85 });
    c.regularPoly(0, 0, 12, 8, Math.PI / 8).stroke({ width: 1, color: 0x000000, alpha: 0.6 });
  },
  turret(c, p) {
    // uch stvol: markaziysi eng uzun va yo'g'on
    for (const [y, len, w] of [[-4, 13, 2.4], [4, 13, 2.4], [0, 17, 3.4]] as const) {
      barrel(c, 4, y, len, w);
      const tip = 4 + len;
      c.rect(tip - 1, y - w / 2 - 1, 2.6, w + 2).fill(M0); // dulo tormozi
      c.rect(tip - 0.5, y - w / 2 - 0.4, 1.4, w + 0.8).fill(GOLD);
    }
    // qal'a minorasi: qalin oltiburchak + yon zirh
    const P = [8, -6.5, 8, 6.5, 5, 9.5, -7, 9.5, -9.5, 6.5, -9.5, -6.5, -7, -9.5, 5, -9.5];
    c.poly(P).fill(p.deep);
    c.poly([7, -5.6, 7, 5.6, 4.4, 8.4, -6.4, 8.4, -8.4, 5.6, -8.4, -5.6, -6.4, -8.4, 4.4, -8.4]).fill(p.dark);
    c.rect(-6, -9.2, 10, 2).fill(M2);
    c.rect(-6, 7.2, 10, 2).fill(M2);
    c.rect(-6, -9.2, 10, 0.7).fill(GOLD);
    c.rect(-6, 8.5, 10, 0.7).fill(GOLD);
    bolts(c, [[-4.5, -8.2], [2.5, -8.2], [-4.5, 8.2], [2.5, 8.2]], 0.5);
    c.circle(-2.5, -2.5, 2.8).fill({ color: 0xffffff, alpha: 0.18 });
    c.rect(-9.5, -1.4, 3, 2.8).fill(p.light);
    c.poly(P).stroke({ width: 1, color: 0x000000, alpha: 0.55 });
  },
};

/** Zenit qalqoni: oltita stvol, ikki raketa batareyasi, katta radar. */
const aaTurretT3: Spec = {
  muzzleLen: 15,
  body(c, p) {
    t3Plate(c);
    c.roundRect(-12, -12, 24, 24, 3).fill(M2);
    teamCorners(c, 15, p, 4);
    c.circle(0, 0, 9.8).stroke({ width: 1.8, color: p.main, alpha: 0.9 });
    c.circle(0, 0, 8).stroke({ width: 0.8, color: GOLD, alpha: 0.8 });
    // katta radar ustuni (chap-past)
    c.circle(-8.5, 8.5, 5).fill(M0);
    c.circle(-8.5, 8.5, 3.8).fill(M3);
    c.circle(-8.5, 8.5, 5).stroke({ width: 0.9, color: GOLD, alpha: 0.85 });
  },
  turret(c, p) {
    for (const y of [-4.8, -1.6, 1.6, 4.8]) barrel(c, 2, y, 13, 1.6);
    // ikki katta raketa batareyasi (2x3 raketa)
    for (const y of [-11.5, 6.5]) {
      c.roundRect(-6, y, 11, 5, 1).fill(p.dark);
      c.rect(-6, y, 11, 1).fill({ color: 0xffffff, alpha: 0.18 });
      for (const x of [-3.5, -0.5, 2.5]) {
        c.circle(x, y + 1.6, 0.85).fill(0xe8e8e8);
        c.circle(x, y + 3.5, 0.85).fill(0xe8e8e8);
      }
      c.rect(4.2, y + 0.6, 0.8, 3.8).fill(GOLD);
      c.roundRect(-6, y, 11, 5, 1).stroke({ width: 0.8, color: 0x000000, alpha: 0.5 });
    }
    c.roundRect(-7, -6.5, 12, 13, 2).fill(p.deep);
    c.roundRect(-6.5, -6, 11, 12, 2).fill(p.dark);
    c.rect(-6.5, -6, 11, 2.6).fill({ color: 0xffffff, alpha: 0.15 });
    c.circle(-2, 0, 2.8).fill(M0);
    c.circle(-2, 0, 1.5).fill(0xff8f6a);
    c.circle(-2, 0, 2.8).stroke({ width: 0.7, color: GOLD });
    c.roundRect(-7, -6.5, 12, 13, 2).stroke({ width: 1, color: 0x000000, alpha: 0.5 });
  },
  rotor(c, p) {
    // katta radar: ikki tomonlama likopcha
    c.ellipse(0, 0, 2, 6.4).fill(M4);
    c.ellipse(0.6, 0, 1, 5.2).fill(HL);
    c.rect(-3.6, -0.6, 3.6, 1.2).fill(M1);
    c.ellipse(-3.8, 0, 0.9, 2.6).fill(M3);
    c.rect(0, -0.5, 4, 1).fill(M1);
    c.circle(4.2, 0, 1).fill(p.light);
    c.circle(0, 0, 0.9).fill(GOLD);
  },
  rotorX: -8.5, rotorY: 8.5, rotorSpeed: 3.6,
  lights(c) {
    for (const [x, y] of [[13, -13], [-13, -13], [13, 13]]) c.circle(x, y, 1).fill(0xff8f6a);
  },
};

/** Kredit zavodi T3: oltin ramka va burchaklar, to'rt silos, katta tanga. */
const mintT3: Spec = {
  body(c, p, s) {
    const h = s / 2 - 1;
    foundation(c, h);
    goldCorners(c, h, 8);
    bevel(c, -22, -22, 44, 44, 4, M2);
    c.roundRect(-22, -22, 44, 44, 4).stroke({ width: 2, color: GOLD });
    c.rect(-22, -22, 44, 6).fill(p.main);
    c.rect(-22, -16, 44, 1.5).fill(GOLD);
    c.circle(0, 2, 15).fill(M0);
    c.circle(0, 2, 15).stroke({ width: 2, color: GOLD });
    for (const [x, y] of [[-29, -16], [22, -16], [-29, 4], [22, 4]]) {
      c.roundRect(x, y, 7, 13, 3).fill(p.dark);
      c.rect(x, y, 7, 2.6).fill(GOLD);
      c.roundRect(x, y, 7, 13, 3).stroke({ width: 1, color: 0x000000, alpha: 0.5 });
    }
    teamCorners(c, h, p, 5);
  },
  rotor(c) {
    coin(c, 0, 0, 12);
  },
  rotorX: 0, rotorY: 2, rotorSpeed: 0,
  lights(c) {
    c.circle(0, 2, 18).fill({ color: GOLD_HL, alpha: 0.2 });
  },
};

/** Shtab T2: asos shtab + burchak zirh bastionlari, yon zirh plitalari, kattaroq minora. */
const hqT2: Spec = {
  muzzleLen: 23,
  body(c, p, s) {
    const h = s / 2 - 1;
    hq.body(c, p, s);
    // yon zirh plitalari (4 tomon o'rtasida)
    for (const [x, y, w, hh] of [[-7, -h + 1, 14, 6], [-7, h - 7, 14, 6], [-h + 1, -7, 6, 14], [h - 7, -7, 6, 14]]) {
      bevel(c, x, y, w, hh, 1, M3);
      c.rect(x + (w > hh ? 2 : 1.5), y + (w > hh ? 1.5 : 2), w > hh ? w - 4 : 3, w > hh ? 3 : hh - 4).fill({ color: p.dark, alpha: 0.9 });
    }
    // burchak bastionlari (ustunlar ustida olti burchakli zirh)
    for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const x = sx * 36, y = sy * 36;
      c.regularPoly(x, y, 10.5, 6, Math.PI / 6).fill(M0);
      c.regularPoly(x, y, 9.2, 6, Math.PI / 6).fill(M2);
      c.regularPoly(x - 1, y - 1, 6.5, 6, Math.PI / 6).fill({ color: 0xffffff, alpha: 0.12 });
      c.circle(x, y, 4.2).fill(M1);
      c.circle(x, y, 2.6).fill(p.light);
      c.regularPoly(x, y, 10.5, 6, Math.PI / 6).stroke({ width: 1, color: 0x000000, alpha: 0.6 });
      c.poly([sx * h, sy * h, sx * (h - 9), sy * h, sx * h, sy * (h - 9)]).fill(HAZARD);
    }
    c.circle(0, 0, 17).stroke({ width: 1.6, color: HAZARD, alpha: 0.8 });
  },
  turret(c, p) {
    c.circle(0, 0, 12).fill(p.deep);
    c.circle(0, 0, 10.5).fill(p.dark);
    c.circle(-2.5, -2.5, 5).fill({ color: 0xffffff, alpha: 0.18 });
    for (const y of [-3.6, 3.6]) {
      barrel(c, 7, y, 16, 3);
      c.rect(21, y - 2.2, 2.6, 4.4).fill(M0);
      c.rect(21.6, y - 1.5, 1.4, 3).fill(M3);
    }
    c.rect(5, -6.5, 6, 13).fill(M2);
    c.rect(-11, -2, 3, 4).fill(p.light);
    c.circle(0, 0, 12).stroke({ width: 1, color: 0x000000, alpha: 0.5 });
  },
  rotor: hq.rotor,
  rotorX: hq.rotorX, rotorY: hq.rotorY, rotorSpeed: 2.4,
  lights(c) {
    for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) c.circle(sx * 36, sy * 36, 1.4).fill(0xfff2b0);
  },
};

/** Qo'mondonlik qal'asi: devor halqasi, burchak minoralari, oltin hoshiya, egizak og'ir to'p. */
const hqT3: Spec = {
  muzzleLen: 28,
  body(c, p, s) {
    const h = s / 2 - 1;
    hq.body(c, p, s);
    // qal'a devori (perimetr bo'ylab, tishli)
    const w = 5;
    const k = h - 1;
    for (const [x, y, ww, hh] of [[-k, -k, k * 2, w], [-k, k - w, k * 2, w], [-k, -k, w, k * 2], [k - w, -k, w, k * 2]]) {
      c.rect(x, y, ww, hh).fill(M2);
    }
    for (let i = -k + 14; i < k - 14; i += 6) {
      for (const [x, y, ww, hh] of [[i, -k, 3, w], [i, k - w, 3, w], [-k, i, w, 3], [k - w, i, w, 3]]) {
        c.rect(x, y, ww, hh).fill(M3);
      }
    }
    c.rect(-k, -k, k * 2, k * 2).stroke({ width: 1, color: 0x000000, alpha: 0.6 });
    c.rect(-k + w, -k + w, (k - w) * 2, (k - w) * 2).stroke({ width: 1, color: GOLD, alpha: 0.8 });
    // darvozalar (4 tomonda, jamoa rangi)
    for (const [x, y, ww, hh] of [[-6, -k, 12, w], [-6, k - w, 12, w], [-k, -6, w, 12], [k - w, -6, w, 12]]) {
      c.rect(x, y, ww, hh).fill(p.dark);
      c.rect(x, y, ww, hh).stroke({ width: 0.8, color: GOLD });
    }
    // burchak minoralari (dumaloq, tishli, oltin)
    for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const x = sx * 37, y = sy * 37;
      c.circle(x, y, 11).fill(M0);
      c.circle(x, y, 9.8).fill(M2);
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        c.rect(x + Math.cos(a) * 8.2 - 1.3, y + Math.sin(a) * 8.2 - 1.3, 2.6, 2.6).fill(M3);
      }
      c.circle(x, y, 6).fill(M1);
      c.circle(x, y, 6).stroke({ width: 1.2, color: GOLD });
      c.circle(x - 1, y - 1, 2.6).fill({ color: 0xffffff, alpha: 0.2 });
      c.circle(x, y, 2.4).fill(p.light);
      c.circle(x, y, 11).stroke({ width: 1, color: 0x000000, alpha: 0.6 });
    }
    goldCorners(c, h, 7);
    c.circle(0, 0, 17).stroke({ width: 2, color: GOLD, alpha: 0.9 });
    c.poly(hqHull(33, 11)).stroke({ width: 1.2, color: GOLD, alpha: 0.7 });
  },
  turret(c, p) {
    // egizak og'ir to'p: katta zirhli minora
    for (const y of [-4.5, 4.5]) {
      barrel(c, 8, y, 20, 3.8);
      c.rect(26, y - 2.8, 3, 5.6).fill(M0);
      c.rect(26.6, y - 2.1, 1.6, 4.2).fill(GOLD);
    }
    const P = [10, -9, 10, 9, 6, 13, -9, 13, -13, 9, -13, -9, -9, -13, 6, -13];
    c.poly(P).fill(p.deep);
    c.poly([9, -8, 9, 8, 5.4, 11.8, -8.4, 11.8, -11.8, 8, -11.8, -8, -8.4, -11.8, 5.4, -11.8]).fill(p.dark);
    c.rect(-8, -12.6, 13, 2.4).fill(M2);
    c.rect(-8, 10.2, 13, 2.4).fill(M2);
    c.rect(-8, -12.6, 13, 0.8).fill(GOLD);
    c.rect(-8, 11.8, 13, 0.8).fill(GOLD);
    bolts(c, [[-6, -11.4], [-1.5, -11.4], [3, -11.4], [-6, 11.4], [-1.5, 11.4], [3, 11.4]], 0.6);
    c.circle(-3, -3, 5).fill({ color: 0xffffff, alpha: 0.16 });
    c.circle(-2, 0, 3.4).fill(M1);
    c.circle(-2, 0, 3.4).stroke({ width: 1, color: GOLD });
    c.rect(-13, -2, 3.4, 4).fill(p.light);
    c.poly(P).stroke({ width: 1, color: 0x000000, alpha: 0.55 });
  },
  rotor: hq.rotor,
  rotorX: hq.rotorX, rotorY: hq.rotorY, rotorSpeed: 2.8,
  lights(c) {
    for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      c.circle(sx * 37, sy * 37, 1.5).fill(0xfff2b0);
      c.circle(sx * 37, sy * 37, 4).fill({ color: GOLD_HL, alpha: 0.2 });
    }
  },
};

/** Ta'mirlash maskani: umumiy maydon (lvl 1..3). */
function repairPad(c: GraphicsContext, p: TeamPal, s: number, lvl: number): void {
  const h = s / 2 - 1;
  repairBay.body(c, p, s);
  if (lvl >= 2) {
    // HAZARD burchaklar
    for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      c.poly([sx * h, sy * h, sx * (h - 7), sy * h, sx * h, sy * (h - 7)]).fill(HAZARD);
    }
  }
  if (lvl >= 3) {
    c.roundRect(-h + 3, -h + 3, (h - 3) * 2, (h - 3) * 2, 3).stroke({ width: 1.2, color: GOLD, alpha: 0.85 });
    goldCorners(c, h, 7);
  }
  // kattaroq davolash maydonchasi
  const R = lvl >= 3 ? 17 : 14;
  c.circle(0, 0, R).fill(M0);
  c.circle(0, 0, R).stroke({ width: 1.6, color: 0x3fbf6a, alpha: 0.9 });
  if (lvl >= 3) c.circle(0, 0, R - 2.5).stroke({ width: 1, color: GOLD, alpha: 0.8 });
  const a = lvl >= 3 ? 10 : 8.5, b = lvl >= 3 ? 3.4 : 2.8;
  c.rect(-a, -b, a * 2, b * 2).fill(0x3fbf6a);
  c.rect(-b, -a, b * 2, a * 2).fill(0x3fbf6a);
  // kran qo'llari (burchak ustunlaridan markazga)
  const arms: number[][] = lvl >= 3
    ? [[-1, -1], [1, -1], [1, 1], [-1, 1]]
    : [[-1, -1], [1, 1]];
  for (const [sx, sy] of arms) {
    const x0 = sx * (h - 6), y0 = sy * (h - 6);
    const x1 = sx * (R + 1), y1 = sy * (R + 1) * 0.35;
    c.moveTo(x0, y0).lineTo(x1, y1).stroke({ width: 2.6, color: M3 });
    c.moveTo(x0, y0).lineTo(x1, y1).stroke({ width: 0.8, color: HAZARD, alpha: 0.9 });
    c.circle(x0, y0, 3.2).fill(M1);
    c.circle(x0, y0, 2).fill(p.main);
    c.roundRect(x1 - 2, y1 - 2, 4, 4, 1).fill(M2);
    c.roundRect(x1 - 2, y1 - 2, 4, 4, 1).stroke({ width: 0.7, color: 0x000000, alpha: 0.6 });
  }
}

function repairLights(lvl: number) {
  return (c: GraphicsContext): void => {
    const R = lvl >= 3 ? 17 : 14;
    const a = lvl >= 3 ? 9 : 7.5, b = lvl >= 3 ? 2 : 1.7;
    c.circle(0, 0, R + 1).fill({ color: 0x6dff9a, alpha: 0.2 });
    c.rect(-a, -b, a * 2, b * 2).fill({ color: 0xc8ffd8, alpha: 0.9 });
    c.rect(-b, -a, b * 2, a * 2).fill({ color: 0xc8ffd8, alpha: 0.9 });
    // qo'shimcha chiroqlar
    const k = 31 - 6;
    for (const [x, y] of [[0, -k], [0, k], [-k, 0], [k, 0]]) c.circle(x, y, 1.4).fill(0x9dffb8);
    if (lvl >= 3) for (const [x, y] of [[-k, -k + 6], [k, -k + 6], [-k, k - 6], [k, k - 6]]) c.circle(x, y, 1.2).fill(GOLD_HL);
  };
}

const repairBayT2: Spec = { body: (c, p, s) => repairPad(c, p, s, 2), lights: repairLights(2) };
const repairBayT3: Spec = { body: (c, p, s) => repairPad(c, p, s, 3), lights: repairLights(3) };

// ------------------------------------------------------------------ zavod yangilanishlari

/** Quruqlik zavodi T2/T3: asos sex + zirh, uchinchi mo'ri, (T3) kranlar va oltin hoshiya. */
function factoryLandUp(c: GraphicsContext, p: TeamPal, s: number, lvl: number): void {
  const h = s / 2 - 1;
  factoryLand.body(c, p, s);
  // qo'shimcha mo'ri
  c.circle(-2, -16, 5).fill(M1);
  c.circle(-2, -16, 3.3).fill(M0);
  c.circle(-2, -16, 5).stroke({ width: 1, color: lvl >= 3 ? GOLD : HAZARD, alpha: 0.9 });
  // tom zirh plitalari (sex chetlari)
  for (const x of [-43, 38]) {
    bevel(c, x, -32, 5, 44, 1, M3);
    bolts(c, [[x + 2.5, -28], [x + 2.5, -10], [x + 2.5, 8]], 0.6);
  }
  if (lvl < 3) {
    for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      c.poly([sx * h, sy * h, sx * (h - 10), sy * h, sx * h, sy * (h - 10)]).fill(HAZARD);
    }
    return;
  }
  // T3: oltin hoshiya, kattaroq ventilyator, eshik yonida ikki portal kran
  c.roundRect(-43, -43, 86, 64, 4).stroke({ width: 1.6, color: GOLD, alpha: 0.9 });
  c.rect(-43, -34, 86, 1.5).fill(GOLD);
  c.rect(10, -26, 24, 16).stroke({ width: 1.2, color: GOLD });
  for (const sx of [-1, 1]) {
    const x = sx * 37;
    c.rect(x - 3.5, 22, 7, 22).fill(M1);
    c.rect(x - 2.5, 22, 1.2, 22).fill(HAZARD);
    c.rect(x + 1.3, 22, 1.2, 22).fill(HAZARD);
    for (let y = 25; y < 43; y += 5) c.moveTo(x - 2.5, y).lineTo(x + 2.5, y + 4).stroke({ width: 0.8, color: M3 });
    c.roundRect(x - 4.5, 28, 9, 6, 1).fill(p.dark);
    c.roundRect(x - 4.5, 28, 9, 6, 1).stroke({ width: 0.8, color: GOLD });
  }
  goldCorners(c, h, 8);
}

const factoryLandT2: Spec = {
  body: (c, p, s) => factoryLandUp(c, p, s, 2),
  lights(c) {
    factoryLand.lights!(c, teamPal(0), 0);
    for (const x of [-40.5, 40.5]) c.circle(x, -10, 1.4).fill(0xffd27a);
  },
};
const factoryLandT3: Spec = {
  body: (c, p, s) => factoryLandUp(c, p, s, 3),
  lights(c) {
    factoryLand.lights!(c, teamPal(0), 0);
    for (const x of [-40.5, 40.5]) for (const y of [-26, -10, 6]) c.circle(x, y, 1.4).fill(GOLD_HL);
    for (const x of [-37, 37]) c.circle(x, 31, 1.6).fill(0xffd27a);
  },
};

/** Aerodrom T2/T3: qo'shimcha angarlar, maydoncha halqalari, (T3) oltin hoshiya. */
function factoryAirUp(c: GraphicsContext, p: TeamPal, s: number, lvl: number): void {
  const h = s / 2 - 1;
  factoryAir.body(c, p, s);
  c.circle(5, 5, 26).stroke({ width: 1.4, color: lvl >= 3 ? GOLD : HAZARD, alpha: 0.85 });
  // o'ng angar
  const ang = (x: number, y: number, w: number, hh: number): void => {
    c.rect(x, y, w, hh).fill(M2);
    c.rect(x, y, w, hh).stroke({ width: 1, color: 0x000000, alpha: 0.5 });
    if (w < hh) c.rect(x + w - 3, y + 2, 2, hh - 4).fill(p.main);
    else c.rect(x + 2, y + hh - 3, w - 4, 2).fill(p.main);
  };
  ang(39, -18, 7, 50);
  if (lvl >= 3) {
    ang(-18, 39, 50, 7);
    c.circle(5, 5, 33).stroke({ width: 1.4, color: GOLD });
    c.roundRect(-44, -44, 22, 22, 3).stroke({ width: 1.4, color: GOLD });
    goldCorners(c, h, 7);
  } else {
    for (const [sx, sy] of [[1, -1], [1, 1], [-1, 1]]) {
      c.poly([sx * h, sy * h, sx * (h - 8), sy * h, sx * h, sy * (h - 8)]).fill(HAZARD);
    }
  }
}

const factoryAirT2: Spec = {
  body: (c, p, s) => factoryAirUp(c, p, s, 2),
  lights(c) {
    factoryAir.lights!(c, teamPal(0), 0);
    for (const y of [-12, 4, 20]) c.circle(42.5, y, 1.4).fill(0x9ff0ff);
  },
  rotor: factoryAir.rotor, rotorX: factoryAir.rotorX, rotorY: factoryAir.rotorY, rotorSpeed: 2,
};
const factoryAirT3: Spec = {
  body: (c, p, s) => factoryAirUp(c, p, s, 3),
  lights(c) {
    factoryAir.lights!(c, teamPal(0), 0);
    for (const y of [-12, 4, 20]) c.circle(42.5, y, 1.4).fill(0x9ff0ff);
    for (const x of [-12, 4, 20]) c.circle(x, 42.5, 1.4).fill(0x9ff0ff);
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
      c.circle(5 + Math.cos(a) * 26, 5 + Math.sin(a) * 26, 1.2).fill(GOLD_HL);
    }
  },
  rotor: factoryAir.rotor, rotorX: factoryAir.rotorX, rotorY: factoryAir.rotorY, rotorSpeed: 2.4,
};

// ------------------------------------------------------------------ yangi birliklar

/** Olovli tank: orqada ikki yoqilg'i baki, qisqa keng soplo. */
const flameTank: Spec = {
  body(c, p) {
    treads(c, -11, -9.5, 22, 4.5);
    treads(c, -11, 5, 22, 4.5);
    bevel(c, -10, -6, 20, 12, 2.5, p.main);
    // yoqilg'i baklari (orqada)
    for (const y of [-4.6, 0.6]) {
      c.roundRect(-12, y, 9, 4, 2).fill(0x8a3a1c);
      c.roundRect(-11.3, y + 0.5, 7.5, 1.2, 0.6).fill({ color: 0xffffff, alpha: 0.2 });
      c.rect(-8.5, y, 1.2, 4).fill(HAZARD);
      c.roundRect(-12, y, 9, 4, 2).stroke({ width: 0.8, color: 0x000000, alpha: 0.6 });
    }
  },
  turret(c, p) {
    c.rect(3, -1.6, 7, 3.2).fill(M1);
    c.rect(3, -1.6, 7, 1).fill(M3);
    c.poly([9.5, -2.4, 12.5, -3.2, 12.5, 3.2, 9.5, 2.4]).fill(M0); // keng soplo
    c.circle(12.3, 0, 1).fill(0xffa24a); // pilot olovi
    c.moveTo(-2, 2.5).lineTo(4, 1.6).stroke({ width: 1, color: 0x8a3a1c }); // shlang
    c.circle(0, 0, 4.6).fill(p.deep);
    c.circle(0, 0, 3.8).fill(p.dark);
    c.circle(-1, -1, 1.7).fill({ color: 0xffffff, alpha: 0.22 });
  },
  turretOff: 1.5,
};

/** Lazer tank: kristall nurlatgich, fokus halqalari, yorug' uchi. */
const laserTank: Spec = {
  body(c, p) {
    treads(c, -11, -9.5, 22, 4.5);
    treads(c, -11, 5, 22, 4.5);
    c.poly([11, -4, 12, 0, 11, 4, -10, 6, -11, 0, -10, -6]).fill(p.dark);
    bevel(c, -9.5, -5.5, 18, 11, 3, p.main);
    // energiya bloki
    c.roundRect(-9, -3, 5, 6, 1).fill(M0);
    c.rect(-8.2, -2, 3.4, 1).fill(0x7ff3ff);
    c.rect(-8.2, 1, 3.4, 1).fill(0x7ff3ff);
  },
  turret(c, p) {
    // kristall stvol
    c.rect(3, -1.5, 12, 3).fill(M1);
    c.rect(4, -0.7, 10, 1.4).fill({ color: 0x9ff6ff, alpha: 0.9 });
    for (const x of [6, 9.5, 13]) {
      c.rect(x - 0.7, -2.4, 1.4, 4.8).fill(M3);
    }
    c.poly([15, -2, 17.5, 0, 15, 2]).fill(0xc8fbff);
    c.circle(16, 0, 2.6).fill({ color: 0x7ff3ff, alpha: 0.35 });
    // gumbaz (dish)
    c.circle(0, 0, 5).fill(p.deep);
    c.circle(0, 0, 4.2).fill(p.dark);
    c.circle(0, 0, 2.4).fill(GLASS);
    c.circle(-0.6, -0.6, 1.2).fill({ color: 0xc8fbff, alpha: 0.8 });
  },
};

/** Raketa tanki: g'ildirakli shassi, 2x3 raketali ko'targich. */
const missileTank: Spec = {
  muzzleLen: 12,
  body(c, p) {
    for (const x of [-8, -2.5, 3, 8.5]) {
      wheel(c, x, -7, 4.2, 2.8);
      wheel(c, x, 7, 4.2, 2.8);
    }
    bevel(c, -12, -5.5, 24, 11, 2, M2);
    bevel(c, 6, -5.5, 7, 11, 2, p.main);
    c.rect(9.5, -4, 2, 8).fill(GLASS);
    c.rect(-12, -5.5, 18, 2).fill(p.dark);
    c.rect(-12, 3.5, 18, 2).fill(p.dark);
  },
  turret(c, p) {
    c.roundRect(-7, -6, 13, 12, 1.5).fill(p.deep);
    c.roundRect(-6.5, -5.5, 12, 11, 1.5).fill(p.dark);
    c.rect(-6.5, -5.5, 12, 2).fill({ color: 0xffffff, alpha: 0.15 });
    for (const y of [-3.6, 0, 3.6]) {
      c.rect(-6, y - 1, 12, 2).fill({ color: M0, alpha: 0.55 });
      c.circle(5.5, y, 1.2).fill(0xe8e8e8);
      c.circle(5.9, y, 0.6).fill(0xd94a3a);
    }
    c.roundRect(-7, -6, 13, 12, 1.5).stroke({ width: 0.9, color: 0x000000, alpha: 0.55 });
  },
  turretOff: -3.5,
};

/** Mamont: juda katta, ikki qo'sh zanjir, qo'sh og'ir to'p, yon zirh qutilari. */
const mammoth: Spec = {
  muzzleLen: 24,
  body(c, p) {
    for (const y of [-15, 8.5]) {
      treads(c, -17, y, 34, 6.5);
      c.rect(-17, y + (y < 0 ? 6.5 : -1), 34, 1).fill(M0);
    }
    c.poly([16, -8, 18, -4, 18, 4, 16, 8, -16, 8.5, -17.5, 0, -16, -8.5]).fill(p.deep);
    bevel(c, -15.5, -8, 30, 16, 2.5, p.main);
    c.rect(-15, -7, 7, 14).fill(M2);
    for (let i = 0; i < 4; i++) c.rect(-14, -5.5 + i * 3.3, 5, 1.3).fill(M0);
    c.rect(9, -7.5, 1.4, 15).fill({ color: p.deep, alpha: 0.6 });
    bolts(c, [[12, -6], [12, 6], [-6, -6.5], [-6, 6.5]], 0.6);
  },
  turret(c, p) {
    for (const y of [-3.2, 3.2]) {
      barrel(c, 6, y, 18, 3);
      c.rect(22, y - 2.2, 2.6, 4.4).fill(M0);
      c.rect(22.5, y - 1.5, 1.4, 3).fill(M3);
    }
    // yon zirh qutilari (raketa emas — Mamontda faqat qo'sh to'p bor)
    for (const y of [-10.5, 7]) {
      c.roundRect(-6, y, 9, 3.5, 1).fill(M1);
      c.rect(-5, y + 1.2, 7, 1.1).fill({ color: M3, alpha: 0.6 });
    }
    const P = [9, -6.5, 9, 6.5, 5, 9, -8, 9, -10.5, 6, -10.5, -6, -8, -9, 5, -9];
    c.poly(P).fill(p.deep);
    c.poly([8, -5.8, 8, 5.8, 4.4, 8, -7.4, 8, -9.5, 5.4, -9.5, -5.4, -7.4, -8, 4.4, -8]).fill(p.dark);
    c.circle(-3, -3, 3).fill({ color: 0xffffff, alpha: 0.18 });
    c.roundRect(-7, 1.5, 5, 4, 1).fill(M1);
    c.circle(-4.5, 3.5, 1).fill(p.light);
    c.poly(P).stroke({ width: 1, color: 0x000000, alpha: 0.55 });
  },
  turretOff: -1.5,
};

/** Og'ir vertolyot: zirhli fyuzelyaj, raketa podli qanotchalar, olti parrakli rotor. */
const heavyGunship: Spec = {
  muzzleLen: 3,
  body(c, p) {
    c.rect(-21, -1.6, 12, 3.2).fill(p.dark);
    c.roundRect(-23, -6, 3.5, 12, 1).fill(M2);
    c.rect(-4, -12, 5, 24).fill(M2);
    for (const y of [-13.5, 9.5]) {
      c.roundRect(-6, y, 9, 4, 1.6).fill(M1);
      for (const x of [-3.5, -0.5, 2.5]) c.circle(x + 0.5, y + 2, 0.8).fill(0xe8e8e8);
    }
    c.ellipse(0, 0, 12, 6).fill(p.deep);
    c.ellipse(0, 0, 11, 5.4).fill(p.main);
    c.ellipse(-1.5, -1.5, 8, 2.6).fill({ color: 0xffffff, alpha: 0.15 });
    c.rect(-6, -5, 1.2, 10).fill({ color: p.deep, alpha: 0.7 });
    c.rect(-1, -5.3, 1.2, 10.6).fill({ color: p.deep, alpha: 0.7 });
    c.ellipse(0, 0, 12, 6).stroke({ width: 1, color: 0x000000, alpha: 0.5 });
    c.ellipse(7.5, 0, 4, 3).fill(GLASS);
    c.ellipse(8.2, -0.9, 2, 1.1).fill({ color: GLASS_HL, alpha: 0.7 });
    c.rect(11, -0.8, 4, 1.6).fill(M1); // burun to'pi
  },
  rotor(c) {
    c.circle(0, 0, 16).fill({ color: 0xc8d0da, alpha: 0.1 });
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI;
      const ca = Math.cos(a) * 16, sa = Math.sin(a) * 16;
      c.moveTo(-ca, -sa).lineTo(ca, sa).stroke({ width: 2, color: M4, alpha: 0.85 });
    }
    c.circle(0, 0, 2.2).fill(M1);
  },
  rotorX: 0.5, rotorY: 0, rotorSpeed: 24,
};

/** Strategik bombardimonchi: katta uchuvchi qanot, to'rt dvigatel, bomba bo'limi. */
const heavyBomber: Spec = {
  body(c, p) {
    const wing = [17, 0, 6, -5, -6, -22, -11, -22, -10, -7, -14, -3, -14, 3, -10, 7, -11, 22, -6, 22, 6, 5];
    c.poly(wing).fill(p.deep);
    c.poly([15, 0, 5.5, -4, -6, -20, -9.5, -20, -8.5, -5.5, -12, 0, -8.5, 5.5, -9.5, 20, -6, 20, 5.5, 4]).fill(p.main);
    c.poly([15, 0, 5.5, -4, -6, -20, -7.5, -20, -2, -2]).fill({ color: 0xffffff, alpha: 0.1 });
    c.poly(wing).stroke({ width: 1, color: 0x000000, alpha: 0.5 });
    c.ellipse(1, 0, 12, 3.4).fill(M2);
    c.rect(-6, -1.6, 10, 3.2).fill(M0); // bomba bo'limi
    for (const x of [-4, -1, 2]) c.rect(x, -1.2, 2, 2.4).fill({ color: HAZARD, alpha: 0.7 });
    c.ellipse(9, 0, 3.6, 1.8).fill(GLASS);
    c.ellipse(9.6, -0.5, 1.6, 0.7).fill({ color: GLASS_HL, alpha: 0.8 });
    for (const y of [-13, -7, 7, 13]) {
      c.rect(-9, y - 1.5, 6, 3).fill(M1);
      c.rect(-10.2, y - 1.1, 1.6, 2.2).fill(0xffa24a);
    }
  },
};

const wall: Spec = {
  body(c, p) {
    c.roundRect(-15.5, -15.5, 31, 31, 3).fill(0x4f545b);
    c.roundRect(-14, -14.5, 28, 26, 2).fill(0x737a83);
    c.rect(-14, -14.5, 28, 3).fill({ color: 0xffffff, alpha: 0.15 });
    c.moveTo(-14, -2).lineTo(14, -2).moveTo(0, -14).lineTo(0, -2).moveTo(-7, -2).lineTo(-7, 11).moveTo(7, -2).lineTo(7, 11)
      .stroke({ width: 1, color: 0x3c4148, alpha: 0.6 });
    c.rect(-4, 12, 8, 2.5).fill(p.main);
    c.roundRect(-15.5, -15.5, 31, 31, 3).stroke({ width: 1, color: 0x000000, alpha: 0.6 });
  },
};

// ------------------------------------------------------------------ birliklar

/** Quruvchi: g'ildirakli muhandislik yuk mashinasi — sariq kabina, ogohlantirish chiziqlari,
 *  tayanch oyoqlari va panjarali kran (tank minorasiga o'xshamasligi uchun). */
const builder: Spec = {
  body(c, p) {
    // 3 juft g'ildirak (zanjir emas) + ramadan chiqib turgan tayanch oyoqlari
    for (const x of [-7, -1.5, 6.5]) {
      wheel(c, x, -7.4, 4, 3.2);
      wheel(c, x, 7.4, 4, 3.2);
    }
    for (const sy of [-1, 1]) {
      c.rect(-10.5, sy * 9 - 0.8, 2.4, 1.6).fill(M3);
      c.roundRect(-11.2, sy * 10.4 - 1, 3.8, 2, 0.6).fill(M0);
    }
    // rama
    c.roundRect(-11.5, -6.2, 23, 12.4, 1.5).fill(M0);
    // yuk platformasi (jamoa rangi — eng katta maydon)
    bevel(c, -10.5, -5.6, 14, 11.2, 1.2, p.main);
    c.rect(-6.5, -5.6, 0.8, 11.2).fill({ color: p.deep, alpha: 0.5 });
    c.rect(-1, -5.6, 0.8, 11.2).fill({ color: p.deep, alpha: 0.5 });
    // orqa bamper: sariq-qora diagonal chiziqlar
    c.rect(-12, -6.2, 2.6, 12.4).fill(M0);
    for (let i = 0; i < 4; i++) {
      const y = -6.2 + i * 3.1;
      c.poly([-12, y + 1.4, -12, y, -10.8, y, -9.4, y + 1.4, -9.4, y + 2.4]).fill(HAZARD);
    }
    // sariq kabina, oldinga qaragan oyna
    bevel(c, 4.2, -5.8, 7, 11.6, 1.8, HAZARD);
    c.rect(4.2, -5.8, 1.2, 11.6).fill({ color: 0x000000, alpha: 0.25 });
    c.roundRect(8.4, -4.6, 2.4, 9.2, 0.8).fill(GLASS);
    c.rect(8.8, -4.2, 0.8, 8.4).fill({ color: GLASS_HL, alpha: 0.6 });
    c.rect(11.2, -5, 1.2, 10).fill(M1); // old bamper
    // kabina tomidagi ogohlantirish chirog'i
    c.circle(6.4, 0, 1.6).fill(M0);
    c.circle(6.4, 0, 1.1).fill(0xff8a2a);
    c.circle(6.1, -0.3, 0.45).fill(0xffe0b0);
  },
  turret(c, p) {
    // aylanuvchi kvadrat platforma + qarshi og'irlik
    c.rect(-6.2, -3.2, 2.6, 6.4).fill(M2);
    c.rect(-6.2, -3.2, 2.6, 6.4).stroke({ width: 0.8, color: 0x000000, alpha: 0.5 });
    c.roundRect(-4, -3.6, 7.2, 7.2, 1.2).fill(M1);
    c.roundRect(-3.2, -2.8, 5.6, 5.6, 1).fill(p.dark);
    // panjarali sariq strela (ikki relsli, orasida diagonal bog'ichlar)
    c.rect(1, -1.9, 10.5, 1).fill(HAZARD);
    c.rect(1, 0.9, 10.5, 1).fill(HAZARD);
    for (let x = 1.5; x < 11; x += 2.4) {
      c.moveTo(x, -1.2).lineTo(x + 1.2, 1.2).lineTo(x + 2.4, -1.2).stroke({ width: 0.6, color: M0, alpha: 0.9 });
    }
    // uchidagi blok va ilgak
    c.rect(11, -2.2, 1.6, 4.4).fill(M1);
    c.circle(12.8, 0, 1.3).fill(M0);
    c.circle(12.8, 0, 0.6).fill(HL);
    c.circle(-0.4, 0, 1.3).fill(p.light);
  },
  turretOff: -4, tipLen: 13,
};

const scout: Spec = {
  body(c, p) {
    for (const [x, y] of [[-5, -5.5], [5, -5.5], [-5, 5.5], [5, 5.5]]) wheel(c, x, y, 4, 2.4);
    c.poly([9, 0, 4, -4.5, -7, -4.5, -8.5, -2, -8.5, 2, -7, 4.5, 4, 4.5]).fill(p.main);
    c.poly([9, 0, 4, -4.5, -7, -4.5, -8.5, -2, -8.5, 2, -7, 4.5, 4, 4.5]).stroke({ width: 1, color: 0x000000, alpha: 0.45 });
    c.poly([4, -3, 6.5, 0, 4, 3, 1.5, 0]).fill(GLASS);
    c.rect(-6, -1, 5, 2).fill(p.dark);
  },
  turret(c, p) {
    c.circle(0, 0, 2.4).fill(p.dark);
    c.rect(1, -0.6, 7, 1.2).fill(M1);
  },
  turretOff: -3,
};

const lightTank: Spec = {
  muzzleLen: 13,
  body(c, p) {
    treads(c, -10, -8.5, 20, 4);
    treads(c, -10, 4.5, 20, 4);
    bevel(c, -9, -5.5, 18, 11, 2.5, p.main);
    c.rect(-9, -4.5, 4, 9).fill(M2);
    c.rect(-8.5, -3.5, 3, 1).fill(M0);
    c.rect(-8.5, 2.5, 3, 1).fill(M0);
  },
  turret(c, p) {
    barrel(c, 3, 0, 10, 2.2);
    c.circle(0, 0, 5).fill(p.deep);
    c.circle(0, 0, 4.2).fill(p.dark);
    c.circle(-1.2, -1.2, 2).fill({ color: 0xffffff, alpha: 0.22 });
  },
};

const heavyTank: Spec = {
  muzzleLen: 17,
  body(c, p) {
    treads(c, -13, -11.5, 26, 5.5);
    treads(c, -13, 6, 26, 5.5);
    c.poly([12, -6, 13.5, -3, 13.5, 3, 12, 6, -12, 6, -12.5, -6]).fill(p.dark);
    bevel(c, -11.5, -7, 22, 14, 2, p.main);
    c.rect(-11, -6, 6, 12).fill(M2);
    for (let i = 0; i < 3; i++) c.rect(-10, -4.5 + i * 3.5, 4, 1.4).fill(M0);
    c.rect(6, -6.5, 1.2, 13).fill({ color: p.deep, alpha: 0.6 });
  },
  turret(c, p) {
    barrel(c, 4, -2.4, 13, 2.2);
    barrel(c, 4, 2.4, 13, 2.2);
    c.poly([7, -4, 7, 4, 3, 6.5, -5, 6.5, -7, 4, -7, -4, -5, -6.5, 3, -6.5]).fill(p.deep);
    c.poly([6, -3.5, 6, 3.5, 2.5, 5.5, -4.5, 5.5, -6, 3.5, -6, -3.5, -4.5, -5.5, 2.5, -5.5]).fill(p.dark);
    c.circle(-2, -2, 2).fill({ color: 0xffffff, alpha: 0.2 });
    c.rect(-5, 1.5, 3, 2.5).fill(M1);
  },
  turretOff: -1,
};

const artillery: Spec = {
  body(c, p) {
    for (const x of [-8, -2, 4]) {
      wheel(c, x, -6.5, 4.5, 3);
      wheel(c, x, 6.5, 4.5, 3);
    }
    bevel(c, -11, -5, 21, 10, 2, p.main);
    c.roundRect(5, -4, 6, 8, 1.5).fill(GLASS);
    c.rect(5.5, -3.5, 1.4, 7).fill({ color: GLASS_HL, alpha: 0.5 });
    // tayanchlar
    c.rect(-13, -8, 3, 16).fill(M2);
  },
  turret(c, p) {
    c.rect(2, -1.5, 19, 3).fill(M1);
    c.rect(2, -1.5, 19, 1).fill(M3);
    c.rect(19, -2.4, 3.5, 4.8).fill(M0);
    c.rect(-5, -4.5, 9, 9).fill(p.deep);
    c.rect(-4.5, -4, 8, 8).fill(p.dark);
    c.rect(-4.5, -4, 8, 2.5).fill({ color: 0xffffff, alpha: 0.15 });
  },
  turretOff: -4,
};

const aaTruck: Spec = {
  muzzleLen: 3,
  body(c, p) {
    for (const x of [-6, 0, 6]) {
      wheel(c, x, -6.5, 4, 2.6);
      wheel(c, x, 6.5, 4, 2.6);
    }
    bevel(c, -10, -5.5, 20, 11, 2, M2);
    bevel(c, 4, -5.5, 6.5, 11, 2, p.main);
    c.rect(7, -4, 2, 8).fill(GLASS);
    c.rect(-10, -5.5, 14, 2).fill(p.dark);
  },
  turret(c, p) {
    for (const y of [-4.5, 1]) {
      c.rect(-5, y, 10, 3.5).fill(p.dark);
      c.rect(-5, y, 10, 1).fill({ color: 0xffffff, alpha: 0.18 });
      c.circle(5, y + 0.9, 0.9).fill(0xe8e8e8);
      c.circle(5, y + 2.6, 0.9).fill(0xe8e8e8);
    }
    c.circle(-3, 0, 1.8).fill(M0);
    c.circle(-3, 0, 0.9).fill(p.light);
  },
  turretOff: -3,
};

const hover: Spec = {
  body(c, p) {
    c.roundRect(-10.5, -8, 21, 16, 7).fill(0x1c2128);
    c.roundRect(-10.5, -8, 21, 16, 7).stroke({ width: 1.2, color: M3, alpha: 0.6 });
    bevel(c, -7, -5.5, 15, 11, 4, p.main);
    for (const y of [-3, 3]) {
      c.circle(-8, y, 2.6).fill(M1);
      c.moveTo(-10.4, y).lineTo(-5.6, y).moveTo(-8, y - 2.4).lineTo(-8, y + 2.4).stroke({ width: 0.8, color: M4 });
    }
  },
  turret(c, p) {
    c.rect(1, -0.8, 8, 1.6).fill(M1);
    c.circle(0, 0, 3).fill(p.dark);
    c.circle(-0.8, -0.8, 1.2).fill({ color: 0xffffff, alpha: 0.25 });
  },
  turretOff: 2,
};

const gunship: Spec = {
  muzzleLen: 2,
  body(c, p) {
    c.rect(-17, -1.3, 10, 2.6).fill(p.dark); // dum
    c.roundRect(-18.5, -5, 3, 10, 1).fill(M2);
    c.rect(-3, -9, 4, 18).fill(M2); // qanotchalar
    c.roundRect(-4, -10.5, 6, 3, 1.4).fill(M1);
    c.roundRect(-4, 7.5, 6, 3, 1.4).fill(M1);
    c.ellipse(0, 0, 9.5, 4.8).fill(p.main);
    c.ellipse(-1, -1.2, 7, 2.4).fill({ color: 0xffffff, alpha: 0.15 });
    c.ellipse(0, 0, 9.5, 4.8).stroke({ width: 1, color: 0x000000, alpha: 0.45 });
    c.ellipse(6, 0, 3.6, 2.8).fill(GLASS);
    c.ellipse(6.6, -0.8, 1.8, 1).fill({ color: GLASS_HL, alpha: 0.7 });
  },
  rotor(c) {
    c.circle(0, 0, 13).fill({ color: 0xc8d0da, alpha: 0.1 });
    c.rect(-13, -0.9, 26, 1.8).fill({ color: M4, alpha: 0.85 });
    c.rect(-0.9, -13, 1.8, 26).fill({ color: M4, alpha: 0.85 });
    c.circle(0, 0, 1.8).fill(M1);
  },
  rotorX: 0.5, rotorY: 0, rotorSpeed: 28,
};

const bomber: Spec = {
  body(c, p) {
    const wing = [13, 0, 3, -4, -5, -17, -9.5, -17, -8, -5, -11, -2, -11, 2, -8, 5, -9.5, 17, -5, 17, 3, 4];
    c.poly(wing).fill(p.dark);
    c.poly([11, 0, 2.5, -3, -5, -15, -8, -15, -6.5, -4, -9.5, 0, -6.5, 4, -8, 15, -5, 15, 2.5, 3]).fill(p.main);
    c.poly(wing).stroke({ width: 1, color: 0x000000, alpha: 0.5 });
    c.ellipse(1, 0, 9, 2.8).fill(M2);
    c.ellipse(6, 0, 3, 1.6).fill(GLASS);
    for (const y of [-6, 6]) {
      c.rect(-9, y - 1.4, 5, 2.8).fill(M1);
      c.rect(-10, y - 1, 1.6, 2).fill(0xffa24a);
    }
  },
};

const interceptor: Spec = {
  body(c, p) {
    const shape = [14, 0, 2, -2.6, -5, -10, -8.5, -10, -7, -2.5, -11, -4.5, -11.5, -4, -10, 0, -11.5, 4, -11, 4.5, -7, 2.5, -8.5, 10, -5, 10, 2, 2.6];
    c.poly(shape).fill(p.main);
    c.poly([14, 0, 2, -2.6, -5, -10, -6.5, -10, -2, -1.5, -10, 0]).fill({ color: 0xffffff, alpha: 0.12 });
    c.poly(shape).stroke({ width: 1, color: 0x000000, alpha: 0.5 });
    c.rect(-6, -1.5, 14, 3).fill(p.dark);
    c.ellipse(5, 0, 3.2, 1.4).fill(GLASS);
    c.ellipse(5.5, -0.4, 1.4, 0.6).fill({ color: GLASS_HL, alpha: 0.8 });
    c.circle(-10.5, 0, 2.2).fill({ color: 0xffa24a, alpha: 0.5 });
    c.circle(-10.5, 0, 1.2).fill(0xffe0a0);
  },
};

const titan: Spec = {
  muzzleLen: 23,
  body(c, p) {
    c.regularPoly(0, 0, 17, 8, Math.PI / 8).fill(p.deep);
    c.regularPoly(0, 0, 15, 8, Math.PI / 8).fill(p.main);
    c.regularPoly(-1.5, -1.5, 12, 8, Math.PI / 8).fill({ color: 0xffffff, alpha: 0.1 });
    c.regularPoly(0, 0, 17, 8, Math.PI / 8).stroke({ width: 1.2, color: 0x000000, alpha: 0.55 });
    // zirh plitalari
    c.rect(-15, -4, 5, 8).fill(M2);
    c.rect(-14, -3, 3, 6).fill(0xffa24a);
    c.rect(9, -10, 6, 4).fill(p.dark);
    c.rect(9, 6, 6, 4).fill(p.dark);
  },
  turret(c, p) {
    // ikki lazer nurlatgich
    for (const y of [-5, 5]) {
      c.rect(4, y - 1.8, 18, 3.6).fill(M1);
      c.rect(4, y - 1.8, 18, 1.2).fill(M3);
      c.rect(20, y - 2.6, 3.5, 5.2).fill(M0);
      c.circle(23, y, 1.4).fill(0xff9adf);
    }
    c.roundRect(-9, -9, 17, 18, 4).fill(p.deep);
    c.roundRect(-8, -8, 15, 16, 3.5).fill(p.dark);
    c.roundRect(-6, -6, 11, 6, 2).fill({ color: 0xffffff, alpha: 0.13 });
    c.roundRect(2, -3, 5, 6, 1.5).fill(GLASS);
    c.rect(2.5, -2.5, 1.2, 5).fill({ color: GLASS_HL, alpha: 0.6 });
    c.circle(-4, 4, 1.6).fill(p.light);
  },
  turretOff: 1,
  legs: true,
};

/** Lazer turret: oktagonal asos, ikki fokus halqali kristall nurlatgich. */
const laserTurret: Spec = {
  muzzleLen: 15,
  body(c, p) {
    c.regularPoly(0, 0, 15, 8, Math.PI / 8).fill(M1);
    c.regularPoly(0, 0, 12.5, 8, Math.PI / 8).fill(M2);
    c.circle(0, 0, 10.5).stroke({ width: 1.5, color: 0x7ff3ff, alpha: 0.55 });
    teamCorners(c, 15, p, 4);
    c.regularPoly(0, 0, 15, 8, Math.PI / 8).stroke({ width: 1, color: 0x000000, alpha: 0.6 });
  },
  turret(c, p) {
    c.rect(3, -1.6, 11, 3.2).fill(M1);
    c.rect(4, -0.7, 9, 1.4).fill({ color: 0x9ff6ff, alpha: 0.95 });
    for (const x of [6.5, 10]) c.rect(x - 0.7, -2.6, 1.4, 5.2).fill(M3);
    c.poly([14, -2, 16.5, 0, 14, 2]).fill(0xc8fbff);
    c.circle(0, 0, 6).fill(p.deep);
    c.circle(0, 0, 5).fill(p.dark);
    c.circle(0, 0, 2.8).fill(GLASS);
    c.circle(-0.8, -0.8, 1.2).fill({ color: 0xc8fbff, alpha: 0.85 });
  },
};

/** Atom stansiyasi: ochiladigan shaxta qopqoqlari, radiatsiya belgisi, sovutish minoralari. */
const nukeSilo: Spec = {
  body(c, p, s) {
    const h = s / 2 - 1;
    foundation(c, h);
    teamCorners(c, h, p, 9);
    // sovutish minoralari
    for (const [x, y] of [[-h + 10, -h + 10], [h - 10, -h + 10]]) {
      c.circle(x, y, 7).fill(M1);
      c.circle(x, y, 5.5).fill(M2);
      c.circle(x, y, 3.2).fill(M0);
    }
    // shaxta
    c.circle(0, 4, 20).fill(M0);
    c.circle(0, 4, 18).fill(HAZARD);
    c.circle(0, 4, 15.5).fill(M1);
    for (let i = 0; i < 3; i++) {
      const a = -Math.PI / 2 + (i * Math.PI * 2) / 3;
      const a0 = a - 0.5, a1 = a + 0.5;
      c.poly([0, 4, Math.cos(a0) * 13, 4 + Math.sin(a0) * 13, Math.cos(a) * 14, 4 + Math.sin(a) * 14, Math.cos(a1) * 13, 4 + Math.sin(a1) * 13]).fill(HAZARD);
    }
    c.circle(0, 4, 3.5).fill(M0);
    c.circle(0, 4, 2.2).fill(HAZARD);
    c.rect(-h + 4, h - 9, 16, 4).fill(p.main);
  },
  lights(c) {
    c.circle(0, 4, 2.2).fill({ color: 0xff5a3a, alpha: 0.9 });
    c.circle(0, 4, 6).fill({ color: 0xff5a3a, alpha: 0.2 });
  },
};

/** Atomga qarshi mudofaa (2x2): ikki vertikal pusk shaxtasi (zaxira), kuzatuv radari, oq-ko'k belgilar. */
const antiNuke: Spec = {
  body(c, p, s) {
    const h = s / 2 - 1;
    foundation(c, h);
    teamCorners(c, h, p, 8);
    // pusk bloki
    bevel(c, -22, -12, 30, 32, 3, M2);
    c.rect(-22, -12, 30, 5).fill(p.main);
    for (const x of [-14.5, 0.5]) {
      c.circle(x, 6, 7).fill(M0);
      c.circle(x, 6, 7).stroke({ width: 1.4, color: 0x9fd8ff, alpha: 0.8 });
      c.circle(x, 6, 4.6).fill(M1);
      // tutuvchi raketa uchi (oq, ko'k halqa)
      c.circle(x, 6, 2.8).fill(0xeef6ff);
      c.circle(x, 6, 2.8).stroke({ width: 1, color: 0x4aa8ff });
    }
    // radar poydevori
    c.circle(16, -14, 9).fill(M1);
    c.circle(16, -14, 9).stroke({ width: 1, color: 0x000000, alpha: 0.5 });
    // himoya belgisi (qalqon) — o'ng pastda
    c.poly([16, 6, 23, 9, 22, 17, 16, 22, 10, 17, 9, 9]).fill(p.dark);
    c.poly([16, 9, 20.5, 11, 20, 16, 16, 19, 12, 16, 11.5, 11]).fill(0x9fd8ff);
    c.rect(-h + 4, h - 7, 14, 3).fill(p.main);
  },
  rotor(c, p) {
    // aylanuvchi kuzatuv radari
    c.roundRect(-1.5, -7.5, 3, 15, 1.2).fill(M3);
    c.roundRect(-1.5, -7.5, 3, 15, 1.2).stroke({ width: 0.8, color: 0x000000, alpha: 0.5 });
    c.rect(1.5, -1, 4, 2).fill(M2);
    c.circle(0, 0, 2.6).fill(p.light);
  },
  rotorX: 16, rotorY: -14, rotorSpeed: 2.4,
  lights(c) {
    for (const x of [-14.5, 0.5]) c.circle(x, 6, 4).fill({ color: 0x6ec4ff, alpha: 0.35 });
  },
};

// ------------------------------------------------------------------ kemalar va kema zavodi

/** Kema korpusi: tumshug'i +x tomonda (len — uzunlik, w — kenglik), suv chizig'i bilan. */
function hull(c: GraphicsContext, len: number, w: number, col: number): void {
  const a = len / 2;
  const b = w / 2;
  const bow = w * 0.9;
  const pts = [-a + 2, -b, a - bow, -b, a, 0, a - bow, b, -a + 2, b, -a, b - 2, -a, -b + 2];
  c.poly(pts.map((v, i) => (i % 2 ? v * 1.18 : v * 1.04))).fill({ color: 0xd8f0ff, alpha: 0.16 }); // to'lqin chizig'i
  c.poly(pts).fill(col);
  c.poly([-a + 3, -b + 1, a - bow, -b + 1, a - 3, 0, a - bow, -b * 0.15, -a + 3, -b * 0.15]).fill({ color: 0xffffff, alpha: 0.1 });
  c.poly(pts).stroke({ width: 1, color: 0x000000, alpha: 0.55 });
}

/** Patrul kateri: kichik korpus, oldinda kabina, pulemyot minorasi. */
const patrolBoat: Spec = {
  muzzleLen: 9,
  body(c, p) {
    hull(c, 30, 10, M2);
    c.rect(-13, -3.2, 14, 6.4).fill(p.main);
    c.rect(-13, -3.2, 14, 1.6).fill({ color: 0xffffff, alpha: 0.15 });
    c.roundRect(-4, -2.6, 6, 5.2, 1.2).fill(GLASS);
    c.rect(-1, -2.6, 1.6, 5.2).fill({ color: GLASS_HL, alpha: 0.6 });
    c.rect(-14.5, -1, 2, 2).fill(M0);
  },
  turret(c, p) {
    c.circle(0, 0, 3).fill(p.dark);
    c.rect(1.5, -0.8, 7.5, 1.6).fill(M1);
    c.circle(-0.6, -0.6, 1.2).fill({ color: 0xffffff, alpha: 0.25 });
  },
  turretOff: 8,
};

/** Fregat: o'rta korpus, ustqurma va radar, ikki stvolli raketa qurilmasi. */
const frigate: Spec = {
  muzzleLen: 9,
  body(c, p) {
    hull(c, 36, 12, M2);
    for (let x = -14; x < 10; x += 4) c.rect(x, -4.6, 2.2, 9.2).fill({ color: M3, alpha: 0.35 });
    bevel(c, -12, -3.8, 12, 7.6, 1.5, p.main);
    c.rect(-4, -2.2, 3, 4.4).fill(GLASS);
    c.rect(-16, -1.4, 3, 2.8).fill(M0);
  },
  turret(c, p) {
    c.roundRect(-3.5, -5.5, 8, 11, 1.5).fill(p.dark);
    for (const y of [-3.8, 3.8]) {
      c.rect(1, y - 1.3, 7, 2.6).fill(M1);
      c.circle(8, y, 1.1).fill(0xffb050);
    }
    c.roundRect(-3.5, -5.5, 8, 11, 1.5).stroke({ width: 0.8, color: 0x000000, alpha: 0.5 });
  },
  turretOff: 0,
  rotor(c) {
    c.rect(-0.7, -4, 1.4, 8).fill(M4);
    c.circle(0, 0, 1.2).fill(HL);
  },
  rotorX: -8, rotorY: 0, rotorSpeed: 3,
};

/** Esminets: uzun korpus, ko'prik, mo'ri, ikki stvolli to'p minorasi. */
const destroyer: Spec = {
  muzzleLen: 15,
  body(c, p) {
    hull(c, 44, 14, M2);
    c.rect(-18, -5.5, 30, 11).fill({ color: M3, alpha: 0.4 });
    bevel(c, -14, -4.5, 13, 9, 2, p.main);
    c.rect(-5, -3, 3, 6).fill(GLASS);
    c.circle(-16, 0, 3).fill(M1);
    c.circle(-16, 0, 1.8).fill(M0);
    c.rect(12, -1, 4, 2).fill(p.dark);
  },
  turret(c, p) {
    c.circle(0, 0, 5.5).fill(p.deep);
    c.circle(0, 0, 4.6).fill(p.dark);
    for (const y of [-4.2, 4.2]) barrel(c, 2, y, 13, 2.2);
    c.rect(1.5, -5.4, 3, 10.8).fill(M2);
    c.circle(-1.2, -1.2, 1.8).fill({ color: 0xffffff, alpha: 0.18 });
  },
  turretOff: 0,
};

/** Raketa kreyseri: keng korpus, vertikal pusk kataklari, uch stvolli raketa bloki. */
const missileCruiser: Spec = {
  muzzleLen: 11,
  body(c, p) {
    hull(c, 48, 15, M2);
    // pusk kataklari
    for (let x = -20; x < -6; x += 3.5)
      for (const y of [-4.5, 1]) c.rect(x, y, 2.6, 3.4).fill(M0);
    bevel(c, -4, -5, 12, 10, 2, p.main);
    c.rect(5, -3, 2.5, 6).fill(GLASS);
    c.rect(-22, -6, 20, 1.2).fill(p.dark);
  },
  turret(c, p) {
    c.roundRect(-4, -8, 10, 16, 2).fill(p.dark);
    for (const y of [-5.4, 0, 5.4]) {
      c.rect(2, y - 1.4, 8, 2.8).fill(M1);
      c.circle(10, y, 1.2).fill(0xffb050);
    }
    c.roundRect(-4, -8, 10, 16, 2).stroke({ width: 0.8, color: 0x000000, alpha: 0.5 });
  },
  turretOff: 0,
  rotor(c) {
    c.rect(-0.8, -5, 1.6, 10).fill(M4);
    c.circle(0, 0, 1.4).fill(HL);
  },
  rotorX: -1, rotorY: 0, rotorSpeed: 2.5,
};

/** Linkor: eng katta korpus, ikki mo'ri, ustqurma, uch stvolli og'ir minora. */
const battleship: Spec = {
  muzzleLen: 22,
  body(c, p) {
    hull(c, 56, 19, M2);
    c.rect(-24, -7.5, 40, 15).fill({ color: M3, alpha: 0.35 });
    for (let x = -22; x < 14; x += 6) c.rect(x, -7.5, 1, 15).fill({ color: M1, alpha: 0.6 });
    bevel(c, -16, -6, 14, 12, 2, p.main);
    c.rect(-6, -4, 3, 8).fill(GLASS);
    for (const x of [-22, -12]) {
      c.circle(x, 0, 3.4).fill(M1);
      c.circle(x, 0, 2).fill(M0);
    }
    // orqa yordamchi minora
    c.circle(-25, 0, 3.2).fill(p.dark);
    c.rect(-25, -0.8, -5, 1.6).fill(M1);
  },
  turret(c, p) {
    c.roundRect(-6, -9, 13, 18, 3).fill(p.deep);
    c.roundRect(-5, -8, 11, 16, 2.5).fill(p.dark);
    for (const y of [-6.1, 0, 6.1]) barrel(c, 4, y, 18, 2.6);
    c.rect(3, -8.5, 3, 17).fill(M2);
    c.circle(-2, -3, 2.4).fill({ color: 0xffffff, alpha: 0.16 });
  },
  turretOff: 0,
};

/** Kema zavodi (3x3, suvda): ikki pirs, markazda quruq dok va qurilayotgan korpus, aylanuvchi kran. */
const shipyard: Spec = {
  body(c, p, s) {
    const h = s / 2 - 1;
    // pirslar va dok devorlari
    for (const y of [-h, h - 12]) {
      bevel(c, -h, y, h * 2, 12, 2, M2);
      for (let x = -h + 6; x < h; x += 10) c.rect(x, y + 2, 2, 8).fill({ color: M1, alpha: 0.8 });
    }
    c.rect(-h, -h + 12, 10, h * 2 - 24).fill(M1);
    c.rect(-h, -h + 12, 10, h * 2 - 24).stroke({ width: 1, color: 0x000000, alpha: 0.5 });
    // quruq dok
    c.rect(-h + 10, -h + 12, h * 2 - 10, h * 2 - 24).fill({ color: 0x0f2a3a, alpha: 0.75 });
    for (let x = -h + 16; x < h - 4; x += 8) c.rect(x, -3, 4, 6).fill({ color: M1, alpha: 0.7 });
    // qurilayotgan korpus siluet
    c.poly([-h + 16, -9, h - 22, -9, h - 8, 0, h - 22, 9, -h + 16, 9]).stroke({ width: 1.4, color: p.light, alpha: 0.7 });
    // jamoa belgilari va chiroqlar
    c.rect(-h, -h, 30, 4).fill(p.main);
    c.rect(-h, h - 4, 30, 4).fill(p.main);
    for (let i = 0; i < 3; i++) {
      c.poly([h - 10 - i * 7, -h, h - 6 - i * 7, -h, h - 9 - i * 7, -h + 4, h - 13 - i * 7, -h + 4]).fill(HAZARD);
      c.poly([h - 10 - i * 7, h, h - 6 - i * 7, h, h - 9 - i * 7, h - 4, h - 13 - i * 7, h - 4]).fill(HAZARD);
    }
    c.circle(-h + 5, -h + 18, 4).fill(M2);
  },
  rotor(c, p) {
    // portal kran: strela
    c.rect(-2, -2, 30, 4).fill(HAZARD);
    for (let x = 2; x < 28; x += 5) c.moveTo(x, -2).lineTo(x + 2.5, 2).stroke({ width: 0.8, color: M0 });
    c.rect(-2, -2, 30, 4).stroke({ width: 0.8, color: 0x000000, alpha: 0.6 });
    c.circle(0, 0, 4.5).fill(p.dark);
    c.circle(0, 0, 2).fill(M4);
  },
  rotorX: -42, rotorY: -24, rotorSpeed: 0.35,
  lights(c) {
    for (const [x, y] of [[44, -44], [44, 44], [-44, 44]]) c.circle(x, y, 1.8).fill(0xffd27a);
  },
};

const shipyardT2: Spec = {
  ...shipyard,
  body(c, p, s) {
    shipyard.body(c, p, s);
    const h = s / 2 - 1;
    for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) c.poly([sx * h, sy * h, sx * (h - 9), sy * h, sx * h, sy * (h - 9)]).fill(HAZARD);
    c.circle(h - 6, -h + 18, 4).fill(M2);
    c.circle(h - 6, h - 18, 4).fill(M2);
  },
  rotorSpeed: 0.45,
};

const shipyardT3: Spec = {
  ...shipyard,
  body(c, p, s) {
    shipyardT2.body(c, p, s);
    const h = s / 2 - 1;
    goldCorners(c, h, 8);
    c.rect(-h + 10, -h + 12, h * 2 - 10, h * 2 - 24).stroke({ width: 1.4, color: GOLD, alpha: 0.85 });
  },
  rotorSpeed: 0.55,
};

/** Lazer qalqon tanki: g'ildirakli shassi, gumbazsimon qalqon emitteri. */
const pdTank: Spec = {
  muzzleLen: 8,
  body(c, p) {
    treads(c, -11, -9.5, 22, 4.5);
    treads(c, -11, 5, 22, 4.5);
    bevel(c, -10, -5.5, 20, 11, 3, p.main);
    c.rect(-9, -1, 4, 2).fill(0x7ff3ff);
  },
  turret(c, p) {
    c.circle(0, 0, 6.5).fill(p.deep);
    c.circle(0, 0, 5.5).fill(p.dark);
    c.circle(0, 0, 4).stroke({ width: 1.2, color: 0x9ff6ff, alpha: 0.8 });
    c.rect(2, -1, 7, 2).fill(M1);
    c.circle(8.5, 0, 1.6).fill(0xc8fbff);
    c.circle(0, 0, 2).fill(GLASS);
  },
};

/** Razvedka droni: X ramali kvadrokopter, markaziy kamera. */
const drone: Spec = {
  body(c, p) {
    c.moveTo(-6, -6).lineTo(6, 6).moveTo(6, -6).lineTo(-6, 6).stroke({ width: 2.2, color: M2 });
    for (const [x, y] of [[-6, -6], [6, -6], [6, 6], [-6, 6]]) c.circle(x, y, 1.8).fill(M1);
    c.roundRect(-3.5, -3, 7, 6, 2).fill(p.main);
    c.roundRect(-3.5, -3, 7, 6, 2).stroke({ width: 0.8, color: 0x000000, alpha: 0.5 });
    c.circle(3, 0, 1.5).fill(GLASS);
    // aylanayotgan parraklar (xira disklar)
    for (const [x, y] of [[-6, -6], [6, -6], [6, 6], [-6, 6]]) {
      c.circle(x, y, 4.2).fill({ color: 0xc8d0da, alpha: 0.2 });
      c.circle(x, y, 4.2).stroke({ width: 0.6, color: M4, alpha: 0.5 });
    }
  },
  lights(c) {
    c.circle(-3, 0, 1).fill(0xff5a4a);
  },
};

/** Yuk samolyoti: keng fyuzelyaj, to'g'ri qanot, to'rt dvigatel, orqa rampa. */
const transport: Spec = {
  body(c, p) {
    const wing = [4, -19, 7, -19, 4, 19, 1, 19];
    c.poly([2, -20, 7, -20, 6, 20, 2, 20]).fill(p.dark);
    c.poly(wing).fill(p.main);
    c.poly([2, -20, 7, -20, 6, 20, 2, 20]).stroke({ width: 1, color: 0x000000, alpha: 0.5 });
    for (const y of [-14, -7, 7, 14]) {
      c.roundRect(3, y - 1.6, 7, 3.2, 1.4).fill(M1);
      c.circle(10, y, 1.2).fill(M3);
    }
    // dum
    c.poly([-14, -8, -11, -8, -10, 8, -14, 8]).fill(p.dark);
    // fyuzelyaj
    c.roundRect(-16, -4.2, 32, 8.4, 4).fill(M2);
    c.roundRect(-15, -3.6, 30, 3, 2).fill({ color: 0xffffff, alpha: 0.12 });
    c.roundRect(-16, -4.2, 32, 8.4, 4).stroke({ width: 1, color: 0x000000, alpha: 0.55 });
    c.rect(-5, -4.2, 3, 8.4).fill(p.main);
    c.rect(-15, -2.5, 3, 5).fill(HAZARD);
    c.ellipse(13, 0, 2.6, 2.2).fill(GLASS);
  },
};

/** Noma'lum ta'riflar uchun zaxira ko'rinish (modlar). */
const genericBuilding: Spec = {
  body(c, p, s) {
    const h = s / 2 - 1;
    foundation(c, h);
    bevel(c, -h + 4, -h + 4, h * 2 - 8, h * 2 - 8, 3, M2);
    c.circle(0, 0, h * 0.4).fill(p.main);
  },
};
const genericUnit: Spec = {
  body(c, p) {
    c.circle(0, 0, 8).fill(p.main);
    c.circle(0, 0, 8).stroke({ width: 1, color: 0x000000, alpha: 0.5 });
    c.poly([10, 0, 4, -4, 4, 4]).fill(p.light);
  },
};

export const SPECS: Record<string, Spec> = {
  hq, extractor, extractor_t2: extractorT2, factory_land: factoryLand, factory_air: factoryAir, lab, repair_bay: repairBay, turret, aa_turret: aaTurret, wall,
  turret_t2: turretT2, aa_turret_t2: aaTurretT2, mint, mint_t2: mintT2,
  extractor_t3: extractorT3, turret_t3: turretT3, aa_turret_t3: aaTurretT3, mint_t3: mintT3,
  hq_t2: hqT2, hq_t3: hqT3, repair_bay_t2: repairBayT2, repair_bay_t3: repairBayT3,
  factory_land_t2: factoryLandT2, factory_land_t3: factoryLandT3, factory_air_t2: factoryAirT2, factory_air_t3: factoryAirT3,
  flame_tank: flameTank, laser_tank: laserTank, missile_tank: missileTank, mammoth,
  heavy_gunship: heavyGunship, heavy_bomber: heavyBomber,
  builder, scout, light_tank: lightTank, heavy_tank: heavyTank, artillery, aa_truck: aaTruck, hover,
  gunship, bomber, interceptor, titan,
  laser_turret: laserTurret, nuke_silo: nukeSilo, anti_nuke: antiNuke,
  shipyard, shipyard_t2: shipyardT2, shipyard_t3: shipyardT3,
  patrol_boat: patrolBoat, frigate, destroyer, missile_cruiser: missileCruiser, battleship, pd_tank: pdTank, drone, transport,
};

export function specOf(defId: string, building: boolean): Spec {
  return SPECS[defId] ?? (building ? genericBuilding : genericUnit);
}

// ------------------------------------------------------------------ kontekst keshi

const cache = new Map<string, GraphicsContext>();

export type Part = 'body' | 'turret' | 'rotor' | 'lights';

/** (defId, jamoa, qism) uchun bo'lishiladigan kontekst. size — bino o'lchami tile'da (birlik: 0). */
export function ctxFor(defId: string, team: number, part: Part, building: boolean, size: number): GraphicsContext | null {
  const key = `${defId}|${team}|${part}`;
  let c = cache.get(key);
  if (c) return c;
  const spec = specOf(defId, building);
  const fn = spec[part];
  if (!fn) return null;
  c = new GraphicsContext();
  fn(c, teamPal(team), size * TILE_PX);
  cache.set(key, c);
  return c;
}

/** Qurilish iskala ko'rinishi (o'lcham va jamoa bo'yicha). */
export function scaffoldCtx(size: number, team: number): GraphicsContext {
  const key = `#scaf|${size}|${team}`;
  let c = cache.get(key);
  if (c) return c;
  c = new GraphicsContext();
  const p = teamPal(team);
  const s = size * TILE_PX;
  const h = s / 2;
  c.rect(-h, -h, s, s).fill({ color: M0, alpha: 0.55 });
  // diagonal shtrixlar
  const step = 7;
  for (let t = step; t < s * 2; t += step) {
    const x1 = t < s ? -h + t : h, y1 = t < s ? -h : -h + (t - s);
    const x2 = t < s ? -h : -h + (t - s), y2 = t < s ? -h + t : h;
    c.moveTo(x1, y1).lineTo(x2, y2);
  }
  c.stroke({ width: 1.2, color: HAZARD, alpha: 0.4 });
  // rama va ustunlar
  c.rect(-h + 1, -h + 1, s - 2, s - 2).stroke({ width: 1.5, color: mix(p.main, 0xffffff, 0.2), alpha: 0.85 });
  if (size > 1) {
    c.moveTo(-h + 1, 0).lineTo(h - 1, 0).moveTo(0, -h + 1).lineTo(0, h - 1).stroke({ width: 1, color: M4, alpha: 0.5 });
  }
  for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
    c.rect(sx * (h - 2.5) - 2.5, sy * (h - 2.5) - 2.5, 5, 5).fill(M4);
    c.rect(sx * (h - 2.5) - 2.5, sy * (h - 2.5) - 2.5, 5, 5).stroke({ width: 1, color: M0 });
  }
  cache.set(key, c);
  return c;
}

/** Titan oyoqlari: phase — yurish fazasi (radian), har kadr qayta chiziladi. */
export function drawTitanLegs(g: Graphics, phase: number): void {
  g.clear();
  const hips: Array<[number, number, number]> = [[8, -8, 0], [-8, 8, 0], [8, 8, Math.PI], [-8, -8, Math.PI]];
  for (const [hx, hy, off] of hips) {
    const sw = Math.sin(phase + off);
    const lift = Math.max(0, Math.cos(phase + off));
    const sx = Math.sign(hx), sy = Math.sign(hy);
    const fx = hx + sx * 13 + sw * 7;
    const fy = hy + sy * 14;
    const kx = (hx + fx) / 2 + sx * 5;
    const ky = (hy + fy) / 2 + sy * 2;
    g.moveTo(hx, hy).lineTo(kx, ky).lineTo(fx, fy).stroke({ width: 5, color: M1, cap: 'round', join: 'round' });
    g.moveTo(hx, hy).lineTo(kx, ky).lineTo(fx, fy).stroke({ width: 2.5, color: M3, cap: 'round', join: 'round' });
    g.circle(kx, ky, 2.6).fill(M2);
    const fr = 4 + lift * 1.2;
    g.roundRect(fx - fr, fy - fr * 0.8, fr * 2, fr * 1.6, 1.5).fill(M0);
    g.roundRect(fx - fr + 0.8, fy - fr * 0.8 + 0.6, fr * 2 - 1.6, 1.6, 0.8).fill({ color: M4, alpha: 0.6 });
  }
}
