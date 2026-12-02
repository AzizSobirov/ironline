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

const hq: Spec = {
  body(c, p, s) {
    const h = s / 2 - 1;
    foundation(c, h);
    // to'rt burchakdagi ustunlar bilan ulovchi rama
    c.moveTo(-34, -34).lineTo(34, 34).moveTo(34, -34).lineTo(-34, 34).stroke({ width: 5, color: M2 });
    c.regularPoly(0, 0, 38, 8, Math.PI / 8).fill(p.deep);
    c.regularPoly(0, 0, 35, 8, Math.PI / 8).fill(p.dark);
    c.regularPoly(0, 0, 30, 8, Math.PI / 8).fill(p.main);
    c.regularPoly(-1.5, -1.5, 27, 8, Math.PI / 8).fill({ color: 0xffffff, alpha: 0.12 });
    c.regularPoly(0, 0, 30, 8, Math.PI / 8).stroke({ width: 1, color: 0x000000, alpha: 0.5 });
    // panel chiziqlari
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
      c.moveTo(Math.cos(a) * 18, Math.sin(a) * 18).lineTo(Math.cos(a) * 29, Math.sin(a) * 29)
        .stroke({ width: 1, color: p.deep, alpha: 0.6 });
    }
    // markaziy gumbaz
    c.circle(0, 0, 17).fill(M1);
    c.circle(0, 0, 15).fill(M2);
    c.circle(0, 0, 17).stroke({ width: 1.5, color: 0x000000, alpha: 0.5 });
    // burchak ustunlari
    for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      c.circle(sx * 36, sy * 36, 7.5).fill(M1);
      c.circle(sx * 36, sy * 36, 6).fill(M3);
      c.circle(sx * 36 - 1.5, sy * 36 - 1.5, 3).fill({ color: 0xffffff, alpha: 0.25 });
      c.circle(sx * 36, sy * 36, 2.2).fill(p.light);
    }
    // antenna va kichik bloklar
    c.rect(18, -40, 14, 6).fill(M2);
    c.rect(-32, 34, 14, 6).fill(M2);
    c.circle(25, -37, 1.5).fill(p.light);
  },
  turret(c, p) {
    c.circle(0, 0, 10).fill(p.deep);
    c.circle(0, 0, 8.5).fill(p.dark);
    c.circle(-2, -2, 4).fill({ color: 0xffffff, alpha: 0.18 });
    barrel(c, 6, -3, 13, 2.4);
    barrel(c, 6, 3, 13, 2.4);
    c.rect(4, -5, 5, 10).fill(M2);
  },
  rotor(c) {
    // radar antennasi
    c.rect(-0.8, -6, 1.6, 12).fill(M4);
    c.circle(0, 0, 1.6).fill(HL);
  },
  rotorX: 25, rotorY: -37, rotorSpeed: 2,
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

const builder: Spec = {
  body(c, p) {
    for (const [x, y] of [[-6, -7], [6, -7], [-6, 7], [6, 7]]) wheel(c, x, y, 5, 3);
    bevel(c, -9, -6, 18, 12, 3, p.main);
    c.rect(-9, -6, 5, 12).fill(M2); // orqa yuk joyi
    c.roundRect(3, -4.5, 5, 9, 1.5).fill(GLASS);
    c.rect(4, -4, 1.4, 8).fill({ color: GLASS_HL, alpha: 0.6 });
    for (let i = 0; i < 3; i++) c.rect(-8.5, -5 + i * 4, 3.5, 1.6).fill(i % 2 ? HAZARD : M0);
  },
  turret(c, p) {
    c.circle(0, 0, 3.6).fill(M1);
    c.rect(0, -1.3, 10, 2.6).fill(M4);
    c.rect(0, -1.3, 10, 0.9).fill(HL);
    c.poly([10, -2.6, 12.5, -1.5, 12.5, 1.5, 10, 2.6]).fill(HAZARD);
    c.circle(0, 0, 2).fill(p.light);
  },
  turretOff: -3, tipLen: 12.5,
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
  builder, scout, light_tank: lightTank, heavy_tank: heavyTank, artillery, aa_truck: aaTruck, hover,
  gunship, bomber, interceptor, titan,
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
