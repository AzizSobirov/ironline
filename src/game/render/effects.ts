// Effektlar: zarrachalar (tutun, olov, siniqlar), chaqnashlar, halqalar, nurlar, belgilar va
// kuyish izlari. Hammasi bir nechta Graphics'ga har kadr chiziladi; sonlari cheklangan.
import { Container, Graphics } from 'pixi.js';
import { teamPal } from './palette';

const MAX_PARTICLES = 900;
const MAX_FLASHES = 160;
const MAX_RINGS = 120;
const MAX_BEAMS = 160;
const MAX_DECALS = 90;
const MAX_PINGS = 24;

const enum PK {
  Smoke,
  Fire,
  Debris,
  Spark,
  Trail,
  Plus,
}

interface Particle {
  k: PK;
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number; // 1 -> 0
  rate: number; // 1/s
  size: number;
  color: number;
  rot: number;
}

interface Flash { x: number; y: number; r: number; life: number; rate: number; color: number; delay: number }
interface Ring { x: number; y: number; r0: number; r1: number; life: number; rate: number; color: number; width: number; delay: number }
interface Beam { x1: number; y1: number; x2: number; y2: number; life: number; rate: number; color: number; core: number; width: number }
interface Ping { x: number; y: number; life: number; color: number }
interface Decal { x: number; y: number; r: number; rot: number; a: number }

export class Effects {
  /** Yer sathidagi izlar (birliklar ostida). */
  readonly decalLayer = new Graphics();
  /** Asosiy effektlar (birliklar ustida). */
  readonly layer = new Container();
  private low = new Graphics(); // tutun (pastroq)
  private high = new Graphics(); // olov, chaqnash, nurlar
  private pingG = new Graphics();
  private parts: Particle[] = [];
  private flashes: Flash[] = [];
  private rings: Ring[] = [];
  private beams: Beam[] = [];
  private pings: Ping[] = [];
  private decals: Decal[] = [];
  private decalsDirty = false;

  constructor() {
    this.layer.addChild(this.low, this.high, this.pingG);
  }

  clear(): void {
    this.parts = [];
    this.flashes = [];
    this.rings = [];
    this.beams = [];
    this.pings = [];
    this.decals = [];
    this.decalsDirty = true;
  }

  get particleCount(): number {
    return this.parts.length;
  }

  // ------------------------------------------------------------------ chiqaruvchilar

  private part(k: PK, x: number, y: number, vx: number, vy: number, dur: number, size: number, color: number): void {
    if (this.parts.length >= MAX_PARTICLES) {
      // eng eski zarrachani almashtirish
      this.parts.shift();
    }
    this.parts.push({ k, x, y, vx, vy, life: 1, rate: 1 / dur, size, color, rot: Math.random() * 6.28 });
  }

  smoke(x: number, y: number, size: number, dark = true): void {
    const c = dark ? (Math.random() < 0.5 ? 0x3c3a38 : 0x53504c) : 0x9a9a98;
    this.part(PK.Smoke, x + (Math.random() - 0.5) * 4, y, (Math.random() - 0.5) * 6 + 4, -8 - Math.random() * 8, 1.1 + Math.random() * 0.6, size, c);
  }

  fire(x: number, y: number, size: number): void {
    this.part(PK.Fire, x + (Math.random() - 0.5) * size, y + (Math.random() - 0.5) * size, (Math.random() - 0.5) * 5, -10, 0.35 + Math.random() * 0.2, size * 0.6, Math.random() < 0.5 ? 0xff8a3a : 0xffc04a);
  }

  /** Olov oqimi: (x1,y1) dan (x2,y2) ga uchuvchi bir nechta olov zarrasi + biroz tutun. Arzon. */
  flame(x1: number, y1: number, x2: number, y2: number): void {
    if (this.parts.length > MAX_PARTICLES * 0.85) return;
    const dx = x2 - x1, dy = y2 - y1;
    const len = Math.hypot(dx, dy) || 1;
    const ux = dx / len, uy = dy / len;
    const n = this.parts.length > MAX_PARTICLES * 0.6 ? 2 : 4;
    for (let i = 0; i < n; i++) {
      const t = 0.08 + Math.random() * 0.5;
      const sp = len * (0.9 + Math.random() * 0.8);
      const j = (Math.random() - 0.5) * 0.35;
      const vx = (ux - uy * j) * sp, vy = (uy + ux * j) * sp;
      const r = Math.random();
      const col = r < 0.35 ? 0xffe27a : r < 0.75 ? 0xffa23a : 0xff6a2a;
      this.part(PK.Fire, x1 + dx * t, y1 + dy * t, vx, vy, 0.22 + Math.random() * 0.16, 2.2 + t * 5 + Math.random() * 1.5, col);
    }
    if (Math.random() < 0.3) this.smoke(x2 + (Math.random() - 0.5) * 6, y2 + (Math.random() - 0.5) * 6, 3 + Math.random() * 2, true);
  }

  trail(x: number, y: number): void {
    if (this.parts.length > MAX_PARTICLES * 0.8) return;
    this.part(PK.Trail, x, y, 0, 0, 0.45, 1.8, 0xcfcfcf);
  }

  spark(x: number, y: number, n: number, color = 0xffd27a): void {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const s = 30 + Math.random() * 70;
      this.part(PK.Spark, x, y, Math.cos(a) * s, Math.sin(a) * s, 0.18 + Math.random() * 0.15, 1, color);
    }
  }

  muzzle(x: number, y: number, r: number, color = 0xffe7a0): void {
    if (this.flashes.length >= MAX_FLASHES) this.flashes.shift();
    this.flashes.push({ x, y, r, life: 1, rate: 1 / 0.08, color, delay: 0 });
  }

  beam(x1: number, y1: number, x2: number, y2: number, team: number, laser: boolean): void {
    if (this.beams.length >= MAX_BEAMS) this.beams.shift();
    const p = teamPal(team);
    if (laser) {
      this.beams.push({ x1, y1, x2, y2, life: 1, rate: 1 / 0.22, color: p.light, core: 0xffffff, width: 3 });
    } else {
      this.beams.push({ x1, y1, x2, y2, life: 1, rate: 1 / 0.09, color: 0xfff0b0, core: 0xfff0b0, width: 1.1 });
    }
  }

  /** Portlash. size — piksel radiusi. delay — soniya. */
  explosion(x: number, y: number, size: number, delay = 0, debris = true): void {
    if (this.flashes.length < MAX_FLASHES) {
      this.flashes.push({ x, y, r: size * 0.9, life: 1, rate: 1 / 0.16, color: 0xfff4c8, delay });
      this.flashes.push({ x, y, r: size * 1.1, life: 1, rate: 1 / 0.45, color: 0xff8a32, delay });
    }
    if (this.rings.length < MAX_RINGS) {
      this.rings.push({ x, y, r0: size * 0.4, r1: size * 1.6, life: 1, rate: 1 / 0.4, color: 0xffd9a0, width: Math.max(1, size * 0.12), delay });
    }
    if (delay > 0) return; // kechiktirilgan portlashlar uchun zarrachalar soddalashtirilgan
    const nFire = Math.min(10, 2 + (size / 4) | 0);
    for (let i = 0; i < nFire; i++) this.fire(x, y, size * 0.7);
    const nSmoke = Math.min(8, 1 + (size / 6) | 0);
    for (let i = 0; i < nSmoke; i++) {
      const a = Math.random() * Math.PI * 2;
      const d = Math.random() * size * 0.5;
      this.part(PK.Smoke, x + Math.cos(a) * d, y + Math.sin(a) * d, Math.cos(a) * 10, Math.sin(a) * 10 - 6, 1.2 + Math.random() * 0.8, size * 0.45, 0x2e2c2a);
    }
    if (debris) {
      const nDeb = Math.min(12, (size / 3) | 0);
      for (let i = 0; i < nDeb; i++) {
        const a = Math.random() * Math.PI * 2;
        const s = 40 + Math.random() * size * 5;
        this.part(PK.Debris, x, y, Math.cos(a) * s, Math.sin(a) * s, 0.5 + Math.random() * 0.4, 1.2 + Math.random() * 1.8, Math.random() < 0.5 ? 0x2b2f35 : 0x55504a);
      }
    }
    this.spark(x, y, Math.min(8, 2 + (size / 5) | 0));
  }

  /** Ta'mirlash belgisi: yuqoriga suzib chiqadigan kichik yashil "+". */
  plus(x: number, y: number, color = 0x7dff9a): void {
    if (this.parts.length > MAX_PARTICLES * 0.85) return;
    this.part(PK.Plus, x, y, (Math.random() - 0.5) * 4, -14 - Math.random() * 6, 0.9, 2.4, color);
  }

  /** Kengayuvchi halqa (masalan, bino yangilanganda). */
  ring(x: number, y: number, r0: number, r1: number, color: number, dur = 0.5, width = 2): void {
    if (this.rings.length >= MAX_RINGS) return;
    this.rings.push({ x, y, r0, r1, life: 1, rate: 1 / dur, color, width, delay: 0 });
  }

  scorch(x: number, y: number, r: number): void {
    this.decals.push({ x, y, r, rot: Math.random() * 6.28, a: 0.5 });
    if (this.decals.length > MAX_DECALS) this.decals.shift();
    this.decalsDirty = true;
  }

  ping(x: number, y: number, kind: 'move' | 'attack' | 'build'): void {
    if (this.pings.length >= MAX_PINGS) this.pings.shift();
    const color = kind === 'attack' ? 0xff5a4a : kind === 'build' ? 0xf2c84b : 0x7dff9a;
    this.pings.push({ x, y, life: 1, color });
  }

  // ------------------------------------------------------------------ kadr

  update(dt: number, vx0: number, vy0: number, vx1: number, vy1: number): void {
    if (this.decalsDirty) this.redrawDecals();
    const lo = this.low, hi = this.high;
    lo.clear();
    hi.clear();
    const inView = (x: number, y: number, m: number): boolean => x >= vx0 - m && x <= vx1 + m && y >= vy0 - m && y <= vy1 + m;

    // zarrachalar
    let w = 0;
    const parts = this.parts;
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i];
      p.life -= dt * p.rate;
      if (p.life <= 0) continue;
      parts[w++] = p;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      if (!inView(p.x, p.y, 30)) continue;
      const t = p.life;
      switch (p.k) {
        case PK.Smoke: {
          const r = p.size * (1.6 - t * 0.9);
          lo.circle(p.x, p.y, r).fill({ color: p.color, alpha: t * 0.6 });
          break;
        }
        case PK.Trail:
          lo.circle(p.x, p.y, p.size * (1.5 - t * 0.5)).fill({ color: p.color, alpha: t * 0.35 });
          break;
        case PK.Fire:
          hi.circle(p.x, p.y, p.size * (0.5 + t * 0.6)).fill({ color: p.color, alpha: t * 0.85 });
          break;
        case PK.Debris: {
          p.vx *= 1 - dt * 3;
          p.vy *= 1 - dt * 3;
          p.rot += dt * 10;
          const s = p.size;
          const c = Math.cos(p.rot) * s, sn = Math.sin(p.rot) * s;
          hi.poly([p.x + c, p.y + sn, p.x - sn * 0.6, p.y + c * 0.6, p.x - c, p.y - sn]).fill({ color: p.color, alpha: Math.min(1, t * 2) });
          break;
        }
        case PK.Spark:
          hi.moveTo(p.x, p.y).lineTo(p.x - p.vx * 0.03, p.y - p.vy * 0.03).stroke({ width: 1, color: p.color, alpha: t });
          break;
        case PK.Plus: {
          const s = p.size;
          const a = Math.min(1, t * 2.5);
          hi.moveTo(p.x - s, p.y).lineTo(p.x + s, p.y).moveTo(p.x, p.y - s).lineTo(p.x, p.y + s)
            .stroke({ width: 1.3, color: p.color, alpha: a });
          break;
        }
      }
    }
    parts.length = w;

    // nurlar
    w = 0;
    for (const b of this.beams) {
      b.life -= dt * b.rate;
      if (b.life <= 0) continue;
      this.beams[w++] = b;
      const a = b.life;
      if (b.width > 2) {
        hi.moveTo(b.x1, b.y1).lineTo(b.x2, b.y2).stroke({ width: b.width * 3, color: b.color, alpha: a * 0.3, cap: 'round' });
        hi.moveTo(b.x1, b.y1).lineTo(b.x2, b.y2).stroke({ width: b.width, color: b.color, alpha: a * 0.9, cap: 'round' });
        hi.moveTo(b.x1, b.y1).lineTo(b.x2, b.y2).stroke({ width: b.width * 0.4, color: b.core, alpha: a, cap: 'round' });
        hi.circle(b.x2, b.y2, 4 + (1 - a) * 4).fill({ color: b.color, alpha: a * 0.6 });
      } else {
        // trasser: nishonga yaqin qisqa chiziq
        const k = 1 - a;
        const sx = b.x1 + (b.x2 - b.x1) * Math.max(0, k * 1.4 - 0.4);
        const sy = b.y1 + (b.y2 - b.y1) * Math.max(0, k * 1.4 - 0.4);
        hi.moveTo(sx, sy).lineTo(b.x2, b.y2).stroke({ width: b.width, color: b.color, alpha: a * 0.9 });
      }
    }
    this.beams.length = w;

    // chaqnashlar
    w = 0;
    for (const f of this.flashes) {
      if (f.delay > 0) {
        f.delay -= dt;
        this.flashes[w++] = f;
        continue;
      }
      f.life -= dt * f.rate;
      if (f.life <= 0) continue;
      this.flashes[w++] = f;
      if (!inView(f.x, f.y, f.r * 2)) continue;
      hi.circle(f.x, f.y, f.r * (0.6 + (1 - f.life) * 0.5)).fill({ color: f.color, alpha: f.life * 0.9 });
    }
    this.flashes.length = w;

    // halqalar
    w = 0;
    for (const r of this.rings) {
      if (r.delay > 0) {
        r.delay -= dt;
        this.rings[w++] = r;
        continue;
      }
      r.life -= dt * r.rate;
      if (r.life <= 0) continue;
      this.rings[w++] = r;
      const k = 1 - r.life;
      hi.circle(r.x, r.y, r.r0 + (r.r1 - r.r0) * (1 - (1 - k) * (1 - k))).stroke({ width: r.width * r.life, color: r.color, alpha: r.life * 0.6 });
    }
    this.rings.length = w;

    // buyruq belgilari
    const pg = this.pingG;
    pg.clear();
    w = 0;
    for (const p of this.pings) {
      p.life -= dt / 0.65;
      if (p.life <= 0) continue;
      this.pings[w++] = p;
      const k = 1 - p.life;
      pg.circle(p.x, p.y, 3 + k * 16).stroke({ width: 2, color: p.color, alpha: p.life });
      pg.circle(p.x, p.y, 2 + k * 6).stroke({ width: 1.2, color: p.color, alpha: p.life * 0.7 });
      if (k < 0.3) pg.circle(p.x, p.y, 2).fill({ color: p.color, alpha: 1 - k / 0.3 });
    }
    this.pings.length = w;
  }

  private redrawDecals(): void {
    this.decalsDirty = false;
    const g = this.decalLayer;
    g.clear();
    for (const d of this.decals) {
      g.circle(d.x, d.y, d.r).fill({ color: 0x0c0b0a, alpha: d.a * 0.55 });
      g.circle(d.x, d.y, d.r * 0.6).fill({ color: 0x0c0b0a, alpha: d.a * 0.6 });
      for (let i = 0; i < 5; i++) {
        const a = d.rot + i * 1.25;
        const l = d.r * (1.1 + ((i * 37) % 5) * 0.08);
        g.moveTo(d.x + Math.cos(a) * d.r * 0.5, d.y + Math.sin(a) * d.r * 0.5)
          .lineTo(d.x + Math.cos(a) * l, d.y + Math.sin(a) * l)
          .stroke({ width: Math.max(1, d.r * 0.12), color: 0x0c0b0a, alpha: d.a * 0.5 });
      }
    }
  }
}
