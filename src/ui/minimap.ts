// Minimap (Canvas2D): relyef keshlanadi, ob'ektlar jamoa rangida, kamera ramkasi, hujum signallari.
// Tuman: o'rganilmagan — qora, o'rganilgan — xira; dushmanlar faqat ko'rinsa, binolari — so'nggi ko'rilgan holatda.
import type { Camera } from '../game/camera';
import { TILE_PX } from '../game/camera';
import { FOG_EXPLORED, FOG_VISIBLE, type FogView } from '../game/fog';
import type { WorldView } from '../sim/types';
import { LOCAL_TEAM, TEAM_CSS } from './ctx';
import { h } from './dom';

const TERRAIN_RGB: [number, number, number][] = [
  [52, 66, 48], // Ground
  [86, 90, 96], // Rock
  [30, 54, 76], // Water
  [118, 106, 74], // Sand
];

const FLASH_MS = 3000;

export interface MinimapHandlers {
  /** Chap bosish nishon rejimida ishlatildimi. Koordinatalar dunyo pikselida. */
  left(wx: number, wy: number, shift: boolean): boolean;
  right(wx: number, wy: number, shift: boolean): void;
  camera(wx: number, wy: number): void;
}

export class Minimap {
  readonly root: HTMLElement;
  private canvas: HTMLCanvasElement;
  private g: CanvasRenderingContext2D;
  private terrain: HTMLCanvasElement | null = null;
  private fogCanvas: HTMLCanvasElement | null = null;
  private fogImg: ImageData | null = null;
  private fogVer = -1;
  private mapW = 1;
  private mapH = 1;
  /** CSS pikselda chizish maydoni. */
  private dw = 1;
  private dh = 1;
  private ox = 0;
  private oy = 0;
  private scale = 1; // CSS px / tile
  private dpr = 1;
  private flashes: { x: number; y: number; t: number }[] = [];
  private dragging = false;

  constructor(private handlers: MinimapHandlers) {
    this.canvas = h('canvas', { class: 'minimap-canvas', 'aria-label': 'Minimap', role: 'img' });
    this.g = this.canvas.getContext('2d')!;
    this.root = h('div', { class: 'minimap' }, this.canvas);

    const c = this.canvas;
    c.addEventListener('contextmenu', (e) => e.preventDefault());
    c.addEventListener('pointerdown', (e) => {
      const p = this.toWorld(e);
      if (e.button === 2) {
        this.handlers.right(p.x, p.y, e.shiftKey);
        return;
      }
      if (e.button !== 0) return;
      if (this.handlers.left(p.x, p.y, e.shiftKey)) return;
      this.dragging = true;
      c.setPointerCapture(e.pointerId);
      this.handlers.camera(p.x, p.y);
    });
    c.addEventListener('pointermove', (e) => {
      if (!this.dragging) return;
      const p = this.toWorld(e);
      this.handlers.camera(p.x, p.y);
    });
    const end = (): void => {
      this.dragging = false;
    };
    c.addEventListener('pointerup', end);
    c.addEventListener('pointercancel', end);
  }

  private toWorld(e: PointerEvent): { x: number; y: number } {
    const r = this.canvas.getBoundingClientRect();
    const tx = (e.clientX - r.left - this.ox) / this.scale;
    const ty = (e.clientY - r.top - this.oy) / this.scale;
    return {
      x: Math.min(this.mapW, Math.max(0, tx)) * TILE_PX,
      y: Math.min(this.mapH, Math.max(0, ty)) * TILE_PX,
    };
  }

  /** Yangi dunyo: relyefni bir marta 1px = 1 tile qilib keshlaymiz. */
  setWorld(world: WorldView): void {
    const { w, h: mh, terrain } = world.map;
    this.mapW = w;
    this.mapH = mh;
    const t = document.createElement('canvas');
    t.width = w;
    t.height = mh;
    const tg = t.getContext('2d')!;
    const img = tg.createImageData(w, mh);
    for (let i = 0; i < w * mh; i++) {
      const c = TERRAIN_RGB[terrain[i]] ?? TERRAIN_RGB[0];
      // Yengil shovqin — tekis rang "o'lik" ko'rinmasligi uchun
      const n = ((Math.imul(i, 2654435761) >>> 27) & 3) - 1;
      img.data[i * 4] = c[0] + n * 3;
      img.data[i * 4 + 1] = c[1] + n * 3;
      img.data[i * 4 + 2] = c[2] + n * 3;
      img.data[i * 4 + 3] = 255;
    }
    tg.putImageData(img, 0, 0);
    this.terrain = t;
    const fc = document.createElement('canvas');
    fc.width = w;
    fc.height = mh;
    this.fogCanvas = fc;
    this.fogImg = fc.getContext('2d')!.createImageData(w, mh);
    this.fogVer = -1;
    this.flashes = [];
    this.layout();
  }

  /** Kanvas o'lchamini konteyner kengligiga moslash (o'lcham o'zgarganda chaqiriladi). */
  layout(): void {
    const cssW = Math.max(120, this.root.clientWidth || 232);
    const maxH = cssW;
    let s = cssW / this.mapW;
    if (this.mapH * s > maxH) s = maxH / this.mapH;
    this.scale = s;
    this.dw = cssW;
    this.dh = Math.round(Math.min(maxH, this.mapH * s));
    this.ox = Math.round((cssW - this.mapW * s) / 2);
    this.oy = Math.round((this.dh - this.mapH * s) / 2);
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.canvas.width = Math.round(this.dw * this.dpr);
    this.canvas.height = Math.round(this.dh * this.dpr);
    this.canvas.style.width = `${this.dw}px`;
    this.canvas.style.height = `${this.dh}px`;
  }

  /** "underAttack" — milli-tile koordinatalarda. */
  flash(mx: number, my: number): void {
    const now = performance.now();
    // Yaqin joydagi takroriy signalni yangilaymiz
    for (const f of this.flashes) {
      if (Math.abs(f.x - mx) < 4000 && Math.abs(f.y - my) < 4000) {
        f.t = now;
        return;
      }
    }
    this.flashes.push({ x: mx, y: my, t: now });
  }

  /** Tuman qatlamini grid o'zgarganda qayta yozish. */
  private refreshFog(fog: FogView): void {
    if (!this.fogCanvas || !this.fogImg || fog.version === this.fogVer) return;
    if (fog.w !== this.mapW || fog.h !== this.mapH) return;
    this.fogVer = fog.version;
    const d = this.fogImg.data;
    for (let ty = 0, i = 0; ty < this.mapH; ty++) {
      for (let tx = 0; tx < this.mapW; tx++, i++) {
        const st = fog.tileState(tx, ty);
        d[i * 4] = 6;
        d[i * 4 + 1] = 9;
        d[i * 4 + 2] = 12;
        d[i * 4 + 3] = st === FOG_VISIBLE ? 0 : st === FOG_EXPLORED ? 140 : 255;
      }
    }
    this.fogCanvas.getContext('2d')!.putImageData(this.fogImg, 0, 0);
  }

  draw(world: WorldView, cam: Camera, selection: ReadonlySet<number>, fog: FogView): void {
    if (!this.terrain) return;
    const g = this.g;
    const s = this.scale;
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    g.fillStyle = '#0b0f13';
    g.fillRect(0, 0, this.dw, this.dh);
    g.imageSmoothingEnabled = false;
    g.drawImage(this.terrain, this.ox, this.oy, this.mapW * s, this.mapH * s);
    g.translate(this.ox, this.oy);

    // Resurs nuqtalari
    g.fillStyle = '#d6a64a';
    const rs = Math.max(2, s * 0.9);
    const res = world.map.resources;
    for (let i = 0; i < res.length; i++) {
      const n = res[i];
      if (fog.nodeClaimed(world, i) || fog.tileState(n.tx, n.ty) < FOG_EXPLORED) continue;
      g.fillRect((n.tx + 0.5) * s - rs / 2, (n.ty + 0.5) * s - rs / 2, rs, rs);
    }

    // Tuman
    if (fog.active) {
      this.refreshFog(fog);
      if (this.fogCanvas) {
        g.imageSmoothingEnabled = true;
        g.drawImage(this.fogCanvas, 0, 0, this.mapW * s, this.mapH * s);
        g.imageSmoothingEnabled = false;
      }
      // So'nggi ko'rilgan dushman binolari (haqiqiysi hozir ko'rinmasa)
      g.globalAlpha = 0.5;
      for (const m of fog.memos.values()) {
        const e = world.entityById(m.id);
        if (e && e.defId === m.defId && fog.entityVisible(world, e)) continue;
        const sz = Math.max(2.5, m.size * s);
        g.fillStyle = TEAM_CSS[m.team] ?? '#aaa';
        g.fillRect((m.x / 1000) * s - sz / 2, (m.y / 1000) * s - sz / 2, sz, sz);
      }
      g.globalAlpha = 1;
    }

    // Ob'ektlar: binolar — footprint kvadrat, birliklar — nuqta
    const us = Math.max(2, Math.min(3.5, s * 0.8));
    for (const e of world.entities) {
      if (!fog.entityVisible(world, e)) continue;
      const d = world.def(e);
      const col = TEAM_CSS[e.team] ?? '#aaa';
      const x = (e.x / 1000) * s;
      const y = (e.y / 1000) * s;
      if (d.size > 0) {
        const sz = Math.max(2.5, d.size * s);
        g.fillStyle = col;
        g.globalAlpha = world.isComplete(e) ? 1 : 0.55;
        g.fillRect(x - sz / 2, y - sz / 2, sz, sz);
        g.globalAlpha = 1;
        if (selection.has(e.id)) {
          g.strokeStyle = '#ffffff';
          g.lineWidth = 1;
          g.strokeRect(x - sz / 2 - 0.5, y - sz / 2 - 0.5, sz + 1, sz + 1);
        }
      } else {
        g.fillStyle = e.team === LOCAL_TEAM && selection.has(e.id) ? '#ffffff' : col;
        g.fillRect(x - us / 2, y - us / 2, us, us);
      }
    }

    // Hujum signallari: qizil kengayuvchi ramka
    const now = performance.now();
    this.flashes = this.flashes.filter((f) => now - f.t < FLASH_MS);
    for (const f of this.flashes) {
      const k = (now - f.t) / FLASH_MS;
      const pulse = ((now - f.t) % 700) / 700;
      const r = 4 + pulse * 9;
      g.strokeStyle = `rgba(240, 70, 60, ${(1 - k) * (1 - pulse * 0.6)})`;
      g.lineWidth = 1.5;
      const x = (f.x / 1000) * s;
      const y = (f.y / 1000) * s;
      g.strokeRect(x - r, y - r, r * 2, r * 2);
    }

    // Kamera ko'rinishi
    const a = cam.screenToWorld(0, 0);
    const b = cam.screenToWorld(cam.viewW, cam.viewH);
    const k = s / TILE_PX;
    const x0 = Math.max(0, a.x * k);
    const y0 = Math.max(0, a.y * k);
    const x1 = Math.min(this.mapW * s, b.x * k);
    const y1 = Math.min(this.mapH * s, b.y * k);
    g.strokeStyle = 'rgba(235, 240, 245, 0.9)';
    g.lineWidth = 1;
    g.strokeRect(Math.round(x0) + 0.5, Math.round(y0) + 0.5, Math.max(2, Math.round(x1 - x0) - 1), Math.max(2, Math.round(y1 - y0) - 1));
  }
}
