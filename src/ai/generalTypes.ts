// AI "general" (LLM) va relay server o'rtasidagi HTTP shartnoma. Faqat turlar va chegaralar — DOM/Node'siz.
import type { AiFocus, AiLevel, AiPlan, AiStance } from '../sim/types';

/** General ko'radigan o'yin holati (bitta AI jamoasi nuqtai nazaridan, qisqa). */
export interface GeneralState {
  minute: number;
  me: {
    team: number;
    name: string;
    level: AiLevel;
    style: string;
    credits: number;
    income: number;
    armyValue: number;
    /** Birlik turi -> soni (eng ko'p 10 tasi). */
    army: Record<string, number>;
    /** Bino turi -> soni. */
    buildings: Record<string, number>;
    hqHpPct: number;
    underAttack: boolean;
    plan: AiPlan | null;
  };
  others: GeneralOther[];
  /** Oxirgi voqealar (qisqa matn, masalan "6 ta birlik yo'qotildi"). */
  events: string[];
  /** Oxirgi chat qatorlari ("ism: matn") — `say` takrorlanmasin. */
  chat: string[];
}

export interface GeneralOther {
  team: number;
  name: string;
  human: boolean;
  ally: boolean;
  armyValue: number;
  airValue: number;
  buildings: number;
  income: number;
  hqHpPct: number;
  /** Shtablar orasidagi masofa (tile); noma'lum bo'lsa -1. */
  dist: number;
  /** Uning qurolli birliklari hozir mening bazamda. */
  atMyBase: boolean;
  /** Ittifoqchi AI'ning joriy rejasi (kelishib hujum qilish uchun); boshqalar uchun null. */
  plan: AiPlan | null;
}

export interface PlanReply {
  stance: AiStance;
  focus: AiFocus;
  target: number;
  /** Ixtiyoriy chat gapi (bo'sh — jim). */
  say: string;
}

export interface ChatAi {
  team: number;
  name: string;
  style: string;
  level: AiLevel;
  armyValue: number;
  /** Yozgan odamga dushmanmi. */
  enemy: boolean;
}

/** direct — xabar `to` dagi AI(lar)ga ismi bilan yozilgan; all — hech kimga atalmagan (hammaga). */
export type ChatMode = 'direct' | 'all';

export interface ChatRequest {
  minute: number;
  from: string;
  fromTeam: number;
  text: string;
  history: Array<{ name: string; text: string }>;
  ais: ChatAi[];
  mode: ChatMode;
  /** direct rejimida murojaat qilingan AI jamoalari. */
  to: number[];
  /** Odamning armiya qiymati (kim yutayotganini taxmin qilish uchun). */
  fromArmyValue: number;
}

export interface ChatReplyLine {
  team: number;
  text: string;
}

export interface ChatReply {
  /** Bir yoki bir nechta AI javobi (har biri o'z nomidan). */
  replies: ChatReplyLine[];
}

/** 'all' rejimida eng ko'p shuncha AI javob beradi; 'direct' da — har murojaat qilingan AI bittadan (shu chegara bilan). */
export const CHAT_REPLIES_MAX = 2;

export const GENERAL_TEXT_MAX = 160;
export const GENERAL_NAME_MAX = 24;
export const GENERAL_HISTORY_MAX = 8;
