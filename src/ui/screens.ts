// Menyu ekranlari: bosh menyu, o'yin sozlash, sozlamalar, qo'llanma, pauza, yakun.
import { defaultAlly, MAPS, drawPreview, fitMapIndex } from './maps';
import type { AiLevel, GameSetup } from '../sim/types';
import { getDef } from '../sim/defs';
import { fmtNum, fmtTime, h } from './dom';
import { FPS_MODES, saveSettings, type Quality, type Settings } from './settings';
import type { Stats } from './stats';
import { UI_ICONS } from './icons';
import { fullscreenSupported, isFullscreen, onFullscreenChange, toggleFullscreen } from './fullscreen';
import { buildLobby, type LobbyUi, type LobbyView } from './lobby';
import { aiDisplayName, type LobbyConfig } from '../net/protocol';
import { installMode, isStandalone, onInstallChange, promptInstall } from './pwa';

export const GAME_TITLE = 'Ironline';

export type ScreenName = 'menu' | 'setup' | 'settings' | 'help' | 'pause' | 'end' | 'lobby' | 'install';

/** Sim'ga kirmaydigan UI sozlamalari (replay/tekshiruvga ta'sir qilmaydi). */
export interface GameOptions {
  /** Urush tumani. */
  fog: boolean;
  /** Tuman rejimi: true — borilgan joy ochiq qoladi, false/yo'q — klassik. */
  fogKeep?: boolean;
}

export interface ScreenHandlers {
  start(setup: GameSetup, opts: GameOptions): void;
  /** Sinov maydoni (sandbox) — asboblar paneli bilan lokal o'yin. */
  sandbox(): void;
  resume(): void;
  restart(): void;
  /** Mag'lub bo'lgach o'yinda qolish — faqat tomosha (o'yin boshqalar uchun davom etayotgan bo'lsa). */
  spectate(): void;
  toMenu(): void;
  verify(): { ok: boolean; ticks: number; ms: number };
  settingsChanged(): void;
  /** LAN: serverga ulanish; natija updateLobby orqali keladi. */
  netConnect(addr: string, name: string): void;
  /** LAN: xost sozlamalarni o'zgartirdi. */
  netConfig(config: LobbyConfig): void;
  /** LAN: xost "Boshlash"ni bosdi. */
  netStart(): void;
  /** LAN: uzilish va bosh menyuga qaytish. */
  netLeave(): void;
  /** LAN: yangi xona yaratish (bo'sh nom = server standart nom qo'yadi). */
  netCreateRoom(name: string): void;
  /** LAN: lobby holatidagi xonaga qo'shilish. */
  netJoinRoom(roomId: number): void;
  /** LAN: joriy xonadan chiqish, xonalar ro'yxatiga qaytish (ulanish saqlanadi). */
  netLeaveRoom(): void;
}

export interface EndInfo {
  victory: boolean;
  seconds: number;
  stats: Stats;
  /** O'yin hali tugamagan (boshqalar davom etmoqda) — "O'yinda qolish" tugmasi ko'rsatiladi. */
  canSpectate?: boolean;
  /** Tomosha rejimida qolgan ittifoqchilar bor (tuman faqat jamoa ko'rish maydoni bilan qoladi). */
  teamVision?: boolean;
}

export const LEVELS: { id: AiLevel; label: string }[] = [
  { id: 'easy', label: 'Oson' },
  { id: 'normal', label: "O'rta" },
  { id: 'hard', label: 'Qiyin' },
  { id: 'brutal', label: 'Dahshatli' },
];
export const CREDITS = [1000, 2000, 5000];
/** Jamoalar rejimidagi ittifoqlar. */
export const ALLIES = [
  { id: 0, label: 'A' },
  { id: 1, label: 'B' },
  { id: 2, label: 'C' },
  { id: 3, label: 'D' },
];


/** Segmentli tanlov (radio guruh semantikasi bilan). */
export function segmented<T extends string | number>(
  label: string,
  options: { id: T; label: string }[],
  value: T,
  onChange: (v: T) => void,
): HTMLElement {
  const box = h('div', { class: 'seg', role: 'radiogroup', 'aria-label': label });
  const btns: HTMLButtonElement[] = [];
  const sync = (v: T): void => {
    options.forEach((o, i) => {
      btns[i].setAttribute('aria-checked', o.id === v ? 'true' : 'false');
      btns[i].tabIndex = o.id === v ? 0 : -1;
    });
  };
  options.forEach((o, i) => {
    const b = h('button', { class: 'seg-btn', type: 'button', role: 'radio' }, o.label);
    b.addEventListener('click', () => {
      sync(o.id);
      onChange(o.id);
    });
    b.addEventListener('keydown', (e) => {
      const d = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
      if (!d) return;
      e.preventDefault();
      e.stopPropagation();
      const j = (i + d + options.length) % options.length;
      btns[j].focus();
      btns[j].click();
    });
    btns.push(b);
    box.append(b);
  });
  sync(value);
  return box;
}

export function field(label: string, control: HTMLElement, hint?: string): HTMLElement {
  return h('div', { class: 'field' }, h('div', { class: 'field-label' }, label), control, hint ? h('div', { class: 'field-hint' }, hint) : null);
}

export interface MapPicker {
  el: HTMLElement;
  /** O'yinchilar soni o'zgardi — boshlang'ich joylarni qayta chizish. */
  setPlayers(n: number): void;
}

/** Xarita tanlash: katta preview (nomi, o'lchami, tavsifi) + ixcham xaritalar to'ri. */
export function mapPicker(initial: number, players: number, onPick: (idx: number) => void): MapPicker {
  let n = players;
  const init = Math.max(0, Math.min(MAPS.length - 1, initial));
  let cur = fitMapIndex(init, n);
  // boshlang'ich xarita o'yinchilar soniga sig'masa — tanlov egasiga ham xabar beramiz
  if (cur !== init) queueMicrotask(() => onPick(cur));
  const big = h('canvas', { class: 'map-big', width: 560, height: 400, 'aria-hidden': 'true' }) as HTMLCanvasElement;
  const name = h('h3', { class: 'map-big-name' });
  const size = h('span', { class: 'map-big-size mono' });
  const desc = h('p', { class: 'map-big-desc' });
  const grid = h('div', { class: 'map-grid', role: 'radiogroup', 'aria-label': 'Xarita' });
  const cards: HTMLButtonElement[] = [];
  const thumbs: HTMLCanvasElement[] = [];

  const sync = (): void => {
    const m = MAPS[cur];
    cards.forEach((b, i) => {
      const on = i === cur;
      const fits = MAPS[i].maxPlayers >= n;
      b.classList.toggle('on', on);
      b.disabled = !fits;
      b.title = fits ? '' : `Ko'pi bilan ${MAPS[i].maxPlayers} o'yinchi`;
      b.setAttribute('aria-checked', on ? 'true' : 'false');
    });
    drawPreview(big, m, Math.min(n, m.maxPlayers));
    name.textContent = m.name;
    size.textContent = `${m.w}×${m.h} · ${m.maxPlayers} o'yinchigacha`;
    desc.textContent = m.desc;
  };
  const drawThumbs = (): void => MAPS.forEach((m, i) => drawPreview(thumbs[i], m, Math.min(n, m.maxPlayers)));

  MAPS.forEach((m, i) => {
    const cv = h('canvas', { class: 'map-thumb', width: 112, height: 80 }) as HTMLCanvasElement;
    const b = h(
      'button',
      { class: 'map-card', type: 'button', role: 'radio', 'aria-checked': 'false', 'aria-label': `${m.name}, ${m.w}×${m.h}` },
      cv,
      h('span', { class: 'map-name' }, m.name),
    );
    b.addEventListener('click', () => {
      if (i === cur) return;
      cur = i;
      sync();
      onPick(i);
    });
    b.addEventListener('keydown', (e) => {
      const d = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
      if (!d) return;
      e.preventDefault();
      e.stopPropagation();
      let j = i;
      do j = (j + d + MAPS.length) % MAPS.length;
      while (j !== i && MAPS[j].maxPlayers < n);
      cards[j].focus();
      cards[j].click();
    });
    cards.push(b);
    thumbs.push(cv);
    grid.append(b);
  });
  drawThumbs();
  sync();

  const el = h(
    'div',
    { class: 'map-picker' },
    h(
      'figure',
      { class: 'map-preview' },
      h('div', { class: 'map-big-frame' }, big),
      h('figcaption', { class: 'map-big-meta' }, h('div', { class: 'map-big-head' }, name, size), desc),
    ),
    grid,
  );
  return {
    el,
    setPlayers(v: number): void {
      if (v === n) return;
      n = v;
      // tanlangan xarita endi sig'masa — mos keladigan birinchisiga o'tamiz
      const fit = fitMapIndex(cur, n);
      if (fit !== cur) {
        cur = fit;
        onPick(cur);
      }
      drawThumbs();
      sync();
    },
  };
}

export class Screens {
  readonly root: HTMLElement;
  current: ScreenName | null = null;
  private back: ScreenName = 'menu';
  private setup = {
    opponents: 1,
    /** Jamoalar rejimi: o'yinchilar ittifoqlarga bo'linadi (aks holda har kim o'zi uchun). */
    teams: false,
    /** Ittifoq (0 — siz, 1.. — raqiblar). Standart: chap tomon (A) va o'ng tomon (B) — boshlang'ich joylarga mos. */
    allies: [0, 1, 0, 1, 0, 1, 0, 1],
    levels: ['normal', 'normal', 'normal', 'normal', 'normal', 'normal', 'normal'] as AiLevel[], credits: 2000, mapId: MAPS[0].id, fog: true, fogKeep: false };
  private verifyLine: HTMLElement | null = null;
  private lobbyView: LobbyView = { status: 'idle', myId: -1, rooms: [], lobby: null };
  private lobbyUi: LobbyUi | null = null;

  constructor(
    private handlers: ScreenHandlers,
    private settings: Settings,
  ) {
    this.root = h('div', { class: 'screens', hidden: true });
    // O'rnatish imkoniyati paydo bo'lsa/yo'qolsa — ochiq menyuni qayta chizamiz (tugma ko'rinsin/yashirinsin)
    onInstallChange(() => {
      if (this.current === 'menu') this.show('menu');
    });
  }

  get open(): boolean {
    return this.current !== null;
  }

  hide(): void {
    this.current = null;
    this.lobbyUi = null;
    this.root.hidden = true;
    this.root.replaceChildren();
  }

  show(name: ScreenName, end?: EndInfo): void {
    if (name === 'settings' || name === 'help') this.back = this.current === 'pause' ? 'pause' : 'menu';
    this.current = name;
    if (name !== 'lobby') this.lobbyUi = null;
    this.root.hidden = false;
    const fromMenu = (name === 'settings' || name === 'help') && this.back === 'menu';
    this.root.className = `screens screens-${name}${fromMenu ? ' from-menu' : ''}`;
    let panel: HTMLElement;
    switch (name) {
      case 'menu':
        panel = this.menu();
        break;
      case 'setup':
        panel = this.setupScreen();
        break;
      case 'settings':
        panel = this.settingsScreen();
        break;
      case 'help':
        panel = this.helpScreen();
        break;
      case 'install':
        panel = this.installScreen();
        break;
      case 'pause':
        panel = this.pauseScreen();
        break;
      case 'end':
        panel = this.endScreen(end!);
        break;
      case 'lobby':
        this.lobbyUi = buildLobby(this.lobbyView, this.handlers, () => this.leaveLobby());
        panel = this.lobbyUi.el;
        break;
    }
    this.root.replaceChildren(panel);
    if (this.lobbyUi) {
      this.lobbyUi.focus();
      return;
    }
    const first = panel.querySelector<HTMLElement>('[data-autofocus]') ?? panel.querySelector<HTMLElement>('button');
    first?.focus({ preventScroll: true });
  }

  /** Menyu ochiq bo'lganda klaviatura. true = ishlatildi. */
  key(e: KeyboardEvent): boolean {
    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && (this.current === 'menu' || this.current === 'pause')) {
      const list = Array.from(this.root.querySelectorAll<HTMLButtonElement>('.menu-nav > button, .stack > button'));
      if (!list.length) return false;
      const i = list.indexOf(document.activeElement as HTMLButtonElement);
      const d = e.key === 'ArrowDown' ? 1 : -1;
      const j = i < 0 ? (d > 0 ? 0 : list.length - 1) : (i + d + list.length) % list.length;
      list[j].focus();
      e.preventDefault();
      return true;
    }
    if (e.key !== 'Escape') return false;
    switch (this.current) {
      case 'pause':
        this.handlers.resume();
        return true;
      case 'setup':
      case 'install':
        this.show('menu');
        return true;
      case 'lobby':
        // Xonada: xonalar ro'yxatiga; ro'yxatda yoki formada: uzilib menyuga
        if (this.lobbyView.status === 'connected' && this.lobbyView.lobby) this.handlers.netLeaveRoom();
        else this.leaveLobby();
        return true;
      case 'settings':
      case 'help':
        this.show(this.back);
        return true;
    }
    return false;
  }

  /** LAN lobbi holatini saqlaydi; lobbi ekrani ochiq bo'lsa yangilaydi (inputlar saqlanadi). */
  updateLobby(view: LobbyView): void {
    this.lobbyView = view;
    if (this.current === 'lobby') this.lobbyUi?.update(view);
  }

  /** Lobbidan chiqish: ulanish (yoki ulanish urinishi) bo'lsa uziladi, so'ng bosh menyu. */
  private leaveLobby(): void {
    const s = this.lobbyView.status;
    if (s === 'connected' || s === 'connecting') this.handlers.netLeave();
    if (this.current === 'lobby') this.show('menu');
  }

  // ------------------------------------------------------------------- ekranlar

  private menu(): HTMLElement {
    const item = (label: string, desc: string, onclick: () => void, primary = false): HTMLButtonElement =>
      h(
        'button',
        { class: primary ? 'menu-item primary' : 'menu-item', type: 'button', 'data-autofocus': primary, onclick },
        h('span', { class: 'mi-label' }, label),
        h('span', { class: 'mi-desc' }, desc),
      );
    return h(
      'div',
      { class: 'menu' },
      h(
        'div',
        { class: 'menu-brand' },
        h('h1', { class: 'title' }, GAME_TITLE),
        h(
          'div',
          { class: 'brand-row' },
          h('span', { class: 'hazard', 'aria-hidden': 'true' }),
          h('p', { class: 'subtitle' }, "Real vaqtli strategiya. Baza quring, resurs yig'ing, frontni ushlab turing."),
        ),
      ),
      h(
        'nav',
        { class: 'menu-nav', 'aria-label': 'Bosh menyu' },
        item("Yangi o'yin", 'AI raqiblarga qarshi', () => this.show('setup'), true),
        item("Tarmoq o'yini", 'Mahalliy tarmoqdagi xonalar', () => this.show('lobby')),
        item('Sandbox', "Birlik va binolarni qo'yib sinash", () => this.handlers.sandbox()),
        item("Qo'llanma", 'Boshqaruv va o\'yin asoslari', () => this.show('help')),
        item('Sozlamalar', 'Ovoz, grafika, kamera', () => this.show('settings')),
        this.installItem(item),
      ),
      fullscreenSupported() && !isStandalone() ? this.fsButton() : null,
      h(
        'footer',
        { class: 'menu-foot' },
        h('span', { class: 'menu-keys', 'aria-hidden': 'true' }, h('kbd', null, '↑'), h('kbd', null, '↓'), ' tanlash', h('kbd', null, 'Enter'), ' ochish'),
        h('span', { class: 'menu-ver mono' }, 'v0.3'),
      ),
    );
  }

  /** "Ilovani o'rnatish" bandi: Android/kompyuter Chrome — brauzer oynasi; iPhone — qo'llanma ekrani. */
  private installItem(item: (label: string, desc: string, onclick: () => void) => HTMLButtonElement): HTMLButtonElement | null {
    const mode = installMode();
    if (mode === 'prompt') return item("Ilovani o'rnatish", 'Bosh ekranga, oflayn ishlaydi', () => void promptInstall());
    if (mode === 'ios') return item("Ilovani o'rnatish", "Bosh ekranga qo'shish", () => this.show('install'));
    return null;
  }

  private installScreen(): HTMLElement {
    const steps: [string, string][] = [
      ['1', "Safari'ning pastki panelidagi «Ulashish» tugmasini bosing (yuqoriga strelkali kvadrat)."],
      ['2', "Ro'yxatdan «Bosh ekranga qo'shish» (Add to Home Screen) ni tanlang."],
      ['3', "«Qo'shish» ni bosing. Ironline bosh ekranda paydo bo'ladi."],
    ];
    return h(
      'div',
      { class: 'panel-screen' },
      h('h2', { class: 'screen-title' }, "Ilovani o'rnatish"),
      h(
        'p',
        { class: 'map-info' },
        "Bosh ekrandan ochilganda o'yin brauzer panellarisiz, to'liq ekranda ishlaydi. Internet bo'lmasa ham AI bilan o'ynash mumkin.",
      ),
      h('dl', { class: 'help-list' }, ...steps.flatMap(([k, v]) => [h('dt', null, k), h('dd', null, v)])),
      h('div', { class: 'screen-actions' }, h('button', { class: 'btn btn-primary', type: 'button', onclick: () => this.show('menu') }, 'Tushunarli')),
    );
  }

  /** Menyuning o'ng yuqori burchagidagi to'liq ekran tugmasi (telefonda brauzer panelini yashirish uchun). */
  private fsButton(): HTMLButtonElement {
    const label = (on: boolean): string => (on ? "To'liq ekrandan chiqish" : "To'liq ekran");
    const b = h(
      'button',
      { class: 'menu-fs', type: 'button', 'aria-label': label(isFullscreen()), title: label(isFullscreen()), onclick: () => void toggleFullscreen() },
      h('span', { class: 'menu-fs-ic', html: isFullscreen() ? UI_ICONS.fullscreenExit : UI_ICONS.fullscreen }),
      h('span', { class: 'menu-fs-label' }, label(isFullscreen())),
    );
    // menyu har safar qayta quriladi — tugma DOM'dan chiqqach tinglovchi o'chadi
    onFullscreenChange((on) => {
      if (!b.isConnected) return false;
      b.firstElementChild!.innerHTML = on ? UI_ICONS.fullscreenExit : UI_ICONS.fullscreen;
      b.lastElementChild!.textContent = label(on);
      b.setAttribute('aria-label', label(on));
      b.title = label(on);
      return true;
    });
    return b;
  }

  private setupScreen(): HTMLElement {
    const s = this.setup;
    const oppRows = h('div', { class: 'opp-rows' });
    const teamHint = h('p', { class: 'field-hint team-hint', role: 'status' });
    const startBtn = h('button', { class: 'btn btn-primary', type: 'button', 'data-autofocus': true }, 'Boshlash') as HTMLButtonElement;
    /** Jamoalar rejimida kamida ikki xil ittifoq bo'lishi shart. */
    const validate = (): void => {
      const used = new Set(s.allies.slice(0, s.opponents + 1));
      const bad = s.teams && used.size < 2;
      startBtn.disabled = bad;
      teamHint.textContent = !s.teams
        ? ''
        : bad
          ? "Hamma bitta jamoada — kamida ikki jamoa bo'lsin."
          : "Bir jamoadagilar bir-biriga hujum qilmaydi, ko'rish maydonini bo'lishadi va bir-birining birliklarini boshqara oladi (yo'q qila olmaydi).";
    };
    const teamSeg = (i: number, who: string): HTMLElement => {
      const el = segmented(`${who}: jamoa`, ALLIES, s.allies[i], (v) => {
        s.allies[i] = v;
        validate();
      });
      el.classList.add('seg-team');
      return el;
    };
    const renderOpps = (): void => {
      oppRows.replaceChildren(
        h(
          'div',
          { class: 'opp-row opp-you' },
          h('span', { class: 'opp-swatch', 'data-team': '0', 'aria-hidden': 'true' }),
          s.teams ? teamSeg(0, 'Siz') : null,
          h('span', { class: 'opp-name' }, 'Siz'),
          s.teams ? null : h('span', { class: 'opp-note' }, "Ko'k jamoa"),
        ),
      );
      for (let i = 0; i < s.opponents; i++) {
        const name = `${s.teams && s.allies[i + 1] === s.allies[0] ? 'Ittifoqchi' : 'Raqib'} · ${aiDisplayName(i + 1)}`;
        oppRows.append(
          h(
            'div',
            { class: 'opp-row' },
            h('span', { class: 'opp-swatch', 'data-team': String(i + 1), 'aria-hidden': 'true' }),
            s.teams ? teamSeg(i + 1, `AI ${i + 1}`) : null,
            h('span', { class: 'opp-name', title: "Chatda shu ism bilan murojaat qilsangiz, aynan u javob beradi" }, s.teams ? aiDisplayName(i + 1) : name),
            segmented(`AI ${i + 1} darajasi`, LEVELS, s.levels[i], (v) => (s.levels[i] = v)),
          ),
        );
      }
      validate();
    };
    renderOpps();

    // Xarita: katta preview + ixcham to'r (o'yinchilar soniga qarab boshlang'ich joylar)
    const picker = mapPicker(
      Math.max(0, MAPS.findIndex((m) => m.id === s.mapId)),
      s.opponents + 1,
      (i) => {
        if (s.mapId === MAPS[i].id) return;
        s.mapId = MAPS[i].id;
        // Jamoalar xaritaga qarab qayta taqsimlanadi (To'rt juftlik — 2v2v2v2, qolganlari — chap/o'ng)
        s.allies = s.allies.map((_, t) => defaultAlly(MAPS[i], t));
        if (s.teams) renderOpps();
      },
    );

    const start = (): void => {
      if (startBtn.disabled) return;
      const players: GameSetup['players'] = [{ team: 0, ai: null }];
      if (s.teams) players[0].ally = s.allies[0];
      for (let i = 0; i < s.opponents; i++) players.push({ team: i + 1, ai: s.levels[i], ...(s.teams ? { ally: s.allies[i + 1] } : {}) });
      const m = MAPS.find((x) => x.id === s.mapId) ?? MAPS[0];
      this.handlers.start({ seed: m.seed, players, startCredits: s.credits, mapW: m.w, mapH: m.h, mapWater: m.water, ...(m.layout ? { mapLayout: m.layout } : {}) }, { fog: s.fog, fogKeep: s.fog && s.fogKeep });
    };
    startBtn.addEventListener('click', start);

    return h(
      'div',
      { class: 'panel-screen panel-setup' },
      h('h2', { class: 'screen-title' }, "Yangi o'yin"),
      h(
        'div',
        { class: 'setup-cols' },
        h(
          'div',
          { class: 'setup-left' },
          field(
            'Raqiblar soni',
            segmented(
              'Raqiblar soni',
              [1, 2, 3, 4, 5, 6, 7].map((n) => ({ id: n, label: String(n) })),
              s.opponents,
              (v) => {
                s.opponents = v;
                renderOpps();
                picker.setPlayers(v + 1);
              },
            ),
          ),
          field(
            'Rejim',
            segmented(
              "O'yin rejimi",
              [
                { id: 'ffa', label: "Har kim o'zi uchun" },
                { id: 'teams', label: 'Jamoalar' },
              ],
              s.teams ? 'teams' : 'ffa',
              (v) => {
                s.teams = v === 'teams';
                renderOpps();
              },
            ),
          ),
          field('Ishtirokchilar va daraja', h('div', null, oppRows, teamHint)),
          field(
            "Boshlang'ich kredit",
            segmented(
              "Boshlang'ich kredit",
              CREDITS.map((c) => ({ id: c, label: fmtNum(c) })),
              s.credits,
              (v) => (s.credits = v),
            ),
          ),
          field(
            'Tuman',
            segmented(
              'Urush tumani',
              [
                { id: 'on', label: 'Klassik' },
                { id: 'keep', label: 'Ochiq qoladi' },
                { id: 'off', label: "O'chirilgan" },
              ],
              !s.fog ? 'off' : s.fogKeep ? 'keep' : 'on',
              (v) => {
                s.fog = v !== 'off';
                s.fogKeep = v === 'keep';
              },
            ),
            "Klassik: qo'shin ketgach joy xiralashadi. Ochiq qoladi: bir marta borilgan joy doim ochiq.",
          ),
        ),
        h('div', { class: 'setup-right' }, field('Xarita', picker.el)),
      ),
      h(
        'div',
        { class: 'screen-actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => this.show('menu') }, 'Orqaga'),
        startBtn,
      ),
    );
  }

  private settingsScreen(): HTMLElement {
    const st = this.settings;
    const changed = (): void => {
      saveSettings(st);
      this.handlers.settingsChanged();
    };
    const toggle = (label: string, get: () => boolean, set: (v: boolean) => void): HTMLElement => {
      const cb = h('input', { type: 'checkbox', class: 'switch' });
      cb.checked = get();
      cb.addEventListener('change', () => {
        set(cb.checked);
        changed();
      });
      return h('label', { class: 'toggle-row' }, h('span', null, label), cb);
    };
    const speedVal = h('span', { class: 'mono range-val' }, `${st.camSpeed.toFixed(1)}x`);
    const range = h('input', { type: 'range', class: 'range', min: 0.5, max: 2, step: 0.1, value: st.camSpeed, 'aria-label': 'Kamera tezligi' });
    range.addEventListener('input', () => {
      st.camSpeed = Number(range.value);
      speedVal.textContent = `${st.camSpeed.toFixed(1)}x`;
      changed();
    });
    // Ovoz balandligi slayderlari (0..1, foizda ko'rsatiladi)
    const vol = (label: string, get: () => number, set: (v: number) => void): HTMLElement => {
      const val = h('span', { class: 'mono range-val' }, `${Math.round(get() * 100)}%`);
      const r = h('input', { type: 'range', class: 'range', min: 0, max: 1, step: 0.05, value: get(), 'aria-label': label });
      r.addEventListener('input', () => {
        set(Number(r.value));
        val.textContent = `${Math.round(get() * 100)}%`;
        changed();
      });
      return h('label', { class: 'toggle-row' }, h('span', null, label), h('span', { class: 'range-wrap' }, r, val));
    };
    return h(
      'div',
      { class: 'panel-screen' },
      h('h2', { class: 'screen-title' }, 'Sozlamalar'),
      h(
        'div',
        { class: 'settings-list' },
        toggle(
          'Ekran chetidan surish',
          () => st.edgeScroll,
          (v) => (st.edgeScroll = v),
        ),
        h('label', { class: 'toggle-row' }, h('span', null, 'Kamera tezligi'), h('span', { class: 'range-wrap' }, range, speedVal)),
        toggle(
          'Tezkor tugmalarni ko\'rsatish',
          () => st.showHotkeys,
          (v) => (st.showHotkeys = v),
        ),
        toggle(
          'Birlik chiqqani haqida xabar',
          () => st.unitToasts,
          (v) => (st.unitToasts = v),
        ),
        vol('Umumiy ovoz', () => st.masterVolume, (v) => (st.masterVolume = v)),
        vol('Effektlar ovozi', () => st.sfxVolume, (v) => (st.sfxVolume = v)),
        vol('Interfeys ovozi', () => st.uiVolume, (v) => (st.uiVolume = v)),
        toggle("Ovozni o'chirish", () => st.muted, (v) => (st.muted = v)),
        toggle('Fon shamoli', () => st.ambient, (v) => (st.ambient = v)),
        h(
          'div',
          { class: 'toggle-row' },
          h('span', null, 'Grafika sifati'),
          segmented<Quality>(
            'Grafika sifati',
            [
              { id: 'low', label: 'Past' },
              { id: 'medium', label: "O'rta" },
              { id: 'high', label: 'Yuqori' },
            ],
            st.quality,
            (v) => {
              st.quality = v;
              changed();
            },
          ),
        ),
        h(
          'div',
          { class: 'toggle-row' },
          h('span', { title: "Avto: o'yinda faol bo'lsangiz 120 gacha (batareyada 60), jang paytida 60, tinch paytda 30 — qizish va GPU yukini kamaytiradi" }, 'Kadr chastotasi (FPS)'),
          segmented<number>(
            'FPS chegarasi',
            FPS_MODES.map((f) => ({ id: f, label: f < 0 ? 'Avto' : String(f) })),
            st.fpsMode,
            (v) => {
              st.fpsMode = v;
              changed();
            },
          ),
        ),
        toggle("FPS va ping'ni ko'rsatish", () => st.showPerf, (v) => (st.showPerf = v)),
      ),
      h('div', { class: 'screen-actions' }, h('button', { class: 'btn btn-primary', type: 'button', 'data-autofocus': true, onclick: () => this.show(this.back) }, 'Orqaga')),
    );
  }

  private helpScreen(): HTMLElement {
    const rows: [string, string][] = [
      ['Chap tugma', "Tanlash; tanlov bo'lsa — yurish / dushmanga hujum; sudrash — ramka"],
      ['Ikki marta bosish', 'Ekrandagi shu turdagi hammasi'],
      ["O'ng tugma", "Tanlovni bekor qilish; sudrash — kamerani surish"],
      ['Shift', "Qo'shib tanlash; buyruqlarni navbatga qo'yish; bino qo'yishda — rejimdan chiqmay ketma-ket qo'yish"],
      ['A · S · P · G', "Hujum-yurish · To'xtat · Patrul · Qo'riqla"],
      ['P', "Patrul marshruti: nuqtalarni ketma-ket bosing, o'ng tugma yoki Esc — tugatish. Birliklar aylana bo'ylab yuradi"],
      ['Transportni bosish', "Tanlangan yer texnikasi yuk samolyotiga chiqadi; U — yukni tanlangan joyga tushirish"],
      ['L', 'Atom stansiyasi tanlanganda: raketani nishonga uchirish'],
      ['Kartani sudrash', "Qurish panelidagi binoni xaritaga sudrang — o'sha joyga quriladi; tayyor atom raketani sudrang — nishonga uchadi"],
      ['Delete ×2', "O'zini portlatish"],
      ['Ctrl + 1..9', 'Guruh tayinlash; 1..9 — tanlash, ikki marta — kamera'],
      ['Space', "So'nggi signalga o'tish"],
      ["O'qlar · ekran cheti", 'Kamerani surish; g\'ildirak — zoom; o\'rta tugma — sudrash'],
      ['Esc', 'Rejimni bekor qilish / pauza'],
    ];
    const touch: [string, string][] = [
      ['Tap', 'Tanlash yoki tanlanganlarga buyruq'],
      ['Ikki marta tap', 'Ekrandagi shu turdagi hamma birliklar'],
      ['Ushlab turib sudrash', 'Ramka bilan bir nechta birlikni tanlash (tebranishdan keyin suring)'],
      ['Ushlab turib qo\'yish', 'Hujum-yurish buyrug\'i'],
      ['Bir barmoq', 'Kamerani surish'],
      ['Ikki barmoq', 'Zoom'],
      ['"Armiya" tugmasi', 'Ekrandagi jangovar birliklar; ikki marta — butun armiya'],
    ];
    const basics: [string, string][] = [
      ['Ekstraktor T2', `Ekstraktorni tanlab yaxshilang (U): daromad ${getDef('extractor').income} → ${getDef('extractor_t2').income}/s, zirh qalinroq`],
      ["Ta'mirlash", "Ta'mirlash maskani radiusdagi o'z birliklarini bepul davolaydi (yashil nurlar); quruvchi — shikastlangan ob'ektni bosing"],
      ['Zirh', "Har zarbadan qat'iy son ayiradi (kamida 20% o'tadi) — mayda o'qlar og'ir zirhga kam ta'sir qiladi"],
      ['Artilleriya', "Ko'rishidan uzoqqa otadi, lekin faqat jamoangiz ko'rib turgan nishonga — oldinga razvedka yuboring"],
      ['Lazer qalqon', "Lazer turret va qalqon tanki dushman snaryad va raketalarini havoda urib tushiradi; atom raketaga ta'sir qilmaydi"],
      ['Atom raketa', "Tajriba markazidan keyin Atom stansiyasini quring; raketa ~60 s da tayyorlanadi, nishon doirasini hamma ko'radi"],
      ['Atomga qarshi mudofaa', `Tutuvchi raketalar ishlab chiqaradi (zaxira ${getDef('anti_nuke').stockMax}). ${getDef('anti_nuke').weapon!.range / 1000} katak radiusga tushadigan atomni avtomatik urib tushiradi: bitta raketa — bitta atom`],
      ['Binolarga ×', "Artilleriya, bombardimonchi va olovli tank binolarga ko'proq, vertolyotlar kamroq zarar beradi"],
      ['Kema zavodi', "Dengizli xaritalarda (Ko'rfaz, Arxipelag): quruvchi qirg'oq yonidagi suvga quradi. T1 — patrul kateri, fregat; T2 — esminets; T3 (Tajriba markazi bilan) — raketa kreyseri, linkor"],
      ['Jamoalar', "Yangi o'yin yoki lobbida \"Jamoalar\" rejimi: har o'yinchiga A/B/C/D jamoa. Ittifoqdoshlar bir-biriga hujum qilmaydi, ko'rishni bo'lishadi, bir-birining birliklarini tanlab buyruq bera oladi, lekin yo'q qila olmaydi. Oxirgi tirik qolgan jamoa yutadi"],
      ["8 o'yinchi", "Halqa (har kim o'zi uchun), Ikki qirg'oq (4 ga 4) va To'rt juftlik (2v2v2v2, dengizli) xaritalarida 8 tagacha o'yinchi (AI yoki tarmoqda odam). Katta front, Katta materik va Arxipelag — 6 tagacha"],
      ["Tomosha rejimi", "Mag'lub bo'lsangiz, \"O'yinda qolish\" tugmasi bilan o'yinni oxirigacha tomosha qilasiz: buyruq berib bo'lmaydi; jamoangiz tirik bo'lsa faqat uning ko'rish maydoni ochiq, aks holda butun xarita"],
    ];
    const table = (title: string, data: [string, string][]): HTMLElement =>
      h(
        'section',
        { class: 'help-sec' },
        h('h3', null, title),
        h('dl', { class: 'help-list' }, ...data.flatMap(([k, v]) => [h('dt', null, k), h('dd', null, v)])),
      );
    return h(
      'div',
      { class: 'panel-screen panel-wide' },
      h('h2', { class: 'screen-title' }, "Qo'llanma"),
      h(
        'p',
        { class: 'help-intro' },
        "Maqsad: raqibning barcha quruvchilarini va quruvchi chiqaradigan binolarini (Shtab, Quruqlik zavodi) yo'q qiling. Ekstraktorlar resurs nuqtalarida daromad beradi; zavodlar texnika chiqaradi.",
      ),
      h('div', { class: 'help-cols' }, table('Sichqoncha va klaviatura', rows), h('div', null, table('Sensor ekran', touch), table("O'yin asoslari", basics))),
      h('div', { class: 'screen-actions' }, h('button', { class: 'btn btn-primary', type: 'button', 'data-autofocus': true, onclick: () => this.show(this.back) }, 'Orqaga')),
    );
  }

  private pauseScreen(): HTMLElement {
    this.verifyLine = h('p', { class: 'verify-line mono', role: 'status', hidden: true });
    const verify = (): void => {
      const line = this.verifyLine!;
      line.hidden = false;
      line.className = 'verify-line mono';
      line.textContent = 'Tekshirilmoqda…';
      // Natija chiqishi uchun bir kadr kutamiz
      requestAnimationFrame(() =>
        setTimeout(() => {
          const r = this.handlers.verify();
          line.classList.add(r.ok ? 'ok' : 'bad');
          line.textContent = `${r.ok ? 'Bir xil' : 'MOS EMAS'} — ${fmtNum(r.ticks)} tik, ${Math.round(r.ms)} ms`;
        }, 0),
      );
    };
    return h(
      'div',
      { class: 'panel-screen panel-narrow' },
      h('h2', { class: 'screen-title' }, 'Pauza'),
      h(
        'div',
        { class: 'stack' },
        h('button', { class: 'btn btn-primary btn-lg', type: 'button', 'data-autofocus': true, onclick: () => this.handlers.resume() }, 'Davom etish'),
        h('button', { class: 'btn btn-lg', type: 'button', onclick: () => this.handlers.restart() }, 'Qayta boshlash'),
        h('button', { class: 'btn btn-lg', type: 'button', onclick: () => this.show('help') }, "Qo'llanma"),
        h('button', { class: 'btn btn-lg', type: 'button', onclick: () => this.show('settings') }, 'Sozlamalar'),
        h('button', { class: 'btn btn-lg', type: 'button', onclick: verify }, 'Determinizmni tekshirish'),
        this.verifyLine,
        h('button', { class: 'btn btn-lg btn-quiet', type: 'button', onclick: () => this.handlers.toMenu() }, 'Bosh menyu'),
      ),
    );
  }

  private endScreen(info: EndInfo): HTMLElement {
    const st = info.stats;
    const rows: [string, string][] = [
      ['Davomiylik', fmtTime(info.seconds)],
      ['Ishlab chiqarilgan birliklar', fmtNum(st.produced)],
      ["Yo'qotilgan birliklar", fmtNum(st.unitsLost)],
      ["Yo'q qilingan dushmanlar", fmtNum(st.kills)],
      ['Qurilgan binolar', fmtNum(st.buildingsBuilt)],
      ["Yo'qotilgan binolar", fmtNum(st.buildingsLost)],
      ['Topilgan kredit', fmtNum(st.earned)],
    ];
    return h(
      'div',
      { class: `panel-screen panel-narrow end ${info.victory ? 'end-win' : 'end-loss'}` },
      h('h2', { class: 'end-title' }, info.victory ? "G'alaba" : "Mag'lubiyat"),
      h('p', { class: 'end-sub' }, info.victory ? 'Barcha raqiblar yo\'q qilindi.' : 'Quruvchi ham, quruvchi chiqaradigan bino ham qolmadi.'),
      info.canSpectate
        ? h(
            'p',
            { class: 'end-sub end-spec-hint' },
            info.teamVision
              ? "O'yin davom etmoqda. Qolsangiz, faqat tomosha qilasiz: jamoangiz ko'rgan joylar ochiq, qolgani tumanda."
              : "O'yin davom etmoqda. Qolsangiz, faqat tomosha qilasiz: butun xarita ochiq.",
          )
        : null,
      h('dl', { class: 'stats' }, ...rows.flatMap(([k, v]) => [h('dt', null, k), h('dd', { class: 'mono' }, v)])),
      h(
        'div',
        { class: 'screen-actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => this.handlers.toMenu() }, 'Bosh menyu'),
        info.canSpectate
          ? h('button', { class: 'btn btn-primary', type: 'button', 'data-autofocus': true, onclick: () => this.handlers.spectate() }, "O'yinda qolish (tomosha)")
          : h('button', { class: 'btn btn-primary', type: 'button', 'data-autofocus': true, onclick: () => this.handlers.restart() }, "Qayta o'ynash"),
      ),
    );
  }
}
