import { describe, expect, it } from 'vitest';
import { GameMap } from './map';
import { findPath } from './pathfinding';
import { TILE } from './math';
import { World, type Command } from './world';

function script(w: World): Map<number, Command[]> {
  const mine = w.units.filter((u) => u.team === 0).map((u) => u.id);
  const m = new Map<number, Command[]>();
  m.set(1, [{ type: 'move', ids: mine, x: 30 * TILE, y: 20 * TILE }]);
  m.set(200, [{ type: 'move', ids: mine.slice(0, 6), x: 10 * TILE, y: 10 * TILE }]);
  m.set(400, [{ type: 'stop', ids: mine.slice(0, 3) }]);
  return m;
}

function run(seed: number, ticks: number): { hash: number; alive: [number, number] } {
  const w = World.create(seed);
  const cmds = script(w);
  for (let t = 0; t < ticks; t++) w.step(cmds.get(t) ?? []);
  return { hash: w.hash(), alive: [w.teamAlive(0), w.teamAlive(1)] };
}

describe('determinizm', () => {
  it('bir xil seed va buyruqlar -> bir xil hash', () => {
    const a = run(777, 1500);
    const b = run(777, 1500);
    expect(a.hash).toBe(b.hash);
    expect(a.alive).toEqual(b.alive);
  });

  it('boshqa seed -> boshqa dunyo', () => {
    expect(run(1, 300).hash).not.toBe(run(2, 300).hash);
  });

  it('buyruq tarixini qayta o\'ynash hash\'ni takrorlaydi', () => {
    const w1 = World.create(42);
    const cmds = script(w1);
    for (let t = 0; t < 1000; t++) w1.step(cmds.get(t) ?? []);
    const w2 = World.create(42);
    for (let t = 0; t < 1000; t++) w2.step(cmds.get(t) ?? []);
    expect(w2.hash()).toBe(w1.hash());
  });
});

describe('xarita va yo\'l topish', () => {
  it('spawn nuqtalari ulangan', () => {
    for (let s = 1; s <= 20; s++) {
      const m = GameMap.generate(s);
      expect(m.connected(4, m.h - 6, m.w - 6, 5)).toBe(true);
    }
  });

  it('A* maqsadga yetadi va devor ichidan o\'tmaydi', () => {
    const m = GameMap.generate(5);
    const p = findPath(m, 4, m.h - 6, m.w - 6, 5);
    expect(p.length).toBeGreaterThan(0);
    expect(p[p.length - 1]).toBe(5 * m.w + (m.w - 6));
    for (const idx of p) expect(m.blocked[idx]).toBe(0);
  });

  it('yetib bo\'lmaydigan maqsadda eng yaqin nuqtagacha yuradi', () => {
    const m = new GameMap(10, 10);
    for (let y = 0; y < 10; y++) m.blocked[y * 10 + 5] = 1; // butun devor
    const p = findPath(m, 1, 5, 8, 5);
    expect(p.length).toBeGreaterThan(0);
    expect(p[p.length - 1] % 10).toBeLessThan(5);
  });
});

describe('o\'yin', () => {
  it('birliklar buyruq bo\'yicha harakatlanadi', () => {
    const w = World.create(9);
    const u = w.units.find((x) => x.team === 0)!;
    const x0 = u.x;
    const y0 = u.y;
    w.step([{ type: 'move', ids: [u.id], x: u.x + 8 * TILE, y: u.y }]);
    for (let i = 0; i < 100; i++) w.step([]);
    const moved = w.unitById(u.id);
    if (moved) expect(Math.abs(moved.x - x0) + Math.abs(moved.y - y0)).toBeGreaterThan(2000);
  });
});
