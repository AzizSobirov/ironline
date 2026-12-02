import { Application, Container, Graphics } from 'pixi.js';
import { UNIT_DEFS } from '../sim/defs';
import type { SimEvent, Unit, World } from '../sim/world';
import { Camera, MILLI_TO_PX, TILE_PX } from './camera';

const TEAM_COLOR = [0x4aa3ff, 0xff5a4a];
const TEAM_DARK = [0x24578a, 0x8a2a22];

interface UnitView {
  root: Container;
  gfx: Graphics;
  hp: Graphics;
  sel: Graphics;
  angle: number;
}

interface Tracer { x1: number; y1: number; x2: number; y2: number; team: number; life: number }
interface Blast { x: number; y: number; team: number; life: number }
interface Ping { x: number; y: number; life: number }

export class Renderer {
  readonly app: Application;
  readonly cam = new Camera();
  private worldLayer = new Container();
  private terrain = new Graphics();
  private unitLayer = new Container();
  private fx = new Graphics();
  private overlay = new Graphics(); // ekran koordinatalarida (ramka)
  private views = new Map<number, UnitView>();
  private tracers: Tracer[] = [];
  private blasts: Blast[] = [];
  private pings: Ping[] = [];
  private box: { x0: number; y0: number; x1: number; y1: number } | null = null;

  private constructor(app: Application) {
    this.app = app;
    this.worldLayer.addChild(this.terrain, this.unitLayer, this.fx);
    app.stage.addChild(this.worldLayer, this.overlay);
  }

  static async create(host: HTMLElement): Promise<Renderer> {
    const app = new Application();
    await app.init({
      resizeTo: window,
      background: '#1a2230',
      antialias: true,
      resolution: Math.min(window.devicePixelRatio || 1, 2),
      autoDensity: true,
    });
    host.appendChild(app.canvas);
    const r = new Renderer(app);
    r.cam.resize(app.screen.width, app.screen.height);
    app.renderer.on('resize', (w: number, h: number) => r.cam.resize(w, h));
    return r;
  }

  // ------------------------------------------------------------------ dunyo

  setWorld(world: World): void {
    this.cam.setWorldSize(world.map.w * TILE_PX, world.map.h * TILE_PX);
    this.drawTerrain(world);
    for (const v of this.views.values()) v.root.destroy({ children: true });
    this.views.clear();
    this.tracers = [];
    this.blasts = [];
    this.pings = [];
  }

  private drawTerrain(world: World): void {
    const g = this.terrain;
    g.clear();
    const { w, h, blocked } = world.map;
    g.rect(0, 0, w * TILE_PX, h * TILE_PX).fill(0x34452f);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const n = (Math.imul(x, 73856093) ^ Math.imul(y, 19349663)) >>> 0;
        const px = x * TILE_PX;
        const py = y * TILE_PX;
        if (blocked[y * w + x] === 1) {
          g.rect(px, py, TILE_PX, TILE_PX).fill(0x4d5560);
          g.rect(px + 2, py + 2, TILE_PX - 4, TILE_PX - 6).fill(0x646e7b);
          g.rect(px + 2, py + TILE_PX - 4, TILE_PX - 4, 2).fill(0x39404a);
        } else {
          const v = n % 5;
          if (v === 0) g.rect(px, py, TILE_PX, TILE_PX).fill({ color: 0x41573a, alpha: 0.55 });
          else if (v === 1) g.rect(px, py, TILE_PX, TILE_PX).fill({ color: 0x2c3c28, alpha: 0.45 });
          if (n % 23 === 0) g.circle(px + 8 + (n % 16), py + 10 + ((n >> 5) % 12), 2).fill({ color: 0x24331f, alpha: 0.7 });
        }
      }
    }
  }

  // ----------------------------------------------------------- kuzatuvchilar

  /** Render uchun interpolyatsiya qilingan joy (piksel). */
  unitPx(u: Unit, alpha: number): { x: number; y: number } {
    return {
      x: (u.px + (u.x - u.px) * alpha) * MILLI_TO_PX,
      y: (u.py + (u.y - u.py) * alpha) * MILLI_TO_PX,
    };
  }

  pickUnit(world: World, wx: number, wy: number, radiusPx: number, team: number, alpha: number): Unit | null {
    let best: Unit | null = null;
    let bestD = radiusPx * radiusPx;
    for (const u of world.units) {
      if (u.team !== team) continue;
      const p = this.unitPx(u, alpha);
      const d = (p.x - wx) ** 2 + (p.y - wy) ** 2;
      if (d <= bestD) {
        bestD = d;
        best = u;
      }
    }
    return best;
  }

  unitsInScreenRect(world: World, x0: number, y0: number, x1: number, y1: number, team: number, alpha: number): number[] {
    const a = this.cam.screenToWorld(Math.min(x0, x1), Math.min(y0, y1));
    const b = this.cam.screenToWorld(Math.max(x0, x1), Math.max(y0, y1));
    const out: number[] = [];
    for (const u of world.units) {
      if (u.team !== team) continue;
      const p = this.unitPx(u, alpha);
      if (p.x >= a.x && p.x <= b.x && p.y >= a.y && p.y <= b.y) out.push(u.id);
    }
    return out;
  }

  private makeView(u: Unit): UnitView {
    const def = UNIT_DEFS[u.kind];
    const heavy = u.kind === 'heavy';
    const L = heavy ? 13 : 10;
    const Wd = heavy ? 10 : 7;
    const gfx = new Graphics();
    // zanjirlar
    gfx.roundRect(-L, -Wd - 1, L * 2, 4, 1).fill(0x1b1f26);
    gfx.roundRect(-L, Wd - 3, L * 2, 4, 1).fill(0x1b1f26);
    // korpus
    gfx.roundRect(-L + 1, -Wd + 1, L * 2 - 2, Wd * 2 - 2, 3).fill(TEAM_COLOR[u.team]);
    gfx.roundRect(-L + 1, -Wd + 1, L * 2 - 2, Wd * 2 - 2, 3).stroke({ width: 1.5, color: TEAM_DARK[u.team] });
    // minora va stvol
    gfx.rect(0, heavy ? -2.5 : -1.5, heavy ? 17 : 14, heavy ? 5 : 3).fill(0x20252d);
    gfx.circle(0, 0, heavy ? 6.5 : 5).fill(TEAM_DARK[u.team]);
    gfx.circle(0, 0, heavy ? 6.5 : 5).stroke({ width: 1, color: 0x10141a });

    const root = new Container();
    const hp = new Graphics();
    const sel = new Graphics();
    sel.circle(0, 0, (def.radius * MILLI_TO_PX) + 7).stroke({ width: 1.5, color: 0x7dff9a, alpha: 0.95 });
    sel.visible = false;
    root.addChild(sel, gfx, hp);
    this.unitLayer.addChild(root);
    return { root, gfx, hp, sel, angle: u.team === 0 ? -Math.PI / 4 : (3 * Math.PI) / 4 };
  }

  // -------------------------------------------------------------- hodisalar

  addEvents(events: SimEvent[]): void {
    for (const e of events) {
      if (e.type === 'shot') {
        this.tracers.push({
          x1: e.x1 * MILLI_TO_PX, y1: e.y1 * MILLI_TO_PX,
          x2: e.x2 * MILLI_TO_PX, y2: e.y2 * MILLI_TO_PX,
          team: e.team, life: 1,
        });
      } else {
        this.blasts.push({ x: e.x * MILLI_TO_PX, y: e.y * MILLI_TO_PX, team: e.team, life: 1 });
      }
    }
    if (this.tracers.length > 400) this.tracers.splice(0, this.tracers.length - 400);
  }

  addPing(wx: number, wy: number): void {
    this.pings.push({ x: wx, y: wy, life: 1 });
  }

  setBox(rect: { x0: number; y0: number; x1: number; y1: number } | null): void {
    this.box = rect;
  }

  // ------------------------------------------------------------------ kadr

  update(world: World, alpha: number, selection: Set<number>, dtMs: number): void {
    const cam = this.cam;
    this.worldLayer.scale.set(cam.zoom);
    this.worldLayer.position.set(cam.viewW / 2 - cam.cx * cam.zoom, cam.viewH / 2 - cam.cy * cam.zoom);

    // yo'q bo'lgan birliklar view'larini olib tashlash
    const alive = new Set<number>();
    for (const u of world.units) alive.add(u.id);
    for (const [id, v] of this.views) {
      if (!alive.has(id)) {
        v.root.destroy({ children: true });
        this.views.delete(id);
      }
    }

    for (const u of world.units) {
      let v = this.views.get(u.id);
      if (!v) {
        v = this.makeView(u);
        this.views.set(u.id, v);
      }
      const p = this.unitPx(u, alpha);
      v.root.position.set(p.x, p.y);

      if (u.fx !== 0 || u.fy !== 0) {
        const target = Math.atan2(u.fy, u.fx);
        let diff = target - v.angle;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        v.angle += diff * Math.min(1, dtMs / 90);
      }
      v.gfx.rotation = v.angle;

      const isSel = selection.has(u.id);
      v.sel.visible = isSel;
      const maxHp = UNIT_DEFS[u.kind].hp;
      v.hp.clear();
      if (isSel || u.hp < maxHp) {
        const bw = 22;
        const by = -(UNIT_DEFS[u.kind].radius * MILLI_TO_PX) - 11;
        v.hp.rect(-bw / 2, by, bw, 3).fill({ color: 0x000000, alpha: 0.65 });
        const frac = Math.max(0, u.hp / maxHp);
        const col = frac > 0.5 ? 0x62e07a : frac > 0.25 ? 0xf0c040 : 0xf05a4a;
        v.hp.rect(-bw / 2, by, bw * frac, 3).fill(col);
      }
    }

    this.drawEffects(dtMs);
    this.drawOverlay();
  }

  private drawEffects(dtMs: number): void {
    const g = this.fx;
    g.clear();
    const dt = dtMs / 1000;

    for (const t of this.tracers) {
      t.life -= dt / 0.14;
      if (t.life <= 0) continue;
      g.moveTo(t.x1, t.y1).lineTo(t.x2, t.y2).stroke({ width: 1.6, color: t.team === 0 ? 0x9fd2ff : 0xffb09a, alpha: t.life });
      g.circle(t.x2, t.y2, 2 + (1 - t.life) * 4).fill({ color: 0xffe9a8, alpha: t.life * 0.8 });
    }
    this.tracers = this.tracers.filter((t) => t.life > 0);

    for (const b of this.blasts) {
      b.life -= dt / 0.55;
      if (b.life <= 0) continue;
      const k = 1 - b.life;
      g.circle(b.x, b.y, 6 + k * 18).fill({ color: 0xffb347, alpha: b.life * 0.65 });
      g.circle(b.x, b.y, 3 + k * 10).fill({ color: 0xfff1b8, alpha: b.life * 0.9 });
      g.circle(b.x, b.y, 8 + k * 22).stroke({ width: 2, color: 0x2a2a2a, alpha: b.life * 0.5 });
    }
    this.blasts = this.blasts.filter((b) => b.life > 0);

    for (const p of this.pings) {
      p.life -= dt / 0.6;
      if (p.life <= 0) continue;
      g.circle(p.x, p.y, 4 + (1 - p.life) * 14).stroke({ width: 2, color: 0x7dff9a, alpha: p.life });
    }
    this.pings = this.pings.filter((p) => p.life > 0);
  }

  private drawOverlay(): void {
    const g = this.overlay;
    g.clear();
    if (!this.box) return;
    const x = Math.min(this.box.x0, this.box.x1);
    const y = Math.min(this.box.y0, this.box.y1);
    const w = Math.abs(this.box.x1 - this.box.x0);
    const h = Math.abs(this.box.y1 - this.box.y0);
    g.rect(x, y, w, h).fill({ color: 0x7dff9a, alpha: 0.12 });
    g.rect(x, y, w, h).stroke({ width: 1, color: 0x7dff9a, alpha: 0.9 });
  }
}
