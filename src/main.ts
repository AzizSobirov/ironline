// Kirish nuqtasi: o'yin sikli (50 ms qat'iy tik + interpolyatsiya), sessiya hayoti, UI ulanishi.
import './ui/style.css';
import { Input } from './game/input';
import { TILE_PX } from './game/camera';
import { Renderer } from './game/renderer';
import { TICK_MS, World } from './sim/world';
import type { Command, GameSetup, TeamCommand } from './sim/types';
import { Controller } from './ui/controller';
import { LOCAL_TEAM, type GameCtx } from './ui/ctx';
import { isTypingTarget } from './ui/dom';
import { Hud } from './ui/hud';
import { GAME_TITLE, Screens, type GameOptions } from './ui/screens';
import { loadSettings } from './ui/settings';
import { GameAudio } from './game/audio';
import { Stats } from './ui/stats';

const MAX_STEPS_PER_FRAME = 10;
const SPEEDS = [1, 2, 3];

type State = 'menu' | 'playing' | 'paused' | 'ended';

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

async function main(): Promise<void> {
  document.title = GAME_TITLE;
  const renderer = await Renderer.create($('game'));
  const settings = loadSettings();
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
  let queue: TeamCommand[] = [];
  const cmdLog = new Map<number, TeamCommand[]>(); // tik -> shu tikda qo'llangan buyruqlar
  let acc = 0;
  let speedIdx = 0;
  let stats = new Stats(LOCAL_TEAM);
  const selection = new Set<number>();

  const alpha = (): number => (state === 'playing' ? Math.min(1, acc / TICK_MS) : 1);

  // UI modullari uchun kontekst (world faqat o'yin davomida so'raladi)
  const ctx: GameCtx = {
    get world() {
      return world!;
    },
    renderer,
    selection,
    inspectId: 0,
    settings,
    submit(cmd: Command) {
      // Tarmoq qo'shilganda: serverga yuboriladi, tik raqami bilan qaytib keladi
      if (state === 'playing') queue.push({ team: LOCAL_TEAM, cmd });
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
      speedIdx = (speedIdx + 1) % SPEEDS.length;
      hud.setSpeed(SPEEDS[speedIdx]);
    },
  });
  const screens = new Screens(
    {
      start: (s, o) => newGame(s, o),
      resume: () => resume(),
      restart: () => {
        if (setup) newGame(setup, options);
      },
      toMenu: () => toMenu(),
      verify: () => verify(),
      settingsChanged: () => {
        audio.applySettings(settings);
        hud.markDirty();
      },
    },
    settings,
  );
  $('app').append(hud.root, screens.root);

  // ---- klaviatura: menyu ochiq bo'lsa — menyuga, aks holda o'yin tezkor tugmalariga
  ctrl.callbacks.key = (e: KeyboardEvent): boolean => {
    if (isTypingTarget(e.target)) return false;
    if (screens.open) return screens.key(e);
    if (state !== 'playing') return false;
    // Fokus HUD tugmasida bo'lsa, Enter/Space tugmaning o'ziga tegishli
    if ((e.key === 'Enter' || e.key === ' ') && document.activeElement instanceof HTMLButtonElement) return false;
    return ctrl.gameKey(e);
  };

  // ------------------------------------------------------------------ sessiya

  function newGame(s: GameSetup, o: GameOptions = options): void {
    setup = structuredClone(s);
    options = { ...o };
    world = World.create(structuredClone(s));
    renderer.setWorld(world);
    renderer.setFog(options.fog, LOCAL_TEAM);
    queue = [];
    cmdLog.clear();
    acc = 0;
    stats = new Stats(LOCAL_TEAM);
    selection.clear();
    ctx.inspectId = 0;
    ctrl.reset();
    input.reset();

    // Boshlang'ich kamera: o'z bazamiz
    const start = world.map.starts[LOCAL_TEAM] ?? { tx: world.map.w / 2, ty: world.map.h / 2 };
    renderer.cam.zoom = window.innerWidth < 800 ? 0.85 : 1.1;
    renderer.cam.cx = (start.tx + 0.5) * TILE_PX;
    renderer.cam.cy = (start.ty + 0.5) * TILE_PX;
    renderer.cam.clamp();

    hud.setWorld(world);
    hud.setSpeed(SPEEDS[speedIdx]);
    screens.hide();
    hud.show(true);
    audio.setPaused(false);
    state = 'playing';
    input.enabled = true;
  }

  function pause(): void {
    if (state !== 'playing') return;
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

  function toMenu(): void {
    state = 'menu';
    input.enabled = false;
    input.reset();
    ctrl.cancelMode();
    hud.show(false);
    world = null;
    selection.clear();
    screens.show('menu');
  }

  function endGame(victory: boolean): void {
    state = 'ended';
    renderer.revealFog();
    if (victory) audio.victory();
    else audio.defeat();
    input.enabled = false;
    input.reset();
    ctrl.cancelMode();
    screens.show('end', { victory, seconds: world!.tick / (1000 / TICK_MS), stats });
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
    const cmds = queue;
    queue = [];
    if (cmds.length) cmdLog.set(w.tick, cmds);
    const events = w.step(cmds);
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
      if (ctrl.mode.kind === 'target' && ctrl.selUnits().length === 0) ctrl.cancelMode();
    }
  }

  // -------------------------------------------------------------- o'yin sikli
  renderer.app.ticker.add((ticker) => {
    const dt = Math.min(ticker.deltaMS, 250);
    const w = world;
    if (!w) return;

    let simDt = 0;
    if (state === 'playing') {
      input.tick(dt);
      const speed = SPEEDS[speedIdx];
      simDt = dt * speed;
      acc += simDt;
      let steps = 0;
      while (acc >= TICK_MS && steps < MAX_STEPS_PER_FRAME * speed) {
        acc -= TICK_MS;
        steps++;
        step(w);
        const me = w.players[LOCAL_TEAM];
        if ((me && !me.alive) || w.winner >= 0) {
          endGame(w.winner === LOCAL_TEAM || (w.winner < 0 && !!me?.alive));
          break;
        }
      }
      // Juda orqada qolsak (fon tab, sekin qurilma) — quvib yetishni to'xtatamiz
      if (acc > TICK_MS * MAX_STEPS_PER_FRAME) acc = 0;
    }

    ctrl.frame();
    renderer.update(w, alpha(), selection, LOCAL_TEAM, simDt);
    hud.frame(dt);
  });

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
    newGame: (s?: Partial<GameSetup> & { fog?: boolean }) =>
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
        },
        { fog: s?.fog ?? true },
      ),
    verify,
    ctrl,
  };

  screens.show('menu');
}

main().catch((e) => {
  console.error(e);
  const pre = document.createElement('pre');
  pre.className = 'fatal';
  pre.textContent = String(e instanceof Error ? (e.stack ?? e.message) : e);
  document.body.append(pre);
});
