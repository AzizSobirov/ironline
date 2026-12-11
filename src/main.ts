// Kirish nuqtasi: o'yin sikli (50 ms qat'iy tik + interpolyatsiya), sessiya hayoti, UI ulanishi.
import './ui/style.css';
import { UPDATE_PRIORITY } from 'pixi.js';
import { Input } from './game/input';
import { TILE_PX } from './game/camera';
import { Renderer } from './game/renderer';
import { TICK_MS, World } from './sim/world';
import type { Command, GameSetup, TeamCommand } from './sim/types';
import { Controller } from './ui/controller';
import { LOCAL_TEAM, setLocalTeam, type GameCtx } from './ui/ctx';
import { NetClient, defaultServerAddr, loadRejoinToken, saveRejoinToken } from './net/client';
import { Lockstep } from './net/lockstep';
import { BackgroundClock } from './net/bgclock';
import { buildNetSetup, defaultLobbyConfig } from './net/setup';
import { AI_CHAT_ID, HASH_EVERY, INPUT_DELAY, REJOIN_GRACE_MS, type LobbyConfig, type TurnRecord } from './net/protocol';
import type { LobbyView } from './ui/lobby';
import { Chat } from './ui/chat';
import { AiChatter, aiName } from './ui/aichat';
import { AiGeneral, generalBase } from './ai/general';
import { resolveAddress, type Addressing } from './ai/address';
import { isTypingTarget } from './ui/dom';
import { Hud } from './ui/hud';
import { GAME_TITLE, Screens, type GameOptions } from './ui/screens';
import { FPS_AUTO, loadSettings, qualityResolution } from './ui/settings';
import { FpsGovernor } from './game/fpsgov';
import { MAPS } from './ui/maps';
import { GameAudio } from './game/audio';
import { Stats } from './ui/stats';
import { SANDBOX_SPEEDS, SandboxPanel } from './ui/sandbox';
import type { AiLevel } from './sim/types';
import { initPwa } from './ui/pwa';

const MAX_STEPS_PER_FRAME = 10;
const SPEEDS = [1, 2, 3];

type State = 'menu' | 'playing' | 'paused' | 'ended';

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

async function main(): Promise<void> {
  document.title = GAME_TITLE;
  const settings = loadSettings();
  const renderer = await Renderer.create($('game'), qualityResolution(settings.quality));
  const audio = new GameAudio(settings);
  // Brauzer ovozni faqat foydalanuvchi harakatidan keyin ruxsat beradi
  const unlockAudio = (): void => audio.unlock();
  window.addEventListener('pointerdown', unlockAudio, { capture: true });
  window.addEventListener('keydown', unlockAudio, { capture: true });
  document.addEventListener('visibilitychange', () => audio.setMuted(document.hidden));

  // ---- sessiya holati
  let world: World | null = null;
  let setup: GameSetup | null = null;
  let options: GameOptions = { fog: true };
  let state: State = 'menu';
  /** Mag'lub bo'lgach o'yinda qolgan — faqat tomosha. */
  let spectating = false;
  let queue: TeamCommand[] = [];
  const cmdLog = new Map<number, TeamCommand[]>(); // tik -> shu tikda qo'llangan buyruqlar
  let acc = 0;
  let speedIdx = 0;
  let stats = new Stats(LOCAL_TEAM);
  const selection = new Set<number>();
  const fpsGov = new FpsGovernor();

  // ---- tarmoq (LAN) holati
  let net: NetClient | null = null;
  let lock: Lockstep | null = null;
  let lobbyView: LobbyView = { status: 'idle', myId: 0, rooms: [], lobby: null };
  let netAddr = '';
  let netName = '';
  let catchingUp = false; // qayta qo'shilishda tarixni qayta o'ynayapmiz
  const RECONNECT_FOR_MS = REJOIN_GRACE_MS - 10000;
  let lobbyConfig: LobbyConfig = defaultLobbyConfig();
  const nameOf = new Map<number, string>(); // jamoa -> o'yinchi ismi (tarmoq o'yini)
  let chatter = new AiChatter(0);
  /** LLM general (Gemini, relay orqali). Server/kalit bo'lmasa o'zi jim turadi — oddiy AI ishlayveradi. */
  let general: AiGeneral | null = null;
  /** Shu klient generalni chaqiradimi: bir kishilik o'yinda doim, tarmoqda faqat xost. */
  const generalActive = (): boolean => !lock || !!net?.isHost;

  // ---- sinov maydoni (sandbox): faqat lokal; sim tiklari orasida dunyoni to'g'ridan-to'g'ri o'zgartiradi
  let sbPaused = false;
  let sbSpeed = 1;
  let sbInfinite = true;
  let sbSteps = 0; // pauzada bajariladigan tiklar
  const SB_CREDITS = 999_999;
  const isSandbox = (): boolean => !!setup?.sandbox && !lock;

  const alpha = (): number => (state === 'playing' || (lock && state !== 'menu') ? Math.min(1, acc / TICK_MS) : 1);

  // UI modullari uchun kontekst (world faqat o'yin davomida so'raladi)
  const ctx: GameCtx = {
    get world() {
      return world!;
    },
    renderer,
    selection,
    inspectId: 0,
    get spectator() {
      return spectating;
    },
    settings,
    submit(cmd: Command) {
      // Tarmoqda: lockstep buferiga (server tik raqami bilan hammaga qaytaradi)
      if (state !== 'playing' || spectating) return;
      if (lock) lock.submit(cmd);
      else queue.push({ team: LOCAL_TEAM, cmd });
    },
    alpha,
    toast: (text, kind, key, cooldown) => hud.toasts.show(text, kind, key, cooldown),
    selectionChanged: () => hud.markDirty(),
    openPause: () => pause(),
  };

  const ctrl = new Controller(ctx);
  const input = new Input($('game'), renderer.cam, ctrl.callbacks, {
    edgeScroll: () => settings.edgeScroll,
    camSpeed: () => settings.camSpeed,
  });
  const hud = new Hud(ctx, ctrl, input, {
    pause: () => pause(),
    cycleSpeed: () => {
      if (net) {
        hud.toasts.show("Tarmoq o'yinida tezlik o'zgarmaydi", 'info', 'net-speed', 2000);
        return;
      }
      if (isSandbox()) {
        sbSpeed = SANDBOX_SPEEDS[(SANDBOX_SPEEDS.indexOf(sbSpeed) + 1) % SANDBOX_SPEEDS.length];
        hud.setSpeed(sbSpeed);
        sandbox.syncSpeed();
        return;
      }
      speedIdx = (speedIdx + 1) % SPEEDS.length;
      hud.setSpeed(SPEEDS[speedIdx]);
    },
  });
  const screens = new Screens(
    {
      start: (s, o) => newGame(s, o),
      sandbox: () => {
        // dengizli xarita: quruqlik ham, kema zavodi ham sinab ko'rsa bo'ladi
        const m = MAPS.find((x) => x.id === 'gulf') ?? MAPS[0];
        newGame(
          { seed: m.seed, players: [{ team: 0, ai: null }, { team: 1, ai: null }], startCredits: 5000, mapW: m.w, mapH: m.h, mapWater: m.water, sandbox: true },
          { fog: false },
        );
      },
      resume: () => resume(),
      spectate: () => spectate(),
      restart: () => {
        if (net) toMenu();
        else if (setup) newGame(setup, options);
      },
      toMenu: () => toMenu(),
      netConnect: (addr, name) => netConnect(addr, name),
      netConfig: (c) => {
        lobbyConfig = c;
        net?.sendConfig(c);
      },
      netStart: () => {
        const l = net?.lobby;
        if (!net || !l || !net.isHost) return;
        const { setup: s, opts } = buildNetSetup(l.config ?? lobbyConfig, l.players);
        net.sendStart(s, opts);
      },
      netLeave: () => {
        netClose();
        screens.show('menu');
      },
      netCreateRoom: (name) => net?.createRoom(name),
      netJoinRoom: (id) => net?.joinRoom(id),
      netLeaveRoom: () => {
        net?.leaveRoom();
        setLobby({ lobby: null, error: undefined });
      },
      verify: () => verify(),
      settingsChanged: () => {
        audio.applySettings(settings);
        renderer.setResolution(qualityResolution(settings.quality));
        hud.markDirty();
      },
    },
    settings,
  );
  $('app').append(hud.root, screens.root);

  // ---- sandbox asboblar paneli
  const sandbox = new SandboxPanel(ctx, ctrl, {
    paused: () => sbPaused,
    setPaused: (on) => {
      sbPaused = on;
      sbSteps = 0;
      acc = 0;
    },
    stepOnce: () => {
      if (sbPaused) sbSteps++;
    },
    speed: () => sbSpeed,
    setSpeed: (v) => {
      sbSpeed = v;
      hud.setSpeed(v);
    },
    infinite: () => sbInfinite,
    setInfinite: (on) => {
      sbInfinite = on;
      if (!on && world) world.players[LOCAL_TEAM].credits = Math.min(world.players[LOCAL_TEAM].credits, 5000);
      hud.markDirty();
    },
    fog: () => options.fog,
    setFog: (on) => {
      options.fog = on;
      renderer.setFog(on, LOCAL_TEAM, !!options.fogKeep);
    },
    enemyAi: () => (world?.players.find((p) => p.team === 1)?.ai ?? null) as AiLevel | null,
    setEnemyAi: (level) => world?.sandboxSetAi(1, level),
    remove: (ids) => sandboxRemove(ids),
    heal: (ids) => {
      world?.sandboxHeal(ids);
      hud.markDirty();
    },
    clearUnits: (team) => {
      const w = world;
      if (!w) return;
      sandboxRemove(w.entities.filter((e) => e.team === team && !w.isBuilding(e)).map((e) => e.id));
    },
  });
  hud.root.append(sandbox.root);

  function sandboxRemove(ids: number[]): void {
    const w = world;
    if (!w || !ids.length) return;
    const ev = w.sandboxRemove(ids);
    renderer.addEvents(ev);
    for (const id of ids) selection.delete(id);
    if (ctx.inspectId && !w.entityById(ctx.inspectId)) ctx.inspectId = 0;
    hud.markDirty();
  }

  ctrl.onSpawn = (defId, team, x, y, tx, ty) => {
    const w = world;
    if (!w || !isSandbox()) return;
    const isB = w.def({ defId } as never).category === 'building';
    const e = isB ? w.sandboxPlaceBuilding(team, defId, tx, ty) : w.sandboxSpawnUnit(team, defId, x, y);
    if (!e) hud.toasts.show("Bu yerga qo'yib bo'lmaydi", 'warn', 'sb-noplace', 900);
    else hud.markDirty();
  };

  // ---- chat (yuqori chap burchak)
  const chat = new Chat({
    send: (text) => {
      if (net) {
        net.sendChat(text);
        return;
      }
      chat.add({ name: playerName(), team: LOCAL_TEAM, text, kind: 'player' });
      const w = world;
      if (!w) return;
      // LLM general javob beradi; u ishlamasa (yoki xato bo'lsa) — tayyor iboralar
      const addr = addressOf(w, LOCAL_TEAM, text);
      if (addr.mode === 'private') return; // boshqa odamga gap — AI'lar aralashmaydi
      const canned = (): void => {
        if (world === w) for (const l of chatter.reply(w, text, addr.mode === 'direct' ? addr.ais : undefined)) chat.add(l);
      };
      if (!general?.onHumanChat(w, LOCAL_TEAM, playerName(), text, true, addr, canned)) canned();
    },
  });
  hud.root.append(chat.root);

  /** Chat xabari kimga atalgan: AI ismlari va odam o'yinchilar ismlari bo'yicha. */
  function addressOf(w: World, fromTeam: number, text: string): Addressing {
    const people = w.players
      .filter((p) => p.alive || !p.ai)
      .map((p) => ({ team: p.team, ai: !!p.ai, name: p.ai ? aiName(p.team) : lock ? (nameOf.get(p.team) ?? '') : playerName() }));
    return resolveAddress(text, people, fromTeam);
  }

  function playerName(): string {
    try {
      return localStorage.getItem('rts-net-name') || 'Siz';
    } catch {
      return 'Siz';
    }
  }

  // ---- klaviatura: menyu ochiq bo'lsa — menyuga, aks holda o'yin tezkor tugmalariga
  ctrl.callbacks.key = (e: KeyboardEvent): boolean => {
    if (screens.open) return isTypingTarget(e.target) && e.key !== 'Escape' ? false : screens.key(e);
    if ((state === 'playing' || state === 'ended') && chat.key(e)) return true;
    if (isTypingTarget(e.target)) return false;
    if (state !== 'playing') return false;
    // Fokus HUD tugmasida bo'lsa, Enter/Space tugmaning o'ziga tegishli
    if ((e.key === 'Enter' || e.key === ' ') && document.activeElement instanceof HTMLButtonElement) return false;
    return ctrl.gameKey(e);
  };

  // ------------------------------------------------------------------ sessiya

  function newGame(s: GameSetup, o: GameOptions = options): void {
    setup = structuredClone(s);
    options = { ...o };
    sbPaused = false;
    sbSteps = 0;
    if (s.sandbox) sbSpeed = 1;
    if (!lock) setLocalTeam(0);
    setSpectating(false);
    world = World.create(structuredClone(s));
    chatter = new AiChatter(s.seed);
    startGeneral(s);
    chat.clear();
    renderer.setWorld(world);
    renderer.setFog(options.fog, LOCAL_TEAM, !!options.fogKeep);
    queue = [];
    cmdLog.clear();
    acc = 0;
    stats = new Stats(LOCAL_TEAM);
    selection.clear();
    ctx.inspectId = 0;
    ctrl.reset();
    input.reset();

    // Boshlang'ich kamera: o'z bazamiz
    // (sandbox: xarita markazi — chap panel bazani to'smasin)
    const center = { tx: world.map.w / 2, ty: world.map.h / 2 };
    const start = s.sandbox ? center : (world.map.starts[LOCAL_TEAM] ?? center);
    renderer.cam.zoom = window.innerWidth < 800 ? 0.85 : 1.1;
    renderer.cam.cx = (start.tx + 0.5) * TILE_PX;
    renderer.cam.cy = (start.ty + 0.5) * TILE_PX;
    renderer.cam.clamp();

    hud.setWorld(world);
    hud.setSpeed(s.sandbox ? sbSpeed : SPEEDS[speedIdx]);
    sandbox.show(!!s.sandbox && !lock);
    screens.hide();
    hud.show(true);
    audio.setPaused(false);
    state = 'playing';
    input.enabled = true;
  }

  function pause(): void {
    if (state !== 'playing') return;
    // Tarmoq o'yinida sim to'xtamaydi (boshqalar kutib qolmasin) — faqat menyu ochiladi
    state = 'paused';
    input.enabled = false;
    input.reset();
    ctrl.cancelMode();
    audio.setPaused(true);
    screens.show('pause');
  }

  function resume(): void {
    if (state !== 'paused') return;
    screens.hide();
    audio.setPaused(false);
    state = 'playing';
    input.enabled = true;
  }

  /** Har o'yin uchun yangi general (AI bor va sinov maydoni emas). */
  function startGeneral(s: GameSetup): void {
    general?.dispose();
    general = null;
    if (s.sandbox || !s.players.some((p) => p.ai)) return;
    const base = generalBase(lock ? netAddr : defaultServerAddr());
    general = new AiGeneral(base, {
      submit: (cmd) => {
        if (lock) lock.submit(cmd);
        else queue.push({ team: LOCAL_TEAM, cmd });
      },
      say: (team, text) => {
        if (lock && net) net.sendAiChat(team, text); // server hammaga (bizga ham) qaytaradi
        else {
          chat.add({ name: aiName(team), team, text, kind: 'ai' });
          general?.note(aiName(team), text);
        }
      },
      nameOf: (team) => (lock ? (nameOf.get(team) ?? "O'yinchi") : playerName()),
    });
  }

  function stopGeneral(): void {
    general?.dispose();
    general = null;
  }

  function toMenu(): void {
    stopGeneral();
    netClose();
    state = 'menu';
    input.enabled = false;
    input.reset();
    ctrl.cancelMode();
    hud.show(false);
    sandbox.show(false);
    world = null;
    setup = null;
    setSpectating(false);
    selection.clear();
    screens.show('menu');
    startDemo();
  }

  /** Mahalliy o'yinchining tirik ittifoqchisi bormi (jamoalar rejimi). */
  function hasLivingAlly(w: World): boolean {
    return w.players.some((p) => p.alive && p.team !== LOCAL_TEAM && !w.isEnemy(LOCAL_TEAM, p.team));
  }

  /** G'alaba/mag'lubiyatni tekshiradi; tomosha rejimida faqat o'yin butunlay tugaganda. true = endGame chaqirildi. */
  function checkEnd(w: World): boolean {
    if (state === 'ended' || state === 'menu') return false;
    const me = w.players[LOCAL_TEAM];
    const over = w.winner >= 0;
    if (!over && (spectating || !me || me.alive)) return false;
    endGame((over && !w.isEnemy(LOCAL_TEAM, w.winner)) || (!over && !!me?.alive));
    return true;
  }

  function endGame(victory: boolean): void {
    const w = world!;
    const over = w.winner >= 0;
    // O'yin davom etsa va ittifoqchilar tirik bo'lsa — tuman jamoa ko'rish maydoni bilan qoladi
    const teamVision = !over && hasLivingAlly(w);
    state = 'ended';
    if (!teamVision) renderer.revealFog();
    if (victory) audio.victory();
    else audio.defeat();
    input.enabled = false;
    input.reset();
    ctrl.cancelMode();
    screens.show('end', { victory, seconds: w.tick / (1000 / TICK_MS), stats, canSpectate: !over && !isSandbox(), teamVision });
  }

  function setSpectating(on: boolean): void {
    spectating = on;
    hud.setSpectating(on);
  }

  /** Mag'lub bo'lgach o'yinda qolish: faqat tomosha (buyruqlar yuborilmaydi). */
  function spectate(): void {
    const w = world;
    if (state !== 'ended' || !w || w.winner >= 0) return;
    setSpectating(true);
    selection.clear();
    ctx.inspectId = 0;
    ctrl.cancelMode();
    hud.markDirty();
    screens.hide();
    audio.setPaused(false);
    state = 'playing';
    input.enabled = true;
    hud.toasts.show(
      hasLivingAlly(w) ? "Tomosha rejimi: jamoangiz ko'rgan joylar ochiq" : 'Tomosha rejimi: butun xarita ochiq',
      'info',
      'spectate',
      3000,
    );
  }

  // ------------------------------------------------------------------ tarmoq

  /** Ataylab chiqish: xonadan chiqib, ulanishni yopadi (qayta qo'shilish tokeni bekor). */
  function netClose(): void {
    const n = net;
    net = null;
    lock = null;
    catchingUp = false;
    stopReconnect();
    nameOf.clear();
    setLocalTeam(0);
    if (n) {
      saveRejoinToken(netAddr, null);
      n.close();
    }
    lobbyView = { status: 'idle', myId: 0, rooms: [], lobby: null };
  }

  function setLobby(v: Partial<LobbyView>): void {
    lobbyView = { ...lobbyView, ...v };
    screens.updateLobby(lobbyView);
  }

  const sys = (text: string): void => chat.add({ name: '', team: -1, text, kind: 'system' });
  const inNetGame = (): boolean => !!lock && state !== 'menu';

  async function netConnect(addr: string, name: string): Promise<void> {
    if (net) netClose();
    netAddr = addr;
    netName = name;
    setLobby({ status: 'connecting', error: undefined });
    try {
      wire(await NetClient.connect(addr, name, loadRejoinToken(addr)));
    } catch (e) {
      setLobby({ status: 'error', error: e instanceof Error ? e.message : String(e) });
    }
  }

  function wire(n: NetClient): void {
    net = n;
    setLobby({ status: 'connected', myId: n.id, lobby: n.lobby, rooms: n.rooms, error: undefined });
    n.onRooms = (rooms) => {
      if (inNetGame()) {
        // Qayta ulandik, lekin o'yin serverda yo'q (muddati o'tgan) — xonalar ro'yxatiga qaytamiz
        saveRejoinToken(netAddr, null);
        lock = null;
        catchingUp = false;
        hud.toasts.show("O'yin endi mavjud emas", 'danger', 'net-gone', 5000);
        leaveGameView();
        setLobby({ rooms, lobby: null, myId: n.id, error: "Qayta qo'shilib bo'lmadi: o'yin tugagan" });
        return;
      }
      setLobby({ rooms, lobby: null });
    };
    n.onLobby = (l) => {
      if (typeof l.roomId !== 'number') {
        // Eski (xonasiz) server versiyasi
        netClose();
        setLobby({ status: 'error', error: "Server eski versiyada. Xost kompyuterda serverni to'xtatib (Ctrl+C), `npm run server` ni qayta ishga tushiring." });
        return;
      }
      if (l.config && !n.isHost) lobbyConfig = l.config;
      for (const p of l.players) nameOf.set(p.team, p.name);
      if (!inNetGame()) setLobby({ lobby: l, error: undefined });
    };
    n.onStart = (s, opts, team, token) => {
      saveRejoinToken(netAddr, token);
      nameOf.clear();
      for (const p of n.lobby?.players ?? []) nameOf.set(p.team, p.name);
      setLocalTeam(team);
      speedIdx = 0;
      lock = new Lockstep((m) => n.send(m), team);
      newGame(s, opts);
      lock.begin();
      syncBgClock();
      sys(`Tarmoq o'yini boshlandi. Siz — ${nameOf.get(team) ?? "o'yinchi"}. Chat: Enter`);
    };
    n.onRejoin = (m) => {
      saveRejoinToken(netAddr, m.token);
      stopReconnect();
      setLocalTeam(m.team);
      speedIdx = 0;
      // Turn'lar shu lockstep'ga to'planadi, qayta o'ynash tugagach davom etamiz
      lock = new Lockstep((msg) => n.send(msg), m.team);
      lock.begin(m.fromTick);
      newGame(m.setup, m.opts);
      fastForward(m.fromTick, m.history);
      syncBgClock();
    };
    n.onTurn = (tick, cmds) => lock?.onTurn(tick, cmds);
    n.onChat = (m) => {
      chat.add({ name: m.name, team: m.team, text: m.text, kind: m.id === 0 ? 'system' : m.id === AI_CHAT_ID ? 'ai' : 'player' });
      if (m.id === AI_CHAT_ID) general?.note(m.name, m.text);
      else if (m.id > 0 && world && inNetGame() && !catchingUp) {
        general?.onHumanChat(world, m.team, m.name, m.text, n.isHost, addressOf(world, m.team, m.text));
      }
    };
    n.onLeft = () => {}; // server tizim xabarini (id 0) chatga o'zi yuboradi
    n.onDesync = (tick) => {
      hud.toasts.show(`Sinxronlash buzildi (tik ${tick})`, 'danger', 'desync', 5000);
      sys(`Desync: tik ${tick}. O'yin holatlari farq qilmoqda.`);
    };
    n.onError = (msg) => {
      if (inNetGame()) hud.toasts.show(msg, 'danger', 'net-err', 4000);
      else setLobby({ error: msg });
    };
    n.onClose = () => {
      if (net !== n) return;
      net = null;
      if (inNetGame()) {
        // O'yin muzlaydi (turn kelmaydi), fon rejimida qayta ulanamiz
        hud.toasts.show('Aloqa uzildi — qayta ulanmoqda…', 'danger', 'net-close', 4000);
        sys('Server bilan aloqa uzildi. Qayta ulanmoqda…');
        startReconnect();
        return;
      }
      setLobby({ status: 'error', error: 'Server bilan aloqa uzildi', lobby: null, rooms: [] });
      if (state === 'menu') screens.show('lobby');
    };
  }

  // ---- avtomatik qayta ulanish (o'yin davomida)
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let reconnectUntil = 0;

  function stopReconnect(): void {
    if (reconnectTimer) clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }

  function startReconnect(): void {
    stopReconnect();
    reconnectUntil = Date.now() + RECONNECT_FOR_MS;
    const attempt = async (): Promise<void> => {
      reconnectTimer = null;
      if (!inNetGame() || net) return;
      const token = loadRejoinToken(netAddr);
      if (!token) return giveUp();
      try {
        const n = await NetClient.connect(netAddr, netName, token, 4000);
        if (!inNetGame()) {
          n.close();
          return;
        }
        wire(n); // server 'rejoin' (yoki o'yin yo'q bo'lsa 'rooms') yuboradi
      } catch {
        if (Date.now() > reconnectUntil) return giveUp();
        hud.toasts.show('Qayta ulanmoqda…', 'warn', 'net-close', 2500);
        reconnectTimer = setTimeout(attempt, 2000);
      }
    };
    reconnectTimer = setTimeout(attempt, 1000);
  }

  function giveUp(): void {
    lock = null;
    leaveGameView();
    setLobby({ status: 'error', error: "Serverga qayta ulanib bo'lmadi. Server ishlayotganini tekshirib, qayta ulaning — o'yinga qaytasiz.", lobby: null, rooms: [] });
  }

  /** O'yin ekranidan lobby ekraniga (ulanishni yopmasdan). */
  function leaveGameView(): void {
    stopGeneral();
    state = 'menu';
    input.enabled = false;
    input.reset();
    ctrl.cancelMode();
    hud.show(false);
    world = null;
    selection.clear();
    setLocalTeam(0);
    startDemo();
    screens.show('lobby');
  }

  /** Qayta qo'shilish: serverdagi tarix bo'yicha 0..fromTick-1 tiklarni tez qayta o'ynash (UI qotmasligi uchun bo'laklab). */
  function fastForward(fromTick: number, history: TurnRecord[]): void {
    const w = world;
    if (!w) return;
    const byTick = new Map<number, TeamCommand[]>();
    for (const r of history) byTick.set(r.tick, r.cmds);
    catchingUp = true;
    const t0 = performance.now();
    const chunk = (): void => {
      if (world !== w || !catchingUp) return;
      const until = performance.now() + 30;
      while (w.tick < fromTick && performance.now() < until) {
        const cmds = byTick.get(w.tick) ?? [];
        if (cmds.length) cmdLog.set(w.tick, cmds);
        const ev = w.step(cmds);
        chatter.onTick(w, ev); // AI chat holati boshqalar bilan bir xil qolsin (xabarlar ko'rsatilmaydi)
      }
      if (w.tick < fromTick) {
        hud.toasts.show(`O'yinga qaytilmoqda… ${Math.floor((w.tick / fromTick) * 100)}%`, 'info', 'rejoin', 1500);
        setTimeout(chunk, 0);
        return;
      }
      catchingUp = false;
      acc = 0;
      renderer.setWorld(w);
      hud.toasts.show(`O'yinga qaytdingiz (${Math.round(performance.now() - t0)} ms)`, 'ok', 'rejoin', 3000);
      sys("O'yinga qaytdingiz");
      checkEnd(w);
    };
    chunk();
  }

  /** Replay: boshidan, faqat buyruqlar jurnali bilan qayta o'ynab, hash'ni solishtiramiz. */
  function verify(): { ok: boolean; ticks: number; ms: number } {
    const t0 = performance.now();
    if (!world || !setup) return { ok: false, ticks: 0, ms: 0 };
    const w2 = World.create(structuredClone(setup));
    const target = world.tick;
    for (let t = w2.tick; t < target; t++) w2.step(cmdLog.get(t) ?? []);
    const ok = w2.hash() === world.hash() && w2.tick === world.tick;
    return { ok, ticks: target, ms: performance.now() - t0 };
  }

  /** Ob'ekt mavjud va mahalliy o'yinchiga ko'rinadimi (tuman). */
  function isSeen(w: World, id: number): boolean {
    const e = w.entityById(id);
    return !!e && renderer.fog.entityVisible(w, e);
  }

  /** Bitta sim tik. */
  function step(w: World): void {
    const t = w.tick;
    const cmds = lock ? lock.take(t) : queue;
    if (!lock) queue = [];
    if (cmds.length) cmdLog.set(t, cmds);
    const events = w.step(cmds);
    // Avto FPS uchun: jang hodisalari yoki harakatlanayotgan ob'ekt bormi
    if (events.length) fpsGov.sceneActivity();
    else for (const e of w.entities) if (e.x !== e.px || e.y !== e.py) {
      fpsGov.sceneActivity();
      break;
    }
    if (lock) lock.afterStep(t, t % HASH_EVERY === 0 ? w.hash() : 0);
    for (const l of chatter.onTick(w, events)) {
      chat.add(l);
      general?.note(l.name, l.text);
    }
    general?.tick(w, events, generalActive());
    renderer.addEvents(events);
    audio.handleEvents(events, renderer.cam, LOCAL_TEAM, (x, y) => renderer.fog.pointVisible(x, y));
    stats.onEvents(w, events);
    stats.onTick(w);
    hud.onEvents(w, events);

    // O'lgan ob'ektlarni tanlovdan olib tashlash
    let changed = false;
    for (const id of selection) {
      if (!w.entityById(id)) {
        selection.delete(id);
        changed = true;
      }
    }
    if (ctx.inspectId && !isSeen(w, ctx.inspectId)) {
      ctx.inspectId = 0;
      changed = true;
    }
    if (changed) {
      hud.markDirty();
      if (ctrl.mode.kind === 'place' && ctrl.selBuilders().length === 0) ctrl.cancelMode();
      if (ctrl.mode.kind === 'target' && (ctrl.mode.cmd === 'launch' ? ctrl.selSilos().length === 0 : ctrl.selUnits().length === 0)) ctrl.cancelMode();
    }
  }

  // -------------------------------------------------------------- o'yin sikli
  // ---- menyu fonidagi jonli jang (AI'lar o'zaro): faqat ko'rinish uchun, ovozsiz, tumansiz
  let demo: World | null = null;
  let demoAcc = 0;
  let demoT = 0;
  let demoSeed = (Date.now() & 0xffff) + 1; // menyu demosi lockstep'ga kirmaydi — tasodifiy seed mumkin
  function startDemo(): void {
    const m = MAPS[demoSeed % MAPS.length];
    demoSeed = (demoSeed * 1103515245 + 12345) & 0x7fffffff;
    demo = World.create({
      seed: m.seed,
      players: [
        { team: 0, ai: 'hard' },
        { team: 1, ai: 'hard' },
        { team: 2, ai: 'normal' },
        { team: 3, ai: 'normal' },
      ],
      startCredits: 5000,
      mapW: m.w,
      mapH: m.h,
      mapWater: m.water,
    });
    // Jang tezroq boshlansin: bir oz oldinga o'tkazib yuboramiz
    for (let i = 0; i < 20 * 90; i++) demo.step([]);
    demoAcc = 0;
    renderer.setWorld(demo);
    renderer.setFog(false, 0);
    renderer.cam.zoom = window.innerWidth < 800 ? 0.8 : 1.15;
  }
  function demoFrame(dt: number): void {
    const d = demo;
    if (!d) return;
    demoAcc += dt;
    let n = 0;
    while (demoAcc >= TICK_MS && n < 4) {
      demoAcc -= TICK_MS;
      d.step([]);
      n++;
    }
    if (demoAcc > TICK_MS * 4) demoAcc = 0;
    if (d.winner >= 0 || d.tick > 20 * 60 * 25) {
      startDemo();
      return;
    }
    // Kamera xarita bo'ylab sekin "suzadi" (Lissajous yo'li)
    demoT += dt / 1000;
    const cam = renderer.cam;
    const W = d.map.w * TILE_PX, H = d.map.h * TILE_PX;
    cam.cx = W / 2 + Math.sin(demoT * 0.045) * W * 0.32;
    cam.cy = H / 2 + Math.sin(demoT * 0.031 + 1.3) * H * 0.3;
    cam.clamp();
    fpsGov.sceneActivity();
    renderer.update(d, Math.min(1, demoAcc / TICK_MS), new Set(), -1, dt);
  }

  // ---- ishlash ko'rsatkichlari: kadr boshidan render tugashigacha (CPU vaqti), FPS, ping
  let frameStart = 0;
  let perfFrames = 0;
  let perfWork = 0;
  let perfT = performance.now();
  renderer.app.ticker.add(
    () => {
      const now = performance.now();
      perfWork += now - frameStart;
      perfFrames++;
      if (now - perfT >= 500) {
        hud.setPerf(settings.showPerf, (perfFrames * 1000) / (now - perfT), perfWork / perfFrames, net ? net.ping : -1);
        perfT = now;
        perfFrames = 0;
        perfWork = 0;
      }
    },
    undefined,
    UPDATE_PRIORITY.UTILITY, // Application render'idan (LOW) keyin
  );

  renderer.app.ticker.add((ticker) => {
    frameStart = performance.now();
    // Kadr chegarasi: o'yinda — sozlamadagi FPS; menyu/pauza (statik ekran) — 30
    const active = state === 'playing' || (!!lock && state !== 'menu');
    if (active) fpsGov.camera(renderer.cam.cx, renderer.cam.cy, renderer.cam.zoom);
    const auto = settings.fpsMode === FPS_AUTO;
    const govCap = auto ? fpsGov.frame(frameStart) : 0;
    const cap = !active ? 30 : auto ? govCap : settings.fpsMode;
    if (ticker.maxFPS !== cap) ticker.maxFPS = cap;
    const dt = Math.min(ticker.deltaMS, 250);
    const w = world;
    if (!w) {
      if (state === 'menu') demoFrame(dt);
      return;
    }
    demo = null;

    let simDt = 0;
    if (lock && state !== 'menu' && !catchingUp) {
      // Lockstep: tikni faqat server navbati (turn) kelganda bajaramiz; orqada qolsak tezroq quvamiz
      if (state === 'playing') input.tick(dt);
      simDt = dt;
      acc += dt;
      let steps = 0;
      while (steps < MAX_STEPS_PER_FRAME && lock && lock.canStep(w.tick) && (acc >= TICK_MS || lock.ahead > INPUT_DELAY + 1)) {
        acc = Math.max(0, acc - TICK_MS);
        steps++;
        step(w);
        checkEnd(w);
      }
      // Navbat kelmagan bo'lsa (tarmoq kechikishi) — kutamiz, interpolyatsiya oshib ketmasin
      if (lock && !lock.canStep(w.tick)) acc = Math.min(acc, TICK_MS);
    } else if (state === 'playing' && isSandbox()) {
      // Sandbox: pauza / bir tik / kasr tezlik; g'alaba tekshirilmaydi (sim ham tekshirmaydi)
      input.tick(dt);
      if (sbInfinite) w.players[LOCAL_TEAM].credits = SB_CREDITS;
      if (sbPaused) {
        if (sbSteps > 0) {
          sbSteps--;
          step(w);
          simDt = TICK_MS;
        }
        acc = 0;
      } else {
        simDt = dt * sbSpeed;
        acc += simDt;
        let steps = 0;
        const max = MAX_STEPS_PER_FRAME * Math.max(1, sbSpeed);
        while (acc >= TICK_MS && steps < max) {
          acc -= TICK_MS;
          steps++;
          step(w);
        }
        if (acc > TICK_MS * MAX_STEPS_PER_FRAME) acc = 0;
      }
    } else if (state === 'playing') {
      input.tick(dt);
      const speed = SPEEDS[speedIdx];
      simDt = dt * speed;
      acc += simDt;
      let steps = 0;
      while (acc >= TICK_MS && steps < MAX_STEPS_PER_FRAME * speed) {
        acc -= TICK_MS;
        steps++;
        step(w);
        if (checkEnd(w)) break;
      }
      // Juda orqada qolsak (fon tab, sekin qurilma) — quvib yetishni to'xtatamiz
      if (acc > TICK_MS * MAX_STEPS_PER_FRAME) acc = 0;
    }

    // Tomosha: jamoadoshlar ham yutqazsa — butun xarita ochiladi
    if (spectating && !hasLivingAlly(w)) renderer.revealFog();
    ctrl.frame();
    sandbox.update();
    chat.frame(dt);
    renderer.update(w, alpha(), selection, LOCAL_TEAM, simDt);
    hud.frame(dt);
  });

  // Tarmoq o'yinida tab fonda bo'lsa rAF to'xtaydi — boshqalar bizni kutib qolmasligi uchun taymer bilan davom etamiz
  // (oddiy setInterval fonda soniyasiga 1 marta ishlaydi — boshqa o'yinchilar qotib qolardi; worker soati sekinlashmaydi)
  const bgClock = new BackgroundClock(TICK_MS, () => {
    const w = world;
    if (!document.hidden || !lock || !w || state === 'menu' || catchingUp) return;
    for (let i = 0; i < 40 && lock && lock.canStep(w.tick); i++) {
      step(w);
      checkEnd(w);
    }
  });
  const syncBgClock = (): void => {
    if (document.hidden && lock) bgClock.start();
    else bgClock.stop();
  };
  document.addEventListener('visibilitychange', syncBgClock);
  setInterval(syncBgClock, 1000); // o'yin fonda boshlanib qolsa ham (lock keyin paydo bo'ladi)

  // Debug uchun konsolga ochamiz
  (window as unknown as { __rts: unknown }).__rts = {
    get world() {
      return world;
    },
    get selection() {
      return selection;
    },
    get state() {
      return state;
    },
    get setup() {
      return setup;
    },
    get cmdLog() {
      return cmdLog;
    },
    submit: (cmd: Command) => ctx.submit(cmd),
    newGame: (s?: Partial<GameSetup> & { fog?: boolean; fogKeep?: boolean }) =>
      newGame(
        {
          seed: s?.seed ?? 20260,
          players: s?.players ?? [
            { team: 0, ai: null },
            { team: 1, ai: 'normal' },
          ],
          startCredits: s?.startCredits ?? 2000,
          mapW: s?.mapW,
          mapH: s?.mapH,
          mapWater: s?.mapWater,
          mapLayout: s?.mapLayout,
        },
        { fog: s?.fog ?? true, fogKeep: s?.fogKeep ?? false },
      ),
    verify,
    ctrl,
    renderer,
    get net() {
      return net;
    },
  };

  screens.show('menu');
  startDemo();
}

initPwa();
main().catch((e) => {
  console.error(e);
  const pre = document.createElement('pre');
  pre.className = 'fatal';
  pre.textContent = String(e instanceof Error ? (e.stack ?? e.message) : e);
  document.body.append(pre);
});
