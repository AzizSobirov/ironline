// Pastki tanlov paneli: bitta ob'ekt ma'lumoti yoki turlar bo'yicha guruhlar + buyruq tugmalari.
import type { Entity } from '../sim/types';
import { cargoSize, getDef } from '../sim/defs';
import type { Controller } from './controller';
import { LOCAL_TEAM, TEAM_CSS, type GameCtx } from './ctx';
import { fmtNum, h, setAttr, setClass, setStyle, setText } from './dom';
import { UI_ICONS, defIcon } from './icons';
import { healSummary, weaponSummary } from './tooltip';

interface CmdBtn {
  el: HTMLButtonElement;
  label: HTMLElement;
}

export class SelectionPanel {
  readonly root: HTMLElement;
  private info: HTMLElement;
  private cmds: HTMLElement;
  /**
   * Tafsilotlar (tavsif + ko'rsatkichlar): ⓘ tugmasiga hover/fokusda yoki bosilganda ochiladi.
   * Panel clip-path bilan kesilgani uchun u panel ichida emas — hud.ts uni HUD ildiziga qo'yadi (position: fixed).
   */
  readonly detail: HTMLElement;
  private detailHover = false;
  private detailPinned = false;
  private detailBtn: HTMLButtonElement | null = null;
  private key = '';
  // bitta ob'ekt ko'rinishidagi yangilanadigan elementlar
  private hpFill: HTMLElement | null = null;
  private hpText: HTMLElement | null = null;
  private status: HTMLElement | null = null;
  private queueEl: HTMLElement | null = null;
  private queueKey = '';
  // guruhlar ko'rinishi
  private groupEls = new Map<string, { count: HTMLElement; hp: HTMLElement }>();
  // buyruqlar
  private bAttack: CmdBtn;
  private bStop: CmdBtn;
  private bPatrol: CmdBtn;
  private bGuard: CmdBtn;
  private bDestruct: CmdBtn;
  private bUnload: CmdBtn;
  private bLaunch: CmdBtn;

  constructor(
    private ctx: GameCtx,
    private ctrl: Controller,
  ) {
    this.info = h('div', { class: 'sp-info' });
    this.detail = h('div', { class: 'tooltip sp-detail', id: 'sp-detail', role: 'tooltip', hidden: true });
    const mk = (icon: string, label: string, key: string, fn: () => void, cls = ''): CmdBtn => {
      const lab = h('span', { class: 'cmd-label' }, label);
      const el = h(
        'button',
        { class: `cmd ${cls}`, type: 'button', 'aria-label': `${label} (${key})`, title: `${label} (${key})`, onclick: fn },
        h('span', { class: 'cmd-icon', html: icon }),
        lab,
        h('kbd', { 'aria-hidden': 'true' }, key),
      );
      return { el, label: lab };
    };
    this.bAttack = mk(UI_ICONS.attackMove, 'Hujum-yurish', 'A', () => this.ctrl.beginTarget('attackMove'));
    this.bStop = mk(UI_ICONS.stop, "To'xtat", 'S', () => this.ctrl.stop());
    this.bPatrol = mk(UI_ICONS.patrol, 'Patrul', 'P', () => this.ctrl.beginTarget('patrol'));
    this.bGuard = mk(UI_ICONS.guard, "Qo'riqla", 'G', () => this.ctrl.beginTarget('guard'));
    this.bDestruct = mk(UI_ICONS.destruct, "O'zini portlat", 'Del', () => this.ctrl.selfDestruct(), 'cmd-danger');
    this.bUnload = mk(UI_ICONS.unload, 'Tushirish', 'U', () => this.ctrl.beginTarget('unload'));
    this.bLaunch = mk(UI_ICONS.launch, 'Uchirish', 'L', () => this.ctrl.beginTarget('launch'), 'cmd-danger');

    this.cmds = h(
      'div',
      { class: 'sp-cmds', role: 'toolbar', 'aria-label': 'Buyruqlar' },
      h('div', { class: 'cmd-grid' }, this.bAttack.el, this.bStop.el, this.bPatrol.el, this.bGuard.el, this.bUnload.el, this.bLaunch.el, this.bDestruct.el),
    );
    this.root = h('section', { class: 'selpanel', 'aria-label': 'Tanlov', hidden: true }, this.info, this.cmds);
  }

  update(): void {
    const w = this.ctx.world;
    const sel = this.ctrl.selected();
    const inspect = this.ctx.inspectId ? w.entityById(this.ctx.inspectId) : undefined;

    let key: string;
    if (sel.length === 1) key = `s|${sel[0].id}`;
    else if (sel.length > 1) {
      const types = new Map<string, number>();
      for (const e of sel) types.set(e.defId, (types.get(e.defId) ?? 0) + 1);
      key = `m|${[...types.keys()].join(',')}`;
    } else if (inspect) key = `i|${inspect.id}`;
    else key = 'none';

    if (key !== this.key) {
      this.key = key;
      this.root.hidden = key === 'none';
      this.hpFill = this.hpText = this.status = this.queueEl = null;
      this.queueKey = '';
      this.groupEls.clear();
      this.info.replaceChildren();
      this.detail.replaceChildren();
      this.detailBtn = null;
      this.detailHover = false;
      if (sel.length === 1) this.buildSingle(sel[0], true);
      else if (sel.length > 1) this.buildMulti(sel);
      else if (inspect) this.buildSingle(inspect, false);
      this.syncDetail(); // qadalgan bo'lsa — yangi ob'ekt tafsilotlari ochiq qoladi
    }
    if (key === 'none') return;

    if (sel.length === 1) this.refreshSingle(sel[0]);
    else if (sel.length > 1) this.refreshMulti(sel);
    else if (inspect) this.refreshSingle(inspect);
    this.refreshCmds(sel);
  }

  // -------------------------------------------------------------- bitta ob'ekt

  private buildSingle(e: Entity, own: boolean): void {
    const w = this.ctx.world;
    const d = w.def(e);
    const enemy = w.isEnemy(LOCAL_TEAM, e.team);
    this.hpFill = h('span', { class: 'hp-fill' });
    this.hpText = h('span', { class: 'hp-text mono' });
    this.status = h('span', { class: 'sp-status' });
    const head = h(
      'div',
      { class: 'sp-head' },
      h('span', { class: 'sp-icon', style: `color:${TEAM_CSS[e.team] ?? '#aaa'}`, html: defIcon(e.defId) }),
      h(
        'div',
        { class: 'sp-titles' },
        h(
          'div',
          { class: 'sp-name' },
          d.name,
          !own ? h('span', { class: enemy ? 'tag tag-enemy' : 'tag' }, enemy ? 'Raqib' : 'Begona') : null,
          this.makeDetailBtn(),
        ),
        h('div', { class: 'hp' }, h('span', { class: 'hp-bar' }, this.hpFill), this.hpText),
        this.status,
      ),
    );
    this.info.append(head);
    if (d.desc) this.detail.append(h('p', { class: 'sp-desc' }, d.desc));
    const chips = h('div', { class: 'chips' });
    if (d.weapon) {
      const ws = weaponSummary(d.weapon);
      chips.append(chip('Nishon', ws.targets), chip('Masofa', ws.range), chip('DPS', ws.dps));
      if (ws.vsBuilding) chips.append(chip('Binolarga', ws.vsBuilding));
    }
    if (d.armor > 0) chips.append(chip('Zirh', String(d.armor)));
    if (d.income > 0) chips.append(chip('Daromad', `+${d.income}/s`));
    const heal = healSummary(d);
    if (heal) chips.append(chip("Ta'mirlash", heal));
    if (chips.childElementCount) this.detail.append(chips);
    if (this.detailBtn) this.detailBtn.hidden = this.detail.childElementCount === 0;
    if (own && d.category === 'building' && d.builds.length) {
      this.queueEl = h('div', { class: 'sp-queue', 'aria-label': 'Ishlab chiqarish navbati' });
      this.info.append(this.queueEl);
    }
  }

  /** ⓘ tugmasi: hover/fokus — vaqtincha ko'rsatadi (CSS), bosish — ochiq qoldiradi (sensor uchun ham). */
  private makeDetailBtn(): HTMLButtonElement {
    const b = h('button', {
      class: 'sp-hint',
      type: 'button',
      title: 'Tafsilotlar',
      'aria-label': 'Tafsilotlar',
      'aria-controls': 'sp-detail',
      html: UI_ICONS.info,
      onclick: () => {
        if (touch) return; // sensorda: faqat bosib turilganda (pin yo'q)
        this.detailPinned = !this.detailPinned;
        this.syncDetail();
      },
    });
    let touch = false;
    const hover = (on: boolean) => () => {
      this.detailHover = on;
      this.syncDetail();
    };
    b.addEventListener('pointerenter', (e) => e.pointerType === 'mouse' && hover(true)());
    b.addEventListener('pointerleave', hover(false));
    // sensor: bosib turilganda ko'rinadi, qo'yib yuborilsa yo'qoladi
    b.addEventListener('pointerdown', (e) => {
      touch = e.pointerType !== 'mouse';
      if (touch) hover(true)();
    });
    b.addEventListener('pointerup', (e) => e.pointerType !== 'mouse' && hover(false)());
    b.addEventListener('pointercancel', hover(false));
    b.addEventListener('contextmenu', (e) => e.preventDefault());
    b.addEventListener('focus', () => b.matches(':focus-visible') && hover(true)());
    b.addEventListener('blur', hover(false));
    this.detailBtn = b;
    return b;
  }

  /** Tafsilotlarni ko'rsatish/yashirish va ⓘ tugmasi yoniga joylash (faqat holat o'zgarganda o'qiladi). */
  private syncDetail(): void {
    const b = this.detailBtn;
    const show = !!b && !b.hidden && this.detail.childElementCount > 0 && !this.root.hidden && (this.detailPinned || this.detailHover);
    if (b) {
      setAttr(b, 'aria-expanded', this.detailPinned ? 'true' : 'false');
      setClass(b, 'on', this.detailPinned);
    }
    this.detail.hidden = !show;
    if (!show || !b) return;
    const a = b.getBoundingClientRect();
    const tw = this.detail.offsetWidth;
    const th = this.detail.offsetHeight;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    // avval chapda (panel o'ng sidebar'da bo'lsa), sig'masa — tepada; ekran ichida qisiladi
    let x = a.left - tw - 10;
    let y = a.top - 8;
    if (x < 8) {
      x = Math.min(Math.max(8, a.left - 12), vw - tw - 8);
      y = a.top - th - 10;
      if (y < 8) y = a.bottom + 10;
    }
    y = Math.max(8, Math.min(y, vh - th - 8));
    this.detail.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
  }

  private refreshSingle(e: Entity): void {
    const w = this.ctx.world;
    const d = w.def(e);
    const k = Math.max(0, Math.min(1, e.hp / Math.max(1, d.hp)));
    if (this.hpFill) {
      setStyle(this.hpFill, '--k', k.toFixed(3));
      setClass(this.hpFill, 'low', k < 0.35);
      setClass(this.hpFill, 'mid', k >= 0.35 && k < 0.7);
    }
    if (this.hpText) setText(this.hpText, `${fmtNum(Math.max(0, e.hp))} / ${fmtNum(d.hp)}`);
    if (this.status) {
      let s = '';
      if (!w.isComplete(e)) s = `Qurilmoqda ${Math.floor((e.built / Math.max(1, d.buildTime)) * 100)}%`;
      else if (e.queue.length && getDef(e.queue[0].defId).upgradeFrom) {
        const q = e.queue[0];
        s = `Yaxshilanmoqda ${Math.floor((q.progress / Math.max(1, getDef(q.defId).buildTime)) * 100)}%`;
      } else if (e.queue.length) s = `Navbatda: ${e.queue.length}`;
      if (d.stockMax > 0 && w.isComplete(e)) s = `Raketa: ${e.ammo}/${d.stockMax}${s ? ` · ${s}` : ''}`;
      if (d.capacity > 0) {
        let used = 0;
        for (const c of e.cargo) used += cargoSize(w.def(c));
        s = `Yuk: ${used}/${d.capacity}${e.cargo.length ? ` (${e.cargo.length} ta)` : ''}`;
      }
      setText(this.status, s);
    }
    if (this.queueEl) {
      const qk = e.queue.map((q) => q.defId).join(',');
      if (qk !== this.queueKey) {
        this.queueKey = qk;
        this.queueEl.replaceChildren();
        e.queue.slice(0, 8).forEach((q, i) => {
          const b = h(
            'button',
            {
              class: 'q-item',
              type: 'button',
              'aria-label': `${getDef(q.defId).name} — bekor qilish`,
              title: `${getDef(q.defId).name} — bekor qilish`,
              onclick: () => this.ctx.submit({ type: 'produce', factoryIds: [e.id], defId: q.defId, count: -1 }),
            },
            h('span', { class: 'q-sweep', 'aria-hidden': 'true' }),
            h('span', { class: 'q-icon', html: defIcon(q.defId) }),
          );
          if (i === 0) b.classList.add('first');
          this.queueEl!.append(b);
        });
        if (e.queue.length > 8) this.queueEl.append(h('span', { class: 'q-more mono' }, `+${e.queue.length - 8}`));
      }
      const first = this.queueEl.querySelector<HTMLElement>('.q-item.first .q-sweep');
      if (first && e.queue[0]) setStyle(first, '--p', (e.queue[0].progress / Math.max(1, getDef(e.queue[0].defId).buildTime)).toFixed(2));
    }
  }

  // -------------------------------------------------------------- ko'p ob'ekt

  private buildMulti(sel: Entity[]): void {
    const order: string[] = [];
    for (const e of sel) if (!order.includes(e.defId)) order.push(e.defId);
    const grid = h('div', { class: 'groups' });
    for (const id of order) {
      const count = h('span', { class: 'g-count mono' });
      const hp = h('span', { class: 'g-hp' });
      const name = getDef(id).name;
      const b = h(
        'button',
        {
          class: 'g-item',
          type: 'button',
          title: `${name} — bosish: faqat shular, Shift: olib tashlash`,
          'aria-label': `${name}: faqat shularni qoldirish (Shift — olib tashlash)`,
        },
        h('span', { class: 'g-icon', html: defIcon(id) }),
        count,
        h('span', { class: 'g-hpbar' }, hp),
      );
      b.addEventListener('click', (ev) => {
        if (ev.shiftKey) this.ctrl.removeType(id);
        else this.ctrl.keepOnlyType(id);
      });
      b.addEventListener('contextmenu', (ev) => {
        ev.preventDefault();
        this.ctrl.removeType(id);
      });
      this.groupEls.set(id, { count, hp });
      grid.append(b);
    }
    this.info.append(h('div', { class: 'sp-multi-head' }, h('span', null, 'Tanlangan'), h('span', { class: 'mono sp-total' })), grid);
  }

  private refreshMulti(sel: Entity[]): void {
    const w = this.ctx.world;
    const agg = new Map<string, { n: number; hp: number; max: number }>();
    for (const e of sel) {
      const a = agg.get(e.defId) ?? { n: 0, hp: 0, max: 0 };
      a.n++;
      a.hp += Math.max(0, e.hp);
      a.max += w.def(e).hp;
      agg.set(e.defId, a);
    }
    for (const [id, g] of this.groupEls) {
      const a = agg.get(id);
      setText(g.count, a ? String(a.n) : '0');
      setStyle(g.hp, '--k', a ? (a.hp / Math.max(1, a.max)).toFixed(3) : '0');
    }
    const total = this.info.querySelector<HTMLElement>('.sp-total');
    if (total) setText(total, String(sel.length));
  }

  // ------------------------------------------------------------------ buyruqlar

  private refreshCmds(sel: Entity[]): void {
    const w = this.ctx.world;
    const own = sel.length > 0;
    this.cmds.hidden = !own;
    if (!own) return;
    const units = sel.filter((e) => !w.isBuilding(e));
    const hasUnits = units.length > 0;
    this.bAttack.el.disabled = !hasUnits;
    this.bStop.el.disabled = !hasUnits;
    this.bPatrol.el.disabled = !hasUnits;
    this.bGuard.el.disabled = !hasUnits;
    const m = this.ctrl.mode;
    setClass(this.bAttack.el, 'on', m.kind === 'target' && m.cmd === 'attackMove');
    setClass(this.bPatrol.el, 'on', m.kind === 'target' && m.cmd === 'patrol');
    setClass(this.bGuard.el, 'on', m.kind === 'target' && m.cmd === 'guard');
    const trs = this.ctrl.selTransports();
    this.bUnload.el.hidden = trs.length === 0;
    this.bUnload.el.disabled = !trs.some((t) => t.cargo.length > 0);
    setClass(this.bUnload.el, 'on', m.kind === 'target' && m.cmd === 'unload');
    const silos = this.ctrl.selSilos();
    this.bLaunch.el.hidden = silos.length === 0;
    this.bLaunch.el.disabled = !silos.some((f) => f.ammo > 0);
    setClass(this.bLaunch.el, 'on', m.kind === 'target' && m.cmd === 'launch');
    const armed = this.ctrl.destructArmed();
    setClass(this.bDestruct.el, 'armed', armed);
    this.bDestruct.el.disabled = !this.ctrl.hasOwnSelected();
    setText(this.bDestruct.label, armed ? 'Tasdiqlang' : "O'zini portlat");

  }
}

function chip(k: string, v: string): HTMLElement {
  return h('span', { class: 'chip' }, h('span', { class: 'chip-k' }, k), h('span', { class: 'chip-v mono' }, v));
}
