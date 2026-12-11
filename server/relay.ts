// LAN multiplayer relay server (WebSocket, JSON). Bir nechta xona; har xonada lockstep turn'larni yig'ib tarqatadi.
// O'yin davomida uzilgan o'yinchi 'hello' + token bilan qayta qo'shila oladi ('rejoin' + turn tarixi).
// Ishga tushirish: `npm run server [port]` (yoki PORT muhit o'zgaruvchisi; standart NET_PORT).
import crypto from 'node:crypto';
import http from 'node:http';
import os from 'node:os';
import { pathToFileURL } from 'node:url';
import { WebSocketServer, WebSocket, type RawData } from 'ws';
import { createGeneral, type GeneralService } from './general';
import type { Command, GameSetup, TeamCommand } from '../src/sim/types';
import {
  AI_CHAT_ID,
  CHAT_MAX,
  aiDisplayName,
  MAX_PLAYERS,
  MAX_ROOMS,
  NET_PORT,
  PING_MS,
  REJOIN_GRACE_MS,
  ROOM_NAME_MAX,
  type ClientMsg,
  type LobbyConfig,
  type LobbyPlayer,
  type NetGameOptions,
  type RoomInfo,
  type ServerMsg,
  type TurnRecord,
} from '../src/net/protocol';

export const MAX_MSG_BYTES = 64 * 1024;
export const MAX_CMDS_PER_TICK = 64;
/** Klient nextTick dan qanchalik oldinga yubora oladi (xotira himoyasi). */
const MAX_TICK_AHEAD = 600;
/** Shuncha eski hash yozuvlari o'chiriladi. */
const HASH_KEEP_TICKS = 600;
const NAME_MAX = 24;

export interface RelayHandle {
  port: number;
  close(): Promise<void>;
}

interface Conn {
  id: number;
  ws: WebSocket;
  name: string | null; // 'hello' dan keyin o'rnatiladi
  room: Room | null;
  player: Player | null;
  lastPong: number;
  replaced: boolean; // yangi ulanish bilan almashtirilgan eski (yarim ochiq) socket
  lastRooms: string; // oxirgi yuborilgan 'rooms' (takrorlamaslik uchun)
}

interface Player {
  id: number; // joriy ulanish id (rejoin'da yangilanadi)
  name: string;
  team: number;
  conn: Conn | null;
  active: boolean; // ulangan (lobby'da doim true; o'yinda uzilsa false)
  token: string | null; // o'yinda qayta qo'shilish uchun; null = qaytib bo'lmaydi
  chatTimes: number[]; // rate limit uchun oxirgi chat vaqtlari (ms)
}

interface Room {
  id: number;
  name: string;
  players: Player[]; // qo'shilish tartibida
  config: LobbyConfig | null;
  inGame: boolean;
  nextTick: number; // eng past hali yuborilmagan tik
  pending: Map<number, Map<number, Command[]>>; // tick -> team -> cmds
  hashes: Map<number, Map<number, number>>; // tick -> team -> hash
  desyncSent: boolean;
  setup: GameSetup | null;
  opts: NetGameOptions | null;
  history: TurnRecord[];
  graceTimer: ReturnType<typeof setTimeout> | null;
}

const CHAT_RATE_MAX = 5;
const CHAT_RATE_WINDOW_MS = 3000;

export function startRelay(opts: {
  port: number;
  log?: boolean;
  host?: string;
  graceMs?: number;
  pingMs?: number;
  /** AI general (Gemini proksi). Berilmasa muhit o'zgaruvchilaridan yaratiladi. */
  general?: GeneralService;
}): Promise<RelayHandle> {
  const log = opts.log ? (...a: unknown[]) => console.log('[relay]', ...a) : () => {};
  const graceMs = opts.graceMs ?? REJOIN_GRACE_MS;
  const pingMs = opts.pingMs ?? PING_MS;

  let nextId = 1;
  let nextRoomId = 1;
  const conns = new Set<Conn>();
  const rooms = new Map<number, Room>();

  const send = (ws: WebSocket, msg: ServerMsg) => {
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
  };
  const broadcast = (room: Room, msg: ServerMsg) => {
    const data = JSON.stringify(msg);
    for (const p of room.players) {
      const ws = p.conn?.ws;
      if (p.active && ws && ws.readyState === WebSocket.OPEN) ws.send(data);
    }
  };
  const activePlayers = (room: Room) => room.players.filter((p) => p.active);
  const hostOf = (room: Room) => activePlayers(room)[0];
  const hostId = (room: Room) => hostOf(room)?.id ?? -1;
  const systemChat = (room: Room, text: string) => broadcast(room, { t: 'chat', id: 0, team: -1, name: '', text });

  // ---------------------------------------------------------------- xonalar ro'yxati
  const roomInfos = (): RoomInfo[] =>
    [...rooms.values()].map((r) => ({
      id: r.id,
      name: r.name,
      hostName: hostOf(r)?.name ?? '',
      players: activePlayers(r).length,
      inGame: r.inGame,
    }));
  const isRoomless = (c: Conn) => c.name !== null && c.room === null && !c.replaced;
  /** 'rooms' ni yuboradi (agar shu klientga aynan shu ro'yxat allaqachon yuborilmagan bo'lsa). */
  const sendRooms = (conn: Conn, data = JSON.stringify({ t: 'rooms', rooms: roomInfos() } satisfies ServerMsg)) => {
    if (data === conn.lastRooms || conn.ws.readyState !== WebSocket.OPEN) return;
    conn.lastRooms = data;
    conn.ws.send(data);
  };
  /** Xonalar ko'rinadigan ma'lumoti o'zgargan bo'lsa, barcha xonasiz klientlarga yuboradi. */
  const broadcastRooms = () => {
    const data = JSON.stringify({ t: 'rooms', rooms: roomInfos() } satisfies ServerMsg);
    for (const c of conns) if (isRoomless(c)) sendRooms(c, data);
  };

  const broadcastLobby = (room: Room) => {
    const list: LobbyPlayer[] = activePlayers(room).map((p) => ({ id: p.id, name: p.name, team: p.team }));
    broadcast(room, {
      t: 'lobby',
      roomId: room.id,
      roomName: room.name,
      hostId: hostId(room),
      players: list,
      config: room.config,
      inGame: room.inGame,
    });
  };

  const renumber = (room: Room) => {
    room.players.forEach((p, i) => (p.team = i));
  };

  const deleteRoom = (room: Room) => {
    if (room.graceTimer) clearTimeout(room.graceTimer);
    room.graceTimer = null;
    rooms.delete(room.id);
    for (const p of room.players) {
      if (p.conn && p.conn.room === room) {
        p.conn.room = null;
        p.conn.player = null;
      }
    }
    log(`room #${room.id} "${room.name}" deleted`);
    broadcastRooms();
  };

  /** O'yindagi xonada faol o'yinchi qolmasa: token egalari bo'lsa grace taymer, aks holda darhol o'chirish. */
  const checkAbandoned = (room: Room) => {
    if (!room.inGame || activePlayers(room).length > 0) return false;
    if (room.players.some((p) => p.token !== null)) {
      if (!room.graceTimer) {
        log(`room #${room.id} empty; keeping for ${graceMs} ms for rejoin`);
        room.graceTimer = setTimeout(() => {
          room.graceTimer = null;
          if (rooms.get(room.id) === room && activePlayers(room).length === 0) deleteRoom(room);
        }, graceMs);
      }
    } else {
      deleteRoom(room);
    }
    return true;
  };

  const tryFlush = (room: Room) => {
    if (!room.inGame) return;
    for (;;) {
      const act = activePlayers(room);
      if (act.length === 0) return;
      const byTeam = room.pending.get(room.nextTick);
      if (!byTeam) return;
      if (!act.every((p) => byTeam.has(p.team))) return;
      const teams = [...byTeam.keys()].sort((a, b) => a - b);
      const cmds: TeamCommand[] = [];
      for (const team of teams) for (const cmd of byTeam.get(team)!) cmds.push({ team, cmd });
      broadcast(room, { t: 'turn', tick: room.nextTick, cmds });
      if (cmds.length > 0) room.history.push({ tick: room.nextTick, cmds });
      room.pending.delete(room.nextTick);
      room.nextTick++;
    }
  };

  const checkHash = (room: Room, tick: number) => {
    const byTeam = room.hashes.get(tick);
    if (!byTeam) return;
    const act = activePlayers(room);
    const vals = act.filter((p) => byTeam.has(p.team)).map((p) => byTeam.get(p.team)!);
    if (!room.desyncSent && vals.some((v) => v !== vals[0])) {
      room.desyncSent = true;
      log(`DESYNC in room #${room.id} at tick ${tick}:`, Object.fromEntries(byTeam));
      broadcast(room, { t: 'desync', tick });
    }
    if (act.every((p) => byTeam.has(p.team))) room.hashes.delete(tick);
    for (const t of room.hashes.keys()) if (t < tick - HASH_KEEP_TICKS) room.hashes.delete(t);
  };

  const addToRoom = (conn: Conn, room: Room) => {
    const p: Player = {
      id: conn.id,
      name: conn.name!,
      team: room.players.length,
      conn,
      active: true,
      token: null,
      chatTimes: [],
    };
    room.players.push(p);
    conn.room = room;
    conn.player = p;
    conn.lastRooms = '';
    log(`#${conn.id} "${p.name}" joined room #${room.id} as team ${p.team}`);
    broadcastLobby(room);
    broadcastRooms();
  };

  /**
   * Ulanishni xonasidan ajratadi. intentional=true ('leave'): o'yinda bo'lsa qayta qo'shilib bo'lmaydi.
   * intentional=false (socket yopildi): o'yinda slot va token saqlanadi.
   */
  const detach = (conn: Conn, intentional: boolean) => {
    const room = conn.room;
    const p = conn.player;
    conn.room = null;
    conn.player = null;
    if (!room || !p) return;
    if (room.inGame) {
      p.active = false;
      p.conn = null;
      if (intentional) p.token = null;
      log(`#${p.id} "${p.name}" (team ${p.team}) ${intentional ? 'left' : 'lost connection to'} room #${room.id} game`);
      if (!checkAbandoned(room)) {
        broadcast(room, { t: 'left', id: p.id, team: p.team });
        broadcastLobby(room);
        systemChat(room, intentional ? `${p.name} o'yindan chiqdi` : `${p.name} aloqani yo'qotdi`);
        tryFlush(room);
      }
    } else {
      room.players = room.players.filter((q) => q !== p);
      log(`#${p.id} "${p.name}" left room #${room.id} lobby`);
      if (room.players.length === 0) {
        deleteRoom(room);
        return;
      }
      renumber(room);
      broadcastLobby(room);
    }
    broadcastRooms();
  };

  const findRejoinSlot = (token: string): { room: Room; p: Player } | null => {
    for (const room of rooms.values()) {
      if (!room.inGame) continue;
      for (const p of room.players) if (p.token !== null && p.token === token) return { room, p };
    }
    return null;
  };

  const rejoin = (conn: Conn, room: Room, p: Player) => {
    const old = p.conn;
    if (old && old !== conn) {
      // Yarim ochiq eski socket: ikkinchi 'left' chiqarmasdan almashtiramiz.
      old.replaced = true;
      old.room = null;
      old.player = null;
      old.ws.terminate();
    }
    if (room.graceTimer) {
      clearTimeout(room.graceTimer);
      room.graceTimer = null;
    }
    p.id = conn.id;
    p.conn = conn;
    p.active = true;
    p.chatTimes = [];
    conn.name = p.name;
    conn.room = room;
    conn.player = p;
    const fromTick = room.nextTick;
    // Bu jamoaning fromTick va keyingi tiklar uchun eski buyruqlari bekor: klient ularni qaytadan yuboradi.
    for (const [tick, byTeam] of room.pending) if (tick >= fromTick) byTeam.delete(p.team);
    log(`#${conn.id} "${p.name}" rejoined room #${room.id} as team ${p.team} at tick ${fromTick}`);
    send(conn.ws, {
      t: 'rejoin',
      setup: room.setup!,
      opts: room.opts!,
      team: p.team,
      token: p.token!,
      fromTick,
      history: room.history,
    });
    broadcastLobby(room);
    systemChat(room, `${p.name} qaytib keldi`);
    broadcastRooms();
  };

  const onMessage = (conn: Conn, raw: RawData, isBinary: boolean) => {
    if (isBinary || conn.replaced) return;
    const size = Array.isArray(raw) ? raw.reduce((s, b) => s + b.length, 0) : (raw as Buffer).byteLength;
    if (size > MAX_MSG_BYTES) {
      log(`drop oversized msg from #${conn.id} (${size} B)`);
      return;
    }
    let msg: ClientMsg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return;
    }
    if (!msg || typeof msg !== 'object' || typeof (msg as { t?: unknown }).t !== 'string') return;
    const p = conn.player;
    const room = conn.room;

    switch (msg.t) {
      case 'ping': {
        if (typeof msg.ts === 'number' && Number.isFinite(msg.ts)) send(conn.ws, { t: 'pong', ts: msg.ts });
        return;
      }
      case 'hello': {
        if (conn.name !== null) return;
        conn.name = (typeof msg.name === 'string' ? msg.name : '').trim().slice(0, NAME_MAX) || `Player ${conn.id}`;
        if (typeof msg.token === 'string' && msg.token) {
          const slot = findRejoinSlot(msg.token);
          if (slot) return rejoin(conn, slot.room, slot.p);
        }
        log(`#${conn.id} hello "${conn.name}"`);
        sendRooms(conn);
        return;
      }
      case 'create': {
        if (conn.name === null || room) return;
        if (rooms.size >= MAX_ROOMS) {
          send(conn.ws, { t: 'error', msg: "Xonalar soni chegarasiga yetildi" });
          return;
        }
        const rname =
          (typeof msg.room === 'string' ? msg.room : '').trim().slice(0, ROOM_NAME_MAX) ||
          `${conn.name} xonasi`.slice(0, ROOM_NAME_MAX);
        const r: Room = {
          id: nextRoomId++,
          name: rname,
          players: [],
          config: null,
          inGame: false,
          nextTick: 0,
          pending: new Map(),
          hashes: new Map(),
          desyncSent: false,
          setup: null,
          opts: null,
          history: [],
          graceTimer: null,
        };
        rooms.set(r.id, r);
        log(`room #${r.id} "${r.name}" created by #${conn.id}`);
        addToRoom(conn, r);
        return;
      }
      case 'join': {
        if (conn.name === null || room) return;
        const r = rooms.get(msg.roomId);
        let err: string | null = null;
        if (!r) err = 'Xona topilmadi';
        else if (r.inGame) err = "O'yin allaqachon boshlangan";
        else if (r.players.length >= MAX_PLAYERS) err = "Xona to'la";
        if (err || !r) {
          log(`join refused #${conn.id}: ${err}`);
          send(conn.ws, { t: 'error', msg: err ?? 'Xona topilmadi' });
          return;
        }
        addToRoom(conn, r);
        return;
      }
      case 'leave': {
        if (!room) return;
        detach(conn, true);
        sendRooms(conn);
        return;
      }
      case 'config': {
        if (!p || !room || room.inGame || p.id !== hostId(room)) return;
        if (!msg.config || typeof msg.config !== 'object') return;
        room.config = msg.config;
        broadcastLobby(room);
        return;
      }
      case 'start': {
        if (!p || !room || room.inGame || p.id !== hostId(room) || room.players.length < 1) return;
        if (!msg.setup || typeof msg.setup !== 'object' || !msg.opts || typeof msg.opts !== 'object') return;
        room.inGame = true;
        room.nextTick = 0;
        room.pending = new Map();
        room.hashes = new Map();
        room.desyncSent = false;
        room.setup = msg.setup;
        room.opts = msg.opts;
        room.history = [];
        log(`room #${room.id} game start: ${room.players.length} player(s)`);
        for (const q of room.players) {
          q.token = crypto.randomUUID();
          if (q.conn) send(q.conn.ws, { t: 'start', setup: msg.setup, opts: msg.opts, team: q.team, token: q.token });
        }
        broadcastRooms();
        return;
      }
      case 'cmds': {
        if (!p || !room || !p.active || !room.inGame) return;
        const { tick, cmds } = msg;
        if (!Number.isInteger(tick) || tick < room.nextTick || tick >= room.nextTick + MAX_TICK_AHEAD) return;
        if (!Array.isArray(cmds)) return;
        let byTeam = room.pending.get(tick);
        if (!byTeam) room.pending.set(tick, (byTeam = new Map()));
        if (byTeam.has(p.team)) return; // takroriy
        const isHost = p.id === hostId(room);
        const clean = cmds
          .slice(0, MAX_CMDS_PER_TICK)
          .filter((c) => c && typeof c === 'object' && typeof (c as { type?: unknown }).type === 'string')
          // AI general rejasi faqat xostdan (boshqa o'yinchi raqib AI'ni "uxlatib" qo'ymasin)
          .filter((c) => isHost || c.type !== 'aiPlan');
        byTeam.set(p.team, clean);
        tryFlush(room);
        return;
      }
      case 'chat': {
        if (!p || !room || !p.active || typeof msg.text !== 'string') return;
        const text = msg.text.trim().slice(0, CHAT_MAX);
        if (!text) return;
        const now = Date.now();
        p.chatTimes = p.chatTimes.filter((t) => now - t < CHAT_RATE_WINDOW_MS);
        if (p.chatTimes.length >= CHAT_RATE_MAX) return;
        p.chatTimes.push(now);
        broadcast(room, { t: 'chat', id: p.id, team: p.team, name: p.name, text });
        return;
      }
      case 'aiChat': {
        // faqat xost, faqat o'yinda va faqat setup'dagi AI jamoasi nomidan
        if (!p || !room || !p.active || !room.inGame || p.id !== hostId(room) || typeof msg.text !== 'string') return;
        const team = msg.team;
        if (!Number.isInteger(team) || !room.setup?.players.some((q) => q.team === team && q.ai)) return;
        const text = msg.text.trim().slice(0, CHAT_MAX);
        if (!text) return;
        const now = Date.now();
        p.chatTimes = p.chatTimes.filter((t) => now - t < CHAT_RATE_WINDOW_MS);
        if (p.chatTimes.length >= CHAT_RATE_MAX) return;
        p.chatTimes.push(now);
        broadcast(room, { t: 'chat', id: AI_CHAT_ID, team, name: aiDisplayName(team), text });
        return;
      }
      case 'hash': {
        if (!p || !room || !p.active || !room.inGame) return;
        const { tick, hash } = msg;
        if (!Number.isInteger(tick) || tick < 0 || typeof hash !== 'number') return;
        if (tick < room.nextTick - HASH_KEEP_TICKS || tick >= room.nextTick + MAX_TICK_AHEAD) return;
        let byTeam = room.hashes.get(tick);
        if (!byTeam) room.hashes.set(tick, (byTeam = new Map()));
        if (byTeam.has(p.team)) return;
        byTeam.set(p.team, hash);
        checkHash(room, tick);
        return;
      }
    }
  };

  const onClose = (conn: Conn) => {
    conns.delete(conn);
    if (conn.replaced) return;
    log(`disconnect #${conn.id}`);
    detach(conn, false);
  };

  return new Promise((resolve, reject) => {
    // Oddiy HTTP so'rovlarga 200 (bulut hostinglarning health-check'i uchun), WebSocket shu portda upgrade bo'ladi.
    const general = opts.general ?? createGeneral({ log });
    const httpServer = http.createServer((req, res) => {
      if (general.handle(req, res)) return;
      res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('relay ok\n');
    });
    const wss = new WebSocketServer({ server: httpServer, maxPayload: 1024 * 1024 });
    wss.on('connection', (ws) => {
      const conn: Conn = { id: nextId++, ws, name: null, room: null, player: null, lastPong: Date.now(), replaced: false, lastRooms: '' };
      conns.add(conn);
      log(`connect #${conn.id}`);
      ws.on('message', (data, isBinary) => {
        try {
          onMessage(conn, data, isBinary);
        } catch (e) {
          log(`error handling msg from #${conn.id}:`, e);
        }
      });
      ws.on('pong', () => (conn.lastPong = Date.now()));
      ws.on('close', () => {
        try {
          onClose(conn);
        } catch (e) {
          log(`error handling close of #${conn.id}:`, e);
        }
      });
      ws.on('error', () => {});
      send(ws, { t: 'welcome', id: conn.id });
    });

    // Jonlilik: ilova darajasidagi 'ping' + ws ping/pong (yarim ochiq ulanishlarni aniqlash).
    const pingTimer = setInterval(() => {
      const now = Date.now();
      for (const c of conns) {
        if (c.ws.readyState !== WebSocket.OPEN) continue;
        if (now - c.lastPong > 3 * pingMs) {
          log(`#${c.id} ping timeout; terminating`);
          c.ws.terminate();
          continue;
        }
        if (c.name !== null) send(c.ws, { t: 'ping' });
        try {
          c.ws.ping();
        } catch {
          // e'tiborsiz
        }
      }
    }, pingMs);

    httpServer.once('error', (e) => {
      clearInterval(pingTimer);
      reject(e);
    });
    wss.on('error', (e) => log('server error:', e));
    httpServer.listen(opts.port, opts.host, () => {
      httpServer.removeAllListeners('error');
      httpServer.on('error', (e) => log('server error:', e));
      const addr = httpServer.address();
      const port = typeof addr === 'object' && addr ? addr.port : opts.port;
      log(`listening on ${opts.host ?? '0.0.0.0'}:${port}`);
      resolve({
        port,
        close: () =>
          new Promise<void>((res) => {
            clearInterval(pingTimer);
            for (const r of rooms.values()) if (r.graceTimer) clearTimeout(r.graceTimer);
            for (const c of conns) c.ws.terminate();
            wss.close(() => httpServer.close(() => res()));
            httpServer.closeAllConnections();
          }),
      });
    });
  });
}

export function lanAddresses(): string[] {
  const out: string[] = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list ?? []) if (a.family === 'IPv4' && !a.internal) out.push(a.address);
  }
  return out;
}

const isMain = process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  // Lokal ishga tushirishda .env (GEMINI_API_KEYS va h.k.) — Render'da muhit o'zgaruvchilari panelda beriladi.
  try {
    process.loadEnvFile?.('.env');
  } catch {
    // .env yo'q — muhit o'zgaruvchilari bilan davom
  }
  // Bulut hostinglar (Render, Fly.io, Railway) portni PORT muhit o'zgaruvchisi orqali beradi.
  const port = Number(process.argv[2]) || Number(process.env.PORT) || NET_PORT;
  startRelay({ port, host: '0.0.0.0', log: true }).then(
    (h) => {
      const ips = lanAddresses();
      console.log(`\nRelay server ishlayapti: ws://0.0.0.0:${h.port}`);
      console.log("O'yinchilar brauzerda ochsin (Vite dev server `npm run dev -- --host` bilan):");
      if (ips.length === 0) console.log('  http://localhost:5173  (LAN IPv4 topilmadi)');
      for (const ip of ips) console.log(`  http://${ip}:5173`);
      console.log('');
      const stop = () => void h.close().then(() => process.exit(0));
      process.on('SIGINT', stop);
      process.on('SIGTERM', stop);
    },
    (e) => {
      console.error('Relay ishga tushmadi:', e);
      process.exit(1);
    },
  );
}
