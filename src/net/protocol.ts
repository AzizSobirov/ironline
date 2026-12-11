// LAN multiplayer protokoli (WebSocket, JSON). Server (server/relay.ts) va klient (src/net/*) shu turlar orqali gaplashadi.
//
// Xonalar: bitta serverda bir nechta xona. Ulanish -> 'welcome' -> klient 'hello' (ism [+ token]) yuboradi.
//  - token biror xonadagi o'yinda uzilgan o'yinchiga mos kelsa: server avtomatik 'rejoin' yuboradi.
//  - aks holda klient xonasiz: server unga 'rooms' ro'yxatini yuboradi (va har o'zgarishda yangilaydi).
//  - 'create' (xona nomi) -> yangi xona, yaratuvchi xost. 'join' (roomId) -> lobby'dagi xonaga qo'shilish.
//  - 'leave' -> xonadan chiqish (o'yinda bo'lsa butunlay), klient yana 'rooms' oladi.
//  - 'lobby', 'start', 'turn', 'chat' va h.k. faqat o'z xonasi a'zolariga boradi. Turn/hash/tik holati har xonada alohida.
//
// Lockstep modeli:
//  - Har klient har sim tik T ni bajarganda o'z buyruqlarini T + INPUT_DELAY tik uchun yuboradi ('cmds', bo'sh bo'lsa ham).
//  - O'yin boshida klient 0..INPUT_DELAY-1 tiklar uchun bo'sh 'cmds' yuboradi.
//  - Server tik T uchun barcha FAOL o'yinchilardan 'cmds' kelgach, ularni bitta 'turn' qilib hammaga yuboradi.
//    Buyruqlar tartibi: jamoa raqami bo'yicha o'sish (deterministik).
//  - Klient tik T ni faqat 'turn' T kelgandan keyin bajaradi.
//  - Har HASH_EVERY tikda klient 'hash' yuboradi; server farq topsa hammaga 'desync' yuboradi.
import type { Command, GameSetup, TeamCommand } from '../sim/types';

export const NET_PORT = 8787;
export const INPUT_DELAY = 2; // tik (50 ms * 2 = 100 ms; LAN uchun yetarli)
export const HASH_EVERY = 20; // tik

export interface NetGameOptions {
  fog: boolean;
  /** Borilgan joy ochiq qoladi (yo'q — klassik tuman). */
  fogKeep?: boolean;
}

export interface RoomInfo {
  id: number;
  name: string;
  hostName: string;
  players: number; // faol o'yinchilar
  inGame: boolean;
}

export interface LobbyPlayer {
  id: number; // server bergan ulanish id
  name: string;
  team: number; // 0..MAX_PLAYERS-1
}

/** Xost tanlagan sozlamalar. Odamlar 0..n-1 jamoalarni oladi, AI'lar keyingi jamoalarni. */
export interface LobbyConfig {
  mapIndex: number; // ui/maps.ts dagi MAPS indeksi
  startCredits: number;
  fog: boolean;
  /** Tuman rejimi: borilgan joy ochiq qoladi (yo'q — klassik). */
  fogKeep?: boolean;
  ai: Array<'easy' | 'normal' | 'hard' | 'brutal'>; // qo'shimcha AI raqiblar (odamlar + ai <= MAX_PLAYERS va xarita sig'imi)
  /** Jamoalar rejimi (aks holda har kim o'zi uchun). */
  teams?: boolean;
  /** Odamlar ittifoqi, indeks = lobby jamoasi (team). Berilmasa xaritaning standart taqsimoti (ui/maps.ts defaultAlly). */
  allies?: number[];
  /** AI ittifoqi, indeks = ai massividagi o'rni. Berilmasa xaritaning standart taqsimoti (uning jamoasi bo'yicha). */
  aiAllies?: number[];
}

// ------------------------------------------------------------------ klient -> server
export type ClientMsg =
  | { t: 'hello'; name: string; token?: string } // token: o'yinga qayta qo'shilish uchun ('start'/'rejoin' da berilgan)
  | { t: 'config'; config: LobbyConfig } // faqat xost
  | { t: 'start'; setup: GameSetup; opts: NetGameOptions } // faqat xost; setup.players jamoalari lobby bilan mos
  | { t: 'cmds'; tick: number; cmds: Command[] }
  | { t: 'hash'; tick: number; hash: number }
  | { t: 'create'; room: string } // yangi xona (nomi bo'sh bo'lsa server "<ism> xonasi" qo'yadi)
  | { t: 'join'; roomId: number }
  | { t: 'ping'; ts: number } // RTT o'lchash: server darhol 'pong' bilan qaytaradi
  | { t: 'leave' } // xonadan chiqish; o'yinda bo'lsa butunlay (qayta qo'shilib bo'lmaydi)
  | { t: 'chat'; text: string } // lobby va o'yin davomida; server ism/jamoa qo'shib hammaga (yuboruvchiga ham) tarqatadi
  | { t: 'aiChat'; team: number; text: string }; // faqat xost, o'yinda: AI general (LLM) gapi; server AI ismi bilan tarqatadi

// ------------------------------------------------------------------ server -> klient
export type ServerMsg =
  | { t: 'welcome'; id: number }
  | { t: 'rooms'; rooms: RoomInfo[] } // faqat xonasiz klientlarga
  | { t: 'lobby'; roomId: number; roomName: string; hostId: number; players: LobbyPlayer[]; config: LobbyConfig | null; inGame: boolean }
  | { t: 'start'; setup: GameSetup; opts: NetGameOptions; team: number; token: string }
  // O'yin davomida qayta qo'shilish: klient history bo'yicha 0..fromTick-1 tiklarni qayta o'ynaydi,
  // keyin fromTick..fromTick+INPUT_DELAY-1 uchun bo'sh 'cmds' yuboradi (Lockstep.begin(fromTick)) va odatdagidek davom etadi.
  | {
      t: 'rejoin';
      setup: GameSetup;
      opts: NetGameOptions;
      team: number;
      token: string;
      fromTick: number;
      history: TurnRecord[]; // faqat bo'sh bo'lmagan turn'lar, tick < fromTick, o'sish tartibida
    }
  | { t: 'pong'; ts: number }
  | { t: 'ping' } // server har PING_MS da yuboradi; klient jimlik bo'yicha uzilishni aniqlaydi
  | { t: 'turn'; tick: number; cmds: TeamCommand[] }
  | { t: 'left'; id: number; team: number } // o'yin davomida uzildi (server uning buyruqlarini bo'sh deb hisoblaydi)
  | { t: 'desync'; tick: number }
  | { t: 'chat'; id: number; team: number; name: string; text: string } // id 0 = server tizim xabari, AI_CHAT_ID = AI gapi
  | { t: 'error'; msg: string };

/** 'chat' xabaridagi id: AI raqib gapi (xost general orqali yuborgan). */
export const AI_CHAT_ID = -1;

// Oddiy so'z bo'lmagan ismlar: chatda "olov ochamiz" kabi gap tasodifan AI'ga murojaat bo'lib qolmasin.
const AI_NAMES = ['Sarbon', 'Burgut', 'Alpomish', 'Barchin', "Bo'ron", 'Lochin', 'Bahodir', "To'maris"];
/** AI raqibning ismi (chat, lobby, o'yin sozlamasi; klient va server bir xil). Chatda yonida "AI" belgisi turadi. */
export function aiDisplayName(team: number): string {
  return AI_NAMES[team] ?? `Robot ${team + 1}`;
}

/** Chat matni maksimal uzunligi (server kesadi). */
export const CHAT_MAX = 160;

export const MAX_PLAYERS = 8;
export const MAX_ROOMS = 16;
export const ROOM_NAME_MAX = 32;

export interface TurnRecord {
  tick: number;
  cmds: TeamCommand[];
}

/** Server ilova darajasidagi ping oralig'i (ms). */
export const PING_MS = 3000;
/** Klient shuncha vaqt serverdan hech narsa olmasa, ulanishni uzilgan deb hisoblaydi (ms). */
export const SILENCE_TIMEOUT_MS = 10000;
/** Hamma o'yinchi kutilmaganda uzilsa ham o'yin serverda shuncha saqlanadi (ms). */
export const REJOIN_GRACE_MS = 180000;
