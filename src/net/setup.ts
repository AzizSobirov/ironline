// Lobby sozlamalaridan deterministik GameSetup yasash (xost 'start' yuborishidan oldin).
import type { GameSetup } from '../sim/types';
import { defaultAlly, MAPS, type MapPreset } from '../ui/maps';
import { MAX_PLAYERS, type LobbyConfig, type LobbyPlayer, type NetGameOptions } from './protocol';

export function defaultLobbyConfig(): LobbyConfig {
  return { mapIndex: 0, startCredits: 2000, fog: true, ai: [] };
}

/** Ittifoq raqami: 0..3 (A/B/C/D); berilmagan/noto'g'ri bo'lsa xaritaning standart taqsimoti. */
function allyNum(v: unknown, team: number, map: MapPreset): number {
  return Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 3 ? (v as number) : defaultAlly(map, team);
}

/** Odamlar lobby jamoasini saqlaydi, AI'lar keyingi jamoalarni oladi (jami <= MAX_PLAYERS). */
export function buildNetSetup(config: LobbyConfig, humans: LobbyPlayer[]): { setup: GameSetup; opts: NetGameOptions } {
  const players: GameSetup['players'] = [];
  const idx = Math.max(0, Math.min(MAPS.length - 1, config.mapIndex | 0));
  const m = MAPS[idx];
  const used = new Set<number>();
  for (const h of [...humans].sort((a, b) => a.team - b.team)) {
    if (players.length >= MAX_PLAYERS || used.has(h.team)) continue;
    used.add(h.team);
    players.push({ team: h.team, ai: null, ...(config.teams ? { ally: allyNum(config.allies?.[h.team], h.team, m) } : {}) });
  }
  const cap = Math.min(MAX_PLAYERS, m.maxPlayers);
  let next = 0;
  config.ai.forEach((level, i) => {
    if (players.length >= cap) return;
    while (used.has(next)) next++;
    used.add(next);
    players.push({ team: next, ai: level, ...(config.teams ? { ally: allyNum(config.aiAllies?.[i], next, m) } : {}) });
  });
  return {
    setup: { seed: m.seed, players, startCredits: config.startCredits | 0, mapW: m.w, mapH: m.h, mapWater: m.water, ...(m.layout ? { mapLayout: m.layout } : {}) },
    opts: { fog: !!config.fog, ...(config.fog && config.fogKeep ? { fogKeep: true } : {}) },
  };
}
