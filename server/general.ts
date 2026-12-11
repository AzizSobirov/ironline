// AI general HTTP yo'llari: /ai/status, /ai/plan, /ai/chat. Klient yuborgan holat tozalanadi (uzunlik/son chegaralari),
// prompt faqat serverda yasaladi — proksi umumiy "bepul LLM" sifatida ishlatilmasin.
import type http from 'node:http';
import { AI_FOCUSES, AI_STANCES, type AiFocus, type AiStance } from '../src/sim/types';
import {
  CHAT_REPLIES_MAX,
  GENERAL_HISTORY_MAX,
  GENERAL_NAME_MAX,
  GENERAL_TEXT_MAX,
  type ChatReply,
  type ChatReplyLine,
  type PlanReply,
} from '../src/ai/generalTypes';
import { Gemini, GeminiError, KeyPool, keysFromEnv, type FetchLike } from './gemini';

const MAX_BODY = 16 * 1024;
const LEVELS = ['easy', 'normal', 'hard', 'brutal'];

// ---------------------------------------------------------------- tozalash

const str = (v: unknown, max: number): string =>
  (typeof v === 'string' ? v : '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .trim()
    .slice(0, max);
const int = (v: unknown, lo: number, hi: number): number => {
  const n = typeof v === 'number' && Number.isFinite(v) ? Math.trunc(v) : 0;
  return Math.max(lo, Math.min(hi, n));
};
const bool = (v: unknown): boolean => v === true;
function counts(v: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (!v || typeof v !== 'object') return out;
  let n = 0;
  for (const [k, c] of Object.entries(v as Record<string, unknown>)) {
    if (n++ >= 16) break;
    const key = str(k, 24).replace(/[^a-z0-9_]/gi, '');
    if (key) out[key] = int(c, 0, 999);
  }
  return out;
}

function cleanPlan(v: unknown): { stance: AiStance; focus: AiFocus; target: number } | null {
  if (!v || typeof v !== 'object') return null;
  const p = v as Record<string, unknown>;
  if (!AI_STANCES.includes(p.stance as AiStance) || !AI_FOCUSES.includes(p.focus as AiFocus)) return null;
  return { stance: p.stance as AiStance, focus: p.focus as AiFocus, target: int(p.target, -1, 7) };
}

export function cleanState(raw: unknown) {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, any>;
  const me = (r.me && typeof r.me === 'object' ? r.me : {}) as Record<string, any>;
  const others = Array.isArray(r.others) ? r.others.slice(0, 8) : [];
  return {
    minute: int(r.minute, 0, 999),
    me: {
      team: int(me.team, 0, 7),
      name: str(me.name, GENERAL_NAME_MAX),
      level: LEVELS.includes(me.level) ? me.level : 'normal',
      style: str(me.style, 16),
      credits: int(me.credits, 0, 1e7),
      income: int(me.income, 0, 1e5),
      armyValue: int(me.armyValue, 0, 1e7),
      army: counts(me.army),
      buildings: counts(me.buildings),
      hqHpPct: int(me.hqHpPct, 0, 100),
      underAttack: bool(me.underAttack),
    },
    others: others.map((o: Record<string, any>) => ({
      team: int(o?.team, 0, 7),
      name: str(o?.name, GENERAL_NAME_MAX),
      // dushman odammi yoki AI — nishon tanlashga ta'sir qilmasin (hammasi odamga yopirilmasin);
      // ittifoqchi odamni esa qo'llab-quvvatlash uchun bilish kerak
      ...(bool(o?.ally) ? { human: bool(o?.human) } : {}),
      ally: bool(o?.ally),
      dist: int(o?.dist, -1, 9999),
      atMyBase: bool(o?.atMyBase),
      armyValue: int(o?.armyValue, 0, 1e7),
      airValue: int(o?.airValue, 0, 1e7),
      buildings: int(o?.buildings, 0, 999),
      income: int(o?.income, 0, 1e5),
      hqHpPct: int(o?.hqHpPct, 0, 100),
      plan: cleanPlan(o?.plan),
    })),
    events: (Array.isArray(r.events) ? r.events : []).slice(0, 6).map((e: unknown) => str(e, 80)).filter(Boolean),
    chat: (Array.isArray(r.chat) ? r.chat : []).slice(-6).map((e: unknown) => str(e, GENERAL_TEXT_MAX + GENERAL_NAME_MAX + 2)).filter(Boolean),
  };
}

export function cleanChat(raw: unknown) {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, any>;
  const out = {
    minute: int(r.minute, 0, 999),
    from: str(r.from, GENERAL_NAME_MAX) || "O'yinchi",
    fromTeam: int(r.fromTeam, -1, 7),
    text: str(r.text, GENERAL_TEXT_MAX),
    fromArmyValue: int(r.fromArmyValue, 0, 1e7),
    history: (Array.isArray(r.history) ? r.history : []).slice(-GENERAL_HISTORY_MAX).map((h: Record<string, unknown>) => ({
      name: str(h?.name, GENERAL_NAME_MAX),
      text: str(h?.text, GENERAL_TEXT_MAX),
    })),
    ais: (Array.isArray(r.ais) ? r.ais : []).slice(0, 8).map((a: Record<string, any>) => ({
      team: int(a?.team, 0, 7),
      name: str(a?.name, GENERAL_NAME_MAX),
      style: str(a?.style, 16),
      level: LEVELS.includes(a?.level) ? a.level : 'normal',
      armyValue: int(a?.armyValue, 0, 1e7),
      enemy: bool(a?.enemy),
    })),
    mode: (r.mode === 'direct' ? 'direct' : 'all') as 'direct' | 'all',
    to: [] as number[],
  };
  out.to = (Array.isArray(r.to) ? r.to : []).map((t: unknown) => int(t, -1, 7)).filter((t: number) => out.ais.some((a) => a.team === t));
  if (out.mode === 'direct' && out.to.length === 0) out.mode = 'all';
  return out;
}

// ---------------------------------------------------------------- promptlar

const GAME =
  "O'yin: real vaqtli strategiya (RTS). Birliklar: light_tank, heavy_tank, flame_tank, hover, artillery, missile_tank, laser_tank, " +
  'pd_tank (raketalarni urib tushiradi), mammoth, titan; havo: gunship, heavy_gunship, bomber, interceptor; aa_truck (zenit). ' +
  "Binolar: hq (shtab — yo'qolsa mag'lubiyat), extractor (daromad), factory_land, factory_air, turret, aa_turret, lab, mint, nuke_silo. " +
  "Qiymatlar kreditda. 1 daqiqa — o'yin vaqti.";

/** Chatda "odamday" yozish uslubi (chat va rejadagi `say` uchun umumiy). */
const VOICE =
  "YOZISH USLUBI — o'yin chatidagi tirik o'yinchiday yozing, rasmiy matn emas:\n" +
  "- juda qisqa: ko'pincha 3-10 so'z, ba'zan bir-ikki so'z ('xa xa', 'kutib tur', 'gg'). Uzun gap kamdan-kam.\n" +
  "- jonli so'zlashuv: 'sen' deb murojaat, 'xa', 'nima gap', 'bo'pti', 'qara', 'zo'r', 'bro', 'endi ko'rasan', ')))' yoki 'xd'. " +
  "Ko'pincha kichik harf bilan, oxirida nuqta qo'ymasdan; ba'zan tinish belgisiz.\n" +
  "- rasmiy va kitobiy so'zlar YO'Q: 'xush kelibsiz', 'afzal ko'raman', 'salohiyat', 'rejalashtiryapman', 'sabrsizlik bilan kutyapti', " +
  "'mustahkamlaymiz' kabi gaplarni ishlatmang. Har gapda tank/strategiya haqida gapirish shart emas.\n" +
  "- emoji kam (har 4-5 xabarda bitta, faqat 😄 😏 🙂 kabi oddiylari). Undov belgisini ko'p qo'ymang.\n" +
  "- bir xil qolipni takrorlamang (har javob ism bilan boshlanmasin); history'dagi o'z gaplaringizni qaytarmang.\n" +
  "- har AI o'z ovozida: rush — shoshqaloq, qizg'in, juda qisqa; armor — og'ir, kam gapiradi, o'ziga ishongan; " +
  "air — tez, o'ynoqi; artillery — sovuqqon, masofadan masxara; tech — aqlli kinoya, biroz mag'rur; " +
  "turtle — xotirjam, sabrli, 'shoshma'; raider — ayyor, hazilkash; balanced — oddiy, do'stona.\n" +
  "Namunalar (aynan ko'chirmang, faqat ohang uchun): 'xa ko'ramiz kim yutarkan', 'Aziz sen hali bazangni qurib ol avval)))', " +
  "'shoshma, hammasi oldinda', 'bu safar omading kelmadi bro', 'qara-yu chap tomoningga', 'gg wp, revansh?', 'xd yaxshi urinish', " +
  "'Burgut, navbat senga ham keladi 😏'.\n";

const PLAN_SYSTEM =
  `Siz RTS o'yinidagi AI raqibning bosh generalisiz. ${GAME}\n` +
  "Har ~30 soniyada vaziyatni ko'rib, strategiya tanlaysiz; birliklarni boshqarish va qurilishni boshqa tizim bajaradi.\n" +
  "stance: attack — hozir hujum (armiya yetarli yoki raqib zaif bo'lsa), defend — bazani himoya (hujum ostida yoki armiya kuchsiz), " +
  "expand — iqtisodni kengaytirish (erta o'yin, daromad past), auto — tizim o'zi hal qilsin.\n" +
  "focus: land/armor/air/artillery/auto — qaysi qo'shin turini ko'proq chiqarish. Raqibda havo kam bo'lsa air kuchli; " +
  "raqibda turret ko'p bo'lsa artillery; raqibda yengil birlik ko'p bo'lsa armor.\n" +
  "target: hujum qilinadigan dushman jamoa raqami (others ichidagi ally=false bo'lganlardan), yoki -1. " +
  "Ittifoqchiga (ally=true) hech qachon. ally=false bo'lgan HAMMA — dushman, boshqa AI'lar ham; har kim o'zi uchun o'yinda " +
  "odam o'yinchini alohida nishon qilmang (dushman odammi-AI'mi sizga ko'rsatilmaydi va ahamiyati yo'q). Nishonni shunday tanlang: " +
  "1) atMyBase=true — bazangizga bostirib kirgan bo'lsa, avval o'shani qaytaring/javob bering; 2) aks holda yaqinroq (dist kichik) va zaifroq " +
  "(armyValue past, hqHpPct past) raqib; 3) bitta raqib boshqalardan ancha kuchli bo'lib ketsa (income/armyValue ikki baravar) — uni to'xtatish. " +
  "Uzoqdagi kuchli raqibga yaqindagi zaifni qoldirib bormang.\n" +
  "Jamoaviy o'yin: ally=true AI'larning `plan` i — ularning joriy rejasi. Ittifoqchilar bilan kelishib harakat qiling: " +
  "ittifoqchi kimgadir hujum qilayotgan bo'lsa (stance=attack, target), imkon bo'lsa o'sha raqibga birga uring (ikki tomondan bosim); " +
  "ittifoqchi mudofaada (defend) va siz kuchli bo'lsangiz, uni bosayotgan raqibga hujum qilib yordam bering; " +
  "qo'shin turlarini ham bir-birini to'ldiradigan qiling (masalan biri air bo'lsa, ikkinchisi armor). Odam ittifoqchingizni ham qo'llab-quvvatlang.\n" +
  "say: ixtiyoriy chat gapi, o'zbek tilida (lotin), juda qisqa hazil/masxara — faqat ba'zan (ko'pincha bo'sh qator). " +
  "`chat` — oxirgi chat qatorlari: ulardagi gaplarni (boshqa AI'larnikini ham) takrorlamang, kerak bo'lsa suhbatga mos gapiring.\n" +
  VOICE +
  "Tanlagan rejangizni (hujum/mudofaa/iqtisod/qo'shin turi/nishon) say ichida OSHKOR QILMANG — bu dushmanga ma'lumot beradi; faqat masxara yoki hazil. " +
  "Odam o'yinchiga murojaat qilsangiz, uning ismini ishlating; birlik nomlarini kod ko'rinishida emas, oddiy so'z bilan. Haqoratsiz, do'stona trash-talk.";

const PLAN_SCHEMA = {
  type: 'OBJECT',
  properties: {
    stance: { type: 'STRING', enum: [...AI_STANCES] },
    focus: { type: 'STRING', enum: [...AI_FOCUSES] },
    target: { type: 'INTEGER' },
    say: { type: 'STRING' },
  },
  required: ['stance', 'focus', 'target', 'say'],
};

const CHAT_SYSTEM =
  `Siz RTS o'yinidagi bir nechta AI o'yinchining "ovozi"siz va o'yin chatida odamga javob yozasiz. ${GAME}\n` +
  "Har bir AI — alohida shaxs: o'z ismi (ais[].name), o'z xarakteri (style) va o'z ahvoli (armyValue). " +
  "Har AI faqat o'z nomidan, o'z ovozida gapiradi; boshqa AI'larni ismi bilan tilga olishi, ular bilan hazillashishi mumkin.\n" +
  "Murojaat (mode): direct — odam `to` dagi AI(lar)ga ismi bilan yozdi: AYNAN o'shalar javob beradi (har biri bittadan), boshqalar jim. " +
  "all — xabar hech kimga atalmagan, hammaga: odatda 1 ta AI javob bersin (gap qizisa yoki savol hammaga bo'lsa — 2 ta).\n" +
  "enemy=false — yozgan odamning ittifoqchisi (jamoadosh): do'stona, 'birga uramiz' ruhida; enemy=true — raqib: hazilkash trash-talk.\n" +
  "history — oxirgi chat qatorlari (kim nima dedi); suhbatni davom ettiring, savolga javob bering.\n" +
  VOICE +
  "Qoidalar: odam qaysi tilda yozsa, o'sha tilda (odatda o'zbekcha lotin); yozgan odamning ismini (from) javobda tabiiy joyda ishlating " +
  "(boshida, o'rtasida yoki oxirida — har xil); o'z ismingizni matn boshiga yozmang (chat uni o'zi ko'rsatadi); " +
  "birlik/bino nomlarini kod ko'rinishida (light_tank) emas, o'yinchilar tilida ayting (yengil tank, og'ir tank, shtab, samolyot); " +
  "haqorat, so'kinish, siyosat va 18+ yo'q. Strategik sirlaringizni oshkor qilmang. Agar 'botmisan/AI'misan' deb so'rasa — " +
  "hazil bilan tan oling (o'zini odam deb aldamang), lekin model/kompaniya haqida gapirmang.";

const CHAT_SCHEMA = {
  type: 'OBJECT',
  properties: {
    replies: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: { team: { type: 'INTEGER' }, text: { type: 'STRING' } },
        required: ['team', 'text'],
      },
    },
  },
  required: ['replies'],
};

// ---------------------------------------------------------------- javoblarni tekshirish

export function checkPlan(raw: unknown, state: ReturnType<typeof cleanState>): PlanReply {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const stance = AI_STANCES.includes(r.stance as AiStance) ? (r.stance as AiStance) : 'auto';
  const focus = AI_FOCUSES.includes(r.focus as AiFocus) ? (r.focus as AiFocus) : 'auto';
  const enemies = state.others.filter((o) => !o.ally).map((o) => o.team);
  const t = typeof r.target === 'number' ? Math.trunc(r.target) : -1;
  return { stance, focus, target: enemies.includes(t) ? fairTarget(t, state) : -1, say: str(r.say, 120) };
}

/**
 * Model ko'pincha ismdan odamni sezib, hamma AI odamga yopiriladi. Uzoqdagi nishonni faqat asos bo'lsa qoldiramiz:
 * bazamga kirgan, boshqalardan ancha kuchli, ittifoqchi ham o'shani uryapti yoki yaqinlardan biri. Aks holda -1 —
 * skript AI eng yaqin raqibni o'zi tanlaydi.
 */
function fairTarget(t: number, state: ReturnType<typeof cleanState>): number {
  const enemies = state.others.filter((o) => !o.ally);
  const tgt = enemies.find((o) => o.team === t);
  if (!tgt || tgt.atMyBase || tgt.dist < 0) return t;
  if (state.others.some((o) => o.ally && o.plan?.target === t)) return t;
  const power = (o: (typeof enemies)[number]) => o.armyValue + o.income * 60;
  const rest = enemies.filter((o) => o !== tgt);
  if (rest.length === 0 || power(tgt) * 10 >= Math.max(...rest.map(power)) * 16) return t;
  const near = Math.min(...enemies.filter((o) => o.dist >= 0).map((o) => o.dist));
  return tgt.dist * 10 <= near * 14 ? t : -1;
}

export function checkChat(raw: unknown, req: ReturnType<typeof cleanChat>): ChatReply | null {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  if (req.ais.length === 0) return null;
  const allowed = req.mode === 'direct' ? req.to : req.ais.map((a) => a.team);
  const max = req.mode === 'direct' ? Math.min(CHAT_REPLIES_MAX, req.to.length) : CHAT_REPLIES_MAX;
  const nameOf = new Map(req.ais.map((a) => [a.team, a.name]));
  const replies: ChatReplyLine[] = [];
  const list = Array.isArray(r.replies) ? r.replies : r.text !== undefined ? [r] : [];
  for (const it of list) {
    if (replies.length >= max) break;
    const o = (it && typeof it === 'object' ? it : {}) as Record<string, unknown>;
    let text = str(o.text, GENERAL_TEXT_MAX);
    const team = typeof o.team === 'number' ? Math.trunc(o.team) : -1;
    if (!text || !allowed.includes(team) || replies.some((x) => x.team === team)) continue;
    // model ba'zan "Burgut: ..." deb boshlaydi — chat ismni o'zi ko'rsatadi
    const own = nameOf.get(team);
    if (own && normLower(text).startsWith(normLower(own) + ':')) text = text.slice(own.length + 1).trim();
    // yozgan odamning ismi albatta bo'lsin
    if (req.from && !normLower(text).includes(normLower(req.from))) text = `${req.from}, ${text}`.slice(0, GENERAL_TEXT_MAX);
    if (text) replies.push({ team, text });
  }
  return replies.length ? { replies } : null;
}

const normLower = (s: string): string => s.toLowerCase().replace(/[‘’ʻʼ`´]/g, "'");

// ---------------------------------------------------------------- HTTP

export interface GeneralService {
  readonly enabled: boolean;
  /** true — so'rov shu yerda qayta ishlandi. */
  handle(req: http.IncomingMessage, res: http.ServerResponse): boolean;
}

interface Bucket {
  tokens: number;
  at: number;
}

export function createGeneral(opts: {
  env?: Record<string, string | undefined>;
  fetch?: FetchLike;
  log?: (...a: unknown[]) => void;
  /** Har IP uchun daqiqasiga so'rovlar. */
  perMinute?: number;
  /** Butun server bo'yicha daqiqasiga so'rovlar (kalitlar kvotasini himoya). */
  globalPerMinute?: number;
}): GeneralService {
  const env = opts.env ?? process.env;
  const pool = new KeyPool(keysFromEnv(env));
  const model = env.GEMINI_MODEL?.trim() || 'gemini-flash-latest';
  const gemini = new Gemini({ pool, model, fetch: opts.fetch, log: opts.log });
  const perMinute = opts.perMinute ?? 40;
  const globalPerMinute = opts.globalPerMinute ?? (Number(env.GEMINI_GLOBAL_PER_MINUTE) > 0 ? Number(env.GEMINI_GLOBAL_PER_MINUTE) : 120);
  const buckets = new Map<string, Bucket>();
  const global: Bucket = { tokens: globalPerMinute, at: Date.now() };
  const take = (b: Bucket, rate: number, now: number): boolean => {
    b.tokens = Math.min(rate, b.tokens + ((now - b.at) * rate) / 60_000);
    b.at = now;
    if (b.tokens < 1) return false;
    b.tokens -= 1;
    return true;
  };
  if (pool.size) opts.log?.(`AI general: ${pool.size} Gemini key(s), model ${model}`);
  else opts.log?.('AI general: GEMINI_API_KEYS not set — LLM general disabled');

  const allow = (ip: string): boolean => {
    const now = Date.now();
    let b = buckets.get(ip);
    if (!b) buckets.set(ip, (b = { tokens: perMinute, at: now }));
    if (buckets.size > 5000) for (const [k, v] of buckets) if (now - v.at > 10 * 60_000) buckets.delete(k);
    if (!take(b, perMinute, now)) return false;
    return take(global, globalPerMinute, now);
  };

  const reply = (res: http.ServerResponse, status: number, body: unknown) => {
    res.writeHead(status, {
      'content-type': 'application/json; charset=utf-8',
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET, POST, OPTIONS',
      'access-control-allow-headers': 'content-type',
      'cache-control': 'no-store',
    });
    res.end(JSON.stringify(body));
  };

  const readBody = (req: http.IncomingMessage): Promise<unknown> =>
    new Promise((resolve, reject) => {
      let size = 0;
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => {
        size += c.length;
        if (size > MAX_BODY) {
          reject(new Error('too large'));
          req.destroy();
          return;
        }
        chunks.push(c);
      });
      req.on('end', () => {
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
        } catch {
          reject(new Error('bad json'));
        }
      });
      req.on('error', reject);
    });

  const run = async (req: http.IncomingMessage, res: http.ServerResponse, kind: 'plan' | 'chat') => {
    // Proksi (Render) haqiqiy IP'ni ro'yxat OXIRIGA qo'shadi; boshidagilarni mijoz o'zi yozishi mumkin
    const fwd = req.headers['x-forwarded-for']?.toString().split(',').map((x) => x.trim()).filter(Boolean) ?? [];
    const ip = fwd[fwd.length - 1] ?? req.socket.remoteAddress ?? '?';
    if (!allow(ip)) return reply(res, 429, { error: 'rate' });
    let body: unknown;
    try {
      body = await readBody(req);
    } catch {
      return reply(res, 400, { error: 'bad request' });
    }
    try {
      if (kind === 'plan') {
        const st = cleanState(body);
        const out = await gemini.json(PLAN_SYSTEM, `Vaziyat (JSON):\n${JSON.stringify(st)}`, PLAN_SCHEMA, 2048);
        return reply(res, 200, checkPlan(out, st));
      }
      const ch = cleanChat(body);
      if (!ch.text || ch.ais.length === 0) return reply(res, 400, { error: 'empty' });
      const out = await gemini.json(CHAT_SYSTEM, `Chat holati (JSON):\n${JSON.stringify(ch)}`, CHAT_SCHEMA, 2048);
      const r = checkChat(out, ch);
      return r ? reply(res, 200, r) : reply(res, 502, { error: 'empty reply' });
    } catch (e) {
      const code = e instanceof GeminiError ? e.code : 'failed';
      return reply(res, code === 'failed' ? 502 : 503, { error: code });
    }
  };

  return {
    get enabled() {
      return gemini.enabled;
    },
    handle(req, res) {
      const url = (req.url ?? '').split('?')[0];
      if (!url.startsWith('/ai/')) return false;
      if (req.method === 'OPTIONS') {
        res.writeHead(204, {
          'access-control-allow-origin': '*',
          'access-control-allow-methods': 'GET, POST, OPTIONS',
          'access-control-allow-headers': 'content-type',
          'access-control-max-age': '86400',
        });
        res.end();
        return true;
      }
      if (url === '/ai/status' && req.method === 'GET') {
        reply(res, 200, { enabled: gemini.enabled && pool.available() > 0, keys: pool.size, available: pool.available() });
        return true;
      }
      if ((url === '/ai/plan' || url === '/ai/chat') && req.method === 'POST') {
        if (!gemini.enabled) reply(res, 503, { error: 'no_keys' });
        else void run(req, res, url === '/ai/plan' ? 'plan' : 'chat');
        return true;
      }
      reply(res, 404, { error: 'not found' });
      return true;
    },
  };
}
