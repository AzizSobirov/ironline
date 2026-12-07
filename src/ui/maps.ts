// Tanlanadigan xaritalar ro'yxati va ularning kichik preview rasmi.
// Har xarita — seed + o'lcham: generator deterministik, shuning uchun bir xil xarita chiqadi.
import { GameMap } from '../sim/map';
import { TEAM_CSS } from './ctx';

export interface MapPreset {
  id: string;
  name: string;
  desc: string;
  seed: number;
  w: number;
  h: number;
  /** Suv: 0 — oddiy, 1 — markaziy dengiz va ko'rfazlar, 2 — katta dengiz va orollar (kema zavodi uchun). */
  water: number;
  /** Shu xaritada eng ko'pi bilan nechta o'yinchi. */
  maxPlayers: number;
  /** Bazalar joylashuvi (GameMap.generate layout): yo'q/0 — standart, 1 — halqa, 2 — ikki qirg'oq, 3 — to'rt juftlik. */
  layout?: number;
}

export const MAPS: MapPreset[] = [
  { id: 'river', name: "Daryo bo'yi", desc: "Ko'llar va daryo, kechuvlar orqali jang.", seed: 74227, w: 80, h: 60, water: 0, maxPlayers: 4 },
  { id: 'gorge', name: 'Qoyali dara', desc: "Tor o'tish joylari, mudofaa uchun qulay.", seed: 62294, w: 80, h: 60, water: 0, maxPlayers: 4 },
  { id: 'field', name: 'Ochiq dala', desc: "Kam to'siq — tez va to'g'ridan-to'g'ri hujumlar.", seed: 51419, w: 80, h: 60, water: 0, maxPlayers: 4 },
  { id: 'dunes', name: 'Qumli chegara', desc: "Qum barxanlari va sayoz suvlar.", seed: 82037, w: 80, h: 60, water: 0, maxPlayers: 4 },
  { id: 'skirmish', name: "Kichik to'qnashuv", desc: "Kichik xarita, qisqa o'yin.", seed: 23757, w: 64, h: 48, water: 0, maxPlayers: 4 },
  { id: 'gulf', name: "Ko'rfaz", desc: "Markazda dengiz, har bazaga ko'rfaz: kema zavodi va dengiz jangi.", seed: 31337, w: 96, h: 72, water: 1, maxPlayers: 4 },
  { id: 'front', name: 'Katta front', desc: "Katta xarita, uzoq o'yin va ko'p resurs. 6 o'yinchigacha.", seed: 97984, w: 112, h: 80, water: 0, maxPlayers: 6 },
  { id: 'continent', name: 'Katta materik', desc: "Juda katta quruqlik: 6 o'yinchigacha, uzoq o'yin.", seed: 40961, w: 128, h: 96, water: 0, maxPlayers: 6 },
  { id: 'archipelago', name: 'Arxipelag', desc: "Ulkan dengiz va orollar: flot hal qiladi. 6 o'yinchigacha.", seed: 58111, w: 144, h: 104, water: 2, maxPlayers: 6 },
  // 8 o'yinchilik xaritalar: bazalar teng oraliqda, simmetrik
  { id: 'ring', name: 'Halqa', desc: "8 baza aylana bo'ylab teng oraliqda, markazda talashuvli resurslar. Har kim o'zi uchun.", seed: 18043, w: 128, h: 112, water: 0, maxPlayers: 8, layout: 1 },
  { id: 'shores', name: "Ikki qirg'oq", desc: "4 ga 4: chapda to'rt, o'ngda to'rt baza, o'rtada daryo va uchta kechuv.", seed: 66421, w: 144, h: 100, water: 0, maxPlayers: 8, layout: 2 },
  { id: 'pairs', name: "To'rt juftlik", desc: "2v2v2v2: har burchakda yonma-yon ikki baza, markazda dengiz va ko'rfazlar.", seed: 90217, w: 136, h: 112, water: 1, maxPlayers: 8, layout: 3 },
];

/**
 * Jamoalar rejimida standart ittifoq (0..3 = A..D): "To'rt juftlik" xaritasida (layout 3) har burchakdagi
 * ikki baza bir jamoa (t va t+4 — 2v2v2v2), qolgan xaritalarda chap va o'ng tomon (t % 2).
 */
export function defaultAlly(p: MapPreset | undefined, team: number): number {
  return p?.layout === 3 ? team % 4 : team % 2;
}

/** Shu o'yinchilar soniga mos keladigan birinchi xarita indeksi (cur mos bo'lsa — o'zi). */
export function fitMapIndex(cur: number, players: number): number {
  if (MAPS[cur] && MAPS[cur].maxPlayers >= players) return cur;
  const i = MAPS.findIndex((m) => m.maxPlayers >= players);
  return i < 0 ? 0 : i;
}

const TERRAIN_RGB: [number, number, number][] = [
  [62, 84, 52], // Ground
  [128, 122, 112], // Rock
  [52, 120, 170], // Water
  [196, 166, 104], // Sand
];

const cache = new Map<string, GameMap>();

/** Xaritani (o'yinchilar soni bilan) yaratib keshda saqlaydi. */
export function presetMap(p: MapPreset, players: number): GameMap {
  const key = `${p.id}|${players}`;
  let m = cache.get(key);
  if (!m) {
    m = GameMap.generate(p.seed, p.w, p.h, players, p.water, p.layout ?? 0);
    cache.set(key, m);
  }
  return m;
}

/** Preview: relyef, resurs nuqtalari va boshlang'ich joylar (jamoa ranglarida). */
export function drawPreview(canvas: HTMLCanvasElement, p: MapPreset, players: number): void {
  const m = presetMap(p, players);
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  // Relyef — har tile bitta piksel, keyin silliqlamasdan kattalashtiriladi
  const img = new ImageData(m.w, m.h);
  for (let i = 0; i < m.w * m.h; i++) {
    const c = TERRAIN_RGB[m.terrain[i]] ?? TERRAIN_RGB[0];
    img.data[i * 4] = c[0];
    img.data[i * 4 + 1] = c[1];
    img.data[i * 4 + 2] = c[2];
    img.data[i * 4 + 3] = 255;
  }
  const tmp = document.createElement('canvas');
  tmp.width = m.w;
  tmp.height = m.h;
  tmp.getContext('2d')!.putImageData(img, 0, 0);

  const W = canvas.width;
  const H = canvas.height;
  ctx.imageSmoothingEnabled = false;
  ctx.fillStyle = '#0b0f13';
  ctx.fillRect(0, 0, W, H);
  const k = Math.min(W / m.w, H / m.h);
  const ox = (W - m.w * k) / 2;
  const oy = (H - m.h * k) / 2;
  ctx.drawImage(tmp, ox, oy, m.w * k, m.h * k);

  // Resurs nuqtalari
  ctx.fillStyle = '#5ef0d0';
  const r = Math.max(1.5, k * 0.9);
  for (const n of m.resources) {
    ctx.beginPath();
    ctx.arc(ox + (n.tx + 0.5) * k, oy + (n.ty + 0.5) * k, r, 0, Math.PI * 2);
    ctx.fill();
  }
  // Boshlang'ich joylar
  const s = Math.max(5, k * 3);
  m.starts.forEach((st, team) => {
    if (team >= players) return;
    const x = ox + (st.tx + 0.5) * k;
    const y = oy + (st.ty + 0.5) * k;
    ctx.fillStyle = TEAM_CSS[team] ?? '#fff';
    ctx.fillRect(x - s / 2, y - s / 2, s, s);
    ctx.strokeStyle = '#0b0f13';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(x - s / 2, y - s / 2, s, s);
  });
}
