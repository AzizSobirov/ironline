// Sinov maydoni (sandbox) asboblar paneli: istalgan jamoa uchun birlik/bino qo'yish, cheksiz kredit,
// tuman, raqib AI, vaqt boshqaruvi (pauza / bir tik / tezlik), tanlanganlarni tiklash yoki yo'q qilish.
// Holatning o'zi main.ts da (SandboxHooks) — panel faqat ko'rsatadi va chaqiradi.
import type { AiLevel } from '../sim/types';
import { DEFS, type EntityDef } from '../sim/defs';
import type { Controller } from './controller';
import { TEAM_CSS, type GameCtx } from './ctx';
import { h, setAttr, setClass, setText } from './dom';
import { defIcon } from './icons';

export const SANDBOX_SPEEDS = [0.25, 0.5, 1, 2, 4];

/** Shuncha piksel siljigach bosish sudrashga aylanadi. */
const DRAG_PX = 6;

export interface SandboxHooks {
  paused(): boolean;
  setPaused(on: boolean): void;
  /** Pauzada bitta tik oldinga. */
  stepOnce(): void;
  speed(): number;
  setSpeed(v: number): void;
  infinite(): boolean;
  setInfinite(on: boolean): void;
  fog(): boolean;
  setFog(on: boolean): void;
  enemyAi(): AiLevel | null;
  setEnemyAi(level: AiLevel | null): void;
  /** Ob'ektlarni yo'q qilish / to'liq tiklash. */
  remove(ids: number[]): void;
  heal(ids: number[]): void;
  /** Jamoaning barcha birliklarini (binolarsiz) yo'q qilish. */
  clearUnits(team: number): void;
}

const TEAMS = [
  { id: 0, label: 'Siz' },
  { id: 1, label: 'Raqib' },
];

const AI_OPTS: { id: AiLevel | 'none'; label: string }[] = [
  { id: 'none', label: "Yo'q" },
  { id: 'easy', label: 'Oson' },
  { id: 'normal', label: "O'rta" },
  { id: 'hard', label: 'Qiyin' },
];

type Seg<T> = { el: HTMLElement; sync: (v: T) => void };

/** Kichik segmentli tanlov (.seg uslubi); tashqaridan sync qilinadi. */
function seg<T extends string | number>(label: string, options: { id: T; label: string }[], value: T, onChange: (v: T) => void): Seg<T> {
  const el = h('div', { class: 'seg sb-seg', role: 'radiogroup', 'aria-label': label });
  const btns = options.map((o) => {
    const b = h('button', { class: 'seg-btn', type: 'button', role: 'radio' }, o.label);
    b.addEventListener('click', () => {
      sync(o.id);
      onChange(o.id);
    });
    el.append(b);
    return b;
  });
  const sync = (v: T): void => options.forEach((o, i) => setAttr(btns[i], 'aria-checked', o.id === v ? 'true' : 'false'));
  sync(value);
  return { el, sync };
}

function toggle(label: string, get: () => boolean, set: (on: boolean) => void): { el: HTMLElement; sync: () => void } {
  const cb = h('input', { type: 'checkbox', class: 'switch', 'aria-label': label });
  cb.addEventListener('change', () => set(cb.checked));
  const el = h('label', { class: 'sb-toggle' }, h('span', null, label), cb);
  const sync = (): void => {
    cb.checked = get();
  };
  sync();
  return { el, sync };
}

export class SandboxPanel {
  readonly root: HTMLElement;
  private team = 1;
  private tab: 'unit' | 'building' = 'unit';
  private grid: HTMLElement;
  private items = new Map<string, HTMLButtonElement>();
  private teamSeg: Seg<number>;
  private tabSeg: Seg<'unit' | 'building'>;
  private speedSeg: Seg<number>;
  private aiSeg: Seg<AiLevel | 'none'>;
  private infToggle: { el: HTMLElement; sync: () => void };
  private fogToggle: { el: HTMLElement; sync: () => void };
  private pauseBtn: HTMLButtonElement;
  private stepBtn: HTMLButtonElement;
  private healBtn: HTMLButtonElement;
  private removeBtn: HTMLButtonElement;
  private selInfo: HTMLElement;
  private body: HTMLElement;
  private collapseBtn: HTMLButtonElement;
  private collapsed = false;

  constructor(
    private ctx: GameCtx,
    private ctrl: Controller,
    private hooks: SandboxHooks,
  ) {
    this.teamSeg = seg('Jamoa', TEAMS, this.team, (v) => {
      this.team = v;
      this.refreshSpawn();
      const m = this.ctrl.mode;
      if (m.kind === 'spawn') this.ctrl.beginSpawn(m.defId, v);
    });
    this.tabSeg = seg(
      "Ob'ekt turi",
      [
        { id: 'unit', label: 'Birliklar' },
        { id: 'building', label: 'Binolar' },
      ],
      this.tab,
      (v) => {
        this.tab = v;
        this.buildGrid();
      },
    );
    this.grid = h('div', { class: 'sb-grid', role: 'group', 'aria-label': "Qo'yiladigan ob'ektlar" });
    this.buildGrid();

    this.infToggle = toggle('Cheksiz kredit', () => hooks.infinite(), (on) => hooks.setInfinite(on));
    this.fogToggle = toggle('Tuman', () => hooks.fog(), (on) => hooks.setFog(on));
    const ai = hooks.enemyAi();
    this.aiSeg = seg('Raqib AI', AI_OPTS, ai ?? 'none', (v) => hooks.setEnemyAi(v === 'none' ? null : v));

    this.pauseBtn = h('button', { class: 'btn sb-btn', type: 'button', onclick: () => this.togglePause() });
    this.stepBtn = h(
      'button',
      { class: 'btn sb-btn', type: 'button', title: 'Bir tik oldinga (pauzada)', onclick: () => hooks.stepOnce() },
      '+1 tik',
    );
    this.speedSeg = seg(
      'Tezlik',
      SANDBOX_SPEEDS.map((v) => ({ id: v, label: `×${v}` })),
      hooks.speed(),
      (v) => hooks.setSpeed(v),
    );

    this.selInfo = h('span', { class: 'sb-selinfo' });
    this.healBtn = h('button', { class: 'btn sb-btn', type: 'button', onclick: () => hooks.heal(this.targetIds()) }, 'Tiklash');
    this.removeBtn = h(
      'button',
      { class: 'btn sb-btn sb-danger', type: 'button', onclick: () => hooks.remove(this.targetIds()) },
      "Yo'q qilish",
    );

    const section = (title: string, ...children: (HTMLElement | null)[]): HTMLElement =>
      h('section', { class: 'sb-sec' }, h('h3', { class: 'sb-h' }, title), ...children);

    this.body = h(
      'div',
      { class: 'sb-body', id: 'sb-body' },
      section(
        "Qo'yish",
        h('div', { class: 'sb-row' }, this.teamSeg.el),
        h('div', { class: 'sb-row' }, this.tabSeg.el),
        this.grid,
        h('p', { class: 'sb-hint' }, "Tanlang va xaritani bosing. O'ng tugma yoki Esc — tugatish."),
      ),
      section(
        'Vaqt',
        h('div', { class: 'sb-row' }, this.pauseBtn, this.stepBtn),
        h('div', { class: 'sb-row' }, this.speedSeg.el),
      ),
      section('Tanlangan', h('div', { class: 'sb-row' }, this.selInfo), h('div', { class: 'sb-row' }, this.healBtn, this.removeBtn)),
      section(
        'Dunyo',
        this.infToggle.el,
        this.fogToggle.el,
        h('div', { class: 'sb-row sb-row-label' }, h('span', null, 'Raqib AI')),
        h('div', { class: 'sb-row' }, this.aiSeg.el),
        h(
          'div',
          { class: 'sb-row' },
          h('button', { class: 'btn sb-btn', type: 'button', onclick: () => hooks.clearUnits(1) }, 'Raqib birliklarini tozalash'),
        ),
      ),
    );
    this.collapseBtn = h('button', {
      class: 'sb-collapse',
      type: 'button',
      'aria-controls': 'sb-body',
      onclick: () => this.setCollapsed(!this.collapsed),
    });
    this.root = h(
      'aside',
      { class: 'sandbox', 'aria-label': 'Sandbox asboblari', hidden: true },
      h('header', { class: 'sb-head' }, h('span', { class: 'sb-title' }, 'Sandbox'), this.collapseBtn),
      this.body,
    );
    this.setCollapsed(window.innerWidth < 800);
  }

  show(on: boolean): void {
    this.root.hidden = !on;
    if (!on) return;
    this.infToggle.sync();
    this.fogToggle.sync();
    const ai = this.hooks.enemyAi();
    this.aiSeg.sync(ai ?? 'none');
    this.speedSeg.sync(this.hooks.speed());
    this.update();
  }

  /** Har kadr (arzon): pauza tugmasi, tanlov soni, faol spawn tugmasi. */
  update(): void {
    if (this.root.hidden) return;
    const paused = this.hooks.paused();
    setText(this.pauseBtn, paused ? '▶ Davom' : '⏸ Pauza');
    setClass(this.pauseBtn, 'on', paused);
    this.stepBtn.disabled = !paused;
    const n = this.targetIds().length;
    setText(this.selInfo, n ? `${n} ta ob'ekt` : "Hech narsa tanlanmagan");
    this.healBtn.disabled = n === 0;
    this.removeBtn.disabled = n === 0;
    this.refreshSpawn();
  }

  /** Tashqi tezlik o'zgarishi (HUD tugmasi) — panelni moslash. */
  syncSpeed(): void {
    this.speedSeg.sync(this.hooks.speed());
  }

  togglePause(): void {
    this.hooks.setPaused(!this.hooks.paused());
    this.update();
  }

  private setCollapsed(on: boolean): void {
    this.collapsed = on;
    this.body.hidden = on;
    setClass(this.root, 'collapsed', on);
    setText(this.collapseBtn, on ? 'Ochish' : 'Yig\'ish');
    setAttr(this.collapseBtn, 'aria-expanded', on ? 'false' : 'true');
  }

  /** Tanlangan o'z ob'ektlari + ko'rib chiqilayotgan begona ob'ekt. */
  private targetIds(): number[] {
    const ids = [...this.ctx.selection];
    if (this.ctx.inspectId && !ids.includes(this.ctx.inspectId)) ids.push(this.ctx.inspectId);
    return ids;
  }

  private buildGrid(): void {
    this.items.clear();
    this.grid.replaceChildren();
    const list = Object.values(DEFS).filter((d: EntityDef) => d.category === this.tab);
    for (const d of list) {
      let dragged = false;
      const b = h(
        'button',
        {
          class: 'sb-item',
          type: 'button',
          title: `${d.name} — bosing yoki xaritaga sudrang`,
          'aria-label': d.name,
          'aria-pressed': 'false',
          onclick: () => {
            if (dragged) {
              dragged = false; // sudrash tugagach keladigan "click" — e'tiborsiz
              return;
            }
            this.ctrl.beginSpawn(d.id, this.team);
          },
        },
        h('span', { class: 'sb-item-ic', html: defIcon(d.id) }),
        h('span', { class: 'sb-item-name' }, d.name),
      );
      b.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        dragged = false;
        this.startDrag(d.id, b, e, () => (dragged = true));
      });
      this.items.set(d.id, b);
      this.grid.append(b);
    }
    this.refreshSpawn();
  }

  /**
   * Drag & drop: tugmadan xaritaga sudrash. Kursor ortidan ikonka ergashadi, xarita ustida bino arvohi
   * ko'rinadi; qo'yib yuborilganda xaritada bo'lsa — ob'ekt qo'yiladi. Sensorda vertikal surish ro'yxatni
   * aylantiradi (brauzer pointercancel yuboradi), gorizontal — sudrash (touch-action: pan-y).
   */
  private startDrag(defId: string, btn: HTMLElement, down: PointerEvent, onDragStart: () => void): void {
    const team = this.team;
    const game = document.getElementById('game');
    let ghost: HTMLElement | null = null;
    const local = (e: PointerEvent): { sx: number; sy: number } | null => {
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
        ghost = h('div', { class: 'sb-drag', html: defIcon(defId) });
        ghost.style.color = TEAM_CSS[team] ?? '#aaa';
        document.body.append(ghost);
        onDragStart();
        try {
          btn.setPointerCapture(e.pointerId);
        } catch {
          // sintetik hodisalar
        }
      }
      ghost.style.transform = `translate(${e.clientX + 12}px, ${e.clientY + 12}px)`;
      const p = local(e);
      setClass(ghost, 'over-map', !!p);
      this.ctrl.dragSpawn(defId, team, p?.sx ?? null, p?.sy ?? null);
    };
    const end = (e: PointerEvent): void => {
      if (e.pointerId !== down.pointerId) return;
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      if (!ghost) return; // oddiy bosish — click ishlaydi
      ghost.remove();
      const p = e.type === 'pointerup' ? local(e) : null;
      this.ctrl.dropSpawn(p?.sx ?? null, p?.sy ?? null);
      this.refreshSpawn();
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
  }

  private refreshSpawn(): void {
    const m = this.ctrl.mode;
    const active = m.kind === 'spawn' ? m.defId : '';
    for (const [id, b] of this.items) setAttr(b, 'aria-pressed', id === active ? 'true' : 'false');
    this.grid.style.setProperty('--team', TEAM_CSS[this.team] ?? '#aaa');
  }
}
