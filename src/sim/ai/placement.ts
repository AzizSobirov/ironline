// AI uchun bino joylashtirish: (ax, ay) atrofida deterministik spiral qidiruv.
// Qoidalar: canPlace, atrofida 1 tile bo'sh "yo'lak" (boshqa binolarga yopishmaydi), resurs
// nuqtalarini to'smaydi va HQ -> yig'ilish nuqtasi yo'lagini ochiq qoldiradi.
import { getDef } from '../defs';
import type { WorldView } from '../types';

export interface Lane {
  /** Tile koordinatlari. */
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  /** Yarim kenglik, tile. */
  half: number;
}

export interface SpotQuery {
  defId: string;
  team: number;
  /** Markaz (tile). */
  ax: number;
  ay: number;
  maxR: number;
  lanes: readonly Lane[];
  /** Resurs nuqtalari egallagan tile indekslari. */
  resourceTiles: ReadonlySet<number>;
  /** Avval muvaffaqiyatsiz bo'lgan joylar (tile indeksi). */
  bad: ReadonlySet<number>;
  /** Atrofdagi bo'sh chegara (tile). */
  margin: number;
}

/** Nuqtadan kesmagacha masofa kvadrati (yarim-tile birliklarida, butun). */
function segDist2(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const abx = bx - ax;
  const aby = by - ay;
  const apx = px - ax;
  const apy = py - ay;
  const len2 = abx * abx + aby * aby;
  const dot = apx * abx + apy * aby;
  if (len2 === 0 || dot <= 0) return apx * apx + apy * apy;
  if (dot >= len2) {
    const bpx = px - bx;
    const bpy = py - by;
    return bpx * bpx + bpy * bpy;
  }
  const cross = apx * aby - apy * abx;
  return Math.floor((cross * cross) / len2);
}

/** Joy topilsa footprint chap-yuqori tile'ini qaytaradi. */
export function findSpot(w: WorldView, q: SpotQuery): { tx: number; ty: number } | null {
  const m = w.map;
  const size = getDef(q.defId).size;
  const off = size >> 1;
  for (let r = 0; r <= q.maxR; r++) {
    for (let dy = -r; dy <= r; dy++) {
      const ring = dy === -r || dy === r;
      for (let dx = -r; dx <= r; dx += ring ? 1 : 2 * r) {
        const tx = q.ax + dx - off;
        const ty = q.ay + dy - off;
        if (tx < 1 || ty < 1 || tx + size >= m.w - 1 || ty + size >= m.h - 1) {
          if (r === 0) break;
          continue;
        }
        if (q.bad.has(ty * m.w + tx)) {
          if (r === 0) break;
          continue;
        }
        if (okSpot(w, q, tx, ty, size)) return { tx, ty };
        if (r === 0) break;
      }
    }
  }
  return null;
}

function okSpot(w: WorldView, q: SpotQuery, tx: number, ty: number, size: number): boolean {
  const m = w.map;
  // yo'laklar: markaz (yarim-tile birligida)
  const cx2 = tx * 2 + size;
  const cy2 = ty * 2 + size;
  for (const l of q.lanes) {
    const lim = l.half * 2 + size;
    if (segDist2(cx2, cy2, l.x1 * 2 + 1, l.y1 * 2 + 1, l.x2 * 2 + 1, l.y2 * 2 + 1) < lim * lim) return false;
  }
  // chegara: binolar va resurslar yo'q
  const g = q.margin;
  let blockedEdge = 0;
  for (let y = ty - g; y < ty + size + g; y++) {
    for (let x = tx - g; x < tx + size + g; x++) {
      if (x < 0 || y < 0 || x >= m.w || y >= m.h) return false;
      const i = y * m.w + x;
      if (q.resourceTiles.has(i)) return false;
      if (m.occupant[i] !== 0) return false;
      const inside = x >= tx && y >= ty && x < tx + size && y < ty + size;
      if (!inside && m.terrain[i] === 1 /* Rock */) blockedEdge++;
    }
  }
  // atrofi yarmidan ko'pi qoya bo'lsa — chiqish yo'li tor, tashlab ketamiz
  const ringTiles = (size + 2 * g) * (size + 2 * g) - size * size;
  if (blockedEdge * 2 > ringTiles) return false;
  return w.canPlace(q.defId, q.team, tx, ty);
}
