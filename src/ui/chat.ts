// O'yin ichidagi chat: xabarlar jurnali (chap-yuqori) va Enter bilan ochiladigan kiritish maydoni.
// Matn faqat textContent orqali yoziladi (innerHTML yo'q).
import './chat.css';
import { CHAT_MAX } from '../net/protocol';
import { TEAM_CSS } from './ctx';
import { h, isTypingTarget, setClass } from './dom';

export interface ChatLine {
  name: string;
  team: number;
  text: string;
  kind?: 'player' | 'ai' | 'system';
}

const KEEP = 50; // xotirada saqlanadigan qatorlar
const SHOW_CLOSED = 6; // yopiq holatda ko'rinadigan oxirgi qatorlar
const SHOW_OPEN = 12; // ochiq holatda
const FADE_MS = 10_000; // shu vaqtdan keyin qator so'nadi

interface Row {
  el: HTMLElement;
  at: number; // qo'shilgan vaqt (ichki soat, ms)
}

export class Chat {
  readonly root: HTMLElement;
  private log: HTMLElement;
  private input: HTMLInputElement;
  private rows: Row[] = [];
  private now = 0;
  private isOpen = false;
  private handled = new WeakSet<Event>();
  private sendFn: (text: string) => void;

  constructor(opts: { send: (text: string) => void }) {
    this.sendFn = opts.send;
    this.log = h('div', { class: 'chat-log', role: 'log', 'aria-live': 'polite' });
    this.input = h('input', {
      class: 'chat-input',
      type: 'text',
      maxlength: CHAT_MAX,
      placeholder: 'Xabar… (Enter — yuborish, Esc — yopish)',
      autocomplete: 'off',
      spellcheck: 'false',
      'aria-label': 'Chat xabari',
    });
    // Kiritish maydonidagi tugmalar o'yin tezkor tugmalariga yetib bormasin.
    this.input.addEventListener('keydown', (e) => {
      this.key(e);
      e.stopPropagation();
    });
    this.input.addEventListener('keyup', (e) => e.stopPropagation());
    this.input.addEventListener('keypress', (e) => e.stopPropagation());
    // Xaritaga bosilsa (fokus yo'qolsa) — yopamiz, yozilgan matn saqlanadi.
    this.input.addEventListener('blur', () => {
      if (this.isOpen) this.close();
    });
    this.root = h('div', { class: 'chat' }, this.log, this.input);
  }

  get open(): boolean {
    return this.isOpen;
  }

  add(line: ChatLine): void {
    const kind = line.kind ?? 'player';
    const el = h('div', { class: `chat-line ${kind}` });
    if (kind === 'system') {
      el.textContent = line.text;
    } else {
      // kim yozgani bir blok (uzilmaydi), matn alohida ustun: uzun xabar davomi matn bilan bir tekisda
      const who = h('span', { class: 'chat-who' });
      if (kind === 'ai') who.append(h('span', { class: 'chat-tag', text: 'AI' }));
      const name = h('span', { class: 'chat-name', text: line.name + ':' });
      name.style.color = TEAM_CSS[line.team] ?? 'var(--text)';
      who.append(name);
      const text = document.createElement('span');
      text.className = 'chat-text';
      text.textContent = line.text;
      el.append(who, text);
    }
    this.log.append(el);
    this.rows.push({ el, at: this.now });
    while (this.rows.length > KEEP) this.rows.shift()!.el.remove();
    this.refresh();
  }

  clear(): void {
    for (const r of this.rows) r.el.remove();
    this.rows = [];
  }

  /** Klaviatura hodisasi. true — chat uni ishlatdi (o'yin e'tibor bermasin). */
  key(e: KeyboardEvent): boolean {
    if (this.handled.has(e)) return true;
    if (e.isComposing) return this.isOpen;
    if (!this.isOpen) {
      if (e.key !== 'Enter' || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return false;
      if (isTypingTarget(e.target)) return false; // boshqa maydonda yozilyapti
      this.mark(e);
      this.show();
      return true;
    }
    if (e.key === 'Enter') {
      this.mark(e);
      const text = this.input.value.trim().slice(0, CHAT_MAX);
      this.input.value = '';
      this.close();
      if (text) this.sendFn(text);
      return true;
    }
    if (e.key === 'Escape') {
      this.mark(e);
      this.input.value = '';
      this.close();
      return true;
    }
    // Ochiq paytda qolgan tugmalar matn uchun — o'yin ularni olmasin.
    this.handled.add(e);
    return true;
  }

  frame(dtMs: number): void {
    this.now += Math.max(0, dtMs);
    this.refresh();
  }

  private mark(e: KeyboardEvent): void {
    this.handled.add(e);
    e.preventDefault();
  }

  private show(): void {
    this.isOpen = true;
    setClass(this.root, 'open', true);
    this.refresh();
    this.input.focus();
  }

  private close(): void {
    this.isOpen = false;
    setClass(this.root, 'open', false);
    if (document.activeElement === this.input) this.input.blur();
    this.refresh(); // vaqti o'tgan qatorlar yana so'nadi
  }

  private refresh(): void {
    const n = this.rows.length;
    const show = this.isOpen ? SHOW_OPEN : SHOW_CLOSED;
    for (let i = 0; i < n; i++) {
      const r = this.rows[i];
      const fromEnd = n - 1 - i;
      setClass(r.el, 'gone', fromEnd >= show);
      setClass(r.el, 'faded', !this.isOpen && this.now - r.at >= FADE_MS);
    }
  }
}
