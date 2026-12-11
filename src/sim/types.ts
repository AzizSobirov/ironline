// UMUMIY SHARTNOMA: sim, AI, render va UI shu turlar orqali bog'lanadi.
// Bu faylni o'zgartirish faqat kelishilgan holda (barcha qatlamlarga ta'sir qiladi).
// Barcha sim qiymatlari butun sonlar. Koordinatlar milli-tile (1 tile = 1000).

import type { EntityDef, ProjectileKind } from './defs';

// ------------------------------------------------------------------ xarita

/** Tile turlari (GameMap.terrain). */
export const enum Terrain {
  Ground = 0,
  Rock = 1, // hech kim yurmaydi (havodan tashqari)
  Water = 2, // faqat hover / water / air
  Sand = 3, // quruqlik kabi, faqat ko'rinish boshqacha
}

export interface ResourceNode {
  tx: number; // tile
  ty: number;
  /** Ustidagi ekstraktor id'si, bo'lmasa 0. */
  extractorId: number;
}

export interface MapView {
  readonly w: number; // tile
  readonly h: number;
  readonly terrain: Uint8Array; // Terrain, indeks = ty * w + tx
  /** Binolar egallagan tile'lar: entity id, bo'sh bo'lsa 0. */
  readonly occupant: Int32Array;
  readonly resources: readonly ResourceNode[];
  /** O'yinchilarning boshlang'ich joylari (tile), indeks = jamoa id. */
  readonly starts: ReadonlyArray<{ tx: number; ty: number }>;
}

// ------------------------------------------------------------------ o'yinchi

export type AiLevel = 'easy' | 'normal' | 'hard' | 'brutal';

export interface PlayerSetup {
  team: number; // 0..5: o'yinchi o'rni (rang, boshlang'ich joy, mulk)
  /**
   * Ittifoq: bir xil raqamli o'yinchilar bir-biriga dushman emas, ko'rish maydonini bo'lishadi va
   * bir-birining birliklarini boshqara oladi (faqat o'zini portlatish — o'zinikini). Berilmasa — team (har kim o'zi uchun).
   */
  ally?: number;
  ai: AiLevel | null; // null = odam
}

export interface GameSetup {
  seed: number;
  players: PlayerSetup[]; // 2..8
  startCredits: number; // masalan 2000
  /** Xarita o'lchami tile'larda. Standart 80x60. */
  mapW?: number;
  mapH?: number;
  /** Xarita suvi (0 — oddiy, 1 — dengiz, 2 — katta dengiz). */
  mapWater?: number;
  /** Bazalar joylashuvi (sim/map.ts GameMap.generate layout): 0 — standart, 1..3 — 8 o'yinchilik xaritalar. */
  mapLayout?: number;
  /** Sinov maydoni (faqat lokal): shtabsiz jamoa mag'lub bo'lmaydi, g'alaba tekshirilmaydi. */
  sandbox?: boolean;
}

export interface Player {
  team: number;
  /** Ittifoq raqami (PlayerSetup.ally yoki team). */
  ally: number;
  ai: AiLevel | null;
  credits: number;
  alive: boolean;
}

// ------------------------------------------------------------------ ob'ektlar

export type Stance = 'aggressive' | 'hold' | 'passive';

/** Birlik bajarayotgan buyruq. Navbatdagilar Entity.orderQueue'da. */
export type Order =
  | { type: 'idle' }
  // cx,cy — guruh uchun bosilgan umumiy nuqta (render chiziqlari shu yerga yig'iladi); x,y — birlikning o'z joyi
  | { type: 'move'; x: number; y: number; cx?: number; cy?: number }
  | { type: 'attackMove'; x: number; y: number; cx?: number; cy?: number }
  | { type: 'attack'; targetId: number }
  | { type: 'build'; defId: string; tx: number; ty: number; siteId: number } // siteId: joylashtirilgandan keyin
  | { type: 'repair'; targetId: number }
  | { type: 'guard'; targetId: number }
  /** Patrul marshruti: pts[0] — birlik buyruq olgan joy, keyingilari — bosilgan nuqtalar (Shift bilan qo'shiladi).
   *  i — hozir borilayotgan nuqta indeksi; oxirgisidan keyin 0 ga qaytadi (aylanma marshrut). */
  | { type: 'patrol'; pts: { x: number; y: number }[]; i: number }
  /** Yer birligi: o'z transportiga chiqish. */
  | { type: 'board'; targetId: number }
  /** Transport: nuqtaga uchib borib, yukni tushirish. */
  | { type: 'unload'; x: number; y: number };

export interface ProductionItem {
  defId: string;
  /** 0..def.buildTime */
  progress: number;
  /** Shu paytgacha to'langan kredit (bekor qilinganda qaytariladi). */
  paid: number;
}

export interface Entity {
  readonly id: number;
  readonly team: number;
  readonly defId: string;
  x: number; // milli-tile (bino uchun — markaz)
  y: number;
  hp: number;
  /** Bino qurilish jarayonida bo'lsa < def.buildTime; tayyor bo'lsa = def.buildTime. Birlik uchun doim tayyor. */
  built: number;
  cd: number; // qurol sovishi (tik)
  path: number[]; // qolgan tile indekslari
  order: Order;
  orderQueue: Order[];
  stance: Stance;
  /** Joriy nishon (0 = yo'q). */
  targetId: number;
  /** Zavod navbati. */
  queue: ProductionItem[];
  /** Yig'ilish nuqtasi (zavod), milli-tile; yo'q bo'lsa null. */
  rally: { x: number; y: number } | null;
  /** Atom stansiyasi: tayyor raketalar soni. */
  ammo: number;
  /** Transport ichidagi birliklar (sahnada yo'q; id tartibida emas — chiqish tartibida). */
  cargo: Entity[];
  // Faqat render uchun (hash'ga kirmaydi):
  px: number; // oldingi tik joyi
  py: number;
  fx: number; // qarash / otish yo'nalishi (vektor)
  fy: number;
}

export interface Projectile {
  readonly id: number;
  readonly team: number;
  readonly kind: ProjectileKind;
  x: number;
  y: number;
  px: number;
  py: number;
  /** Maqsad nuqtasi. */
  tx: number;
  ty: number;
  targetId: number; // missile kuzatadi; 0 = nuqtaga
  damage: number;
  splash: number;
  speed: number;
  hitsAir: boolean;
  hitsGround: boolean;
  /** Lazer qalqon uchun "jon": 0 ga tushsa snaryad havoda yo'q qilinadi. */
  hp: number;
}

// ------------------------------------------------------------------ buyruqlar

/** Foydalanuvchi va AI buyruqlari. Tarmoqda faqat shular yuboriladi (lockstep). */
export type Command =
  | { type: 'move'; ids: number[]; x: number; y: number; queued?: boolean }
  | { type: 'attackMove'; ids: number[]; x: number; y: number; queued?: boolean }
  | { type: 'attack'; ids: number[]; targetId: number; queued?: boolean }
  | { type: 'stop'; ids: number[] }
  | { type: 'build'; ids: number[]; defId: string; tx: number; ty: number; queued?: boolean } // tx,ty: footprint chap-yuqori tile
  | { type: 'repair'; ids: number[]; targetId: number; queued?: boolean }
  | { type: 'guard'; ids: number[]; targetId: number; queued?: boolean }
  | { type: 'patrol'; ids: number[]; x: number; y: number; queued?: boolean }
  | { type: 'stance'; ids: number[]; stance: Stance }
  | { type: 'produce'; factoryIds: number[]; defId: string; count: number } // count < 0 => bekor qilish
  | { type: 'rally'; factoryIds: number[]; x: number; y: number }
  | { type: 'selfDestruct'; ids: number[] }
  /** Yer birliklarini transportga chiqarish. */
  | { type: 'board'; ids: number[]; targetId: number; queued?: boolean }
  /** Transport(lar) yukini (x,y) atrofiga tushirish. */
  | { type: 'unload'; ids: number[]; x: number; y: number; queued?: boolean }
  /** Atom stansiyasidan (ids ichidagi zaxirasi bor birinchi stansiya) bitta raketa uchirish. */
  | { type: 'launch'; ids: number[]; x: number; y: number }
  /**
   * AI "general" (LLM) strategiyasi: odam o'yinchining klienti (tarmoqda xost) yuboradi, sim uni `ai` jamoasining
   * AiController'iga beradi. Lockstep oqimida kelgani uchun hamma klientda bir xil qo'llanadi.
   */
  | { type: 'aiPlan'; ai: number; stance: AiStance; focus: AiFocus; target: number };

/** General strategiyasi: auto — AI o'zi hal qiladi. */
export type AiStance = 'auto' | 'attack' | 'defend' | 'expand';
export const AI_STANCES: readonly AiStance[] = ['auto', 'attack', 'defend', 'expand'];
/** Ishlab chiqarish yo'nalishi. */
export type AiFocus = 'auto' | 'land' | 'armor' | 'air' | 'artillery';
export const AI_FOCUSES: readonly AiFocus[] = ['auto', 'land', 'armor', 'air', 'artillery'];

export interface AiPlan {
  stance: AiStance;
  focus: AiFocus;
  /** Asosiy nishon jamoasi (-1 — eng qulay dushman). */
  target: number;
}

/** step() ga beriladigan buyruq + kim yubordi (sim jamoani tekshiradi). */
export interface TeamCommand {
  team: number;
  cmd: Command;
}

// ------------------------------------------------------------------ hodisalar

/** Render/ovoz uchun hodisalar (hash'ga kirmaydi). */
export type SimEvent =
  /** src — otgan ob'ekt id'si (render: dulo uzunligi uchun). */
  | { type: 'shot'; team: number; kind: string; x1: number; y1: number; x2: number; y2: number; src: number }
  | { type: 'hit'; x: number; y: number; splash: number; team: number }
  | { type: 'death'; x: number; y: number; team: number; defId: string; building: boolean }
  | { type: 'built'; id: number; team: number; defId: string }
  | { type: 'produced'; id: number; team: number; defId: string }
  | { type: 'underAttack'; team: number; x: number; y: number; /** Bino (true) yoki birlik (false) zarar oldi. */ building: boolean }
  | { type: 'notEnoughCredits'; team: number }
  | { type: 'playerDefeated'; team: number }
  /** Atom raketa uchirildi (hammaga ogohlantirish). x,y — nishon. */
  | { type: 'nukeLaunch'; team: number; x: number; y: number; sx: number; sy: number }
  /** Lazer qalqon snaryadni urib tushirdi. */
  | { type: 'intercept'; team: number; x: number; y: number; kind: string }
  /** Birliklar transportga chiqdi / tushdi (UI tanlovni yangilashi uchun). */
  | { type: 'cargo'; team: number; transportId: number };

// ------------------------------------------------------------------ dunyo ko'rinishi

/** Render, UI va AI faqat shu interfeys orqali dunyoni o'qiydi. World uni amalga oshiradi. */
export interface WorldView {
  readonly tick: number;
  readonly map: MapView;
  /** id bo'yicha o'sish tartibida. */
  readonly entities: readonly Entity[];
  readonly projectiles: readonly Projectile[];
  readonly players: readonly Player[];
  /** O'yin tugaganmi va g'olib jamoa (-1 = hali yo'q). */
  readonly winner: number;

  entityById(id: number): Entity | undefined;
  def(e: Entity): EntityDef;
  isBuilding(e: Entity): boolean;
  isAir(e: Entity): boolean;
  isComplete(e: Entity): boolean;
  /** Jamoa daromadi, kredit/sekund. */
  incomeOf(team: number): number;
  unitCount(team: number): number;
  readonly unitCap: number;
  /** Bino (defId) ni chap-yuqori tile (tx,ty) ga qo'yish mumkinmi. */
  canPlace(defId: string, team: number, tx: number, ty: number, ignoreTech?: boolean): boolean;
  /** Bu jamoa hozir shu ta'rifni qura oladimi (requires bajarilganmi). */
  isUnlocked(defId: string, team: number): boolean;
  /** Ikki jamoa dushmanmi (turli ittifoqda). */
  isEnemy(a: number, b: number): boolean;
  hash(): number;
}
