// Brauzer WebSocket o'rami: protokol xabarlarini callback'larga aylantiradi.
import type { GameSetup, TeamCommand } from '../sim/types';
import {
  CHAT_MAX,
  NET_PORT,
  SILENCE_TIMEOUT_MS,
  type ClientMsg,
  type RoomInfo,
  type LobbyConfig,
  type NetGameOptions,
  type ServerMsg,
} from './protocol';

export type LobbyMsg = Extract<ServerMsg, { t: 'lobby' }>;
export type RejoinMsg = Extract<ServerMsg, { t: 'rejoin' }>;

const TOKEN_KEY = 'rts-net-rejoin';

/** O'yinga qayta qo'shilish tokeni (sahifa yangilansa ham saqlanadi). Manzil bo'yicha. */
export function loadRejoinToken(addr: string): string | undefined {
  try {
    const v = JSON.parse(localStorage.getItem(TOKEN_KEY) ?? 'null') as { addr: string; token: string } | null;
    return v && v.addr === addr.trim() ? v.token : undefined;
  } catch {
    return undefined;
  }
}

export function saveRejoinToken(addr: string, token: string | null): void {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, JSON.stringify({ addr: addr.trim(), token }));
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* e'tiborsiz */
  }
}
export interface ChatMsg {
  id: number;
  team: number;
  name: string;
  text: string;
}

/** Build vaqtida berilgan standart relay manzili (masalan Vercel'da VITE_RELAY_URL=wss://relay.example.com). */
export const BUILD_RELAY_URL: string = (import.meta.env?.VITE_RELAY_URL as string | undefined)?.trim() ?? '';

export function defaultServerAddr(): string {
  return BUILD_RELAY_URL || (typeof location !== 'undefined' && location.hostname) || 'localhost';
}

/**
 * 'host' -> ws://host:NET_PORT; 'host:1234' saqlanadi; 'ws://...' / 'wss://...' o'zgarmaydi.
 * Sahifa HTTPS'da bo'lsa brauzer ws:// ni bloklaydi, shuning uchun sxemasiz manzil wss:// bo'ladi (port berilmasa 443).
 */
export function serverUrl(addr: string, secure = typeof location !== 'undefined' && location.protocol === 'https:'): string {
  const a = addr.trim() || 'localhost';
  if (/^wss?:\/\//i.test(a)) return a;
  if (secure) return `wss://${a}`;
  // IPv6 [::1] yoki [::1]:port
  if (a.startsWith('[')) return /\]:\d+$/.test(a) ? `ws://${a}` : `ws://${a}:${NET_PORT}`;
  return /:\d+$/.test(a) ? `ws://${a}` : `ws://${a}:${NET_PORT}`;
}

function parse(data: unknown): ServerMsg | null {
  if (typeof data !== 'string') return null;
  try {
    const m = JSON.parse(data) as unknown;
    if (!m || typeof m !== 'object' || typeof (m as { t?: unknown }).t !== 'string') return null;
    return m as ServerMsg;
  } catch {
    return null;
  }
}

export class NetClient {
  lobby: LobbyMsg | null = null;
  rooms: RoomInfo[] = [];
  onRooms?: (rooms: RoomInfo[]) => void;
  onLobby?: (l: LobbyMsg) => void;
  onStart?: (setup: GameSetup, opts: NetGameOptions, team: number, token: string) => void;
  onRejoin?: (m: RejoinMsg) => void;
  onTurn?: (tick: number, cmds: TeamCommand[]) => void;
  onLeft?: (id: number, team: number) => void;
  onDesync?: (tick: number) => void;
  onChat?: (m: ChatMsg) => void;
  onError?: (msg: string) => void;
  /** Kutilmagan uzilish (close() dan keyin emas). */
  onClose?: () => void;

  /** Serverga borib-kelish vaqti (ms, silliqlangan); hali o'lchanmagan bo'lsa -1. */
  ping = -1;
  private closed = false;
  private lastMsg = Date.now();
  private watchdog: ReturnType<typeof setInterval>;
  private pinger: ReturnType<typeof setInterval>;

  private constructor(
    private readonly ws: WebSocket,
    readonly id: number,
  ) {
    ws.onmessage = (ev) => {
      this.lastMsg = Date.now();
      const m = parse(ev.data);
      if (m) this.handle(m);
    };
    ws.onclose = () => this.lost();
    ws.onerror = () => {};
    // Server har PING_MS da 'ping' yuboradi; uzoq jimlik = aloqa uzilgan (Wi-Fi tushib qolgan va h.k.)
    this.watchdog = setInterval(() => {
      if (Date.now() - this.lastMsg > SILENCE_TIMEOUT_MS) this.lost();
    }, 1000);
    const sendPing = (): void => this.send({ t: 'ping', ts: performance.now() });
    this.pinger = setInterval(sendPing, 2000);
    setTimeout(sendPing, 100);
  }

  private lost(): void {
    clearInterval(this.watchdog);
    clearInterval(this.pinger);
    if (this.closed) return;
    this.closed = true;
    try {
      this.ws.close();
    } catch {
      /* e'tiborsiz */
    }
    this.onClose?.();
  }

  static connect(addr: string, name: string, token?: string, timeoutMs = 5000): Promise<NetClient> {
    return new Promise((resolve, reject) => {
      let ws: WebSocket;
      try {
        ws = new WebSocket(serverUrl(addr));
      } catch {
        reject(new Error("Server manzili noto'g'ri"));
        return;
      }
      let done = false;
      const fail = (msg: string): void => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        ws.onopen = ws.onmessage = ws.onerror = ws.onclose = null;
        try {
          ws.close();
        } catch {
          /* e'tiborsiz */
        }
        reject(new Error(msg));
      };
      const timer = setTimeout(() => fail("Serverga ulanib bo'lmadi: javob yo'q"), timeoutMs);
      ws.onerror = () => fail("Serverga ulanib bo'lmadi");
      ws.onclose = () => fail("Serverga ulanib bo'lmadi");
      ws.onmessage = (ev) => {
        const m = parse(ev.data);
        if (!m) return;
        if (m.t === 'error') return fail(m.msg || 'Server xatosi');
        if (m.t !== 'welcome' || done) return;
        done = true;
        clearTimeout(timer);
        const c = new NetClient(ws, m.id);
        c.send(token ? { t: 'hello', name, token } : { t: 'hello', name });
        resolve(c);
      };
    });
  }

  get isHost(): boolean {
    return !!this.lobby && this.lobby.hostId === this.id;
  }

  private handle(m: ServerMsg): void {
    switch (m.t) {
      case 'pong': {
        const rtt = performance.now() - m.ts;
        if (rtt >= 0 && rtt < 60000) this.ping = this.ping < 0 ? rtt : this.ping * 0.6 + rtt * 0.4;
        break;
      }
      case 'rooms':
        this.lobby = null; // 'rooms' faqat xonasiz klientlarga keladi
        this.rooms = m.rooms;
        this.onRooms?.(m.rooms);
        break;
      case 'lobby':
        this.lobby = m;
        this.onLobby?.(m);
        break;
      case 'start':
        this.onStart?.(m.setup, m.opts, m.team, m.token);
        break;
      case 'rejoin':
        this.onRejoin?.(m);
        break;
      case 'turn':
        this.onTurn?.(m.tick, m.cmds);
        break;
      case 'left':
        this.onLeft?.(m.id, m.team);
        break;
      case 'desync':
        this.onDesync?.(m.tick);
        break;
      case 'chat':
        this.onChat?.({ id: m.id, team: m.team, name: m.name, text: m.text });
        break;
      case 'error':
        this.onError?.(m.msg);
        break;
      default:
        break; // noma'lum xabar
    }
  }

  send(msg: ClientMsg): void {
    if (this.closed || this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(JSON.stringify(msg));
  }

  sendConfig(config: LobbyConfig): void {
    this.send({ t: 'config', config });
  }

  sendStart(setup: GameSetup, opts: NetGameOptions): void {
    this.send({ t: 'start', setup, opts });
  }

  createRoom(name: string): void {
    this.send({ t: 'create', room: name });
  }

  joinRoom(roomId: number): void {
    this.send({ t: 'join', roomId });
  }

  /** Xonadan chiqish (o'yinda bo'lsa butunlay). Server keyin 'rooms' yuboradi. */
  leaveRoom(): void {
    this.send({ t: 'leave' });
    this.lobby = null;
  }

  sendChat(text: string): void {
    const t = text.trim().slice(0, CHAT_MAX);
    if (t) this.send({ t: 'chat', text: t });
  }

  /** Xost: AI general gapini AI nomidan tarqatish. */
  sendAiChat(team: number, text: string): void {
    const t = text.trim().slice(0, CHAT_MAX);
    if (t) this.send({ t: 'aiChat', team, text: t });
  }

  /** Ataylab uzilish: xonadan chiqib (qayta qo'shilish tokeni bekor bo'ladi) ulanishni yopadi. */
  close(): void {
    clearInterval(this.watchdog);
    clearInterval(this.pinger);
    if (this.closed) return;
    if (this.lobby) this.send({ t: 'leave' });
    this.closed = true;
    try {
      this.ws.close();
    } catch {
      /* e'tiborsiz */
    }
  }
}
