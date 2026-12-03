// PWA: service worker ro'yxatdan o'tkazish va "Ilovani o'rnatish".
// SW faqat production build'da va xavfsiz kontekstda (https yoki localhost) ishlaydi —
// `npm run dev -- --host` bilan LAN IP orqali (http) ochilganda o'tkazib yuboriladi.

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

let deferred: BeforeInstallPromptEvent | null = null;
const listeners = new Set<() => void>();
const notify = (): void => listeners.forEach((fn) => fn());

/** Ilova o'rnatilgan holda (bosh ekrandan) ochilganmi. */
export function isStandalone(): boolean {
  return (
    matchMedia('(display-mode: fullscreen)').matches ||
    matchMedia('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

/** iPhone/iPad Safari: o'rnatish faqat "Ulashish → Bosh ekranga qo'shish" orqali. */
export function isIos(): boolean {
  const ua = navigator.userAgent;
  return /iPhone|iPad|iPod/.test(ua) || (ua.includes('Macintosh') && navigator.maxTouchPoints > 1);
}

export type InstallMode = 'prompt' | 'ios' | null;

/** Menyuda qanday o'rnatish varianti ko'rsatiladi (null — ko'rsatilmaydi). */
export function installMode(): InstallMode {
  if (isStandalone()) return null;
  if (deferred) return 'prompt';
  if (isIos() && window.isSecureContext) return 'ios';
  return null;
}

/** Brauzerning o'rnatish oynasini ochadi. true — foydalanuvchi o'rnatdi. */
export async function promptInstall(): Promise<boolean> {
  const ev = deferred;
  if (!ev) return false;
  deferred = null;
  notify();
  try {
    await ev.prompt();
    return (await ev.userChoice).outcome === 'accepted';
  } catch {
    return false;
  }
}

/** O'rnatish imkoniyati o'zgarganda (menyuni qayta chizish uchun). */
export function onInstallChange(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function initPwa(): void {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault(); // brauzerning o'z banneri o'rniga menyudagi tugma
    deferred = e as BeforeInstallPromptEvent;
    notify();
  });
  window.addEventListener('appinstalled', () => {
    deferred = null;
    notify();
  });
  if (!import.meta.env.PROD || !('serviceWorker' in navigator) || !window.isSecureContext) return;
  const register = (): void => {
    navigator.serviceWorker.register('./sw.js').catch(() => {
      /* SW bo'lmasa ham o'yin ishlayveradi, faqat oflayn emas */
    });
  };
  if (document.readyState === 'complete') register();
  else window.addEventListener('load', register, { once: true });
}
