// Fondagi tab uchun soat. Brauzer yashirin tabda rAF'ni to'xtatadi va oddiy setInterval'ni
// soniyasiga 1 martagacha sekinlashtiradi — lockstep'da bu boshqa o'yinchilarni ham qotiradi
// (ular har tik uchun bizning buyruqlarimizni kutadi). Dedicated Worker taymerlari sekinlashtirilmaydi,
// worker'dan kelgan xabarlar esa asosiy oqimda darhol ishlanadi.

export class BackgroundClock {
  private worker: Worker | null = null;
  private fallback: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly intervalMs: number,
    private readonly onTick: () => void,
  ) {}

  start(): void {
    if (this.worker || this.fallback) return;
    try {
      const src = `let t=null;onmessage=(e)=>{clearInterval(t);t=e.data>0?setInterval(()=>postMessage(0),e.data):null;};`;
      const url = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
      this.worker = new Worker(url);
      URL.revokeObjectURL(url);
      this.worker.onmessage = () => this.onTick();
      this.worker.postMessage(this.intervalMs);
    } catch {
      // Worker yo'q (CSP va h.k.) — oddiy taymer (fonda sekinlashadi, lekin ishlaydi)
      this.worker = null;
      this.fallback = setInterval(() => this.onTick(), this.intervalMs);
    }
  }

  stop(): void {
    if (this.worker) {
      this.worker.postMessage(0);
      this.worker.terminate();
      this.worker = null;
    }
    if (this.fallback) {
      clearInterval(this.fallback);
      this.fallback = null;
    }
  }
}
