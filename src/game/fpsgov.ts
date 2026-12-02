// "Avto" FPS: kadr chastotasini vaziyatga qarab 30..120 oralig'ida tanlaydi (GPU yuki va qizishni kamaytirish).
//  - foydalanuvchi faol (sichqoncha/klaviatura/kamera harakati) → yuqori (tarmoqdan quvvat olganda 120, batareyada 60)
//  - ekranda harakat/jang bor, lekin foydalanuvchi tegmayapti → 60
//  - hech narsa o'zgarmayapti → 30
//  - qurilma maqsadga yetolmasa (masalan, qizib sekinlashsa) → chegara vaqtincha pasayadi, keyin asta qayta sinaladi.

export const AUTO_MIN_FPS = 30;
export const AUTO_MAX_FPS = 120;
const STEPS = [30, 45, 60, 90, 120];
const INPUT_HOT_MS = 1500;
const SCENE_HOT_MS = 2500;
const WINDOW_MS = 1000;
const PROBE_MS = 20000;

export class FpsGovernor {
  private lastInput = -1e9;
  private lastScene = -1e9;
  private onBattery = false;
  /** Ishlash bo'yicha ruxsat etilgan yuqori chegara (sekin qurilmada pasayadi). */
  private ceiling = AUTO_MAX_FPS;
  private ceilingSince = 0;
  private winStart = 0;
  private winFrames = 0;
  private winTarget = 0;
  private misses = 0;
  private camKey = '';
  /** Oxirgi tanlangan maqsad (ko'rsatish uchun). */
  target = 60;

  constructor() {
    const mark = (): void => {
      this.lastInput = performance.now();
    };
    for (const ev of ['pointermove', 'pointerdown', 'wheel', 'keydown', 'touchmove'] as const) {
      window.addEventListener(ev, mark, { passive: true, capture: true });
    }
    // Batareyada bo'lsa yuqori chegara 60 (Battery API faqat Chromium'da; boshqalarda e'tiborsiz)
    const nav = navigator as Navigator & { getBattery?: () => Promise<{ charging: boolean; addEventListener(t: string, f: () => void): void }> };
    nav
      .getBattery?.()
      .then((b) => {
        const upd = (): void => {
          this.onBattery = !b.charging;
        };
        upd();
        b.addEventListener('chargingchange', upd);
      })
      .catch(() => {});
  }

  /** Sim'da harakat/jang bo'ldi (har tikda chaqirish mumkin). */
  sceneActivity(): void {
    this.lastScene = performance.now();
  }

  /** Kamera holati o'zgarsa — foydalanuvchi faol deb hisoblaymiz (klavish/chet bilan surish). */
  camera(cx: number, cy: number, zoom: number): void {
    const k = `${Math.round(cx)}|${Math.round(cy)}|${zoom.toFixed(3)}`;
    if (k !== this.camKey) {
      this.camKey = k;
      this.lastInput = performance.now();
    }
  }

  /** Har kadrda chaqiriladi; qaytgan qiymat — ticker.maxFPS. */
  frame(now: number): number {
    const max = Math.min(this.onBattery ? 60 : AUTO_MAX_FPS, this.ceiling);
    let want: number;
    if (now - this.lastInput < INPUT_HOT_MS) want = max;
    else if (now - this.lastScene < SCENE_HOT_MS) want = Math.min(60, max);
    else want = AUTO_MIN_FPS;
    this.target = want;

    // Ishlash nazorati: 1 s oynada maqsadning 85% iga yetmasak (2 marta ketma-ket) — chegarani bir pog'ona tushiramiz
    if (this.winStart === 0) this.winStart = now;
    this.winFrames++;
    this.winTarget = Math.max(this.winTarget, want);
    const el = now - this.winStart;
    if (el >= WINDOW_MS) {
      const fps = (this.winFrames * 1000) / el;
      if (this.winTarget > AUTO_MIN_FPS && fps < this.winTarget * 0.85) {
        if (++this.misses >= 2) {
          const lower = [...STEPS].reverse().find((s) => s < this.winTarget) ?? AUTO_MIN_FPS;
          this.ceiling = Math.max(AUTO_MIN_FPS, Math.min(this.ceiling, lower));
          this.ceilingSince = now;
          this.misses = 0;
        }
      } else {
        this.misses = 0;
      }
      // Vaqti-vaqti bilan chegarani bir pog'ona ko'tarib sinab ko'ramiz
      if (this.ceiling < AUTO_MAX_FPS && now - this.ceilingSince > PROBE_MS) {
        this.ceiling = STEPS.find((s) => s > this.ceiling) ?? AUTO_MAX_FPS;
        this.ceilingSince = now;
      }
      this.winStart = now;
      this.winFrames = 0;
      this.winTarget = 0;
    }
    return want;
  }
}
