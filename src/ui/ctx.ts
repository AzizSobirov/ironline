// UI modullari o'yin holatini shu interfeys orqali o'qiydi (main.ts amalga oshiradi).
import type { RendererApi } from '../game/api';
import type { Command, WorldView } from '../sim/types';
import type { Settings } from './settings';

/** Mahalliy o'yinchi jamoasi. */
export let LOCAL_TEAM = 0;
/** Multiplayer: server bergan jamoa. ES modul "live binding" — barcha importlar yangi qiymatni ko'radi. */
export function setLocalTeam(team: number): void {
  LOCAL_TEAM = team;
}

/** Jamoa ranglari (minimap, belgilar) — render/palette.ts TEAM_MAIN bilan bir xil tartib. */
export const TEAM_CSS = ['#4aa3ff', '#ff5a4a', '#5fd36a', '#f2c84b', '#b07cff', '#ff9436', '#ff6fbf', '#3fd8e8'];

/** Sim tik davomiyligi (ms) — sim/world dagi TICK_MS bilan bir xil (20 tik/s). */
export const TICKS_PER_SEC = 20;

export type ToastKind = 'info' | 'ok' | 'warn' | 'danger';

export interface GameCtx {
  readonly world: WorldView;
  readonly renderer: RendererApi;
  /** Tanlangan o'z ob'ektlari (id). */
  readonly selection: Set<number>;
  /** Faqat ko'rish uchun tanlangan begona ob'ekt (0 = yo'q). */
  inspectId: number;
  /** Tomosha rejimi (mag'lub bo'lgach o'yinda qolish): hech narsani boshqarib bo'lmaydi, faqat ko'rish. */
  readonly spectator: boolean;
  readonly settings: Settings;
  submit(cmd: Command): void;
  /** Interpolyatsiya koeffitsienti (0..1). */
  alpha(): number;
  toast(text: string, kind?: ToastKind, key?: string, cooldownMs?: number): void;
  /** Tanlov o'zgarganini bildirish (panellar qayta chiziladi). */
  selectionChanged(): void;
  /** O'yin to'xtatish menyusini ochish. */
  openPause(): void;
}
