// O'yin ichidagi HUD: yuqori panel, o'ng sidebar (minimap + qurish), pastki tanlov paneli,
// xabarlar, rejim chipi va sensor boshqaruvlari. DOM ~5 Hz da, faqat o'zgarganda yoziladi.
import type { Input } from '../game/input';
import { fullscreenSupported, onFullscreenChange, toggleFullscreen } from './fullscreen';
import { MILLI_TO_PX } from '../game/camera';
import type { SimEvent, WorldView } from '../sim/types';
import { getDef } from '../sim/defs';
import { BuildPanel } from './buildpanel';
import type { Controller } from './controller';
import { LOCAL_TEAM, TICKS_PER_SEC, type GameCtx } from './ctx';
import { fmtNum, fmtTime, h, setAttr, setClass, setText } from './dom';
import { UI_ICONS } from './icons';
import { Minimap } from './minimap';
import { SelectionPanel } from './selpanel';
import { Toasts } from './toasts';
import { Tooltip } from './tooltip';

export interface HudHandlers {
  pause(): void;
  cycleSpeed(): void;
}

const HUD_MS = 200; // ~5 Hz
const MINIMAP_MS = 80; // ~12 Hz

export class Hud {
  readonly root: HTMLElement;
  readonly toasts = new Toasts();
  readonly tooltip = new Tooltip();
  readonly minimap: Minimap;
  readonly build: BuildPanel;
  readonly sel: SelectionPanel;

  private credits: HTMLElement;
  private income: HTMLElement;
  private units: HTMLElement;
  private unitsBox: HTMLElement;
  private time: HTMLElement;
  private speedBtn: HTMLButtonElement;
  private perfFps = h('span', { class: 'perf-val' }, '–');
  private perfMs = h('span', { class: 'perf-val' }, '–');
  private perfPing = h('span', { class: 'perf-val' }, '–');
  private perfPingBox = h('span', { class: 'perf-item', hidden: true }, 'Ping ', this.perfPing);
  private perfBox = h(
    'div',
    { class: 'tb-stat tb-perf mono', title: 'Kadrlar/soniya · bitta kadrga ketgan vaqt · serverga ping' },
    h('span', { class: 'perf-item' }, this.perfFps, ' FPS'),
    h('span', { class: 'perf-item' }, this.perfMs, ' ms'),
    this.perfPingBox,
  );
  private sidebar: HTMLElement;
  private drawerBtn: HTMLButtonElement;
  private modeChip: HTMLElement;
  private specChip: HTMLElement;
  private modeBtnText: HTMLElement;
  private modeText: HTMLElement;
  private placeBar: HTMLElement;

  private hudT = 0;
  private mmT = 0;
  private dirty = true;
  private lastProducedToast = -1e9;

  constructor(
    private ctx: GameCtx,
    private ctrl: Controller,
    private input: Input,
    handlers: HudHandlers,
  ) {
    // ---- yuqori panel
    this.credits = h('span', { class: 'tb-val mono' }, '0');
    this.income = h('span', { class: 'tb-sub mono' }, '+0/s');
    this.units = h('span', { class: 'tb-val mono' }, '0/0');
    this.time = h('span', { class: 'tb-val mono' }, '00:00');
    this.unitsBox = h('div', { class: 'tb-stat', title: 'Birliklar / limit' }, h('span', { class: 'tb-ic', html: UI_ICONS.units }), this.units);
    this.speedBtn = h('button', { class: 'tb-btn mono', type: 'button', 'aria-label': "O'yin tezligi: 1x", title: 'Tezlik', onclick: handlers.cycleSpeed }, '1x');
    this.drawerBtn = h(
      'button',
      { class: 'tb-btn drawer-btn', type: 'button', 'aria-label': 'Qurish panelini ochish', 'aria-expanded': 'false', 'aria-controls': 'tf-sidebar', onclick: () => this.toggleDrawer() },
      h('span', { class: 'tb-ic', html: UI_ICONS.menu }),
      h('span', { class: 'drawer-label' }, 'Panel'),
    );
    const topbar = h(
      'header',
      { class: 'topbar' },
      h(
        'div',
        { class: 'tb-left' },
        h(
          'div',
          { class: 'tb-stat tb-credits', title: 'Kredit va daromad' },
          h('span', { class: 'tb-ic accent', html: UI_ICONS.credits }),
          this.credits,
          this.income,
        ),
        this.unitsBox,
        h('div', { class: 'tb-stat', title: "O'yin vaqti" }, h('span', { class: 'tb-ic', html: UI_ICONS.clock }), this.time),
      ),
      h(
        'div',
        { class: 'tb-right' },
        this.perfBox,
        this.speedBtn,
        fullscreenSupported() ? this.makeFsBtn() : null,
        h('button', { class: 'tb-btn', type: 'button', 'aria-label': 'Pauza (Esc)', title: 'Pauza (Esc)', html: UI_ICONS.pause, onclick: handlers.pause }),
        this.drawerBtn,
      ),
    );

    // ---- sidebar
    this.minimap = new Minimap({
      left: (wx, wy, shift) => this.ctrl.minimapLeft(wx, wy, shift),
      right: (wx, wy, shift) => this.ctrl.minimapRight(wx, wy, shift),
      camera: (wx, wy) => this.ctrl.centerCamera(wx, wy),
    });
    this.build = new BuildPanel(ctx, ctrl, this.tooltip);
    this.sidebar = h('aside', { class: 'sidebar', id: 'tf-sidebar', 'aria-label': 'Minimap va qurilish' }, this.minimap.root, this.build.root);
    ctrl.panelActive = () => this.build.active;
    ctrl.panelHotkey = (k, shift) => this.build.hotkey(k, shift);

    // ---- pastki panel
    this.sel = new SelectionPanel(ctx, ctrl);

    // ---- rejim chipi
    this.modeText = h('span', null);
    this.modeBtnText = h('span', null, 'Bekor');
    this.modeChip = h(
      'div',
      { class: 'modechip', hidden: true, role: 'status' },
      this.modeText,
      h('button', { class: 'chip-btn', type: 'button', onclick: () => this.ctrl.cancelMode() }, this.modeBtnText, h('kbd', null, 'Esc')),
    );

    // ---- tomosha rejimi chipi
    this.specChip = h(
      'div',
      { class: 'modechip spec-chip', hidden: true, role: 'status' },
      h('span', null, 'Tomosha rejimi — faqat ko\'rish'),
      h('button', { class: 'chip-btn', type: 'button', onclick: handlers.pause }, 'Menyu'),
    );

    // ---- sensor boshqaruvlari
    this.placeBar = h(
      'div',
      { class: 'placebar', hidden: true },
      h('button', { class: 'btn btn-primary', type: 'button', onclick: () => this.ctrl.confirmPlacement(false) }, 'Qurish'),
      // qurib, rejimda qoladi — keyingi nusxani darhol joylash (klaviaturadagi Shift+bosish o'rnida)
      h('button', { class: 'btn', type: 'button', 'aria-label': "Qurish va yana qo'yish", onclick: () => this.ctrl.confirmPlacement(true) }, 'Qurish +'),
      h('button', { class: 'btn', type: 'button', onclick: () => this.ctrl.cancelMode() }, 'Bekor'),
    );

    this.root = h(
      'div',
      { class: 'hud', hidden: true },
      topbar,
      this.sidebar,
      h('div', { class: 'center-top' }, this.specChip, this.modeChip, this.placeBar, this.toasts.root),
      h(
        'div',
        { class: 'touchbar' },
        h(
          'button',
          { class: 'fab', type: 'button', 'aria-label': "Armiyani tanlash (ikki marta — butun xaritadagi)", onclick: () => this.ctrl.selectArmy() },
          h('span', { class: 'cmd-icon', html: UI_ICONS.units }),
          h('span', null, 'Armiya'),
        ),
      ),
      this.tooltip.root,
      this.sel.detail,
    );

    // Keng ekranda va telefon landscape'da tanlov paneli o'ng sidebar ichida (minimap ostida); portret/torda — pastda suzuvchi panel
    const wide = window.matchMedia('(min-width: 901px), (orientation: landscape) and (min-width: 560px)');
    const placeSel = (): void => {
      if (wide.matches) this.sidebar.insertBefore(this.sel.root, this.build.root);
      else this.root.append(this.sel.root);
      setClass(this.sel.root, 'in-side', wide.matches);
    };
    wide.addEventListener('change', placeSel);
    placeSel();

    // Sichqoncha bilan bosilgan tugmadan fokusni olib tashlaymiz (Space/Enter keyin o'yinga ketadi)
    this.root.addEventListener('pointerup', (e) => {
      if (e.pointerType !== 'mouse') return;
      const a = document.activeElement;
      if (a instanceof HTMLButtonElement && this.root.contains(a)) a.blur();
    });
    window.addEventListener('resize', () => {
      this.minimap.layout();
      this.dirty = true;
    });

    ctrl.onModeChange = () => this.onModeChange();
  }

  show(on: boolean): void {
    this.root.hidden = !on;
    if (on) {
      this.minimap.layout();
      this.dirty = true;
    } else this.tooltip.hide();
  }

  setWorld(world: WorldView): void {
    this.toasts.clear();
    this.minimap.setWorld(world);
    this.setDrawer(false);
    this.lastProducedToast = -1e9;
    this.dirty = true;
  }

  /** Yuqori paneldagi ishlash ko'rsatkichlari. ping < 0 — yashiriladi (yolg'iz o'yin). */
  setPerf(show: boolean, fps: number, ms: number, ping: number): void {
    this.perfBox.hidden = !show;
    if (!show) return;
    this.perfFps.textContent = String(Math.round(fps));
    this.perfMs.textContent = ms.toFixed(1);
    this.perfBox.dataset.fps = fps < 25 ? 'bad' : fps < 45 ? 'warn' : 'ok';
    this.perfPingBox.hidden = ping < 0;
    if (ping >= 0) {
      this.perfPing.textContent = `${Math.round(ping)} ms`;
      this.perfPingBox.dataset.q = ping > 150 ? 'bad' : ping > 60 ? 'warn' : 'ok';
    }
  }

  /** Tomosha rejimi: chip ko'rinadi, armiya tugmasi yashiriladi. */
  setSpectating(on: boolean): void {
    this.specChip.hidden = !on;
    this.root.classList.toggle('spectating', on);
    this.dirty = true;
  }

  setSpeed(n: number): void {
    setText(this.speedBtn, `${n}x`);
    setAttr(this.speedBtn, 'aria-label', `O'yin tezligi: ${n}x`);
  }

  /** Tanlov o'zgardi — panellarni darhol yangilash. */
  markDirty(): void {
    this.dirty = true;
  }

  private isNarrow(): boolean {
    return window.matchMedia('(max-width: 900px)').matches;
  }

  private makeFsBtn(): HTMLButtonElement {
    const b = h('button', { class: 'tb-btn tb-fs', type: 'button', 'aria-label': "To'liq ekran", title: "To'liq ekran", html: UI_ICONS.fullscreen, onclick: () => void toggleFullscreen() });
    onFullscreenChange((on) => {
      b.innerHTML = on ? UI_ICONS.fullscreenExit : UI_ICONS.fullscreen;
      setAttr(b, 'aria-label', on ? "To'liq ekrandan chiqish" : "To'liq ekran");
    });
    return b;
  }

  private toggleDrawer(): void {
    this.setDrawer(!this.sidebar.classList.contains('open'));
  }

  private setDrawer(open: boolean): void {
    setClass(this.sidebar, 'open', open);
    setAttr(this.drawerBtn, 'aria-expanded', open ? 'true' : 'false');
    setAttr(this.drawerBtn, 'aria-label', open ? 'Qurish panelini yopish' : 'Qurish panelini ochish');
    if (open) this.minimap.layout();
  }


  private onModeChange(): void {
    const m = this.ctrl.mode;
    const game = this.ctx.renderer.app.canvas.parentElement;
    if (game) {
      setClass(game, 'cur-target', m.kind === 'target');
      setClass(game, 'cur-place', m.kind === 'place' || m.kind === 'spawn');
    }
    this.modeChip.hidden = m.kind === 'none';
    setText(this.modeText, this.ctrl.modeHint(this.input.lastWasTouch));
    // patrulda nuqtalar allaqachon yuborilgan: tugma marshrutni yakunlaydi, bekor qilmaydi
    setText(this.modeBtnText, this.ctrl.patrolInProgress() ? 'Tayyor' : 'Bekor');
    // Tor ekranda: joy tanlash uchun drawer yopiladi
    if (m.kind !== 'none' && this.isNarrow()) this.setDrawer(false);
    this.dirty = true;
  }

  /** Sim hodisalari: xabarlar, minimap signallari. */
  onEvents(world: WorldView, events: readonly SimEvent[]): void {
    const now = performance.now();
    for (const ev of events) {
      switch (ev.type) {
        case 'underAttack':
          if (ev.team !== LOCAL_TEAM) break;
          this.minimap.flash(ev.x, ev.y);
          this.ctrl.lastAlert = { x: ev.x * MILLI_TO_PX, y: ev.y * MILLI_TO_PX };
          if (ev.building) this.ctx.toast('Bazamizga hujum!', 'danger', 'attack', 8000);
          else this.ctx.toast("Qo'shinlarimiz jangda", 'warn', 'attack-units', 8000);
          break;
        case 'notEnoughCredits':
          if (ev.team === LOCAL_TEAM) this.ctx.toast('Kredit yetarli emas', 'warn', 'credits', 2500);
          break;
        case 'built':
          if (ev.team === LOCAL_TEAM && ev.defId !== 'hq') this.ctx.toast(`${getDef(ev.defId).name} tayyor`, 'ok', `built:${ev.defId}`);
          this.dirty = true;
          break;
        case 'produced': {
          if (ev.team !== LOCAL_TEAM || !this.ctx.settings.unitToasts) break;
          const d = getDef(ev.defId);
          // Spam bo'lmasligi uchun: qimmat birliklar har doim, qolganlari 12 s da bir marta
          if (d.cost >= 1000 || now - this.lastProducedToast > 12000) {
            this.lastProducedToast = now;
            this.ctx.toast(`${d.name} chiqdi`, 'info', `prod:${ev.defId}`);
          }
          break;
        }
        case 'playerDefeated':
          if (ev.team !== LOCAL_TEAM && world.isEnemy(LOCAL_TEAM, ev.team)) this.ctx.toast("Raqib yo'q qilindi", 'ok', `def:${ev.team}`);
          break;
        case 'death':
          if (ev.team === LOCAL_TEAM) this.dirty = true;
          break;
        case 'nukeLaunch':
          if (ev.team === LOCAL_TEAM) {
            this.ctx.toast('Atom raketa uchirildi', 'ok', 'nuke-own', 4000);
            this.dirty = true;
          } else {
            this.minimap.flash(ev.x, ev.y);
            this.ctrl.lastAlert = { x: ev.x * MILLI_TO_PX, y: ev.y * MILLI_TO_PX };
            this.ctx.toast('DIQQAT! Dushman atom raketa uchirdi!', 'danger', 'nuke-enemy', 10000);
          }
          break;
        case 'intercept':
          if (ev.kind === 'nuke' && ev.team === LOCAL_TEAM) this.ctx.toast('Atom raketa urib tushirildi', 'ok', 'nuke-down', 5000);
          break;
        case 'cargo':
          if (ev.team === LOCAL_TEAM) this.dirty = true;
          break;
      }
    }
  }

  /** Har kadr chaqiriladi; DOM'ni o'zi throttle qiladi. */
  frame(dtMs: number): void {
    const w = this.ctx.world;
    this.mmT += dtMs;
    if (this.mmT >= MINIMAP_MS) {
      this.mmT = 0;
      this.minimap.draw(w, this.ctx.renderer.cam, this.ctx.selection, this.ctx.renderer.fog);
    }
    this.hudT += dtMs;
    if (this.hudT < HUD_MS && !this.dirty) return;
    this.hudT = 0;
    this.dirty = false;

    const p = w.players[LOCAL_TEAM];
    setText(this.credits, fmtNum(p ? p.credits : 0));
    const inc = w.incomeOf(LOCAL_TEAM);
    setText(this.income, `+${Math.round(inc)}/s`);
    const used = w.unitCount(LOCAL_TEAM);
    setText(this.units, `${used}/${w.unitCap}`);
    setClass(this.unitsBox, 'full', used >= w.unitCap);
    setText(this.time, fmtTime(w.tick / TICKS_PER_SEC));

    this.ctrl.refreshPlacement();
    const m = this.ctrl.mode;
    this.placeBar.hidden = !(m.kind === 'place' && m.has && this.input.lastWasTouch);
    this.build.update();
    this.sel.update();
  }
}
