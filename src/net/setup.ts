// Lobby sozlamalaridan deterministik GameSetup yasash (xost 'start' yuborishidan oldin).
import type { GameSetup } from '../sim/types';
import { MAPS } from '../ui/maps';
import { MAX_PLAYERS, type LobbyConfig, type LobbyPlayer, type NetGameOptions } from './protocol';

export function defaultLobbyConfig(): LobbyConfig {
  return { mapIndex: 0, startCredits: 2000, fog: true, ai: [] };
}

/** Odamlar lobby jamoasini saqlaydi, AI'lar keyingi jamoalarni oladi (jami <= MAX_PLAYERS). */
export function buildNetSetup(config: LobbyConfig, humans: LobbyPlayer[]): { setup: GameSetup; opts: NetGameOptions } {
  const players: GameSetup['players'] = [];
  const used = new Set<number>();
  for (const h of [...humans].sort((a, b) => a.team - b.team)) {
    if (players.length >= MAX_PLAYERS || used.has(h.team)) continue;
    used.add(h.team);
    players.push({ team: h.team, ai: null });
  }
  let next = 0;
  for (const level of config.ai) {
    if (players.length >= MAX_PLAYERS) break;
    while (used.has(next)) next++;
    used.add(next);
    players.push({ team: next, ai: level });
  }
  const idx = Math.max(0, Math.min(MAPS.length - 1, config.mapIndex | 0));
  const m = MAPS[idx];
  return {
    setup: { seed: m.seed, players, startCredits: config.startCredits | 0, mapW: m.w, mapH: m.h },
    opts: { fog: !!config.fog },
  };
}
