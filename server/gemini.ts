// Gemini proksi: API kalitlari faqat serverda turadi, klient faqat tuzilgan o'yin holatini yuboradi.
// Bir nechta kalit: GEMINI_API_KEYS="k1,k2,k3" (yoki GEMINI_API_KEY). Bir kalit limitga urilsa (429 / quota)
// u vaqtincha "sovutiladi" va so'rov keyingi kalit bilan qaytariladi; yaroqsiz kalit uzoq muddatga chiqariladi.
// Kalit bo'lmasa /ai/status { enabled: false } qaytaradi — o'yin oddiy (LLM'siz) AI bilan ishlayveradi.

export interface KeyState {
  key: string;
  coolUntil: number; // ms; shu vaqtgacha ishlatilmaydi
  fails: number;
}

export type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal }) => Promise<{
  status: number;
  text(): Promise<string>;
}>;

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

/** Muhit o'zgaruvchilaridan kalitlar ro'yxati (vergul, nuqta-vergul, bo'sh joy yoki yangi qator bilan ajratilgan). */
export function keysFromEnv(env: Record<string, string | undefined>): string[] {
  const raw = [env.GEMINI_API_KEYS ?? '', env.GEMINI_API_KEY ?? ''].join(',');
  return [...new Set(raw.split(/[\s,;]+/).map((k) => k.trim()).filter(Boolean))];
}

/** Xatodan "retryDelay": "17s" ni o'qish (Google RetryInfo). */
function retryDelayMs(body: string): number | null {
  const m = /"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/.exec(body);
  return m ? Math.ceil(Number(m[1]) * 1000) : null;
}

export class KeyPool {
  readonly keys: KeyState[];
  private next = 0;

  constructor(keys: string[], private readonly now: () => number = Date.now) {
    this.keys = keys.map((key) => ({ key, coolUntil: 0, fails: 0 }));
  }

  get size(): number {
    return this.keys.length;
  }

  /** Hozir ishlatsa bo'ladigan kalitlar soni. */
  available(): number {
    const t = this.now();
    return this.keys.filter((k) => k.coolUntil <= t).length;
  }

  /** Navbatdagi bo'sh kalit (round-robin); hammasi sovuyotgan bo'lsa null. */
  pick(exclude: Set<KeyState>): KeyState | null {
    const t = this.now();
    for (let i = 0; i < this.keys.length; i++) {
      const k = this.keys[(this.next + i) % this.keys.length];
      if (k.coolUntil > t || exclude.has(k)) continue;
      this.next = (this.keys.indexOf(k) + 1) % this.keys.length;
      return k;
    }
    return null;
  }

  ok(k: KeyState): void {
    k.fails = 0;
  }

  /** Limit tugadi: retryDelay bo'lsa shuncha, kunlik kvota bo'lsa 1 soat, aks holda 1 daqiqadan (takrorlansa ko'proq). */
  limited(k: KeyState, body: string): void {
    k.fails++;
    const daily = /per\s*day|PerDay|daily/i.test(body);
    const delay = retryDelayMs(body) ?? (daily ? 60 * MINUTE : Math.min(10 * MINUTE, MINUTE * k.fails));
    k.coolUntil = this.now() + Math.max(delay, 5000);
  }

  /** Kalit yaroqsiz/bloklangan — bir kunga chiqariladi. */
  invalid(k: KeyState): void {
    k.fails++;
    k.coolUntil = this.now() + DAY;
  }
}

export interface GeminiOptions {
  pool: KeyPool;
  model: string;
  fetch?: FetchLike;
  timeoutMs?: number;
  log?: (...a: unknown[]) => void;
}

export class GeminiError extends Error {
  constructor(
    msg: string,
    readonly code: 'no_keys' | 'exhausted' | 'failed',
  ) {
    super(msg);
  }
}

/** JSON javob qaytaradigan Gemini chaqiruvi, kalitlarni avtomatik almashtirish bilan. */
export class Gemini {
  private readonly fetch: FetchLike;

  constructor(private readonly o: GeminiOptions) {
    this.fetch = o.fetch ?? (globalThis.fetch as unknown as FetchLike);
  }

  get enabled(): boolean {
    return this.o.pool.size > 0;
  }

  async json(system: string, user: string, schema: object, maxTokens = 1024): Promise<unknown> {
    const pool = this.o.pool;
    if (pool.size === 0) throw new GeminiError('API kalit yo\'q', 'no_keys');
    const tried = new Set<KeyState>();
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(this.o.model)}:generateContent`;
    const body = JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: 'user', parts: [{ text: user }] }],
      generationConfig: {
        responseMimeType: 'application/json',
        responseSchema: schema,
        temperature: 0.9,
        maxOutputTokens: maxTokens,
      },
    });
    let lastErr = '';
    for (;;) {
      const k = pool.pick(tried);
      if (!k) break;
      tried.add(k);
      let status = 0;
      let text = '';
      try {
        const res = await this.fetch(url, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-goog-api-key': k.key },
          body,
          signal: AbortSignal.timeout(this.o.timeoutMs ?? 20_000),
        });
        status = res.status;
        text = await res.text();
      } catch (e) {
        lastErr = e instanceof Error ? e.message : String(e);
        this.o.log?.(`gemini key …${k.key.slice(-4)} network error: ${lastErr}`);
        continue; // tarmoq xatosi — keyingi kalit bilan
      }
      if (status === 200) {
        pool.ok(k);
        const parsed = parseCandidate(text);
        if (parsed !== undefined) return parsed;
        // kalit ishladi, javob yaroqsiz (kesilgan/bo'sh) — boshqa kalit bilan takrorlash kvotani behuda yeydi
        this.o.log?.(`gemini: unusable response: ${text.slice(0, 200)}`);
        throw new GeminiError("bo'sh yoki noto'g'ri javob", 'failed');
      }
      lastErr = `HTTP ${status}`;
      if (status === 429 || /RESOURCE_EXHAUSTED|quota/i.test(text)) {
        pool.limited(k, text);
        this.o.log?.(`gemini key …${k.key.slice(-4)} limited; rotating (${pool.available()} left)`);
      } else if (status === 400 && /API_KEY_INVALID|API key not valid/i.test(text)) {
        pool.invalid(k);
        this.o.log?.(`gemini key …${k.key.slice(-4)} invalid; disabled for a day`);
      } else if (status === 401 || status === 403) {
        pool.invalid(k);
        this.o.log?.(`gemini key …${k.key.slice(-4)} forbidden (${status}); disabled for a day`);
      } else if (status >= 500) {
        this.o.log?.(`gemini ${status}; trying next key`);
      } else {
        // 400 va boshqalar: so'rov o'zi noto'g'ri — boshqa kalit ham yordam bermaydi
        this.o.log?.(`gemini ${status}: ${text.slice(0, 300)}`);
        throw new GeminiError(lastErr, 'failed');
      }
    }
    throw new GeminiError(lastErr || 'barcha kalitlar limitda', pool.available() === 0 ? 'exhausted' : 'failed');
  }
}

function parseCandidate(text: string): unknown {
  try {
    const r = JSON.parse(text) as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
    const parts = r.candidates?.[0]?.content?.parts ?? [];
    const s = parts.map((p) => p.text ?? '').join('').trim();
    if (!s) return undefined;
    // ba'zan ```json ... ``` ichida keladi
    const body = s.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
    return JSON.parse(body);
  } catch {
    return undefined;
  }
}
