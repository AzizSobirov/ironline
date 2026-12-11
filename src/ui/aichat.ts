// AI raqiblarning "gaplari": vaqti-vaqti bilan chatga qisqa hazil/maqtanish yozadi.
// TO'LIQ DETERMINISTIK: Math.random / Date yo'q — qarorlar faqat seed, tik, jamoa va sim hodisalaridan.
// Shuning uchun tarmoq o'yinida har bir klient bir xil AI xabarlarini ko'radi.
import type { SimEvent, WorldView } from '../sim/types';
import { TICKS_PER_SECOND } from '../sim/world';
import type { ChatLine } from './chat';
import { aiDisplayName } from '../net/protocol';

const S = TICKS_PER_SECOND;
export const AI_TEAM_COOLDOWN = 25 * S; // bitta AI xabarlari orasida
export const AI_GLOBAL_COOLDOWN = 6 * S; // har qanday ikki AI xabari orasida
const GREET_TICK = 40;
const TAUNT_MIN = 90 * S;
const TAUNT_SPAN = 90 * S; // 90..180 s
const LOSS_WINDOW = 15 * S; // birlik yo'qotishlarini shu oynada sanaymiz
const HEAVY_LOSS = 6; // oynada shuncha birlik o'lsa — "og'ir yo'qotish"
const LOSING_CHECK = 5 * S;
const LOSING_MAX_ENTITIES = 5;
const LOSING_REPEAT = 90 * S;


type Cat =
  | 'greet'
  | 'lostBuilding'
  | 'heavyLoss'
  | 'killBuilding'
  | 'gloat'
  | 'lament'
  | 'losing'
  | 'taunt'
  | 'rHello'
  | 'rGg'
  | 'rBoast'
  | 'rHelp'
  | 'rInsult'
  | 'rThanks'
  | 'rQuestion'
  | 'rAttack'
  | 'rFallback';

const PHRASES: Record<Cat, readonly string[]> = {
  greet: [
    'Salom! Omad tilayman… sizga u kerak bo‘ladi.',
    'Xush kelibsiz jang maydoniga!',
    'Tayyormisiz? Men allaqachon tayyorman.',
    'Choy damlab qo‘ydim, tez tugatamiz.',
    'Omad! Lekin g‘alaba baribir meniki.',
    'Yaxshi o‘yin bo‘lsin. Men uchun, albatta.',
    'Bazangizni chiroyli qurib qo‘ying — buzish qiziqroq bo‘ladi.',
    'Salom, qo‘shni! Tez orada mehmonga boraman.',
  ],
  lostBuilding: [
    'Hey! U binoni endigina qurgan edim!',
    'Mayli, baribir yoqmagan edi.',
    'Bu shunchaki taktik chekinish.',
    'Muhandislar, tezroq qayta quringlar!',
    'Bino ketdi, lekin ruhim joyida.',
    'Bu hisobga kirmaydi!',
    'Hm… sug‘urta qilib qo‘yish kerak ekan.',
  ],
  heavyLoss: [
    'Askarlarim qayerga yo‘qolyapti?!',
    'Bu birliklar o‘quv mashqidan qochgan ekan.',
    'Hech gap emas, zavodda yana ko‘p.',
    'Ular qahramonlarcha halok bo‘ldi… asosan.',
    'Shunchaki sizni sinab ko‘ryapman.',
    'Voy-voy, bu og‘ir bo‘ldi.',
    'Qayta to‘planamiz! Orqaga!',
  ],
  killBuilding: [
    'Bitta bino kamaydi. Davom etamizmi?',
    'Bum! Chiroyli chiqdi.',
    'Bu binoni ijaraga olgan edingizmi?',
    'Arxitektingizga salom ayting.',
    'Tozaladik. Keyingisi qaysi?',
    'Qurilish litsenziyangizni tekshiring.',
    'Bu shunchaki boshlanishi.',
  ],
  gloat: [
    'Bittasi tugadi. Navbatdagi kim?',
    'GG! Hech bo‘lmasa urinib ko‘rdingiz.',
    'Xaritada joy bo‘shadi.',
    'Bu tez bo‘ldi. Juda tez.',
    'Kim keyingi? Qo‘l ko‘taring.',
    'Endi xarita biroz kengroq.',
  ],
  lament: [
    'GG… keyingi safar albatta!',
    'Men qaytaman. Kuchliroq bo‘lib.',
    'Bu adolatsizlik! …Mayli, GG.',
    'Serverimda lag bor edi. Rostdan.',
    'Yaxshi o‘ynadingiz. Bu safar.',
    'Hammasi reja bo‘yicha edi… boshqa reja.',
  ],
  losing: [
    'Hali tugamadi! …Shunday emasmi?',
    'Bu mening yashirin rejam.',
    'Biroz yordam kerak edi, kim bor?',
    'Ozgina qoldi, lekin taslim bo‘lmayman!',
    'Oxirgi askargacha kurashamiz!',
    'Yaxshi, endi jiddiy o‘ynayman.',
  ],
  taunt: [
    'Hali ham shu yerdamisiz?',
    'Tanklarim zerikib qoldi.',
    'Kreditlaringizni sanab qo‘ydim. Kam ekan.',
    'Hujumni kutyapman… uxlab qoldingizmi?',
    'Mening bazam sizning bazangizdan chiroyliroq.',
    'Yaqinda sizga kichik sovg‘a yuboraman. Portlaydigan.',
    'Qalaysiz? Men a’lo darajada.',
    'Bugun omadli kuningiz emas.',
    'Ekstraktorlaringiz juda sekin ishlayapti.',
    'Xaritaning qaysi qismini menga berasiz?',
  ],
  rHello: ['Salom! Taslim bo‘lishga keldingizmi?', 'Va alaykum assalom!', 'Salom-salom! Qalay ketyapti?', 'Assalomu alaykum, raqib!'],
  rGg: ['GG! Yaxshi o‘yin.', 'GG WP!', 'Hali tugamadi-ku?', 'GG — g‘alaba gaplari?'],
  rBoast: [
    'Ko‘ramiz, ko‘ramiz…',
    'Orzu qilish bepul.',
    'Avval bazamga yetib keling.',
    'Ha-ha, yaxshi hazil!',
    'Bu gapni yozib qo‘yaman.',
  ],
  rHelp: ['Yordam? Men raqibingizman-ku!', 'Ittifoqchingizdan so‘rang.', 'Maslahat: ko‘proq tank quring.', 'Kechirasiz, bugun xizmat ko‘rsatmaymiz.'],
  rInsult: ['Ohista! Tanklarim xafa bo‘ladi.', 'Gapni emas, ishni ko‘rsating.', 'So‘z bilan jang yutilmaydi.', 'Xafa bo‘lmang, hammasi o‘yin.'],
  rThanks: ['Arzimaydi!', 'Marhamat.', 'Doim xizmatingizda… dushman sifatida.'],
  rQuestion: ['Javob: ko‘proq tank.', 'Buni jang maydonida bilib olasiz.', 'Sir. Harbiy sir.', 'Balki. Balki yo‘q.'],
  rAttack: ['Keling, kutyapman!', 'Mudofaam tayyor.', 'Qani, ko‘raylik-chi.', 'Bunday tahdidlardan qo‘rqmayman.'],
  rFallback: ['Tushunarli.', 'Hmm, qiziq.', 'Gapni qo‘ying, o‘ynang!', 'Ha-ha.', 'Albatta, albatta.', 'Qayd etildi.'],
};

const CAT_ID: Record<Cat, number> = Object.fromEntries(
  (Object.keys(PHRASES) as Cat[]).map((c, i) => [c, i + 1]),
) as Record<Cat, number>;

/** Ehtimollik (0..1000) har kategoriya uchun. */
const CHANCE: Partial<Record<Cat, number>> = {
  greet: 800,
  lostBuilding: 450,
  heavyLoss: 550,
  killBuilding: 400,
  gloat: 900,
  lament: 1000,
  losing: 700,
  taunt: 650,
};

/** Kichik murmur uslubidagi butun son aralashtirish. */
function mix(h: number, k: number): number {
  k = Math.imul(k | 0, 0xcc9e2d51);
  k = (k << 15) | (k >>> 17);
  k = Math.imul(k, 0x1b873593);
  h ^= k;
  h = (h << 13) | (h >>> 19);
  return (Math.imul(h, 5) + 0xe6546b64) | 0;
}
function fin(h: number): number {
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}
function hash(...xs: number[]): number {
  let h = 0x2f1a3b5c;
  for (const x of xs) h = mix(h, x);
  return fin(h);
}
/** Matn xeshi (FNV-1a). */
function strHash(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return h >>> 0;
}

interface Candidate {
  team: number;
  cat: Cat;
  salt: number;
}

export class AiChatter {
  private seed: number;
  private lastTeam = new Map<number, number>(); // jamoa -> oxirgi xabar tiki
  private lastGlobal = -Infinity;
  private nextTaunt = new Map<number, number>();
  private losses = new Map<number, number[]>(); // jamoa -> birlik o'lim tiklari (oynada)
  private lastLosing = new Map<number, number>();
  private lastPhrase = new Map<string, number>(); // `${team}:${cat}` -> oxirgi indeks

  constructor(seed: number) {
    this.seed = seed | 0;
  }

  onTick(w: WorldView, events: readonly SimEvent[]): ChatLine[] {
    const t = w.tick;
    const ais = aiTeams(w);
    const isAi = (team: number): boolean => w.players.some((p) => p.team === team && p.ai !== null);
    const cands: Candidate[] = [];

    // 1) yuqori ustuvorlik: kimdir yutqazdi
    for (const ev of events) {
      if (ev.type !== 'playerDefeated') continue;
      if (isAi(ev.team)) cands.push({ team: ev.team, cat: 'lament', salt: 1 });
      const gloaters = ais.filter((a) => a !== ev.team && w.isEnemy(a, ev.team));
      if (gloaters.length) cands.push({ team: pick(gloaters, hash(this.seed, t, ev.team, 77)), cat: 'gloat', salt: ev.team });
    }

    // 2) binolar vayron bo'ldi / birliklar halok bo'ldi
    for (const ev of events) {
      if (ev.type !== 'death') continue;
      if (ev.building) {
        if (ais.includes(ev.team)) cands.push({ team: ev.team, cat: 'lostBuilding', salt: ev.x ^ ev.y });
        // Kim buzganini hodisa aytmaydi — dushman AI'lardan birini deterministik tanlaymiz.
        const killers = ais.filter((a) => a !== ev.team && w.isEnemy(a, ev.team));
        if (killers.length)
          cands.push({ team: pick(killers, hash(this.seed, t, ev.x, ev.y)), cat: 'killBuilding', salt: ev.x + ev.y });
      } else if (ais.includes(ev.team)) {
        let l = this.losses.get(ev.team);
        if (!l) this.losses.set(ev.team, (l = []));
        l.push(t);
      }
    }
    for (const team of ais) {
      const l = this.losses.get(team);
      if (!l) continue;
      while (l.length && l[0] <= t - LOSS_WINDOW) l.shift();
      if (l.length >= HEAVY_LOSS) {
        l.length = 0;
        cands.push({ team, cat: 'heavyLoss', salt: 3 });
      }
    }

    // 3) ahvol yomon: deyarli hech narsa qolmadi
    if (t % LOSING_CHECK === 0 && t > 60 * S) {
      for (const team of ais) {
        if (t - (this.lastLosing.get(team) ?? -Infinity) < LOSING_REPEAT) continue;
        let n = 0;
        for (const e of w.entities) if (e.team === team) n++;
        if (n > 0 && n <= LOSING_MAX_ENTITIES) {
          this.lastLosing.set(team, t);
          cands.push({ team, cat: 'losing', salt: n });
        }
      }
    }

    // 4) salomlashish (AI'lar global cooldown bilan ketma-ket)
    for (let i = 0; i < ais.length; i++) {
      if (t === GREET_TICK + i * (AI_GLOBAL_COOLDOWN + 10)) cands.push({ team: ais[i], cat: 'greet', salt: i });
    }

    // 5) davriy masxara
    for (const team of ais) {
      let next = this.nextTaunt.get(team);
      if (next === undefined) this.nextTaunt.set(team, (next = this.tauntDelay(t, team)));
      if (t >= next) {
        this.nextTaunt.set(team, t + this.tauntDelay(t, team));
        cands.push({ team, cat: 'taunt', salt: 5 });
      }
    }

    const out: ChatLine[] = [];
    for (const c of cands) {
      if (t - this.lastGlobal < AI_GLOBAL_COOLDOWN) break;
      if (t - (this.lastTeam.get(c.team) ?? -Infinity) < AI_TEAM_COOLDOWN) continue;
      const roll = hash(this.seed, t, c.team, CAT_ID[c.cat], c.salt) % 1000;
      if (roll >= (CHANCE[c.cat] ?? 1000)) continue;
      this.lastTeam.set(c.team, t);
      this.lastGlobal = t;
      out.push(this.line(c.team, c.cat, hash(this.seed, t, c.team, c.salt, 991)));
    }
    return out;
  }

  /** Bir kishilik o'yinda odam xabariga javob (tik + matn bo'yicha deterministik). */
  /** to — ismi bilan murojaat qilingan AI'lar: o'shalardan biri albatta javob beradi. */
  reply(w: WorldView, text: string, to?: readonly number[]): ChatLine[] {
    const alive = aiTeams(w);
    const direct = to ? to.filter((t) => alive.includes(t)) : [];
    const ais = direct.length ? direct : alive;
    if (!ais.length) return [];
    const s = normalize(text);
    if (!s) return [];
    const th = strHash(s);
    const h = hash(this.seed, w.tick, th, 4242);
    if (!direct.length && h % 1000 >= 700) return [];
    const team = pick(ais, hash(this.seed, w.tick, th, 17));
    return [this.line(team, replyCat(s), hash(this.seed, w.tick, th, team))];
  }

  private tauntDelay(t: number, team: number): number {
    return TAUNT_MIN + (hash(this.seed, t, team, 0x7a) % TAUNT_SPAN);
  }

  private line(team: number, cat: Cat, h: number): ChatLine {
    const list = PHRASES[cat];
    let i = h % list.length;
    const key = `${team}:${cat}`;
    // shu AI ham, boshqa AI ham shu turdagi oxirgi iborani takrorlamasin (ikki AI bir xil salomlashmasin)
    const usedTeam = this.lastPhrase.get(key);
    const usedAny = this.lastPhrase.get(`*:${cat}`);
    for (let k = 0; k < 2 && list.length > 2 && (i === usedTeam || i === usedAny); k++) i = (i + 1) % list.length;
    if (list.length === 2 && i === usedTeam) i = 1 - i;
    this.lastPhrase.set(key, i);
    this.lastPhrase.set(`*:${cat}`, i);
    return { name: aiName(team), team, text: list[i], kind: 'ai' };
  }
}

export function aiName(team: number): string {
  return aiDisplayName(team);
}

function aiTeams(w: WorldView): number[] {
  const r: number[] = [];
  for (const p of w.players) if (p.ai !== null && p.alive) r.push(p.team);
  return r;
}

function pick<T>(xs: readonly T[], h: number): T {
  return xs[h % xs.length];
}

function normalize(text: string): string {
  return text
    .toLowerCase()
    .replace(/[‘’ʻʼ`´]/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function replyCat(s: string): Cat {
  const has = (...ws: string[]): boolean => ws.some((x) => s.includes(x));
  if (/\bgg\b/.test(s) || has('yaxshi o\'yin')) return 'rGg';
  if (has('salom', 'assalom', 'hello', 'privet', 'qalay')) return 'rHello';
  if (has('rahmat', 'raxmat', 'thanks')) return 'rThanks';
  if (has('yordam', 'help', 'qutqar')) return 'rHelp';
  if (has('yutaman', 'yengaman', 'yutdim', 'g\'alaba', 'galaba', 'win', 'yo\'q qilaman')) return 'rBoast';
  if (has('hujum', 'kel', 'boraman', 'attack')) return 'rAttack';
  if (has('zaif', 'yomon', 'noob', 'ahmoq', 'sekin', 'lox')) return 'rInsult';
  if (s.includes('?')) return 'rQuestion';
  return 'rFallback';
}
