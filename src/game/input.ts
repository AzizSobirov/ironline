import type { Camera } from './camera';

export interface InputCallbacks {
  /** Chap tugma/tap: bitta nuqta. */
  click(sx: number, sy: number, additive: boolean, touch: boolean): void;
  /** Ramka bilan tanlash (faqat sichqoncha). */
  box(x0: number, y0: number, x1: number, y1: number, additive: boolean): void;
  boxPreview(rect: { x0: number; y0: number; x1: number; y1: number } | null): void;
  /** O'ng tugma: yurish buyrug'i. */
  order(sx: number, sy: number): void;
}

interface Pt {
  x: number;
  y: number;
  sx: number;
  sy: number;
  type: string;
  button: number;
  moved: boolean;
}

const DRAG_PX = 6;
const TOUCH_DRAG_PX = 10;

/** Sichqoncha + sensor + klaviatura. Hammasini Pointer Events bilan. */
export class Input {
  private pts = new Map<number, Pt>();
  private multiTouch = false;
  private pinchDist = 0;
  private keys = new Set<string>();

  constructor(private el: HTMLElement, private cam: Camera, private cb: InputCallbacks) {
    el.addEventListener('pointerdown', this.onDown);
    el.addEventListener('pointermove', this.onMove);
    el.addEventListener('pointerup', this.onUp);
    el.addEventListener('pointercancel', this.onUp);
    el.addEventListener('contextmenu', (e) => e.preventDefault());
    el.addEventListener('wheel', this.onWheel, { passive: false });
    window.addEventListener('keydown', (e) => this.keys.add(e.key.toLowerCase()));
    window.addEventListener('keyup', (e) => this.keys.delete(e.key.toLowerCase()));
    window.addEventListener('blur', () => this.keys.clear());
  }

  /** Klaviatura bilan kamerani surish (har kadrda). */
  tick(dtMs: number): void {
    const speed = (620 * dtMs) / 1000; // ekran pikseli / sekund
    let dx = 0;
    let dy = 0;
    if (this.keys.has('a') || this.keys.has('arrowleft')) dx += 1;
    if (this.keys.has('d') || this.keys.has('arrowright')) dx -= 1;
    if (this.keys.has('w') || this.keys.has('arrowup')) dy += 1;
    if (this.keys.has('s') || this.keys.has('arrowdown')) dy -= 1;
    if (dx || dy) this.cam.panByScreen(dx * speed, dy * speed);
  }

  private pos(e: MouseEvent): { x: number; y: number } {
    const r = this.el.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  private onDown = (e: PointerEvent): void => {
    const p = this.pos(e);
    this.el.setPointerCapture(e.pointerId);
    this.pts.set(e.pointerId, { x: p.x, y: p.y, sx: p.x, sy: p.y, type: e.pointerType, button: e.button, moved: false });

    if (e.pointerType === 'mouse') {
      if (e.button === 2) {
        this.cb.order(p.x, p.y);
        this.pts.delete(e.pointerId);
      }
      return;
    }
    // sensor
    if (this.pts.size >= 2) {
      this.multiTouch = true;
      this.cb.boxPreview(null);
      this.pinchDist = this.currentPinch();
    }
  };

  private onMove = (e: PointerEvent): void => {
    const pt = this.pts.get(e.pointerId);
    if (!pt) return;
    const p = this.pos(e);
    const dx = p.x - pt.x;
    const dy = p.y - pt.y;
    pt.x = p.x;
    pt.y = p.y;

    if (pt.type === 'mouse') {
      if (pt.button === 1) {
        this.cam.panByScreen(dx, dy);
        pt.moved = true;
      } else if (pt.button === 0) {
        if (!pt.moved && Math.hypot(p.x - pt.sx, p.y - pt.sy) > DRAG_PX) pt.moved = true;
        if (pt.moved) this.cb.boxPreview({ x0: pt.sx, y0: pt.sy, x1: p.x, y1: p.y });
      }
      return;
    }

    // sensor
    if (this.pts.size >= 2) {
      const [a, b] = [...this.pts.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (this.pinchDist > 0 && d > 0) {
        const mx = (a.x + b.x) / 2;
        const my = (a.y + b.y) / 2;
        this.cam.zoomAt(mx, my, d / this.pinchDist);
        this.cam.panByScreen(dx / 2, dy / 2);
      }
      this.pinchDist = d;
      pt.moved = true;
    } else {
      if (!pt.moved && Math.hypot(p.x - pt.sx, p.y - pt.sy) > TOUCH_DRAG_PX) pt.moved = true;
      if (pt.moved) this.cam.panByScreen(dx, dy);
    }
  };

  private onUp = (e: PointerEvent): void => {
    const pt = this.pts.get(e.pointerId);
    if (!pt) return;
    const p = this.pos(e);
    this.pts.delete(e.pointerId);

    if (pt.type === 'mouse') {
      if (pt.button === 0) {
        this.cb.boxPreview(null);
        const additive = e.shiftKey || e.ctrlKey;
        if (pt.moved) this.cb.box(pt.sx, pt.sy, p.x, p.y, additive);
        else this.cb.click(p.x, p.y, additive, false);
      }
      return;
    }

    if (!pt.moved && !this.multiTouch) this.cb.click(p.x, p.y, false, true);
    if (this.pts.size === 0) {
      this.multiTouch = false;
      this.pinchDist = 0;
    } else {
      this.pinchDist = 0;
    }
  };

  private currentPinch(): number {
    const [a, b] = [...this.pts.values()];
    return Math.hypot(a.x - b.x, a.y - b.y);
  }

  private onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    const p = this.pos(e);
    this.cam.zoomAt(p.x, p.y, Math.exp(-e.deltaY * 0.0015));
  };
}
