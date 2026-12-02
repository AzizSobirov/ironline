// Lockstep holat mashinasi: DOM/WebSocket'siz, to'liq unit-test qilinadi.
// Har tik uchun aynan bitta 'cmds' xabari yuboriladi (bo'sh bo'lsa ham) — server shunga bloklanadi.
import type { Command, TeamCommand } from '../sim/types';
import { HASH_EVERY, INPUT_DELAY, type ClientMsg } from './protocol';

export class Lockstep {
  private turns = new Map<number, TeamCommand[]>();
  private buffer: Command[] = [];

  constructor(
    private readonly send: (msg: ClientMsg) => void,
    readonly team: number,
  ) {}

  /** O'yin boshida (yoki qayta qo'shilganda fromTick dan) INPUT_DELAY ta tik uchun bo'sh buyruqlar. */
  begin(fromTick = 0): void {
    for (let t = fromTick; t < fromTick + INPUT_DELAY; t++) this.send({ t: 'cmds', tick: t, cmds: [] });
  }

  /** Serverdan kelgan 'turn'. */
  onTurn(tick: number, cmds: TeamCommand[]): void {
    this.turns.set(tick, cmds);
  }

  canStep(tick: number): boolean {
    return this.turns.has(tick);
  }

  take(tick: number): TeamCommand[] {
    const c = this.turns.get(tick);
    if (!c) throw new Error(`Lockstep: tik ${tick} uchun turn yo'q`);
    this.turns.delete(tick);
    return c;
  }

  /** Mahalliy buyruqni keyingi yuborishgacha saqlaydi. */
  submit(cmd: Command): void {
    this.buffer.push(cmd);
  }

  /** world.step dan keyin chaqiriladi; tick — qadamdan OLDINGI qiymat. */
  afterStep(tick: number, hash: number): void {
    const cmds = this.buffer;
    this.buffer = [];
    this.send({ t: 'cmds', tick: tick + INPUT_DELAY, cmds });
    if (tick % HASH_EVERY === 0) this.send({ t: 'hash', tick, hash });
  }

  /** Olingan, lekin hali bajarilmagan turn'lar soni. */
  get ahead(): number {
    return this.turns.size;
  }
}
