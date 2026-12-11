import { describe, expect, it } from 'vitest';
import type { GameSetup } from '../sim/types';
import { TICKS_PER_SECOND, World } from '../sim/world';
import { AI_GLOBAL_COOLDOWN, AI_TEAM_COOLDOWN, AiChatter, aiName } from './aichat';
import type { ChatLine } from './chat';

function aiSetup(seed: number, n = 2): GameSetup {
  return {
    seed,
    players: Array.from({ length: n }, (_, team) => ({ team, ai: 'normal' as const })),
    startCredits: 2000,
  };
}

interface Logged {
  tick: number;
  line: ChatLine;
}

function runGame(seed: number, ticks: number, n = 2): Logged[] {
  const w = World.create(aiSetup(seed, n));
  const chat = new AiChatter(seed);
  const log: Logged[] = [];
  for (let i = 0; i < ticks; i++) {
    const ev = w.step([]);
    for (const line of chat.onTick(w, ev)) log.push({ tick: w.tick, line });
  }
  return log;
}

const THREE_MIN = 180 * TICKS_PER_SECOND;

describe('AiChatter', () => {
  const a = runGame(4242, THREE_MIN);

  it('bir xil seed va o\'yin -> bir xil xabarlar', () => {
    const b = runGame(4242, THREE_MIN);
    expect(b).toEqual(a);
  });

  it('3 daqiqalik AI vs AI o\'yinda xabarlar chiqadi', () => {
    expect(a.length).toBeGreaterThan(0);
    for (const { line } of a) {
      expect(line.kind).toBe('ai');
      expect(line.name).toBe(aiName(line.team));
      expect(line.text.length).toBeGreaterThan(0);
    }
  });

  it('cooldown\'lar saqlanadi (4 AI)', () => {
    const log = runGame(99, THREE_MIN, 4);
    expect(log.length).toBeGreaterThan(0);
    const lastByTeam = new Map<number, number>();
    let lastAny = -Infinity;
    for (const { tick, line } of log) {
      expect(tick - lastAny).toBeGreaterThanOrEqual(AI_GLOBAL_COOLDOWN);
      const prev = lastByTeam.get(line.team);
      if (prev !== undefined) expect(tick - prev).toBeGreaterThanOrEqual(AI_TEAM_COOLDOWN);
      lastByTeam.set(line.team, tick);
      lastAny = tick;
    }
  });

  it('reply deterministik va faqat tirik AI nomidan', () => {
    const w = World.create(aiSetup(7));
    for (let i = 0; i < 100; i++) w.step([]);
    const texts = ['salom', 'gg', 'men yutaman!', 'yordam bering', 'nima gap?', 'hujum qilaman', 'xyz'];
    let replied = 0;
    for (const t of texts) {
      const r1 = new AiChatter(7).reply(w, t);
      const r2 = new AiChatter(7).reply(w, t);
      expect(r1).toEqual(r2);
      for (const l of r1) expect([0, 1]).toContain(l.team);
      replied += r1.length;
    }
    expect(replied).toBeGreaterThan(0);
    expect(new AiChatter(7).reply(w, '   ')).toEqual([]);
  });

});
