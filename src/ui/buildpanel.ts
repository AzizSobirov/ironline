// Kontekstli qurish / ishlab chiqarish paneli.
// Quruvchi tanlangan — binolar to'ri; bitta turdagi zavod(lar) — birliklar to'ri navbat bilan.
import type { Entity } from '../sim/types';
import { getDef } from '../sim/defs';
import type { Controller } from './controller';
import { LOCAL_TEAM, type GameCtx } from './ctx';
import { fmtNum, h, setAttr, setClass, setStyle, setText } from './dom';
import { UI_EXTRA_ICONS, defIcon } from './icons';
import type { Tooltip } from './tooltip';
import { panelDrag } from './drag';

type Spec =
  | { kind: 'build'; items: string[] }
  | { kind: 'produce'; items: string[]; factories: Entity[]; facDef: string }
  | { kind: 'none'; hint: string };

interface Item {
  id: string;
  btn: HTMLButtonElement;
  cost: HTMLElement;
  badge: HTMLElement;
  sweep: HTMLElement;
  lock: HTMLElement;
  key: string;
}

const LONG_MS = 480;
/** Yangilanish belgisi (yuqoriga strelka). */
const UP_ICON =
  '<svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M6 10V2.5M2.5 5.5 6 2l3.5 3.5"/></svg>';

export class BuildPanel {
  readonly root: HTMLElement;
  private title: HTMLElement;
  private grid: HTMLElement;
  private hint: HTMLElement;
  private items: Item[] = [];
  private specKey = '';
  private spec: Spec = { kind: 'none', hint: '' };
  private hoverId = '';

  constructor(
    private ctx: GameCtx,
    private ctrl: Controller,
    private tip: Tooltip,
  ) {
    this.title = h('h2', { class: 'panel-title' }, 'Qurilish');
    this.grid = h('div', { class: 'bp-grid', role: 'group', 'aria-label': 'Qurish menyusi' });
    this.hint = h('p', { class: 'bp-hint' });
    this.root = h('section', { class: 'buildpanel', 'aria-label': 'Qurilish va ishlab chiqarish' }, this.title, this.grid, this.hint);
  }

  get active(): boolean {
    return this.spec.kind !== 'none';
  }

  private computeSpec(): Spec {
    const ctx = this.ctx;
    const w = ctx.world;
    const builders = this.ctrl.selBuilders();
    if (builders.length) {
      const items: string[] = [];
      for (const b of builders) for (const id of w.def(b).builds) if (!items.includes(id)) items.push(id);
      return { kind: 'build', items };
    }
    const sel = this.ctrl.selected();
    if (sel.length && sel.every((e) => w.isBuilding(e))) {
      const facs = sel.filter((e) => w.isComplete(e) && w.def(e).builds.length > 0);
      const types = new Set(facs.map((f) => f.defId));
      if (types.size === 1) {
        const facDef = facs[0].defId;
        return { kind: 'produce', items: [...w.def(facs[0]).builds], factories: facs, facDef };
      }
      if (types.size > 1) return { kind: 'none', hint: 'Bitta turdagi zavodlarni tanlang.' };
      const inc = sel.some((e) => !w.isComplete(e));
      return { kind: 'none', hint: inc ? 'Bino qurilmoqda.' : "Bu bino hech narsa ishlab chiqarmaydi." };
    }
    if (ctx.inspectId) return { kind: 'none', hint: "Raqib ob'ekti — faqat ko'rish." };
    if (sel.length) return { kind: 'none', hint: 'Qurish uchun quruvchi yoki zavod tanlang.' };
    return { kind: 'none', hint: 'Quruvchi yoki zavodni tanlang.' };
  }

  /** Tanlov o'zgarganda va ~5 Hz da chaqiriladi. */
  update(): void {
    const spec = this.computeSpec();
    this.spec = spec;
    const key = spec.kind === 'none' ? `none|${spec.hint}` : `${spec.kind}|${spec.kind === 'produce' ? spec.facDef : ''}|${spec.items.join(',')}`;
    if (key !== this.specKey) {
      this.specKey = key;
      this.rebuild(spec);
    }
    if (spec.kind !== 'none') this.refresh(spec);
  }

  private rebuild(spec: Spec): void {
    this.tip.hide();
    this.hoverId = '';
    this.grid.replaceChildren();
    this.items = [];
    if (spec.kind === 'none') {
      setText(this.title, 'Qurilish');
      this.hint.hidden = false;
      setText(this.hint, spec.hint);
      return;
    }
    // Faqat yangilanishlar (masalan, ekstraktor -> T2): "Yaxshilash" paneli
    const upgrades = spec.kind === 'produce' && spec.items.every((id) => !!getDef(id).upgradeFrom);
    this.hint.hidden = !upgrades;
    if (upgrades) setText(this.hint, "Bino joyida yangilanadi; yangilanish paytida ham ishlashda davom etadi.");
    setText(
      this.title,
      spec.kind === 'build' ? 'Qurilish' : upgrades ? `Yaxshilash — ${getDef(spec.facDef).name}` : `Ishlab chiqarish — ${getDef(spec.facDef).name}`,
    );
    const showKeys = this.ctx.settings.showHotkeys;
    for (const id of spec.items) {
      const d = getDef(id);
      const keyEl = h('span', { class: 'bp-key mono', 'aria-hidden': 'true' }, showKeys && d.hotkey ? d.hotkey.toUpperCase() : '');
      const cost = h('span', { class: 'bp-cost mono' }, fmtNum(d.cost));
      const badge = h('span', { class: 'bp-badge mono', hidden: true });
      const sweep = h('span', { class: 'bp-sweep', 'aria-hidden': 'true' });
      const lock = h('span', { class: 'bp-lock', 'aria-hidden': 'true', html: UI_EXTRA_ICONS.lock });
      const up = !!d.upgradeFrom;
      const btn = h(
        'button',
        { class: up ? 'bp-item upgrade' : 'bp-item', type: 'button', 'data-id': id, 'aria-describedby': 'tf-tooltip' },
        sweep,
        up ? h('span', { class: 'bp-up', 'aria-hidden': 'true', html: UP_ICON }) : null,
        h('span', { class: 'bp-icon', html: defIcon(id) }),
        h('span', { class: 'bp-name' }, d.name),
        cost,
        lock,
        keyEl,
        badge,
      );
      const item: Item = { id, btn, cost, badge, sweep, lock, key: d.hotkey };
      this.wire(item);
      this.grid.append(btn);
      this.items.push(item);
    }
  }

  private wire(it: Item): void {
    const b = it.btn;
    let longTimer = 0;
    let longFired = false;
    let touchTip = false; // sensor: maslahat faqat bosib turilganda — qo'yib yuborilsa yopiladi
    let lastTouch = false;
    let dragged = false;
    b.addEventListener('click', (e) => {
      if (longFired || dragged) {
        longFired = false;
        dragged = false; // sudrash tugagach keladigan "click" — e'tiborsiz
        return;
      }
      this.activate(it.id, e.shiftKey ? 5 : 1);
    });
    b.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      // sensorda uzoq bosish contextmenu ham chiqaradi — u pointerdown taymerida allaqachon ishlangan
      if (lastTouch) return;
      if (this.spec.kind === 'produce') this.ctrl.produce(it.id, e.shiftKey ? -5 : -1);
    });
    // Sensor: uzoq bosish — bitta bekor qilish (ishlab chiqarishda) yoki ma'lumot
    b.addEventListener('pointerdown', (e) => {
      lastTouch = e.pointerType !== 'mouse';
      if (e.button === 0 && this.canDrag(it.id)) {
        dragged = false;
        panelDrag({
          btn: b,
          down: e,
          icon: defIcon(it.id),
          onStart: () => {
            dragged = true;
            window.clearTimeout(longTimer);
            this.tip.hide();
          },
          onMove: (p) => this.ctrl.dragFromPanel(it.id, p?.sx ?? null, p?.sy ?? null),
          onDrop: (p) => this.ctrl.dropFromPanel(p?.sx ?? null, p?.sy ?? null),
        });
      }
      if (e.pointerType === 'mouse') return;
      longFired = false;
      window.clearTimeout(longTimer);
      longTimer = window.setTimeout(() => {
        longFired = true;
        if (this.spec.kind === 'produce' && this.queuedCount(it.id) > 0) this.ctrl.produce(it.id, -1);
        else {
          touchTip = true;
          this.showTip(it);
        }
      }, LONG_MS);
    });
    const clear = (): void => {
      window.clearTimeout(longTimer);
      if (touchTip) {
        touchTip = false;
        this.tip.hide();
      }
    };
    b.addEventListener('pointerup', clear);
    b.addEventListener('pointercancel', clear);
    b.addEventListener('pointerleave', (e) => {
      clear();
      if (e.pointerType === 'mouse') {
        this.hoverId = '';
        this.tip.hide();
      }
    });
    b.addEventListener('pointerenter', (e) => {
      if (e.pointerType !== 'mouse') return;
      this.hoverId = it.id;
      this.showTip(it);
    });
    // faqat klaviatura fokusida (sensorda bosish ham fokus beradi — u yerda maslahat bosib turilgandagina)
    b.addEventListener('focus', () => {
      if (b.matches(':focus-visible')) this.showTip(it);
    });
    b.addEventListener('blur', () => {
      if (this.hoverId !== it.id) this.tip.hide();
    });
  }

  private showTip(it: Item): void {
    const w = this.ctx.world;
    const d = getDef(it.id);
    const credits = w.players[LOCAL_TEAM]?.credits ?? 0;
    this.tip.show(it.id, it.btn, {
      locked: !w.isUnlocked(it.id, LOCAL_TEAM),
      affordable: credits >= d.cost,
      hotkey: d.hotkey,
    });
  }

  /** Kartani xaritaga sudrash mumkinmi: bino (ochilgan) yoki tayyor atom raketa. */
  private canDrag(id: string): boolean {
    const d = getDef(id);
    const sp = this.spec;
    if (sp.kind === 'build') return !d.upgradeFrom && this.ctx.world.isUnlocked(id, LOCAL_TEAM);
    if (sp.kind === 'produce') return d.category === 'missile' && !!d.weapon && sp.factories.some((f) => f.ammo > 0);
    return false;
  }

  private activate(id: string, n: number): void {
    if (this.spec.kind === 'build') this.ctrl.beginPlacement(id);
    else if (this.spec.kind === 'produce') this.ctrl.produce(id, n);
  }

  private queuedCount(id: string): number {
    if (this.spec.kind !== 'produce') return 0;
    let c = 0;
    for (const f of this.spec.factories) for (const q of f.queue) if (q.defId === id) c++;
    return c;
  }

  private refresh(spec: Exclude<Spec, { kind: 'none' }>): void {
    const w = this.ctx.world;
    const credits = w.players[LOCAL_TEAM]?.credits ?? 0;
    const placing = this.ctrl.mode.kind === 'place' ? this.ctrl.mode.defId : '';
    for (const it of this.items) {
      const d = getDef(it.id);
      const locked = !w.isUnlocked(it.id, LOCAL_TEAM);
      setClass(it.btn, 'locked', locked);
      setClass(it.btn, 'poor', !locked && credits < d.cost);
      setClass(it.btn, 'active', placing === it.id);
      let count = 0;
      let prog = -1;
      if (spec.kind === 'produce') {
        for (const f of spec.factories) {
          f.queue.forEach((q, i) => {
            if (q.defId !== it.id) return;
            count++;
            if (i === 0) prog = Math.max(prog, q.progress / Math.max(1, d.buildTime));
          });
        }
      }
      // raketa: barcha stansiyalarda zaxira (tayyor + navbat) to'la — yana qo'shib bo'lmaydi
      const full =
        spec.kind === 'produce' && d.category === 'missile' && spec.factories.every((f) => f.ammo + f.queue.length >= w.def(f).stockMax);
      setClass(it.btn, 'full', full);
      const costEl = it.btn.querySelector('.bp-cost');
      if (costEl) setText(costEl as HTMLElement, full ? "To'la" : fmtNum(d.cost));
      it.badge.hidden = count === 0;
      setText(it.badge, String(count));
      setStyle(it.sweep, '--p', prog >= 0 ? (Math.round(prog * 100) / 100).toFixed(2) : '0');
      setClass(it.sweep, 'on', prog >= 0);
      const label = `${d.upgradeFrom ? 'Yaxshilash: ' : ''}${d.name}, ${fmtNum(d.cost)} kredit${count ? `, navbatda ${count}` : ''}${full ? ", zaxira to'la" : ''}${locked && d.requires ? `, talab: ${getDef(d.requires).name}` : ''}`;
      setAttr(it.btn, 'aria-label', label);
    }
    // Ko'rsatilayotgan maslahatni yangilash (narx yetarliligi o'zgarishi mumkin)
    if (this.hoverId) {
      const it = this.items.find((i) => i.id === this.hoverId);
      if (it) this.showTip(it);
    }
  }

  /** Panel tezkor tugmasi. */
  hotkey(key: string, shift: boolean): boolean {
    if (this.spec.kind === 'none') return false;
    const it = this.items.find((i) => i.key && i.key.toLowerCase() === key);
    if (!it) return false;
    this.activate(it.id, shift ? 5 : 1);
    return true;
  }
}
