// DOM yordamchilari: element yaratish va faqat o'zgarganda yozish (layout thrash'dan saqlanish).

type Child = Node | string | null | undefined | false;
type AttrVal = string | number | boolean | null | undefined | ((e: never) => void);

/** Kichik hyperscript: h('button', { class: 'btn', onclick: fn, 'aria-label': '...' }, 'Matn'). */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs?: Record<string, AttrVal> | null,
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v === undefined || v === null || v === false) continue;
      if (typeof v === 'function') el.addEventListener(k.slice(2), v as EventListener);
      else if (k === 'class') el.className = String(v);
      else if (k === 'text') el.textContent = String(v);
      else if (k === 'html') el.innerHTML = String(v);
      else el.setAttribute(k, v === true ? '' : String(v));
    }
  }
  for (const c of children) if (c !== null && c !== undefined && c !== false) el.append(c);
  return el;
}

const textCache = new WeakMap<Node, string>();
/** Matnni faqat o'zgargan bo'lsa yozadi. */
export function setText(el: HTMLElement, s: string): void {
  if (textCache.get(el) === s) return;
  textCache.set(el, s);
  el.textContent = s;
}

const styleCache = new WeakMap<HTMLElement, Map<string, string>>();
/** CSS o'zgaruvchi / stil xususiyatini faqat o'zgarganda yozadi. */
export function setStyle(el: HTMLElement, prop: string, value: string): void {
  let m = styleCache.get(el);
  if (!m) styleCache.set(el, (m = new Map()));
  if (m.get(prop) === value) return;
  m.set(prop, value);
  el.style.setProperty(prop, value);
}

/** classList.toggle — faqat holat o'zgarganda. */
export function setClass(el: HTMLElement, cls: string, on: boolean): void {
  if (el.classList.contains(cls) !== on) el.classList.toggle(cls, on);
}

export function setAttr(el: HTMLElement, name: string, value: string | null): void {
  if (el.getAttribute(name) === value) return;
  if (value === null) el.removeAttribute(name);
  else el.setAttribute(name, value);
}

/** 12500 -> "12 500" (tor bo'sh joy bilan). */
export function fmtNum(n: number): string {
  return String(Math.floor(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
}

/** Soniyalar -> "mm:ss" yoki "h:mm:ss". */
export function fmtTime(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const hh = Math.floor(s / 3600);
  const mm = Math.floor((s % 3600) / 60);
  const ss = s % 60;
  const p = (v: number): string => String(v).padStart(2, '0');
  return hh > 0 ? `${hh}:${p(mm)}:${p(ss)}` : `${p(mm)}:${p(ss)}`;
}

/** 1 xonali kasr, keraksiz ".0" siz. */
export function fmt1(n: number): string {
  const r = Math.round(n * 10) / 10;
  return Number.isInteger(r) ? String(r) : r.toFixed(1);
}

/** Klaviatura kiritish maydonida turganmizmi (u holda tezkor tugmalar ishlamaydi). */
export function isTypingTarget(t: EventTarget | null): boolean {
  if (!(t instanceof HTMLElement)) return false;
  const tag = t.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || t.isContentEditable;
}
