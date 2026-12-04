// Paneldagi tugmadan xaritaga sudrash (drag & drop): sandbox va qurish/ishlab chiqarish paneli uchun umumiy.
// Kursor ortidan ikonka ergashadi; xarita ustidagi nuqta (xarita elementiga nisbatan) onMove/onDrop ga beriladi.
// Sensorda vertikal surish ro'yxatni aylantiradi (brauzer pointercancel yuboradi), gorizontal — sudrash
// (tugmada touch-action: pan-y bo'lishi kerak).
import { h, setClass } from './dom';

/** Shuncha piksel siljigandan keyingina sudrash boshlanadi (undan kami — oddiy bosish). */
export const DRAG_PX = 6;

export type MapPoint = { sx: number; sy: number } | null;

export interface PanelDragOpts {
  btn: HTMLElement;
  down: PointerEvent;
  /** Kursor ortidagi ikonka (SVG HTML). */
  icon: string;
  color?: string;
  /** Sudrash haqiqatan boshlandi (keyingi "click" e'tiborsiz qoldirilishi kerak). */
  onStart(): void;
  /** Kursor harakati: xarita ustida bo'lsa nuqta, aks holda null. */
  onMove(p: MapPoint): void;
  /** Qo'yib yuborildi (null — xaritadan tashqarida yoki bekor qilindi). */
  onDrop(p: MapPoint): void;
}

export function panelDrag(o: PanelDragOpts): void {
  const { btn, down } = o;
  const game = document.getElementById('game');
  let ghost: HTMLElement | null = null;
  const local = (e: PointerEvent): MapPoint => {
    if (!game) return null;
    // HUD qatlamlari pointer-events: none — elementFromPoint xarita (canvas) ni qaytaradi
    const under = document.elementFromPoint(e.clientX, e.clientY);
    if (!under || !game.contains(under)) return null;
    const r = game.getBoundingClientRect();
    return { sx: e.clientX - r.left, sy: e.clientY - r.top };
  };
  const move = (e: PointerEvent): void => {
    if (e.pointerId !== down.pointerId) return;
    if (!ghost) {
      if (Math.hypot(e.clientX - down.clientX, e.clientY - down.clientY) < DRAG_PX) return;
      ghost = h('div', { class: 'sb-drag', html: o.icon });
      if (o.color) ghost.style.color = o.color;
      document.body.append(ghost);
      o.onStart();
      try {
        btn.setPointerCapture(e.pointerId);
      } catch {
        // sintetik hodisalar
      }
    }
    ghost.style.transform = `translate(${e.clientX + 12}px, ${e.clientY + 12}px)`;
    const p = local(e);
    setClass(ghost, 'over-map', !!p);
    o.onMove(p);
  };
  const end = (e: PointerEvent): void => {
    if (e.pointerId !== down.pointerId) return;
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', end);
    window.removeEventListener('pointercancel', end);
    if (!ghost) return; // oddiy bosish — click ishlaydi
    ghost.remove();
    o.onDrop(e.type === 'pointerup' ? local(e) : null);
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', end);
  window.addEventListener('pointercancel', end);
}
