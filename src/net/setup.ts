// Lobby sozlamalaridan deterministik GameSetup yasash (xost 'start' yuborishidan oldin).
import type { GameSetup } from '../sim/types';
import { MAPS } from '../ui/maps';
import { MAX_PLAYERS, type LobbyConfig, type LobbyPlayer, type NetGameOptions } from './protocol';

export function defaultLobbyConfig(): LobbyConfig {
  return { mapIndex: 0, startCredits: 2000, fog: true, ai: [] };
}

/** Ittifoq raqami: 0..2 (A/B/C); noto'g'ri bo'lsa jamoa juft/toqligiga qarab (chap/o'ng tomon). */
function allyNum(v: unknown, team: number): number {
  return Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 2 ? (v as number) : team % 2;
}

/** Odamlar lobby jamoasini saqlaydi, AI'lar keyingi jamoalarni oladi (jami <= MAX_PLAYERS). */
export function buildNetSetup(config: LobbyConfig, humans: LobbyPlayer[]): { setup: GameSetup; opts: NetGameOptions } {
  const players: GameSetup['players'] = [];
  const used = new Set<number>();
  for (const h of [...humans].sort((a, b) => a.team - b.team)) {
    if (players.length >= MAX_PLAYERS || used.has(h.team)) continue;
    used.add(h.team);
    players.push({ team: h.team, ai: null, ...(config.teams ? { ally: allyNum(config.allies?.[h.team], h.team) } : {}) });
  }
  const idx = Math.max(0, Math.min(MAPS.length - 1, config.mapIndex | 0));
  const m = MAPS[idx];
  const cap = Math.min(MAX_PLAYERS, m.maxPlayers);
  let next = 0;
  config.ai.forEach((level, i) => {
    if (players.length >= cap) return;
    while (used.has(next)) next++;
    used.add(next);
    players.push({ team: next, ai: level, ...(config.teams ? { ally: allyNum(config.aiAllies?.[i], next) } : {}) });
  });
  return {
    setup: { seed: m.seed, players, startCredits: config.startCredits | 0, mapW: m.w, mapH: m.h, mapWater: m.water },
    opts: { fog: !!config.fog },
  };
}
