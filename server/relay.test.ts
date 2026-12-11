import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import type { ClientMsg, ServerMsg } from '../src/net/protocol';
import { CHAT_MAX, INPUT_DELAY, MAX_PLAYERS } from '../src/net/protocol';
import type { GameSetup } from '../src/sim/types';
import { startRelay, type RelayHandle } from './relay';

type Msg<T extends ServerMsg['t']> = Extract<ServerMsg, { t: T }>;

class TestClient {
  ws: WebSocket;
  inbox: ServerMsg[] = [];
  waiters: Array<() => void> = [];
  closed = false;
  constructor(port: number) {
    this.ws = new WebSocket(`ws://127.0.0.1:${port}`);
    this.ws.on('message', (d) => {
      this.inbox.push(JSON.parse(d.toString()));
      this.waiters.splice(0).forEach((w) => w());
    });
    this.ws.on('close', () => {
      this.closed = true;
      this.waiters.splice(0).forEach((w) => w());
    });
  }
  send(m: ClientMsg | unknown) {
    this.ws.send(typeof m === 'string' ? m : JSON.stringify(m));
  }
  /** Keyingi `t` turidagi xabarni kutadi (oldingi boshqa turdagilarni tashlab yubormaydi). */
  async next<T extends ServerMsg['t']>(t: T, timeoutMs = 1000): Promise<Msg<T>> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const i = this.inbox.findIndex((m) => m.t === t);
      if (i >= 0) return this.inbox.splice(i, 1)[0] as Msg<T>;
      const left = deadline - Date.now();
      if (left <= 0 || this.closed) throw new Error(`timeout waiting for ${t}`);
      await new Promise<void>((res) => {
        const timer = setTimeout(res, left);
        this.waiters.push(() => {
          clearTimeout(timer);
          res();
        });
      });
    }
  }
  /** Oxirgi kelgan `t` xabarni oladi (avvalgilarini tashlaydi), qisqa kutishdan keyin. */
  async latest<T extends ServerMsg['t']>(t: T): Promise<Msg<T>> {
    await this.next(t).then((m) => this.inbox.unshift(m));
    await settle();
    const all = this.inbox.filter((m) => m.t === t) as Msg<T>[];
    this.inbox = this.inbox.filter((m) => m.t !== t);
    return all[all.length - 1];
  }
  has(t: ServerMsg['t']) {
    return this.inbox.some((m) => m.t === t);
  }
  close() {
    this.ws.close();
  }
  drain(t: ServerMsg['t']) {
    this.inbox = this.inbox.filter((m) => m.t !== t);
  }
}

const settle = (ms = 60) => new Promise((r) => setTimeout(r, ms));

const SETUP = { seed: 1, players: [], startCredits: 1000 } as unknown as GameSetup;

let relay: RelayHandle;
let clients: TestClient[] = [];

async function restart(o: { graceMs?: number; pingMs?: number } = {}) {
  await relay.close();
  relay = await startRelay({ port: 0, ...o });
}

beforeEach(async () => {
  relay = await startRelay({ port: 0 });
  clients = [];
});
afterEach(async () => {
  clients.forEach((c) => c.close());
  await relay.close();
});

/** Ulanadi, 'hello' yuboradi, 'rooms' ni kutadi. */
async function connect(name: string, token?: string) {
  const c = new TestClient(relay.port);
  clients.push(c);
  const w = await c.next('welcome');
  c.send({ t: 'hello', name, ...(token ? { token } : {}) });
  return { c, id: w.id };
}

async function lobbyClient(name: string, roomId?: number): Promise<{ c: TestClient; id: number; lobby: Msg<'lobby'> }> {
  const { c, id } = await connect(name);
  await c.next('rooms');
  if (roomId === undefined) c.send({ t: 'create', room: '' });
  else c.send({ t: 'join', roomId });
  const lobby = await c.next('lobby');
  return { c, id, lobby };
}

/** Birinchisi xona yaratadi, qolganlari shu xonaga qo'shiladi. */
async function joinRoom(names: string[]) {
  const out = [];
  let roomId: number | undefined;
  for (const n of names) {
    const r = await lobbyClient(n, roomId);
    roomId = r.lobby.roomId;
    out.push(r);
  }
  return out;
}


async function startGame(n: number, prefix = 'p') {
  const ps = await joinRoom(Array.from({ length: n }, (_, i) => `${prefix}${i}`));
  ps[0].c.send({ t: 'start', setup: SETUP, opts: { fog: false } });
  const starts: Msg<'start'>[] = [];
  for (const p of ps) starts.push(await p.c.next('start'));
  return ps.map((p, i) => ({ ...p, start: starts[i] }));
}

describe('relay rooms', () => {
  it('sends room list on hello and broadcasts changes to roomless clients', async () => {
    const watcher = await connect('W');
    expect(await watcher.c.next('rooms')).toEqual({ t: 'rooms', rooms: [] });
    const a = await lobbyClient('Ali');
    expect(a.lobby.roomName).toBe('Ali xonasi');
    expect(a.lobby.hostId).toBe(a.id);
    let rooms = (await watcher.c.latest('rooms')).rooms;
    expect(rooms).toEqual([{ id: a.lobby.roomId, name: 'Ali xonasi', hostName: 'Ali', players: 1, inGame: false }]);
    const b = await lobbyClient('Bek', a.lobby.roomId);
    rooms = (await watcher.c.latest('rooms')).rooms;
    expect(rooms[0].players).toBe(2);
    // room members don't get 'rooms'
    expect(b.c.has('rooms')).toBe(false);
    a.c.send({ t: 'start', setup: SETUP, opts: { fog: false } });
    rooms = (await watcher.c.latest('rooms')).rooms;
    expect(rooms[0].inGame).toBe(true);
    const c2 = await connect('X');
    c2.c.send({ t: 'create', room: '  ' + 'z'.repeat(100) });
    const l2 = await c2.c.next('lobby');
    expect(l2.roomName).toBe('z'.repeat(32));
    rooms = (await watcher.c.latest('rooms')).rooms;
    expect(rooms.length).toBe(2);
  });

  it('join errors keep the socket open', async () => {
    const [h] = await joinRoom(Array.from({ length: MAX_PLAYERS }, (_, i) => `p${i}`));
    const e = await connect('E');
    await e.c.next('rooms');
    e.c.send({ t: 'join', roomId: h.lobby.roomId });
    expect((await e.c.next('error')).msg).toMatch(/to'la/);
    e.c.send({ t: 'join', roomId: 999 });
    await e.c.next('error');
    expect(e.c.closed).toBe(false);
    // can still create a room
    e.c.send({ t: 'create', room: 'Mine' });
    expect((await e.c.next('lobby')).roomName).toBe('Mine');
  });

  it('rejects join while in game', async () => {
    const [a] = await startGame(1);
    const e = await connect('late');
    await e.c.next('rooms');
    e.c.send({ t: 'join', roomId: a.lobby.roomId });
    expect((await e.c.next('error')).msg).toBe("O'yin allaqachon boshlangan");
    expect(e.c.closed).toBe(false);
  });

  it('leave in lobby returns room list; empty room is deleted', async () => {
    const [a, b] = await joinRoom(['A', 'B']);
    b.c.send({ t: 'leave' });
    const r = await b.c.next('rooms');
    expect(r.rooms).toEqual([{ id: a.lobby.roomId, name: 'A xonasi', hostName: 'A', players: 1, inGame: false }]);
    expect((await a.c.latest('lobby')).players).toEqual([{ id: a.id, name: 'A', team: 0 }]);
    a.c.send({ t: 'leave' });
    expect((await b.c.latest('rooms')).rooms).toEqual([]);
    expect((await a.c.next('rooms')).rooms).toEqual([]);
  });

  it('two rooms run independent games', async () => {
    const [a1, a2] = await startGame(2, 'a');
    const [b1] = await startGame(1, 'b');
    expect(a1.lobby.roomId).not.toBe(b1.lobby.roomId);
    for (let t = 0; t < 3; t++) b1.c.send({ t: 'cmds', tick: t, cmds: [] });
    for (let t = 0; t < 3; t++) expect((await b1.c.next('turn')).tick).toBe(t);
    await settle();
    expect(a1.c.has('turn')).toBe(false);
    a1.c.send({ t: 'cmds', tick: 0, cmds: [{ type: 'stop', ids: [1] }] });
    a2.c.send({ t: 'cmds', tick: 0, cmds: [] });
    const t0 = await a2.c.next('turn');
    expect(t0.tick).toBe(0);
    expect(t0.cmds).toEqual([{ team: 0, cmd: { type: 'stop', ids: [1] } }]);
    await settle();
    expect(b1.c.has('turn')).toBe(false);
    // chat stays within room
    a1.c.send({ t: 'chat', text: 'hi' });
    await a2.c.next('chat');
    await settle();
    expect(b1.c.has('chat')).toBe(false);
  });

  it('roomless chat is ignored', async () => {
    const [a] = await joinRoom(['A']);
    const x = await connect('X');
    await x.c.next('rooms');
    x.c.send({ t: 'chat', text: 'hey' });
    await settle();
    expect(a.c.has('chat')).toBe(false);
    expect(x.c.has('chat')).toBe(false);
  });
});

describe('relay lobby', () => {
  it('welcomes, assigns compact teams, broadcasts lobby', async () => {
    const [a, b] = await joinRoom(['Ali', 'Bek']);
    expect(b.id).toBeGreaterThan(a.id);
    const lobby = await a.c.latest('lobby');
    expect(lobby.hostId).toBe(a.id);
    expect(lobby.inGame).toBe(false);
    expect(lobby.roomId).toBe(a.lobby.roomId);
    expect(lobby.players).toEqual([
      { id: a.id, name: 'Ali', team: 0 },
      { id: b.id, name: 'Bek', team: 1 },
    ]);
  });

  it('migrates host and renumbers teams when host leaves', async () => {
    const [a, b, c] = await joinRoom(['A', 'B', 'C']);
    a.c.close();
    await settle();
    const lobby = await b.c.latest('lobby');
    expect(lobby.hostId).toBe(b.id);
    expect(lobby.players).toEqual([
      { id: b.id, name: 'B', team: 0 },
      { id: c.id, name: 'C', team: 1 },
    ]);
  });

  it('config only from host', async () => {
    const [a, b] = await joinRoom(['A', 'B']);
    const cfg = { mapIndex: 1, startCredits: 3000, fog: true, ai: [] };
    b.c.send({ t: 'config', config: { ...cfg, mapIndex: 9 } });
    a.c.send({ t: 'config', config: cfg });
    const lobby = await b.c.latest('lobby');
    expect(lobby.config).toEqual(cfg);
  });

  it('ignores garbage', async () => {
    const [a] = await joinRoom(['A']);
    a.c.send('not json{');
    a.c.send({ nope: 1 });
    a.c.send({ t: 'join', roomId: 1 });
    await settle();
    expect(a.c.closed).toBe(false);
    expect(a.c.has('error')).toBe(false);
  });

  it(`room holds at most ${MAX_PLAYERS}`, async () => {
    const ps = await joinRoom(['a', 'b', 'c', 'd']);
    expect((await ps[0].c.latest('lobby')).players.length).toBe(4);
  });
});

describe('relay game', () => {
  it('start delivers per-player team and token; only host can start', async () => {
    const [a, b] = await joinRoom(['A', 'B']);
    b.c.send({ t: 'start', setup: SETUP, opts: { fog: false } });
    await settle();
    expect(a.c.has('start')).toBe(false);
    a.c.send({ t: 'start', setup: SETUP, opts: { fog: true } });
    const sa = await a.c.next('start');
    const sb = await b.c.next('start');
    expect(sa.team).toBe(0);
    expect(sb.team).toBe(1);
    expect(sb.opts).toEqual({ fog: true });
    expect(sb.setup).toEqual(SETUP);
    expect(typeof sa.token).toBe('string');
    expect(sa.token).not.toBe(sb.token);
  });

  it('turn waits for all players, orders by team, in tick order', async () => {
    const [a, b] = await startGame(2);
    const stopA = { type: 'stop', ids: [1] };
    const stopB = { type: 'stop', ids: [2] };
    b.c.send({ t: 'cmds', tick: 1, cmds: [] });
    a.c.send({ t: 'cmds', tick: 1, cmds: [] });
    b.c.send({ t: 'cmds', tick: 0, cmds: [stopB] });
    await settle();
    expect(a.c.has('turn')).toBe(false);
    a.c.send({ t: 'cmds', tick: 0, cmds: [stopA] });
    const t0 = await a.c.next('turn');
    const t1 = await a.c.next('turn');
    expect(t0).toEqual({
      t: 'turn',
      tick: 0,
      cmds: [
        { team: 0, cmd: stopA },
        { team: 1, cmd: stopB },
      ],
    });
    expect(t1).toEqual({ t: 'turn', tick: 1, cmds: [] });
    expect((await b.c.next('turn')).tick).toBe(0);
    a.c.send({ t: 'cmds', tick: 0, cmds: [stopA] });
    b.c.send({ t: 'cmds', tick: 0, cmds: [stopB] });
    await settle();
    expect(a.c.has('turn')).toBe(false);
  });

  it('caps cmds array length', async () => {
    const [a] = await startGame(1);
    const many = Array.from({ length: 500 }, (_, i) => ({ type: 'stop', ids: [i] }));
    a.c.send({ t: 'cmds', tick: 0, cmds: many });
    const t = await a.c.next('turn');
    expect(t.cmds.length).toBe(64);
  });

  it('disconnect unblocks turns and broadcasts left + system chat', async () => {
    const [a, b] = await startGame(2);
    a.c.send({ t: 'cmds', tick: 0, cmds: [] });
    await settle();
    expect(a.c.has('turn')).toBe(false);
    b.c.close();
    const left = await a.c.next('left');
    expect(left).toEqual({ t: 'left', id: b.id, team: 1 });
    expect(await a.c.next('chat')).toEqual({ t: 'chat', id: 0, team: -1, name: '', text: "p1 aloqani yo'qotdi" });
    expect((await a.c.next('turn')).tick).toBe(0);
    a.c.send({ t: 'cmds', tick: 1, cmds: [] });
    expect((await a.c.next('turn')).tick).toBe(1);
  });

  it('room is deleted immediately when everyone leaves intentionally', async () => {
    const w = await connect('W');
    const [a] = await startGame(1);
    a.c.send({ t: 'leave' });
    expect((await a.c.next('rooms')).rooms).toEqual([]);
    expect((await w.c.latest('rooms')).rooms).toEqual([]);
  });

  it('detects desync once', async () => {
    const [a, b] = await startGame(2);
    a.c.send({ t: 'hash', tick: 20, hash: 123 });
    b.c.send({ t: 'hash', tick: 20, hash: 123 });
    await settle();
    expect(a.c.has('desync')).toBe(false);
    a.c.send({ t: 'hash', tick: 40, hash: 5 });
    b.c.send({ t: 'hash', tick: 40, hash: 6 });
    expect(await a.c.next('desync')).toEqual({ t: 'desync', tick: 40 });
    expect(await b.c.next('desync')).toEqual({ t: 'desync', tick: 40 });
    a.c.send({ t: 'hash', tick: 60, hash: 1 });
    b.c.send({ t: 'hash', tick: 60, hash: 2 });
    await settle();
    expect(a.c.has('desync')).toBe(false);
  });
});

describe('relay rejoin', () => {
  it('rejoin by token after socket close gets history and resumes', async () => {
    const [a, b] = await startGame(2);
    const stop = (id: number) => ({ type: 'stop', ids: [id] });
    // tick 0: a stop, tick 1: empty, tick 2: b stop
    a.c.send({ t: 'cmds', tick: 0, cmds: [stop(1)] });
    b.c.send({ t: 'cmds', tick: 0, cmds: [] });
    a.c.send({ t: 'cmds', tick: 1, cmds: [] });
    b.c.send({ t: 'cmds', tick: 1, cmds: [] });
    a.c.send({ t: 'cmds', tick: 2, cmds: [] });
    b.c.send({ t: 'cmds', tick: 2, cmds: [stop(2)] });
    for (let t = 0; t < 3; t++) expect((await a.c.next('turn')).tick).toBe(t);
    b.c.close();
    await a.c.next('left');
    await a.c.next('chat');
    // a alone: ticks 3, 4 flush; a also sends tick 5 cmd (pending at rejoin time? no: flushes)
    a.c.send({ t: 'cmds', tick: 3, cmds: [stop(3)] });
    a.c.send({ t: 'cmds', tick: 4, cmds: [] });
    expect((await a.c.next('turn')).tick).toBe(3);
    expect((await a.c.next('turn')).tick).toBe(4);
    // a submits ahead for tick 5 before b returns -> must be kept
    a.c.send({ t: 'cmds', tick: 5, cmds: [stop(5)] });
    expect((await a.c.next('turn')).tick).toBe(5);
    a.c.send({ t: 'cmds', tick: 6, cmds: [stop(6)] });
    expect((await a.c.next('turn')).tick).toBe(6);

    const nb = await connect('ignored-name', b.start.token);
    const rj = await nb.c.next('rejoin');
    expect(nb.c.has('rooms')).toBe(false);
    expect(rj.team).toBe(1);
    expect(rj.token).toBe(b.start.token);
    expect(rj.fromTick).toBe(7);
    expect(rj.setup).toEqual(SETUP);
    expect(rj.history).toEqual([
      { tick: 0, cmds: [{ team: 0, cmd: stop(1) }] },
      { tick: 2, cmds: [{ team: 1, cmd: stop(2) }] },
      { tick: 3, cmds: [{ team: 0, cmd: stop(3) }] },
      { tick: 5, cmds: [{ team: 0, cmd: stop(5) }] },
      { tick: 6, cmds: [{ team: 0, cmd: stop(6) }] },
    ]);
    const chat = await a.c.next('chat');
    expect(chat).toEqual({ t: 'chat', id: 0, team: -1, name: '', text: 'p1 qaytib keldi' });
    const lobby = await a.c.latest('lobby');
    expect(lobby.players.map((p) => p.team)).toEqual([0, 1]);
    expect(lobby.players[1]).toEqual({ id: nb.id, name: 'p1', team: 1 });

    // a sends tick 7 cmds: must wait for rejoiner now
    a.c.send({ t: 'cmds', tick: 7, cmds: [stop(7)] });
    await settle();
    expect(a.c.has('turn')).toBe(false);
    for (let i = 0; i < INPUT_DELAY; i++) nb.c.send({ t: 'cmds', tick: 7 + i, cmds: [] });
    const t7 = await nb.c.next('turn');
    expect(t7).toEqual({ t: 'turn', tick: 7, cmds: [{ team: 0, cmd: stop(7) }] });
    expect((await a.c.next('turn')).tick).toBe(7);
    // tick 8: a must also submit
    await settle();
    expect(a.c.has('turn')).toBe(false);
    a.c.send({ t: 'cmds', tick: 8, cmds: [] });
    expect((await a.c.next('turn')).tick).toBe(8);
    // hashes include the rejoiner again
    a.c.send({ t: 'hash', tick: 20, hash: 1 });
    nb.c.send({ t: 'hash', tick: 20, hash: 2 });
    expect((await a.c.next('desync')).tick).toBe(20);
  });

  it('rejoin replaces a stale socket without a second left', async () => {
    const [a, b] = await startGame(2);
    const stopA = { type: 'stop', ids: [1] };
    // pending before rejoin: a's tick 0 (must be kept), old b's tick 1 (must be replaced)
    a.c.send({ t: 'cmds', tick: 0, cmds: [stopA] });
    b.c.send({ t: 'cmds', tick: 1, cmds: [{ type: 'stop', ids: [99] }] });
    await settle();
    const nb = await connect('p1', b.start.token);
    const rj = await nb.c.next('rejoin');
    expect(rj.team).toBe(1);
    expect(rj.fromTick).toBe(0);
    await settle(100);
    expect(b.c.closed).toBe(true);
    expect(a.c.has('left')).toBe(false);
    for (let i = 0; i < INPUT_DELAY; i++) nb.c.send({ t: 'cmds', tick: i, cmds: [] });
    expect(await nb.c.next('turn')).toEqual({ t: 'turn', tick: 0, cmds: [{ team: 0, cmd: stopA }] });
    a.c.send({ t: 'cmds', tick: 1, cmds: [] });
    expect(await nb.c.next('turn')).toEqual({ t: 'turn', tick: 1, cmds: [] });
  });

  it('intentional leave in game prevents rejoin', async () => {
    const [a, b] = await startGame(2);
    b.c.send({ t: 'leave' });
    expect((await a.c.next('left')).team).toBe(1);
    expect((await a.c.next('chat')).text).toBe("p1 o'yindan chiqdi");
    const r = await b.c.next('rooms');
    expect(r.rooms[0].inGame).toBe(true);
    expect(r.rooms[0].players).toBe(1);
    const nb = await connect('p1', b.start.token);
    await nb.c.next('rooms');
    expect(nb.c.has('rejoin')).toBe(false);
  });

  it('grace timer deletes abandoned room; rejoin within grace keeps it', async () => {
    await restart({ graceMs: 200 });
    const w = await connect('W');
    const [a] = await startGame(1);
    a.c.close();
    await settle(50);
    expect((await w.c.latest('rooms')).rooms[0].players).toBe(0);
    // rejoin within grace
    const na = await connect('p0', a.start.token);
    expect((await na.c.next('rejoin')).fromTick).toBe(0);
    await settle(300);
    expect((await w.c.latest('rooms')).rooms.length).toBe(1);
    na.c.close();
    await settle(400);
    expect((await w.c.latest('rooms')).rooms).toEqual([]);
    const late = await connect('p0', a.start.token);
    await late.c.next('rooms');
    expect(late.c.has('rejoin')).toBe(false);
  });
});

describe('relay liveness', () => {
  it('sends ping to hello-d connections', async () => {
    await restart({ pingMs: 50 });
    const x = await connect('X');
    await x.c.next('ping', 500);
    await x.c.next('ping', 500);
    expect(x.c.closed).toBe(false);
  });
});

describe('relay chat', () => {
  it('broadcasts trimmed, capped chat to everyone incl. sender, rate-limited', async () => {
    const [a, b] = await joinRoom(['Ali', 'Bek']);
    b.c.send({ t: 'chat', text: '   ' });
    b.c.send({ t: 'chat', text: '  salom  ' });
    expect(await b.c.next('chat')).toEqual({ t: 'chat', id: b.id, team: 1, name: 'Bek', text: 'salom' });
    expect((await a.c.next('chat')).text).toBe('salom');
    a.c.send({ t: 'chat', text: 'x'.repeat(500) });
    expect((await b.c.next('chat')).text.length).toBe(CHAT_MAX);
    await a.c.next('chat');
    for (let i = 0; i < 10; i++) a.c.send({ t: 'chat', text: `m${i}` });
    await settle(150);
    const got = b.c.inbox.filter((m) => m.t === 'chat');
    expect(got.length).toBe(4);
  });

  it('works in game', async () => {
    const [a, b] = await startGame(2);
    b.c.send({ t: 'chat', text: 'gg' });
    expect(await a.c.next('chat')).toEqual({ t: 'chat', id: b.id, team: 1, name: 'p1', text: 'gg' });
  });
});

describe('relay aiChat', () => {
  it('only host, only in game, only for setup AI teams; broadcast with AI name', async () => {
    const ps = await joinRoom(['H', 'G']);
    const setup = { seed: 1, players: [{ team: 0, ai: null }, { team: 1, ai: null }, { team: 2, ai: 'hard' }], startCredits: 1000 };
    ps[1].c.send({ t: 'aiChat', team: 2, text: 'lobby' }); // o'yindan oldin — e'tiborsiz
    ps[0].c.send({ t: 'start', setup, opts: { fog: false } });
    await ps[0].c.next('start');
    await ps[1].c.next('start');
    ps[1].c.send({ t: 'aiChat', team: 2, text: 'not host' });
    ps[0].c.send({ t: 'aiChat', team: 1, text: 'human team' });
    ps[0].c.send({ t: 'aiChat', team: 2, text: '  salom G  ' });
    const m = await ps[1].c.next('chat');
    expect(m).toEqual({ t: 'chat', id: -1, team: 2, name: 'Alpomish', text: 'salom G' });
    await settle();
    expect(ps[1].c.has('chat')).toBe(false);
  });

  it('aiPlan commands pass only from host', async () => {
    const [a, b] = await startGame(2, 'q');
    const plan = { type: 'aiPlan', ai: 2, stance: 'defend', focus: 'auto', target: -1 };
    const stop = { type: 'stop', ids: [3] };
    a.c.send({ t: 'cmds', tick: 0, cmds: [plan] });
    b.c.send({ t: 'cmds', tick: 0, cmds: [plan, stop] });
    const t = await a.c.next('turn');
    expect(t.cmds).toEqual([
      { team: 0, cmd: plan },
      { team: 1, cmd: stop },
    ]);
  });
});
