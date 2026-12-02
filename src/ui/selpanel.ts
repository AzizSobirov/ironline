// Pastki tanlov paneli: bitta ob'ekt ma'lumoti yoki turlar bo'yicha guruhlar + buyruq tugmalari.
import type { Entity, Stance } from '../sim/types';
import { getDef } from '../sim/defs';
import type { Controller } from './controller';
import { LOCAL_TEAM, TEAM_CSS, type GameCtx } from './ctx';
import { fmtNum, h, setAttr, setClass, setStyle, setText } from './dom';
import { UI_ICONS, defIcon } from './icons';
import { healSummary, weaponSummary } from './tooltip';

const STANCES: { id: Stance; label: string; icon: string }[] = [
  { id: 'aggressive', label: 'Agressiv', icon: UI_ICONS.aggressive },
  { id: 'hold', label: 'Joyida tur', icon: UI_ICONS.hold },
  { id: 'passive', label: 'Passiv', icon: UI_ICONS.passive },
];

interface CmdBtn {
  el: HTMLButtonElement;
  label: HTMLElement;
}

export class SelectionPanel {
  readonly root: HTMLElement;
  private info: HTMLElement;
  private cmds: HTMLElement;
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
  private stanceBox: HTMLElement;
  private stanceBtns = new Map<Stance, HTMLButtonElement>();

  constructor(
    private ctx: GameCtx,
    private ctrl: Controller,
  ) {
    this.info = h('div', { class: 'sp-info' });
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

    this.stanceBox = h('div', { class: 'stances', role: 'group', 'aria-label': 'Xulq-atvor' });
    for (const s of STANCES) {
      const b = h(
        'button',
        { class: 'stance', type: 'button', 'aria-pressed': 'false', 'aria-label': s.label, title: s.label, onclick: () => this.ctrl.setStance(s.id) },
        h('span', { class: 'cmd-icon', html: s.icon }),
        h('span', { class: 'cmd-label' }, s.label),
      );
      this.stanceBtns.set(s.id, b);
      this.stanceBox.append(b);
    }
    this.cmds = h(
      'div',
      { class: 'sp-cmds', role: 'toolbar', 'aria-label': 'Buyruqlar' },
      h('div', { class: 'cmd-grid' }, this.bAttack.el, this.bStop.el, this.bPatrol.el, this.bGuard.el, this.bDestruct.el),
      this.stanceBox,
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
      if (sel.length === 1) this.buildSingle(sel[0], true);
      else if (sel.length > 1) this.buildMulti(sel);
      else if (inspect) this.buildSingle(inspect, false);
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
        ),
        h('div', { class: 'hp' }, h('span', { class: 'hp-bar' }, this.hpFill), this.hpText),
        this.status,
      ),
    );
    this.info.append(head);
    if (d.desc) this.info.append(h('p', { class: 'sp-desc' }, d.desc));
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
    if (chips.childElementCount) this.info.append(chips);
    if (own && d.category === 'building' && d.builds.length) {
      this.queueEl = h('div', { class: 'sp-queue', 'aria-label': 'Ishlab chiqarish navbati' });
      this.info.append(this.queueEl);
    }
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
    const armed = this.ctrl.destructArmed();
    setClass(this.bDestruct.el, 'armed', armed);
    setText(this.bDestruct.label, armed ? 'Tasdiqlang' : "O'zini portlat");

    const withWeapon = sel.filter((e) => !!w.def(e).weapon);
    this.stanceBox.hidden = withWeapon.length === 0;
    if (withWeapon.length) {
      const first = withWeapon[0].stance;
      const same = withWeapon.every((e) => e.stance === first);
      for (const [id, b] of this.stanceBtns) setAttr(b, 'aria-pressed', same && id === first ? 'true' : 'false');
    }
  }
}

function chip(k: string, v: string): HTMLElement {
  return h('span', { class: 'chip' }, h('span', { class: 'chip-k' }, k), h('span', { class: 'chip-v mono' }, v));
}
