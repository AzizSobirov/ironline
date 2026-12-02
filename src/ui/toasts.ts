// Yuqori-markazdagi qisqa xabarlar: avtomatik so'nadi, bir xillari takrorlanmaydi.
import type { ToastKind } from './ctx';
import { h } from './dom';

interface Live {
  el: HTMLElement;
  count: number;
  timer: number;
}

const SHOW_MS = 3200;
const MAX = 4;

export class Toasts {
  readonly root: HTMLElement;
  private live = new Map<string, Live>();
  private lastShown = new Map<string, number>();

  constructor() {
    this.root = h('div', { class: 'toasts', role: 'status', 'aria-live': 'polite' });
  }

  /**
   * key — dedup kaliti (standart: matn). cooldownMs ichida bir xil kalit qayta chiqmaydi;
   * agar xabar hali ko'rinib tursa, uning vaqti yangilanadi va hisoblagich oshadi.
   */
  show(text: string, kind: ToastKind = 'info', key = text, cooldownMs = 0): void {
    const now = performance.now();
    const cur = this.live.get(key);
    if (cur) {
      cur.count++;
      cur.el.dataset.count = `×${cur.count}`;
      window.clearTimeout(cur.timer);
      cur.timer = window.setTimeout(() => this.hide(key), SHOW_MS);
      return;
    }
    const last = this.lastShown.get(key) ?? -Infinity;
    if (now - last < cooldownMs) return;
    this.lastShown.set(key, now);

    if (this.live.size >= MAX) {
      const oldest = this.live.keys().next().value;
      if (oldest !== undefined) this.hide(oldest, true);
    }
    const el = h('div', { class: `toast toast-${kind}` }, h('span', { class: 'toast-mark', 'aria-hidden': 'true' }), text);
    this.root.append(el);
    const live: Live = { el, count: 1, timer: window.setTimeout(() => this.hide(key), SHOW_MS) };
    this.live.set(key, live);
  }

  private hide(key: string, instant = false): void {
    const t = this.live.get(key);
    if (!t) return;
    this.live.delete(key);
    window.clearTimeout(t.timer);
    if (instant) {
      t.el.remove();
      return;
    }
    t.el.classList.add('out');
    window.setTimeout(() => t.el.remove(), 260);
  }

  clear(): void {
    for (const k of [...this.live.keys()]) this.hide(k, true);
    this.lastShown.clear();
  }
}
