// Render qatlamining UI (main.ts) ga ochiq interfeysi. Renderer klassi shuni amalga oshiradi.
import type { Application } from 'pixi.js';
import type { Camera } from './camera';
import type { Entity, SimEvent, WorldView } from '../sim/types';
import type { FogView } from './fog';

export interface Placement {
  defId: string;
  tx: number; // chap-yuqori tile
  ty: number;
  valid: boolean;
}

/** Patrul rejimida kursor (dunyo pikseli). extend — mavjud marshrutga qo'shilmoqda (Shift / oldingi nuqtalar). */
export interface PatrolPreview {
  x: number;
  y: number;
  extend: boolean;
}

export interface RendererApi {
  readonly app: Application;
  readonly cam: Camera;
  /** Mahalliy o'yinchi tumani (faqat o'qish). */
  readonly fog: FogView;
  /** Yangi o'yin: relyef qayta chiziladi, view'lar tozalanadi. */
  setWorld(world: WorldView): void;
  /** Tuman sozlamasi (setWorld dan keyin chaqiriladi; grid qayta boshlanadi). */
  setFog(enabled: boolean, localTeam: number): void;
  /** Hamma narsani ochish (o'yin tugadi / mag'lubiyat). */
  revealFog(): void;
  /** Har kadr. localTeam — kimning nuqtai nazaridan (tanlov rangi, rally chiziqlari). */
  update(world: WorldView, alpha: number, selection: ReadonlySet<number>, localTeam: number, dtMs: number): void;
  addEvents(events: SimEvent[]): void;
  /** Buyruq belgisi: kind — 'move' (yashil), 'attack' (qizil), 'build' (sariq). Dunyo pikselida. */
  addPing(wx: number, wy: number, kind?: 'move' | 'attack' | 'build'): void;
  setBox(rect: { x0: number; y0: number; x1: number; y1: number } | null): void;
  /** Bino joylashtirish "arvohi"; null = yashirish. */
  setPlacement(p: Placement | null): void;
  /** Patrul marshruti oldindan ko'rinishi (tanlangan birliklardan kursorgacha); null = yashirish. */
  setPatrolPreview(p: PatrolPreview | null): void;
  /** Dunyo pikseli atrofidagi eng yaqin ob'ekt (team === null bo'lsa — har qanday jamoa). Binolar footprint bo'yicha.
   *  Tumandagi (ko'rinmaydigan) dushmanlar qaytarilmaydi. */
  pickEntity(world: WorldView, wx: number, wy: number, radiusPx: number, team: number | null, alpha: number): Entity | null;
  /** Ekran to'rtburchagidagi shu jamoa BIRLIKLARI (binolar emas). */
  unitsInScreenRect(world: WorldView, x0: number, y0: number, x1: number, y1: number, team: number, alpha: number): number[];
  /** Hozir ekranda ko'rinadigan shu jamoa ob'ektlari (ikki marta bosish — "shu turdagi hammasi" uchun). */
  entitiesOnScreen(world: WorldView, team: number): Entity[];
}
