import { describe, expect, it } from 'vitest';
import { TILE } from '../sim/math';
import type { Command, GameSetup, TeamCommand } from '../sim/types';
import { World } from '../sim/world';
import { MAPS } from '../ui/maps';
import { Lockstep } from './lockstep';
import { HASH_EVERY, INPUT_DELAY, MAX_PLAYERS, type ClientMsg, type LobbyPlayer } from './protocol';
import { buildNetSetup, defaultLobbyConfig } from './setup';
import { serverUrl } from './client';


describe('Lockstep', () => {
  it('begin: 0..INPUT_DELAY-1 uchun bo\'sh cmds', () => {
    const sent: ClientMsg[] = [];
    const ls = new Lockstep((m) => sent.push(m), 0);
    ls.begin();
    expect(sent).toEqual(Array.from({ length: INPUT_DELAY }, (_, t) => ({ t: 'cmds', tick: t, cmds: [] })));
  });

  it('onTurn / canStep / take / ahead', () => {
    const ls = new Lockstep(() => {}, 1);
    expect(ls.canStep(0)).toBe(false);
    expect(() => ls.take(0)).toThrow();
    const tc: TeamCommand[] = [{ team: 1, cmd: { type: 'stop', ids: [5] } }];
    ls.onTurn(0, tc);
    ls.onTurn(1, []);
    expect(ls.ahead).toBe(2);
    expect(ls.canStep(0)).toBe(true);
    expect(ls.take(0)).toBe(tc);
    expect(ls.canStep(0)).toBe(false);
    expect(ls.ahead).toBe(1);
  });

  it('afterStep: har tik aynan bitta cmds (buferni bo\'shatadi) + HASH_EVERY da hash', () => {
    const sent: ClientMsg[] = [];
    const ls = new Lockstep((m) => sent.push(m), 0);
    const c1: Command = { type: 'stop', ids: [1] };
    const c2: Command = { type: 'stop', ids: [2] };
    ls.submit(c1);
    ls.submit(c2);
    ls.afterStep(0, 123);
    expect(sent).toEqual([
      { t: 'cmds', tick: INPUT_DELAY, cmds: [c1, c2] },
      { t: 'hash', tick: 0, hash: 123 },
    ]);
    sent.length = 0;
    ls.afterStep(1, 456);
    expect(sent).toEqual([{ t: 'cmds', tick: 1 + INPUT_DELAY, cmds: [] }]);
    sent.length = 0;
    ls.afterStep(HASH_EVERY, 7);
    expect(sent.filter((m) => m.t === 'hash')).toEqual([{ t: 'hash', tick: HASH_EVERY, hash: 7 }]);
  });
});

describe('buildNetSetup', () => {
  const humans = (n: number): LobbyPlayer[] => Array.from({ length: n }, (_, i) => ({ id: 10 + i, name: `p${i}`, team: i }));

  it('odamlar o\'z jamoasida, AI keyingi jamoalarda, xarita preset\'dan', () => {
    const cfg = { ...defaultLobbyConfig(), mapIndex: 4, startCredits: 5000, fog: false, ai: ['hard' as const] };
    const { setup, opts } = buildNetSetup(cfg, humans(2));
    const m = MAPS[4];
    expect(setup).toEqual({
      seed: m.seed,
      mapW: m.w,
      mapH: m.h,
      mapWater: m.water,
      startCredits: 5000,
      players: [
        { team: 0, ai: null },
        { team: 1, ai: null },
        { team: 2, ai: 'hard' },
      ],
    });
    expect(opts).toEqual({ fog: false });
  });

  it('MAX_PLAYERS va xarita sig\'imi bilan cheklanadi, mapIndex clamp qilinadi', () => {
    const cfg = { ...defaultLobbyConfig(), mapIndex: 99, ai: ['easy', 'easy', 'easy', 'easy', 'easy'] as Array<'easy'> };
    const { setup } = buildNetSetup(cfg, humans(3));
    expect(setup.players.length).toBe(MAX_PLAYERS);
    expect(setup.players.map((p) => p.team)).toEqual(Array.from({ length: MAX_PLAYERS }, (_, i) => i));
    // 4 o'yinchilik xarita: AI'lar sig'imdan oshmaydi
    const small = buildNetSetup({ ...cfg, mapIndex: 0 }, humans(3)).setup;
    expect(small.players.length).toBe(MAPS[0].maxPlayers);
    expect(setup.seed).toBe(MAPS[MAPS.length - 1].seed);
    const neg = buildNetSetup({ ...defaultLobbyConfig(), mapIndex: -3 }, humans(2)).setup;
    expect(neg.seed).toBe(MAPS[0].seed);
  });

  it("jamoalar rejimi: To'rt juftlik xaritasida standart 2v2v2v2, boshqasida chap/o'ng", () => {
    const pairs = MAPS.findIndex((m) => m.layout === 3);
    const ai = Array.from({ length: 6 }, () => 'easy' as const);
    const cfg = { ...defaultLobbyConfig(), mapIndex: pairs, teams: true, ai };
    const { setup } = buildNetSetup(cfg, humans(2));
    expect(setup.mapLayout).toBe(3);
    expect(setup.players.map((p) => p.ally)).toEqual([0, 1, 2, 3, 0, 1, 2, 3]);
    // har burchakdagi ikki baza (t va t+4) bir jamoada
    const w = World.create(setup);
    for (let t = 0; t < 4; t++) expect(w.isEnemy(t, t + 4)).toBe(false);
    const ring = MAPS.findIndex((m) => m.layout === 1);
    const r = buildNetSetup({ ...cfg, mapIndex: ring }, humans(2)).setup;
    expect(r.players.map((p) => p.ally)).toEqual([0, 1, 0, 1, 0, 1, 0, 1]);
    // xost qo'lda tanlagani ustun
    const manual = buildNetSetup({ ...cfg, allies: [3, 3] }, humans(2)).setup;
    expect(manual.players.slice(0, 2).map((p) => p.ally)).toEqual([3, 3]);
  });

  it('defaultLobbyConfig', () => {
    expect(defaultLobbyConfig()).toEqual({ mapIndex: 0, startCredits: 2000, fog: true, ai: [] });
  });
});

describe('serverUrl', () => {
  it('manzil formatlari', () => {
    expect(serverUrl('192.168.1.5')).toBe('ws://192.168.1.5:8787');
    expect(serverUrl('host:9000')).toBe('ws://host:9000');
    expect(serverUrl('ws://x:1/y')).toBe('ws://x:1/y');
  });
  it('HTTPS sahifada sxemasiz manzil wss:// bo\'ladi', () => {
    expect(serverUrl('relay.example.com', true)).toBe('wss://relay.example.com');
    expect(serverUrl('relay.example.com:8443', true)).toBe('wss://relay.example.com:8443');
    expect(serverUrl('ws://x:1', true)).toBe('ws://x:1');
  });
});

// ------------------------------------------------------------------ integratsiya: soxta relay + 2 klient

/** Deterministik PRNG (test tartibini takrorlanuvchan qilish uchun). */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

/** protocol.ts dagi server mantig'i: tik T uchun barcha faol jamoalardan cmds kelgach, jamoa tartibida turn. */
class FakeRelay {
  private pending = new Map<number, Map<number, Command[]>>();
  private hashes = new Map<number, Map<number, number>>();
  private nextTurn = 0;
  readonly inbox: Array<Array<{ tick: number; cmds: TeamCommand[] }>>;
  desync = false;
  constructor(private readonly teams: number[]) {
    this.inbox = teams.map(() => []);
  }
  receive(team: number, m: ClientMsg): void {
    if (m.t === 'cmds') {
      let p = this.pending.get(m.tick);
      if (!p) this.pending.set(m.tick, (p = new Map()));
      if (p.has(team)) throw new Error(`takroriy cmds: jamoa ${team} tik ${m.tick}`);
      p.set(team, m.cmds);
      this.flush();
    } else if (m.t === 'hash') {
      let h = this.hashes.get(m.tick);
      if (!h) this.hashes.set(m.tick, (h = new Map()));
      for (const v of h.values()) if (v !== m.hash) this.desync = true;
      h.set(team, m.hash);
    }
  }
  private flush(): void {
    for (;;) {
      const p = this.pending.get(this.nextTurn);
      if (!p || !this.teams.every((t) => p.has(t))) return;
      const cmds: TeamCommand[] = [];
      for (const t of [...this.teams].sort((a, b) => a - b)) for (const cmd of p.get(t)!) cmds.push({ team: t, cmd });
      for (const q of this.inbox) q.push({ tick: this.nextTurn, cmds });
      this.pending.delete(this.nextTurn);
      this.nextTurn++;
    }
  }
}

describe('lockstep integratsiya', () => {
  it('2 odam + 1 AI: soxta relay orqali ikki dunyo har tikda bir xil hash', () => {
    const setup: GameSetup = {
      seed: 4242,
      players: [
        { team: 0, ai: null },
        { team: 1, ai: null },
        { team: 2, ai: 'normal' },
      ],
      startCredits: 3000,
      mapW: 48,
      mapH: 36,
    };
    const humans = [0, 1];
    const relay = new FakeRelay(humans);
    const rand = rng(99);
    // Klient -> server ham kechikishi mumkin: chiquvchi navbatlar
    const outbox: ClientMsg[][] = humans.map(() => []);
    const clients = humans.map((team, i) => {
      const world = World.create(setup);
      const ls = new Lockstep((m) => outbox[i].push(m), team);
      return { team, world, ls, hashes: [] as number[] };
    });

    const TICKS = 400;
    const builders0 = () => clients[0].world.entities.filter((e) => e.team === 0 && e.defId === 'builder').length;
    const startBuilders = builders0();
    const w1 = clients[1].world;
    const mob1 = w1.entities.filter((e) => e.team === 1 && !w1.isBuilding(e)).map((e) => e.id);
    expect(mob1.length).toBeGreaterThan(0);
    const pos1 = new Map(mob1.map((id) => [id, { x: w1.entityById(id)!.x, y: w1.entityById(id)!.y }]));
    const target = { x: 24 * TILE, y: 18 * TILE };

    for (const c of clients) c.ls.begin();
    let guard = 0;
    while (clients.some((c) => c.world.tick < TICKS)) {
      if (++guard > 100000) throw new Error('osilib qoldi');
      // tasodifiy qisman yetkazish (client -> server)
      for (let i = 0; i < humans.length; i++) {
        const n = Math.floor(rand() * (outbox[i].length + 1));
        for (const m of outbox[i].splice(0, n)) relay.receive(humans[i], m);
      }
      // tasodifiy qisman yetkazish (server -> client)
      for (let i = 0; i < humans.length; i++) {
        const q = relay.inbox[i];
        const n = Math.floor(rand() * (q.length + 1));
        for (const t of q.splice(0, n)) clients[i].ls.onTurn(t.tick, t.cmds);
      }
      // har klient bir necha tik yuradi
      for (const c of clients) {
        let budget = 1 + Math.floor(rand() * 3);
        while (budget-- > 0 && c.world.tick < TICKS && c.ls.canStep(c.world.tick)) {
          const tick = c.world.tick;
          // mahalliy buyruqlar (har klient o'z vaqtida)
          if (c.team === 0 && tick === 10) {
            const hq = c.world.entities.find((e) => e.team === 0 && e.defId === 'hq')!;
            c.ls.submit({ type: 'produce', factoryIds: [hq.id], defId: 'builder', count: 2 });
          }
          if (c.team === 1 && tick === 37) c.ls.submit({ type: 'move', ids: mob1, x: target.x, y: target.y });
          if (c.team === 0 && tick === 150) c.ls.submit({ type: 'stance', ids: [], stance: 'hold' });
          c.world.step(c.ls.take(tick));
          const h = c.world.hash();
          c.hashes.push(h);
          c.ls.afterStep(tick, h);
        }
      }
    }

    expect(clients[0].hashes.length).toBe(TICKS);
    expect(clients[1].hashes).toEqual(clients[0].hashes);
    // yuborilgan qolgan xabarlar ham relay'ga yetsin (hash solishtirish uchun)
    for (let i = 0; i < humans.length; i++) for (const m of outbox[i].splice(0)) relay.receive(humans[i], m);
    expect(relay.desync).toBe(false);
    // buyruqlar ta'sir qildi
    expect(builders0()).toBeGreaterThan(startBuilders);
    const moved = mob1.filter((id) => {
      const e = clients[0].world.entityById(id);
      const p = pos1.get(id)!;
      return e && (e.x !== p.x || e.y !== p.y);
    });
    expect(moved.length).toBeGreaterThan(0);
  });

  it('desync aniqlanadi (soxta relay hash solishtiradi)', () => {
    const relay = new FakeRelay([0, 1]);
    relay.receive(0, { t: 'hash', tick: 0, hash: 1 });
    relay.receive(1, { t: 'hash', tick: 0, hash: 2 });
    expect(relay.desync).toBe(true);
  });
});
