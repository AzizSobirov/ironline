// Qurish/ishlab chiqarish elementlari uchun maslahat oynasi va qurol ma'lumoti formatlash.
import type { EntityDef, WeaponDef } from '../sim/defs';
import { getDef } from '../sim/defs';
import { TICKS_PER_SEC } from './ctx';
import { fmt1, fmtNum, h } from './dom';
import { UI_EXTRA_ICONS } from './icons';

/** Qurol: nishon turlari, masofa (tile), DPS; vsBuilding — binolarga ko'paytiruvchi (masalan "×4"), 100% bo'lsa null. */
export function weaponSummary(w: WeaponDef): { targets: string; range: string; dps: string; vsBuilding: string | null } {
  const t = w.intercept
    ? 'dushman snaryadlari'
    : w.targetsGround && w.targetsAir ? 'quruqlik + havo' : w.targetsAir ? 'faqat havo' : 'faqat quruqlik';
  const range = w.minRange ? `${fmt1(w.minRange / 1000)}–${fmt1(w.range / 1000)}` : fmt1(w.range / 1000);
  const dps = (w.damage * TICKS_PER_SEC) / Math.max(1, w.cooldown);
  const vb = w.vsBuilding ?? 100;
  const vsBuilding = vb !== 100 && w.targetsGround ? `×${fmt1(vb / 100)}` : null;
  return { targets: t, range: `${range} tile`, dps: fmt1(dps), vsBuilding };
}

/** Ta'mirlash maskani: "N%/s, radius R tile"; davolamasa null. */
export function healSummary(d: EntityDef): string | null {
  if (d.healRange <= 0 || d.healRate <= 0) return null;
  return `${fmt1(d.healRate)}%/s, radius ${fmt1(d.healRange / 1000)} tile, ${d.healTargets} ta birlik`;
}

export function buildSeconds(d: EntityDef): string {
  return `${fmt1(d.buildTime / TICKS_PER_SEC)} s`;
}

function row(label: string, value: string, cls = ''): HTMLElement {
  return h('div', { class: `tt-row ${cls}` }, h('span', { class: 'tt-k' }, label), h('span', { class: 'tt-v' }, value));
}

export class Tooltip {
  readonly root: HTMLElement;
  private shownFor = '';

  constructor() {
    this.root = h('div', { class: 'tooltip', role: 'tooltip', id: 'tf-tooltip', hidden: true });
  }

  /** anchor yonida (chap tomonda, sig'masa — tepada) ko'rsatish. */
  show(defId: string, anchor: HTMLElement, opts: { locked: boolean; affordable: boolean; hotkey: string }): void {
    const d = getDef(defId);
    const key = `${defId}|${opts.locked}|${opts.affordable}`;
    if (this.shownFor !== key) {
      this.shownFor = key;
      const r = this.root;
      r.replaceChildren();
      r.append(
        h(
          'div',
          { class: 'tt-head' },
          h('span', { class: 'tt-name' }, d.name, d.upgradeFrom ? h('span', { class: 'tag tag-up' }, 'Yaxshilash') : null),
          opts.hotkey ? h('kbd', null, opts.hotkey.toUpperCase()) : null,
        ),
        h(
          'div',
          { class: 'tt-meta' },
          h('span', { class: opts.affordable ? 'tt-cost mono' : 'tt-cost mono bad' }, `${fmtNum(d.cost)} kr`),
          h('span', { class: 'mono' }, buildSeconds(d)),
          h('span', { class: 'mono' }, `${fmtNum(d.hp)} HP`),
        ),
      );
      if (d.desc) r.append(h('p', { class: 'tt-desc' }, d.desc));
      const from = d.upgradeFrom ? getDef(d.upgradeFrom) : null;
      if (from) r.append(h('p', { class: 'tt-desc tt-up' }, `${from.name} joyida yangilanadi (bino yo'qolmaydi).`));
      if (d.weapon && d.category === 'missile') {
        r.append(row('Zarba', fmtNum(d.weapon.damage), 'mono'), row('Portlash', `${fmt1(d.weapon.splash / 1000)} tile`, 'mono'));
      } else if (d.weapon) {
        const w = weaponSummary(d.weapon);
        r.append(row('Nishon', w.targets), row('Masofa', w.range, 'mono'), row('DPS', w.dps, 'mono'));
        if (w.vsBuilding) r.append(row('Binolarga', w.vsBuilding, 'mono'));
        if (d.weapon.splash > 0) r.append(row('Portlash', `${fmt1(d.weapon.splash / 1000)} tile`, 'mono'));
      }
      if (d.income > 0) {
        const delta = from && d.income > from.income ? ` (+${d.income - from.income})` : '';
        r.append(row('Daromad', `+${d.income}/s${delta}`, 'mono'));
      }
      const heal = healSummary(d);
      if (heal) r.append(row("Ta'mirlash", heal, 'mono'));
      if (d.armor > 0) {
        const delta = from && d.armor > from.armor ? ` (+${d.armor - from.armor})` : '';
        r.append(row('Zirh', `${d.armor}${delta}`, 'mono'));
      }
      if (d.capacity > 0) r.append(row("Sig'im", `${d.capacity} o'rin`, 'mono'));
      if (d.stockMax > 0) r.append(row('Zaxira', `${d.stockMax} raketa`, 'mono'));
      if (d.speed > 0) r.append(row('Tezlik', `${fmt1((d.speed * TICKS_PER_SEC) / 1000)} tile/s`, 'mono'));
      if (opts.locked && d.requires)
        r.append(h('div', { class: 'tt-lock' }, h('span', { class: 'tt-lock-ic', html: UI_EXTRA_ICONS.lock }), h('span', null, `Talab: ${getDef(d.requires).name}`)));
    }
    this.root.hidden = false;
    // Joylash (faqat ko'rsatishda o'qiladi — har kadrda emas)
    const a = anchor.getBoundingClientRect();
    const tw = this.root.offsetWidth;
    const th = this.root.offsetHeight;
    let x = a.left - tw - 8;
    let y = a.top;
    if (x < 8) {
      x = Math.max(8, Math.min(window.innerWidth - tw - 8, a.left));
      y = a.top - th - 8;
    }
    y = Math.max(48, Math.min(window.innerHeight - th - 8, y));
    this.root.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
  }

  hide(): void {
    this.root.hidden = true;
    this.shownFor = '';
  }
}
