// LAN lobbi ekrani: serverga ulanish formasi -> xonalar ro'yxati -> xona ichida o'yin sozlamalari (xost) yoki kutish (mehmon).
// Forma inputlari bir marta yaratiladi — updateLobby har kelganda faqat ro'yxat / xona qismi qayta chiziladi.
import { defaultAlly, MAPS } from './maps';
import type { AiLevel } from '../sim/types';
import { fmtNum, h } from './dom';
import { ALLIES, CREDITS, LEVELS, field, mapPicker, segmented, type ScreenHandlers } from './screens';
import { MAX_PLAYERS, ROOM_NAME_MAX, aiDisplayName, type LobbyConfig, type RoomInfo, type ServerMsg } from '../net/protocol';
import { defaultServerAddr } from '../net/client';

export interface LobbyView {
  status: 'idle' | 'connecting' | 'connected' | 'error';
  /** Har qanday holatda ko'rsatiladi (masalan ulangan paytda qo'shilish xatosi). */
  error?: string;
  myId: number;
  /** Oxirgi xonalar ro'yxati (xonada bo'lmaganda). */
  rooms: RoomInfo[];
  /** null emas = men xonadaman. */
  lobby: Extract<ServerMsg, { t: 'lobby' }> | null;
}

export interface LobbyUi {
  el: HTMLElement;
  update(view: LobbyView): void;
  /** Joriy bosqichga mos elementga fokus (ekran DOM'ga qo'shilgandan keyin chaqiriladi). */
  focus(): void;
}

const NAME_KEY = 'rts-net-name';
const ADDR_KEY = 'rts-net-addr';

function loadAddr(): string {
  try {
    return localStorage.getItem(ADDR_KEY) || defaultServerAddr();
  } catch {
    return defaultServerAddr();
  }
}

function saveAddr(addr: string): void {
  try {
    localStorage.setItem(ADDR_KEY, addr);
  } catch {
    /* e'tiborsiz */
  }
}

export function defaultLobbyConfig(): LobbyConfig {
  return { mapIndex: 0, startCredits: 2000, fog: true, ai: [] };
}

function loadName(): string {
  try {
    return localStorage.getItem(NAME_KEY) || "O'yinchi";
  } catch {
    return "O'yinchi";
  }
}

function saveName(name: string): void {
  try {
    localStorage.setItem(NAME_KEY, name);
  } catch {
    /* localStorage yo'q — e'tiborsiz */
  }
}

/** Lobbi ekranini quradi. `back` — bosh menyuga qaytish (ulanish bo'lsa avval uziladi). */
export function buildLobby(initial: LobbyView, handlers: ScreenHandlers, back: () => void): LobbyUi {
  let view = initial;
  const title = h('h2', { class: 'screen-title' }, "Tarmoq o'yini");

  // ---------------------------------------------------------------- ulanish formasi (bir marta)
  const nameIn = h('input', { class: 'input', type: 'text', maxlength: 20, autocomplete: 'off', spellcheck: 'false', 'aria-label': 'Ismingiz' });
  nameIn.value = loadName();
  const addrIn = h('input', { class: 'input', type: 'text', autocomplete: 'off', spellcheck: 'false', 'aria-label': 'Server manzili' });
  addrIn.value = loadAddr();
  const errLine = h('p', { class: 'net-error', role: 'alert', hidden: true });
  const roomsErrLine = h('p', { class: 'net-error', role: 'alert', hidden: true });
  const connectBtn = h('button', { class: 'btn btn-primary', type: 'button' }, 'Ulanish');

  const connect = (): void => {
    if (view.status === 'connecting') return;
    const name = nameIn.value.trim() || "O'yinchi";
    const addr = addrIn.value.trim() || 'localhost';
    saveName(name);
    saveAddr(addr);
    handlers.netConnect(addr, name);
  };
  connectBtn.addEventListener('click', connect);
  for (const inp of [nameIn, addrIn]) {
    inp.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        connect();
      }
    });
  }

  const form = h(
    'div',
    null,
    field('Ismingiz', nameIn),
    field(
      'Server manzili',
      addrIn,
      "Xost kompyuterning IP manzili, masalan 192.168.1.5. Xostda `npm run server` ishga tushgan bo'lishi kerak.",
    ),
    errLine,
    h('div', { class: 'screen-actions' }, h('button', { class: 'btn', type: 'button', onclick: back }, 'Orqaga'), connectBtn),
  );

  // ---------------------------------------------------------------- xonalar ro'yxati (inputlar bir marta)
  const roomNameIn = h('input', {
    class: 'input',
    type: 'text',
    maxlength: ROOM_NAME_MAX,
    autocomplete: 'off',
    spellcheck: 'false',
    placeholder: 'Xona nomi (ixtiyoriy)',
    'aria-label': 'Yangi xona nomi',
  });
  const createBtn = h('button', { class: 'btn btn-primary', type: 'button' }, 'Xona yaratish');
  const createRoom = (): void => {
    handlers.netCreateRoom(roomNameIn.value.trim().slice(0, ROOM_NAME_MAX));
    roomNameIn.value = '';
  };
  createBtn.addEventListener('click', createRoom);
  roomNameIn.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      createRoom();
    }
  });
  const roomList = h('div', { class: 'room-list', role: 'list', 'aria-label': 'Xonalar' });
  const whoText = h('span', { class: 'net-who-text' });
  const editBtn = h('button', { class: 'btn btn-quiet net-who-edit', type: 'button' }, "O'zgartirish");
  editBtn.addEventListener('click', () => {
    editing = true;
    update(view);
  });
  const roomsView = h(
    'div',
    null,
    h('p', { class: 'net-who' }, whoText, editBtn),
    field('Faol xonalar', roomList),
    field('Yangi xona', h('div', { class: 'room-create' }, roomNameIn, createBtn)),
    roomsErrLine,
    h('div', { class: 'screen-actions' }, h('button', { class: 'btn', type: 'button', onclick: back }, 'Uzilish')),
  );

  const renderRooms = (): void => {
    // Fokusdagi "Qo'shilish" tugmasini xona id bo'yicha saqlaymiz
    const active = document.activeElement as HTMLElement | null;
    const focusId = active && roomList.contains(active) ? active.dataset.roomId : undefined;
    const rooms = view.rooms ?? [];
    if (view.status !== 'connected') {
      roomList.replaceChildren(h('p', { class: 'room-empty' }, 'Serverga ulanmoqda…'));
      return;
    }
    if (rooms.length === 0) {
      roomList.replaceChildren(h('p', { class: 'room-empty' }, "Hozircha xona yo'q. Birinchi bo'lib yarating!"));
      return;
    }
    const rows = rooms.map((r) => {
      const full = r.players >= MAX_PLAYERS;
      const canJoin = !r.inGame && !full;
      const why = r.inGame ? "O'yin davom etmoqda" : full ? "Xona to'la" : undefined;
      return h(
        'div',
        { class: `room-row${canJoin ? '' : ' off'}`, role: 'listitem' },
        h('span', { class: 'room-name' }, r.name),
        h('span', { class: 'room-host' }, r.hostName),
        h('span', { class: 'room-count mono' }, `${r.players}/${MAX_PLAYERS}`),
        h('span', { class: `room-badge mono${r.inGame ? ' in-game' : ''}` }, r.inGame ? "O'yinda" : 'Lobby'),
        h(
          'button',
          {
            class: 'btn',
            type: 'button',
            'data-room-id': String(r.id),
            disabled: !canJoin,
            title: why,
            'aria-label': `${r.name} xonasiga qo'shilish`,
            onclick: () => handlers.netJoinRoom(r.id),
          },
          "Qo'shilish",
        ),
      );
    });
    roomList.replaceChildren(...rows);
    if (focusId !== undefined) {
      const btn = roomList.querySelector<HTMLButtonElement>(`button[data-room-id="${focusId}"]`);
      if (btn && !btn.disabled) btn.focus({ preventScroll: true });
      else roomNameIn.focus({ preventScroll: true });
    }
  };

  const room = h('div', null);
  const el = h('div', { class: 'panel-screen lobby' }, title, form, roomsView, room);

  // ---------------------------------------------------------------- ulangan holat
  const sendConfig = (cfg: LobbyConfig): void => {
    // Darhol mahalliy ko'rsatamiz, server javobi keyin ustidan yozadi
    if (view.lobby) view = { ...view, lobby: { ...view.lobby, config: cfg } };
    handlers.netConfig(cfg);
    renderRoom();
  };

  const renderRoom = (): void => {
    const lob = view.lobby;
    if (!lob) {
      room.replaceChildren(h('p', { class: 'map-info' }, "Lobbi ma'lumoti kutilmoqda…"));
      return;
    }
    const isHost = lob.hostId === view.myId;
    const humans = lob.players.length;
    let cfg: LobbyConfig = lob.config ?? defaultLobbyConfig();
    if (isHost) {
      // Xost: sozlama hali yo'q yoki odamlar ko'payib joy qolmagan bo'lsa — tuzatib yuboramiz
      const maxAi = Math.max(0, Math.min(MAX_PLAYERS, (MAPS[cfg.mapIndex] ?? MAPS[0]).maxPlayers) - humans);
      if (!lob.config || cfg.ai.length > maxAi) {
        cfg = { ...cfg, ai: cfg.ai.slice(0, maxAi) };
        view = { ...view, lobby: { ...lob, config: cfg } };
        handlers.netConfig(cfg);
      }
    }
    const total = humans + cfg.ai.length;
    const map = MAPS[cfg.mapIndex] ?? MAPS[0];

    // Fokusni saqlash: qayta chizishdan oldin fokuslangan elementning tartib raqami
    const focusables = (): HTMLElement[] => Array.from(room.querySelectorAll<HTMLElement>('button'));
    const active = document.activeElement as HTMLElement | null;
    const focusIdx = active && room.contains(active) ? focusables().indexOf(active) : -1;

    // Jamoalar rejimi: har qator yonida ittifoq (xost — tanlaydi, boshqalar — ko'radi)
    // AI jamoalari net/setup.ts dagidek: odamlar egallamagan navbatdagi raqamlar
    const usedTeams = new Set(lob.players.map((p) => p.team));
    const aiTeams: number[] = [];
    for (let t = 0; aiTeams.length < cfg.ai.length && t < 64; t++) if (!usedTeams.has(t)) aiTeams.push(t);
    const humanAlly = (team: number): number => cfg.allies?.[team] ?? defaultAlly(map, team);
    const aiAlly = (i: number): number => cfg.aiAllies?.[i] ?? defaultAlly(map, aiTeams[i] ?? humans + i);
    const allyCtl = (value: number, who: string, set: (v: number) => void): HTMLElement | null => {
      if (!cfg.teams) return null;
      if (!isHost) return h('span', { class: 'lobby-badge mono' }, `Jamoa ${ALLIES[value]?.label ?? '?'}`);
      const el = segmented(`${who}: jamoa`, ALLIES, value, set);
      el.classList.add('seg-team');
      return el;
    };

    // O'yinchilar ro'yxati
    const rows = h('div', { class: 'opp-rows' });
    const sorted = [...lob.players].sort((a, b) => a.team - b.team);
    for (const p of sorted) {
      rows.append(
        h(
          'div',
          { class: 'opp-row' },
          h('span', { class: 'opp-swatch', 'data-team': String(p.team), 'aria-hidden': 'true' }),
          allyCtl(humanAlly(p.team), p.name, (v) => {
            const allies = Array.from({ length: MAX_PLAYERS }, (_, t) => humanAlly(t));
            allies[p.team] = v;
            sendConfig({ ...cfg, allies });
          }),
          h('span', { class: 'opp-name' }, p.name),
          p.id === view.myId ? h('span', { class: 'lobby-you' }, '(siz)') : null,
          p.id === lob.hostId ? h('span', { class: 'lobby-badge mono' }, 'Xost') : null,
        ),
      );
    }
    cfg.ai.forEach((lvl, i) => {
      const team = humans + i;
      const allyEl = allyCtl(aiAlly(i), `AI ${i + 1}`, (v) => {
        const aiAllies = cfg.ai.map((_, j) => aiAlly(j));
        aiAllies[i] = v;
        sendConfig({ ...cfg, aiAllies });
      });
      const levelLabel = LEVELS.find((l) => l.id === lvl)?.label ?? lvl;
      rows.append(
        h(
          'div',
          { class: 'opp-row' },
          h('span', { class: 'opp-swatch', 'data-team': String(team), 'aria-hidden': 'true' }),
          allyEl,
          h('span', { class: 'opp-name', title: "Chatda shu ism bilan murojaat qilsangiz, aynan u javob beradi" }, aiDisplayName(team)),
          isHost
            ? segmented(`AI ${i + 1} darajasi`, LEVELS, lvl as AiLevel, (v) => {
                const ai = [...cfg.ai];
                ai[i] = v;
                sendConfig({ ...cfg, ai });
              })
            : h('span', { class: 'lobby-you' }, levelLabel),
          isHost
            ? h(
                'button',
                {
                  class: 'btn btn-quiet',
                  type: 'button',
                  'aria-label': `AI ${i + 1} ni olib tashlash`,
                  onclick: () =>
                    sendConfig({ ...cfg, ai: cfg.ai.filter((_, j) => j !== i), aiAllies: cfg.ai.map((_, j) => aiAlly(j)).filter((_, j) => j !== i) }),
                },
                'Olib tashlash',
              )
            : null,
        ),
      );
    });
    if (isHost && total < Math.min(MAX_PLAYERS, map.maxPlayers)) {
      rows.append(
        h(
          'div',
          { class: 'opp-row' },
          h('button', { class: 'btn', type: 'button', onclick: () => sendConfig({ ...cfg, ai: [...cfg.ai, 'normal'] }) }, "+ AI qo'shish"),
        ),
      );
    }

    const parts: HTMLElement[] = [];
    if (view.error) parts.push(h('p', { class: 'net-error', role: 'alert' }, view.error));
    const playersField = field(`O'yinchilar (${total}/${Math.min(MAX_PLAYERS, map.maxPlayers)})`, rows);

    if (isHost) {
      const picker = mapPicker(cfg.mapIndex, Math.max(1, total), (idx) => {
        // xarita almashsa jamoalar shu xaritaning standart taqsimotiga qaytadi
        if (idx !== cfg.mapIndex) sendConfig({ ...cfg, mapIndex: idx, allies: undefined, aiAllies: undefined });
      });
      parts.push(
        h(
          'div',
          { class: 'setup-cols' },
          h(
            'div',
            { class: 'setup-left' },
            field(
              'Rejim',
              segmented(
                "O'yin rejimi",
                [
                  { id: 'ffa', label: "Har kim o'zi uchun" },
                  { id: 'teams', label: 'Jamoalar' },
                ],
                cfg.teams ? 'teams' : 'ffa',
                (v) => sendConfig({ ...cfg, teams: v === 'teams' }),
              ),
            ),
            playersField,
            field(
              "Boshlang'ich kredit",
              segmented(
                "Boshlang'ich kredit",
                CREDITS.map((c) => ({ id: c, label: fmtNum(c) })),
                cfg.startCredits,
                (v) => sendConfig({ ...cfg, startCredits: v }),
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
                !cfg.fog ? 'off' : cfg.fogKeep ? 'keep' : 'on',
                (v) => sendConfig({ ...cfg, fog: v !== 'off', fogKeep: v === 'keep' }),
              ),
              "Klassik: qo'shin ketgach joy xiralashadi. Ochiq qoladi: bir marta borilgan joy doim ochiq.",
            ),
          ),
          h('div', { class: 'setup-right' }, field('Xarita', picker.el)),
        ),
      );
    } else {
      const info: [string, string][] = [
        ['Xarita', `${map.name} · ${map.w}×${map.h}`],
        ["Boshlang'ich kredit", fmtNum(cfg.startCredits)],
        ['Tuman', !cfg.fog ? "O'chirilgan" : cfg.fogKeep ? 'Ochiq qoladi' : 'Klassik'],
        ['Rejim', cfg.teams ? 'Jamoalar' : "Har kim o'zi uchun"],
        ['AI raqiblar', String(cfg.ai.length)],
      ];
      parts.push(
        playersField,
        h('dl', { class: 'stats' }, ...info.flatMap(([k, v]) => [h('dt', null, k), h('dd', null, v)])),
        h('p', { class: 'lobby-wait', role: 'status' }, lob.inGame ? "O'yin allaqachon davom etmoqda…" : "Xost o'yinni boshlashini kutyapmiz…"),
      );
    }

    // jamoalar rejimida kamida ikki xil ittifoq
    const allySet = new Set([...sorted.map((p) => humanAlly(p.team)), ...cfg.ai.map((_, i) => aiAlly(i))]);
    const teamsOk = !cfg.teams || allySet.size >= 2;
    const canStart = total >= 2 && !lob.inGame && teamsOk;
    parts.push(
      h(
        'div',
        { class: 'screen-actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => handlers.netLeaveRoom() }, 'Chiqish'),
        isHost
          ? h(
              'button',
              {
                class: 'btn btn-primary',
                type: 'button',
                disabled: !canStart,
                title: total < 2 ? 'Kamida 2 ishtirokchi kerak' : !teamsOk ? "Kamida ikki jamoa bo'lsin" : undefined,
                onclick: () => handlers.netStart(),
              },
              'Boshlash',
            )
          : null,
      ),
    );
    room.replaceChildren(...parts);

    if (focusIdx >= 0) {
      const list = focusables();
      (list[Math.min(focusIdx, list.length - 1)] ?? null)?.focus({ preventScroll: true });
    }
  };

  // ---------------------------------------------------------------- holatni qo'llash
  type Phase = 'form' | 'rooms' | 'room';
  let phase: Phase | null = null;
  let editing = false; // ism/manzilni o'zgartirish formasi ochiq
  const update = (v: LobbyView): void => {
    if (v.status === 'connected' && view.status !== 'connected') editing = false; // yangi ulanish muvaffaqiyatli
    view = v;
    const connected = v.status === 'connected';
    // Forma faqat xatoda yoki "O'zgartirish" bosilganda; ulanayotganda xonalar oynasi "Ulanmoqda…" bilan
    const next: Phase = editing || v.status === 'error' ? 'form' : connected && v.lobby ? 'room' : 'rooms';
    whoText.textContent = `${loadName()} · ${loadAddr()}`;
    createBtn.disabled = !connected;
    roomNameIn.disabled = !connected;
    form.hidden = next !== 'form';
    roomsView.hidden = next !== 'rooms';
    room.hidden = next !== 'room';
    title.textContent = next === 'room' && v.lobby ? `Xona: ${v.lobby.roomName}` : next === 'rooms' ? 'Xonalar' : "Tarmoq o'yini";
    el.classList.toggle('panel-setup', next === 'room' && !!v.lobby && v.lobby.hostId === v.myId);

    const connecting = v.status === 'connecting';
    connectBtn.disabled = connecting;
    connectBtn.textContent = connecting ? 'Ulanmoqda…' : v.status === 'error' ? 'Qayta urinish' : 'Ulanish';
    nameIn.disabled = connecting;
    addrIn.disabled = connecting;
    const err = v.status === 'error' ? v.error || "Ulanib bo'lmadi." : v.error || '';
    for (const line of [errLine, roomsErrLine]) {
      line.hidden = !err;
      line.textContent = err;
    }

    if (next === 'room') renderRoom();
    else room.replaceChildren();
    if (next === 'rooms') renderRooms();

    const changed = next !== phase;
    phase = next;
    if (changed) focus();
  };
  const focus = (): void => {
    if (phase === 'form') nameIn.focus({ preventScroll: true });
    else if (phase === 'rooms') roomNameIn.focus({ preventScroll: true });
    else room.querySelector<HTMLElement>('.btn-primary, button')?.focus({ preventScroll: true });
  };
  update(initial);
  // "Tarmoq o'yini" bosilganda darhol saqlangan ism/manzil bilan ulanamiz — foydalanuvchi to'g'ri xonalar ro'yxatini ko'radi
  if (initial.status === 'idle') connect();

  return { el, update, focus };
}
