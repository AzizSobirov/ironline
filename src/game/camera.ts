export const TILE_PX = 32;
/** milli-tile -> piksel */
export const MILLI_TO_PX = TILE_PX / 1000;

export class Camera {
  cx = 0; // ekran markazidagi dunyo nuqtasi (piksel)
  cy = 0;
  zoom = 1;
  viewW = 800;
  viewH = 600;
  worldW = 1000;
  worldH = 1000;

  static readonly MIN_ZOOM = 0.35;
  static readonly MAX_ZOOM = 3;

  setWorldSize(w: number, h: number): void {
    this.worldW = w;
    this.worldH = h;
  }

  resize(w: number, h: number): void {
    this.viewW = w;
    this.viewH = h;
    this.clamp();
  }

  screenToWorld(sx: number, sy: number): { x: number; y: number } {
    return {
      x: (sx - this.viewW / 2) / this.zoom + this.cx,
      y: (sy - this.viewH / 2) / this.zoom + this.cy,
    };
  }

  panByScreen(dx: number, dy: number): void {
    this.cx -= dx / this.zoom;
    this.cy -= dy / this.zoom;
    this.clamp();
  }

  /** (sx, sy) ekran nuqtasi ostidagi dunyo nuqtasini joyida ushlab zoom qilish. */
  zoomAt(sx: number, sy: number, factor: number): void {
    const before = this.screenToWorld(sx, sy);
    this.zoom = Math.min(Camera.MAX_ZOOM, Math.max(Camera.MIN_ZOOM, this.zoom * factor));
    const after = this.screenToWorld(sx, sy);
    this.cx += before.x - after.x;
    this.cy += before.y - after.y;
    this.clamp();
  }

  /** HUD egallagan ekran chetlari (piksel): xarita cheti panel ostida qolmasligi uchun. */
  pad = { l: 0, t: 40, r: 260, b: 0 };

  /** Ko'rinish xarita ichida qoladi; HUD chetlari uchun biroz ortiqcha surish mumkin. */
  clamp(): void {
    const z = this.zoom;
    const fit = (c: number, view: number, world: number, padLo: number, padHi: number): number => {
      const lo = (view / 2 - padLo) / z;
      const hi = world - (view / 2 - padHi) / z;
      if (lo > hi) return world / 2; // xarita ekrandan kichik — markazga
      return Math.min(hi, Math.max(lo, c));
    };
    this.cx = fit(this.cx, this.viewW, this.worldW, this.pad.l, this.pad.r);
    this.cy = fit(this.cy, this.viewH, this.worldH, this.pad.t, this.pad.b);
  }
}
