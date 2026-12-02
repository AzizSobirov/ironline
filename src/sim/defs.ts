// Ma'lumotga asoslangan birlik ta'riflari. Keyinchalik mod tizimi shu jadvalni
// JSON fayllardan to'ldiradi — sim kodiga tegmasdan.
// Barcha qiymatlar butun sonlar: masofa milli-tile, vaqt tik (1 tik = 50 ms).

export interface UnitDef {
  id: string;
  name: string;
  hp: number;
  speed: number; // milli-tile / tik
  range: number; // milli-tile
  damage: number;
  cooldown: number; // tik
  radius: number; // to'qnashuv radiusi, milli-tile
}

export const UNIT_DEFS: Record<string, UnitDef> = {
  light: { id: 'light', name: 'Yengil tank', hp: 120, speed: 90, range: 5000, damage: 9, cooldown: 10, radius: 330 },
  heavy: { id: 'heavy', name: "Og'ir tank", hp: 260, speed: 55, range: 6000, damage: 22, cooldown: 18, radius: 400 },
};

export const KIND_IDS = Object.keys(UNIT_DEFS);
