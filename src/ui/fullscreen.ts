// To'liq ekran: telefonda brauzer paneli o'yin maydonini yemasin.
// iPhone Safari Fullscreen API'ni sahifa elementlariga bermaydi — u yerda tugma ko'rsatilmaydi
// (o'rniga "Bosh ekranga qo'shish" → index.html dagi apple-mobile-web-app-capable bilan to'liq ekranda ochiladi).

type FsDoc = Document & { webkitFullscreenElement?: Element | null; webkitExitFullscreen?: () => Promise<void> };
type FsEl = HTMLElement & { webkitRequestFullscreen?: () => Promise<void> };
type LockableOrientation = ScreenOrientation & { lock?: (o: string) => Promise<void> };

export function fullscreenSupported(): boolean {
  const el = document.documentElement as FsEl;
  return !!(el.requestFullscreen || el.webkitRequestFullscreen);
}

export function isFullscreen(): boolean {
  const d = document as FsDoc;
  return !!(d.fullscreenElement || d.webkitFullscreenElement);
}

export async function toggleFullscreen(): Promise<void> {
  const d = document as FsDoc;
  try {
    if (isFullscreen()) {
      await (d.exitFullscreen?.() ?? d.webkitExitFullscreen?.());
      return;
    }
    const el = document.documentElement as FsEl;
    await (el.requestFullscreen ? el.requestFullscreen({ navigationUI: 'hide' }) : el.webkitRequestFullscreen?.());
    // Telefonda landscape'ga qulflash (Android Chrome; qo'llanmasa — jim o'tamiz)
    if (matchMedia('(pointer: coarse)').matches) await (screen.orientation as LockableOrientation | undefined)?.lock?.('landscape').catch(() => {});
  } catch {
    /* foydalanuvchi rad etdi yoki brauzer ruxsat bermadi */
  }
}

/** Holat o'zgarishini kuzatish (tugma belgisini yangilash uchun). fn false qaytarsa — tinglash to'xtaydi. */
export function onFullscreenChange(fn: (on: boolean) => boolean | void): void {
  const h = (): void => {
    if (fn(isFullscreen()) === false) {
      document.removeEventListener('fullscreenchange', h);
      document.removeEventListener('webkitfullscreenchange', h);
    }
  };
  document.addEventListener('fullscreenchange', h);
  document.addEventListener('webkitfullscreenchange', h);
}
