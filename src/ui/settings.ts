// Foydalanuvchi sozlamalari (localStorage'da saqlanadi).

export interface Settings {
  /** Kursor ekran chetiga borganda kamerani surish (faqat sichqoncha). */
  edgeScroll: boolean;
  /** Kamera surish tezligi koeffitsienti (0.5..2). */
  camSpeed: number;
  /** Qurish panelida tezkor tugma harflarini ko'rsatish. */
  showHotkeys: boolean;
  /** "<nom> chiqdi" xabarlari. */
  unitToasts: boolean;
  /** Umumiy ovoz balandligi (0..1). */
  masterVolume: number;
  /** Jang effektlari ovozi (0..1). */
  sfxVolume: number;
  /** Interfeys va ogohlantirish ovozlari (0..1). */
  uiVolume: number;
  /** Barcha ovozlarni o'chirish. */
  muted: boolean;
  /** Fon shamoli (juda past ovozli muhit). */
  ambient: boolean;
  /** Grafika sifati: render o'lchami (Retina'da GPU yukini keskin kamaytiradi). */
  quality: Quality;
  /** Kadrlar chastotasi: FPS_AUTO (-1) = vaziyatga qarab 30..120, aks holda qat'iy chegara. */
  fpsMode: number;
  /** Yuqori panelda FPS, kadr vaqti va ping. */
  showPerf: boolean;
}

export type Quality = 'low' | 'medium' | 'high';
export const FPS_AUTO = -1;
export const FPS_MODES = [FPS_AUTO, 30, 60, 120];

/** Sifat -> render resolution (devicePixelRatio bilan cheklanadi). */
export function qualityResolution(q: Quality): number {
  const dpr = (typeof window !== 'undefined' && window.devicePixelRatio) || 1;
  const max = q === 'low' ? 1 : q === 'medium' ? 1.5 : 2;
  return Math.min(dpr, max);
}

const KEY = 'temir-front.settings.v1';

const DEFAULTS: Settings = {
  edgeScroll: true,
  camSpeed: 1,
  showHotkeys: true,
  unitToasts: true,
  masterVolume: 0.7,
  sfxVolume: 0.8,
  uiVolume: 0.8,
  muted: false,
  ambient: false,
  quality: 'medium',
  fpsMode: FPS_AUTO,
  showPerf: true,
};

/** Son maydonini 0..1 oralig'iga keltirish (buzilgan localStorage qiymatlari uchun). */
function vol(v: unknown, d: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : d;
}

export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const s: Settings = { ...DEFAULTS, ...(JSON.parse(raw) as Partial<Settings>) };
      s.masterVolume = vol(s.masterVolume, DEFAULTS.masterVolume);
      s.sfxVolume = vol(s.sfxVolume, DEFAULTS.sfxVolume);
      s.uiVolume = vol(s.uiVolume, DEFAULTS.uiVolume);
      s.muted = s.muted === true;
      s.ambient = s.ambient === true;
      if (s.quality !== 'low' && s.quality !== 'medium' && s.quality !== 'high') s.quality = DEFAULTS.quality;
      if (!FPS_MODES.includes(s.fpsMode)) s.fpsMode = DEFAULTS.fpsMode;
      delete (s as { fpsCap?: unknown }).fpsCap; // eski versiya maydoni
      s.showPerf = s.showPerf !== false;
      return s;
    }
  } catch {
    // localStorage yo'q yoki buzilgan — standart qiymatlar
  }
  return { ...DEFAULTS };
}

export function saveSettings(s: Settings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    // e'tiborsiz
  }
}
