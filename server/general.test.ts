import http from 'node:http';
import { describe, expect, it } from 'vitest';
import { Gemini, KeyPool, keysFromEnv, type FetchLike } from './gemini';
import { checkPlan, cleanState, createGeneral } from './general';

const ok = (obj: unknown) => ({ status: 200, text: async () => JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(obj) }] } }] }) });
const err = (status: number, body: string) => ({ status, text: async () => body });

describe('KeyPool / Gemini rotation', () => {
  it('reads keys from env (comma/newline, dedup)', () => {
    expect(keysFromEnv({ GEMINI_API_KEYS: 'a, b\nc,a', GEMINI_API_KEY: 'd' })).toEqual(['a', 'b', 'c', 'd']);
    expect(keysFromEnv({})).toEqual([]);
  });

  it('rotates to next key on 429 and cools the limited key', async () => {
    let now = 1000;
    const pool = new KeyPool(['k1', 'k2'], () => now);
    const used: string[] = [];
    const fetch: FetchLike = async (_u, init) => {
      used.push(init.headers['x-goog-api-key']);
      return init.headers['x-goog-api-key'] === 'k1' ? err(429, '{"error":{"status":"RESOURCE_EXHAUSTED","details":[{"retryDelay":"30s"}]}}') : ok({ a: 1 });
    };
    const g = new Gemini({ pool, model: 'm', fetch });
    expect(await g.json('s', 'u', {})).toEqual({ a: 1 });
    expect(used).toEqual(['k1', 'k2']);
    expect(pool.available()).toBe(1);
    // k1 sovuyapti — keyingi so'rov to'g'ridan-to'g'ri k2
    used.length = 0;
    await g.json('s', 'u', {});
    expect(used).toEqual(['k2']);
    now += 31_000;
    expect(pool.available()).toBe(2);
  });

  it('invalid key is disabled; all limited -> exhausted error', async () => {
    const pool = new KeyPool(['bad', 'k2'], () => 0);
    const fetch: FetchLike = async (_u, init) =>
      init.headers['x-goog-api-key'] === 'bad' ? err(400, 'API key not valid. API_KEY_INVALID') : err(429, 'quota');
    const g = new Gemini({ pool, model: 'm', fetch });
    await expect(g.json('s', 'u', {})).rejects.toMatchObject({ code: 'exhausted' });
    expect(pool.available()).toBe(0);
  });

  it('broken 200 response does not burn other keys', async () => {
    const pool = new KeyPool(['k1', 'k2'], () => 0);
    let calls = 0;
    const fetch: FetchLike = async () => {
      calls++;
      return { status: 200, text: async () => '{"candidates":[{"content":{"parts":[{"text":"{\\"a\\": "}]}}]}' };
    };
    const g = new Gemini({ pool, model: 'm', fetch });
    await expect(g.json('s', 'u', {})).rejects.toMatchObject({ code: 'failed' });
    expect(calls).toBe(1);
    expect(pool.available()).toBe(2);
  });

  it('no keys -> no_keys', async () => {
    const g = new Gemini({ pool: new KeyPool([]), model: 'm' });
    expect(g.enabled).toBe(false);
    await expect(g.json('s', 'u', {})).rejects.toMatchObject({ code: 'no_keys' });
  });
});

async function serve(env: Record<string, string>, fetch: FetchLike) {
  const g = createGeneral({ env, fetch });
  const srv = http.createServer((req, res) => {
    if (!g.handle(req, res)) res.end('other');
  });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  const port = (srv.address() as { port: number }).port;
  const call = async (path: string, body?: unknown) => {
    const r = await globalThis.fetch(`http://127.0.0.1:${port}${path}`, body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) });
    return { status: r.status, json: (await r.json()) as Record<string, any> };
  };
  return { call, close: () => new Promise<void>((r) => srv.close(() => r())) };
}

describe('general HTTP', () => {
  it('disabled without keys', async () => {
    const s = await serve({}, async () => ok({}));
    expect((await s.call('/ai/status')).json.enabled).toBe(false);
    expect((await s.call('/ai/plan', {})).status).toBe(503);
    await s.close();
  });

  it('plan: validates enum and target (only enemies)', async () => {
    const s = await serve({ GEMINI_API_KEYS: 'k' }, async () => ok({ stance: 'attack', focus: 'nonsense', target: 3, say: 'Salom!' }));
    expect((await s.call('/ai/status')).json.enabled).toBe(true);
    const st = { minute: 5, me: { team: 1 }, others: [{ team: 0, ally: false }, { team: 3, ally: true }] };
    const r = await s.call('/ai/plan', st);
    expect(r.json).toEqual({ stance: 'attack', focus: 'auto', target: -1, say: 'Salom!' });
    await s.close();
  });

  it('chat direct: only addressed AI replies; name of sender added; own-name prefix stripped', async () => {
    let prompt = '';
    const s = await serve({ GEMINI_API_KEYS: 'k' }, async (_u, init) => {
      prompt = init.body;
      return ok({ replies: [{ team: 1, text: 'Burgut: kutib turing, bazangizga boraman!' }, { team: 2, text: 'men ham!' }] });
    });
    const ais = [{ team: 1, name: 'Burgut', enemy: true }, { team: 2, name: 'Alpomish', enemy: true }];
    const r = await s.call('/ai/chat', { from: 'Aziz', fromTeam: 0, text: 'burgut, qalaysan', history: [], ais, mode: 'direct', to: [1] });
    expect(r.json).toEqual({ replies: [{ team: 1, text: 'Aziz, kutib turing, bazangizga boraman!' }] });
    expect(prompt).toContain('Aziz');
    await s.close();
  });

  it('chat all: up to 2 replies from listed AIs, no duplicates', async () => {
    const s = await serve({ GEMINI_API_KEYS: 'k' }, async () =>
      ok({ replies: [{ team: 1, text: 'Aziz, salom' }, { team: 1, text: 'yana' }, { team: 9, text: 'x' }, { team: 2, text: 'Aziz, hey' }, { team: 3, text: 'Aziz!' }] }),
    );
    const ais = [1, 2, 3].map((team) => ({ team, name: `A${team}`, enemy: true }));
    const r = await s.call('/ai/chat', { from: 'Aziz', fromTeam: 0, text: 'salom hammaga', history: [], ais, mode: 'all', to: [] });
    expect(r.json.replies.map((x: { team: number }) => x.team)).toEqual([1, 2]);
    await s.close();
  });
});

describe('checkPlan: adolatli nishon', () => {
  const base = (others: Record<string, unknown>[]) =>
    cleanState({ minute: 9, me: { team: 1, name: 'Burgut' }, others, events: [], chat: [] });
  const o = (team: number, dist: number, extra: Record<string, unknown> = {}) => ({
    team, name: 'X' + team, ally: false, armyValue: 4000, income: 30, hqHpPct: 100, buildings: 10, dist, ...extra,
  });

  it('uzoqdagi oddiy raqib (odam) nishondan olinadi', () => {
    const st = base([o(0, 120, { human: true }), o(2, 45), o(3, 80)]);
    expect(checkPlan({ stance: 'attack', focus: 'auto', target: 0 }, st).target).toBe(-1);
    expect(checkPlan({ stance: 'attack', focus: 'auto', target: 2 }, st).target).toBe(2);
  });

  it('bazaga kirgan yoki juda kuchli raqib nishonda qoladi', () => {
    expect(checkPlan({ target: 0 }, base([o(0, 120, { atMyBase: true }), o(2, 45)])).target).toBe(0);
    expect(checkPlan({ target: 0 }, base([o(0, 120, { armyValue: 12000 }), o(2, 45)])).target).toBe(0);
  });

  it("dushman odammi — modelga ko'rsatilmaydi", () => {
    const st = base([o(0, 50, { human: true })]);
    expect('human' in st.others[0]).toBe(false);
  });
});
