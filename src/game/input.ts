// Xom kiritish: sichqoncha + sensor + klaviatura (Pointer Events). Kamera shu yerda boshqariladi,
// o'yin ma'nosidagi qarorlar (tanlash, buyruq) — callback'lar orqali UI kontrollerida.
import type { Camera } from './camera';

export interface Mods {
  shift: boolean;
  ctrl: boolean; // Ctrl yoki Cmd
  alt: boolean;
}

export interface InputCallbacks {
  /** Chap tugma / tap: bitta nuqta. */
  click(sx: number, sy: number, mods: Mods, touch: boolean): void;
  /** Ikki marta bosish / ikki marta tap. */
  dblclick(sx: number, sy: number, mods: Mods, touch: boolean): void;
  /** Ramka bilan tanlash yakuni. */
  box(x0: number, y0: number, x1: number, y1: number, mods: Mods): void;
  boxPreview(rect: { x0: number; y0: number; x1: number; y1: number } | null): void;
  /** Chap tugma bilan sudrash ramka chizishi kerakmi (masalan, joylashtirish rejimida yo'q). */
  canBox(): boolean;
  /** O'ng tugma: kontekst buyrug'i. */
  order(sx: number, sy: number, mods: Mods): void;
  /** Sensor: uzoq bosish. */
  longPress(sx: number, sy: number): void;
  /** Kursor harakati (bino arvohi uchun); null = kanvasdan chiqdi. */
  hover(sx: number, sy: number, touch: boolean): void;
  /** Klaviatura. true qaytarsa — brauzer standart harakati bekor qilinadi. */
  key(e: KeyboardEvent): boolean;
}

export interface InputOptions {
  edgeScroll(): boolean;
  camSpeed(): number;
}

interface Pt {
  x: number;
  y: number;
  sx: number;
  sy: number;
  type: string;
  button: number;
  moved: boolean;
  t0: number;
}

const DRAG_PX = 6;
const TOUCH_DRAG_PX = 12;
const DBL_MS = 320;
const DBL_PX = 10;
/** Sensor: shuncha ushlab turilsa "ramka" qurollanadi — keyin sudrash ramka chizadi,
 *  sudramasdan qo'yib yuborish — uzoq bosish buyrug'i (hujum-yurish). */
const HOLD_MS = 320;
const HOLD_DRAG_PX = 8;
const EDGE_PX = 8;
const KEY_PAN = 720; // ekran pikseli / sekund

function mods(e: MouseEvent | KeyboardEvent): Mods {
  return { shift: e.shiftKey, ctrl: e.ctrlKey || e.metaKey, alt: e.altKey };
}

export class Input {
  /** false bo'lsa (menyu ochiq) — kamera va kiritish o'chiq. */
  enabled = false;
  /** Oxirgi kiritish sensor bilan bo'lganmi. */
  lastWasTouch = false;

  private pts = new Map<number, Pt>();
  private multiTouch = false;
  private pinchDist = 0;
  private keys = new Set<string>();
  private mouse = { x: -1, y: -1, inside: false };
  private lastClick = { x: 0, y: 0, t: -1e9 };
  private longTimer = 0;
  /** Barmoq HOLD_MS ushlab turildi (ramka yoki uzoq bosish kutilmoqda). */
  private holdArmed = false;
  /** Qurollangandan keyin sudraldi — ramka chizilmoqda. */
  private boxing = false;

  constructor(
    private el: HTMLElement,
    private cam: Camera,
    private cb: InputCallbacks,
    private opt: InputOptions,
  ) {
    el.addEventListener('pointerdown', this.onDown);
    el.addEventListener('pointermove', this.onMove);
    el.addEventListener('pointerup', this.onUp);
    el.addEventListener('pointercancel', this.onCancel);
    el.addEventListener('pointerleave', (e) => {
      if (e.pointerType === 'mouse' && !this.pts.size) this.cb.hover(-1, -1, false);
    });
    el.addEventListener('contextmenu', (e) => e.preventDefault());
    el.addEventListener('wheel', this.onWheel, { passive: false });

    // Ekran chetidan surish: kursor butun oyna bo'yicha kuzatiladi (sidebar ustida ham).
    window.addEventListener('pointermove', (e) => {
      if (e.pointerType !== 'mouse') return;
      this.mouse.x = e.clientX;
      this.mouse.y = e.clientY;
      this.mouse.inside = true;
    });
    document.documentElement.addEventListener('mouseleave', () => (this.mouse.inside = false));
    window.addEventListener('blur', () => {
      this.keys.clear();
      this.mouse.inside = false;
    });

    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', (e) => this.keys.delete(e.key));
  }

  /** Har kadrda: klaviatura va ekran cheti bilan kamerani surish. */
  tick(dtMs: number): void {
    if (!this.enabled) return;
    const speed = (KEY_PAN * this.opt.camSpeed() * dtMs) / 1000;
    let dx = 0;
    let dy = 0;
    if (this.keys.has('ArrowLeft')) dx += 1;
    if (this.keys.has('ArrowRight')) dx -= 1;
    if (this.keys.has('ArrowUp')) dy += 1;
    if (this.keys.has('ArrowDown')) dy -= 1;
    if (this.opt.edgeScroll() && this.mouse.inside && !this.pts.size) {
      const { x, y } = this.mouse;
      const W = window.innerWidth;
      const H = window.innerHeight;
      if (x >= 0 && x <= EDGE_PX) dx += 1;
      else if (x >= W - 1 - EDGE_PX) dx -= 1;
      if (y >= 0 && y <= EDGE_PX) dy += 1;
      else if (y >= H - 1 - EDGE_PX) dy -= 1;
    }
    if (dx || dy) this.cam.panByScreen(Math.sign(dx) * speed, Math.sign(dy) * speed);
  }

  /** Bosib turilgan sudrash/ramkani bekor qilish (masalan, menyu ochilganda). */
  reset(): void {
    this.pts.clear();
    this.multiTouch = false;
    this.pinchDist = 0;
    this.keys.clear();
    window.clearTimeout(this.longTimer);
    this.cb.boxPreview(null);
  }

  private pos(e: MouseEvent): { x: number; y: number } {
    const r = this.el.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  private onKeyDown = (e: KeyboardEvent): void => {
    // O'yinda strelkalar — kamera; o'yin to'xtagan (menyu/pauza) bo'lsa — menyu navigatsiyasiga uzatiladi
    if (e.key.startsWith('Arrow') && this.enabled) {
      this.keys.add(e.key);
      e.preventDefault();
      return;
    }
    if (this.cb.key(e)) e.preventDefault();
  };

  private onDown = (e: PointerEvent): void => {
    if (!this.enabled) return;
    const p = this.pos(e);
    this.lastWasTouch = e.pointerType !== 'mouse';
    try {
      this.el.setPointerCapture(e.pointerId);
    } catch {
      // ba'zi brauzerlarda sintetik hodisalar uchun ishlamaydi
    }
    const pt: Pt = { x: p.x, y: p.y, sx: p.x, sy: p.y, type: e.pointerType, button: e.button, moved: false, t0: performance.now() };
    this.pts.set(e.pointerId, pt);

    if (e.pointerType === 'mouse') {
      if (e.button === 2) {
        // o'ng tugma: sudralsa — kamera suriladi, oddiy bosish — buyruq (onUp'da)
      } else if (e.button === 1) {
        e.preventDefault(); // avtomatik aylantirish (autoscroll) o'chadi
      }
      return;
    }

    // sensor
    if (this.pts.size >= 2) {
      this.multiTouch = true;
      this.holdArmed = false;
      this.boxing = false;
      window.clearTimeout(this.longTimer);
      this.cb.boxPreview(null);
      this.pinchDist = this.currentPinch();
      return;
    }
    this.holdArmed = false;
    this.boxing = false;
    window.clearTimeout(this.longTimer);
    this.longTimer = window.setTimeout(() => {
      const cur = this.pts.get(e.pointerId);
      if (cur && !cur.moved && !this.multiTouch) {
        this.holdArmed = true;
        if (navigator.vibrate) navigator.vibrate(12);
        // nuqta ko'rinishidagi ramka — "endi sudrash tanlaydi" degan ishora
        if (this.cb.canBox()) this.cb.boxPreview({ x0: cur.sx, y0: cur.sy, x1: cur.x, y1: cur.y });
      }
    }, HOLD_MS);
  };

  private onMove = (e: PointerEvent): void => {
    const p = this.pos(e);
    const pt = this.pts.get(e.pointerId);
    if (!pt) {
      if (e.pointerType === 'mouse' && this.enabled) this.cb.hover(p.x, p.y, false);
      return;
    }
    const dx = p.x - pt.x;
    const dy = p.y - pt.y;
    pt.x = p.x;
    pt.y = p.y;

    if (pt.type === 'mouse') {
      this.cb.hover(p.x, p.y, false);
      if (pt.button === 1) {
        this.cam.panByScreen(dx, dy);
        pt.moved = true;
      } else if (pt.button === 2) {
        if (!pt.moved && Math.hypot(p.x - pt.sx, p.y - pt.sy) > DRAG_PX) pt.moved = true;
        if (pt.moved) this.cam.panByScreen(dx, dy);
      } else if (pt.button === 0) {
        if (!pt.moved && Math.hypot(p.x - pt.sx, p.y - pt.sy) > DRAG_PX) pt.moved = true;
        if (pt.moved && this.cb.canBox()) this.cb.boxPreview({ x0: pt.sx, y0: pt.sy, x1: p.x, y1: p.y });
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
      return;
    }
    if (this.multiTouch) return;
    if (this.holdArmed) {
      // ushlab turib sudrash — ramka bilan tanlash
      if (!this.boxing && Math.hypot(p.x - pt.sx, p.y - pt.sy) > HOLD_DRAG_PX) this.boxing = this.cb.canBox();
      if (this.boxing) {
        pt.moved = true;
        this.cb.boxPreview({ x0: pt.sx, y0: pt.sy, x1: p.x, y1: p.y });
      }
      return;
    }
    if (!pt.moved && Math.hypot(p.x - pt.sx, p.y - pt.sy) > TOUCH_DRAG_PX) {
      pt.moved = true;
      window.clearTimeout(this.longTimer);
    }
    if (pt.moved) this.cam.panByScreen(dx, dy);
  };

  private onUp = (e: PointerEvent): void => {
    const pt = this.pts.get(e.pointerId);
    if (!pt) return;
    const p = this.pos(e);
    this.pts.delete(e.pointerId);
    const m = mods(e);

    if (pt.type === 'mouse') {
      if (pt.button === 2) {
        if (!pt.moved) this.cb.order(p.x, p.y, m);
        return;
      }
      if (pt.button === 0) {
        this.cb.boxPreview(null);
        if (pt.moved) {
          if (this.cb.canBox()) this.cb.box(pt.sx, pt.sy, p.x, p.y, m);
        } else this.tap(p.x, p.y, m, false);
      }
      return;
    }

    // sensor
    window.clearTimeout(this.longTimer);
    const wasMulti = this.multiTouch;
    if (this.pts.size === 0) {
      this.multiTouch = false;
      this.pinchDist = 0;
    } else {
      this.pinchDist = this.currentPinch();
    }
    const armed = this.holdArmed;
    const boxing = this.boxing;
    this.holdArmed = false;
    this.boxing = false;
    if (wasMulti) {
      this.cb.boxPreview(null);
      return;
    }
    if (boxing) {
      this.cb.boxPreview(null);
      if (this.cb.canBox()) this.cb.box(pt.sx, pt.sy, p.x, p.y, m);
      return;
    }
    if (armed) {
      // ushlab turildi, sudralmadi — uzoq bosish (hujum-yurish)
      this.cb.boxPreview(null);
      this.cb.longPress(pt.sx, pt.sy);
      return;
    }
    if (pt.moved) return;
    this.tap(p.x, p.y, m, true);
  };

  private onCancel = (e: PointerEvent): void => {
    this.pts.delete(e.pointerId);
    window.clearTimeout(this.longTimer);
    this.holdArmed = false;
    this.boxing = false;
    if (this.pts.size === 0) {
      this.multiTouch = false;
      this.pinchDist = 0;
    }
    this.cb.boxPreview(null);
  };

  /** Bitta bosish; avvalgisiga yaqin bo'lsa — qo'shimcha ravishda dblclick. */
  private tap(x: number, y: number, m: Mods, touch: boolean): void {
    const now = performance.now();
    const l = this.lastClick;
    const isDbl = now - l.t < DBL_MS && Math.hypot(x - l.x, y - l.y) < DBL_PX * (touch ? 2.5 : 1);
    this.cb.click(x, y, m, touch);
    if (isDbl) {
      this.cb.dblclick(x, y, m, touch);
      l.t = -1e9;
    } else {
      l.x = x;
      l.y = y;
      l.t = now;
    }
  }

  private currentPinch(): number {
    const v = [...this.pts.values()];
    if (v.length < 2) return 0;
    return Math.hypot(v[0].x - v[1].x, v[0].y - v[1].y);
  }

  private onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    if (!this.enabled) return;
    const p = this.pos(e);
    // Trackpad pinch brauzerda ctrlKey bilan keladi — zoom
    if (e.ctrlKey) {
      this.cam.zoomAt(p.x, p.y, Math.exp(-e.deltaY * 0.01));
      return;
    }
    // Trackpad ikki barmoq surish — kamerani surish; sichqoncha g'ildiragi — zoom
    if (isTrackpad(e)) {
      const k = e.deltaMode === 1 ? 16 : 1;
      this.cam.panByScreen(-e.deltaX * k, -e.deltaY * k);
      return;
    }
    this.cam.zoomAt(p.x, p.y, Math.exp(-e.deltaY * 0.0015));
  };
}

/** Trackpad'mi yoki sichqoncha g'ildiragimi (evristika: g'ildirak 120 karrali, gorizontal siljish yo'q). */
function isTrackpad(e: WheelEvent): boolean {
  if (e.deltaX !== 0) return true;
  const wd = (e as WheelEvent & { wheelDeltaY?: number }).wheelDeltaY;
  if (typeof wd === 'number' && wd !== 0) return wd === -3 * e.deltaY || Math.abs(wd) % 120 !== 0;
  return e.deltaMode === 0 && !Number.isInteger(e.deltaY);
}
