// Pixi asosidagi render: relyef (bir marta), ob'ekt view'lari (id bo'yicha, hovuz bilan qayta
// ishlatiladi), snaryadlar, effektlar va tanlov/buyruq ustqatlamlari.
import { Application, Container, Graphics, Sprite, Texture } from 'pixi.js';
import { DEFS, type EntityDef } from '../sim/defs';
import type { Entity, Order, SimEvent, WorldView } from '../sim/types';
import type { PatrolPreview, Placement, RendererApi } from './api';
import { Camera, MILLI_TO_PX, TILE_PX } from './camera';
import { FOG_EXPLORED, FOG_VISIBLE, Fog } from './fog';
import { Effects } from './render/effects';
import { teamPal } from './render/palette';
import { ctxFor, drawTitanLegs, scaffoldCtx, specOf, type Spec } from './render/shapes';
import { TerrainView } from './render/terrain';

const MP = MILLI_TO_PX;
const SEL_OWN = 0x7dff9a;
const SEL_ENEMY = 0xff6a5a;
const SEL_OTHER = 0xf2c84b;
const PATROL_COL = 0x7ad7ff;
/** Ob'ekt qatlamlari shuncha render guruhga bo'linadi (har biri o'z indeks buferida, 65535 vertexdan kam). */
const BUCKETS = 8;
const bucket = (layer: Container, id: number): Container => layer.children[id % BUCKETS] as Container;
const HEAL_COL = 0x62e07a;
/** Patrul ko'rinishi bir vaqtda chiziladigan birliklar soni (shovqinni cheklash). */
const PATROL_DRAW_CAP = 40;
/** Hovuzda har kalit uchun saqlanadigan view'lar soni. */
const POOL_CAP = 24;

interface View {
  key: string;
  defId: string;
  team: number;
  building: boolean;
  air: boolean;
  spec: Spec;
  def: EntityDef;
  /** Piksel radiusi (bino uchun yarim o'lcham). */
  r: number;
  root: Container;
  body: Graphics;
  shadow: Graphics;
  turret: Graphics | null;
  rotor: Graphics | null;
  lights: Graphics | null;
  legs: Graphics | null;
  scaf: Graphics | null;
  bodyAng: number;
  turAng: number;
  complete: boolean | null;
  walk: number;
  legsDrawn: number;
  smokeT: number;
  sparkT: number;
  seen: number;
  phase: number;
}

/** Tumandagi dushman binosining "arvohi" (so'nggi ko'rilgan holat). */
interface MemoView {
  key: string;
  root: Container;
  body: Graphics;
  scaf: Graphics | null;
  complete: boolean | null;
  seen: number;
}

/** Tuman ustqatlami shaffofligi: o'rganilmagan / o'rganilgan / ko'rinadigan. */
const FOG_A_UNEXPLORED = 1;
const FOG_A_EXPLORED = 0.52;
/** Tuman rangi (RGB). */
const FOG_RGB = [5, 8, 11];

function angTo(cur: number, target: number, maxStep: number): number {
  let d = target - cur;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  if (Math.abs(d) <= maxStep) return target;
  return cur + Math.sign(d) * maxStep;
}

function defOf(id: string): EntityDef | undefined {
  return DEFS[id];
}

export class Renderer implements RendererApi {
  readonly app: Application;
  readonly cam = new Camera();

  private worldLayer = new Container();
  private terrain = new TerrainView();
  private fx = new Effects();
  private shadowLayer = new Container();
  private buildingLayer = new Container();
  private unitLayer = new Container();
  private airShadowLayer = new Container();
  private airLayer = new Container();
  private memoLayer = new Container(); // tumandagi dushman binolari arvohlari
  private dyn = new Graphics(); // snaryadlar, qurilish nurlari
  private ov = new Graphics(); // tanlov, HP, chiziqlar (dunyo koordinatalarida)
  private ghost = new Container();
  private ghostBody = new Graphics();
  private ghostTurret = new Graphics();
  private screenOv = new Graphics(); // ekran koordinatalarida (ramka)

  readonly fog = new Fog();
  private fogSprite = new Sprite();
  private fogCanvas: HTMLCanvasElement | null = null;
  private fogImg: ImageData | null = null;
  private fogTex: Texture | null = null;
  /** Har tile uchun maqsad va hozirgi shaffoflik (yumshoq o'tish uchun). */
  private fogTarget = new Float32Array(0);
  private fogShown = new Float32Array(0);
  private fogVer = -1;
  private fogSnap = true;
  private memoViews = new Map<number, MemoView>();
  private localTeam = 0;
  private world: WorldView | null = null;

  private views = new Map<number, View>();
  private pool = new Map<string, View[]>();
  private box: { x0: number; y0: number; x1: number; y1: number } | null = null;
  private placement: Placement | null = null;
  private patrolPreview: PatrolPreview | null = null;
  /** Shu kadrda buyruq chiziqlari chizilgan birliklar soni. */
  private patrolDrawn = 0;
  private ghostKey = '';
  private frame = 0;
  private time = 0;
  private vx0 = 0;
  private vy0 = 0;
  private vx1 = 0;
  private vy1 = 0;

  private constructor(app: Application) {
    this.app = app;
    this.ghost.addChild(this.ghostBody, this.ghostTurret);
    this.ghost.visible = false;
    this.worldLayer.addChild(
      this.terrain.baseLayer,
      this.terrain.topLayer,
      this.terrain.nodeLayer,
      this.fx.decalLayer,
      this.shadowLayer,
      this.memoLayer,
      this.buildingLayer,
      this.unitLayer,
      this.airShadowLayer,
      this.airLayer,
      this.dyn,
      this.fx.layer,
      this.fogSprite,
      this.ghost,
      this.ov,
    );
    // Og'ir qatlamlar — alohida render guruhlar: har biri o'z vertex/indeks buferida batch'lanadi.
    // Bitta umumiy batch 65535 vertexdan oshsa Pixi 32-bit indekslarga o'tadi va ba'zi mobil GPU'lar
    // buni noto'g'ri chizadi (bitta nuqtaga yig'iluvchi "nurlar"). Bonus: kamera surilganda
    // vertexlar qayta hisoblanmaydi (transform GPU'da).
    this.worldLayer.isRenderGroup = true;
    for (const l of [this.terrain.baseLayer, this.terrain.topLayer, this.terrain.nodeLayer, this.fx.layer]) l.isRenderGroup = true;
    // ob'ektlar ko'p bo'lishi mumkin — har qatlam BUCKETS ta render guruhga bo'linadi (id bo'yicha)
    for (const l of [this.shadowLayer, this.buildingLayer, this.unitLayer, this.airLayer])
      for (let i = 0; i < BUCKETS; i++) l.addChild(new Container({ isRenderGroup: true }));
    app.stage.addChild(this.worldLayer, this.screenOv);
  }

  /**
   * resolution — render o'lchami (sozlamalardagi sifat). MSAA faqat oddiy (1x) ekranlarda:
   * Retina'da piksellar shundoq ham mayda, MSAA esa GPU yukini bir necha barobar oshiradi.
   */
  static async create(host: HTMLElement, resolution: number): Promise<Renderer> {
    const app = new Application();
    await app.init({
      resizeTo: window,
      background: '#0d1218',
      antialias: (window.devicePixelRatio || 1) < 1.5,
      resolution,
      autoDensity: true,
      powerPreference: 'high-performance',
    });
    host.appendChild(app.canvas);
    const r = new Renderer(app);
    r.cam.resize(app.screen.width, app.screen.height);
    app.renderer.on('resize', (w: number, h: number) => r.cam.resize(w, h));
    return r;
  }

  /** Sifat o'zgarganda render o'lchamini darhol yangilaydi. */
  setResolution(resolution: number): void {
    const r = this.app.renderer;
    if (Math.abs(r.resolution - resolution) < 0.01) return;
    r.resize(r.screen.width, r.screen.height, resolution);
  }

  // ------------------------------------------------------------------ dunyo

  setWorld(world: WorldView): void {
    this.cam.setWorldSize(world.map.w * TILE_PX, world.map.h * TILE_PX);
    this.terrain.build(world.map);
    for (const v of this.views.values()) this.destroyView(v);
    this.views.clear();
    for (const list of this.pool.values()) for (const v of list) this.destroyView(v);
    this.pool.clear();
    this.fx.clear();
    this.world = world;
    this.fog.reset(world.map, this.localTeam, this.fog.enabled);
    this.clearMemoViews();
    this.buildFogTexture(world.map.w, world.map.h);
  }

  /** keep: borilgan joy ochiq qoladimi (berilmasa — joriy rejim saqlanadi). */
  setFog(enabled: boolean, localTeam: number, keep = this.fog.keep): void {
    this.localTeam = localTeam;
    this.fog.keep = keep;
    if (this.world) this.fog.reset(this.world.map, localTeam, enabled, keep);
    else this.fog.enabled = enabled;
    this.clearMemoViews();
    this.fogVer = -1;
    this.fogSnap = true;
  }

  revealFog(): void {
    this.fog.revealAll();
  }

  // ------------------------------------------------------------------ tuman

  private buildFogTexture(w: number, h: number): void {
    this.fogTex?.destroy(true);
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    this.fogCanvas = c;
    this.fogImg = c.getContext('2d')!.createImageData(w, h);
    const d = this.fogImg.data;
    for (let i = 0; i < w * h; i++) {
      d[i * 4] = FOG_RGB[0];
      d[i * 4 + 1] = FOG_RGB[1];
      d[i * 4 + 2] = FOG_RGB[2];
      d[i * 4 + 3] = 255;
    }
    c.getContext('2d')!.putImageData(this.fogImg, 0, 0);
    // 1 piksel = 1 tile; chiziqli filtrlash bilan kattalashtirilib, chetlari yumshoq chiqadi
    const tex = Texture.from(c);
    tex.source.scaleMode = 'linear';
    this.fogTex = tex;
    this.fogSprite.texture = tex;
    this.fogSprite.width = w * TILE_PX;
    this.fogSprite.height = h * TILE_PX;
    this.fogTarget = new Float32Array(w * h).fill(1);
    this.fogShown = new Float32Array(w * h).fill(1);
    this.fogVer = -1;
    this.fogSnap = true;
  }

  /** Grid o'zgarganda maqsadni (biroz silliqlab) qayta hisoblash, so'ng har kadr unga yaqinlashish. */
  private updateFogOverlay(dt: number): void {
    const fog = this.fog;
    if (!fog.active) {
      this.fogSprite.visible = false;
      this.fogSnap = true;
      return;
    }
    const w = fog.w, h = fog.h;
    if (!this.fogImg || this.fogImg.width !== w || this.fogImg.height !== h) this.buildFogTexture(w, h);
    this.fogSprite.visible = true;
    const tgt = this.fogTarget, shown = this.fogShown;
    if (fog.version !== this.fogVer) {
      this.fogVer = fog.version;
      const st = fog.state;
      const raw = (i: number): number => (st[i] === FOG_VISIBLE ? 0 : st[i] === FOG_EXPLORED ? FOG_A_EXPLORED : FOG_A_UNEXPLORED);
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const i = y * w + x;
          // Markaz og'irligi 4, qo'shnilar 1 — chegarada yumshoq o'tish
          let sum = raw(i) * 4;
          let wt = 4;
          for (let dy = -1; dy <= 1; dy++) {
            const yy = y + dy;
            if (yy < 0 || yy >= h) continue;
            for (let dx = -1; dx <= 1; dx++) {
              if (!dx && !dy) continue;
              const xx = x + dx;
              if (xx < 0 || xx >= w) continue;
              sum += raw(yy * w + xx);
              wt++;
            }
          }
          tgt[i] = sum / wt;
        }
      }
    }
    const k = this.fogSnap ? 1 : 1 - Math.exp(-dt * 7);
    this.fogSnap = false;
    let changed = false;
    const d = this.fogImg!.data;
    for (let i = 0; i < tgt.length; i++) {
      const t = tgt[i];
      let v = shown[i];
      if (v === t) continue;
      v += (t - v) * k;
      if (Math.abs(t - v) < 0.004) v = t;
      shown[i] = v;
      const a = Math.round(v * 255);
      if (d[i * 4 + 3] !== a) {
        d[i * 4 + 3] = a;
        changed = true;
      }
    }
    if (changed && this.fogCanvas) {
      this.fogCanvas.getContext('2d')!.putImageData(this.fogImg!, 0, 0);
      this.fogTex!.source.update();
    }
  }

  private clearMemoViews(): void {
    for (const m of this.memoViews.values()) m.root.destroy({ children: true });
    this.memoViews.clear();
  }

  /** Tumandagi dushman binolari: so'nggi ko'rilgan holatdagi arvohlar. */
  private updateMemos(world: WorldView): void {
    const fog = this.fog;
    if (fog.memos.size === 0 && this.memoViews.size === 0) return;
    for (const m of fog.memos.values()) {
      const e = world.entityById(m.id);
      if (e && e.defId === m.defId && fog.entityVisible(world, e)) continue; // haqiqiysi ko'rinadi
      let mv = this.memoViews.get(m.id);
      const key = `${m.defId}|${m.team}`;
      if (mv && mv.key !== key) {
        mv.root.destroy({ children: true });
        this.memoViews.delete(m.id);
        mv = undefined;
      }
      if (!mv) {
        const root = new Container();
        const body = new Graphics(ctxFor(m.defId, m.team, 'body', true, m.size)!);
        root.addChild(body);
        const scaf = new Graphics(scaffoldCtx(m.size, m.team));
        root.addChild(scaf);
        const tc = ctxFor(m.defId, m.team, 'turret', true, m.size);
        if (tc) {
          const t = new Graphics(tc);
          t.rotation = m.team % 2 === 0 ? -Math.PI / 4 : (3 * Math.PI) / 4;
          root.addChild(t);
        }
        root.alpha = 0.85;
        this.memoLayer.addChild(root);
        mv = { key, root, body, scaf, complete: null, seen: 0 };
        this.memoViews.set(m.id, mv);
      }
      mv.seen = this.frame;
      const x = m.x * MP, y = m.y * MP;
      const r = (m.size * TILE_PX) / 2 + 20;
      const vis = x + r >= this.vx0 && x - r <= this.vx1 && y + r >= this.vy0 && y - r <= this.vy1;
      mv.root.visible = vis;
      if (!vis) continue;
      mv.root.position.set(x, y);
      if (mv.complete !== m.complete) {
        mv.complete = m.complete;
        if (mv.scaf) mv.scaf.visible = !m.complete;
      }
      mv.body.alpha = m.complete ? 1 : 0.18 + 0.7 * m.built;
    }
    for (const [id, mv] of this.memoViews) {
      if (mv.seen !== this.frame) {
        mv.root.destroy({ children: true });
        this.memoViews.delete(id);
      }
    }
  }

  /** Mahalliy o'yinchi uchun do'st jamoa (o'zi yoki ittifoqchi). */
  private friendly(team: number): boolean {
    return team === this.localTeam || !this.world || !this.world.isEnemy(this.localTeam, team);
  }

  // ----------------------------------------------------------- kuzatuvchilar

  private ex(e: Entity, alpha: number): number {
    return (e.px + (e.x - e.px) * alpha) * MP;
  }

  private ey(e: Entity, alpha: number): number {
    return (e.py + (e.y - e.py) * alpha) * MP;
  }

  pickEntity(world: WorldView, wx: number, wy: number, radiusPx: number, team: number | null, alpha: number): Entity | null {
    let best: Entity | null = null;
    let bestD = Infinity;
    for (const e of world.entities) {
      if (team !== null && e.team !== team && world.isEnemy(team, e.team)) continue; // o'zi yoki ittifoqdosh
      if (!this.fog.entityVisible(world, e)) continue;
      const def = world.def(e);
      const x = this.ex(e, alpha), y = this.ey(e, alpha);
      let d: number;
      if (def.category === 'building') {
        const h = (def.size * TILE_PX) / 2;
        const dx = Math.max(0, Math.abs(wx - x) - h);
        const dy = Math.max(0, Math.abs(wy - y) - h);
        d = Math.hypot(dx, dy) + 2; // teng holatda birlik ustun
      } else {
        d = Math.max(0, Math.hypot(wx - x, wy - y) - def.radius * MP * 0.6);
      }
      if (d <= radiusPx && d < bestD) {
        bestD = d;
        best = e;
      }
    }
    return best;
  }

  unitsInScreenRect(world: WorldView, x0: number, y0: number, x1: number, y1: number, team: number, alpha: number): number[] {
    const a = this.cam.screenToWorld(Math.min(x0, x1), Math.min(y0, y1));
    const b = this.cam.screenToWorld(Math.max(x0, x1), Math.max(y0, y1));
    const out: number[] = [];
    for (const e of world.entities) {
      if ((e.team !== team && world.isEnemy(team, e.team)) || world.isBuilding(e)) continue;
      if (!this.fog.entityVisible(world, e)) continue;
      const x = this.ex(e, alpha), y = this.ey(e, alpha);
      if (x >= a.x && x <= b.x && y >= a.y && y <= b.y) out.push(e.id);
    }
    return out;
  }

  entitiesOnScreen(world: WorldView, team: number): Entity[] {
    const a = this.cam.screenToWorld(0, 0);
    const b = this.cam.screenToWorld(this.cam.viewW, this.cam.viewH);
    const out: Entity[] = [];
    for (const e of world.entities) {
      if ((e.team !== team && world.isEnemy(team, e.team)) || !this.fog.entityVisible(world, e)) continue;
      const x = e.x * MP, y = e.y * MP;
      if (x >= a.x && x <= b.x && y >= a.y && y <= b.y) out.push(e);
    }
    return out;
  }

  // ------------------------------------------------------------------ view'lar

  private makeView(e: Entity, world: WorldView): View {
    const key = `${e.defId}|${e.team}`;
    const pooled = this.pool.get(key)?.pop();
    const def = world.def(e);
    const initAng = e.fx !== 0 || e.fy !== 0 ? Math.atan2(e.fy, e.fx) : e.team % 2 === 0 ? -Math.PI / 4 : (3 * Math.PI) / 4;
    if (pooled) {
      pooled.bodyAng = initAng;
      pooled.turAng = initAng;
      pooled.complete = null;
      pooled.walk = 0;
      pooled.legsDrawn = -1;
      pooled.smokeT = 0;
      pooled.root.visible = true;
      pooled.shadow.visible = true;
      return pooled;
    }
    const building = def.category === 'building';
    const air = def.move === 'air';
    const spec = specOf(e.defId, building);
    const size = def.size;
    const bodyCtx = ctxFor(e.defId, e.team, 'body', building, size)!;
    const root = new Container();
    const body = new Graphics(bodyCtx);
    const shadow = new Graphics(bodyCtx);
    shadow.tint = 0x000000;
    shadow.alpha = building ? 0.32 : air ? 0.22 : 0.3;
    let legs: Graphics | null = null;
    if (spec.legs) {
      legs = new Graphics();
      root.addChild(legs);
    }
    root.addChild(body);
    let scaf: Graphics | null = null;
    if (building) {
      scaf = new Graphics(scaffoldCtx(size, e.team));
      root.addChild(scaf);
    }
    const lightsCtx = ctxFor(e.defId, e.team, 'lights', building, size);
    const lights = lightsCtx ? new Graphics(lightsCtx) : null;
    if (lights) root.addChild(lights);
    const turretCtx = ctxFor(e.defId, e.team, 'turret', building, size);
    const turret = turretCtx ? new Graphics(turretCtx) : null;
    if (turret) root.addChild(turret);
    const rotorCtx = ctxFor(e.defId, e.team, 'rotor', building, size);
    const rotor = rotorCtx ? new Graphics(rotorCtx) : null;
    if (rotor) root.addChild(rotor);

    if (building) {
      bucket(this.buildingLayer, e.id).addChild(root);
      bucket(this.shadowLayer, e.id).addChild(shadow);
    } else if (air) {
      bucket(this.airLayer, e.id).addChild(root);
      this.airShadowLayer.addChild(shadow);
      shadow.scale.set(0.8);
    } else {
      bucket(this.unitLayer, e.id).addChild(root);
      bucket(this.shadowLayer, e.id).addChild(shadow);
    }
    return {
      key, defId: e.defId, team: e.team, building, air, spec, def,
      r: building ? (size * TILE_PX) / 2 : def.radius * MP,
      root, body, shadow, turret, rotor, lights, legs, scaf,
      bodyAng: initAng, turAng: initAng, complete: null, walk: 0, legsDrawn: -1,
      smokeT: 0, sparkT: 0, seen: 0, phase: Math.random() * 6.28,
    };
  }

  private releaseView(v: View): void {
    let list = this.pool.get(v.key);
    if (!list) {
      list = [];
      this.pool.set(v.key, list);
    }
    if (list.length >= POOL_CAP) {
      this.destroyView(v);
      return;
    }
    v.root.visible = false;
    v.shadow.visible = false;
    list.push(v);
  }

  private destroyView(v: View): void {
    // Bo'lishilgan kontekstlar konstruktorga berilgan — Graphics.destroy ularni yo'q qilmaydi.
    v.shadow.destroy();
    v.root.destroy({ children: true });
  }

  // -------------------------------------------------------------- hodisalar

  addEvents(events: SimEvent[]): void {
    const fx = this.fx;
    for (const e of events) {
      switch (e.type) {
        case 'shot': {
          const x1 = e.x1 * MP, y1 = e.y1 * MP, x2 = e.x2 * MP, y2 = e.y2 * MP;
          if (!this.near(x1, y1, 200) && !this.near(x2, y2, 200)) break;
          if (!this.friendly(e.team) && !this.fog.pointVisible(e.x1, e.y1) && !this.fog.pointVisible(e.x2, e.y2)) break;
          const dx = x2 - x1, dy = y2 - y1;
          const len = Math.hypot(dx, dy) || 1;
          const off = Math.min(this.views.get(e.src)?.spec.muzzleLen ?? 9, len * 0.5);
          const mx = x1 + (dx / len) * off, my = y1 + (dy / len) * off;
          if (e.kind === 'laser') {
            fx.beam(mx, my, x2, y2, e.team, true);
            fx.muzzle(mx, my, 6, teamPal(e.team).light);
            fx.spark(x2, y2, 3, 0xffd0f0);
          } else if (e.kind === 'flame') {
            fx.muzzle(mx, my, 3.5, 0xffb050);
            fx.flame(mx, my, x2, y2);
          } else if (e.kind === 'bullet') {
            fx.beam(mx, my, x2, y2, e.team, false);
            fx.muzzle(mx, my, 2.8);
            if (Math.random() < 0.5) fx.spark(x2, y2, 1);
          } else {
            fx.muzzle(mx, my, e.kind === 'shell' ? 5 : 4);
            if (e.kind === 'shell' && Math.random() < 0.6) fx.smoke(mx, my, 3, false);
          }
          break;
        }
        case 'hit': {
          const x = e.x * MP, y = e.y * MP;
          if (!this.near(x, y, 150)) break;
          if (!this.fog.pointVisible(e.x, e.y)) {
            // O'z o'qimiz o'rganilgan hududga tushsa — ko'rsatamiz (ma'lumot sizdirmaydi)
            const st = this.fog.tileState(Math.floor(e.x / 1000), Math.floor(e.y / 1000));
            if (!this.friendly(e.team) || st < FOG_EXPLORED) break;
          }
          if (e.splash >= 4000) {
            // atom portlashi: oq chaqnash, kengayuvchi zarba to'lqinlari, qo'ziqorin tutuni
            const R = e.splash * MP;
            fx.explosion(x, y, R * 0.55, 0, true);
            for (let i = 0; i < 10; i++) {
              const a = (i / 10) * Math.PI * 2;
              fx.explosion(x + Math.cos(a) * R * 0.45, y + Math.sin(a) * R * 0.45, R * 0.22, 0.05 + (i % 3) * 0.08, false);
            }
            fx.ring(x, y, 4, R * 1.1, 0xfff4d0, 0.9, 6);
            fx.ring(x, y, 4, R * 0.8, 0xff9a40, 1.3, 4);
            for (let i = 0; i < 14; i++) fx.smoke(x + (Math.random() - 0.5) * R * 0.8, y + (Math.random() - 0.5) * R * 0.8, R * 0.25);
            fx.scorch(x, y, R * 0.7);
          } else if (e.splash > 0) {
            const size = Math.max(6, e.splash * MP * 0.75);
            fx.explosion(x, y, size, 0, size > 10);
            if (e.splash >= 600) fx.scorch(x, y, size * 0.6);
          } else {
            fx.muzzle(x, y, 3.5, 0xffc070);
            fx.spark(x, y, 2);
          }
          break;
        }
        case 'intercept': {
          const x = e.x * MP, y = e.y * MP;
          if (!this.near(x, y, 150)) break;
          if (!this.friendly(e.team) && !this.fog.pointVisible(e.x, e.y)) break;
          if (e.kind === 'nuke') {
            fx.explosion(x, y, 26, 0, true);
            fx.ring(x, y, 3, 40, 0xbff6ff, 0.6, 3);
          } else {
            fx.muzzle(x, y, 4, 0xbff6ff);
            fx.spark(x, y, 3, 0xbff6ff);
          }
          break;
        }
        case 'death': {
          const x = e.x * MP, y = e.y * MP;
          if (!this.fog.pointVisible(e.x, e.y)) break;
          const def = defOf(e.defId);
          if (e.building) {
            const s = (def?.size ?? 2) * TILE_PX;
            const h = s / 2;
            fx.explosion(x, y, s * 0.45);
            const n = Math.min(6, 2 + (def?.size ?? 2) * 1.5);
            for (let i = 0; i < n; i++) {
              fx.explosion(x + (Math.random() - 0.5) * s * 0.8, y + (Math.random() - 0.5) * s * 0.8, s * 0.22, 0.08 + i * 0.12, false);
            }
            for (let i = 0; i < 6; i++) fx.smoke(x + (Math.random() - 0.5) * h, y + (Math.random() - 0.5) * h, h * 0.4);
            fx.scorch(x, y, h * 1.05);
          } else {
            const r = Math.max(7, (def?.radius ?? 350) * MP);
            fx.explosion(x, y, r * 1.3);
            if (e.defId === 'titan') {
              for (let i = 0; i < 4; i++) fx.explosion(x + (Math.random() - 0.5) * r * 2, y + (Math.random() - 0.5) * r * 2, r * 0.6, 0.1 + i * 0.15, false);
            }
            fx.scorch(x, y, r * 1.1);
          }
          break;
        }
        default:
          break;
      }
    }
  }

  private near(x: number, y: number, m: number): boolean {
    return x >= this.vx0 - m && x <= this.vx1 + m && y >= this.vy0 - m && y <= this.vy1 + m;
  }

  addPing(wx: number, wy: number, kind: 'move' | 'attack' | 'build' = 'move'): void {
    this.fx.ping(wx, wy, kind);
  }

  setBox(rect: { x0: number; y0: number; x1: number; y1: number } | null): void {
    this.box = rect;
  }

  setPlacement(p: Placement | null): void {
    this.placement = p;
  }

  setPatrolPreview(p: PatrolPreview | null): void {
    this.patrolPreview = p;
  }

  // ------------------------------------------------------------------ kadr

  update(world: WorldView, alpha: number, selection: ReadonlySet<number>, localTeam: number, dtMs: number): void {
    const dt = Math.min(0.1, Math.max(0, dtMs / 1000));
    this.time += dt;
    this.frame++;
    const cam = this.cam;
    this.worldLayer.scale.set(cam.zoom);
    this.worldLayer.position.set(cam.viewW / 2 - cam.cx * cam.zoom, cam.viewH / 2 - cam.cy * cam.zoom);
    this.vx0 = cam.cx - cam.viewW / 2 / cam.zoom;
    this.vy0 = cam.cy - cam.viewH / 2 / cam.zoom;
    this.vx1 = cam.cx + cam.viewW / 2 / cam.zoom;
    this.vy1 = cam.cy + cam.viewH / 2 / cam.zoom;

    this.localTeam = localTeam;
    this.world = world;
    this.fog.update(world);
    const fog = this.fog;
    this.terrain.update(this.time, this.vx0, this.vy0, this.vx1, this.vy1, fog.active ? (i) => fog.nodeClaimed(world, i) : undefined);

    const dyn = this.dyn;
    dyn.clear();
    for (const e of world.entities) this.updateEntity(world, e, alpha, dt);
    this.drawHealBeams(world, alpha, dt);

    // Yo'qolgan ob'ektlar -> hovuzga
    for (const [id, v] of this.views) {
      if (v.seen !== this.frame) {
        this.views.delete(id);
        this.releaseView(v);
      }
    }

    this.updateMemos(world);
    this.updateFogOverlay(dtMs / 1000);
    this.drawProjectiles(world, alpha);
    this.fx.update(dt, this.vx0, this.vy0, this.vx1, this.vy1);
    this.drawOverlay(world, alpha, selection, localTeam);
    this.drawGhost(world, localTeam);
    this.drawScreenOverlay();
  }

  private updateEntity(world: WorldView, e: Entity, alpha: number, dt: number): void {
    let v = this.views.get(e.id);
    let upgraded = false;
    if (v && (v.defId !== e.defId || v.team !== e.team)) {
      // Bino joyida yangilandi (masalan, ekstraktor -> T2): view yangi ta'rif bilan qayta quriladi
      upgraded = v.team === e.team && v.building && v.root.visible;
      this.releaseView(v);
      v = undefined;
    }
    if (!v) {
      v = this.makeView(e, world);
      this.views.set(e.id, v);
    }
    v.seen = this.frame;
    const x = this.ex(e, alpha), y = this.ey(e, alpha);
    if (upgraded) {
      this.fx.ring(x, y, v.r * 0.6, v.r * 2.6, 0x6ff7d2, 0.7, 2.5);
      this.fx.spark(x, y, 8, 0xbff6ff);
    }
    const m = v.r + (v.air ? 60 : 30);
    const vis = x + m >= this.vx0 && x - m <= this.vx1 && y + m >= this.vy0 && y - m <= this.vy1 && this.fog.entityVisible(world, e);
    v.root.visible = vis;
    v.shadow.visible = vis;
    const def = v.def;

    // Burchaklar ekrandan tashqarida ham yangilanadi (arzon)
    if (!v.building) {
      const mdx = e.x - e.px, mdy = e.y - e.py;
      const moving = mdx * mdx + mdy * mdy > 4;
      const turn = (v.r > 20 ? 2.2 : v.air ? 5 : 7) * dt;
      if (moving) v.bodyAng = angTo(v.bodyAng, Math.atan2(mdy, mdx), turn);
      else if (!v.turret && (e.fx !== 0 || e.fy !== 0)) v.bodyAng = angTo(v.bodyAng, Math.atan2(e.fy, e.fx), turn);
      if (moving) v.walk += Math.hypot(mdx, mdy) * MP * dt * 20 * 0.22;
    }
    if (!vis) return;

    v.root.position.set(x, y);
    const hpFrac = Math.max(0, Math.min(1, e.hp / def.hp));

    if (v.building) {
      const frac = def.buildTime > 0 ? Math.min(1, e.built / def.buildTime) : 1;
      const complete = frac >= 1;
      if (complete !== v.complete) {
        v.complete = complete;
        if (v.scaf) v.scaf.visible = !complete;
        if (v.lights) v.lights.visible = complete;
        v.body.alpha = 1;
        if (v.turret) v.turret.alpha = 1;
      }
      v.shadow.position.set(x + 4, y + 5);
      if (!complete) {
        v.body.alpha = 0.18 + 0.7 * frac;
        v.shadow.alpha = 0.32 * frac;
        if (v.turret) v.turret.alpha = v.body.alpha;
        if (v.scaf) v.scaf.alpha = 1 - frac * 0.55;
      } else {
        v.shadow.alpha = 0.32;
        if (v.rotor) {
          v.rotor.position.set(v.spec.rotorX ?? 0, v.spec.rotorY ?? 0);
          v.rotor.rotation += (v.spec.rotorSpeed ?? 0) * dt;
        }
        if (v.lights) {
          const active = e.defId === 'factory_land' ? e.queue.length > 0 : true;
          v.lights.alpha = active ? 0.55 + 0.45 * Math.sin(this.time * 5 + v.phase) : 0.15;
        }
      }
      if (v.turret) {
        if (complete && (e.fx !== 0 || e.fy !== 0)) v.turAng = angTo(v.turAng, Math.atan2(e.fy, e.fx), 6 * dt);
        v.turret.rotation = v.turAng;
      }
    } else {
      // birlik
      const body = v.body;
      body.rotation = v.bodyAng;
      v.shadow.rotation = v.bodyAng;
      if (v.air) {
        const bob = Math.sin(this.time * 2.2 + v.phase) * 1.5;
        body.y = bob;
        if (v.rotor) {
          v.rotor.position.set(Math.cos(v.bodyAng) * (v.spec.rotorX ?? 0), bob + Math.sin(v.bodyAng) * (v.spec.rotorX ?? 0));
          v.rotor.rotation += (v.spec.rotorSpeed ?? 0) * dt;
        }
        v.shadow.position.set(x + 12, y + 18);
      } else {
        v.shadow.position.set(x + 2, y + 3);
        if (def.move === 'hover') body.scale.set(1 + 0.03 * Math.sin(this.time * 5 + v.phase));
        else if (def.move === 'water') {
          // kema: yengil chayqalish; harakatda — orqada to'lqin halqalari
          body.rotation = v.bodyAng + 0.03 * Math.sin(this.time * 1.7 + v.phase);
          if ((e.x !== e.px || e.y !== e.py) && (this.frame + e.id) % 9 === 0 && this.near(x, y, 40)) {
            const r = def.radius * MP;
            this.fx.ring(x - Math.cos(v.bodyAng) * r, y - Math.sin(v.bodyAng) * r, 2, r * 0.9, 0xd8f0ff, 0.8, 1.2);
          }
        }
      }
      if (v.legs) {
        v.legs.rotation = v.bodyAng;
        if (Math.abs(v.walk - v.legsDrawn) > 0.01) {
          drawTitanLegs(v.legs, v.walk);
          v.legsDrawn = v.walk;
        }
      }
      if (v.turret) {
        // Quruvchi: krani qurilish joyiga qaraydi
        const site = this.buildTarget(world, e);
        let tAng: number | null = null;
        if (site) tAng = Math.atan2(site.y * MP - y, site.x * MP - x);
        else if (e.fx !== 0 || e.fy !== 0) tAng = Math.atan2(e.fy, e.fx);
        if (tAng !== null) v.turAng = angTo(v.turAng, tAng, (v.r > 20 ? 2.5 : 6) * dt);
        const off = v.spec.turretOff ?? 0;
        const tx = Math.cos(v.bodyAng) * off, ty = Math.sin(v.bodyAng) * off;
        v.turret.position.set(tx, ty + (v.air ? body.y : 0));
        v.turret.rotation = v.turAng;
        if (site && v.spec.tipLen) this.drawBuildBeam(e, v, x + tx, y + ty, site, dt);
      }
    }

    // Tutun / olov (40% dan kam HP)
    if (hpFrac < 0.4 && (!v.building || v.complete)) {
      v.smokeT -= dt;
      if (v.smokeT <= 0) {
        v.smokeT = (v.building ? 0.06 : 0.12) + hpFrac * 0.5;
        const spread = v.r * 0.8;
        const sx = x + (Math.random() - 0.5) * spread, sy = y + (Math.random() - 0.5) * spread;
        this.fx.smoke(sx, sy, Math.max(3, v.r * 0.3));
        if (hpFrac < 0.2) this.fx.fire(sx, sy, Math.max(3, v.r * 0.3));
      }
    }
  }

  /** Quruvchi hozir qurayotgan/ta'mirlayotgan va yetarlicha yaqin ob'ekt (milli-tile markazi). */
  private buildTarget(world: WorldView, e: Entity): Entity | null {
    const o = e.order;
    let t: Entity | undefined;
    if (o.type === 'build' && o.siteId) {
      t = world.entityById(o.siteId);
      if (!t || world.isComplete(t)) return null;
    } else if (o.type === 'repair') {
      t = world.entityById(o.targetId);
      if (!t || t.hp >= world.def(t).hp) return null;
    } else return null;
    const td = world.def(t);
    const reach = (td.category === 'building' ? td.size * 500 : td.radius) + 2600;
    const dx = t.x - e.x, dy = t.y - e.y;
    if (dx * dx + dy * dy > reach * reach) return null;
    return t;
  }

  private drawBuildBeam(e: Entity, v: View, ox: number, oy: number, site: Entity, dt: number): void {
    const tip = v.spec.tipLen ?? 10;
    const sx = ox + Math.cos(v.turAng) * tip, sy = oy + Math.sin(v.turAng) * tip;
    const sd = defOf(site.defId);
    const h = sd && sd.category === 'building' ? sd.size * TILE_PX * 0.35 : 4;
    const t = this.time * 3 + e.id;
    const tx = site.x * MP + Math.sin(t * 1.3) * h, ty = site.y * MP + Math.cos(t * 1.7) * h;
    const p = teamPal(e.team);
    const fl = 0.6 + 0.4 * Math.sin(this.time * 30 + e.id);
    this.dyn.moveTo(sx, sy).lineTo(tx, ty).stroke({ width: 3.5, color: p.light, alpha: 0.18 * fl });
    this.dyn.moveTo(sx, sy).lineTo(tx, ty).stroke({ width: 1.2, color: 0xeaffff, alpha: 0.75 * fl });
    this.dyn.circle(tx, ty, 2.5 + fl).fill({ color: p.light, alpha: 0.6 });
    v.sparkT -= dt;
    if (v.sparkT <= 0) {
      v.sparkT = 0.15;
      this.fx.spark(tx, ty, 1, 0xbff6ff);
    }
  }

  private drawProjectiles(world: WorldView, alpha: number): void {
    const g = this.dyn;
    for (const p of world.projectiles) {
      if (p.kind === 'nuke') {
        // nishon doirasi hammaga ko'rinadi (ogohlantirish)
        const R = p.splash * MP;
        const pulse = 0.5 + 0.5 * Math.sin(this.time * 8);
        const tx = p.tx * MP, ty = p.ty * MP;
        g.circle(tx, ty, R).stroke({ width: 2, color: 0xff3a2a, alpha: 0.45 + 0.4 * pulse });
        g.circle(tx, ty, R).fill({ color: 0xff3a2a, alpha: 0.06 + 0.06 * pulse });
        g.moveTo(tx - 10, ty).lineTo(tx + 10, ty).moveTo(tx, ty - 10).lineTo(tx, ty + 10).stroke({ width: 2, color: 0xff5a4a, alpha: 0.8 });
      }
      const x = (p.px + (p.x - p.px) * alpha) * MP;
      const y = (p.py + (p.y - p.py) * alpha) * MP;
      if (x < this.vx0 - 20 || x > this.vx1 + 20 || y < this.vy0 - 20 || y > this.vy1 + 20) continue;
      if (!this.friendly(p.team) && !this.fog.pointVisible(p.x, p.y)) continue;
      let dx = p.x - p.px, dy = p.y - p.py;
      if (dx === 0 && dy === 0) {
        dx = p.tx - p.x;
        dy = p.ty - p.y;
      }
      const l = Math.hypot(dx, dy) || 1;
      const ux = dx / l, uy = dy / l;
      switch (p.kind) {
        case 'nuke': {
          // katta raketa: korpus, stabilizatorlar, alanga
          const nx = -uy, ny = ux;
          g.moveTo(x - ux * 14, y - uy * 14).lineTo(x + ux * 6, y + uy * 6).stroke({ width: 5, color: 0xdedede });
          g.circle(x + ux * 6, y + uy * 6, 2.6).fill(0xff4a3a);
          g.poly([
            x - ux * 14 + nx * 5, y - uy * 14 + ny * 5,
            x - ux * 9, y - uy * 9,
            x - ux * 14 - nx * 5, y - uy * 14 - ny * 5,
          ]).fill(0x8a8a8a);
          g.circle(x - ux * 4, y - uy * 4, 2).fill(0xf2c84b);
          const fl = 0.7 + 0.3 * Math.sin(this.time * 50 + p.id);
          g.circle(x - ux * 17, y - uy * 17, 4 * fl).fill({ color: 0xffb050, alpha: 0.9 });
          g.circle(x - ux * 17, y - uy * 17, 2 * fl).fill(0xfff0c0);
          this.fx.trail(x - ux * 18, y - uy * 18);
          break;
        }
        case 'antinuke': {
          // tutuvchi raketa: oq korpus, ko'k uchi, uzun iz
          g.moveTo(x - ux * 8, y - uy * 8).lineTo(x + ux * 3, y + uy * 3).stroke({ width: 3, color: 0xeef6ff });
          g.circle(x + ux * 3, y + uy * 3, 1.8).fill(0x4aa8ff);
          const fl = 0.7 + 0.3 * Math.sin(this.time * 60 + p.id);
          g.circle(x - ux * 10, y - uy * 10, 3 * fl).fill({ color: 0x9fd8ff, alpha: 0.9 });
          this.fx.trail(x - ux * 11, y - uy * 11);
          break;
        }
        case 'missile': {
          g.moveTo(x - ux * 5, y - uy * 5).lineTo(x + ux * 1.5, y + uy * 1.5).stroke({ width: 2, color: 0xe6e6e6 });
          g.circle(x - ux * 5.5, y - uy * 5.5, 1.8).fill({ color: 0xffb050, alpha: 0.9 });
          if ((this.frame + p.id) % 2 === 0) this.fx.trail(x - ux * 6, y - uy * 6);
          break;
        }
        case 'flak':
          g.moveTo(x - ux * 4, y - uy * 4).lineTo(x, y).stroke({ width: 1.5, color: 0xffc070, alpha: 0.6 });
          g.circle(x, y, 2).fill(0xffd890);
          break;
        case 'shell': {
          const big = p.splash >= 1000 || p.damage >= 100;
          const r = big ? 2.8 : 1.9;
          g.moveTo(x - ux * 7, y - uy * 7).lineTo(x, y).stroke({ width: r * 1.2, color: 0xffcf7a, alpha: 0.35 });
          g.circle(x, y, r + 0.8).fill({ color: 0x000000, alpha: 0.5 });
          g.circle(x, y, r).fill(0xffe8b0);
          break;
        }
        case 'flame': {
          const fl = 0.75 + 0.25 * Math.sin(this.time * 40 + p.id * 1.7);
          g.moveTo(x - ux * 7, y - uy * 7).lineTo(x, y).stroke({ width: 3.2 * fl, color: 0xff7a2a, alpha: 0.45 });
          g.circle(x, y, 3.4 * fl).fill({ color: 0xff9a3a, alpha: 0.55 });
          g.circle(x, y, 1.8 * fl).fill({ color: 0xffe9a0, alpha: 0.9 });
          if ((this.frame + p.id) % 4 === 0) this.fx.fire(x, y, 3);
          break;
        }
        case 'laser':
          g.moveTo(x - ux * 8, y - uy * 8).lineTo(x, y).stroke({ width: 2.5, color: teamPal(p.team).light });
          break;
        default:
          g.moveTo(x - ux * 6, y - uy * 6).lineTo(x, y).stroke({ width: 1.2, color: 0xfff3b0, alpha: 0.9 });
      }
    }
  }

  // ------------------------------------------------------------------ ustqatlam

  private orderPoint(world: WorldView, o: Order, alpha: number): { x: number; y: number; c: number } | null {
    switch (o.type) {
      case 'move':
        return { x: (o.cx ?? o.x) * MP, y: (o.cy ?? o.y) * MP, c: SEL_OWN };
      case 'attackMove':
        return { x: (o.cx ?? o.x) * MP, y: (o.cy ?? o.y) * MP, c: 0xff8a5a };
      case 'patrol': {
        const p = o.pts[o.i] ?? o.pts[0];
        return p ? { x: p.x * MP, y: p.y * MP, c: PATROL_COL } : null;
      }
      case 'build': {
        const d = defOf(o.defId);
        const s = d ? d.size : 1;
        return { x: (o.tx + s / 2) * TILE_PX, y: (o.ty + s / 2) * TILE_PX, c: SEL_OTHER };
      }
      case 'unload':
        return { x: o.x * MP, y: o.y * MP, c: 0x7ad7ff };
      case 'attack':
      case 'repair':
      case 'board':
      case 'guard': {
        const t = world.entityById(o.targetId);
        if (!t || !this.fog.entityVisible(world, t)) return null;
        const c = o.type === 'attack' ? SEL_ENEMY : o.type === 'repair' ? SEL_OTHER : 0x7ad7ff;
        return { x: this.ex(t, alpha), y: this.ey(t, alpha), c };
      }
      default:
        return null;
    }
  }

  private drawOverlay(world: WorldView, alpha: number, selection: ReadonlySet<number>, localTeam: number): void {
    const g = this.ov;
    g.clear();
    const z = this.cam.zoom;
    const lw = 1 / Math.max(0.5, z); // chiziqlar zoom'da ham ingichka qolsin
    this.patrolDrawn = 0;
    this.drawPlannedBuilds(world, localTeam, lw);
    this.drawPatrolPreview(world, selection, localTeam, alpha, lw);

    // Bitta tanlangan qurolli ob'ekt uchun masofa doirasi
    if (selection.size === 1) {
      const id = selection.values().next().value as number;
      const e = world.entityById(id);
      if (e && e.team === localTeam) {
        const w = world.def(e).weapon;
        if (w) {
          const x = this.ex(e, alpha), y = this.ey(e, alpha);
          g.circle(x, y, w.range * MP).fill({ color: 0xffffff, alpha: 0.025 });
          g.circle(x, y, w.range * MP).stroke({ width: lw, color: 0xffffff, alpha: 0.22 });
          if (w.minRange) g.circle(x, y, w.minRange * MP).stroke({ width: lw, color: SEL_ENEMY, alpha: 0.25 });
        }
      }
    }

    for (const e of world.entities) {
      const v = this.views.get(e.id);
      if (!v || !v.root.visible) continue;
      const def = v.def;
      const sel = selection.has(e.id);
      const x = v.root.x, y = v.root.y;
      const own = e.team === localTeam;

      if (sel && def.healRange > 0) this.drawHealRange(x, y, def, lw);
      if (sel) {
        const col = own ? SEL_OWN : world.isEnemy(localTeam, e.team) ? SEL_ENEMY : SEL_OTHER;
        if (v.building) {
          const h = v.r + 2, k = Math.min(10, h * 0.5);
          for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
            g.moveTo(x + sx * h, y + sy * (h - k)).lineTo(x + sx * h, y + sy * h).lineTo(x + sx * (h - k), y + sy * h);
          }
          g.stroke({ width: 1.6 * lw, color: col, alpha: 0.95 });
        } else {
          const ry = y + (v.air ? v.body.y : 0);
          g.circle(x, ry, v.r + 3.5).stroke({ width: 1.5 * lw, color: col, alpha: 0.9 });
          if (v.air) g.circle(v.shadow.x, v.shadow.y, v.r * 0.7).stroke({ width: lw, color: col, alpha: 0.3 });
        }

        if (own && !v.building && this.patrolDrawn++ < PATROL_DRAW_CAP) this.drawOrderLines(world, e, x, y, alpha, lw);
        if (own && v.building && e.rally && def.builds.length > 0) {
          const rx = e.rally.x * MP, ry = e.rally.y * MP;
          g.moveTo(x, y).lineTo(rx, ry).stroke({ width: lw, color: SEL_OWN, alpha: 0.4 });
          g.moveTo(rx, ry).lineTo(rx, ry - 12).stroke({ width: 1.4, color: 0xdfe6ee });
          g.poly([rx, ry - 12, rx + 8, ry - 9.5, rx, ry - 7]).fill(teamPal(e.team).main);
          g.ellipse(rx, ry, 3.5, 1.6).fill({ color: 0x000000, alpha: 0.4 });
        }
      }

      // HP chizig'i
      const top = v.building ? y - v.r - 6 : y - v.r - 7 + (v.air ? v.body.y : 0);
      const bw = v.building ? Math.max(20, v.r * 1.5) : Math.max(16, v.r * 2.1);
      if (sel || e.hp < def.hp) {
        const f = Math.max(0, Math.min(1, e.hp / def.hp));
        const col = f > 0.6 ? 0x62e07a : f > 0.3 ? 0xf0c040 : 0xf05a4a;
        g.rect(x - bw / 2 - 1, top - 1, bw + 2, 4.5).fill({ color: 0x0b0f14, alpha: 0.75 });
        g.rect(x - bw / 2, top, bw * f, 2.5).fill(col);
      }

      if (v.building) {
        // Qurilish jarayoni
        if (!v.complete) {
          const f = Math.min(1, e.built / Math.max(1, def.buildTime));
          const by = y + v.r - 6;
          g.rect(x - bw / 2 - 1, by - 1, bw + 2, 5).fill({ color: 0x0b0f14, alpha: 0.8 });
          g.rect(x - bw / 2, by, bw * f, 3).fill(0xf2c84b);
        } else if (own && e.queue.length > 0) {
          // Ishlab chiqarish jarayoni
          const q = e.queue[0];
          const qd = defOf(q.defId);
          const f = qd ? Math.min(1, q.progress / Math.max(1, qd.buildTime)) : 0;
          const by = y + v.r - 7;
          g.rect(x - bw / 2 - 1, by - 1, bw + 2, 5).fill({ color: 0x0b0f14, alpha: 0.8 });
          g.rect(x - bw / 2, by, bw * f, 3).fill(0x6fd8ff);
          // navbatdagi elementlar soni — kichik nuqtalar
          const n = Math.min(10, e.queue.length - 1);
          for (let i = 0; i < n; i++) g.rect(x - bw / 2 + i * 4, by + 5, 2.5, 2.5).fill({ color: 0x6fd8ff, alpha: 0.8 });
        }
      }
    }
  }

  /** O'z quruvchilarimizning navbatdagi (hali boshlanmagan) qurilishlari: sariq ramka + tartib raqami nuqtalari. */
  private drawPlannedBuilds(world: WorldView, team: number, lw: number): void {
    const g = this.ov;
    for (const e of world.entities) {
      if (e.team !== team || world.isBuilding(e)) continue;
      let n = 0;
      for (const o of [e.order, ...e.orderQueue]) {
        if (o.type !== 'build') continue;
        n++;
        if (o.siteId) continue; // allaqachon joylashtirilgan — bino o'zi ko'rinadi
        const d = defOf(o.defId);
        const s = d ? Math.max(1, d.size) : 1;
        const x = o.tx * TILE_PX, y = o.ty * TILE_PX, w = s * TILE_PX;
        g.rect(x + 1, y + 1, w - 2, w - 2).fill({ color: SEL_OTHER, alpha: 0.08 });
        // uzuq-uzuq ramka
        const dash = 5;
        for (let i = 0; i < w; i += dash * 2) {
          const l = Math.min(dash, w - i);
          g.moveTo(x + i, y).lineTo(x + i + l, y).moveTo(x + i, y + w).lineTo(x + i + l, y + w);
          g.moveTo(x, y + i).lineTo(x, y + i + l).moveTo(x + w, y + i).lineTo(x + w, y + i + l);
        }
        g.stroke({ width: 1.2 * lw, color: SEL_OTHER, alpha: 0.75 });
        // navbatdagi tartibi — kichik nuqtalar (1, 2, 3...)
        for (let k = 0; k < Math.min(n, 6); k++) g.circle(x + 5 + k * 5, y + 5, 1.6).fill({ color: SEL_OTHER, alpha: 0.9 });
      }
    }
  }

  private drawOrderLines(world: WorldView, e: Entity, x: number, y: number, alpha: number, lw: number): void {
    const g = this.ov;
    let px = x, py = y;
    const orders: Order[] = [e.order, ...e.orderQueue];
    for (let i = 0; i < orders.length && i < 12; i++) {
      const o = orders[i];
      const pt = this.orderPoint(world, o, alpha);
      if (!pt) continue;
      g.moveTo(px, py).lineTo(pt.x, pt.y).stroke({ width: lw, color: pt.c, alpha: i === 0 ? 0.4 : 0.25 });
      g.circle(pt.x, pt.y, 2.2).fill({ color: pt.c, alpha: 0.6 });
      if (o.type === 'patrol') {
        this.drawPatrolRoute(o.pts, i === 0 ? o.i : -1, lw, i === 0 ? 1 : 0.6);
        // aylanma marshrut tugamaydi — keyingi buyruqlar chizig'i oxirgi nuqtadan davom etadi
        const last = o.pts[o.pts.length - 1];
        if (last) {
          px = last.x * MP;
          py = last.y * MP;
          continue;
        }
      }
      px = pt.x;
      py = pt.y;
    }
  }

  /** Uzuq-uzuq chiziq (yo'lni joriy kontur'ga qo'shadi; stroke chaqiruvchida). off — siljish (oqim animatsiyasi). */
  private dashTo(x1: number, y1: number, x2: number, y2: number, dash: number, gap: number, off: number): void {
    const g = this.ov;
    const dx = x2 - x1, dy = y2 - y1;
    const len = Math.hypot(dx, dy);
    if (len < 0.5) return;
    const ux = dx / len, uy = dy / len;
    const per = dash + gap;
    let t = -(((off % per) + per) % per);
    for (; t < len; t += per) {
      const a = Math.max(0, t), b = Math.min(len, t + dash);
      if (b <= a) continue;
      g.moveTo(x1 + ux * a, y1 + uy * a).lineTo(x1 + ux * b, y1 + uy * b);
    }
  }

  /** Patrul marshruti: yopiq halqa (oxirgi -> birinchi), nuqtalar, joriy nishon ajratilgan. cur < 0 — navbatdagi. */
  private drawPatrolRoute(pts: readonly { x: number; y: number }[], cur: number, lw: number, k: number): void {
    const n = pts.length;
    if (n < 2) return;
    const g = this.ov;
    const dash = 5 * lw, gap = 4 * lw;
    const off = this.time * 14 * lw; // harakat yo'nalishida oqadi
    for (let j = 0; j < n; j++) {
      const a = pts[j], b = pts[(j + 1) % n];
      if (n === 2 && j === 1) break; // ikki nuqta: bitta kesma yetarli
      this.dashTo(a.x * MP, a.y * MP, b.x * MP, b.y * MP, dash, gap, -off);
    }
    g.stroke({ width: 1.2 * lw, color: PATROL_COL, alpha: 0.42 * k });
    for (let j = 0; j < n; j++) {
      const x = pts[j].x * MP, y = pts[j].y * MP;
      if (j === cur) {
        const pulse = 0.5 + 0.5 * Math.sin(this.time * 5);
        g.circle(x, y, (4 + pulse * 1.5) * lw).stroke({ width: 1.3 * lw, color: PATROL_COL, alpha: 0.8 * k });
        g.circle(x, y, 2 * lw).fill({ color: PATROL_COL, alpha: 0.9 * k });
      } else {
        g.circle(x, y, 2.2 * lw).fill({ color: PATROL_COL, alpha: (j === 0 ? 0.35 : 0.55) * k });
      }
    }
  }

  /** Patrul rejimida kursorga qadar oldindan ko'rish chizig'i. */
  private drawPatrolPreview(world: WorldView, selection: ReadonlySet<number>, localTeam: number, alpha: number, lw: number): void {
    const pv = this.patrolPreview;
    if (!pv) return;
    const g = this.ov;
    const cx = pv.x, cy = pv.y;
    const dash = 5 * lw, gap = 4 * lw;
    let drawn = 0;
    for (const id of selection) {
      if (drawn >= PATROL_DRAW_CAP) break;
      const e = world.entityById(id);
      if (!e || e.team !== localTeam || world.isBuilding(e)) continue;
      drawn++;
      const ux = this.ex(e, alpha), uy = this.ey(e, alpha);
      // Langar: kengaytirilayotgan marshrutning oxirgi nuqtasi yoki birlikning o'zi (yangi marshrut)
      let ax = ux, ay = uy, sx = ux, sy = uy;
      if (pv.extend) {
        const chain: Order[] = [e.order, ...e.orderQueue];
        const last = chain[chain.length - 1];
        if (last.type === 'patrol' && last.pts.length) {
          const lp = last.pts[last.pts.length - 1];
          ax = lp.x * MP;
          ay = lp.y * MP;
          sx = last.pts[0].x * MP;
          sy = last.pts[0].y * MP;
        } else if (last.type !== 'idle') {
          const op = this.orderPoint(world, last, alpha);
          if (op) {
            ax = sx = op.x;
            ay = sy = op.y;
          }
        }
      }
      g.moveTo(ax, ay).lineTo(cx, cy);
      this.dashTo(cx, cy, sx, sy, dash, gap, 0);
    }
    if (!drawn) return;
    g.stroke({ width: 1.2 * lw, color: PATROL_COL, alpha: 0.5 });
    g.circle(cx, cy, 4 * lw).stroke({ width: 1.4 * lw, color: PATROL_COL, alpha: 0.9 });
    g.circle(cx, cy, 1.6 * lw).fill({ color: PATROL_COL, alpha: 0.9 });
  }

  /** Ta'mirlash maskanlari: davolanayotgan ob'ektlarga yumshoq yashil nurlar. */
  private drawHealBeams(world: WorldView, alpha: number, dt: number): void {
    const g = this.dyn;
    for (const e of world.entities) {
      const targets = (e as { healTargets?: number[] }).healTargets;
      if (!targets || targets.length === 0) continue;
      if (!world.isBuilding(e) || !world.isComplete(e)) continue;
      if (!this.friendly(e.team) && !this.fog.entityVisible(world, e)) continue;
      const bx = this.ex(e, alpha), by = this.ey(e, alpha);
      for (let k = 0; k < targets.length; k++) {
        const t = world.entityById(targets[k]);
        if (!t || t.id === e.id) continue;
        if (!this.fog.entityVisible(world, t)) continue;
        const tv = this.views.get(t.id);
        let tx = this.ex(t, alpha), ty = this.ey(t, alpha);
        if (tv && tv.air) ty += tv.body.y;
        // ikki uchi ham ekrandan tashqarida bo'lsa — chizmaymiz
        if (!this.near(bx, by, 40) && !this.near(tx, ty, 40)) continue;
        const ph = this.time * 4 + t.id * 1.7;
        const pulse = 0.55 + 0.45 * Math.sin(ph);
        // biroz egilgan nur (o'rtasi sekin to'lqinlanadi)
        const mx = (bx + tx) / 2 + Math.sin(ph * 0.5) * 4, my = (by + ty) / 2 + Math.cos(ph * 0.5) * 4;
        g.moveTo(bx, by).quadraticCurveTo(mx, my, tx, ty).stroke({ width: 4, color: HEAL_COL, alpha: 0.1 + 0.08 * pulse });
        g.moveTo(bx, by).quadraticCurveTo(mx, my, tx, ty).stroke({ width: 1.2, color: 0xc8ffd4, alpha: 0.25 + 0.3 * pulse });
        // nur bo'ylab oqayotgan nuqta
        const q = (this.time * 0.9 + k * 0.37) % 1;
        const iq = 1 - q;
        const qx = iq * iq * bx + 2 * iq * q * mx + q * q * tx, qy = iq * iq * by + 2 * iq * q * my + q * q * ty;
        g.circle(qx, qy, 1.8).fill({ color: 0xd8ffe0, alpha: 0.75 });
        g.circle(tx, ty, 3 + pulse * 2).fill({ color: HEAL_COL, alpha: 0.12 + 0.1 * pulse });
        if (Math.random() < dt * 1.6 && this.near(tx, ty, 20)) {
          const r = tv ? tv.r * 0.6 : 6;
          this.fx.plus(tx + (Math.random() - 0.5) * r * 2, ty - r * 0.5);
        }
      }
    }
  }

  /** Ta'mirlash radiusi: sim bilan bir xil — markazdan (healRange + radius) doira. */
  private drawHealRange(cx: number, cy: number, def: EntityDef, lw: number, col = HEAL_COL): void {
    if (def.healRange <= 0) return;
    const g = this.ov;
    const R = (def.healRange + def.radius) * MP;
    g.circle(cx, cy, R).fill({ color: col, alpha: 0.035 });
    g.circle(cx, cy, R).stroke({ width: lw, color: col, alpha: 0.32 });
  }

  private drawGhost(world: WorldView, team: number): void {
    const p = this.placement;
    if (!p) {
      this.ghost.visible = false;
      return;
    }
    const def = defOf(p.defId);
    if (!def) {
      this.ghost.visible = false;
      return;
    }
    const key = `${p.defId}|${team}`;
    if (key !== this.ghostKey) {
      this.ghostKey = key;
      const building = def.category === 'building';
      this.ghostBody.context = ctxFor(p.defId, team, 'body', building, def.size)!;
      const tc = ctxFor(p.defId, team, 'turret', building, def.size);
      this.ghostTurret.visible = !!tc;
      if (tc) this.ghostTurret.context = tc;
    }
    const s = Math.max(1, def.size);
    const cx = (p.tx + s / 2) * TILE_PX, cy = (p.ty + s / 2) * TILE_PX;
    this.ghost.visible = true;
    this.ghost.position.set(cx, cy);
    this.ghost.alpha = 0.55;
    const tint = p.valid ? 0xb8ffc8 : 0xff9a8a;
    this.ghostBody.tint = tint;
    this.ghostTurret.tint = tint;
    this.ghostTurret.rotation = -Math.PI / 4;

    const g = this.ov;
    const col = p.valid ? 0x62e07a : 0xf05a4a;
    const x0 = p.tx * TILE_PX, y0 = p.ty * TILE_PX;
    g.rect(x0, y0, s * TILE_PX, s * TILE_PX).fill({ color: col, alpha: 0.18 });
    for (let i = 0; i <= s; i++) {
      g.moveTo(x0 + i * TILE_PX, y0).lineTo(x0 + i * TILE_PX, y0 + s * TILE_PX);
      g.moveTo(x0, y0 + i * TILE_PX).lineTo(x0 + s * TILE_PX, y0 + i * TILE_PX);
    }
    g.stroke({ width: 1, color: col, alpha: 0.6 });
    g.rect(x0, y0, s * TILE_PX, s * TILE_PX).stroke({ width: 1.8, color: col, alpha: 0.95 });
    if (def.weapon) {
      g.circle(cx, cy, def.weapon.range * MP).fill({ color: col, alpha: 0.04 });
      g.circle(cx, cy, def.weapon.range * MP).stroke({ width: 1, color: col, alpha: 0.4 });
    }
    if (def.healRange > 0) this.drawHealRange(cx, cy, def, 1, p.valid ? HEAL_COL : col);
    // Ekstraktor: bo'sh resurs nuqtalarini ko'rsatish
    if (def.onResource) {
      const pulse = 0.5 + 0.5 * Math.sin(this.time * 4);
      const res = world.map.resources;
      for (let i = 0; i < res.length; i++) {
        const r = res[i];
        if (this.fog.nodeClaimed(world, i)) continue;
        g.circle((r.tx + 0.5) * TILE_PX, (r.ty + 0.5) * TILE_PX, 13 + pulse * 3).stroke({ width: 1.5, color: 0x6ff7d2, alpha: 0.5 + pulse * 0.4 });
      }
    }
  }

  private drawScreenOverlay(): void {
    const g = this.screenOv;
    g.clear();
    if (!this.box) return;
    const x = Math.min(this.box.x0, this.box.x1);
    const y = Math.min(this.box.y0, this.box.y1);
    const w = Math.abs(this.box.x1 - this.box.x0);
    const h = Math.abs(this.box.y1 - this.box.y0);
    g.rect(x, y, w, h).fill({ color: SEL_OWN, alpha: 0.1 });
    g.rect(x, y, w, h).stroke({ width: 1, color: SEL_OWN, alpha: 0.9 });
  }
}
