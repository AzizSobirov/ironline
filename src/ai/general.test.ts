import { afterEach, describe, expect, it, vi } from 'vitest';
import { World } from '../sim/world';
import { AiGeneral } from './general';

afterEach(() => vi.unstubAllGlobals());

const json = (o: unknown) => new Response(JSON.stringify(o), { status: 200, headers: { 'content-type': 'application/json' } });

describe('AiGeneral chat', () => {
  it("ikki AI bir xil gapni yozmaydi; tarixdagi gap ham takrorlanmaydi", async () => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', async (url: string) =>
      url.endsWith('/ai/status')
        ? json({ enabled: true })
        : json({ replies: [{ team: 1, text: 'Aziz shoshma hali vaqt bor' }, { team: 2, text: 'aziz, shoshma — hali vaqt bor!' }] }),
    );
    const said: Array<[number, string]> = [];
    const g = new AiGeneral('http://x', { submit: () => {}, say: (t, s) => said.push([t, s]), nameOf: () => 'Aziz' });
    await vi.advanceTimersByTimeAsync(10);
    const w = World.create({ seed: 1, players: [{ team: 0, ai: null }, { team: 1, ai: 'hard' }, { team: 2, ai: 'hard' }], startCredits: 2000 });
    expect(g.onHumanChat(w, 0, 'Aziz', 'salom', true, { mode: 'all', ais: [], humans: [] })).toBe(true);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(said).toEqual([[1, 'Aziz shoshma hali vaqt bor']]);
    vi.useRealTimers();
  });
});
