// AI "general" (gibrid): LLM (Gemini, relay server orqali) har ~30 s da har bir AI uchun strategiya tanlaydi
// (hujum/mudofaa/kengayish, qo'shin yo'nalishi, nishon raqib) va chatda odamlarga ismi bilan javob yozadi.
// Birliklarni boshqarish va qurilish odatdagi deterministik AiController'da qoladi.
//
// Determinizm: LLM javobi sim'ga faqat 'aiPlan' buyrug'i bo'lib kiradi (lockstep oqimi orqali) — hamma klientda bir xil.
// Tarmoq o'yinida LLM'ni faqat xost chaqiradi. Server/kalit bo'lmasa yoki xato bo'lsa — hech narsa qilmaydi (oddiy AI).
import { DEFS } from '../sim/defs';
import type { AiLevel, Command, SimEvent } from '../sim/types';
import type { World } from '../sim/world';
import { TICKS_PER_SECOND } from '../sim/world';
import { aiDisplayName } from '../net/protocol';
import { serverUrl } from '../net/client';
import type { Addressing } from './address';
import {
  GENERAL_HISTORY_MAX,
  type ChatReply,
  type ChatRequest,
  type GeneralOther,
  type GeneralState,
  type PlanReply,
} from './generalTypes';

const S = TICKS_PER_SECOND;
/** Har daraja uchun reja oralig'i (sim tik). easy — general yo'q (oson qolsin), faqat chat. */
const PLAN_EVERY: Record<AiLevel, number> = { easy: 0, normal: 45 * S, hard: 30 * S, brutal: 25 * S };
const FIRST_PLAN = 20 * S;
/** Bitta AI general orqali chatga yozishi orasida kamida. */
const SAY_GAP_MS = 60_000;
const STATUS_TIMEOUT_MS = 12_000;
const REQ_TIMEOUT_MS = 25_000;
/** Server uxlab yotgan bo'lsa (Render free) — qayta tekshirish. */
const RECHECK_MS = 90_000;
/** Ketma-ket shuncha xato — biroz dam. */
const FAIL_PAUSE_AFTER = 3;
const FAIL_PAUSE_MS = 120_000;
/** Hech kimga atalmagan xabarlarga javoblar orasida kamida. */
const ALL_REPLY_GAP_MS = 6_000;
/** Bir nechta AI javobi orasidagi pauza (ikkinchisi birinchisidan keyin). */
const REPLY_STAGGER_MS = 1_200;

/** Odam shu matnni yozishiga taxminiy vaqt: o'ylash + ~25 belgi/s, 1.5..4.5 s; biroz tasodif. */
function typingMs(text: string): number {
  const base = 700 + text.length * 40 + Math.random() * 700;
  return Math.min(4500, Math.max(1500, base));
}

export interface GeneralHooks {
  /** Sim'ga buyruq (lokal navbat yoki lockstep). */
  submit(cmd: Command): void;
  /** AI gapini chatga chiqarish (tarmoqda — server orqali hammaga). */
  say(team: number, text: string): void;
  /** Odam o'yinchining ismi. */
  nameOf(team: number): string;
}

/** Relay manzilidan HTTP bazasi: ws://h:p -> http://h:p, wss://h -> https://h. */
export function generalBase(addr: string): string | null {
  try {
    const u = new URL(serverUrl(addr));
    u.protocol = u.protocol === 'wss:' ? 'https:' : 'http:';
    return u.origin;
  } catch {
    return null;
  }
}

async function fetchJson<T>(url: string, init: RequestInit, timeoutMs: number): Promise<T> {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as T;
}

interface TeamLog {
  lostUnits: number;
  lostBuildings: number;
}

export class AiGeneral {
  /** Server LLM general'ni qo'llaydimi (status tekshiruvidan keyin). */
  enabled = false;
  private disposed = false;
  private nextCheckAt = 0;
  private checking = false;
  private fails = 0;
  private pausedUntil = 0;
  private readonly nextPlan = new Map<number, number>();
  private readonly busy = new Set<number>();
  private readonly lastSay = new Map<number, number>();
  private readonly logs = new Map<number, TeamLog>();
  private readonly history: Array<{ name: string; text: string }> = [];
  private chatBusy = false;
  private readonly said: string[] = [];
  private lastAllReply = 0;
  private chatPending: { req: ChatRequest; fallback?: () => void } | null = null;

  constructor(
    private readonly base: string | null,
    private readonly hooks: GeneralHooks,
  ) {
    if (base) void this.check();
  }

  /** Yangi o'yin/menyu: kechikib kelgan javoblar e'tiborsiz qoldiriladi. */
  dispose(): void {
    this.disposed = true;
  }

  private async check(): Promise<void> {
    if (!this.base || this.checking || this.disposed) return;
    this.checking = true;
    try {
      const r = await fetchJson<{ enabled?: boolean }>(`${this.base}/ai/status`, { method: 'GET' }, STATUS_TIMEOUT_MS);
      this.enabled = r.enabled === true;
    } catch {
      this.enabled = false;
    } finally {
      this.checking = false;
      this.nextCheckAt = Date.now() + RECHECK_MS;
    }
  }

  private usable(): boolean {
    if (this.disposed || !this.base) return false;
    if (!this.enabled) {
      if (Date.now() >= this.nextCheckAt) void this.check();
      return false;
    }
    return Date.now() >= this.pausedUntil;
  }

  private failed(): void {
    if (++this.fails >= FAIL_PAUSE_AFTER) {
      this.fails = 0;
      this.pausedUntil = Date.now() + FAIL_PAUSE_MS;
      // kalitlar tugagan bo'lishi mumkin — keyinroq status qayta so'raladi
      this.enabled = false;
      this.nextCheckAt = this.pausedUntil;
    }
  }

  /** Har sim tikidan keyin. active — shu klient LLM'ni chaqiradi (bir kishilik yoki xost). */
  tick(w: World, events: readonly SimEvent[], active: boolean): void {
    for (const ev of events) {
      if (ev.type !== 'death') continue;
      const p = w.players.find((q) => q.team === ev.team && q.ai);
      if (!p) continue;
      const l = this.log(ev.team);
      if (ev.building) l.lostBuildings++;
      else l.lostUnits++;
    }
    if (!active || w.winner >= 0 || w.tick % 10 !== 0 || !this.usable()) return;
    for (const p of w.players) {
      if (!p.ai || !p.alive) continue;
      const every = PLAN_EVERY[p.ai];
      if (!every || this.busy.has(p.team)) continue;
      let next = this.nextPlan.get(p.team);
      if (next === undefined) this.nextPlan.set(p.team, (next = FIRST_PLAN + p.team * 3 * S));
      if (w.tick < next) continue;
      this.nextPlan.set(p.team, w.tick + every);
      void this.plan(w, p.team);
    }
  }

  private log(team: number): TeamLog {
    let l = this.logs.get(team);
    if (!l) this.logs.set(team, (l = { lostUnits: 0, lostBuildings: 0 }));
    return l;
  }

  private async plan(w: World, team: number): Promise<void> {
    this.busy.add(team);
    try {
      const st = summarize(w, team, this.hooks.nameOf, this.log(team));
      st.chat = this.history.slice(-6).map((h) => `${h.name}: ${h.text}`);
      this.logs.delete(team);
      const r = await fetchJson<PlanReply>(
        `${this.base}/ai/plan`,
        { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(st) },
        REQ_TIMEOUT_MS,
      );
      if (this.disposed) return;
      this.fails = 0;
      this.hooks.submit({ type: 'aiPlan', ai: team, stance: r.stance, focus: r.focus, target: typeof r.target === 'number' ? r.target : -1 });
      const say = typeof r.say === 'string' ? r.say.trim() : '';
      if (say && !this.recentlySaid(say) && Date.now() - (this.lastSay.get(team) ?? 0) >= SAY_GAP_MS) {
        this.lastSay.set(team, Date.now());
        this.speak(team, say);
      }
    } catch {
      if (!this.disposed) this.failed();
    } finally {
      this.busy.delete(team);
    }
  }

  /** Shu gap (yoki deyarli shunisi) yaqinda chatda bo'lganmi — ikki AI bir xil gapirmasin. */
  private recentlySaid(text: string): boolean {
    const k = squash(text);
    return this.said.includes(k) || this.history.some((h) => squash(h.text) === k);
  }

  /** AI gapini chiqarish (tarmoqda server qaytarguncha ham takror tekshiruvi ishlashi uchun darhol yodda tutiladi). */
  private speak(team: number, text: string): void {
    if (this.disposed || this.recentlySaid(text)) return;
    this.said.push(squash(text));
    if (this.said.length > 12) this.said.shift();
    this.hooks.say(team, text);
  }

  /** Chatdagi har qanday qatorni tarixga yozish (kontekst uchun). */
  note(name: string, text: string): void {
    this.history.push({ name, text });
    if (this.history.length > GENERAL_HISTORY_MAX) this.history.shift();
  }

  /**
   * Odam yozdi (kimga atalgani `addr` da; 'private' — AI'lar aralashmaydi, bu yerga kelmaydi).
   * true — LLM javobi so'raldi (xato bo'lsa fallback chaqiriladi); false — general ishlamayapti.
   */
  onHumanChat(w: World, fromTeam: number, fromName: string, text: string, active: boolean, addr: Addressing, fallback?: () => void): boolean {
    const hist = this.history.slice();
    this.note(fromName, text);
    if (!active || !this.usable() || addr.mode === 'private') return false;
    const ais = w.players.filter((p) => p.ai && p.alive);
    if (!ais.length) return false;
    const to = addr.mode === 'direct' ? addr.ais.filter((t) => ais.some((p) => p.team === t)) : [];
    if (addr.mode === 'direct' && to.length === 0) return false;
    // hammaga atalgan xabarlarga juda tez-tez javob bermaymiz (tarmoqda odamlar o'zaro gaplashayotgan bo'lishi mumkin)
    const multiHuman = w.players.filter((p) => !p.ai).length > 1;
    if (multiHuman && addr.mode === 'all') {
      if (Date.now() - this.lastAllReply < ALL_REPLY_GAP_MS) return true;
      this.lastAllReply = Date.now();
    }
    const req: ChatRequest = {
      minute: Math.floor(w.tick / (60 * S)),
      from: fromName,
      fromTeam,
      text,
      history: hist,
      mode: to.length ? 'direct' : 'all',
      to,
      fromArmyValue: armyValue(w, fromTeam),
      ais: ais.map((p) => ({
        team: p.team,
        name: aiDisplayName(p.team),
        style: w.aiStyleOf(p.team),
        level: p.ai!,
        armyValue: armyValue(w, p.team),
        enemy: w.isEnemy(p.team, fromTeam),
      })),
    };
    if (this.chatBusy) {
      this.chatPending = { req, fallback }; // eng oxirgisi
      return true;
    }
    void this.chat(req, fallback);
    return true;
  }

  private async chat(req: ChatRequest, fallback?: () => void): Promise<void> {
    this.chatBusy = true;
    const t0 = Date.now();
    try {
      const r = await fetchJson<ChatReply>(
        `${this.base}/ai/chat`,
        { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(req) },
        REQ_TIMEOUT_MS,
      );
      if (this.disposed) return;
      this.fails = 0;
      const lines = Array.isArray(r.replies) ? r.replies : [];
      // odamday: javob "yozilishiga" vaqt ketadi (so'rov kutilgan vaqt ham hisobga olinadi), keyingi AI undan keyin yozadi
      let at = 0;
      for (const l of lines.slice(0, 3)) {
        if (typeof l?.text !== 'string' || !l.text.trim() || typeof l.team !== 'number') continue;
        const team = l.team;
        const text = l.text.trim();
        at = Math.max(at + REPLY_STAGGER_MS, typingMs(text) - (Date.now() - t0));
        const delay = Math.max(0, at);
        if (delay === 0) this.speak(team, text);
        else setTimeout(() => this.speak(team, text), delay);
      }
      if (!lines.length) fallback?.();
    } catch {
      if (this.disposed) return;
      this.failed();
      fallback?.();
    } finally {
      this.chatBusy = false;
      const next = this.chatPending;
      this.chatPending = null;
      if (next && !this.disposed) void this.chat(next.req, next.fallback);
    }
  }
}

// ---------------------------------------------------------------- holat xulosasi

/** Taqqoslash uchun: kichik harf, faqat harf/raqam. */
function squash(s: string): string {
  return s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
}

function armyValue(w: World, team: number): number {
  let v = 0;
  for (const e of w.entities) {
    if (e.team !== team || e.hp <= 0) continue;
    const d = DEFS[e.defId];
    if (d && d.category === 'unit' && d.weapon) v += d.cost;
  }
  return v;
}

function familyId(defId: string): string {
  return defId.replace(/_t[23]$/, '');
}

export function summarize(w: World, team: number, nameOf: (team: number) => string, log: TeamLog): GeneralState {
  const me = w.players.find((p) => p.team === team)!;
  const army: Record<string, number> = {};
  const buildings: Record<string, number> = {};
  const other = new Map<number, GeneralOther>();
  let myArmy = 0;
  let hqHp = 0;
  let hq: { x: number; y: number } | null = null;
  const otherHq = new Map<number, { x: number; y: number }>();
  for (const p of w.players) {
    if (p.team === team || !p.alive) continue;
    other.set(p.team, {
      team: p.team,
      name: p.ai ? aiDisplayName(p.team) : nameOf(p.team),
      human: !p.ai,
      ally: !w.isEnemy(team, p.team),
      armyValue: 0,
      airValue: 0,
      buildings: 0,
      income: w.incomeOf(p.team),
      hqHpPct: 0,
      dist: -1,
      atMyBase: false,
      plan: p.ai && !w.isEnemy(team, p.team) ? w.aiPlanOf(p.team) : null,
    });
  }
  for (const e of w.entities) {
    if (e.hp <= 0) continue;
    const d = DEFS[e.defId];
    if (!d) continue;
    if (e.team === team) {
      if (d.category === 'building') {
        const f = familyId(e.defId);
        buildings[f] = (buildings[f] ?? 0) + 1;
        if (d.isCommander) {
          hqHp = Math.round((e.hp * 100) / d.hp);
          hq = { x: e.x, y: e.y };
        }
      } else if (d.weapon) {
        army[e.defId] = (army[e.defId] ?? 0) + 1;
        myArmy += d.cost;
      }
      continue;
    }
    const o = other.get(e.team);
    if (!o) continue;
    if (d.category === 'building') {
      o.buildings++;
      if (d.isCommander) {
        o.hqHpPct = Math.round((e.hp * 100) / d.hp);
        otherHq.set(e.team, { x: e.x, y: e.y });
      }
    } else if (d.weapon) {
      o.armyValue += d.cost;
      if (d.move === 'air') o.airValue += d.cost;
    }
  }
  // bazaga hujum: HQ'dan 15 tile ichida qurolli dushman
  let underAttack = false;
  if (hq) {
    const R = 15 * 1000;
    for (const e of w.entities) {
      if (e.hp <= 0 || e.team === team || !w.isEnemy(team, e.team)) continue;
      const d = DEFS[e.defId];
      if (!d || d.category !== 'unit' || !d.weapon) continue;
      const dx = e.x - hq.x;
      const dy = e.y - hq.y;
      if (dx * dx + dy * dy < R * R) {
        underAttack = true;
        const o = other.get(e.team);
        if (o) o.atMyBase = true;
      }
    }
    for (const [t, p] of otherHq) {
      const o = other.get(t)!;
      o.dist = Math.round(Math.sqrt((p.x - hq.x) ** 2 + (p.y - hq.y) ** 2) / 1000);
    }
  }
  const topArmy = Object.fromEntries(Object.entries(army).sort((a, b) => b[1] - a[1]).slice(0, 10));
  const events: string[] = [];
  if (log.lostUnits) events.push(`oxirgi rejadan beri ${log.lostUnits} ta birlik yo'qotildi`);
  if (log.lostBuildings) events.push(`oxirgi rejadan beri ${log.lostBuildings} ta bino yo'qotildi`);
  return {
    minute: Math.floor(w.tick / (60 * S)),
    me: {
      team,
      name: aiDisplayName(team),
      level: me.ai ?? 'normal',
      style: w.aiStyleOf(team),
      credits: me.credits,
      income: w.incomeOf(team),
      armyValue: myArmy,
      army: topArmy,
      buildings,
      hqHpPct: hqHp,
      underAttack,
      plan: w.aiPlanOf(team),
    },
    others: [...other.values()],
    events,
    chat: [],
  };
}
