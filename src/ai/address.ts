// Chat xabari kimga qaratilganini aniqlash: matnda AI yoki odam o'yinchining ismi bormi.
// O'zbekcha qo'shimchalar bilan ham ishlaydi ("Burgutga", "Sarbonni", "@Barchin", "bo'ron").
// Qoidalar:
//  - AI ismi bor          -> 'direct': faqat o'sha AI(lar) javob beradi;
//  - faqat odam ismi bor  -> 'private': boshqa odamga gap, AI'lar aralashmaydi;
//  - hech kim yo'q        -> 'all': hammaga — eng mos 1-2 AI javob beradi.

export interface ChatPerson {
  team: number;
  name: string;
  ai: boolean;
}

export interface Addressing {
  mode: 'direct' | 'private' | 'all';
  /** Murojaat qilingan AI jamoalari (direct). */
  ais: number[];
  /** Murojaat qilingan odam jamoalari. */
  humans: number[];
}

/** Kichik harf, apostroflar bir xil, ortiqcha belgilarsiz. */
export function normName(s: string): string {
  return s
    .toLowerCase()
    .replace(/[‘’ʻʼ`´]/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

/** Ism matnda alohida so'z boshi sifatida bormi (keyin qo'shimcha kelishi mumkin: "burgutga"). */
function mentions(text: string, name: string): boolean {
  const n = normName(name);
  if (n.length < 2) return false;
  const esc = n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^\\p{L}\\p{N}'])${esc}`, 'u').test(text);
}

export function resolveAddress(text: string, people: readonly ChatPerson[], fromTeam: number): Addressing {
  const s = normName(text);
  const ais: number[] = [];
  const humans: number[] = [];
  for (const p of people) {
    if (p.team === fromTeam) continue;
    if (!mentions(s, p.name)) continue;
    (p.ai ? ais : humans).push(p.team);
  }
  if (ais.length) return { mode: 'direct', ais, humans };
  if (humans.length) return { mode: 'private', ais, humans };
  return { mode: 'all', ais, humans };
}
